//! Immutable once published to a voice. Page boundaries are not sample boundaries.
use crate::instrument::Params;
use soundfont::raw::GeneratorType::*;
use std::sync::Arc;

pub const PAGE: usize = 16384;
pub type Page = Vec<f32>;

pub struct Pcm {
    pages: Vec<Page>,
    frames: usize,
}

impl Pcm {
    pub fn reserve(free: &mut Vec<Page>, frames: usize) -> Option<Self> {
        let at = free.len().checked_sub(frames.div_ceil(PAGE))?;
        Some(Self {
            pages: free.split_off(at),
            frames,
        })
    }

    pub fn recycle(self, free: &mut Vec<Page>) {
        free.extend(self.pages);
    }

    pub fn len(&self) -> usize {
        self.frames
    }

    pub fn write(&mut self, mut offset: usize, mut data: &[f32]) {
        while !data.is_empty() {
            let page = &mut self.pages[offset / PAGE];
            page.truncate(offset % PAGE);
            let take = data.len().min(PAGE - offset % PAGE);
            page.extend_from_slice(&data[..take]);
            offset += take;
            data = &data[take..];
        }
    }

    fn read(&self, index: usize) -> f32 {
        self.pages[index / PAGE][index % PAGE]
    }
}

const PHASES: usize = 256;

// Scale the low-pass cutoff *before* stepping through the sample. At
// unity and below the original interpolator is exact at integer phases.
type Kernel<const N: usize> = Vec<[f32; N]>;
const BANDS: usize = 64;

pub struct Sinc {
    original: Kernel<8>,
    down: Vec<Kernel<16>>,
    wide: Vec<Kernel<32>>,
}

fn kernel<const N: usize>(cutoff: f64) -> Kernel<N> {
    let sinc = |x: f64| {
        let t = x * std::f64::consts::PI;
        if t == 0. { 1. } else { t.sin() / t }
    };
    let radius = (N / 2) as f64;
    (0..=PHASES)
        .map(|i| {
            let weights: [f64; N] = std::array::from_fn(|j| {
                let d = j as f64 + 1. - radius - i as f64 / PHASES as f64;
                sinc(d * cutoff) * sinc(d / radius)
            });
            let sum: f64 = weights.iter().sum();
            weights.map(|w| (w / sum) as f32)
        })
        .collect()
}

fn convolve<const N: usize>(table: &Kernel<N>, phase: f64, sample: impl Fn(usize) -> f32) -> f32 {
    let i = phase as usize;
    let mix = (phase - i as f64) as f32;
    let (a, b) = (&table[i], &table[i + 1]);
    if mix == 0. {
        // Integral transpositions still need the full anti-alias filter.
        return a.iter().enumerate().map(|(k, w)| sample(k) * w).sum();
    }
    let mut sum = 0.;
    for k in 0..N {
        sum += sample(k) * (a[k] + (b[k] - a[k]) * mix);
    }
    sum
}

impl Sinc {
    // Read backwards from the current write position. The chorus keeps
    // at least four samples of history on both sides of every tap.
    pub fn delay(&self, ring: &[f32], head: usize, frames: f64) -> f32 {
        debug_assert!(ring.len().is_power_of_two());
        let start = head + ring.len() + 3 - frames as usize;
        let phase = frames.fract() * PHASES as f64;
        convolve(&self.original, phase, |k| {
            ring[(start - k) & (ring.len() - 1)]
        })
    }

    pub fn shared() -> &'static Self {
        static TABLE: std::sync::OnceLock<Sinc> = std::sync::OnceLock::new();
        TABLE.get_or_init(|| {
            let cutoff = |i: usize| i as f64 / BANDS as f64;
            Self {
                original: kernel(1.),
                down: (BANDS / 2..BANDS).map(|i| kernel(cutoff(i))).collect(),
                wide: (0..BANDS / 2).map(|i| kernel(cutoff(i))).collect(),
            }
        })
    }
}

pub struct Reader {
    pcm: Arc<Pcm>,
    position: f64,
    step: f64,
    band: usize,
    start: usize,
    end: usize,
    loop_start: usize,
    loop_end: usize,
    wrapped: bool,
    mode: u8,
}

