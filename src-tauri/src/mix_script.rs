use crate::audio;
use serde::{Deserialize, Serialize};
use session_core::{
    manifest_by_id, FaderCurve, MixerHeader, MixerManifest, ParamDescriptor, SessionEvent,
    SessionFile, XfaderAssign, BMS_VERSION,
};
use std::collections::HashMap;
use std::path::Path;

const RAMP_STEP_MS: f64 = 20.0;
// 4/4, the meter every reader of a grid assumes until a track carries its own.
const BEATS_PER_BAR: f64 = 4.0;
// Shorter and the two tracks are not heard together long enough to read as a mix.
const MIN_OVERLAP_BEATS: f64 = 128.0;
const FADE_IN_BEATS: f64 = 32.0;
const FILTER_OPEN_BEATS: f64 = 64.0;
const EXIT_BEATS: f64 = 64.0;
const FADE_OUT_BEATS: f64 = 32.0;
const ENTRY_FILTER: f64 = 0.5;
const EXIT_FILTER: f64 = 0.6;
const LOW_EQ: &str = "eq/low";
const FADE: &str = "fade";
const CUT: &str = "cut";
const CUT_CHANCE: f64 = 0.5;
const CHOP_PHRASE_BEATS: f64 = 32.0;

/// A beat of the mix, or the last whole bar of a track that still has `beats_left` after it.
#[derive(Deserialize, Clone)]
#[serde(untagged)]
enum Beat {
    At(f64),
    BeforeEnd(BeforeEnd),
    OfTrack(TrackBeat),
}

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct TrackBeat {
    track: String,
    beat: f64,
}

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct BeforeEnd {
    track: String,
    beats_left: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct MixScript {
    bpm: f64,
    mixer: String,
    #[serde(default)]
    fader_curve: Option<String>,
    end_beat: Beat,
    #[serde(default)]
    seed: u64,
    #[serde(default)]
    chop_chance: f64,
    tracks: HashMap<String, TrackSpec>,
    moves: Vec<Move>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct TrackSpec {
    path: String,
    #[serde(default)]
    bpm: Option<f64>,
    #[serde(default)]
    beat_offset_sec: Option<f64>,
}

#[derive(Deserialize, Clone)]
#[serde(tag = "do", rename_all = "camelCase", deny_unknown_fields)]
enum Move {
    #[serde(rename_all = "camelCase")]
    Play {
        beat: Beat,
        deck: String,
        track: String,
        #[serde(default)]
        from_beat: f64,
    },
    Stop {
        beat: Beat,
        deck: String,
    },
    Set {
        beat: Beat,
        #[serde(default)]
        deck: Option<String>,
        param: String,
        value: f64,
    },
    Ramp {
        beat: Beat,
        #[serde(default)]
        deck: Option<String>,
        param: String,
        to: f64,
        beats: f64,
    },
    Assign {
        beat: Beat,
        deck: String,
        side: String,
    },
    #[serde(rename_all = "camelCase")]
    Transition {
        from: String,
        to: String,
        deck: String,
        #[serde(default)]
        style: Option<String>,
        #[serde(default)]
        filter: Option<f64>,
        #[serde(default)]
        overlap_beats: Option<f64>,
    },
    Outro {
        track: String,
        #[serde(default)]
        filter: Option<f64>,
    },
}

impl Move {
    fn beat(&self) -> Option<&Beat> {
        match self {
            Move::Play { beat, .. }
            | Move::Stop { beat, .. }
            | Move::Set { beat, .. }
            | Move::Ramp { beat, .. }
            | Move::Assign { beat, .. } => Some(beat),
            Move::Transition { .. } | Move::Outro { .. } => None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BmsFile {
    version: u32,
    started_at: String,
    mixer: MixerHeader,
    events: Vec<SessionEvent>,
}

struct Track {
    path: String,
    bpm: f64,
    beat_offset_sec: f64,
    duration: f64,
    grid_from: &'static str,
}

struct Playing {
    track: String,
    since_beat: f64,
    from_sec: f64,
}

#[derive(Default)]
struct DeckState {
    loaded: Option<String>,
    playing: Option<Playing>,
}

pub struct Compiled {
    pub bms: String,
    pub summary: Vec<String>,
}

struct Compiler<'a> {
    script: &'a MixScript,
    end_beat: f64,
    manifest: &'static MixerManifest,
    tracks: HashMap<String, Track>,
    decks: HashMap<String, DeckState>,
    values: HashMap<String, f64>,
    busy_until: HashMap<String, f64>,
    events: Vec<SessionEvent>,
}

fn analyse(
    name: &str,
    spec: &TrackSpec,
    saved: Option<&crate::grids::TrackGrid>,
) -> Result<Track, String> {
    let (samples, channels, sample_rate) =
        audio::decode_audio(&spec.path).map_err(|error| format!("{}: {error}", spec.path))?;
    let mono: Vec<f32> = samples
        .chunks(channels)
        .map(|chunk| chunk.iter().sum::<f32>() / channels as f32)
        .collect();
    let grid_from = match (spec.bpm.is_some() && spec.beat_offset_sec.is_some(), saved) {
        (true, _) => "the script",
        (false, Some(_)) => "the app, fitted to the kicks",
        (false, None) => "analysis, fitted to the kicks",
    };
    let guess_bpm = spec
        .bpm
        .or(saved.map(|grid| grid.bpm))
        .or_else(|| audio::detect_bpm(&mono, sample_rate, audio::BPM_MIN, audio::BPM_MAX))
        .ok_or_else(|| format!("no BPM detected for track '{name}', give it a \"bpm\""))?;
    let guess_offset = spec
        .beat_offset_sec
        .or(saved.map(|grid| grid.beat_offset_sec))
        .unwrap_or_else(|| audio::detect_silence_end(&mono, sample_rate));
    let (fitted_bpm, fitted_offset) = audio::fit_grid(&mono, sample_rate, guess_bpm, guess_offset);
    let bpm = spec.bpm.unwrap_or(fitted_bpm);
    let beat_offset_sec = spec.beat_offset_sec.unwrap_or(fitted_offset);
    Ok(Track {
        path: spec.path.clone(),
        bpm,
        beat_offset_sec,
        duration: (samples.len() / channels) as f64 / sample_rate as f64,
        grid_from,
    })
}

fn live_deck(deck: &str) -> Result<(), String> {
    if audio::LIVE_DECK_IDS.contains(&deck) {
        Ok(())
    } else {
        Err(format!(
            "no deck '{deck}', the decks are {}",
            audio::LIVE_DECK_IDS.join(", ")
        ))
    }
}

fn addresses(manifest: &MixerManifest, deck: Option<&str>) -> String {
    let slots = if deck.is_some() {
        manifest.strip
    } else {
        manifest.master
    };
    slots
        .iter()
        .flat_map(|slot| {
            slot.params
                .iter()
                .map(move |param| format!("{}/{}", slot.slot, param.id))
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn descriptor(
    manifest: &'static MixerManifest,
    deck: Option<&str>,
    address: &str,
) -> Result<(&'static str, &'static ParamDescriptor), String> {
    let slots = if deck.is_some() {
        manifest.strip
    } else {
        manifest.master
    };
    let found = address.split_once('/').and_then(|(slot_id, param_id)| {
        slots
            .iter()
            .find(|slot| slot.slot == slot_id)
            .and_then(|slot| slot.param(param_id).map(|param| (slot.slot, param)))
    });
    found.ok_or_else(|| {
        let scope = deck.map_or("master".to_string(), |deck| format!("deck {deck}"));
        format!(
            "{scope} has no '{address}', it has {}",
            addresses(manifest, deck)
        )
    })
}

impl Compiler<'_> {
    fn ms(&self, beat: f64) -> f64 {
        beat * 60_000.0 / self.script.bpm
    }

    fn key(deck: Option<&str>, address: &str) -> String {
        format!("{}|{address}", deck.unwrap_or("master"))
    }

    fn deck_event(&self, beat: f64, event_type: &str, deck: &str) -> SessionEvent {
        SessionEvent::at(self.ms(beat), event_type, deck)
    }

    fn track(&self, name: &str) -> Result<&Track, String> {
        self.tracks
            .get(name)
            .ok_or_else(|| format!("no track named '{name}' in \"tracks\""))
    }

    // A deck playing past its last sample renders silence where the script expects music.
    fn check_runs_to(&self, deck: &str, playing: &Playing, beat: f64) -> Result<(), String> {
        let track = self.track(&playing.track)?;
        let at_sec = playing.from_sec + (beat - playing.since_beat) * 60.0 / track.bpm;
        if at_sec > track.duration {
            return Err(format!(
                "deck {deck} runs out of '{}' before beat {beat}",
                playing.track
            ));
        }
        Ok(())
    }

    fn check_free(&self, key: &str, address: &str, beat: f64) -> Result<(), String> {
        match self.busy_until.get(key) {
            Some(until) if *until > beat => Err(format!(
                "'{address}' is still ramping at beat {beat}, until beat {until}"
            )),
            _ => Ok(()),
        }
    }

    fn param_value(
        &self,
        deck: Option<&str>,
        address: &str,
        value: f64,
    ) -> Result<(&'static str, &'static ParamDescriptor), String> {
        let (slot, param) = descriptor(self.manifest, deck, address)?;
        if value < param.min || value > param.max {
            return Err(format!(
                "'{address}' takes {} to {}, not {value}",
                param.min, param.max
            ));
        }
        Ok((slot, param))
    }

    fn play(&mut self, beat: f64, deck: &str, name: &str, from_beat: f64) -> Result<(), String> {
        live_deck(deck)?;
        if self
            .decks
            .get(deck)
            .is_some_and(|state| state.playing.is_some())
        {
            return Err(format!(
                "deck {deck} is already playing at beat {beat}, stop it first"
            ));
        }
        let track = self.track(name)?;
        let from_sec = track.beat_offset_sec + from_beat * 60.0 / track.bpm;
        if from_sec >= track.duration {
            return Err(format!("'{name}' has no beat {from_beat}"));
        }
        let (path, track_bpm, beat_offset_sec, duration) = (
            track.path.clone(),
            track.bpm,
            track.beat_offset_sec,
            track.duration,
        );

        let loaded = self
            .decks
            .get(deck)
            .and_then(|state| state.loaded.as_deref())
            == Some(name);
        if !loaded {
            let mut load = self.deck_event(beat, "load_track", deck);
            load.path = Some(path);
            load.beat_offset_sec = Some(beat_offset_sec);
            load.duration = Some(duration);
            let mut grid = self.deck_event(beat, "set_beat_grid", deck);
            grid.bpm = Some(track_bpm);
            grid.beat_offset_sec = Some(beat_offset_sec);
            self.events.push(load);
            self.events.push(grid);
        }
        let mut rate = self.deck_event(beat, "set_playback_rate", deck);
        rate.rate = Some(self.script.bpm / track_bpm);
        let mut play = self.deck_event(beat, "play", deck);
        play.sec = Some(from_sec);
        self.events.push(rate);
        self.events.push(play);

        let state = self.decks.entry(deck.to_string()).or_default();
        state.loaded = Some(name.to_string());
        state.playing = Some(Playing {
            track: name.to_string(),
            since_beat: beat,
            from_sec,
        });
        Ok(())
    }

    fn stop(&mut self, beat: f64, deck: &str) -> Result<(), String> {
        live_deck(deck)?;
        let playing = self
            .decks
            .get_mut(deck)
            .and_then(|state| state.playing.take())
            .ok_or_else(|| format!("deck {deck} is not playing at beat {beat}"))?;
        self.check_runs_to(deck, &playing, beat)?;
        let stop = self.deck_event(beat, "stop", deck);
        self.events.push(stop);
        Ok(())
    }

    fn set(
        &mut self,
        beat: f64,
        deck: Option<&str>,
        address: &str,
        value: f64,
    ) -> Result<(), String> {
        if let Some(deck) = deck {
            live_deck(deck)?;
        }
        let (slot, param) = self.param_value(deck, address, value)?;
        let key = Self::key(deck, address);
        self.check_free(&key, address, beat)?;
        self.events.push(SessionEvent::param(
            self.ms(beat),
            deck,
            slot,
            param.id,
            value,
        ));
        self.values.insert(key, value);
        Ok(())
    }

    fn ramp(
        &mut self,
        beat: f64,
        deck: Option<&str>,
        address: &str,
        to: f64,
        beats: f64,
    ) -> Result<(), String> {
        if let Some(deck) = deck {
            live_deck(deck)?;
        }
        if beats <= 0.0 {
            return Err(format!(
                "the ramp on '{address}' at beat {beat} needs beats above 0"
            ));
        }
        let (slot, param) = self.param_value(deck, address, to)?;
        let key = Self::key(deck, address);
        self.check_free(&key, address, beat)?;
        let from = self.values.get(&key).copied().unwrap_or(param.default);
        let span_ms = self.ms(beats);
        let steps = (span_ms / RAMP_STEP_MS).ceil().max(1.0) as usize;
        for step in 1..=steps {
            let amount = step as f64 / steps as f64;
            self.events.push(SessionEvent::param(
                self.ms(beat) + amount * span_ms,
                deck,
                slot,
                param.id,
                from + (to - from) * amount,
            ));
        }
        self.values.insert(key.clone(), to);
        self.busy_until.insert(key, beat + beats);
        Ok(())
    }

    fn assign(&mut self, beat: f64, deck: &str, side: &str) -> Result<(), String> {
        live_deck(deck)?;
        if XfaderAssign::from_str_or_thru(side).as_str() != side {
            return Err(format!("crossfader side '{side}' is not a, b or thru"));
        }
        let mut assign = self.deck_event(beat, "set_xfader_assign", deck);
        assign.assign = Some(side.to_string());
        self.events.push(assign);
        Ok(())
    }

    fn apply(&mut self, step: &Move, beat: f64) -> Result<(), String> {
        if beat < 0.0 || beat > self.end_beat {
            return Err(format!(
                "beat {beat} is outside the mix, which ends at beat {}",
                self.end_beat
            ));
        }
        match step {
            Move::Play {
                deck,
                track,
                from_beat,
                ..
            } => self.play(beat, deck, track, *from_beat),
            Move::Stop { deck, .. } => self.stop(beat, deck),
            Move::Set {
                deck, param, value, ..
            } => self.set(beat, deck.as_deref(), param, *value),
            Move::Ramp {
                deck,
                param,
                to,
                beats,
                ..
            } => {
                if beat + beats > self.end_beat {
                    return Err(format!(
                        "the ramp on '{param}' at beat {beat} runs past the end of the mix"
                    ));
                }
                self.ramp(beat, deck.as_deref(), param, *to, *beats)
            }
            Move::Assign { deck, side, .. } => self.assign(beat, deck, side),
            Move::Transition { .. } | Move::Outro { .. } => {
                Err("a transition reached the compiler unexpanded".to_string())
            }
        }
    }
}

struct Resolver<'a> {
    moves: &'a [Move],
    tracks: &'a HashMap<String, Track>,
    plays: HashMap<&'a str, Vec<usize>>,
    resolved: Vec<Option<f64>>,
    visiting: Vec<bool>,
}

impl<'a> Resolver<'a> {
    fn new(moves: &'a [Move], tracks: &'a HashMap<String, Track>) -> Self {
        let mut plays: HashMap<&'a str, Vec<usize>> = HashMap::new();
        for (index, step) in moves.iter().enumerate() {
            if let Move::Play { track, .. } = step {
                plays.entry(track.as_str()).or_default().push(index);
            }
        }
        Self {
            moves,
            tracks,
            plays,
            resolved: vec![None; moves.len()],
            visiting: vec![false; moves.len()],
        }
    }

    fn move_beat(&mut self, index: usize) -> Result<f64, String> {
        if let Some(beat) = self.resolved[index] {
            return Ok(beat);
        }
        if self.visiting[index] {
            return Err(format!("move {} is placed relative to itself", index + 1));
        }
        self.visiting[index] = true;
        let moves = self.moves;
        let Some(beat) = moves[index].beat() else {
            return Err("a transition reached the resolver unexpanded".to_string());
        };
        let beat = self.beat(beat)?;
        self.visiting[index] = false;
        self.resolved[index] = Some(beat);
        Ok(beat)
    }

    fn beat(&mut self, beat: &Beat) -> Result<f64, String> {
        match beat {
            Beat::At(beat) => Ok(*beat),
            Beat::BeforeEnd(before) => self.before_end(before),
            Beat::OfTrack(of) => {
                let (play, from_beat) = self.only_play(&of.track)?;
                if of.beat < from_beat {
                    return Err(format!(
                        "'{}' starts at its beat {from_beat}, after beat {}",
                        of.track, of.beat
                    ));
                }
                Ok(self.move_beat(play)? + of.beat - from_beat)
            }
        }
    }

    fn only_play(&self, name: &str) -> Result<(usize, f64), String> {
        let play = match self.plays.get(name).map(Vec::as_slice) {
            Some([only]) => *only,
            Some([_, _, ..]) => {
                return Err(format!(
                    "'{name}' plays more than once, so a beat of it cannot tell which"
                ))
            }
            _ => {
                return Err(format!(
                    "'{name}' is never played, so it has no beats to count"
                ))
            }
        };
        let from_beat = match &self.moves[play] {
            Move::Play { from_beat, .. } => *from_beat,
            _ => 0.0,
        };
        Ok((play, from_beat))
    }

    fn before_end(&mut self, before: &BeforeEnd) -> Result<f64, String> {
        let name = before.track.as_str();
        let (play, from_beat) = self.only_play(name)?;
        let track = self
            .tracks
            .get(name)
            .ok_or_else(|| format!("no track named '{name}' in \"tracks\""))?;
        let bar = last_bar(track_beats(track) - before.beats_left);
        if bar < from_beat {
            return Err(format!(
                "'{name}' starts at its beat {from_beat}, so it never has {} beats left",
                before.beats_left
            ));
        }
        Ok(self.move_beat(play)? + bar - from_beat)
    }
}

fn last_bar(beats: f64) -> f64 {
    (beats / BEATS_PER_BAR).floor() * BEATS_PER_BAR
}

fn track_beats(track: &Track) -> f64 {
    (track.duration - track.beat_offset_sec) * track.bpm / 60.0
}

// The largest power of two that still brings the next track in during the last third.
fn overlap_for(track_beats: f64) -> f64 {
    let mut overlap = MIN_OVERLAP_BEATS;
    while overlap * 2.0 <= track_beats / 3.0 {
        overlap *= 2.0;
    }
    overlap
}

fn before_end(track: &str, beats_left: f64) -> Beat {
    Beat::BeforeEnd(BeforeEnd {
        track: track.to_string(),
        beats_left,
    })
}

fn set_move(beat: Beat, deck: &str, param: &str, value: f64) -> Move {
    Move::Set {
        beat,
        deck: Some(deck.to_string()),
        param: param.to_string(),
        value,
    }
}

fn ramp_move(beat: Beat, deck: &str, param: &str, to: f64, beats: f64) -> Move {
    Move::Ramp {
        beat,
        deck: Some(deck.to_string()),
        param: param.to_string(),
        to,
        beats,
    }
}

fn deck_of(moves: &[Move], track: &str) -> Result<String, String> {
    let decks: Vec<&String> = moves
        .iter()
        .filter_map(|step| match step {
            Move::Play {
                deck,
                track: played,
                ..
            } if played == track => Some(deck),
            _ => None,
        })
        .collect();
    match decks.as_slice() {
        [deck] => Ok((*deck).clone()),
        [] => Err(format!(
            "'{track}' has to be played before a transition out of it"
        )),
        _ => Err(format!(
            "'{track}' plays more than once, so a transition cannot tell which"
        )),
    }
}

fn of_track(track: &str, beat: f64) -> Beat {
    Beat::OfTrack(TrackBeat {
        track: track.to_string(),
        beat,
    })
}

// Seeded, so a script compiles to the same session every time.
struct Dice(u64);

impl Dice {
    fn roll(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut mixed = self.0;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((mixed ^ (mixed >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    }
}

fn fade_exit(track: &str, deck: &str, filter: f64, moves: &mut Vec<Move>) {
    moves.push(set_move(
        before_end(track, EXIT_BEATS),
        deck,
        "filter/active",
        1.0,
    ));
    moves.push(ramp_move(
        before_end(track, EXIT_BEATS),
        deck,
        "filter/value",
        filter,
        EXIT_BEATS,
    ));
    moves.push(ramp_move(
        before_end(track, FADE_OUT_BEATS),
        deck,
        "fader/gain",
        0.0,
        FADE_OUT_BEATS,
    ));
    moves.push(Move::Stop {
        beat: before_end(track, 0.0),
        deck: deck.to_string(),
    });
}

fn cut_exit(track: &str, deck: &str, moves: &mut Vec<Move>) {
    moves.push(set_move(
        before_end(track, FADE_OUT_BEATS),
        deck,
        "fader/gain",
        0.0,
    ));
    moves.push(Move::Stop {
        beat: before_end(track, 0.0),
        deck: deck.to_string(),
    });
}

struct Expansion {
    moves: Vec<Move>,
    notes: Vec<String>,
}

fn expand(
    script: &MixScript,
    tracks: &HashMap<String, Track>,
    manifest: &'static MixerManifest,
) -> Result<Expansion, String> {
    let mut dice = Dice(script.seed);
    let mut expanded = Vec::with_capacity(script.moves.len());
    let mut notes = Vec::new();
    // Where each track has the bass to itself, in its own beats: from its swap in to the next mix.
    let mut solos: Vec<(String, f64, f64)> = Vec::new();
    let mut bass_from: HashMap<String, f64> = HashMap::new();

    for step in &script.moves {
        match step {
            Move::Transition {
                from,
                to,
                deck,
                style,
                filter,
                overlap_beats,
            } => {
                let out_deck = deck_of(&expanded, from)?;
                let outgoing = tracks
                    .get(from)
                    .ok_or_else(|| format!("no track named '{from}' in \"tracks\""))?;
                let overlap = overlap_beats.unwrap_or_else(|| overlap_for(track_beats(outgoing)));
                let style = match style {
                    Some(style) => style.clone(),
                    None if dice.roll() < CUT_CHANCE => CUT.to_string(),
                    None => FADE.to_string(),
                };
                let low = descriptor(manifest, Some(deck.as_str()), LOW_EQ)?.1;
                let enter = before_end(from, overlap);
                let swap = before_end(from, overlap / 2.0);
                let play = Move::Play {
                    beat: enter.clone(),
                    deck: deck.clone(),
                    track: to.clone(),
                    from_beat: 0.0,
                };
                match style.as_str() {
                    FADE => {
                        expanded.push(set_move(enter.clone(), deck, "fader/gain", 0.0));
                        expanded.push(set_move(enter.clone(), deck, LOW_EQ, low.min));
                        expanded.push(set_move(
                            enter.clone(),
                            deck,
                            "filter/value",
                            filter.unwrap_or(ENTRY_FILTER),
                        ));
                        expanded.push(set_move(enter.clone(), deck, "filter/active", 1.0));
                        expanded.push(play);
                        expanded.push(ramp_move(
                            enter.clone(),
                            deck,
                            "fader/gain",
                            1.0,
                            FADE_IN_BEATS,
                        ));
                        expanded.push(ramp_move(
                            enter,
                            deck,
                            "filter/value",
                            0.0,
                            FILTER_OPEN_BEATS,
                        ));
                    }
                    CUT => {
                        expanded.push(set_move(enter.clone(), deck, "fader/gain", 1.0));
                        expanded.push(set_move(enter.clone(), deck, LOW_EQ, low.min));
                        expanded.push(set_move(enter, deck, "filter/active", 0.0));
                        expanded.push(play);
                    }
                    other => {
                        return Err(format!("transition style '{other}' is not {FADE} or {CUT}"))
                    }
                }
                expanded.push(set_move(swap.clone(), &out_deck, LOW_EQ, low.min));
                expanded.push(set_move(swap.clone(), deck, LOW_EQ, low.default));
                expanded.push(set_move(swap, deck, "filter/active", 0.0));
                if style == CUT {
                    cut_exit(from, &out_deck, &mut expanded);
                } else {
                    fade_exit(from, &out_deck, EXIT_FILTER, &mut expanded);
                }
                let bass_since = bass_from.get(from).copied().unwrap_or(0.0);
                solos.push((
                    from.clone(),
                    bass_since,
                    last_bar(track_beats(outgoing) - overlap),
                ));
                bass_from.insert(to.clone(), overlap / 2.0);
                notes.push(format!(
                    "{from} to {to} on deck {deck}: {style}, {overlap} beats together"
                ));
            }
            Move::Outro { track, filter } => {
                let deck = deck_of(&expanded, track)?;
                let last = tracks
                    .get(track)
                    .ok_or_else(|| format!("no track named '{track}' in \"tracks\""))?;
                fade_exit(track, &deck, filter.unwrap_or(EXIT_FILTER), &mut expanded);
                let bass_since = bass_from.get(track).copied().unwrap_or(0.0);
                solos.push((
                    track.clone(),
                    bass_since,
                    last_bar(track_beats(last) - EXIT_BEATS),
                ));
            }
            primitive => expanded.push(primitive.clone()),
        }
    }

    for (track, bass_since, next_mix) in solos {
        let deck = deck_of(&expanded, &track)?;
        let low = descriptor(manifest, Some(deck.as_str()), LOW_EQ)?.1;
        let mut chops = 0;
        let mut phrase_end =
            ((bass_since + BEATS_PER_BAR) / CHOP_PHRASE_BEATS).ceil() * CHOP_PHRASE_BEATS;
        while phrase_end <= next_mix {
            if dice.roll() < script.chop_chance {
                expanded.push(set_move(
                    of_track(&track, phrase_end - BEATS_PER_BAR),
                    &deck,
                    LOW_EQ,
                    low.min,
                ));
                expanded.push(set_move(
                    of_track(&track, phrase_end),
                    &deck,
                    LOW_EQ,
                    low.default,
                ));
                chops += 1;
            }
            phrase_end += CHOP_PHRASE_BEATS;
        }
        if chops > 0 {
            notes.push(format!(
                "{track}: bass out for the last bar of {chops} phrases"
            ));
        }
    }

    Ok(Expansion {
        moves: expanded,
        notes,
    })
}

fn clock(beat: f64, bpm: f64) -> String {
    let seconds = (beat * 60.0 / bpm).floor();
    format!("{:.0}:{:02.0}", (seconds / 60.0).floor(), seconds % 60.0)
}

fn summary(
    script: &MixScript,
    tracks: &HashMap<String, Track>,
    moves: &[Move],
    beats: &[f64],
    notes: &[String],
    end_beat: f64,
) -> Vec<String> {
    let mut names: Vec<&String> = tracks.keys().collect();
    names.sort();
    let mut lines: Vec<String> = names
        .into_iter()
        .map(|name| {
            let track = &tracks[name];
            format!(
                "{name:<16} {:>8.3} BPM  beat 0 at {:.4} s  plays at {:.5}x  grid from {}",
                track.bpm,
                track.beat_offset_sec,
                script.bpm / track.bpm,
                track.grid_from
            )
        })
        .collect();
    for (step, beat) in moves.iter().zip(beats) {
        if let Move::Play { deck, track, .. } = step {
            lines.push(format!(
                "{deck}  {track:<16} in at beat {beat:>6}  {}",
                clock(*beat, script.bpm)
            ));
        }
    }
    lines.extend(notes.iter().cloned());
    lines.push(format!(
        "{end_beat} beats at {} BPM, {}",
        script.bpm,
        clock(end_beat, script.bpm)
    ));
    lines
}

pub fn compile(mix_json: &str) -> Result<Compiled, String> {
    let script: MixScript =
        serde_json::from_str(mix_json).map_err(|error| format!("mix script: {error}"))?;
    if script.bpm <= 0.0 {
        return Err("\"bpm\" has to be above 0".to_string());
    }
    let manifest = manifest_by_id(&script.mixer).ok_or_else(|| {
        format!(
            "no mixer '{}', the mixers are {}",
            script.mixer,
            session_core::MANIFESTS
                .iter()
                .map(|manifest| manifest.id)
                .collect::<Vec<_>>()
                .join(", ")
        )
    })?;

    let saved = crate::grids::saved_grids();
    let tracks = script
        .tracks
        .iter()
        .map(|(name, spec)| Ok((name.clone(), analyse(name, spec, saved.get(&spec.path))?)))
        .collect::<Result<HashMap<_, _>, String>>()?;

    if !(0.0..=1.0).contains(&script.chop_chance) {
        return Err("\"chopChance\" has to be between 0 and 1".to_string());
    }
    let Expansion { moves, notes } = expand(&script, &tracks, manifest)?;
    let (beats, end_beat) = {
        let mut resolver = Resolver::new(&moves, &tracks);
        let beats = (0..moves.len())
            .map(|index| resolver.move_beat(index))
            .collect::<Result<Vec<f64>, String>>()?;
        (beats, resolver.beat(&script.end_beat)?)
    };

    let mut compiler = Compiler {
        script: &script,
        end_beat,
        manifest,
        tracks,
        decks: HashMap::new(),
        values: HashMap::new(),
        busy_until: HashMap::new(),
        events: vec![SessionEvent {
            event_type: "recording_start".to_string(),
            ..Default::default()
        }],
    };

    if let Some(curve) = &script.fader_curve {
        if FaderCurve::from_str_or_linear(curve).as_str() != curve {
            return Err(format!(
                "fader curve '{curve}' is not exponential, linear or logarithmic"
            ));
        }
        compiler.events.push(SessionEvent {
            event_type: "set_fader_curve".to_string(),
            curve: Some(curve.clone()),
            ..Default::default()
        });
    }

    let mut order: Vec<usize> = (0..moves.len()).collect();
    // Stable, so moves written at one beat keep their order: a set before a play lands first.
    order.sort_by(|left, right| beats[*left].total_cmp(&beats[*right]));
    for index in order {
        compiler.apply(&moves[index], beats[index])?;
    }
    let still_playing: Vec<(String, Playing)> = compiler
        .decks
        .iter_mut()
        .filter_map(|(deck, state)| state.playing.take().map(|playing| (deck.clone(), playing)))
        .collect();
    for (deck, playing) in &still_playing {
        compiler.check_runs_to(deck, playing, end_beat)?;
    }
    compiler.events.push(SessionEvent {
        elapsed_ms: compiler.ms(end_beat),
        event_type: "recording_stop".to_string(),
        ..Default::default()
    });
    compiler
        .events
        .sort_by(|left, right| left.elapsed_ms.total_cmp(&right.elapsed_ms));

    let file = BmsFile {
        version: BMS_VERSION,
        started_at: crate::recorder::system_time_to_iso8601(std::time::SystemTime::now()),
        mixer: MixerHeader {
            id: manifest.id.to_string(),
            hash: manifest.content_hash(),
        },
        events: compiler.events,
    };
    let bms = serde_json::to_string_pretty(&file).map_err(|error| error.to_string())?;
    validate(&bms)?;
    Ok(Compiled {
        summary: summary(&script, &compiler.tracks, &moves, &beats, &notes, end_beat),
        bms,
    })
}

/// The reader the app opens a session with, so a script that compiles is one the app replays.
fn validate(bms: &str) -> Result<(), String> {
    let session = SessionFile::parse(bms).map_err(|error| format!("compiled session: {error}"))?;
    session_core::resolve_manifest(&session.mixer)?;
    let unreadable: Vec<&str> = session
        .events
        .iter()
        .filter(|event| {
            event.event_type != "recording_start" && event.event_type != "recording_stop"
        })
        .filter(|event| event.command().is_none())
        .map(|event| event.event_type.as_str())
        .collect();
    if unreadable.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "compiled events the app cannot replay: {}",
            unreadable.join(", ")
        ))
    }
}

/// Through the offline renderer, the same chain a session renders through in the app.
pub fn render(bms: &str, out_path: &Path) -> Result<(), String> {
    let session = SessionFile::parse(bms).map_err(|error| format!("session: {error}"))?;
    let sample_rate = crate::offline_render::recorded_sample_rate(&session).unwrap_or(44_100);
    let rendered = crate::offline_render::render_session(
        &session,
        crate::offline_render::RenderRequest {
            sample_rate,
            min_frames: 0,
            limiter: crate::offline_render::MasterLimiter::On,
        },
    )?;
    let out = out_path.to_string_lossy();
    let is_flac = out_path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("flac"));
    if is_flac {
        crate::audio_file::write_flac_f32(&out, &rendered, sample_rate)
    } else {
        crate::audio_file::write_wav_f32(&out, &rendered, sample_rate, 2)
    }
}
