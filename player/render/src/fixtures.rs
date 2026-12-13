//! Controlled oscillator and real-bank fixtures exercise the full voice path.
use crate::bank::{Bank, metadata};
use crate::{
    control::Channel,
    instrument::SoundFont,
    pcm::{PAGE, Pcm, Sinc},
    synth::Synth,
    timeline::{MidiEvent, MidiEvent::*},
};
use soundfont::{
    SfEnum, Zone,
    raw::{
        ControllerPalette, GeneralPalette, Generator, GeneratorAmount::*, GeneratorType::*,
        default_modulators,
    },
};
use std::sync::{Arc, OnceLock};

fn piano() -> &'static [u8] {
    static BYTES: OnceLock<Vec<u8>> = OnceLock::new();
    BYTES.get_or_init(|| std::fs::read("../../static/soundfont/SalamanderGrandPiano.sf3").unwrap())
}

#[test]
fn layers() {
    let bank = Bank::index(piano().to_vec()).unwrap();
    let p = &bank.font.presets()[0];
    for key in 21..=108 {
        for velocity in 1..=127 {
            let pair = p.samples(key, velocity).collect::<Vec<_>>();
            assert_eq!(pair.len(), 2, "key {key} velocity {velocity}");
            let (a, b) = (&bank.samples[pair[0]], &bank.samples[pair[1]]);
            assert_eq!((a.rate, b.rate, a.kind, b.kind), (48000, 48000, 20, 18));
            assert_eq!(a.frames, b.frames);
            if key == 60 {
                let layer = [
                    26, 34, 36, 43, 46, 50, 56, 64, 72, 80, 88, 96, 104, 112, 120, 127,
                ]
                .partition_point(|x| *x < velocity);
                assert_eq!(pair, [416 + layer * 2, 417 + layer * 2]);
            }
        }
    }
}

fn fixture(rate: u32, filter: i16, looping: bool) -> SoundFont {
    SoundFont::index(&oscillator(rate, filter, looping)).unwrap()
}

fn oscillator(rate: u32, filter: i16, looping: bool) -> soundfont::SoundFont2 {
    let mut sf = metadata(piano()).unwrap();
    let h = &mut sf.sample_headers[0];
    h.origpitch = 60;
    h.pitchadj = 0;
    h.sample_rate = rate;
    h.loop_start = 16;
    h.loop_end = 80;
    let mut pressure = default_modulators::DEFAULT_AT2VIBLFO_MOD;
    pressure.src.controller_palette = ControllerPalette::General(GeneralPalette::PolyPressure);
    pressure.dest = InitialAttenuation;
    pressure.amount = 600;
    sf.instruments[0].zones = vec![Zone {
        mod_list: vec![pressure],
        gen_list: vec![
            Generator {
                ty: SfEnum::Value(DelayVolEnv),
                amount: I16(i16::MIN),
            },
            Generator {
                ty: SfEnum::Value(ReleaseVolEnv),
                amount: I16(-2400),
            },
            Generator {
                ty: SfEnum::Value(InitialFilterFc),
                amount: I16(filter),
            },
            Generator {
                ty: SfEnum::Value(SampleModes),
                amount: I16(i16::from(looping)),
            },
            Generator {
                ty: SfEnum::Value(SampleID),
                amount: U16(0),
            },
        ],
    }];
    sf
}

fn osc(n: usize) -> f32 {
    let phase = (n % 64) as f32 * std::f32::consts::TAU / 64.;
    0.4 * phase.cos() + 0.2 * (phase * 13.).sin()
}

