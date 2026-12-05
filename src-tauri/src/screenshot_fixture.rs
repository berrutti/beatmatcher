use crate::audio;
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TrackFixture {
    path: String,
    size: u64,
    tags: audio::TrackTags,
    cover_art: Option<String>,
    duration: f64,
    sample_rate: u32,
    bpm: Option<f64>,
    silence_end: f64,
    points_per_sec: f64,
    band_reference: f32,
    points_file: String,
    point_count: usize,
}

/// The decode and reduction a deck load runs, so the screenshots draw the app's own analysis.
pub fn write_fixtures(folder: &str, out_dir: &str, limit: Option<usize>) -> Result<usize, String> {
    std::fs::create_dir_all(out_dir).map_err(|error| error.to_string())?;
    let mut paths = crate::commands::scan_folder(folder.to_string());
    paths.truncate(limit.unwrap_or(paths.len()));
    let saved = crate::grids::saved_grids();
    let mut index = Vec::with_capacity(paths.len());
    for (position, path) in paths.iter().enumerate() {
        let (fixture, points) = track_fixture(path, position, saved.get(path))?;
        let bytes: Vec<u8> = points
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect();
        std::fs::write(Path::new(out_dir).join(&fixture.points_file), bytes)
            .map_err(|error| error.to_string())?;
        index.push(fixture);
    }
    let json = serde_json::to_string(&index).map_err(|error| error.to_string())?;
    std::fs::write(Path::new(out_dir).join("index.json"), json)
        .map_err(|error| error.to_string())?;
    Ok(index.len())
}

fn track_fixture(
    path: &str,
    position: usize,
    saved: Option<&crate::grids::TrackGrid>,
) -> Result<(TrackFixture, Vec<f32>), String> {
    let (samples, channels, sample_rate) =
        audio::decode_audio(path).map_err(|error| format!("{path}: {error}"))?;
    let total_frames = samples.len() / channels;
    let mono: Vec<f32> = samples
        .chunks(channels)
        .map(|chunk| chunk.iter().sum::<f32>() / channels as f32)
        .collect();

    let mut points = Vec::new();
    let mut stream = audio::BandStream::new(
        total_frames,
        channels,
        sample_rate,
        crate::commands::POINTS_PER_CHUNK,
    );
    stream.push(&samples, |chunk, _| points.extend_from_slice(chunk));
    let streamed = stream.finish(|chunk, _| points.extend_from_slice(chunk));
    let bands = audio::SpectralBands {
        bass_rms: streamed.bass_rms,
        mid_rms: streamed.mid_rms,
        high_rms: streamed.high_rms,
        source_rate: sample_rate,
        bass: Arc::new(streamed.bass),
        mid: Arc::new(streamed.mid),
        high: Arc::new(streamed.high),
    };

    let fixture = TrackFixture {
        path: path.to_string(),
        size: std::fs::metadata(path)
            .map(|metadata| metadata.len())
            .map_err(|error| format!("{path}: {error}"))?,
        tags: audio::read_tags(path),
        cover_art: audio::read_cover_art(path),
        duration: total_frames as f64 / sample_rate as f64,
        sample_rate,
        bpm: saved
            .map(|grid| grid.bpm)
            .or_else(|| audio::detect_bpm(&mono, sample_rate, audio::BPM_MIN, audio::BPM_MAX)),
        // The app takes a fresh analysis's first sound as the grid start, so the corrected
        // start stands in for it here.
        silence_end: saved
            .map(|grid| grid.beat_offset_sec)
            .unwrap_or_else(|| audio::detect_silence_end(&mono, sample_rate)),
        points_per_sec: audio::DENSE_POINTS_PER_SEC,
        band_reference: audio::band_reference(&bands),
        points_file: format!("{position}.f32"),
        point_count: points.len() / 4,
    };
    Ok((fixture, points))
}