impl Reader {
    pub fn new(pcm: Arc<Pcm>, loops: [u32; 2], params: &Params) -> Result<Self, &'static str> {
        let shifted = |base, fine, coarse| {
            let offset = params.get(fine) as i64 + 32768 * params.get(coarse) as i64;
            usize::try_from(base + offset).map_err(|_| "negative sample address")
        };
        let start = shifted(0, StartAddrsOffset, StartAddrsCoarseOffset)?;
        let end = shifted(pcm.len() as i64, EndAddrsOffset, EndAddrsCoarseOffset)?;
        if start >= end || end > pcm.len() {
            return Err("invalid sample window");
        }
        let mode = params.get(SampleModes) as u8 & 3;
        let (loop_start, loop_end) = if mode == 1 || mode == 3 {
            let a = shifted(
                i64::from(loops[0]),
                StartloopAddrsOffset,
                StartloopAddrsCoarseOffset,
            )?;
            let b = shifted(
                i64::from(loops[1]),
                EndloopAddrsOffset,
                EndloopAddrsCoarseOffset,
            )?;
            if a < start || a >= b || b > end {
                return Err("invalid loop window");
            }
            (a, b)
        } else {
            (0, 0)
        };
        Ok(Self {
            pcm,
            position: start as f64,
            step: 1.,
            band: BANDS,
            start,
            end,
            loop_start,
            loop_end,
            wrapped: false,
            mode,
        })
    }

    pub fn release(&mut self) {
        if self.mode == 3 {
            self.mode = 0;
        }
    }

    fn neighbor(&self, index: i64) -> f32 {
        let a = self.loop_start as i64;
        let b = self.loop_end as i64;
        let i = if (self.wrapped && index < a) || (self.mode & 1 != 0 && index >= b) {
            a + (index - a).rem_euclid(b - a)
        } else {
            index.clamp(self.start as i64, self.end as i64 - 1)
        };
        self.pcm.read(i as usize)
    }

    fn interpolate<const N: usize>(&self, pos: usize, phase: f64, table: &Kernel<N>) -> f32 {
        let boundary = if self.mode & 1 != 0 {
            self.loop_end
        } else {
            self.end
        };
        let history = if self.wrapped {
            self.loop_start
        } else {
            self.start
        };
        let past = N / 2 - 1;
        if pos >= history + past
            && pos + N / 2 < boundary
            && (past..PAGE - N / 2).contains(&(pos % PAGE))
        {
            let src = &self.pcm.pages[pos / PAGE][pos % PAGE - past..][..N];
            convolve(table, phase, |k| src[k])
        } else {
            convolve(table, phase, |k| {
                self.neighbor(pos as i64 + k as i64 - past as i64)
            })
        }
    }

    // The ratio only changes at a pitch update. BANDS denotes the
    // original full-band kernel, including its integer-phase shortcut.
    pub fn set_step(&mut self, step: f64) {
        self.step = step;
        self.band = if step > 1. {
            (BANDS as f64 / step) as usize
        } else {
            BANDS
        };
    }

    pub fn next(&mut self, sinc: &Sinc) -> Option<f32> {
        let pos = self.position as usize;
        if pos >= self.end {
            return None;
        }
        let phase = (self.position - pos as f64) * PHASES as f64;
        let sample = if self.band < BANDS / 2 {
            self.interpolate(pos, phase, &sinc.wide[self.band])
        } else if self.band < BANDS {
            self.interpolate(pos, phase, &sinc.down[self.band - BANDS / 2])
        } else if phase == 0. {
            self.pcm.read(pos)
        } else {
            self.interpolate(pos, phase, &sinc.original)
        };
        self.position += self.step;
        if self.mode & 1 != 0 && self.position >= self.loop_end as f64 {
            self.wrapped = true;
            let span = (self.loop_end - self.loop_start) as f64;
            self.position = self.loop_start as f64 + (self.position - self.loop_end as f64) % span;
        }
        Some(sample)
    }
}
