// `slot` is the position in the strip, not the unit filling it, so swapping a
// unit keeps existing automation pointing at the same place.

pub enum ParamUnit {
    Db,
    Normalized,
    Bool,
    Ratio,
    Milliseconds,
}

impl ParamUnit {
    pub fn id(&self) -> &'static str {
        match self {
            Self::Db => "db",
            Self::Normalized => "normalized",
            Self::Bool => "bool",
            Self::Ratio => "ratio",
            Self::Milliseconds => "ms",
        }
    }
}

pub enum Taper {
    Linear,
    Bipolar { center: f64 },
    Logarithmic,
}

const LOG_TAPER_FLOOR_DB: f64 = -40.0;

fn db_to_ratio(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

fn ratio_to_db(ratio: f64) -> f64 {
    20.0 * ratio.log10()
}

fn fraction(value: f64, low: f64, high: f64) -> f64 {
    if high == low {
        return 0.0;
    }
    (value - low) / (high - low)
}

pub struct ParamDescriptor {
    pub id: &'static str,
    pub min: f64,
    pub max: f64,
    pub default: f64,
    pub step: f64,
    pub unit: ParamUnit,
    pub taper: Taper,
    pub dead_zone: Option<f64>,
    pub automatable: bool,
}

impl ParamDescriptor {
    /// Places a normalized control position on this param's range, quantized to `step`.
    /// A bipolar param splits the travel at its centre, so a detent reads unity.
    pub fn from_unit_interval(&self, position: f64) -> f64 {
        let position = position.clamp(0.0, 1.0);
        let raw = match self.taper {
            Taper::Linear => self.min + position * (self.max - self.min),
            Taper::Bipolar { center } if position < 0.5 => {
                self.min + (position / 0.5) * (center - self.min)
            }
            Taper::Bipolar { center } => center + ((position - 0.5) / 0.5) * (self.max - center),
            Taper::Logarithmic => {
                let floor = db_to_ratio(LOG_TAPER_FLOOR_DB);
                let ratio = db_to_ratio((1.0 - position) * LOG_TAPER_FLOOR_DB);
                self.min + (ratio - floor) / (1.0 - floor) * (self.max - self.min)
            }
        };
        if self.step <= 0.0 {
            return raw;
        }
        (self.min + ((raw - self.min) / self.step).round() * self.step).clamp(self.min, self.max)
    }

    pub fn to_unit_interval(&self, value: f64) -> f64 {
        let value = self.clamp(value);
        match self.taper {
            Taper::Linear => fraction(value, self.min, self.max),
            Taper::Bipolar { center } if value < center => 0.5 * fraction(value, self.min, center),
            Taper::Bipolar { center } => 0.5 + 0.5 * fraction(value, center, self.max),
            Taper::Logarithmic => {
                let floor = db_to_ratio(LOG_TAPER_FLOOR_DB);
                let linear = fraction(value, self.min, self.max);
                1.0 - ratio_to_db(linear + floor * (1.0 - linear)) / LOG_TAPER_FLOOR_DB
            }
        }
    }

    /// A `.bms` event and a MIDI mapping both reach a param directly, and a unit is free
    /// to trust what it is handed, so the range is enforced once for all of them.
    pub fn clamp(&self, value: f64) -> f64 {
        value.clamp(self.min, self.max)
    }
}

impl ParamDescriptor {
    /// Everything that changes what a recorded value means. Labels and lane
    /// grouping are excluded for the same reason `content_hash` excludes them.
    pub fn same_semantics(&self, other: &ParamDescriptor) -> bool {
        self.min == other.min
            && self.max == other.max
            && self.default == other.default
            && self.step == other.step
            && self.dead_zone == other.dead_zone
            && self.automatable == other.automatable
    }
}

pub struct SlotDescriptor {
    pub slot: &'static str,
    pub unit_id: &'static str,
    pub voicing: Voicing,
    pub params: &'static [ParamDescriptor],
}

impl SlotDescriptor {
    pub fn param(&self, id: &str) -> Option<&ParamDescriptor> {
        self.params.iter().find(|param| param.id == id)
    }
}

pub struct Eq3Voicing {
    pub low_shelf_hz: f32,
    pub mid_peak_hz: f32,
    pub mid_q: f32,
    pub high_shelf_hz: f32,
}

pub struct Eq4Voicing {
    pub low_hz: f32,
    pub low_mid_hz: f32,
    pub high_mid_hz: f32,
    pub high_hz: f32,
    pub low_kill_q: f32,
    pub high_kill_q: f32,
    pub mid_q_by_db: &'static [(f32, f32)],
}

pub enum Voicing {
    None,
    Eq3(&'static Eq3Voicing),
    Eq4(&'static Eq4Voicing),
}

impl Voicing {
    fn hashed_into(&self, hash: u64) -> u64 {
        match self {
            Self::None => hash,
            Self::Eq3(eq) => [eq.low_shelf_hz, eq.mid_peak_hz, eq.mid_q, eq.high_shelf_hz]
                .into_iter()
                .fold(hash, fnv_f32),
            Self::Eq4(eq) => {
                let hash = [
                    eq.low_hz,
                    eq.low_mid_hz,
                    eq.high_mid_hz,
                    eq.high_hz,
                    eq.low_kill_q,
                    eq.high_kill_q,
                ]
                .into_iter()
                .fold(hash, fnv_f32);
                eq.mid_q_by_db
                    .iter()
                    .flat_map(|&(db, q)| [db, q])
                    .fold(hash, fnv_f32)
            }
        }
    }
}

pub struct MixerManifest {
    pub id: &'static str,
    pub strip: &'static [SlotDescriptor],
    pub master: &'static [SlotDescriptor],
    // Cue is everything up to but excluding this slot.
    pub cue_tap: &'static str,
}

// The cue sheet decides a track is audible from the fader, not from the mix, so
// every manifest has to provide this address whatever unit fills the slot.
pub const FADER_GAIN: (&str, &str) = ("fader", "gain");

pub const SEND_AMOUNT: (&str, &str) = ("send", "amount");

pub const REQUIRED_STRIP_ROLES: &[(&str, &str)] = &[FADER_GAIN];

pub fn is_fader_gain(slot: &str, param: &str) -> bool {
    (slot, param) == FADER_GAIN
}

impl MixerManifest {
    pub fn strip_slot(&self, slot: &str) -> Option<&SlotDescriptor> {
        self.strip.iter().find(|entry| entry.slot == slot)
    }

    pub fn master_slot(&self, slot: &str) -> Option<&SlotDescriptor> {
        self.master.iter().find(|entry| entry.slot == slot)
    }

    pub fn slots(&self, scope: ParamScope) -> &'static [SlotDescriptor] {
        match scope {
            ParamScope::Deck => self.strip,
            ParamScope::Master => self.master,
        }
    }

    pub fn descriptor(
        &self,
        scope: ParamScope,
        slot: &str,
        param: &str,
    ) -> Option<&ParamDescriptor> {
        match scope {
            ParamScope::Deck => self.strip_slot(slot)?.param(param),
            ParamScope::Master => self.master_slot(slot)?.param(param),
        }
    }

    /// Whether this manifest can replay everything `other` can contain, with identical
    /// meaning. A manifest that only adds slots hosts its predecessor.
    pub fn can_host(&self, other: &MixerManifest) -> bool {
        if self.cue_tap != other.cue_tap {
            return false;
        }
        let scopes = [
            (ParamScope::Deck, other.strip, self.strip),
            (ParamScope::Master, other.master, self.master),
        ];
        for (scope, theirs, mine_slots) in scopes {
            // The strip is a signal chain and cue taps a point along it, so the same
            // units in another order are a different mix. Master slots run in parallel.
            let chained = scope == ParamScope::Deck;
            let mut previous: Option<usize> = None;
            for slot in theirs {
                // The unit decides how a value sounds, so the same range filled by a
                // different unit is not the same address.
                let Some(position) = mine_slots
                    .iter()
                    .position(|entry| entry.slot == slot.slot && entry.unit_id == slot.unit_id)
                else {
                    return false;
                };
                if chained && previous.is_some_and(|earlier| position <= earlier) {
                    return false;
                }
                previous = Some(position);
                for param in slot.params {
                    let Some(mine) = self.descriptor(scope, slot.slot, param.id) else {
                        return false;
                    };
                    if !mine.same_semantics(param) {
                        return false;
                    }
                }
            }
        }
        true
    }

    pub fn validate(&self) -> Result<(), String> {
        for (slot, param) in REQUIRED_STRIP_ROLES {
            self.strip_slot(slot)
                .and_then(|entry| entry.param(param))
                .ok_or_else(|| format!("manifest '{}' is missing {slot}/{param}", self.id))?;
        }
        if self.strip_slot(self.cue_tap).is_none() {
            return Err(format!(
                "manifest '{}' taps cue at '{}', which is not a strip slot",
                self.id, self.cue_tap
            ));
        }
        for slot in self.strip {
            let Voicing::Eq4(voicing) = &slot.voicing else {
                continue;
            };
            let table = voicing.mid_q_by_db;
            let rising = table.windows(2).all(|pair| pair[0].0 < pair[1].0);
            if table.is_empty() || !rising {
                return Err(format!(
                    "manifest '{}' has a mid Q table that does not rise through dB",
                    self.id
                ));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ParamScope {
    Deck,
    Master,
}

impl ParamScope {
    pub fn id(self) -> &'static str {
        match self {
            Self::Deck => "deck",
            Self::Master => "master",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        match id {
            "deck" => Some(Self::Deck),
            "master" => Some(Self::Master),
            _ => None,
        }
    }
}

pub fn param_key(slot: &str, param: &str) -> String {
    format!("{slot}/{param}")
}

pub static MANIFESTS: &[&MixerManifest] = &[&CLASSIC_3BAND, &CLASSIC_4BAND];

pub fn manifest_by_id(id: &str) -> Option<&'static MixerManifest> {
    MANIFESTS.iter().copied().find(|manifest| manifest.id == id)
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct MixerHeader {
    pub id: String,
    pub hash: String,
}

pub fn resolve_manifest(header: &MixerHeader) -> Result<&'static MixerManifest, String> {
    let manifest = manifest_by_id(&header.id).ok_or_else(|| {
        format!(
            "session needs mixer '{}', which this build does not have",
            header.id
        )
    })?;
    let hash = manifest.content_hash();
    if hash != header.hash {
        return Err(format!(
            "mixer '{}' has changed since this session was recorded ({} now, {} then)",
            header.id, hash, header.hash
        ));
    }
    Ok(manifest)
}

const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

fn fnv_bytes(hash: u64, bytes: &[u8]) -> u64 {
    bytes.iter().fold(hash, |acc, byte| {
        (acc ^ *byte as u64).wrapping_mul(FNV_PRIME)
    })
}

fn fnv_f32(hash: u64, value: f32) -> u64 {
    fnv_bytes(hash, &value.to_bits().to_le_bytes())
}

impl MixerManifest {
    /// Identifies the manifest by everything that changes what a `set_param` means.
    /// Labels and lane grouping are excluded, so renaming a knob keeps sessions valid.
    pub fn content_hash(&self) -> String {
        let mut hash = fnv_bytes(FNV_OFFSET, self.id.as_bytes());
        hash = fnv_bytes(hash, self.cue_tap.as_bytes());
        for scope in [ParamScope::Deck, ParamScope::Master] {
            hash = fnv_bytes(hash, scope.id().as_bytes());
            for slot in self.slots(scope) {
                hash = fnv_bytes(hash, slot.slot.as_bytes());
                hash = fnv_bytes(hash, slot.unit_id.as_bytes());
                hash = slot.voicing.hashed_into(hash);
                for param in slot.params {
                    hash = fnv_bytes(hash, param.id.as_bytes());
                    for value in [param.min, param.max, param.default, param.step] {
                        hash = fnv_bytes(hash, &value.to_bits().to_le_bytes());
                    }
                    hash = fnv_bytes(
                        hash,
                        &param.dead_zone.unwrap_or(f64::NAN).to_bits().to_le_bytes(),
                    );
                    hash = fnv_bytes(hash, &[param.automatable as u8]);
                }
            }
        }
        format!("{hash:016x}")
    }

    pub fn header(&self) -> MixerHeader {
        MixerHeader {
            id: self.id.to_string(),
            hash: self.content_hash(),
        }
    }
}

const SWEEP_FILTER_SLOT: SlotDescriptor = SlotDescriptor {
    slot: "filter",
    unit_id: "sweep_filter",
    voicing: Voicing::None,
    params: &[
        ParamDescriptor {
            id: "value",
            min: -1.0,
            max: 1.0,
            default: 0.0,
            step: 0.01,
            unit: ParamUnit::Normalized,
            taper: Taper::Bipolar { center: 0.0 },
            dead_zone: Some(crate::FILTER_DEAD_ZONE),
            automatable: true,
        },
        ParamDescriptor {
            id: "active",
            min: 0.0,
            max: 1.0,
            default: 0.0,
            step: 1.0,
            unit: ParamUnit::Bool,
            taper: Taper::Linear,
            dead_zone: None,
            automatable: false,
        },
    ],
};

const FADER_SLOT: SlotDescriptor = SlotDescriptor {
    slot: "fader",
    unit_id: "fader",
    voicing: Voicing::None,
    params: &[ParamDescriptor {
        id: "gain",
        min: 0.0,
        max: 1.0,
        default: 1.0,
        step: 0.01,
        unit: ParamUnit::Normalized,
        taper: Taper::Linear,
        dead_zone: None,
        automatable: true,
    }],
};

const SEND_SLOT: SlotDescriptor = SlotDescriptor {
    slot: SEND_AMOUNT.0,
    unit_id: "send_tap",
    voicing: Voicing::None,
    params: &[ParamDescriptor {
        id: SEND_AMOUNT.1,
        min: 0.0,
        max: 1.0,
        default: 0.0,
        step: 0.01,
        unit: ParamUnit::Normalized,
        taper: Taper::Linear,
        dead_zone: None,
        automatable: true,
    }],
};

const REVERB_SLOT: SlotDescriptor = SlotDescriptor {
    slot: "reverb",
    unit_id: "reverb",
    voicing: Voicing::None,
    params: &[ParamDescriptor {
        id: "tail",
        min: 100.0,
        max: 10_000.0,
        default: 100.0,
        step: 10.0,
        unit: ParamUnit::Milliseconds,
        taper: Taper::Linear,
        dead_zone: None,
        automatable: true,
    }],
};

const MASTER_GAIN_SLOT: SlotDescriptor = SlotDescriptor {
    slot: "gain",
    unit_id: "master_gain",
    voicing: Voicing::None,
    params: &[ParamDescriptor {
        id: "gain",
        min: 0.0,
        max: 1.0,
        default: crate::DEFAULT_MASTER_GAIN as f64,
        step: 0.01,
        unit: ParamUnit::Normalized,
        taper: Taper::Linear,
        dead_zone: None,
        automatable: true,
    }],
};

// Symmetric about zero, so no bipolar taper is needed to make the centre detent
// read as centre. Pinned by `a_bipolar_taper_over_a_symmetric_range_stays_linear`.
const XFADER_SLOT: SlotDescriptor = SlotDescriptor {
    slot: "xfader",
    unit_id: "xfader",
    voicing: Voicing::None,
    params: &[ParamDescriptor {
        id: "position",
        min: -1.0,
        max: 1.0,
        default: 0.0,
        step: 0.01,
        unit: ParamUnit::Normalized,
        taper: Taper::Linear,
        dead_zone: None,
        automatable: true,
    }],
};

/// Which crossfader bus a strip is multiplied by. `Thru` is the default so a
/// session that predates the crossfader, or never assigns one, is unaffected.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum XfaderAssign {
    #[default]
    Thru,
    A,
    B,
}

impl XfaderAssign {
    pub fn as_str(&self) -> &'static str {
        match self {
            XfaderAssign::Thru => "thru",
            XfaderAssign::A => "a",
            XfaderAssign::B => "b",
        }
    }

    /// Infallible so that a session written by a newer build degrades to an inert
    /// crossfader rather than failing to load.
    pub fn from_str_or_thru(value: &str) -> Self {
        match value {
            "a" => XfaderAssign::A,
            "b" => XfaderAssign::B,
            _ => XfaderAssign::Thru,
        }
    }

    pub fn gain(&self, position: f64) -> f64 {
        let (a, b) = xfader_gains(position);
        match self {
            XfaderAssign::Thru => 1.0,
            XfaderAssign::A => a,
            XfaderAssign::B => b,
        }
    }
}

/// Constant power, with both buses at -3 dB when centred, so a blend holds its
/// perceived level instead of dipping through the middle.
pub fn xfader_gains(position: f64) -> (f64, f64) {
    // The ends are returned exactly, because `cos` at a quarter turn is 6e-17 and anything
    // asking whether a deck is silent would read that as audible.
    if position <= -1.0 {
        return (1.0, 0.0);
    }
    if position >= 1.0 {
        return (0.0, 1.0);
    }
    let angle = (position + 1.0) / 2.0 * std::f64::consts::FRAC_PI_2;
    (angle.cos(), angle.sin())
}

/// How a channel fader's throw maps to gain. Categorical, so it travels by name
/// and gets its own event, the way `XfaderAssign` does.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FaderCurve {
    Exponential,
    /// The only curve that existed before the param did, so it is the default a
    /// session that never sets one resolves to.
    #[default]
    Linear,
    Logarithmic,
}

/// Puts half throw at -12 dB on the exponential curve, which is about where a
/// hardware channel fader sits.
const FADER_CURVE_EXPONENT: f64 = 2.0;

impl FaderCurve {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Exponential => "exponential",
            Self::Linear => "linear",
            Self::Logarithmic => "logarithmic",
        }
    }

    /// Infallible so a session naming a curve this build does not have plays on a
    /// linear fader rather than failing to load.
    pub fn from_str_or_linear(value: &str) -> Self {
        match value {
            "exponential" => Self::Exponential,
            "logarithmic" => Self::Logarithmic,
            _ => Self::Linear,
        }
    }

    pub fn gain(self, position: f64) -> f64 {
        let position = position.clamp(0.0, 1.0);
        match self {
            Self::Exponential => position.powf(FADER_CURVE_EXPONENT),
            Self::Linear => position,
            Self::Logarithmic => position.powf(1.0 / FADER_CURVE_EXPONENT),
        }
    }
}

