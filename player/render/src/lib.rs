//! Single-threaded SF3 renderer. The browser transports bytes, not MIDI events.
pub mod bank;
pub mod cache;
mod control;
pub mod decode;
mod effects;
#[cfg(test)]
mod fixtures;
mod instrument;
mod pcm;
pub mod program;
pub mod render;
mod synth;
pub mod timeline;
mod voice;
#[cfg(target_arch = "wasm32")]
mod wasm;
const BLOCK: usize = 1024;
#[unsafe(no_mangle)]
pub fn block_size() -> usize {
    BLOCK
}
