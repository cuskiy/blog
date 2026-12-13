//! One shared pair of returns. The direct signal never enters this bus.
use crate::pcm::Sinc;
use freeverb::Freeverb;
use std::f64::consts::TAU;

// Halve only the side component of the returns. Keep their mono sum.
const WIDTH: f32 = 0.5;
const SWEEP_FRAMES: u64 = 64;

pub struct Effects {
    room: Freeverb<f32>,
    room_tail: usize,
    delay: Vec<f32>,
    chorus_tail: usize,
    head: usize,
    frame: u64,
    sweep: f64,
    sweep_step: f64,
    rate: usize,
}

impl Effects {
    pub fn new(rate: u32) -> Self {
        let rate = rate as usize;
        let mut room = Freeverb::new(rate);
        room.set_dry(0.);
        // Freeverb multiplies its wet control by three. Shorten the decay
        // without boosting the attack or filtering the direct sound.
        room.set_wet(0.72 / 3.);
        room.set_room_size(0.35);
        room.set_width(WIDTH);
        Self {
            room,
            room_tail: 0,
            delay: vec![0.; (rate / 40).next_power_of_two()],
            chorus_tail: 0,
            head: 0,
            frame: 0,
            sweep: 0.,
            sweep_step: 0.,
            rate,
        }
    }

    pub fn mix(&mut self, sinc: &Sinc, sends: [f32; 2], left: &mut f32, right: &mut f32) {
        let [room, chorus] = sends;
        if room != 0. || self.room_tail != 0 {
            let (l, r) = self.room.tick((room, 0.));
            *left += l;
            *right += r;
            // Wait for a quarter-second below -240 dBFS on both returns,
            // not merely a gap in the input or between reflections.
            if room != 0. || l.abs().max(r.abs()) >= 1e-12 {
                self.room_tail = self.rate / 4;
            } else {
                self.room_tail -= 1;
            }
        }

        // Keep musical time even when the entire delay line is empty.
        let frame = self.frame;
        self.frame += 1;
        let waking = self.chorus_tail == 0;
        if chorus != 0. {
            self.chorus_tail = self.delay.len();
        } else if self.chorus_tail != 0 {
            self.chorus_tail -= 1;
        } else {
            return;
        }
        self.delay[self.head] = chorus;
        // Complementary 19–21 ms taps, no feedback. The smaller excursion
        // reduces pitch wander; both taps use the sampler's Lanczos kernel.
        let rate = self.rate as f64;
        // Interpolate the slow LFO, not the audio. At 0.3 Hz the worst
        // chord error over 64 frames is below 0.00023 samples even at 8 kHz.
        if waking || frame.is_multiple_of(SWEEP_FRAMES) {
            let offset = |t: u64| (t as f64 * (TAU * 0.3) / rate).sin() * rate * 0.001;
            self.sweep = offset(frame);
            self.sweep_step = (offset(frame + SWEEP_FRAMES) - self.sweep) / SWEEP_FRAMES as f64;
        }
        let a = sinc.delay(&self.delay, self.head, 0.020 * rate + self.sweep);
        let b = sinc.delay(&self.delay, self.head, 0.020 * rate - self.sweep);
        self.sweep += self.sweep_step;
        let mid = (a + b) * 0.5;
        let side = (a - b) * (0.5 * WIDTH);
        *left += mid + side;
        *right += mid - side;
        self.head = (self.head + 1) & (self.delay.len() - 1);
    }
}
