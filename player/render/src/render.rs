use crate::{
    BLOCK,
    bank::Bank,
    cache::Cache,
    program::{Command, Plan},
    timeline::Score,
};
use crate::{instrument::SoundFont, synth::Synth};

const QUANTUM: usize = 64;
// Long uninterrupted pedal passages keep hundreds of stereo layers alive.
const VOICES: usize = 4096;

pub struct Renderer {
    font: SoundFont,
    pub cache: Cache,
    rate: u32,
    song: Option<Song>,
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
        }
    }

    pub fn prepare(&mut self, score: Score) -> Result<(), &'static str> {
        self.song = None;
        self.cache.reset();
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
        let (left, right) = output.split_at_mut(BLOCK);
        let mut count = 0;
        let (left, _) = left.as_chunks_mut::<QUANTUM>();
        let (right, _) = right.as_chunks_mut::<QUANTUM>();
        for (l, r) in left.iter_mut().zip(right) {
            if song.silent >= self.rate / 4 {
                break;
            }
            song.quantum(&mut self.cache, l, r)?;
            count += QUANTUM;
        }
        Ok(count)
    }
}

impl Song {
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