fn voice(
    font: &SoundFont,
    data: &[f32],
    at: usize,
    key: u8,
    events: &[(usize, MidiEvent)],
    velocity: u8,
    n: usize,
) -> Vec<[f32; 2]> {
    let preset = font.presets()[0].clone();
    let mut synth = Synth::new(48000, 4);
    let mut free = (0..data.len().div_ceil(PAGE))
        .map(|_| Vec::with_capacity(PAGE))
        .collect();
    let mut pcm = Pcm::reserve(&mut free, data.len()).unwrap();
    pcm.write(0, data);
    let samples = [(0, Arc::new(pcm))];
    let mut result = Vec::new();
    let mut events = events.iter().peekable();
    for base in (0..n).step_by(64) {
        let (mut l, mut r) = ([0.; 64], [0.; 64]);
        let mut pos = base;
        while pos < base + 64 {
            if pos == at {
                synth
                    .start_note(0, key, velocity, &preset, &samples)
                    .unwrap()
            }
            while events.peek().is_some_and(|(frame, _)| *frame == pos) {
                match events.next().unwrap().1 {
                    NoteOn { channel, key, vel } => synth
                        .start_note(channel, key, vel, &preset, &samples)
                        .unwrap(),
                    event => synth.send_event(event),
                }
            }
            let mut until = base + 64;
            if pos < at {
                until = until.min(at)
            }
            if let Some((t, _)) = events.peek() {
                until = until.min(*t)
            }
            synth.segment(
                &mut l[pos - base..until - base],
                &mut r[pos - base..until - base],
            );
            pos = until;
        }
        result.extend(l.into_iter().zip(r).map(|(l, r)| [l, r]));
    }
    result
}

fn energy(samples: &[[f32; 2]], side: usize) -> f32 {
    samples.iter().map(|p| p[side] * p[side]).sum()
}

#[test]
fn lanczos_transposition_and_loop() {
    let native = fixture(48000, 13500, false);
    let mut data = (0..PAGE + 128).map(osc).collect::<Vec<_>>();
    // Pre-loop history must never bleed into subsequent passes.
    data[..16].fill(0.0);
    let reference = voice(&native, &data, 0, 60, &[], 110, 4096);
    let looping = voice(
        &fixture(48000, 13500, true),
        &data[..128],
        0,
        60,
        &[],
        110,
        4096,
    );
    // Independent half-sample reference: the sinc numerator alternates
    // sign at half-integers, and opposite taps have identical weights.
    let weights =
        [0.5_f64, -1.5, 2.5, -3.5].map(|x| (std::f64::consts::FRAC_PI_4 * x).sin() / (x * x));
    let scale = 2.0 * weights.iter().sum::<f64>();
    let frames = 2 * (PAGE + 64);
    let mut up = Vec::with_capacity(frames);
    for i in 0..frames / 2 {
        up.push(data[i]);
        let mut sum = 0.0;
        for (k, weight) in weights.iter().enumerate() {
            sum += weight * (f64::from(data[i.saturating_sub(k)]) + f64::from(data[i + k + 1]));
        }
        up.push((sum / scale) as f32);
    }
    let interpolated = voice(
        &fixture(24000, 13500, false),
        &data,
        0,
        60,
        &[],
        110,
        frames,
    );
    // No guard frames after the loop: the forward half must wrap.
    let fractional_loop = voice(
        &fixture(24000, 13500, true),
        &data[..80],
        0,
        60,
        &[],
        110,
        frames,
    );
    let expected = voice(&native, &up, 0, 60, &[], 110, frames);
    for (label, left, right) in [
        ("loop", &reference, &looping),
        ("fractional loop", &fractional_loop, &expected),
        ("fractional page seam", &interpolated, &expected),
    ] {
        let max = left
            .iter()
            .zip(right)
            .map(|(x, y)| (x[0] - y[0]).abs())
            .fold(0f32, f32::max);
        assert!(energy(left, 0) > 0.01 && max < 0.000001, "{label}: {max}");
    }
}