/// How much audio one jog tick covers, as the rpm the platter is standing in for.
/// Categorical, so it travels by name and gets its own event, the way `FaderCurve` does.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JogRotationSpeed {
    #[default]
    Rpm33,
    Rpm45,
}

const RPM_33: f64 = 33.0 + 1.0 / 3.0;
const RPM_45: f64 = 45.0;

/// A revolution covers 60/rpm seconds of audio, so the scale is the ratio of the two.
pub const JOG_SCRUB_SEC_PER_TICK_AT_33: f64 = 0.002;

/// A paused platter scrubs this many times further than a playing one bends.
pub const JOG_PAUSED_MULTIPLIER: f64 = 100.0;

pub const JOG_SHIFT_MULTIPLIER: f64 = 2.0;

/// The wheel filter settles over this, which is what spreads one gesture's travel out
/// in time. The total is unaffected, so only a reader tracking the settle needs it.
pub const JOG_FILTER_TAU_SEC: f64 = 0.040;

/// How much of a gesture's travel has arrived `elapsed_sec` after the wheel moved.
pub fn jog_settled_fraction(elapsed_sec: f64) -> f64 {
    1.0 - (-elapsed_sec / JOG_FILTER_TAU_SEC).exp()
}

impl JogRotationSpeed {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Rpm33 => "rpm33",
            Self::Rpm45 => "rpm45",
        }
    }

    /// Infallible so a session naming a speed this build does not have scrubs at 33
    /// rather than failing to load.
    pub fn from_str_or_33(value: &str) -> Self {
        match value {
            "rpm45" => Self::Rpm45,
            _ => Self::Rpm33,
        }
    }

    /// Against 33, which is the speed `JOG_SCRUB_SEC_PER_TICK_AT_33` is set for.
    pub fn scrub_scale(self) -> f64 {
        match self {
            Self::Rpm33 => 1.0,
            Self::Rpm45 => RPM_33 / RPM_45,
        }
    }

    /// What one logged tick is worth. The engine's filter shapes when this travel
    /// happens and never how much, so the total is reproducible without it.
    pub fn frames_per_tick(self, sample_rate: f64) -> f64 {
        self.sec_per_tick() * sample_rate
    }

    /// The sample rate cancels out of `frames_per_tick / sample_rate`, so a reader
    /// working in track seconds needs no device to ask what a tick was worth.
    pub fn sec_per_tick(self) -> f64 {
        JOG_SCRUB_SEC_PER_TICK_AT_33 * self.scrub_scale()
    }
}

