//! Private Worker ABI. Pointer views are borrowed only until the next command.
use crate::{
    BLOCK,
    bank::{Bank, MAX_BANK},
    render::Renderer,
    timeline::{MAX_MIDI, Score},
};
use std::cell::RefCell;

struct Session {
    input: Vec<u8>,
    synth: Option<Renderer>,
    rate: u32,
    pcm: [f32; BLOCK * 2],
    error: &'static str,
    saturated: u32,
    duration: u32,
    pages: usize,
}

thread_local! {
    static STATE: RefCell<Session>=const {RefCell::new(Session{
        input:Vec::new(),synth:None,rate:0,pcm:[0.;BLOCK*2],error:"",saturated:0,duration:0,pages:0,
    })};
}

fn pages() -> usize {
    core::arch::wasm32::memory_size::<0>()
}

fn run(f: impl FnOnce(&mut Session) -> Result<usize, &'static str>) -> i32 {
    STATE.with_borrow_mut(|state| match f(state) {
        Ok(n) => n as i32,
        Err(message) => {
            state.error = message;
            -1
        }
    })
}

#[unsafe(no_mangle)]
pub fn input(size: usize) -> i32 {
    run(|s| {
        if size == 0
            || size
                > if s.synth.is_some() {
                    MAX_MIDI
                } else {
                    MAX_BANK
                }
        {
            return Err("invalid input size");
        }
        s.input = vec![0; size];
        Ok(s.input.as_mut_ptr() as usize)
    })
}

#[unsafe(no_mangle)]
pub fn bank(rate: u32, budget: usize) -> i32 {
    run(|s| {
        if s.synth.is_some() || !(8000..=96000).contains(&rate) || !(1..=512).contains(&budget) {
            return Err("invalid bank configuration");
        }
        s.rate = rate;
        s.synth = Some(Renderer::new(
            Bank::index(std::mem::take(&mut s.input))?,
            rate,
            budget << 20,
        ));
        Ok(0)
    })
}

#[unsafe(no_mangle)]
pub fn song(boost: f32) -> i32 {
    run(|s| {
        let score = Score::parse(&std::mem::take(&mut s.input), s.rate)?;
        s.saturated = score.saturated_velocities;
        s.duration = score.end;
        s.synth
            .as_mut()
            .ok_or("missing bank")?
            .prepare_with_boost(score, boost)?;
        // Return a contiguous reservation to the allocator for packet readers,
        // transient Vorbis tables and page handles, before rendering.
        let mut scratch = Vec::<u8>::new();
        scratch
            .try_reserve_exact(16 << 20)
            .map_err(|_| "decoder scratch unavailable")?;
        std::hint::black_box(&scratch);
        drop(scratch);
        s.pages = pages();
        Ok(s.pcm.as_ptr() as usize)
    })
}

#[unsafe(no_mangle)]
pub fn clear_song() -> i32 {
    run(|s| {
        s.synth.as_mut().ok_or("missing bank")?.clear_song();
        Ok(0)
    })
}

#[unsafe(no_mangle)]
pub fn duration() -> u32 {
    STATE.with_borrow(|s| s.duration)
}

#[unsafe(no_mangle)]
pub fn render() -> i32 {
    run(|s| {
        let n = s.synth.as_mut().ok_or("missing bank")?.render(&mut s.pcm)?;
        if pages() != s.pages {
            return Err("render memory grew");
        }
        Ok(n)
    })
}

#[unsafe(no_mangle)]
pub fn predict(frames: u32) -> i32 {
    run(|s| {
        let more = s.synth.as_mut().ok_or("missing bank")?.predict(frames)?;
        if pages() != s.pages {
            return Err("decode memory grew");
        }
        Ok(usize::from(more))
    })
}

#[unsafe(no_mangle)]
pub fn error_ptr() -> usize {
    STATE.with_borrow(|s| s.error.as_ptr() as usize)
}
#[unsafe(no_mangle)]
pub fn error_size() -> usize {
    STATE.with_borrow(|s| s.error.len())
}
#[unsafe(no_mangle)]
pub fn stat(index: u32) -> usize {
    STATE.with_borrow(|s| {
        let Some(r) = s.synth.as_ref() else { return 0 };
        let t = r.cache.stats;
        match index {
            0 => t.peak_decoded,
            1 => t.peak_pinned,
            2 => t.hits,
            3 => t.misses,
            4 => t.discarded,
            5 => s.saturated as usize,
            _ => 0,
        }
    })
}