#[test]
fn downsampling_preserves_pitch_and_rejects_folded_highs() {
    let font = fixture(48000, 13500, false);
    // Both inputs would decimate to the same 12 kHz cosine. Compare
    // against that signal through the identical filter and envelope.
    let probe = |hz: f64, key| {
        let data = (0..16384)
            .map(|i| (std::f64::consts::TAU * hz * f64::from(i) / 48000.).cos() as f32)
            .collect::<Vec<_>>();
        voice(&font, &data, 0, key, &[], 110, 4096)
    };
    let reference = probe(12000., 60);
    let db = |samples: &[[f32; 2]]| {
        10. * (energy(&samples[512..4000], 0) / energy(&reference[512..4000], 0)).log10()
    };
    for (key, low, high) in [(72, 6000., 18000.), (84, 3000., 9000.)] {
        let wanted = probe(low, key);
        let pass = db(&wanted);
        let stop = db(&probe(high, key));
        println!("key {key}: wanted {pass} dB, folded {stop} dB");
        assert!(pass.abs() < 0.1 && stop < -40.);
        let scale = 10_f32.powf(pass / 20.);
        for (a, b) in wanted[512..4000].iter().zip(&reference[512..4000]) {
            assert!((a[0] - b[0] * scale).abs() < 1e-6);
        }
    }
}

#[test]
fn constant_level_survives_fractional_pitch_and_loop_edges() {
    let signal = [0.25; 80];
    let render = |rate| voice(&fixture(rate, 13500, true), &signal, 0, 60, &[], 110, 4096);
    let native = render(48000);
    for rate in [44100, 72000, 96000, 192000] {
        let shifted = render(rate);
        assert!(energy(&native, 0) > 0.01);
        for (a, b) in native.iter().flatten().zip(shifted.iter().flatten()) {
            assert!((a - b).abs() < 1e-6);
        }
    }
}

#[test]
fn exact_onsets() {
    let font = fixture(48000, 13500, true);
    let data = (0..128).map(osc).collect::<Vec<_>>();
    let control = voice(&font, &data, 0, 60, &[], 110, 512);
    for at in [63, 64, 65] {
        let out = voice(&font, &data, at, 60, &[], 110, 640);
        assert!(out[..at].iter().all(|x| *x == [0., 0.]));
        assert_eq!(out.iter().position(|x| x[0] != 0.), Some(at + 1)); // first ramp sample is zero
        for (a, b) in out[at..].iter().zip(&control) {
            assert!((a[0] - b[0]).abs() < 1e-6)
        }
    }
}

fn cc(ctrl: u8, value: u8) -> MidiEvent {
    ControlChange {
        channel: 0,
        ctrl,
        value,
    }
}

#[test]
fn overlapping_strikes_release_in_order_even_without_live_layers() {
    let mut sf = oscillator(48000, 13500, true);
    let layers = &mut sf.instruments[0].zones;
    let range = |low, high| Generator {
        ty: SfEnum::Value(VelRange),
        amount: Range(soundfont::raw::GeneratorAmountRange { low, high }),
    };
    // Velocity 1 has no region, 2 ends naturally, 3–127 play two looping layers.
    let mut short = layers[0].clone();
    short.gen_list.retain(|g| g.ty != SampleModes);
    short.gen_list.insert(0, range(2, 2));
    layers[0].gen_list.insert(0, range(3, 127));
    layers.push(layers[0].clone());
    layers.push(short);
    let font = SoundFont::index(&sf).unwrap();
    let data = (0..128).map(osc).collect::<Vec<_>>();
    let second = NoteOn {
        channel: 0,
        key: 60,
        vel: 110,
    };
    let off = NoteOff {
        channel: 0,
        key: 60,
    };
    let reference = voice(&font, &data, 512, 60, &[], 110, 16384);
    assert!(energy(&reference[14500..16000], 0) > 0.01);
    for velocity in [1, 2, 80] {
        let events = [
            (512, second),
            (768, cc(64, 127)),
            (1024, off),
            (1280, cc(64, 0)),
            (16000, off),
        ];
        let out = voice(&font, &data, 0, 60, &events, velocity, 30080);
        assert_eq!(out[14500..16000], reference[14500..16000]);
        assert_eq!(energy(&out[29000..], 0), 0.);
    }
    // Sostenuto captures only the first strike, not a later repeat.
    let events = [(256, cc(66, 127)), (512, second), (768, off), (1024, off)];
    let held = voice(&font, &data, 0, 60, &events, 80, 16384);
    let first = voice(&font, &data, 0, 60, &[], 80, 16384);
    assert_eq!(held[14500..], first[14500..]);

    for clear in [cc(120, 0), cc(123, 0), SystemReset] {
        let events = [(256, clear), (512, second), (1024, off)];
        let out = voice(&font, &data, 0, 60, &events, 1, 16384);
        assert!(energy(&out[640..1024], 0) > 0.);
        assert_eq!(energy(&out[14500..], 0), 0.);
    }
}

