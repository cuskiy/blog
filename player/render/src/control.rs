use crate::instrument::{Params, Region};
use soundfont::raw::{
    ControllerPalette, GeneralPalette::*, GeneratorType::*, ModulatorSource, ModulatorTransform,
    SourceType,
};

#[derive(Clone, Copy)]
pub struct Channel {
    pub cc: [u8; 128],
    pub pressure: u8,
    pub poly: [u8; 128],
    pub bend: u16,
    bend_cents: u16,
    fine: u16,
    coarse: u16,
}

impl Default for Channel {
    fn default() -> Self {
        let mut cc = [0; 128];
        cc[7] = 100;
        cc[10] = 64;
        cc[11] = 127;
        cc[98..=101].fill(127);
        Self {
            cc,
            pressure: 0,
            poly: [0; 128],
            bend: 8192,
            bend_cents: 200,
            fine: 8192,
            coarse: 64,
        }
    }
}

impl Channel {
    pub fn control(&mut self, ctrl: u8, value: u8) {
        let index = usize::from(ctrl);
        self.cc[index] = value;
        if ctrl < 32 {
            self.cc[index + 32] = 0;
        }
        match ctrl {
            6 | 38 | 96 | 97 => self.data_entry(ctrl, value),
            98 | 99 => self.cc[100..=101].fill(127),
            100 | 101 => self.cc[98..=99].fill(127),
            121 => {
                // RP-015 resets performance controls and selection, not the
                // mix, sound and effect controls or stored parameter values.
                let initial = Self::default();
                self.bend = initial.bend;
                self.pressure = 0;
                self.poly.fill(0);
                for (i, cc) in self.cc.iter_mut().enumerate() {
                    if !matches!(i, 0 | 7 | 10 | 32 | 39 | 42 | 70..=79 | 91..=95 | 120..=127) {
                        *cc = initial.cc[i];
                    }
                }
            }
            _ => {}
        }
    }

    fn data_entry(&mut self, ctrl: u8, value: u8) {
        // Store each RPN in its own smallest unit (RP-018). A fine edit
        // must not pick up the MSB last sent to a different parameter.
        let (param, units, limit) = match (self.cc[101], self.cc[100]) {
            (0, 0) => (&mut self.bend_cents, 100, 12700),
            (0, 1) => (&mut self.fine, 128, 16383),
            (0, 2) => (&mut self.coarse, 1, 127),
            _ => return,
        };
        let value = u16::from(value);
        *param = match ctrl {
            6 => value * units,
            38 if units > 1 => *param / units * units + value.min(units - 1),
            96 => *param + 1,
            97 => param.saturating_sub(1),
            _ => return,
        }
        .min(limit);
    }

    fn source(&self, src: ModulatorSource, key: u8, vel: u8, played: u8) -> f32 {
        use ControllerPalette::{General, Midi};
        let x = match src.controller_palette {
            General(NoController) => return 1.,
            General(NoteOnKeyNumber) => f32::from(key),
            General(NoteOnVelocity) => f32::from(vel),
            General(PolyPressure) => f32::from(self.poly[usize::from(played)]),
            General(ChannelPressure) => f32::from(self.pressure),
            General(PitchWheel) => f32::from(self.bend),
            General(PitchWheelSensitivity) => f32::from(self.bend_cents) / 100.,
            Midi(i) => f32::from(self.cc[usize::from(i)]),
            General(Unknown(_) | Link) => unreachable!("validated route"),
        };
        let center = if src.controller_palette == General(PitchWheel) {
            8192.
        } else {
            64.
        };
        let mut value = if src.is_bipolar() {
            (x - center) / if x < center { center } else { center - 1. }
        } else {
            x / (2. * center - 1.)
        };
        if src.is_negative() {
            value = if src.is_bipolar() { -value } else { 1. - value };
        }
        let concave = |v: f32| {
            if v >= 1. {
                1.
            } else {
                (-40. / 96. * (1. - v).log10()).min(1.)
            }
        };
        let v = value.abs();
        match src.ty {
            SourceType::Linear => value,
            SourceType::Concave => concave(v).copysign(value),
            SourceType::Convex => (1. - concave(1. - v)).copysign(value),
            SourceType::Switch if src.is_bipolar() => 1_f32.copysign(value),
            SourceType::Switch => {
                if value >= 0.5 {
                    1.
                } else {
                    0.
                }
            }
            SourceType::Unknown(_) => unreachable!("validated curve"),
        }
    }

    pub fn params(&self, region: &Region, played: u8, velocity: u8) -> (Params, u8) {
        let mut p = region.params;
        // Tuning shifts pitch, never the played key or zone selection.
        p.add(CoarseTune, f32::from(self.coarse) - 64.);
        p.add(FineTune, (f32::from(self.fine) - 8192.) * (100. / 8192.));
        let fixed = |g, fallback| {
            if p.get(g) < 0. {
                fallback
            } else {
                p.get(g).min(127.) as u8
            }
        };
        let key = fixed(Keynum, played);
        let vel = fixed(Velocity, velocity);
        let read = |src| self.source(src, key, vel, played);
        for route in &region.routes {
            let amount = read(route.src) * read(route.amt_src) * f32::from(route.amount);
            p.add(
                route.dest,
                if route.transform == ModulatorTransform::Absolute {
                    amount.abs()
                } else {
                    amount
                },
            );
        }
        (p, key)
    }
}
