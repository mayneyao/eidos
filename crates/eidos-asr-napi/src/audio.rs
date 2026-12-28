#![forbid(unsafe_code)]

use std::fs::File;
use std::path::Path;

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{CODEC_TYPE_NULL, DecoderOptions};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

const TARGET_SAMPLE_RATE: u32 = tinyasr::SAMPLE_RATE;
/// Flush decoded mono audio every ~2 seconds (at source sample rate) so
/// resampling stays clean and peak memory remains bounded for long files.
const FLUSH_SECONDS: usize = 2;

/// Decodes an audio/video file at `path` into mono 16 kHz `f32` PCM chunks
/// in `[-1.0, 1.0]`, calling `on_chunk` for each chunk.
/// If `max_seconds` is `Some(limit)`, stops after emitting roughly `limit` seconds.
/// Returns total emitted duration in seconds.
pub fn decode_audio_chunks<F>(
    path: &Path,
    max_seconds: Option<f32>,
    mut on_chunk: F,
) -> Result<f32, String>
where
    F: FnMut(&[f32]),
{
    let file = File::open(path).map_err(|e| format!("Failed to open audio file: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("Unsupported or invalid audio format: {e}"))?;

    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "No supported audio track found in file".to_string())?;

    let track_id = track.id;
    let codec_params = track.codec_params.clone();
    let mut decoder = symphonia::default::get_codecs()
        .make(&codec_params, &DecoderOptions::default())
        .map_err(|e| format!("Unsupported audio codec: {e}"))?;

    let max_output_samples = max_seconds.map(|s| (s.max(0.0) * TARGET_SAMPLE_RATE as f32) as usize);
    let mut total_emitted: usize = 0;

    let mut source_rate: u32 = codec_params.sample_rate.unwrap_or(TARGET_SAMPLE_RATE);
    let mut mono_buf: Vec<f32> = Vec::new();
    let mut sample_buf: Option<SampleBuffer<f32>> = None;

    let flush_mono = |buf: &mut Vec<f32>,
                      rate: u32,
                      emitted: &mut usize,
                      limit: Option<usize>,
                      cb: &mut F|
     -> bool {
        if buf.is_empty() {
            return false;
        }
        let resampled = if rate == TARGET_SAMPLE_RATE {
            std::mem::take(buf)
        } else {
            let out = tinyasr::lid::resample(buf, rate, TARGET_SAMPLE_RATE);
            buf.clear();
            out
        };
        if let Some(max_n) = limit {
            let remaining = max_n.saturating_sub(*emitted);
            if remaining == 0 {
                return true;
            }
            let slice = &resampled[..resampled.len().min(remaining)];
            if !slice.is_empty() {
                cb(slice);
                *emitted += slice.len();
            }
            return *emitted >= max_n;
        }
        if !resampled.is_empty() {
            cb(&resampled);
            *emitted += resampled.len();
        }
        false
    };

    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(SymphoniaError::IoError(err))
                if err.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(e) => return Err(format!("Failed reading audio packet: {e}")),
        };

        if packet.track_id() != track_id {
            continue;
        }

        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(SymphoniaError::IoError(err))
                if err.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(e) => return Err(format!("Failed decoding audio packet: {e}")),
        };

        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let packet_rate = spec.rate;

        if packet_rate != source_rate
            && !mono_buf.is_empty()
            && flush_mono(
                &mut mono_buf,
                source_rate,
                &mut total_emitted,
                max_output_samples,
                &mut on_chunk,
            )
        {
            break;
        }
        source_rate = packet_rate;

        let frames = decoded.frames();
        let needed_capacity = decoded.capacity() as u64;
        let sb = match sample_buf {
            Some(ref mut sb) if sb.capacity() >= frames * channels => sb,
            _ => {
                sample_buf = Some(SampleBuffer::<f32>::new(needed_capacity, spec));
                sample_buf.as_mut().expect("sample buffer initialized")
            }
        };
        sb.copy_interleaved_ref(decoded);
        let samples = sb.samples();

        if channels == 1 {
            mono_buf.extend_from_slice(samples);
        } else {
            let inv = 1.0 / (channels as f32);
            mono_buf.reserve(frames);
            for frame in samples.chunks_exact(channels) {
                let sum: f32 = frame.iter().copied().sum();
                mono_buf.push(sum * inv);
            }
        }

        let flush_threshold = (source_rate as usize)
            .saturating_mul(FLUSH_SECONDS)
            .max(16000);
        if mono_buf.len() >= flush_threshold
            && flush_mono(
                &mut mono_buf,
                source_rate,
                &mut total_emitted,
                max_output_samples,
                &mut on_chunk,
            )
        {
            break;
        }
    }

    let _ = flush_mono(
        &mut mono_buf,
        source_rate,
        &mut total_emitted,
        max_output_samples,
        &mut on_chunk,
    );

    Ok(total_emitted as f32 / TARGET_SAMPLE_RATE as f32)
}