#[test]
fn pressure_on_another_key_does_not_retime_vibrato() {
    let font = fixture(48000, 13500, true);
    let data = (0..128).map(osc).collect::<Vec<_>>();
    let play = |events: &[(usize, MidiEvent)]| voice(&font, &data, 0, 60, events, 110, 4096);
    let vibrato = (0, cc(1, 127));
    let pressure = PolyphonicKeyPressure {
        channel: 0,
        key: 61,
        value: 127,
    };
    let reference = play(&[vibrato]);
    assert_ne!(reference, play(&[]));
    assert_eq!(reference, play(&[vibrato, (1037, pressure)]));
}

#[test]
fn tuning_and_controller_reset_preserve_independent_parameters() {
    let font = fixture(48000, 13500, true);
    let region = font.presets()[0].regions(60, 110).next().unwrap();
    let mut ch = Channel::default();
    let cents = |ch: &Channel| {
        let (params, key) = ch.params(region, 60, 110);
        assert_eq!(key, 60);
        params.get(CoarseTune) * 100. + params.get(FineTune)
    };
    ch.control(101, 0);
    ch.control(100, 0);
    ch.control(6, 12);
    ch.control(38, 49);
    ch.control(96, 0);
    ch.control(100, 1);
    ch.control(6, 96);
    ch.control(100, 2);
    ch.control(6, 67);
    ch.control(97, 0);
    ch.control(38, 127); // Coarse tuning ignores the LSB.
    ch.control(100, 1);
    ch.control(38, 1);
    assert!((cents(&ch) - (250. + 100. / 8192.)).abs() < 0.0001);
    ch.control(97, 0);
    ch.bend = 16383;
    assert!((cents(&ch) - 1500.).abs() < 0.001);

    let kept = [7, 10, 70, 74, 79, 91, 92, 93, 94, 95];
    for ctrl in kept {
        ch.control(ctrl, 42);
    }
    ch.control(11, 30);
    ch.control(66, 127);
    ch.poly[60] = 90;
    ch.pressure = 91;
    ch.control(121, 0);
    for ctrl in kept {
        assert_eq!(ch.cc[usize::from(ctrl)], 42);
    }
    assert_eq!(
        (ch.cc[11], ch.cc[66], ch.poly[60], ch.pressure),
        (127, 0, 0, 0)
    );
    ch.control(6, 0); // Null selection after reset.
    assert_eq!(cents(&ch), 250.);
    ch.control(101, 0);
    ch.control(100, 2);
    ch.control(99, 0); // Switching to NRPN cancels the previous RPN.
    ch.control(6, 0);
    ch.bend = 0;
    assert!((cents(&ch) + 1000.).abs() < 0.001);
}