const FILTER_MASTER_SLOT: SlotDescriptor = SlotDescriptor {
    slot: "filter",
    unit_id: "filter_master",
    voicing: Voicing::None,
    params: &[ParamDescriptor {
        id: "resonance",
        min: 0.71,
        max: 5.0,
        default: 2.0,
        step: 0.01,
        unit: ParamUnit::Ratio,
        taper: Taper::Logarithmic,
        dead_zone: None,
        automatable: true,
    }],
};

const MASTER_SLOTS: &[SlotDescriptor] =
    &[MASTER_GAIN_SLOT, XFADER_SLOT, FILTER_MASTER_SLOT, REVERB_SLOT];

pub static CLASSIC_3BAND: MixerManifest = MixerManifest {
    id: "classic-3band",
    cue_tap: "fader",
    strip: CLASSIC_3BAND_STRIP,
    master: MASTER_SLOTS,
};

const CLASSIC_3BAND_EQ: Eq3Voicing = Eq3Voicing {
    low_shelf_hz: 200.0,
    mid_peak_hz: 1000.0,
    mid_q: 0.4,
    high_shelf_hz: 6_000.0,
};

const CLASSIC_3BAND_STRIP: &[SlotDescriptor] = &[
    SlotDescriptor {
        slot: "eq",
        unit_id: "eq3band",
        voicing: Voicing::Eq3(&CLASSIC_3BAND_EQ),
        params: &[
            shelf_db_param("low"),
            shelf_db_param("highMid"),
            shelf_db_param("high"),
        ],
    },
    SWEEP_FILTER_SLOT,
    FADER_SLOT,
    SEND_SLOT,
];

