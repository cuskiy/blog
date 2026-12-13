//! Packet-at-a-time decoding into a reserved mono slot, never in the worklet.
use crate::bank::Stream;
use crate::pcm::Pcm;
use lewton::inside_ogg::OggStreamReader;
use std::{io::Cursor, ops::Range, sync::Arc};

struct Span {
    bytes: Arc<Vec<u8>>,
    range: Range<usize>,
}
impl AsRef<[u8]> for Span {
    fn as_ref(&self) -> &[u8] {
        &self.bytes[self.range.clone()]
    }
}

pub struct Decoder {
    reader: OggStreamReader<Cursor<Span>>,
    frames: usize,
    written: usize,
    padding: usize,
}

impl Decoder {
    pub fn open(bytes: &Arc<Vec<u8>>, stream: &Stream) -> Result<Self, &'static str> {
        bytes.get(stream.range.clone()).ok_or("truncated sample")?;
        let data = Span {
            bytes: bytes.clone(),
            range: stream.range.clone(),
        };
        let reader =
            OggStreamReader::new(Cursor::new(data)).map_err(|_| "invalid Vorbis headers")?;
        if reader.ident_hdr.audio_channels != 1 || reader.ident_hdr.audio_sample_rate != stream.rate
        {
            return Err("unexpected Vorbis format");
        }
        Ok(Self {
            reader,
            frames: stream.frames,
            written: 0,
            padding: 0,
        })
    }

    /// The final page can contain encoder padding, especially when all
    /// audio fits on one page and Lewton has no previous granule to subtract.
    fn packet(&mut self, output: &mut Pcm) -> Result<bool, &'static str> {
        if output.len() != self.frames {
            return Err("invalid sample reservation");
        }
        let packet: Option<Vec<Vec<f32>>> = self
            .reader
            .read_dec_packet_generic()
            .map_err(|_| "invalid Vorbis packet")?;
        let Some(mut channels) = packet else {
            if self.written != self.frames
                || self.reader.get_last_absgp() != Some(self.frames as u64)
            {
                return Err("incomplete sample");
            }
            return Ok(true);
        };
        if channels.len() != 1 {
            return Err("unexpected Vorbis channels");
        }
        let pcm = channels.pop().unwrap();
        let n = pcm.len().min(self.frames - self.written);
        self.padding += pcm.len() - n;
        if self.padding > 1usize << self.reader.ident_hdr.blocksize_1 {
            return Err("oversized sample");
        }
        if !pcm[..n].iter().all(|x| x.is_finite()) {
            return Err("non-finite sample");
        }
        output.write(self.written, &pcm[..n]);
        self.written += n;
        Ok(false)
    }

    /// Predicted work yields after a small packet budget. Demand resumes
    /// the same stream and must reach its verified end before admission.
    pub fn advance(&mut self, output: &mut Pcm, speculative: bool) -> Result<bool, &'static str> {
        const SLICE: usize = 32;
        let mut packets = 0;
        loop {
            if self.packet(output)? {
                return Ok(true);
            }
            packets += 1;
            if speculative && packets == SLICE {
                return Ok(false);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bank::Bank;

    #[test]
    fn complete_and_corrupt_streams() {
        let mut bank =
            Bank::index(std::fs::read("../../static/soundfont/MuseScore_General.sf3").unwrap())
                .unwrap();
        let stream = bank.samples.iter_mut().min_by_key(|s| s.frames).unwrap();
        let mut free = vec![Vec::with_capacity(crate::pcm::PAGE)];
        let mut out = Pcm::reserve(&mut free, stream.frames).unwrap();
        let mut bytes = Arc::new(bank.bytes);
        let decode = |data: &Arc<Vec<u8>>, s: &Stream, dst: &mut Pcm| {
            Decoder::open(data, s)?.advance(dst, false)
        };
        decode(&bytes, stream, &mut out).unwrap();
        assert_eq!(out.len(), stream.frames);
        assert!(Pcm::reserve(&mut free, stream.frames).is_none());
        let frames = stream.frames;
        stream.frames = frames - 1;
        assert!(decode(&bytes, stream, &mut out).is_err());
        stream.frames = frames;
        stream.range.end -= 1;
        assert!(decode(&bytes, stream, &mut out).is_err());
        stream.range.end += 1;
        Arc::get_mut(&mut bytes).unwrap()[stream.range.end - 1] ^= 1;
        assert!(decode(&bytes, stream, &mut out).is_err());
    }
}