#[test]
fn live_tuning_reaches_the_next_octave_without_restarting_the_note() {
    let font = fixture(48000, 13500, true);
    let data = (0..128).map(osc).collect::<Vec<_>>();
    let play = |at, key, ev: &[(usize, MidiEvent)]| voice(&font, &data, at, key, ev, 110, 2048);
    let tune = [(256, cc(101, 0)), (256, cc(100, 2)), (256, cc(6, 76))];
    let live = play(0, 60, &tune);
    assert_eq!(live[..256], play(0, 60, &[])[..256]);
    assert_ne!(live[256], [0., 0.]);
    // After four whole periods the two read heads are in phase. Allow
    // the low-pass filter to settle after the change of sample rate.
    let octave = play(0, 72, &[]);
    for (a, b) in live[512..].iter().zip(&octave[512..]) {
        assert!((a[0] - b[0]).abs() < 1e-6);
    }
    assert_eq!(play(512, 60, &tune), play(512, 72, &[]));
    let mut reset = tune.to_vec();
    reset.push((384, SystemReset));
    assert_eq!(play(512, 60, &reset), play(512, 60, &[]));
}

#[test]
fn late_modulation_uses_the_running_envelope_and_changes_resampling_band() {
    let data = (0..128).map(osc).collect::<Vec<_>>();
    let render = |dest, events: &[(usize, MidiEvent)]| {
        let mut sf = oscillator(48000, 13500, true);
        let mut route = default_modulators::DEFAULT_MOD2VIBLFO_MOD;
        route.src.controller_palette = ControllerPalette::Midi(2);
        route.dest = dest;
        route.amount = 1200;
        sf.instruments[0].zones[0].mod_list.push(route);
        let font = SoundFont::index(&sf).unwrap();
        voice(&font, &data, 0, 60, events, 110, 2048)
    };
    // By frame 513 the envelope has reached unity, even though the
    // controller was at zero. Switching it on must not restart the attack.
    let events = [(513, cc(2, 127)), (1041, cc(2, 0))];
    let routed = render(ModEnvToPitch, &events);
    assert_ne!(routed, render(ModEnvToPitch, &[]));
    assert_eq!(routed, render(FineTune, &events));
}

#[test]
fn quiet_layer_survives_cancellation_in_the_stereo_mix() {
    let font = fixture(48000, 13500, true);
    let preset = &font.presets()[0];
    let mix = |levels: &[f32]| {
        let mut synth = Synth::new(48000, levels.len());
        for &level in levels {
            let mut pcm = Pcm::reserve(&mut vec![Vec::with_capacity(PAGE)], 128).unwrap();
            pcm.write(0, &[level; 128]);
            synth
                .start_note(0, 60, 110, preset, &[(0, Arc::new(pcm))])
                .unwrap();
        }
        let (mut left, mut right) = ([0.; 64], [0.; 64]);
        synth.segment(&mut left, &mut right);
        (left, right)
    };
    // A deliberately sub-ulp contribution between cancelling layers.
    let quiet = 2_f32.powi(-27);
    let solo = mix(&[quiet]);
    assert!(solo.0[63] > 0. && solo.1[63] > 0.);
    assert_eq!(mix(&[0.5, quiet, -0.5]), solo);
}

#[test]
fn fractional_chorus_taps_retain_highs_across_the_ring_seam() {
    let sinc = Sinc::shared();
    // Quarter-rate cosine with a crest halfway between the last and
    // first samples. A linear read at that point would lose 3 dB.
    let tone = |t: f64| ((t + 0.5) * std::f64::consts::FRAC_PI_2).cos() as f32;
    let ring: [f32; 32] = std::array::from_fn(|i| tone(i as f64));
    assert!((sinc.delay(&ring, 12, 12.5) - 1.).abs() < 0.02);
    for head in 0..ring.len() {
        assert!((sinc.delay(&ring, head, 12.) - ring[(head + 20) % 32]).abs() < 1e-6);
        assert!((sinc.delay(&ring, head, 12.25) - tone(head as f64 - 12.25)).abs() < 0.02);
        assert!((sinc.delay(&[0.25; 32], head, 12.37) - 0.25).abs() < 1e-6);
    }
}

