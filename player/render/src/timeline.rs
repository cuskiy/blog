//! Standard MIDI file timing. All times refer to the device sample clock.
use midly::{Format, Fps, MetaMessage, MidiMessage, Timing, TrackEventKind};

#[derive(Clone, Copy, Debug)]
pub enum MidiEvent {
    NoteOn { channel: u8, key: u8, vel: u8 },
    NoteOff { channel: u8, key: u8 },
    ProgramChange { channel: u8, program_id: u8 },
    ControlChange { channel: u8, ctrl: u8, value: u8 },
    ChannelPressure { channel: u8, value: u8 },
    PolyphonicKeyPressure { channel: u8, key: u8, value: u8 },
    PitchBend { channel: u8, value: u16 },
    SystemReset,
}

pub const MAX_MIDI: usize = 8 << 20;
const MAX_EVENTS: usize = 500_000;

pub struct Score {
    pub events: Vec<(u32, MidiEvent)>,
    pub end: u32,
    pub saturated_velocities: u32,
}

enum Action {
    Tempo(u32),
    Send(MidiEvent),
    End,
}

fn midi(channel: u8, message: MidiMessage) -> MidiEvent {
    use MidiMessage::*;
    match message {
        NoteOn { key, vel } if vel.as_int() != 0 => MidiEvent::NoteOn {
            channel,
            key: key.into(),
            vel: vel.into(),
        },
        NoteOn { key, .. } | NoteOff { key, .. } => MidiEvent::NoteOff {
            channel,
            key: key.into(),
        },
        Aftertouch { key, vel } => MidiEvent::PolyphonicKeyPressure {
            channel,
            key: key.into(),
            value: vel.into(),
        },
        Controller { controller, value } => MidiEvent::ControlChange {
            channel,
            ctrl: controller.into(),
            value: value.into(),
        },
        ProgramChange { program } => MidiEvent::ProgramChange {
            channel,
            program_id: program.into(),
        },
        ChannelAftertouch { vel } => MidiEvent::ChannelPressure {
            channel,
            value: vel.into(),
        },
        PitchBend { bend } => MidiEvent::PitchBend {
            channel,
            value: bend.0.into(),
        },
    }
}

fn is_reset(payload: &[u8]) -> bool {
    matches!(
        payload,
        [0x7e, _, 9, 1 | 3, 0xf7]
            | [0x41, _, 0x42, 0x12, 0x40, 0, 0x7f, 0, 0x41, 0xf7]
            | [0x43, _, 0x4c, 0, 0, 0x7e, 0, 0xf7]
    )
}

// Some sequencers export >7-bit Note On velocities. Recover only this field,
// reparse the entire event in strict mode and retain the original running status.
fn saturated(
    raw: &[u8],
    running: Option<u8>,
) -> Option<(midly::TrackEvent<'static>, midly::EventIter<'_>)> {
    let delta = raw.iter().take(4).position(|&b| b < 128)? + 1;
    let (status, key) = match *raw.get(delta)? {
        s @ 0x90..=0x9f => (s, delta + 1),
        0..=127 => (running?, delta),
        _ => return None,
    };
    if status >> 4 != 9 || *raw.get(key)? > 127 || !matches!(raw.get(key + 1)?, 128..=159) {
        return None;
    }
    let end = key + 2;
    let mut bytes = [0; 7];
    bytes[..end].copy_from_slice(&raw[..end]);
    bytes[key + 1] = 127;
    let mut one = midly::EventIter::new(&bytes[..end]);
    *one.running_status_mut() = running;
    let event = one.next()?.ok()?.to_static();
    let mut rest = midly::EventIter::new(&raw[end..]);
    *rest.running_status_mut() = Some(status);
    Some((event, rest))
}

