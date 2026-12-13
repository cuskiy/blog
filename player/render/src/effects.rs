//! One shared pair of returns. The direct signal never enters this bus.
use freeverb::Freeverb;

pub struct Effects {
    room: Freeverb<f32>,
    delay: Vec<f32>,
    head: usize,
    phase: f32,
    rate: f32,
}

impl Effects {
    pub fn new(rate: u32) -> Self {
        let mut room = Freeverb::new(rate as usize);
        room.set_dry(0.);
        // Freeverb multiplies its wet control by three.
        room.set_wet(0.72 / 3.);
        Self {
            room,
            delay: vec![0.; rate as usize / 40],
            head: 0,
            phase: 0.,
            rate: rate as f32,
        }
    }

    pub fn mix(&mut self, sends: [f32; 2], left: &mut f32, right: &mut f32) {
        let (l, r) = self.room.tick((sends[0], 0.));
        self.delay[self.head] = sends[1];
        // Two complementary 17–23 ms fractional delays, no feedback.
        let sweep = self.phase.sin() * 0.003;
        let tap = |offset: f32| {
            let delay = (0.020 + offset) * self.rate;
            let a = (self.head + self.delay.len() - delay as usize) % self.delay.len();
            let b = if a == 0 { self.delay.len() - 1 } else { a - 1 };
            self.delay[a] + (self.delay[b] - self.delay[a]) * delay.fract()
        };
        *left += l + tap(sweep);
        *right += r + tap(-sweep);
        self.head = (self.head + 1) % self.delay.len();
        self.phase = (self.phase + std::f32::consts::TAU * 0.3 / self.rate) % std::f32::consts::TAU;
    }
}
