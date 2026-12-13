use crate::{
    BLOCK,
    bank::Bank,
    cache::Cache,
    program::{Command, Plan},
    timeline::Score,
};
use crate::{instrument::SoundFont, synth::Synth};
use dasp_sample::Sample;

const QUANTUM: usize = 64;
// Long uninterrupted pedal passages keep hundreds of stereo layers alive.
const VOICES: usize = 4096;

pub struct Renderer {
    font: SoundFont,
    pub cache: Cache,
    rate: u32,
    song: Option<Song>,
    guard: Option<PeakGuard>,
    ahead: [f32; BLOCK * 2],
    buffered: Option<usize>,
}

const WINDOW: usize = BLOCK / 4;
const PEAK: f32 = 0.98;

struct PeakGuard {
    boost: f32,
    ceiling: f32,
    release: f32,
}

impl PeakGuard {
    fn new(boost: f32, rate: u32) -> Self {
        Self {
            boost,
            ceiling: boost,
            release: boost.min(3.0) / (rate as f32 * 0.08),
        }
    }

    fn limit(&self, pcm: &[f32; BLOCK * 2], start: usize, end: usize) -> f32 {
        let peak = pcm[start..end]
            .iter()
            .chain(&pcm[BLOCK + start..BLOCK + end])
            .fold(0.0_f32, |peak, x| peak.max(x.abs()));
        if peak * self.boost <= PEAK {
            self.boost
        } else {
            PEAK / peak
        }
    }

    // Reach the next window's ceiling before its first sample. Never scan
    // padding in the final block or restart the envelope at transfer seams.
    fn apply(
        &mut self,
        pcm: &mut [f32; BLOCK * 2],
        frames: usize,
        ahead: &[f32; BLOCK * 2],
        available: usize,
    ) {
        let mut here = self.limit(pcm, 0, WINDOW.min(frames));
        for start in (0..frames).step_by(WINDOW) {
            let end = (start + WINDOW).min(frames);
            let next = if end < frames {
                self.limit(pcm, end, (end + WINDOW).min(frames))
            } else {
                self.limit(ahead, 0, WINDOW.min(available))
            };
            let from = self.ceiling.min(here);
            let count = (end - start) as f32;
            self.ceiling = here.min(next).min(from + self.release * count);
            let step = (self.ceiling - from) / count;
            for channel in pcm.as_chunks_mut::<BLOCK>().0 {
                for (i, sample) in channel[start..end].iter_mut().enumerate() {
                    *sample = sample.mul_amp(from + step * (i + 1) as f32);
                }
            }
            here = next;
        }
    }
}

struct Song {
    synth: Synth,
    plan: Plan,
    position: u32,
    next: usize,
    draining: bool,
    silent: u32,
}

impl Renderer {
    pub fn new(bank: Bank, rate: u32, budget: usize) -> Self {
        Self {
            font: bank.font,
            cache: Cache::new(bank.bytes, bank.samples, budget, VOICES),
            rate,
            song: None,
            guard: None,
            ahead: [0.; BLOCK * 2],
            buffered: None,
        }
    }

    // Drop the plan, effects, active voices and pending decode, but keep
    // the bank and its unpinned sample pages available for the next song.
    pub fn clear_song(&mut self) {
        self.song = None;
        self.guard = None;
        self.buffered = None;
        self.cache.reset();
    }

    pub fn prepare(&mut self, score: Score) -> Result<(), &'static str> {
        self.prepare_with_boost(score, 1.)
    }

    pub fn prepare_with_boost(&mut self, score: Score, boost: f32) -> Result<(), &'static str> {
        if !(1.0..=64.0).contains(&boost) {
            return Err("invalid output boost");
        }
        self.clear_song();
        self.guard = (boost > 1.).then(|| PeakGuard::new(boost, self.rate));
        let synth = Synth::new(self.rate, VOICES);
        let plan = Plan::new(score, &self.font);
        self.song = Some(Song {
            synth,
            plan,
            position: 0,
            next: 0,
            draining: false,
            silent: 0,
        });
        Ok(())
    }

    pub fn predict(&mut self, frames: u32) -> Result<bool, &'static str> {
        let song = self.song.as_ref().ok_or("no MIDI")?;
        self.cache.predict(
            &song.plan.events,
            song.next,
            song.position.saturating_add(frames),
        )
    }

    pub fn render(&mut self, output: &mut [f32; 2 * BLOCK]) -> Result<usize, &'static str> {
        let song = self.song.as_mut().ok_or("no MIDI")?;
        let Some(guard) = &mut self.guard else {
            return song.block(&mut self.cache, self.rate, output);
        };
        let frames = if let Some(n) = self.buffered {
            output.copy_from_slice(&self.ahead);
            n
        } else {
            song.block(&mut self.cache, self.rate, output)?
        };
        let available = if frames == BLOCK {
            song.block(&mut self.cache, self.rate, &mut self.ahead)?
        } else {
            0
        };
        self.buffered = Some(available);
        guard.apply(output, frames, &self.ahead, available);
        Ok(frames)
    }
}

