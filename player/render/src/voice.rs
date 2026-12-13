use crate::{
    control::Channel,
    instrument::{Params, Region},
    pcm::{Pcm, Reader, Sinc},
};
use biquad::{Biquad, Coefficients, DirectForm1, ToHertz, Type};
use soundfont::raw::GeneratorType::*;
use std::sync::Arc;

fn ratio(cents: f32) -> f32 {
    (cents / 1200.).exp2()
}
fn hz(cents: f32) -> f32 {
    440. * ratio(cents - 6900.)
}
fn gain(cb: f32) -> f32 {
    10_f32.powf(-cb / 200.)
}

fn frames(rate: f32, tc: f32) -> u32 {
    if tc <= -32768. {
        0
    } else {
        (rate * ratio(tc.clamp(-12000., 8000.))).round() as u32
    }
}

// Timecents specify full excursions: decay stops at sustain, not after a
// full excursion rescaled to the sustain level. Volume decays in dB;
// modulation uses a linear ramp.
struct Envelope {
    delay: u32,
    attack: u32,
    hold: u32,
    decay: u32,
    release: u32,
    sustain: f32,
    value: f32,
    step: f32,
    volume: bool,
    released: bool,
}

impl Envelope {
    fn new(p: &Params, key: u8, rate: f32, volume: bool) -> Self {
        let [
            delay,
            attack,
            hold,
            decay,
            sustain,
            release,
            key_hold,
            key_decay,
        ] = if volume {
            [
                DelayVolEnv,
                AttackVolEnv,
                HoldVolEnv,
                DecayVolEnv,
                SustainVolEnv,
                ReleaseVolEnv,
                KeynumToVolEnvHold,
                KeynumToVolEnvDecay,
            ]
        } else {
            [
                DelayModEnv,
                AttackModEnv,
                HoldModEnv,
                DecayModEnv,
                SustainModEnv,
                ReleaseModEnv,
                KeynumToModEnvHold,
                KeynumToModEnvDecay,
            ]
        };
        let scale = 60. - f32::from(key);
        let time = |g| frames(rate, p.get(g));
        let decay = frames(rate, p.get(decay) + p.get(key_decay) * scale);
        let level = p.get(sustain).clamp(0., 1000.);
        Self {
            delay: time(delay),
            attack: time(attack),
            hold: frames(rate, p.get(hold) + p.get(key_hold) * scale),
            decay,
            release: time(release),
            sustain: if volume {
                gain(level)
            } else {
                1. - level / 1000.
            },
            value: if time(attack) == 0 { 1. } else { 0. },
            step: Self::slope(volume, decay),
            volume,
            released: false,
        }
    }

    fn slope(volume: bool, count: u32) -> f32 {
        let n = count.max(1) as f32;
        if volume { gain(1000. / n) } else { -1. / n }
    }

    fn release(&mut self, fast: Option<u32>) {
        if !self.released || fast.is_some() {
            self.released = true;
            if let Some(limit) = fast {
                self.release = self.release.min(limit);
            }
            self.step = Self::slope(self.volume, self.release);
        }
    }

    fn fall(&mut self) {
        if self.volume {
            self.value *= self.step;
        } else {
            self.value += self.step;
        }
    }

    fn next(&mut self) -> f32 {
        if self.released {
            if self.delay > 0 {
                self.release = 0;
                return 0.;
            }
            let now = self.value;
            if self.release == 0 {
                return 0.;
            }
            self.release -= 1;
            self.fall();
            self.value = self.value.max(0.);
            return now;
        }
        if self.delay > 0 {
            self.delay -= 1;
            return 0.;
        }
        if self.attack > 0 {
            let now = self.value;
            self.value += (1. - now) / self.attack as f32;
            self.attack -= 1;
            return now;
        }
        if self.hold > 0 {
            self.hold -= 1;
            self.value = 1.;
        } else if self.decay > 0 && self.value > self.sustain {
            self.decay -= 1;
            self.fall();
            self.value = self.value.max(self.sustain);
        } else {
            self.value = self.sustain;
        }
        self.value
    }
}

