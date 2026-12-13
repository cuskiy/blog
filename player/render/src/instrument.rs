//! Flatten preset/instrument hierarchy once. Voices and prediction share the same regions.
use soundfont::{
    SoundFont2, Zone,
    raw::{
        ControllerPalette::General,
        GeneralPalette, GeneratorAmount,
        GeneratorType::{self, *},
        Modulator, SourceType,
        default_modulators::*,
    },
};
use std::sync::Arc;

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy)]
pub struct Params([f32; EndOper as usize]);

impl Params {
    pub fn get(&self, generator: GeneratorType) -> f32 {
        self.0[generator as usize]
    }

    pub fn add(&mut self, generator: GeneratorType, amount: f32) {
        self.0[generator as usize] += amount;
    }
}

fn reserved(g: GeneratorType) -> bool {
    matches!(
        g,
        Unused1 | Unused2 | Unused3 | Unused4 | Unused5 | Reserved1 | Reserved2 | Reserved3
    )
}

struct Layer {
    keys: [u8; 2],
    velocities: [u8; 2],
    params: Params,
    routes: Vec<Modulator>,
}

impl Layer {
    fn new(instrument: bool) -> Self {
        let mut params = Params([0.; EndOper as usize]);
        let mut routes = Vec::new();
        if instrument {
            for g in [
                DelayModLFO,
                DelayVibLFO,
                DelayModEnv,
                AttackModEnv,
                HoldModEnv,
                DecayModEnv,
                ReleaseModEnv,
                DelayVolEnv,
                AttackVolEnv,
                HoldVolEnv,
                DecayVolEnv,
                ReleaseVolEnv,
            ] {
                params.add(g, -12000.);
            }
            for g in [Keynum, Velocity, OverridingRootKey] {
                params.add(g, -1.);
            }
            params.add(InitialFilterFc, 13500.);
            params.add(ScaleTuning, 100.);
            routes.extend([
                DEFAULT_VEL2ATT_MOD,
                DEFAULT_VEL2FILTER_MOD,
                DEFAULT_AT2VIBLFO_MOD,
                DEFAULT_MOD2VIBLFO_MOD,
                DEFAULT_ATT_MOD,
                DEFAULT_PAN_MOD,
                DEFAULT_EXPR_MOD,
                DEFAULT_REVERB_MOD,
                DEFAULT_CHORUS_MOD,
                default_pitch_bend_mod(FineTune),
            ]);
        }
        Self {
            keys: [0, 127],
            velocities: [0, 127],
            params,
            routes,
        }
    }

    fn apply(&mut self, zone: &Zone) -> Result<()> {
        for gen_value in &zone.gen_list {
            let g = gen_value
                .ty
                .into_result()
                .map_err(|_| "unknown generator")?;
            match (g, &gen_value.amount) {
                (KeyRange, GeneratorAmount::Range(r)) => self.keys = [r.low, r.high],
                (VelRange, GeneratorAmount::Range(r)) => self.velocities = [r.low, r.high],
                (Instrument | SampleID, GeneratorAmount::U16(_)) => {}
                (EndOper, _) => return Err("unexpected terminal generator"),
                _ if reserved(g) => return Err("reserved generator"),
                (_, GeneratorAmount::I16(v)) => self.params.0[g as usize] = f32::from(*v),
                _ => return Err("invalid generator value"),
            }
        }
        for &m in &zone.mod_list {
            if reserved(m.dest)
                || matches!(
                    m.dest,
                    EndOper
                        | Instrument
                        | KeyRange
                        | VelRange
                        | SampleID
                        | SampleModes
                        | ExclusiveClass
                        | Keynum
                        | Velocity
                        | OverridingRootKey
                )
                || [m.src, m.amt_src].iter().any(|s| {
                    matches!(s.ty, SourceType::Unknown(_))
                        || matches!(
                            s.controller_palette,
                            General(GeneralPalette::Unknown(_) | GeneralPalette::Link)
                        )
                })
            {
                return Err("unsupported modulator");
            }
            if let Some(slot) = self.routes.iter_mut().find(|r| {
                r.src == m.src
                    && r.amt_src == m.amt_src
                    && r.dest == m.dest
                    && r.transform == m.transform
            }) {
                *slot = m;
            } else {
                self.routes.push(m);
            }
        }
        Ok(())
    }
}

