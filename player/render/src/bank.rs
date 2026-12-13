//! Checked SF3 structure. Only sample spans and zone metadata survive indexing.
use crate::instrument::SoundFont;
use soundfont::{
    SoundFont2,
    raw::{Bag, GeneratorType, RawSoundFontData, SampleHeader},
};
use std::{io::Cursor, ops::Range};

pub const MAX_BANK: usize = 256 << 20;
const MAX_FRAMES: usize = 8 << 20;
type Result<T> = std::result::Result<T, &'static str>;

pub struct Bank {
    pub font: SoundFont,
    pub samples: Vec<Stream>,
    pub bytes: Vec<u8>,
}

pub struct Stream {
    pub range: Range<usize>,
    pub frames: usize,
    pub rate: u32,
    pub loops: Range<u32>,
    pub kind: u16,
}

fn word(data: &[u8], at: usize) -> Result<usize> {
    Ok(u32::from_le_bytes(
        data.get(at..at + 4)
            .ok_or("truncated length")?
            .try_into()
            .unwrap(),
    ) as usize)
}

// The upstream reader asserts RIFF tags and sizes allocations from chunk
// headers. Bound every chunk by its parent before letting it read anything.
fn chunk<'a>(bytes: &mut &'a [u8]) -> Result<(&'a [u8], &'a [u8])> {
    let len = word(bytes, 4)?;
    let tag = &bytes[..4];
    let body = &bytes[8..];
    let data = body.get(..len).ok_or("chunk outside parent")?;
    *bytes = body
        .get(len + (len & 1)..)
        .ok_or("missing RIFF alignment")?;
    Ok((tag, data))
}

fn preflight(bytes: &[u8]) -> Result<()> {
    if bytes.len() > MAX_BANK
        || !bytes.starts_with(b"RIFF")
        || bytes.get(8..12) != Some(b"sfbk")
        || word(bytes, 4)? != bytes.len() - 8
    {
        return Err("invalid SoundFont RIFF");
    }
    let mut root = &bytes[12..];
    for expected in [b"INFO", b"sdta", b"pdta"] {
        let (tag, list) = chunk(&mut root)?;
        if tag != b"LIST" || !list.starts_with(expected) {
            return Err("invalid SoundFont lists");
        }
        let mut body = &list[4..];
        if expected != b"sdta" && body.len() > 4 << 20 {
            return Err("excessive SoundFont metadata");
        }
        let mut count = 0;
        while !body.is_empty() {
            let (id, data) = chunk(&mut body)?;
            count += 1;
            if count > 64 || (expected == b"sdta" && (id != b"smpl" || count != 1)) {
                return Err("unexpected SoundFont chunk");
            }
            if matches!(id, b"ifil" | b"iver") && data.len() != 4 {
                return Err("invalid version");
            }
        }
    }
    if !root.is_empty() {
        return Err("extra SoundFont lists");
    }
    Ok(())
}

fn table(ids: impl Iterator<Item = u16>, bags: &[Bag], gens: usize, mods: usize) -> Result<()> {
    let mut last = 0;
    for (i, id) in ids.enumerate() {
        if (i == 0 && id != 0) || id < last || usize::from(id) >= bags.len() {
            return Err("bad zone reference");
        }
        last = id;
    }
    if usize::from(last) + 1 != bags.len() {
        return Err("missing terminal zone");
    }
    for (i, b) in bags.iter().enumerate() {
        if usize::from(b.generator_id) > gens || usize::from(b.modulator_id) > mods {
            return Err("zone outside table");
        }
        if i > 0 {
            let p = &bags[i - 1];
            if b.generator_id < p.generator_id
                || b.modulator_id < p.modulator_id
                || b.modulator_id - p.modulator_id > 13
            {
                return Err("unsupported zone bounds");
            }
        }
    }
    Ok(())
}

