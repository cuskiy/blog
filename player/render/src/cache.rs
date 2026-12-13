//! A cache entry owns its pages until the last voice lets go. Pending
//! decodes have their own reservation and never expose partial PCM.
use crate::pcm::{PAGE, Page, Pcm};
use crate::{bank::Stream, decode::Decoder, program::Command};
use std::sync::Arc;

pub const PAGE_BYTES: usize = PAGE * size_of::<f32>();
const CAPACITY: &str = "decoded sample budget exhausted";

#[derive(Default, Clone, Copy)]
pub struct Stats {
    pub peak_decoded: usize,
    pub peak_pinned: usize,
    pub hits: usize,
    pub misses: usize,
    pub discarded: usize,
}

struct Entry {
    pcm: Option<Arc<Pcm>>,
    used: usize,
    next: usize,
    speculative: bool,
    tracked: bool,
}

struct Load {
    id: usize,
    pcm: Pcm,
    decoder: Decoder,
}

pub struct Cache {
    pub stats: Stats,
    bytes: Arc<Vec<u8>>,
    samples: Vec<Stream>,
    free: Vec<Page>,
    capacity: usize,
    entries: Vec<Entry>,
    loading: Option<Load>,
    cursor: usize,
    tracked: Vec<usize>,
    pins: Vec<(usize, Arc<Pcm>)>,
    missing: Vec<usize>,
}

impl Cache {
    pub fn new(bytes: Vec<u8>, samples: Vec<Stream>, budget: usize, voices: usize) -> Self {
        let capacity = budget / PAGE_BYTES;
        let entries = samples
            .iter()
            .map(|_| Entry {
                pcm: None,
                used: 0,
                next: usize::MAX,
                speculative: false,
                tracked: false,
            })
            .collect();
        // Reserve every page up front without faulting in unused PCM.
        let free = (0..capacity).map(|_| Vec::with_capacity(PAGE)).collect();
        Self {
            bytes: Arc::new(bytes),
            tracked: Vec::with_capacity(samples.len()),
            samples,
            free,
            entries,
            capacity,
            stats: Stats::default(),
            cursor: 0,
            loading: None,
            pins: Vec::with_capacity(voices),
            missing: Vec::with_capacity(voices),
        }
    }

    pub fn reset(&mut self) {
        self.cancel();
        self.cursor = 0;
        self.stats = Stats {
            peak_decoded: self.decoded(),
            ..Stats::default()
        };
        self.tracked.clear();
        for e in &mut self.entries {
            e.tracked = false;
            e.next = usize::MAX;
            e.used = 0
        }
    }

    fn decoded(&self) -> usize {
        (self.capacity - self.free.len()) * PAGE_BYTES
    }
    // Count unique sample pages, not voices. Keep only candidate IDs so the
    // meter neither scans the full bank per note nor holds its own PCM pins.
    pub fn pinned(&mut self) -> usize {
        let mut bytes = 0;
        self.tracked.retain(|&id| {
            let e = &mut self.entries[id];
            e.tracked = e.pcm.as_ref().is_some_and(|pcm| {
                if Arc::strong_count(pcm) == 1 {
                    return false;
                }
                bytes += pcm.len().div_ceil(PAGE) * PAGE_BYTES;
                true
            });
            e.tracked
        });
        bytes
    }

    fn cancel(&mut self) {
        if let Some(load) = self.loading.take() {
            load.pcm.recycle(&mut self.free);
            self.stats.discarded += 1;
        }
    }

