use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

const GRIDS_FILE: &str = "grids.json";

#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct TrackGrid {
    pub bpm: f64,
    pub beat_offset_sec: f64,
}

fn grids_path() -> Option<PathBuf> {
    Some(
        dirs::data_dir()?
            .join(crate::settings::BUNDLE_IDENTIFIER)
            .join(GRIDS_FILE),
    )
}

/// The grids as last saved in the app, so a tool outside the webview counts the beats the
/// user corrected rather than the ones the analysis guessed.
pub fn saved_grids() -> HashMap<String, TrackGrid> {
    grids_path()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default()
}

pub fn save_grids(grids: &HashMap<String, TrackGrid>) -> Result<(), String> {
    let path = grids_path().ok_or("no data directory to save grids in")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    let json = serde_json::to_string(grids).map_err(|error| error.to_string())?;
    // Renamed over the old file, so a tool reading it never sees half a write.
    let partial = path.with_extension("json.partial");
    std::fs::write(&partial, json).map_err(|error| error.to_string())?;
    std::fs::rename(&partial, &path).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_grid_reads_the_field_names_the_frontend_sends() {
        let grids: HashMap<String, TrackGrid> =
            serde_json::from_str(r#"{ "/a.mp3": { "bpm": 140.0, "beatOffsetSec": 0.137 } }"#)
                .expect("the frontend's grid shape parses");
        let grid = grids["/a.mp3"];
        assert_eq!(grid.bpm, 140.0);
        assert_eq!(grid.beat_offset_sec, 0.137);
    }
}