#[test]
fn stereo_returns_preserve_the_attack_and_decay_after_the_send_stops() {
    let font = fixture(48000, 13500, true);
    let data = (0..128).map(osc).collect::<Vec<_>>();
    let play = |events: &[(usize, MidiEvent)]| voice(&font, &data, 0, 60, events, 110, 8192);
    let dry = play(&[]);
    for send in [91, 93] {
        let on = (0, cc(send, 127));
        let off = (512, cc(send, 0));
        let wet = play(&[on, off]);
        // The direct sound is unchanged until the first reflection.
        assert_eq!(wet[..880], dry[..880]);
        let mut mid = 0.;
        let mut side = 0.;
        for (w, d) in wet.iter().zip(&dry) {
            let l = w[0] - d[0];
            let r = w[1] - d[1];
            mid += (l + r).powi(2);
            side += (l - r).powi(2);
        }
        assert!(mid > 0. && side > 0. && side < mid, "CC{send}");
        if send == 93 {
            assert_eq!(wet[1800..], dry[1800..]);
        } else {
            assert_ne!(wet[1800..], dry[1800..]);
        }
        let reset = play(&[on, off, (777, SystemReset)]);
        assert_eq!(energy(&reset[777..], 0) + energy(&reset[777..], 1), 0.);
    }
}

#[test]
fn expressive_sends_and_tails() {
    let base = fixture(48000, 13500, true);
    let data = (0..128).map(osc).collect::<Vec<_>>();
    let play = |events: &[(usize, MidiEvent)]| voice(&base, &data, 0, 60, events, 110, 48000);
    let dry = play(&[]);
    let off = NoteOff {
        channel: 0,
        key: 60,
    };
    for (label, event) in [
        (
            "bend",
            PitchBend {
                channel: 0,
                value: 12288,
            },
        ),
        (
            "pressure",
            ChannelPressure {
                channel: 0,
                value: 120,
            },
        ),
        (
            "poly",
            PolyphonicKeyPressure {
                channel: 0,
                key: 60,
                value: 120,
            },
        ),
        ("expression", cc(11, 15)),
        ("pan", cc(10, 0)),
    ] {
        let changed = play(&[(8193, event)]);
        assert_eq!(dry[..8193], changed[..8193]);
        assert!(
            changed[9000..]
                .iter()
                .zip(&dry[9000..])
                .any(|(x, y)| (x[1] - y[1]).abs() > 1e-4),
            "{label}"
        );
    }
    let filtered = voice(&fixture(48000, 5500, true), &data, 0, 60, &[], 110, 48000);
    assert!(energy(&filtered, 0) < energy(&dry, 0) * 0.1);
    let released = play(&[(4800, off)]);
    let sustained = play(&[(4799, cc(64, 127)), (4800, off), (24000, cc(64, 0))]);
    assert!(energy(&released[4800..6000], 0) > 0.);
    assert_eq!(energy(&released[20000..], 0), 0.);
    assert!(energy(&sustained[20000..23000], 0) > 0.01);
    assert_eq!(energy(&sustained[40000..], 0), 0.);
    for ctrl in 123..=127 {
        assert_eq!(play(&[(4800, cc(ctrl, 0))]), released);
        let pedal = play(&[(4799, cc(64, 127)), (4800, cc(ctrl, 0)), (24000, cc(64, 0))]);
        assert_eq!(pedal, sustained);
    }
    let held = [(4799, cc(64, 127)), (4800, off)];
    let controllers = play(&[held[0], held[1], (24000, cc(121, 0))]);
    assert!(energy(&controllers[24000..24600], 0) > 0.);
    assert_eq!(energy(&controllers[40000..], 0), 0.);
    let keys = play(&[(4800, cc(121, 0))]);
    assert!(energy(&keys[20000..23000], 0) > 0.01);
    let cut = play(&[held[0], held[1], (11521, cc(120, 0))]);
    assert_eq!(cut[..11521], sustained[..11521]);
    assert_eq!(energy(&cut[11521..], 0), 0.);
    let reset = play(&[(11521, SystemReset)]);
    assert_eq!(energy(&reset[11521..], 0), 0.);
    for send in [91, 93] {
        let wet = play(&[(0, cc(send, 127)), (4800, off)]);
        assert!(
            wet.iter()
                .zip(&released)
                .any(|(x, y)| (x[1] - y[1]).abs() > 1e-5),
            "CC{send}"
        );
        if send == 91 {
            assert!(energy(&wet[20000..], 0) > 1e-8)
        }
    }
}