    fn begin(&mut self, id: usize, optional: bool) -> Result<bool, &'static str> {
        let sample = &self.samples[id];
        let need = sample.frames.div_ceil(PAGE);
        while need > self.free.len() {
            // Prefer a page not needed in the prediction window, then LRU.
            // Speculation must never displace something due sooner.
            let victim = self
                .entries
                .iter()
                .enumerate()
                .filter(|(_, e)| !optional || e.next == usize::MAX)
                .filter(|(_, e)| e.pcm.as_ref().is_some_and(|p| Arc::strong_count(p) == 1))
                .min_by_key(|(_, e)| (e.next != usize::MAX, e.used))
                .map(|(i, _)| i);
            let Some(i) = victim else {
                return if optional { Ok(false) } else { Err(CAPACITY) };
            };
            let entry = &mut self.entries[i];
            let pcm = Arc::into_inner(entry.pcm.take().unwrap()).unwrap();
            pcm.recycle(&mut self.free);
            self.stats.discarded += usize::from(entry.speculative);
        }
        let decoder = Decoder::open(&self.bytes, sample)?;
        let pcm = Pcm::reserve(&mut self.free, sample.frames).ok_or(CAPACITY)?;
        self.loading = Some(Load { id, pcm, decoder });
        self.stats.peak_decoded = self.stats.peak_decoded.max(self.decoded());
        Ok(true)
    }

    fn step(&mut self, optional: bool) -> Result<(), &'static str> {
        let load = self.loading.as_mut().unwrap();
        match load.decoder.advance(&mut load.pcm, optional) {
            Ok(false) => return Ok(()),
            Err(error) => {
                self.cancel();
                return Err(error);
            }
            Ok(true) => {}
        }
        let Load { id, pcm, .. } = self.loading.take().unwrap();
        let entry = &mut self.entries[id];
        entry.pcm = Some(Arc::new(pcm));
        entry.speculative = optional;
        Ok(())
    }

    /// One bounded slice. Caller schedules only with sufficient output credit.
    pub fn predict(
        &mut self,
        events: &[(u32, Command)],
        played: usize,
        until: u32,
    ) -> Result<bool, &'static str> {
        self.cursor = self.cursor.max(played);
        if self.loading.is_some() {
            self.step(true)?;
            return Ok(true);
        }
        // A dense controller run or a warm cache can otherwise walk the
        // entire lookahead without hitting the decoder's packet limit.
        for _ in 0..128 {
            let Some((frame, cmd)) = events.get(self.cursor) else {
                return Ok(false);
            };
            if *frame > until {
                return Ok(false);
            }
            if let Command::Note {
                key, vel, preset, ..
            } = cmd
            {
                for id in preset.samples(*key, *vel) {
                    let e = &mut self.entries[id];
                    e.next = e.next.min(self.cursor);
                    if e.pcm.is_none() {
                        if !self.begin(id, true)? {
                            return Ok(false);
                        }
                        self.step(true)?;
                        return Ok(true);
                    }
                }
            }
            self.cursor += 1;
        }
        Ok(self.cursor < events.len())
    }

    fn pin(&mut self, id: usize, index: usize) -> Result<(), &'static str> {
        if self.pins.len() == self.pins.capacity() {
            return Err("voice capacity exceeded");
        }
        if self.entries[id].pcm.is_none() {
            self.stats.misses += 1;
            if self.loading.as_ref().is_none_or(|l| l.id != id) {
                self.cancel();
                self.begin(id, false)?;
            }
            self.step(false)?;
        } else {
            self.stats.hits += 1
        }
        let e = &mut self.entries[id];
        if !e.tracked {
            self.tracked.push(id);
            e.tracked = true;
        }
        e.used = index;
        e.next = usize::MAX;
        e.speculative = false;
        self.pins.push((id, e.pcm.as_ref().unwrap().clone()));
        Ok(())
    }

    pub fn admit(
        &mut self,
        ids: impl Iterator<Item = usize>,
        index: usize,
        start: impl FnOnce(&[(usize, Arc<Pcm>)]) -> Result<(), &'static str>,
    ) -> Result<(), &'static str> {
        // Pin present layers before reclaiming space for missing ones.
        let result = (|| {
            for id in ids {
                if self.pins.len() + self.missing.len() >= self.pins.capacity() {
                    return Err("voice capacity exceeded");
                }
                if self.entries[id].pcm.is_some() {
                    self.pin(id, index)?;
                } else {
                    self.missing.push(id)
                }
            }
            for i in 0..self.missing.len() {
                self.pin(self.missing[i], index)?;
            }
            let pinned = self.pinned();
            self.stats.peak_pinned = self.stats.peak_pinned.max(pinned);
            start(&self.pins)
        })();
        self.pins.clear();
        self.missing.clear();
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bank::Bank;

    #[test]
    fn controller_prediction_yields_and_resumes_without_decoding() {
        let events: Vec<_> = (0..1024)
            .map(|frame| {
                (
                    frame,
                    Command::Send(crate::timeline::MidiEvent::SystemReset),
                )
            })
            .collect();
        let mut cache = Cache::new(Vec::new(), Vec::new(), PAGE_BYTES, 1);
        assert!(cache.predict(&events, 0, 1023).unwrap());
        // If playback overtakes the lookahead, resume from the played cursor.
        assert!(!cache.predict(&events, 1023, 1023).unwrap());
        assert_eq!(cache.decoded(), 0);
    }

    #[test]
    fn rollback_and_pinned_victim() {
        let bank =
            Bank::index(std::fs::read("../../static/soundfont/MuseScore_General.sf3").unwrap())
                .unwrap();
        let ids: Vec<_> = bank
            .samples
            .iter()
            .enumerate()
            .filter(|(_, s)| s.frames < PAGE)
            .take(4)
            .map(|(i, _)| i)
            .collect();
        let mut c = Cache::new(bank.bytes, bank.samples, PAGE_BYTES * 3, 4);
        let mut voice = None;
        c.admit([ids[0]].into_iter(), 0, |p| {
            voice = Some(p[0].1.clone());
            Ok(())
        })
        .unwrap();
        // Repeating the same layer does not multiply its resident bytes.
        let repeated = [ids[0], ids[0]];
        c.admit(repeated.into_iter(), 1, |_| Ok(())).unwrap();
        assert_eq!(c.stats.peak_pinned, PAGE_BYTES);
        for n in 0..=2 {
            let result = c.admit(ids[1..1 + n].iter().copied(), 1, |_| Err("injected"));
            assert_eq!(result, Err("injected"));
            assert_eq!(c.pinned(), PAGE_BYTES);
        }
        assert_eq!(
            c.admit(ids[1..].iter().copied(), 2, |_| panic!("partial note")),
            Err(CAPACITY)
        );
        assert_eq!(c.pinned(), PAGE_BYTES);
        assert!(Arc::ptr_eq(
            voice.as_ref().unwrap(),
            c.entries[ids[0]].pcm.as_ref().unwrap()
        ));
        drop(voice);
        assert_eq!(c.pinned(), 0);
        c.admit(ids[1..].iter().copied(), 3, |_| Ok(())).unwrap();
        assert_eq!(c.stats.peak_decoded, PAGE_BYTES * 3);
        assert_eq!(c.stats.peak_pinned, PAGE_BYTES * 3);
        assert_eq!(c.decoded(), PAGE_BYTES * 3);
        assert!(c.entries[ids[0]].pcm.is_none());
    }

    #[test]
    fn yield_and_cancel_partial_page_chain() {
        let bank =
            Bank::index(std::fs::read("../../static/soundfont/SalamanderGrandPiano.sf3").unwrap())
                .unwrap();
        let events = vec![(
            72000,
            Command::Note {
                channel: 0,
                key: 60,
                vel: 100,
                preset: bank.font.presets()[0].clone(),
            },
        )];
        let mut c = Cache::new(bank.bytes, bank.samples, 5 << 20, 4);
        assert!(!c.predict(&events, 0, 71999).unwrap());
        assert_eq!(c.decoded(), 0);
        assert!(c.predict(&events, 0, 96000).unwrap());
        assert!(c.loading.is_some());
        assert!(c.pinned() == 0 && c.decoded() > 0);
        c.reset();
        assert_eq!(c.decoded(), 0);
        while c.predict(&events, 0, 96000).unwrap() {}
        assert!(c.entries[440].pcm.is_some());
        assert!(c.entries[441].pcm.is_none());
        assert_eq!(c.stats.discarded, 0);
        assert_eq!(
            c.admit([440, 441].into_iter(), 0, |_| panic!("half a stereo note")),
            Err(CAPACITY)
        );
        assert_eq!(c.pinned(), 0);
    }
}
