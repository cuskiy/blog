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
    range: f32,
}

impl Default for Channel {
    fn default() -> Self {
        let mut cc = [0; 128];
        cc[7] = 100;
        cc[10] = 64;
        cc[11] = 127;
        cc[100] = 127;
        cc[101] = 127;
        Self {
            cc,
            pressure: 0,
            poly: [0; 128],
            bend: 8192,
            range: 2.,
        }
    }
}

impl Channel {
    pub fn control(&mut self, ctrl: u8, value: u8) {
        self.cc[usize::from(ctrl)] = value;
        match ctrl {
            121 => {
                let old = self.cc;
                *self = Self::default();
                for i in [7, 10, 91, 93] {
                    self.cc[i] = old[i];
                }
            }
            98 | 99 => self.cc[100..102].fill(127),
            6 | 38 if self.cc[100..102] == [0, 0] => {
                self.range = (f32::from(self.cc[6]) + f32::from(self.cc[38]) / 100.).min(127.);
            }
            _ => {}
        }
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
            General(PitchWheelSensitivity) => self.range,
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