#[test]
fn route_precedence_and_velocity_response() {
    let data = [0.25; 128];
    let mut sf = oscillator(48000, 13500, true);
    let route = |amount| soundfont::raw::Modulator {
        amount,
        ..default_modulators::DEFAULT_VEL2ATT_MOD
    };
    let check = |sf: &soundfont::SoundFont2, power: f32| {
        let font = SoundFont::index(sf).unwrap();
        let level = |vel| voice(&font, &data, 0, 60, &[], vel, 2048)[2000][0];
        let full = level(127);
        assert!(full > 0.);
        for vel in [1, 16, 32, 64, 96, 126] {
            let expected = (f32::from(vel) / 127.).powf(power);
            let actual = level(vel) / full;
            assert!(
                (actual / expected - 1.).abs() < 0.001,
                "velocity {vel}: {actual} vs {expected}"
            );
        }
    };
    check(&sf, 2.);
    sf.instruments[0].zones.insert(
        0,
        Zone {
            gen_list: vec![],
            mod_list: vec![route(480)],
        },
    );
    check(&sf, 1.);
    sf.instruments[0].zones[1].mod_list.push(route(0));
    check(&sf, 0.);
    sf.presets[0]
        .zones
        .last_mut()
        .unwrap()
        .mod_list
        .push(route(240));
    check(&sf, 0.5);
}

#[test]
fn reserved_generators_are_not_playable_parameters() {
    for ty in [Unused1, Reserved1, Reserved3, Unused5] {
        let mut sf = oscillator(48000, 13500, true);
        sf.instruments[0].zones[0].mod_list[0].dest = ty;
        assert_eq!(SoundFont::index(&sf).err(), Some("unsupported modulator"));
        let zone = &mut sf.instruments[0].zones[0];
        zone.mod_list.clear();
        zone.gen_list[0].ty = SfEnum::Value(ty);
        assert_eq!(SoundFont::index(&sf).err(), Some("reserved generator"));
    }
}

#[test]
fn admission_is_atomic_and_channels_are_independent() {
    let mut sf = oscillator(48000, 13500, true);
    let mut second = sf.instruments[0].zones[0].clone();
    second.gen_list.insert(
        0,
        Generator {
            ty: SfEnum::Value(StartAddrsOffset),
            amount: I16(120),
        },
    );
    sf.instruments[0].zones.push(second);
    let font = SoundFont::index(&sf).unwrap();
    let mut pcm = Pcm::reserve(&mut vec![Vec::with_capacity(PAGE)], 128).unwrap();
    pcm.write(0, &[0.5; 128]);
    let pcm = Arc::new(pcm);
    let pins = [(0, pcm.clone()), (0, pcm)];
    let mut synth = Synth::new(48000, 2);
    assert_eq!(
        synth.start_note(0, 60, 90, &font.presets()[0], &pins),
        Err("invalid loop window")
    );
    assert!(!synth.sounding());
    assert_eq!(Arc::strong_count(&pins[0].1), 2);
    let font = fixture(48000, 13500, true);
    let preset = &font.presets()[0];
    for channel in 0..2 {
        synth
            .start_note(channel, 60, 90, preset, &pins[..1])
            .unwrap();
    }
    assert_eq!(
        synth.start_note(0, 61, 90, preset, &pins[..1]),
        Err("voice capacity exceeded")
    );
    let cc = |channel, ctrl, value| ControlChange {
        channel,
        ctrl,
        value,
    };
    synth.send_event(cc(0, 66, 127));
    synth.send_event(cc(0, 123, 0));
    synth.send_event(cc(1, 120, 0));
    let mut l = [0.; 64];
    let mut r = [0.; 64];
    for _ in 0..220 {
        synth.segment(&mut l, &mut r);
    }
    assert!(l[63] > 0. && r[63] > 0.);
    assert_eq!(Arc::strong_count(&pins[0].1), 3);
    synth.send_event(cc(0, 66, 0));
    for _ in 0..220 {
        synth.segment(&mut l, &mut r);
    }
    assert!(!synth.sounding());
    assert_eq!(Arc::strong_count(&pins[0].1), 2);
}