fn lfo(time: u32, delay: u32, freq: f32, rate: f32) -> f32 {
    let phase = (time.saturating_sub(delay) as f32 * freq / rate + 0.25).fract();
    1. - 4. * (phase - 0.5).abs()
}

pub struct Voice {
    pub channel: u8,
    pub key: u8,
    // One-based FIFO position among strikes of this key; zero after key-up.
    pub key_order: u32,
    pub captured: bool,
    pub class: u8,
    pub preset: (u32, u32),
    velocity: u8,
    region: Arc<Region>,
    reader: Reader,
    rate: f32,
    params: Params,
    volume: Envelope,
    modulation: Option<Envelope>,
    filter: DirectForm1<f32>,
    cutoff: f32,
    frame: u32,
    pitch: f32,
    gains: [f32; 4],
    target: [f32; 4],
    ramp: u32,
    update: bool,
    modulated: bool,
}

fn lowpass(rate: f32, cutoff: f32, q: f32) -> Coefficients<f32> {
    let freq = hz(cutoff.clamp(1500., 13500.)).min(0.49 * rate);
    let resonance = biquad::Q_BUTTERWORTH_F32 * gain(-q.clamp(0., 960.));
    Coefficients::<f32>::from_params(Type::LowPass, rate.hz(), freq.hz(), resonance)
        .expect("positive cutoff below Nyquist and positive Q")
}

pub struct Note {
    pub channel: u8,
    pub key: u8,
    pub key_order: u32,
    pub velocity: u8,
    pub preset: (u32, u32),
}

