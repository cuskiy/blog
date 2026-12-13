//! One private instance per output node. Audio never leaves this thread for gain control.
use dasp_sample::Sample;
use std::cell::RefCell;

const BLOCK: usize = 1024;
// Eight 400 ms windows, each rounded up to whole blocks at 96 kHz.
const MAX_SLOTS: usize = 8 * 38400_usize.div_ceil(BLOCK);

// Look ahead within the existing ring, not by delaying device output.
// A window is 5.3 ms at 48 kHz and never straddles a transport block.
const WINDOW: usize = BLOCK / 4;
const PEAK: f32 = 0.98;

struct PeakGuard {
    limits: [f32; MAX_SLOTS * (BLOCK / WINDOW)],
    maximum: f32,
    ceiling: f32,
    release_per_frame: f32,
}

impl PeakGuard {
    // Scan each incoming sample once, not on every device callback.
    // Only valid frames contribute; the final slot may contain old PCM.
    fn record(&mut self, slot: usize, block: &[f32; BLOCK * 2], frames: usize) {
        let (left, right) = block.split_at(BLOCK);
        for start in (0..frames).step_by(WINDOW) {
            let end = (start + WINDOW).min(frames);
            let peak = left[start..end]
                .iter()
                .chain(&right[start..end])
                .fold(0.0_f32, |peak, x| peak.max(x.abs()));
            self.limits[(slot * BLOCK + start) / WINDOW] = if peak * self.maximum <= PEAK {
                self.maximum
            } else {
                PEAK / peak
            };
        }
    }

    // Finish any attack before the protected window. A constant ceiling
    // throughout that window keeps release independent of callback splits.
    fn bounds(&mut self, head: usize, queued: usize, capacity: usize, count: usize) -> (f32, f32) {
        let span = WINDOW - head % WINDOW;
        let here = self.limits[head / WINDOW];
        let next = if queued > span {
            self.limits[((head + span) % capacity) / WINDOW]
        } else {
            self.maximum
        };
        let from = self.ceiling.min(here);
        let target = here.min(next);
        self.ceiling = if target < from {
            from + (target - from) * (count as f32 / span as f32)
        } else {
            target.min(from + self.release_per_frame * count as f32)
        };
        (from, self.ceiling)
    }
}

struct Sink {
    pcm: Box<[[f32; BLOCK * 2]]>,
    output: [f32; BLOCK * 2],
    head: usize,
    queued: usize,
    boost: f32,
    gain: f32,
    target: f32,
    ramp: usize,
    guard: Option<PeakGuard>,
    minimum: usize,
    gaps: usize,
    missing: usize,
    starving: bool,
}
impl Sink {
    fn new(slots: usize) -> Self {
        Self {
            pcm: vec![[0.; BLOCK * 2]; slots].into_boxed_slice(),
            output: [0.; BLOCK * 2],
            head: 0,
            queued: 0,
            boost: 1.,
            gain: 1.,
            target: 1.,
            ramp: 0,
            guard: None,
            minimum: usize::MAX,
            gaps: 0,
            missing: 0,
            starving: false,
        }
    }

    fn enqueue(&mut self, frames: usize) {
        assert!(frames <= BLOCK && self.queued + frames <= BLOCK * self.pcm.len());
        if let Some(guard) = &mut self.guard {
            let slot = (self.head + self.queued) / BLOCK % self.pcm.len();
            guard.record(slot, &self.pcm[slot], frames);
        }
        self.queued += frames;
    }

    fn account(&mut self, frames: usize, draining: bool) -> usize {
        let valid = frames.min(self.queued);
        let gap = valid < frames && !draining;
        if !draining {
            self.minimum = self.minimum.min(self.queued.saturating_sub(frames));
        }
        if gap {
            self.gaps += usize::from(!self.starving);
            self.missing += frames - valid;
        }
        self.starving = gap;
        valid
    }