impl Score {
    pub fn parse(bytes: &[u8], rate: u32) -> Result<Self, &'static str> {
        if bytes.len() > MAX_MIDI || !(8000..=192000).contains(&rate) {
            return Err("MIDI size or sample rate out of range");
        }
        let (header, tracks) = midly::parse(bytes).map_err(|_| "invalid MIDI header")?;
        let expected = tracks.size_hint().0;
        if !(1..=256).contains(&expected)
            || header.format == Format::Sequential
            || (header.format == Format::SingleTrack && expected != 1)
        {
            return Err("unsupported MIDI format or track count");
        }
        let mut actions = Vec::new();
        let mut seen = 0;
        let mut count = 0;
        let mut clipped = 0;
        for track in tracks {
            seen += 1;
            if seen > expected {
                return Err("unexpected MIDI track");
            }
            let mut tick = 0_u64;
            let mut ended = false;
            let mut track = track.map_err(|_| "invalid MIDI track")?;
            loop {
                let bytes = track.unread();
                let running = track.running_status();
                let Some(event) = track.next() else { break };
                count += 1;
                if count > MAX_EVENTS {
                    return Err("MIDI event limit exceeded");
                }
                if ended {
                    return Err("MIDI data after end of track");
                }
                let event = match event {
                    Ok(e) => e,
                    Err(_) => {
                        let (note, rest) =
                            saturated(bytes, running).ok_or("malformed MIDI event")?;
                        track = rest;
                        clipped += 1;
                        note
                    }
                };
                tick += u64::from(event.delta.as_int());
                let action = match event.kind {
                    TrackEventKind::Midi { channel, message } => {
                        Action::Send(midi(channel.into(), message))
                    }
                    TrackEventKind::Meta(MetaMessage::Tempo(t)) => Action::Tempo(t.into()),
                    TrackEventKind::Meta(MetaMessage::EndOfTrack) => {
                        ended = true;
                        Action::End
                    }
                    TrackEventKind::SysEx(data) if is_reset(data) => {
                        Action::Send(MidiEvent::SystemReset)
                    }
                    // Universal Master Volume at unity and Master Balance at center
                    // are the only two device-control settings this renderer accepts.
                    TrackEventKind::SysEx(
                        [0x7f, _, 4, 1, 127, 127, 0xf7] | [0x7f, _, 4, 2, 0, 64, 0xf7],
                    )
                    | TrackEventKind::Meta(_) => continue,
                    TrackEventKind::SysEx(_) | TrackEventKind::Escape(_) => {
                        return Err("unsupported MIDI system message");
                    }
                };
                actions.push((tick, action));
            }
            if !ended {
                return Err("missing MIDI end of track");
            }
        }
        if seen != expected {
            return Err("missing MIDI track");
        }
        // Stable sort retains track order and event order within each track.
        actions.sort_by_key(|e| e.0);
        let mut score = Self::schedule(actions, header.timing, rate)?;
        score.saturated_velocities = clipped;
        Ok(score)
    }

    fn schedule(
        actions: Vec<(u64, Action)>,
        timing: Timing,
        rate: u32,
    ) -> Result<Self, &'static str> {
        let (mut units, denominator): (u128, u128) = match timing {
            Timing::Metrical(ppq) => (500_000, u128::from(ppq.as_int()) * 1_000_000),
            Timing::Timecode(Fps::Fps29, ticks) => (1001, 30_000 * u128::from(ticks)),
            Timing::Timecode(fps, ticks) => (1, u128::from(fps.as_int()) * u128::from(ticks)),
        };
        if denominator == 0 {
            return Err("invalid MIDI division");
        }
        let mut events = Vec::with_capacity(actions.len());
        let mut last = 0;
        let mut elapsed = 0;
        let mut end = 0;
        for (tick, action) in actions {
            // Keep the fraction through every tempo change, rounding down only at dispatch.
            elapsed += u128::from(tick - last) * units * u128::from(rate);
            last = tick;
            let frame = elapsed / denominator;
            if frame > u128::from(rate) * 4 * 3600 {
                return Err("MIDI duration exceeds four hours");
            }
            end = frame as u32;
            match action {
                Action::Tempo(0) => return Err("invalid MIDI tempo"),
                Action::Tempo(t) if matches!(timing, Timing::Metrical(_)) => units = t.into(),
                Action::Send(e) => events.push((end, e)),
                _ => {}
            }
        }
        Ok(Self {
            events,
            end,
            saturated_velocities: 0,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn smf(tracks: &[&[u8]]) -> Vec<u8> {
        let mut data = b"MThd\0\0\0\x06\0\x01\0".to_vec();
        data.extend([tracks.len() as u8, 0, 96]);
        for t in tracks {
            data.extend(b"MTrk");
            data.extend((t.len() as u32).to_be_bytes());
            data.extend(*t);
        }
        data
    }
    #[test]
    fn stable_channels_and_zero_velocity() {
        let bytes = smf(&[
            &[0, 0x91, 60, 10, 0, 60, 0, 0, 0xff, 47, 0],
            &[0, 0x90, 61, 20, 0, 0xff, 47, 0],
        ]);
        let score = Score::parse(&bytes, 48000).unwrap();
        assert!(matches!(
            &score.events[..],
            [
                (0, MidiEvent::NoteOn { channel: 1, .. }),
                (0, MidiEvent::NoteOff { channel: 1, .. }),
                (0, MidiEvent::NoteOn { channel: 0, .. })
            ]
        ));
    }
    #[test]
    fn boundaries_and_fraction() {
        for rate in [44100, 48000] {
            let one = Timing::Metrical(((rate / 2) as u16).into());
            let events = [63, 64, 65].map(|t| (t, Action::Send(MidiEvent::SystemReset)));
            let score = Score::schedule(events.into(), one, rate).unwrap();
            assert_eq!(
                score.events.iter().map(|e| e.0).collect::<Vec<_>>(),
                [63, 64, 65]
            );
            let mut long: Vec<_> = (0..100_000)
                .map(|t| (t, Action::Send(MidiEvent::SystemReset)))
                .collect();
            long.insert(12345, (12345, Action::Tempo(317111)));
            let score = Score::schedule(long, Timing::Metrical(97.into()), rate).unwrap();
            let expected =
                (12345_u64 * 500000 + (99999 - 12345) * 317111) * u64::from(rate) / 97000000;
            assert_eq!(u64::from(score.end), expected);
            let drop = Score::schedule(
                vec![(30000, Action::End)],
                Timing::Timecode(Fps::Fps29, 1),
                rate,
            )
            .unwrap();
            assert_eq!(drop.end, 1001 * rate);
        }
    }
    #[test]
    fn saturate_only_bad_note_velocities() {
        let score = Score::parse(
            &smf(&[&[0, 0x90, 60, 128, 1, 63, 152, 0, 0xff, 47, 0]]),
            48000,
        )
        .unwrap();
        assert_eq!(score.saturated_velocities, 2);
        assert!(matches!(
            &score.events[..],
            [
                (
                    0,
                    MidiEvent::NoteOn {
                        key: 60,
                        vel: 127,
                        ..
                    }
                ),
                (
                    250,
                    MidiEvent::NoteOn {
                        key: 63,
                        vel: 127,
                        ..
                    }
                )
            ]
        ));
        for bad in [[0x90, 128, 64], [0x90, 64, 160], [0xb0, 64, 128]] {
            assert!(
                Score::parse(&smf(&[&[0, bad[0], bad[1], bad[2], 0, 0xff, 47, 0]]), 48000).is_err()
            );
        }
    }
    #[test]
    fn reject_bad_scores() {
        let valid = smf(&[&[0, 0xff, 47, 0]]);
        for n in 0..valid.len() {
            assert!(Score::parse(&valid[..n], 48000).is_err())
        }
        for bad in [
            vec![0; MAX_MIDI + 1],
            smf(&[&[0, 0x90, 64]]),
            smf(&[&[0, 0xff, 81, 3, 0, 0, 0, 0, 0xff, 47, 0]]),
            smf(&[&[0, 0xc0, 1].repeat(MAX_EVENTS + 1)]),
        ] {
            assert!(Score::parse(&bad, 48000).is_err())
        }
    }
    #[test]
    fn generated_scores() {
        for channel in 0..16 {
            for vel in 1..=127 {
                let data = smf(&[&[0, 0x90 | channel, 60, vel, 96, 60, 0, 0, 0xff, 47, 0]]);
                let s = Score::parse(&data, 48000).unwrap();
                assert!(s.end > 0);
                assert_eq!(s.saturated_velocities, 0);
                assert!(
                    matches!(s.events[0].1,MidiEvent::NoteOn{channel:c,vel:v,..} if c==channel && v==vel)
                );
                assert!(matches!(s.events[1].1,MidiEvent::NoteOff{channel:c,..} if c==channel));
            }
        }
    }
}