pub(crate) fn metadata(bytes: &[u8]) -> Result<SoundFont2> {
    preflight(bytes)?;
    let mut raw = RawSoundFontData::load(&mut Cursor::new(bytes))
        .map_err(|_| "invalid SoundFont metadata")?;
    let h = &mut raw.hydra;
    if raw.info.version.major != 3
        || h.sample_headers.len() < 2
        || h.sample_headers.len() > 16385
        || h.instrument_headers.len() < 2
        || h.preset_headers.len() < 2
    {
        return Err("expected SF3 with samples and presets");
    }
    table(
        h.preset_headers.iter().map(|p| p.bag_id),
        &h.preset_bags,
        h.preset_generators.len(),
        h.preset_modulators.len(),
    )?;
    table(
        h.instrument_headers.iter().map(|p| p.bag_id),
        &h.instrument_bags,
        h.instrument_generators.len(),
        h.instrument_modulators.len(),
    )?;
    // Polyphone writes all-zero terminal names. The crate skips records by
    // name rather than index, so identify only the actual terminal rows.
    let n = h.sample_headers.len() - 1;
    let p = h.preset_headers.len() - 1;
    let i = h.instrument_headers.len() - 1;
    if h.sample_headers[..n].iter().any(|x| x.name == "EOS")
        || h.preset_headers[..p].iter().any(|x| x.name == "EOP")
        || h.instrument_headers[..i].iter().any(|x| x.name == "EOS")
    {
        return Err("premature terminal record");
    }
    h.sample_headers[n].name = "EOS".into();
    h.preset_headers[p].name = "EOP".into();
    h.instrument_headers[i].name = "EOS".into();
    let sf = SoundFont2::from_raw(raw);
    let mut expanded = 0;
    for preset in &sf.presets {
        if preset.header.preset > 127 {
            return Err("invalid program");
        }
        for z in &preset.zones {
            if z.sample().is_some() {
                return Err("sample outside instrument");
            }
            if let Some(id) = z.instrument() {
                let ins = sf
                    .instruments
                    .get(usize::from(*id))
                    .ok_or("missing instrument")?;
                expanded += ins.zones.len();
                if expanded > 131072 {
                    return Err("excessive instrument expansion");
                }
            }
        }
    }
    for z in sf.instruments.iter().flat_map(|i| &i.zones) {
        if z.instrument().is_some() || z.sample().is_some_and(|s| usize::from(*s) >= n) {
            return Err("invalid sample link");
        }
    }
    for z in sf
        .instruments
        .iter()
        .flat_map(|i| &i.zones)
        .chain(sf.presets.iter().flat_map(|p| &p.zones))
    {
        for g in &z.gen_list {
            if matches!(
                g.ty,
                soundfont::SfEnum::Value(GeneratorType::KeyRange | GeneratorType::VelRange)
            ) && g
                .amount
                .as_range()
                .is_none_or(|r| r.low > r.high || r.high > 127)
            {
                return Err("invalid key or velocity range");
            }
        }
    }
    Ok(sf)
}

fn granule(mut data: &[u8], rate: u32) -> Result<usize> {
    let mut page = 0;
    let serial = word(data, 14)?;
    loop {
        if data.len() < 27
            || !data.starts_with(b"OggS\0")
            || word(data, 14)? != serial
            || word(data, 18)? != page
        {
            return Err("invalid Ogg page");
        }
        let head = 27 + usize::from(data[26]);
        let size: usize = data
            .get(27..head)
            .ok_or("truncated Ogg lacing")?
            .iter()
            .map(|&x| usize::from(x))
            .sum();
        let body = data.get(head..head + size).ok_or("truncated Ogg page")?;
        if page == 0
            && (data[5] != 2
                || !body.starts_with(b"\x01vorbis\0\0\0\0\x01")
                || word(body, 12)? != rate as usize)
        {
            return Err("expected mono Vorbis at sample rate");
        }
        if data[5] & 4 != 0 {
            let frames = word(data, 6)?;
            if head + size != data.len()
                || word(data, 10)? != 0
                || !(8..=MAX_FRAMES).contains(&frames)
            {
                return Err("invalid final granule");
            }
            return Ok(frames);
        }
        data = &data[head + size..];
        page += 1;
    }
}