const fn shelf_db_param(id: &'static str) -> ParamDescriptor {
    ParamDescriptor {
        id,
        min: crate::EQ_MIN_DB,
        max: crate::EQ_MAX_DB,
        default: 0.0,
        step: 0.5,
        unit: ParamUnit::Db,
        taper: Taper::Bipolar { center: 0.0 },
        dead_zone: None,
        automatable: true,
    }
}

pub static CLASSIC_4BAND: MixerManifest = MixerManifest {
    id: "classic-4band",
    cue_tap: "fader",
    strip: CLASSIC_4BAND_STRIP,
    master: MASTER_SLOTS,
};

const CLASSIC_4BAND_EQ: Eq4Voicing = Eq4Voicing {
    low_hz: 250.0,
    low_mid_hz: 350.0,
    high_mid_hz: 2_000.0,
    high_hz: 2_500.0,
    low_kill_q: std::f32::consts::FRAC_1_SQRT_2,
    high_kill_q: 0.66,
    // No closed form fits the whole travel. The 0 dB entry is unreachable, `peaking` being
    // identity there, and only keeps the table monotonic.
    mid_q_by_db: &[
        (-30.30, 0.564),
        (-13.75, 0.785),
        (-8.22, 1.020),
        (-4.72, 1.230),
        (-2.11, 1.419),
        (0.0, 1.580),
        (1.79, 1.744),
        (3.35, 1.881),
        (4.72, 1.996),
        (5.95, 2.088),
        (7.04, 2.152),
    ],
};