pub struct Region {
    keys: [u8; 2],
    velocities: [u8; 2],
    pub sample: usize,
    pub rate: u32,
    pub root: u8,
    pub correction: i8,
    pub loops: [u32; 2],
    pub params: Params,
    pub uses_mod_env: bool,
    pub routes: Box<[Modulator]>,
}

pub struct Preset {
    pub bank: u32,
    pub program: u32,
    regions: Vec<Arc<Region>>,
}

impl Preset {
    pub fn regions(&self, key: u8, vel: u8) -> impl Iterator<Item = &Arc<Region>> {
        self.regions.iter().filter(move |r| {
            r.keys[0] <= key && key <= r.keys[1] && r.velocities[0] <= vel && vel <= r.velocities[1]
        })
    }

    pub fn samples(&self, key: u8, vel: u8) -> impl Iterator<Item = usize> + '_ {
        self.regions(key, vel).map(|r| r.sample)
    }
}

pub struct SoundFont(Vec<Arc<Preset>>);

fn zones(zones: &[Zone], instrument: bool) -> impl Iterator<Item = Result<(usize, Layer)>> {
    let link = move |z: &Zone| {
        if instrument {
            z.sample().copied()
        } else {
            z.instrument().copied()
        }
    };
    let global = zones.first().filter(|z| link(z).is_none());
    zones
        .iter()
        .skip(usize::from(global.is_some()))
        .map(move |z| {
            let id = link(z).ok_or("missing local zone reference")?;
            let mut layer = Layer::new(instrument);
            if let Some(g) = global {
                layer.apply(g)?;
            }
            layer.apply(z)?;
            Ok((usize::from(id), layer))
        })
}

impl SoundFont {
    pub fn presets(&self) -> &[Arc<Preset>] {
        &self.0
    }

    pub fn index(sf: &SoundFont2) -> Result<Self> {
        let mut presets = Vec::new();
        for p in &sf.presets {
            let mut regions = Vec::new();
            for parent in zones(&p.zones, false) {
                let (id, preset) = parent?;
                let instrument = sf.instruments.get(id).ok_or("missing instrument")?;
                for child in zones(&instrument.zones, true) {
                    let (sample, mut layer) = child?;
                    let intersect = |a: [u8; 2], b: [u8; 2]| [a[0].max(b[0]), a[1].min(b[1])];
                    let keys = intersect(preset.keys, layer.keys);
                    let velocities = intersect(preset.velocities, layer.velocities);
                    if keys[0] > keys[1] || velocities[0].max(1) > velocities[1] {
                        continue;
                    }
                    let h = sf.sample_headers.get(sample).ok_or("missing sample")?;
                    for (v, delta) in layer.params.0.iter_mut().zip(preset.params.0) {
                        *v += delta;
                    }
                    layer.routes.extend_from_slice(&preset.routes);
                    layer.routes.retain(|m| m.amount != 0);
                    // A controller can enable a route midway through a note:
                    // count potential destinations, not just initial depth.
                    let uses_mod_env = layer.params.get(ModEnvToPitch) != 0.
                        || layer.params.get(ModEnvToFilterFc) != 0.
                        || layer
                            .routes
                            .iter()
                            .any(|m| matches!(m.dest, ModEnvToPitch | ModEnvToFilterFc));
                    regions.push(Arc::new(Region {
                        keys,
                        velocities,
                        sample,
                        rate: h.sample_rate,
                        root: h.origpitch,
                        correction: h.pitchadj,
                        loops: [h.loop_start, h.loop_end],
                        params: layer.params,
                        uses_mod_env,
                        routes: layer.routes.into_boxed_slice(),
                    }));
                }
            }
            if !regions.is_empty() {
                presets.push(Arc::new(Preset {
                    bank: p.header.bank.into(),
                    program: p.header.preset.into(),
                    regions,
                }));
            }
        }
        presets.sort_by_key(|p| (p.bank, p.program));
        Ok(Self(presets))
    }
}