    fn consume(&mut self, frames: usize, draining: bool) -> usize {
        let valid = self.account(frames, draining);
        let (left, right) = self.output.split_at_mut(BLOCK);
        let mut start = 0;
        while start < valid {
            let block = &self.pcm[self.head / BLOCK];
            let offset = self.head % BLOCK;
            let mut n = (BLOCK - offset).min(valid - start);
            let (from, to) = if let Some(guard) = self.guard.as_mut() {
                n = n.min(WINDOW - offset % WINDOW);
                guard.bounds(self.head, self.queued, self.pcm.len() * BLOCK, n)
            } else {
                (1.0, 1.0)
            };
            // Keep constant gain loops independent for LLVM vectorization.
            let ramp = if from.min(to) < self.gain.max(self.target) {
                n
            } else {
                n.min(self.ramp)
            };
            for i in 0..ramp {
                if self.ramp > 0 {
                    self.gain += (self.target - self.gain) / self.ramp as f32;
                    self.ramp -= 1;
                    if self.ramp == 0 {
                        self.gain = self.target;
                    }
                }
                let ceiling = from + (to - from) * ((i + 1) as f32 / n as f32);
                let gain = self.gain.min(ceiling);
                left[start + i] = block[offset + i].mul_amp(gain);
                right[start + i] = block[BLOCK + offset + i].mul_amp(gain);
            }
            for (out, base) in [(&mut *left, 0), (&mut *right, BLOCK)] {
                let source = &block[base + offset + ramp..base + offset + n];
                for (sample, dest) in source.iter().zip(&mut out[start + ramp..start + n]) {
                    *dest = sample.mul_amp(self.gain);
                }
            }
            self.head = (self.head + n) % (BLOCK * self.pcm.len());
            self.queued -= n;
            start += n;
        }
        left[valid..frames].fill(0.);
        right[valid..frames].fill(0.);
        valid
    }
}

thread_local! { static SINK: RefCell<Sink> = RefCell::new(Sink::new(0)); }

#[unsafe(no_mangle)]
pub fn init(slots: usize, rate: usize, boost: f32) {
    assert!(rate > 0 && (1.0..=64.0).contains(&boost));
    assert!((1..=MAX_SLOTS).contains(&slots));
    SINK.with_borrow_mut(|s| {
        if s.pcm.is_empty() {
            *s = Sink::new(slots);
        } else {
            assert_eq!(s.pcm.len(), slots);
            // Only pushed frames are readable. Reset the cursors, gain and
            // meters without reallocating the ring or exposing old samples.
            let pcm = std::mem::take(&mut s.pcm);
            *s = Sink {
                pcm,
                ..Sink::new(0)
            };
        }
        s.boost = boost;
        s.gain = boost;
        s.target = boost;
        let maximum = boost;
        if maximum > 1.0 {
            s.guard = Some(PeakGuard {
                limits: [maximum; MAX_SLOTS * (BLOCK / WINDOW)],
                maximum,
                ceiling: maximum,
                release_per_frame: boost.min(3.0) / (rate as f32 * 0.08),
            });
        }
    })
}

#[unsafe(no_mangle)]
pub fn reserve() -> usize {
    SINK.with_borrow_mut(|s| {
        let end = s.head + s.queued;
        if end % BLOCK != 0 || s.queued + BLOCK > s.pcm.len() * BLOCK {
            return 0;
        }
        s.pcm[end / BLOCK % s.pcm.len()].as_mut_ptr() as usize
    })
}

#[unsafe(no_mangle)]
pub fn push(n: usize) {
    SINK.with_borrow_mut(|s| s.enqueue(n))
}

#[unsafe(no_mangle)]
pub fn volume(gain: f32, ramp: usize) {
    SINK.with_borrow_mut(|s| {
        assert!((0.0..=1.0).contains(&gain));
        let gain = gain * s.boost;
        s.ramp = ramp;
        s.target = gain;
        if ramp == 0 {
            s.gain = gain;
        }
    })
}

#[unsafe(no_mangle)]
pub fn pull(n: usize, draining: bool) -> usize {
    SINK.with_borrow_mut(|s| {
        assert!(n <= BLOCK);
        s.consume(n, draining);
        s.output.as_ptr() as usize
    })
}

// A seek can start inside the first transport block. Discard only its prefix.
#[unsafe(no_mangle)]
pub fn skip(frames: usize) {
    SINK.with_borrow_mut(|s| {
        assert!(s.head == 0 && frames < s.queued && frames < BLOCK);
        s.head = frames;
        s.queued -= frames;
    })
}