fn stream(bytes: &[u8], base: usize, h: &SampleHeader, headers: &[SampleHeader]) -> Result<Stream> {
    let range = h.start as usize..h.end as usize;
    if !h.sample_type.is_vorbis()
        || !(400..=192000).contains(&h.sample_rate)
        || (h.origpitch > 127 && h.origpitch != 255)
    {
        return Err("unsupported SF3 sample");
    }
    let data = bytes
        .get(range.clone())
        .ok_or("invalid compressed sample range")?;
    let frames = granule(data, h.sample_rate)?;
    if h.loop_start > h.loop_end || h.loop_end as usize > frames + 1 {
        return Err("invalid loop points");
    }
    if !h.sample_type.is_mono() && h.sample_link != 0 {
        let pair = headers
            .get(usize::from(h.sample_link))
            .ok_or("invalid stereo reference")?;
        if pair.sample_rate != h.sample_rate
            || pair.sample_type.is_left() != h.sample_type.is_right()
            || pair.sample_type.is_right() != h.sample_type.is_left()
        {
            return Err("invalid stereo pair");
        }
    }
    Ok(Stream {
        range: base + range.start..base + range.end,
        frames,
        rate: h.sample_rate,
        loops: h.loop_start..h.loop_end,
        kind: h.sample_type as u16,
    })
}

impl Bank {
    pub fn index(bytes: Vec<u8>) -> Result<Self> {
        let sf = metadata(&bytes)?;
        let chunk = sf.sample_data.smpl.as_ref().ok_or("missing SF3 samples")?;
        let base = chunk.offset as usize;
        let data = &bytes[base..base + chunk.len as usize];
        let mut samples = Vec::with_capacity(sf.sample_headers.len());
        let mut scanned = 0_u64;
        for h in &sf.sample_headers {
            scanned += u64::from(h.end.saturating_sub(h.start));
            if scanned > u64::from(chunk.len) * 4 {
                return Err("excessive SF3 overlap");
            }
            samples.push(stream(data, base, h, &sf.sample_headers)?);
        }
        let font = SoundFont::index(&sf)?;
        if font.presets().is_empty() {
            return Err("no playable presets");
        }
        Ok(Self {
            font,
            samples,
            bytes,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check(bytes: Vec<u8>, count: usize) {
        let bank = Bank::index(bytes).unwrap();
        assert_eq!(bank.samples.len(), count);
        println!(
            "{count} streams, {} presets, {} frames",
            bank.font.presets().len(),
            bank.samples.iter().map(|s| s.frames as u64).sum::<u64>()
        );
    }
    #[test]
    fn shipped_banks() {
        check(
            std::fs::read("../../static/soundfont/MuseScore_General.sf3").unwrap(),
            1246,
        );
        check(
            std::fs::read("../../static/soundfont/SalamanderGrandPiano.sf3").unwrap(),
            960,
        );
    }
    #[test]
    #[ignore = "requires an independent GeneralUser GS 2.0.3 beta file"]
    fn independent_bank() {
        check(
            std::fs::read(std::env::var("TEST_SF3").unwrap()).unwrap(),
            920,
        );
    }
    #[test]
    fn reject_empty_preset() {
        let mut data = std::fs::read("../../static/soundfont/SalamanderGrandPiano.sf3").unwrap();
        let start = data.windows(4).rposition(|s| s == b"pgen").unwrap() + 8;
        // A valid reference with a disjoint key range is unplayable.
        assert_eq!(&data[start..start + 2], &[43, 0]);
        data[start + 2..start + 4].fill(0);
        assert_eq!(Bank::index(data.clone()).err(), Some("no playable presets"));
        // Removing the local instrument link is a distinct structural error.
        assert_eq!(&data[start + 4..start + 6], &[41, 0]);
        data[start + 4] = 0;
        assert_eq!(
            Bank::index(data).err(),
            Some("missing local zone reference")
        );
    }
    #[test]
    fn reject_invalid_metadata() {
        let mut data = std::fs::read("../../static/soundfont/MuseScore_General.sf3").unwrap();
        for (id, offset) in [
            (b"RIFF", 0),
            (b"LIST", 0),
            (b"ifil", 8),
            (b"smpl", 4),
            (b"shdr", 28),
            (b"phdr", 32),
            (b"ibag", 8),
            (b"OggS", 0),
        ] {
            let at = data.windows(4).position(|s| s == id).unwrap() + offset;
            let saved = data[at..at + 4].to_vec();
            data[at..at + 4].fill(255);
            assert!(Bank::index(data.clone()).is_err(), "{id:?}");
            data[at..at + 4].copy_from_slice(&saved);
        }
        for n in [0, 4, 11, 12, 456, data.len() - 1] {
            assert!(Bank::index(data[..n].to_vec()).is_err())
        }
    }
}