impl Song {
    fn block(
        &mut self,
        cache: &mut Cache,
        rate: u32,
        output: &mut [f32; 2 * BLOCK],
    ) -> Result<usize, &'static str> {
        let (left, right) = output.split_at_mut(BLOCK);
        let mut count = 0;
        let (left, _) = left.as_chunks_mut::<QUANTUM>();
        let (right, _) = right.as_chunks_mut::<QUANTUM>();
        for (l, r) in left.iter_mut().zip(right) {
            if self.silent >= rate / 4 {
                break;
            }
            self.quantum(cache, l, r)?;
            count += QUANTUM;
        }
        Ok(count)
    }

    fn dispatch(&mut self, cache: &mut Cache) -> Result<(), &'static str> {
        while let Some((frame, command)) = self.plan.events.get(self.next) {
            if *frame > self.position {
                break;
            }
            match command {
                Command::Send(event) => self.synth.send_event(*event),
                Command::Note {
                    channel,
                    key,
                    vel,
                    preset,
                } => {
                    cache.admit(preset.samples(*key, *vel), self.next, |pins| {
                        self.synth.start_note(*channel, *key, *vel, preset, pins)
                    })?;
                }
            }
            self.next += 1;
        }
        if !self.draining && self.position >= self.plan.end {
            self.synth.release_all();
            self.draining = true;
        }
        Ok(())
    }

    fn quantum(
        &mut self,
        cache: &mut Cache,
        left: &mut [f32],
        right: &mut [f32],
    ) -> Result<(), &'static str> {
        let start = self.position;
        let end = start + QUANTUM as u32;
        while self.position < end {
            self.dispatch(cache)?;
            let mut until = end;
            if let Some((frame, _)) = self.plan.events.get(self.next) {
                until = until.min(*frame);
            }
            if !self.draining {
                until = until.min(self.plan.end);
            }
            let range = (self.position - start) as usize..(until - start) as usize;
            self.synth
                .segment(&mut left[range.clone()], &mut right[range]);
            self.position = until;
        }
        let mut peak = 0f32;
        for x in left.iter().chain(right.iter()) {
            if !x.is_finite() {
                return Err("non-finite render");
            }
            peak = peak.max(x.abs());
        }
        // Drain active releases first, then require sustained silence
        // on both effect returns, not just a quiet final note.
        if self.draining && !self.synth.sounding() && peak < 0.000001 {
            self.silent += QUANTUM as u32;
        } else {
            self.silent = 0;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timeline::MidiEvent;

    #[test]
    fn linked_ceiling_crosses_block_and_ignores_unused_tail() {
        let mut guard = PeakGuard::new(9., 48000);
        let mut pcm = [0.01; BLOCK * 2];
        let mut next = [10.; BLOCK * 2];
        next[..64].fill(0.25);
        next[BLOCK..BLOCK + 64].fill(-0.5);
        guard.apply(&mut pcm, BLOCK, &next, 64);
        assert!((pcm[0] - 0.09).abs() < 1e-6);
        assert!((pcm[BLOCK - 1] - 0.0196).abs() < 1e-6);
        guard.apply(&mut next, 64, &pcm, 0);
        for i in 0..64 {
            assert!((next[i] - 0.49).abs() < 1e-6);
            assert!((next[BLOCK + i] + PEAK).abs() < 1e-6);
        }
        assert_eq!(next[64], 10.);
    }

    #[test]
    fn linked_ceiling_recovers_gradually_and_never_exceeds_boost() {
        let mut guard = PeakGuard::new(9., 48000);
        let mut pcm = [0.01; BLOCK * 2];
        pcm[0] = -1.;
        let quiet = [0.01; BLOCK * 2];
        guard.apply(&mut pcm, BLOCK, &quiet, BLOCK);
        assert!((pcm[0] + PEAK).abs() < 1e-6);
        assert!((pcm[WINDOW] - 0.01 * (PEAK + guard.release)).abs() < 1e-6);
        for _ in 0..12 {
            pcm = quiet;
            guard.apply(&mut pcm, BLOCK, &quiet, BLOCK);
        }
        assert!((pcm[BLOCK - 1] - 0.09).abs() < 1e-6);
    }

    #[test]
    fn stereo_passage() {
        for name in ["MuseScore_General", "SalamanderGrandPiano"] {
            let bank =
                Bank::index(std::fs::read(format!("../../static/soundfont/{name}.sf3")).unwrap())
                    .unwrap();
            let mut r = Renderer::new(bank, 48000, 128 << 20);
            r.prepare(Score {
                events: vec![(
                    65,
                    MidiEvent::NoteOn {
                        channel: 0,
                        key: 60,
                        vel: 90,
                    },
                )],
                end: 48000,
                saturated_velocities: 0,
            })
            .unwrap();
            let mut pcm = [0.; 2 * BLOCK];
            let mut peaks = [0f32; 2];
            for _ in 0..48 {
                while r.predict(96000).unwrap() {}
                assert_eq!(r.render(&mut pcm).unwrap(), BLOCK);
                for (peak, side) in peaks.iter_mut().zip(pcm.as_chunks::<BLOCK>().0) {
                    for x in side {
                        *peak = peak.max(x.abs());
                    }
                }
            }
            assert!(
                peaks.iter().all(|p| (0.0001..1.).contains(p)),
                "{name}: {peaks:?}"
            );
        }
    }
}