// While re-priming, hold the musical cursor and account for every device frame.
#[unsafe(no_mangle)]
pub fn wait(frames: usize) {
    SINK.with_borrow_mut(|s| {
        assert!(s.starving);
        s.missing += frames;
    })
}

#[unsafe(no_mangle)]
pub fn queued() -> usize {
    SINK.with_borrow(|s| s.queued)
}
#[unsafe(no_mangle)]
pub fn minimum() -> usize {
    SINK.with_borrow(|s| s.minimum)
}
#[unsafe(no_mangle)]
pub fn gaps() -> usize {
    SINK.with_borrow(|s| s.gaps)
}
#[unsafe(no_mangle)]
pub fn missing() -> usize {
    SINK.with_borrow(|s| s.missing)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_reserve_absorbs_consecutive_late_credits() {
        // Full reserve at 48 kHz. One 1024-frame block every 32 ms for
        // 192 intervals accumulates 2.048 seconds of production deficit.
        let slots = 152;
        let intervals = 192;
        let mut s = Sink::new(slots);
        let mut position = 0;
        let mut produced = 0;
        for interval in 0..=intervals {
            while s.queued + BLOCK <= slots * BLOCK {
                let dest = &mut s.pcm[(s.head + s.queued) / BLOCK % slots];
                for i in 0..BLOCK {
                    dest[i] = produced as f32;
                    dest[i + BLOCK] = -(produced as f32);
                    produced += 1;
                }
                s.queued += BLOCK;
                if interval > 0 && interval < intervals {
                    break;
                }
            }
            for _ in 0..if interval < intervals { 12 } else { slots * 8 } {
                s.consume(128, interval == intervals);
                for i in 0..128 {
                    assert_eq!(s.output[i], position as f32);
                    assert_eq!(s.output[BLOCK + i], -(position as f32));
                    position += 1;
                }
            }
        }
        assert_eq!(position, produced);
        assert_eq!((s.gaps, s.missing, s.minimum), (0, 0, 55 * BLOCK));
    }

    #[test]
    fn seek_prefix_and_recovery_do_not_consume_waiting_frames() {
        init(2, 48000, 1.0);
        SINK.with_borrow_mut(|s| s.pcm[0][1000] = 0.5);
        push(BLOCK);
        skip(1000);
        pull(128, false);
        SINK.with_borrow(|s| assert_eq!(s.output[0], 0.5));
        push(BLOCK);
        wait(128);
        assert_eq!((gaps(), missing(), queued()), (1, 232, BLOCK));
        pull(128, false);
        assert_eq!(queued(), BLOCK - 128);
    }

    #[test]
    fn manual_gain_preserves_quiet_dynamics_and_exposes_real_starvation() {
        init(MAX_SLOTS, 96000, 12.0);
        volume(0.5, 0);
        SINK.with_borrow_mut(|s| {
            s.pcm[0][..BLOCK].fill(0.001);
            s.pcm[0][BLOCK..].fill(-0.01);
        });
        push(BLOCK);
        pull(BLOCK, false);
        SINK.with_borrow(|s| {
            assert_eq!(s.output[0], 0.001 * 6.0);
            assert_eq!(s.output[BLOCK], -0.01 * 6.0);
        });
        pull(128, false);
        pull(128, false);
        assert_eq!((gaps(), missing()), (1, 256));
    }

    #[test]
    fn adjusting_volume_ramps_the_queued_stereo_pair() {
        init(1, 48000, 3.0);
        SINK.with_borrow_mut(|s| {
            s.pcm[0][..BLOCK].fill(0.125);
            s.pcm[0][BLOCK..].fill(-0.0625);
        });
        push(BLOCK);
        volume(1.0, 0);
        pull(1, false);
        volume(0.5, 4);
        pull(6, false);
        SINK.with_borrow(|s| {
            assert_eq!(s.output[0], 0.328125);
            assert_eq!(s.output[3], 0.1875);
            for i in 0..6 {
                assert_eq!(s.output[i + BLOCK], -s.output[i] / 2.);
            }
            assert_eq!(s.queued, BLOCK - 7);
        });
    }

    #[test]
    fn full_scale_is_independent_of_normalized_volume() {
        for (maximum, level, expected) in [
            (1.0, 1.0, 1.0),
            (2.0, 0.5, 1.0),
            (3.0, 1.0 / 3.0, 1.0),
            (3.0, 0.5, 1.5),
            (3.0, 1.0, 3.0),
            (4.5, 1.0, 4.5),
        ] {
            init(1, 48000, maximum);
            SINK.with_borrow_mut(|s| s.pcm[0].fill(0.125));
            push(BLOCK);
            volume(level, 0);
            pull(BLOCK, true);
            SINK.with_borrow(|s| assert!(s.output.iter().all(|&x| x == 0.125 * expected)));
        }
    }

    #[test]
    fn boost_preserves_balance_across_blocks_and_ignores_padding() {
        init(2, 48000, 3.0);
        SINK.with_borrow_mut(|s| {
            s.pcm[0][..BLOCK].fill(0.125);
            s.pcm[0][BLOCK..].fill(-0.25);
            s.pcm[1].fill(10.0);
            s.pcm[1][0] = 0.4;
            s.pcm[1][BLOCK] = -0.8;
        });
        push(BLOCK);
        push(1);
        pull(BLOCK, true);
        SINK.with_borrow(|s| {
            assert_eq!((s.output[0], s.output[BLOCK]), (0.375, -0.75));
            assert!(s.output[BLOCK - 1] < 0.375);
            assert!(s.output[..BLOCK].windows(2).all(|pair| pair[1] <= pair[0]));
        });
        pull(128, true);
        SINK.with_borrow(|s| {
            assert!((s.output[BLOCK] + PEAK).abs() < 1e-6);
            assert_eq!(s.output[BLOCK], -2.0 * s.output[0]);
            assert_eq!((s.queued, s.missing), (0, 0));
        });
    }

    #[test]
    fn boosted_volume_and_mute_advance_through_a_wrapped_slot() {
        init(1, 48000, 2.0);
        SINK.with_borrow_mut(|s| s.pcm[0].fill(0.25));
        push(BLOCK);
        volume(0.5, 0);
        pull(128, false);
        SINK.with_borrow(|s| assert_eq!(s.output[BLOCK], 0.25));
        volume(0.0, 240);
        pull(BLOCK - 128, false);
        SINK.with_borrow(|s| assert_eq!((s.output[240], s.queued), (0., 0)));
        volume(1.0, 0);
        push(1);
        pull(1, true);
        SINK.with_borrow(|s| assert_eq!((s.output[0], s.output[BLOCK]), (0.5, 0.5)));
    }

    #[test]
    fn reuse_discards_partial_frames_ramp_and_meter() {
        init(2, 48000, 3.0);
        let first = reserve();
        SINK.with_borrow_mut(|s| s.pcm[0].fill(1.0));
        push(100);
        pull(128, false);
        assert_eq!(missing(), 28);
        volume(0.0, 240);
        init(2, 48000, 1.0);
        assert_eq!(reserve(), first);
        assert_eq!(
            (queued(), minimum(), gaps(), missing()),
            (0, usize::MAX, 0, 0)
        );
        pull(128, true);
        SINK.with_borrow(|s| {
            assert_eq!((s.gain, s.ramp), (1.0, 0));
            assert!(s.output.iter().all(|&v| v == 0.0));
        });
    }

    #[test]
    fn partial_blocks_gain_and_gap_accounting() {
        let mut s = Sink::new(2);
        s.pcm[0].fill(1.0);
        s.pcm[1].fill(0.5);
        s.queued = BLOCK + 5;
        s.target = 0.5;
        s.ramp = 4;
        s.consume(7, false);
        assert_eq!(&s.output[..5], &[0.875, 0.75, 0.625, 0.5, 0.5]);
        s.consume(BLOCK, false);
        assert_eq!(
            &s.output[BLOCK - 7..BLOCK],
            &[0.25, 0.25, 0.25, 0.25, 0.25, 0., 0.]
        );
        s.consume(5, false);
        assert_eq!((s.gaps, s.missing, s.minimum), (1, 7, 0));
        s.consume(9, true);
        assert_eq!(s.missing, 7);
    }
}