const CLASSIC_4BAND_STRIP: &[SlotDescriptor] = &[
    SlotDescriptor {
        slot: "eq",
        unit_id: "eq4band",
        voicing: Voicing::Eq4(&CLASSIC_4BAND_EQ),
        params: &[
            eq_band_param("low"),
            eq_band_param("lowMid"),
            eq_band_param("highMid"),
            eq_band_param("high"),
        ],
    },
    SWEEP_FILTER_SLOT,
    FADER_SLOT,
    SEND_SLOT,
];

const fn eq_band_param(id: &'static str) -> ParamDescriptor {
    ParamDescriptor {
        id,
        min: crate::EQ_MIN_DB,
        max: crate::EQ_MAX_DB,
        default: 0.0,
        step: 0.5,
        unit: ParamUnit::Db,
        taper: Taper::Bipolar { center: 0.0 },
        dead_zone: None,
        automatable: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lane_edit::{lane_spec_for, EditableLane};

    const fn fader_gain_param(max: f64) -> ParamDescriptor {
        ParamDescriptor {
            id: "gain",
            min: 0.0,
            max,
            default: 1.0,
            step: 0.01,
            unit: ParamUnit::Normalized,
            taper: Taper::Linear,
            dead_zone: None,
            automatable: true,
        }
    }

    #[test]
    fn every_fader_curve_holds_the_ends_of_the_throw() {
        for curve in [
            FaderCurve::Exponential,
            FaderCurve::Linear,
            FaderCurve::Logarithmic,
        ] {
            assert_eq!(curve.gain(0.0), 0.0);
            assert_eq!(curve.gain(1.0), 1.0);
        }
    }

    #[test]
    fn the_fader_curves_order_from_quietest_to_loudest_across_the_throw() {
        for step in 1..10 {
            let position = f64::from(step) / 10.0;
            assert!(FaderCurve::Exponential.gain(position) < FaderCurve::Linear.gain(position));
            assert!(FaderCurve::Linear.gain(position) < FaderCurve::Logarithmic.gain(position));
        }
    }

    #[test]
    fn every_fader_curve_round_trips_through_the_name_it_reports() {
        for curve in [
            FaderCurve::Exponential,
            FaderCurve::Linear,
            FaderCurve::Logarithmic,
        ] {
            let name = curve.as_str();
            assert_eq!(FaderCurve::from_str_or_linear(name), curve);
            assert_eq!(
                serde_json::from_str::<FaderCurve>(&format!("\"{name}\"")).expect("a curve name"),
                curve
            );
        }
    }

    #[test]
    fn the_fader_curve_defaults_to_linear() {
        assert_eq!(FaderCurve::default(), FaderCurve::Linear);
        assert_eq!(
            FaderCurve::from_str_or_linear("sawtooth"),
            FaderCurve::Linear
        );
    }

    #[test]
    fn the_crossfader_ends_hold_one_bus_open_and_close_the_other() {
        assert_eq!(xfader_gains(-1.0), (1.0, 0.0));
        assert_eq!(xfader_gains(1.0), (0.0, 1.0));
        assert_eq!(XfaderAssign::A.gain(1.0), 0.0);
        assert_eq!(XfaderAssign::B.gain(-1.0), 0.0);
    }

    #[test]
    fn the_crossfader_holds_power_across_its_throw() {
        for step in 0..=20 {
            let position = -1.0 + f64::from(step) / 10.0;
            let (a, b) = xfader_gains(position);
            assert!(
                (a * a + b * b - 1.0).abs() < 1e-9,
                "power dipped at {position}"
            );
        }
    }

    #[test]
    fn a_position_beyond_the_ends_is_clamped() {
        assert_eq!(xfader_gains(-4.0), xfader_gains(-1.0));
        assert_eq!(xfader_gains(4.0), xfader_gains(1.0));
    }

    #[test]
    fn a_thru_strip_ignores_the_crossfader() {
        for step in 0..=20 {
            let position = -1.0 + f64::from(step) / 10.0;
            assert_eq!(XfaderAssign::Thru.gain(position), 1.0);
        }
    }

    #[test]
    fn an_assigned_strip_follows_its_own_bus() {
        assert_eq!(XfaderAssign::A.gain(-1.0), 1.0);
        assert_eq!(XfaderAssign::A.gain(1.0), 0.0);
        assert_eq!(XfaderAssign::B.gain(-1.0), 0.0);
        assert_eq!(XfaderAssign::B.gain(1.0), 1.0);
    }

    #[test]
    fn an_assign_round_trips_and_an_unknown_one_reads_as_thru() {
        for assign in [XfaderAssign::Thru, XfaderAssign::A, XfaderAssign::B] {
            assert_eq!(XfaderAssign::from_str_or_thru(assign.as_str()), assign);
        }
        assert_eq!(XfaderAssign::from_str_or_thru("c"), XfaderAssign::Thru);
        assert_eq!(XfaderAssign::from_str_or_thru(""), XfaderAssign::Thru);
    }

    const OLDER_STRIP: &[SlotDescriptor] = &[
        SlotDescriptor {
            slot: "eq",
            unit_id: "eq4band",
            voicing: Voicing::Eq4(&CLASSIC_4BAND_EQ),
            params: &[eq_band_param("low"), eq_band_param("lowMid")],
        },
        SWEEP_FILTER_SLOT,
        FADER_SLOT,
    ];
    const OLDER: MixerManifest = MixerManifest {
        id: "older",
        cue_tap: "fader",
        strip: OLDER_STRIP,
        master: &[MASTER_GAIN_SLOT],
    };

    #[test]
    fn every_shipped_manifest_keeps_the_hash_its_sessions_carry() {
        let pinned: &[(&str, &str)] = &[
            ("classic-3band", "e86aac66d62752ce"),
            ("classic-4band", "823fb357f66694bc"),
        ];
        let shipped: Vec<&str> = MANIFESTS.iter().map(|manifest| manifest.id).collect();
        let listed: Vec<&str> = pinned.iter().map(|(id, _)| *id).collect();
        assert_eq!(shipped, listed);
        for (id, hash) in pinned {
            let manifest = manifest_by_id(id).unwrap_or_else(|| panic!("{id}"));
            assert_eq!(&manifest.content_hash(), hash, "{id}");
        }
    }

    #[test]
    fn every_shipped_manifest_is_valid() {
        for manifest in MANIFESTS {
            manifest.validate().expect(manifest.id);
        }
    }

    const fn manifest_with_strip(strip: &'static [SlotDescriptor]) -> MixerManifest {
        MixerManifest {
            id: "broken",
            cue_tap: "fader",
            strip,
            master: &[],
        }
    }

    #[test]
    fn a_mid_q_table_that_does_not_rise_through_db_is_rejected() {
        const FLAT_TABLE: Eq4Voicing = Eq4Voicing {
            mid_q_by_db: &[(0.0, 1.0), (0.0, 2.0)],
            ..CLASSIC_4BAND_EQ
        };
        const FLAT_STRIP: &[SlotDescriptor] = &[
            SlotDescriptor {
                slot: "eq",
                unit_id: "eq4band",
                voicing: Voicing::Eq4(&FLAT_TABLE),
                params: &[eq_band_param("low")],
            },
            FADER_SLOT,
        ];
        assert!(manifest_with_strip(FLAT_STRIP).validate().is_err());
    }

    #[test]
    fn an_empty_mid_q_table_is_rejected() {
        const EMPTY_TABLE: Eq4Voicing = Eq4Voicing {
            mid_q_by_db: &[],
            ..CLASSIC_4BAND_EQ
        };
        const EMPTY_STRIP: &[SlotDescriptor] = &[
            SlotDescriptor {
                slot: "eq",
                unit_id: "eq4band",
                voicing: Voicing::Eq4(&EMPTY_TABLE),
                params: &[eq_band_param("low")],
            },
            FADER_SLOT,
        ];
        assert!(manifest_with_strip(EMPTY_STRIP).validate().is_err());
    }

    #[test]
    fn a_manifest_without_the_fader_role_is_rejected() {
        const NO_FADER: MixerManifest = MixerManifest {
            id: "broken",
            cue_tap: "eq",
            strip: &[SlotDescriptor {
                slot: "eq",
                unit_id: "eq4band",
                voicing: Voicing::Eq4(&CLASSIC_4BAND_EQ),
                params: &[eq_band_param("low")],
            }],
            master: &[],
        };
        assert!(NO_FADER.validate().is_err());
    }

    #[test]
    fn a_manifest_tapping_cue_at_an_unknown_slot_is_rejected() {
        const BAD_TAP: MixerManifest = MixerManifest {
            id: "broken",
            cue_tap: "nope",
            strip: &[SlotDescriptor {
                slot: "fader",
                unit_id: "fader",
                voicing: Voicing::None,
                params: &[ParamDescriptor {
                    id: "gain",
                    min: 0.0,
                    max: 1.0,
                    default: 1.0,
                    step: 0.01,
                    unit: ParamUnit::Normalized,
                    taper: Taper::Linear,
                    dead_zone: None,
                    automatable: true,
                }],
            }],
            master: &[],
        };
        assert!(BAD_TAP.validate().is_err());
    }

    #[test]
    fn the_live_manifest_hosts_a_manifest_holding_a_subset_of_its_addresses() {
        assert!(CLASSIC_4BAND.can_host(&OLDER));
    }

    #[test]
    fn a_manifest_cannot_host_one_with_addresses_it_lacks() {
        assert!(!OLDER.can_host(&CLASSIC_4BAND));
    }

    #[test]
    fn a_manifest_cannot_host_another_units_slot() {
        const OTHER_UNIT_STRIP: &[SlotDescriptor] = &[
            SlotDescriptor {
                slot: "eq",
                unit_id: "isolator",
                voicing: Voicing::None,
                params: &[eq_band_param("low")],
            },
            SWEEP_FILTER_SLOT,
            FADER_SLOT,
        ];
        const OTHER_UNIT: MixerManifest = MixerManifest {
            id: "other-unit",
            cue_tap: "fader",
            strip: OTHER_UNIT_STRIP,
            master: &[MASTER_GAIN_SLOT],
        };
        assert!(!CLASSIC_4BAND.can_host(&OTHER_UNIT));
    }

    #[test]
    fn a_manifest_cannot_host_one_whose_strip_runs_in_another_order() {
        const FILTER_FIRST_STRIP: &[SlotDescriptor] = &[
            SWEEP_FILTER_SLOT,
            SlotDescriptor {
                slot: "eq",
                unit_id: "eq4band",
                voicing: Voicing::Eq4(&CLASSIC_4BAND_EQ),
                params: &[eq_band_param("low"), eq_band_param("lowMid")],
            },
            FADER_SLOT,
        ];
        const FILTER_FIRST: MixerManifest = MixerManifest {
            id: "filter-first",
            cue_tap: "fader",
            strip: FILTER_FIRST_STRIP,
            master: &[MASTER_GAIN_SLOT],
        };
        assert!(!FILTER_FIRST.can_host(&OLDER));
        assert!(!OLDER.can_host(&FILTER_FIRST));
    }

    #[test]
    fn a_manifest_cannot_host_one_that_taps_cue_elsewhere() {
        const CUE_AT_EQ: MixerManifest = MixerManifest {
            id: "cue-at-eq",
            cue_tap: "eq",
            strip: CLASSIC_4BAND_STRIP,
            master: MASTER_SLOTS,
        };
        assert!(!CUE_AT_EQ.can_host(&CLASSIC_4BAND));
        assert!(!CLASSIC_4BAND.can_host(&CUE_AT_EQ));
    }

    #[test]
    fn every_manifest_hosts_itself() {
        for manifest in MANIFESTS {
            assert!(manifest.can_host(manifest), "{}", manifest.id);
        }
    }

    fn lane(key: &str, manifest: &'static MixerManifest) -> EditableLane {
        EditableLane::from_key(key, manifest).unwrap_or_else(|| panic!("{key} on {}", manifest.id))
    }

    #[test]
    fn every_param_lane_resolves_to_a_descriptor() {
        for manifest in MANIFESTS {
            for lane in EditableLane::all(manifest) {
                assert_eq!(
                    lane.descriptor(manifest).is_some(),
                    lane.slot_param().is_some(),
                    "{} on {}",
                    lane.key(),
                    manifest.id
                );
            }
        }
    }

    #[test]
    fn every_mixer_resolves_the_crossfader_lane_to_its_own_range() {
        for manifest in MANIFESTS {
            let spec = lane_spec_for(lane("xfader/position", manifest), manifest, None, None);
            assert_eq!((spec.min, spec.max), (-1.0, 1.0), "{}", manifest.id);
            assert_eq!(spec.default_value, 0.0, "{}", manifest.id);
        }
    }

    #[test]
    fn lane_specs_carry_the_published_ranges() {
        let cases: &[(&str, f64, f64, f64)] = &[
            ("fader/gain", 0.0, 1.0, 1.0),
            ("eq/low", -26.0, 6.0, 0.0),
            ("eq/lowMid", -26.0, 6.0, 0.0),
            ("eq/highMid", -26.0, 6.0, 0.0),
            ("eq/high", -26.0, 6.0, 0.0),
            ("filter/value", -1.0, 1.0, 0.0),
            ("send/amount", 0.0, 1.0, 0.0),
            ("rate", 0.92, 1.08, 1.0),
            ("gain/gain", 0.0, 1.0, crate::DEFAULT_MASTER_GAIN as f64),
            ("reverb/tail", 100.0, 10_000.0, 100.0),
        ];
        for (key, min, max, default) in cases {
            let spec = lane_spec_for(lane(key, &CLASSIC_4BAND), &CLASSIC_4BAND, None, None);
            assert_eq!(spec.min, *min, "{key} min");
            assert_eq!(spec.max, *max, "{key} max");
            assert_eq!(spec.default_value, *default, "{key} default");
        }
    }

    #[test]
    fn a_lane_takes_its_range_from_the_mixer_it_is_asked_for() {
        let live = lane_spec_for(
            lane("eq/lowMid", &CLASSIC_4BAND),
            &CLASSIC_4BAND,
            None,
            None,
        );
        let older = lane_spec_for(lane("eq/lowMid", &OLDER), &OLDER, None, None);

        assert_eq!((live.min, live.max), (crate::EQ_MIN_DB, crate::EQ_MAX_DB));
        assert_eq!((older.min, older.max), (live.min, live.max));

        // Transport lanes are mixer-independent.
        for manifest in MANIFESTS {
            let rate = lane_spec_for(EditableLane::Rate, manifest, None, None);
            assert_eq!(
                (rate.min, rate.max),
                (0.92, 1.08),
                "rate on {}",
                manifest.id
            );
        }
    }

    #[test]
    fn a_matching_header_resolves() {
        let header = CLASSIC_4BAND.header();
        assert_eq!(
            resolve_manifest(&header).expect("matching header").id,
            "classic-4band"
        );
    }

    #[test]
    fn an_unknown_mixer_id_is_refused() {
        let header = MixerHeader {
            id: "isolator".to_string(),
            hash: CLASSIC_4BAND.content_hash(),
        };
        assert!(resolve_manifest(&header).is_err());
    }

    #[test]
    fn a_changed_mixer_is_refused() {
        let header = MixerHeader {
            id: "classic-4band".to_string(),
            hash: "0000000000000000".to_string(),
        };
        assert!(resolve_manifest(&header).is_err());
    }

    #[test]
    fn the_hash_tracks_semantics_and_ignores_labels() {
        const RENAMED: MixerManifest = MixerManifest {
            id: "classic-4band",
            cue_tap: "fader",
            strip: &[SlotDescriptor {
                slot: "fader",
                unit_id: "fader",
                voicing: Voicing::None,
                params: &[fader_gain_param(1.0)],
            }],
            master: &[],
        };
        const RERANGED: MixerManifest = MixerManifest {
            id: "classic-4band",
            cue_tap: "fader",
            strip: &[SlotDescriptor {
                slot: "fader",
                unit_id: "fader",
                voicing: Voicing::None,
                params: &[fader_gain_param(0.8)],
            }],
            master: &[],
        };
        const ORIGINAL: MixerManifest = MixerManifest {
            id: "classic-4band",
            cue_tap: "fader",
            strip: &[SlotDescriptor {
                slot: "fader",
                unit_id: "fader",
                voicing: Voicing::None,
                params: &[fader_gain_param(1.0)],
            }],
            master: &[],
        };
        assert_eq!(ORIGINAL.content_hash(), RENAMED.content_hash());
        assert_ne!(ORIGINAL.content_hash(), RERANGED.content_hash());
    }

    #[test]
    fn every_registered_manifest_is_valid_and_uniquely_identified() {
        let mut seen: Vec<&str> = Vec::new();
        for manifest in MANIFESTS {
            manifest
                .validate()
                .unwrap_or_else(|error| panic!("{error}"));
            assert!(!seen.contains(&manifest.id), "duplicate id {}", manifest.id);
            seen.push(manifest.id);
        }
    }

    #[test]
    fn every_lane_has_display_metadata() {
        for manifest in MANIFESTS {
            for lane in EditableLane::all(manifest) {
                let display = lane.display(manifest);
                assert!(
                    !display.unit.is_empty(),
                    "{} on {}",
                    lane.key(),
                    manifest.id
                );
            }
        }
    }

    #[test]
    fn a_control_position_lands_on_the_params_own_range() {
        let gain = CLASSIC_4BAND
            .descriptor(ParamScope::Deck, "fader", "gain")
            .expect("fader/gain");
        assert_eq!(gain.from_unit_interval(0.0), 0.0);
        assert_eq!(gain.from_unit_interval(1.0), 1.0);
        assert_eq!(gain.from_unit_interval(0.5), 0.5);

        let bell = CLASSIC_4BAND
            .descriptor(ParamScope::Deck, "eq", "lowMid")
            .expect("eq/lowMid");
        assert_eq!(bell.from_unit_interval(0.0), crate::EQ_MIN_DB);
        assert_eq!(bell.from_unit_interval(1.0), crate::EQ_MAX_DB);
    }

    #[test]
    fn a_centred_control_lands_on_a_bipolar_params_centre() {
        let filter = CLASSIC_4BAND
            .descriptor(ParamScope::Deck, "filter", "value")
            .expect("filter/value");
        assert_eq!(filter.from_unit_interval(0.5), 0.0);
    }

    #[test]
    fn a_centred_eq_knob_reads_unity_rather_than_the_middle_of_the_range() {
        let bell = CLASSIC_4BAND
            .descriptor(ParamScope::Deck, "eq", "lowMid")
            .expect("eq/lowMid");
        assert_eq!(bell.from_unit_interval(0.5), 0.0);
        assert_eq!(bell.from_unit_interval(0.25), crate::EQ_MIN_DB / 2.0);
        assert_eq!(bell.from_unit_interval(0.75), crate::EQ_MAX_DB / 2.0);
    }

    #[test]
    fn a_bipolar_taper_over_a_symmetric_range_stays_linear() {
        let filter = CLASSIC_4BAND
            .descriptor(ParamScope::Deck, "filter", "value")
            .expect("filter/value");
        for step in 0..=100 {
            let position = f64::from(step) / 100.0;
            let linear = -1.0 + position * 2.0;
            let quantized = (linear / 0.01).round() * 0.01;
            assert!(
                (filter.from_unit_interval(position) - quantized).abs() < 1e-9,
                "at {position}"
            );
        }
    }

    #[test]
    fn a_control_position_is_quantized_to_the_params_step() {
        let bell = CLASSIC_4BAND
            .descriptor(ParamScope::Deck, "eq", "lowMid")
            .expect("eq/lowMid");
        // step is 0.5 dB over -26..6, so every result is a multiple of it.
        for step in 0..=127 {
            let value = bell.from_unit_interval(step as f64 / 127.0);
            assert_eq!(value, (value / 0.5).round() * 0.5, "at {step}");
            assert!(
                (crate::EQ_MIN_DB..=crate::EQ_MAX_DB).contains(&value),
                "at {step}"
            );
        }
    }

    #[test]
    fn a_position_outside_the_unit_interval_is_clamped() {
        let gain = CLASSIC_4BAND
            .descriptor(ParamScope::Deck, "fader", "gain")
            .expect("fader/gain");
        assert_eq!(gain.from_unit_interval(-1.0), 0.0);
        assert_eq!(gain.from_unit_interval(2.0), 1.0);
    }

    fn every_positional_param() -> impl Iterator<Item = &'static ParamDescriptor> {
        MANIFESTS
            .iter()
            .flat_map(|manifest| manifest.strip.iter().chain(manifest.master.iter()))
            .flat_map(|slot| slot.params.iter())
            .filter(|param| !matches!(param.unit, ParamUnit::Bool))
    }

    #[test]
    fn every_param_spans_the_whole_travel() {
        for param in every_positional_param() {
            assert!(
                param.to_unit_interval(param.min).abs() < 1e-9,
                "{}",
                param.id
            );
            assert!(
                (param.to_unit_interval(param.max) - 1.0).abs() < 1e-9,
                "{}",
                param.id
            );
            assert_eq!(param.from_unit_interval(0.0), param.min, "{}", param.id);
            assert_eq!(param.from_unit_interval(1.0), param.max, "{}", param.id);
        }
    }

    #[test]
    fn every_param_reads_back_the_position_it_was_set_from() {
        for param in every_positional_param() {
            for step in 0..=127 {
                let value = param.from_unit_interval(f64::from(step) / 127.0);
                let again = param.from_unit_interval(param.to_unit_interval(value));
                assert!((again - value).abs() < 1e-9, "{} at {step}", param.id);
            }
        }
    }

    #[test]
    fn a_log_taper_widens_each_tenth_of_the_travel_over_the_last() {
        let resonance = CLASSIC_4BAND
            .descriptor(ParamScope::Master, "filter", "resonance")
            .expect("filter/resonance");
        let values: Vec<f64> = (0..=10)
            .map(|tenth| resonance.from_unit_interval(f64::from(tenth) / 10.0))
            .collect();
        let widths: Vec<f64> = values.windows(2).map(|pair| pair[1] - pair[0]).collect();
        for pair in widths.windows(2) {
            assert!(pair[1] > pair[0], "{values:?}");
        }
    }

    #[test]
    fn a_param_with_no_range_sits_at_the_start_of_the_travel() {
        let fixed = ParamDescriptor {
            id: "fixed",
            min: 1.0,
            max: 1.0,
            default: 1.0,
            step: 0.0,
            unit: ParamUnit::Normalized,
            taper: Taper::Linear,
            dead_zone: None,
            automatable: true,
        };
        assert_eq!(fixed.to_unit_interval(1.0), 0.0);
    }

    #[test]
    fn the_filter_descriptor_carries_the_dead_zone() {
        let filter = CLASSIC_4BAND
            .descriptor(ParamScope::Deck, "filter", "value")
            .expect("filter/value");
        assert_eq!(filter.dead_zone, Some(crate::FILTER_DEAD_ZONE));
    }
}
