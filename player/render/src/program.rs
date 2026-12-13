//! Resolve notes once, before playback. Prediction and dispatch read the same plan.
use crate::{
    instrument::{Preset, SoundFont},
    timeline::{MidiEvent, Score},
};
use std::sync::Arc;

#[derive(Default, Clone, Copy)]
struct Channel {
    msb: u8,
    lsb: Option<u8>,
    bank: u32,
    program: u8,
    resolved: Option<usize>,
}

fn resolve(presets: &[Arc<Preset>], bank: u32, program: u8, drums: bool) -> usize {
    let find = |bank, program: u8| {
        presets
            .iter()
            .position(|p| p.bank == bank && p.program == u32::from(program))
    };
    let bank = if drums { 128 } else { bank };
    find(bank, program)
        .or_else(|| if drums { find(128, 0) } else { None })
        .or_else(|| find(0, program))
        .or_else(|| find(0, 0))
        .unwrap_or(0) // Bank::index requires a nonempty, sorted list of playable presets.
}

pub struct Plan {
    pub events: Vec<(u32, Command)>,
    pub end: u32,
}

pub enum Command {
    Note {
        channel: u8,
        key: u8,
        vel: u8,
        preset: Arc<Preset>,
    },
    Send(MidiEvent),
}

impl Plan {
    pub fn new(score: Score, font: &SoundFont) -> Self {
        let mut channels = [Channel::default(); 16];
        let mut events = Vec::with_capacity(score.events.len());
        for (frame, event) in score.events {
            let command = match event {
                MidiEvent::SystemReset => {
                    channels.fill(Channel::default());
                    Command::Send(event)
                }
                MidiEvent::ControlChange {
                    channel,
                    ctrl: 0,
                    value,
                } => {
                    let ch = &mut channels[usize::from(channel)];
                    ch.msb = value;
                    ch.lsb = None;
                    continue;
                }
                MidiEvent::ControlChange {
                    channel,
                    ctrl: 32,
                    value,
                } => {
                    channels[usize::from(channel)].lsb = Some(value);
                    continue;
                }
                MidiEvent::ProgramChange {
                    channel,
                    program_id,
                } => {
                    let ch = &mut channels[usize::from(channel)];
                    ch.program = program_id;
                    ch.resolved = None;
                    // Coarse-only SoundFonts use the MSB directly; a fine
                    // bank selection makes the pair a 14-bit number.
                    ch.bank = match ch.lsb {
                        None => u32::from(ch.msb),
                        Some(lsb) => (u32::from(ch.msb) << 7) | u32::from(lsb),
                    };
                    continue;
                }
                MidiEvent::NoteOn { channel, key, vel } => {
                    let ch = &mut channels[usize::from(channel)];
                    // A bank select takes effect only at program change.
                    let index = *ch.resolved.get_or_insert_with(|| {
                        resolve(font.presets(), ch.bank, ch.program, channel == 9)
                    });
                    let preset = font.presets()[index].clone();
                    Command::Note {
                        channel,
                        key,
                        vel,
                        preset,
                    }
                }
                _ => Command::Send(event),
            };
            events.push((frame, command));
        }

        Self {
            events,
            end: score.end,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bank::Bank;
    use MidiEvent::*;

    fn sequence(bank: &Bank) -> Vec<(u32, u32)> {
        let on = |channel| NoteOn {
            channel,
            key: 60,
            vel: 92,
        };
        let notes = [
            on(9),
            ProgramChange {
                channel: 9,
                program_id: 127,
            },
            on(9),
            ProgramChange {
                channel: 0,
                program_id: 40,
            },
            on(0),
            ControlChange {
                channel: 0,
                ctrl: 0,
                value: 127,
            },
            on(0),
            ProgramChange {
                channel: 0,
                program_id: 40,
            },
            on(0),
            SystemReset,
            on(0),
            on(9),
        ];
        let score = Score {
            events: notes.into_iter().map(|e| (0, e)).collect(),
            end: 1,
            saturated_velocities: 0,
        };
        Plan::new(score, &bank.font)
            .events
            .into_iter()
            .filter_map(|(_, cmd)| match cmd {
                Command::Note {
                    preset, key, vel, ..
                } => {
                    assert!(preset.samples(key, vel).next().is_some());
                    Some((preset.bank, preset.program))
                }
                _ => None,
            })
            .collect()
    }

    #[test]
    fn one_bank_only() {
        let full =
            Bank::index(std::fs::read("../../static/soundfont/MuseScore_General.sf3").unwrap())
                .unwrap();
        assert_eq!(
            sequence(&full),
            [
                (128, 0),
                (128, 0),
                (0, 40),
                (0, 40),
                (0, 40),
                (0, 0),
                (128, 0)
            ]
        );
        let mut piano =
            Bank::index(std::fs::read("../../static/soundfont/SalamanderGrandPiano.sf3").unwrap())
                .unwrap();
        assert_eq!(sequence(&piano), [(0, 0); 7]);
        let start = piano.bytes.windows(4).rposition(|s| s == b"phdr").unwrap() + 8;
        piano.bytes[start + 20..start + 24].copy_from_slice(&[23, 0, 7, 0]);
        let other = Bank::index(piano.bytes).unwrap();
        assert_eq!(sequence(&other), [(7, 23); 7]);
    }
}
