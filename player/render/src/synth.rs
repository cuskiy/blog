use crate::{
    control::Channel,
    effects::Effects,
    instrument::Preset,
    pcm::{Pcm, Sinc},
    timeline::MidiEvent,
    voice::{Note, Voice},
};
use std::sync::Arc;

pub struct Synth {
    channels: [Channel; 16],
    // Count unmatched Note Ons, not live voices. A strike can have zero
    // or many layers and its samples may end before its Note Off.
    held: [[u32; 128]; 16],
    voices: Vec<Voice>,
    sinc: &'static Sinc,
    effects: Effects,
    rate: u32,
}

impl Synth {
    pub fn new(rate: u32, capacity: usize) -> Self {
        Self {
            channels: [Channel::default(); 16],
            held: [[0; 128]; 16],
            voices: Vec::with_capacity(capacity),
            sinc: Sinc::shared(),
            effects: Effects::new(rate),
            rate,
        }
    }

    pub fn sounding(&self) -> bool {
        !self.voices.is_empty()
    }

    pub fn start_note(
        &mut self,
        channel: u8,
        key: u8,
        velocity: u8,
        preset: &Preset,
        pins: &[(usize, Arc<Pcm>)],
    ) -> Result<(), &'static str> {
        let first = self.voices.len();
        if pins.len() > self.voices.capacity() - first {
            return Err("voice capacity exceeded");
        }
        let held = &mut self.held[usize::from(channel)][usize::from(key)];
        let note = Note {
            channel,
            key,
            key_order: *held + 1,
            velocity,
            preset: (preset.bank, preset.program),
        };
        let ch = &self.channels[usize::from(channel)];
        for region in preset.regions(key, velocity) {
            let voice = pins
                .iter()
                .find(|(id, _)| *id == region.sample)
                .ok_or("missing sample pin")
                .and_then(|(_, pcm)| {
                    Voice::new(&note, ch, region.clone(), pcm.clone(), self.rate as f32)
                });
            match voice {
                Ok(v) => self.voices.push(v),
                Err(e) => {
                    self.voices.truncate(first);
                    return Err(e);
                }
            }
        }
        *held = note.key_order;
        // Sibling layers in one note never choke one another.
        let (previous, new) = self.voices.split_at_mut(first);
        for voice in new.iter().filter(|v| v.class != 0) {
            for old in previous.iter_mut().filter(|v| {
                v.channel == channel && v.preset == voice.preset && v.class == voice.class
            }) {
                old.release(true);
            }
        }
        Ok(())
    }

    pub fn send_event(&mut self, event: MidiEvent) {
        use MidiEvent::*;
        let channel = match event {
            ControlChange { channel, .. }
            | NoteOff { channel, .. }
            | PitchBend { channel, .. }
            | ChannelPressure { channel, .. }
            | PolyphonicKeyPressure { channel, .. } => channel,
            SystemReset => {
                self.voices.clear();
                self.channels.fill(Channel::default());
                self.held.fill([0; 128]);
                self.effects = Effects::new(self.rate);
                return;
            }
            ProgramChange { .. } | NoteOn { .. } => unreachable!("resolved by score plan"),
        };
        let ch = &mut self.channels[usize::from(channel)];
        let held = &mut self.held[usize::from(channel)];
        let captured = ch.cc[66] >= 64;
        match event {
            NoteOff { key, .. } => {
                let count = &mut held[usize::from(key)];
                *count = count.saturating_sub(1);
            }
            ControlChange { ctrl: 120, .. } => {
                held.fill(0);
                self.voices.retain(|v| v.channel != channel);
                return;
            }
            ControlChange {
                ctrl: 123..=127, ..
            } => held.fill(0),
            ControlChange { ctrl, value, .. } => ch.control(ctrl, value),
            PitchBend { value, .. } => ch.bend = value,
            ChannelPressure { value, .. } => ch.pressure = value,
            PolyphonicKeyPressure { key, value, .. } => ch.poly[usize::from(key)] = value,
            _ => {}
        }
        for voice in self.voices.iter_mut().filter(|v| v.channel == channel) {
            match event {
                NoteOff { key, .. } | PolyphonicKeyPressure { key, .. } if voice.key != key => {
                    continue;
                }
                NoteOff { .. } => voice.key_order = voice.key_order.saturating_sub(1),
                ControlChange {
                    ctrl: 123..=127, ..
                } => voice.key_order = 0,
                _ => voice.change(ch),
            }
            if ch.cc[66] < 64 {
                voice.captured = false;
            } else if !captured && voice.key_order != 0 {
                voice.captured = true;
            }
            if voice.key_order == 0 && !voice.captured && ch.cc[64] < 64 {
                voice.release(false);
            }
        }
    }

    pub fn release_all(&mut self) {
        for voice in &mut self.voices {
            voice.release(false);
        }
    }

    pub fn segment(&mut self, left: &mut [f32], right: &mut [f32]) {
        // Sum before rounding back to the sample format. Each frame has
        // the same lane order as the voice gains: left, right, room, chorus.
        let mut mix = [[0_f64; 4]; 64];
        let bus = &mut mix[..left.len()];
        self.voices.retain_mut(|voice| voice.mix(self.sinc, bus));
        for ((l, r), &[dry_l, dry_r, room, chorus]) in left.iter_mut().zip(right).zip(bus.iter()) {
            *l = dry_l as f32;
            *r = dry_r as f32;
            self.effects
                .mix(self.sinc, [room as f32, chorus as f32], l, r);
        }
    }
}