impl Voice {
    pub fn new(
        note: &Note,
        ch: &Channel,
        region: Arc<Region>,
        pcm: Arc<Pcm>,
        rate: f32,
    ) -> Result<Self, &'static str> {
        let (p, key) = ch.params(&region, note.key, note.velocity);
        let reader = Reader::new(pcm, region.loops, &p)?;
        let modulation = region
            .uses_mod_env
            .then(|| Envelope::new(&p, key, rate, false));
        let mut voice = Self {
            channel: note.channel,
            key: note.key,
            velocity: note.velocity,
            key_order: note.key_order,
            captured: false,
            class: p.get(ExclusiveClass) as u8,
            preset: note.preset,
            reader,
            region,
            rate,
            params: p,
            frame: 0,
            pitch: 0.,
            volume: Envelope::new(&p, key, rate, true),
            modulation,
            filter: DirectForm1::new(lowpass(rate, p.get(InitialFilterFc), p.get(InitialFilterQ))),
            cutoff: p.get(InitialFilterFc),
            gains: [0.; 4],
            target: [0.; 4],
            ramp: 0,
            update: true,
            modulated: false,
        };
        voice.tune(key);
        Ok(voice)
    }

    fn tune(&mut self, key: u8) {
        let p = &self.params;
        let root = if p.get(OverridingRootKey) >= 0. {
            p.get(OverridingRootKey)
        } else {
            f32::from(self.region.root)
        };
        let track = if root > 127. {
            0.
        } else {
            (f32::from(key) - root) * p.get(ScaleTuning)
        };
        self.pitch =
            track + 100. * p.get(CoarseTune) + p.get(FineTune) + f32::from(self.region.correction);
    }

    pub fn change(&mut self, ch: &Channel) {
        let (p, key) = ch.params(&self.region, self.key, self.velocity);
        if self.params.get(InitialFilterQ) != p.get(InitialFilterQ) {
            self.cutoff = f32::NAN;
        }
        self.params = p;
        self.tune(key);
        self.update = true;
    }

    pub fn release(&mut self, exclusive: bool) {
        let fast = exclusive.then_some((self.rate * 0.005) as u32);
        self.reader.release();
        self.volume.release(fast);
        if let Some(env) = &mut self.modulation {
            env.release(fast);
        }
    }

    // Control-rate modulation is tied to voice age, never to host block boundaries.
    fn refresh(&mut self, env: f32) {
        let p = &self.params;
        // Static voices need no periodic trigonometry. Channel changes
        // can activate a previously zero modulation route at any frame.
        let use_lfo = [ModLfoToPitch, ModLfoToFilterFc, ModLfoToVolume]
            .into_iter()
            .any(|g| p.get(g) != 0.);
        let use_vibrato = p.get(VibLfoToPitch) != 0.;
        self.modulated =
            use_lfo || use_vibrato || p.get(ModEnvToPitch) != 0. || p.get(ModEnvToFilterFc) != 0.;
        let wave = |delay, freq| {
            lfo(
                self.frame,
                frames(self.rate, p.get(delay)),
                hz(p.get(freq).clamp(-16000., 4500.)),
                self.rate,
            )
        };
        let modulation = if use_lfo {
            wave(DelayModLFO, FreqModLFO)
        } else {
            0.
        };
        let vibrato = if use_vibrato {
            wave(DelayVibLFO, FreqVibLFO)
        } else {
            0.
        };
        let cents = self.pitch
            + env * p.get(ModEnvToPitch)
            + modulation * p.get(ModLfoToPitch)
            + vibrato * p.get(VibLfoToPitch);
        let step = f64::from(self.region.rate) / f64::from(self.rate)
            * f64::from(ratio(cents.clamp(-24000., 24000.)));
        self.reader.set_step(step);
        let cutoff = p.get(InitialFilterFc)
            + env * p.get(ModEnvToFilterFc)
            + modulation * p.get(ModLfoToFilterFc);
        if self.cutoff != cutoff {
            self.filter
                .update_coefficients(lowpass(self.rate, cutoff, p.get(InitialFilterQ)));
            self.cutoff = cutoff;
        }
        // Pitch and filter modulation do not change pan or send levels.
        if !self.update && p.get(ModLfoToVolume) == 0. {
            return;
        }
        let pan = (p.get(Pan).clamp(-500., 500.) + 500.) * std::f32::consts::FRAC_PI_2 / 1000.;
        let level = 0.1
            * gain(
                (p.get(InitialAttenuation) - modulation * p.get(ModLfoToVolume)).clamp(0., 1440.),
            );
        let target = [
            level * pan.cos(),
            level * pan.sin(),
            level * p.get(ReverbEffectsSend).clamp(0., 1000.) / 1000.,
            level * p.get(ChorusEffectsSend).clamp(0., 1000.) / 1000.,
        ];
        if self.frame == 0 {
            self.gains = target;
        } else if target != self.target {
            self.ramp = 64;
        }
        self.target = target;
        self.update = false;
    }

    pub fn mix(&mut self, sinc: &Sinc, bus: &mut [[f64; 4]]) -> bool {
        for frame in bus {
            if self.volume.released && self.volume.release == 0 {
                return false;
            }
            let env = self.modulation.as_mut().map_or(0., Envelope::next);
            if self.update || (self.modulated && self.frame.is_multiple_of(64)) {
                self.refresh(env);
            }
            if self.volume.delay > 0 {
                self.volume.next();
                self.frame += 1;
                continue;
            }
            let Some(sample) = self.reader.next(sinc) else {
                return false;
            };
            if self.ramp > 0 {
                for (g, to) in self.gains.iter_mut().zip(self.target) {
                    *g += (to - *g) / self.ramp as f32;
                }
                self.ramp -= 1;
            }
            let value = self.filter.run(sample) * self.volume.next();
            for (sum, gain) in frame.iter_mut().zip(self.gains) {
                *sum += f64::from(value * gain);
            }
            self.frame += 1;
        }
        true
    }
}