/// Decodes up to `max_seconds` of audio into a single 16 kHz mono `f32` buffer.
pub fn decode_audio_prefix(path: &Path, max_seconds: f32) -> Result<Vec<f32>, String> {
    let mut out = Vec::new();
    decode_audio_chunks(path, Some(max_seconds), |chunk| {
        out.extend_from_slice(chunk);
    })?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_test_wav(path: &Path, sample_rate: u32, channels: u16, duration_sec: f32) {
        let num_frames = (sample_rate as f32 * duration_sec) as usize;
        let bits_per_sample: u16 = 16;
        let byte_rate = sample_rate * u32::from(channels) * u32::from(bits_per_sample / 8);
        let block_align = channels * (bits_per_sample / 8);
        let data_size = (num_frames * usize::from(channels) * 2) as u32;
        let riff_size = 36 + data_size;

        let mut f = File::create(path).unwrap();
        f.write_all(b"RIFF").unwrap();
        f.write_all(&riff_size.to_le_bytes()).unwrap();
        f.write_all(b"WAVE").unwrap();
        f.write_all(b"fmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap(); // PCM
        f.write_all(&channels.to_le_bytes()).unwrap();
        f.write_all(&sample_rate.to_le_bytes()).unwrap();
        f.write_all(&byte_rate.to_le_bytes()).unwrap();
        f.write_all(&block_align.to_le_bytes()).unwrap();
        f.write_all(&bits_per_sample.to_le_bytes()).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data_size.to_le_bytes()).unwrap();

        for i in 0..num_frames {
            let t = i as f32 / sample_rate as f32;
            let s = (2.0 * std::f32::consts::PI * 440.0 * t).sin() * 0.5;
            let sample = (s * i16::MAX as f32) as i16;
            for _ in 0..channels {
                f.write_all(&sample.to_le_bytes()).unwrap();
            }
        }
    }

    #[test]
    fn decodes_and_resamples_stereo_44k_wav_to_16k_mono() {
        let dir = std::env::temp_dir().join(format!("eidos-asr-audio-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let wav = dir.join("tone.wav");
        write_test_wav(&wav, 44_100, 2, 1.0);

        let mut total_samples = 0usize;
        let dur = decode_audio_chunks(&wav, None, |chunk| {
            total_samples += chunk.len();
        })
        .unwrap();

        let _ = std::fs::remove_dir_all(&dir);
        assert!((dur - 1.0).abs() < 0.05, "unexpected duration: {dur}");
        assert!(
            (15_500..=16_500).contains(&total_samples),
            "unexpected 16k sample count: {total_samples}"
        );
    }

    #[test]
    fn rejects_missing_and_invalid_files() {
        let missing = Path::new("/nonexistent/eidos-asr-does-not-exist.wav");
        assert!(decode_audio_chunks(missing, None, |_| {}).is_err());

        let dir =
            std::env::temp_dir().join(format!("eidos-asr-invalid-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bad = dir.join("bad.wav");
        std::fs::write(&bad, b"not an audio file").unwrap();
        assert!(decode_audio_chunks(&bad, None, |_| {}).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