#[test]
fn held_loop_exits_into_the_recorded_tail() {
    let mut sf = oscillator(48000, 13500, true);
    let mode = sf.instruments[0].zones[0]
        .gen_list
        .iter_mut()
        .find(|g| g.ty == SampleModes)
        .unwrap();
    mode.amount = I16(3);
    let font = SoundFont::index(&sf).unwrap();
    let signal: Vec<_> = (0..2048)
        .map(|i| if i < 80 { 0.25 } else { -0.25 })
        .collect();
    let out = voice(
        &font,
        &signal,
        0,
        60,
        &[(
            1024,
            NoteOff {
                channel: 0,
                key: 60,
            },
        )],
        110,
        4096,
    );
    assert!(out[1023][0] > 0. && out[1200][0] < 0.);
    assert_eq!(energy(&out[3200..], 0), 0.);
}

#[test]
fn pedal_chords_prediction_and_drain() {
    use crate::{BLOCK, render::Renderer, timeline::Score};
    let mut r = Renderer::new(Bank::index(piano().to_vec()).unwrap(), 48000, 96 << 20);
    let cc = |value| ControlChange {
        channel: 0,
        ctrl: 64,
        value,
    };
    let mut events = vec![(0, cc(127))];
    for key in [48, 52, 55, 59, 60, 64, 67, 71] {
        events.push((
            65,
            NoteOn {
                channel: 0,
                key,
                vel: 94,
            },
        ));
        events.push((7000, NoteOff { channel: 0, key }));
    }
    events.extend([
        (15000, cc(0)),
        (
            15100,
            NoteOn {
                channel: 0,
                key: 76,
                vel: 90,
            },
        ),
        (
            26000,
            NoteOff {
                channel: 0,
                key: 76,
            },
        ),
    ]);
    events.sort_by_key(|e| e.0);
    let mut first = Vec::new();
    for predictive in [true, false] {
        r.prepare(Score {
            events: events.clone(),
            end: 30000,
            saturated_velocities: 0,
        })
        .unwrap();
        let mut buf = [0.; 2 * BLOCK];
        let mut all = Vec::new();
        let mut sustained = 0;
        let mut frame = 0;
        loop {
            if predictive {
                while r.predict(96000).unwrap() {}
            }
            let n = r.render(&mut buf).unwrap();
            if n == 0 {
                break;
            }
            frame += n;
            all.extend_from_slice(&buf[..n]);
            all.extend_from_slice(&buf[BLOCK..BLOCK + n]);
            if frame == 8192 {
                sustained = r.cache.pinned();
                assert!(sustained > 0)
            }
            if frame == 16384 {
                assert!(r.cache.pinned() >= sustained)
            }
            assert!(frame < 48000 * 10);
        }
        assert!(frame > 48000);
        assert_eq!(r.cache.pinned(), 0);
        if predictive {
            assert!(r.cache.stats.peak_decoded < 96 << 20);
            assert_eq!(r.cache.stats.misses, 0);
            first = all;
        } else {
            assert_eq!(first.len(), all.len());
            assert!(first == all);
        }
    }
}
