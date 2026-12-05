import { watch } from 'vue';
import { useAppModeStore } from '@renderer/stores/appMode';
import { useCollectionStore } from '@renderer/stores/collection';
import { useDecksStore, DECKS_DISPOSITION, type Deck } from '@renderer/stores/decks';
import { useMixerStore } from '@renderer/stores/mixer';
import { useSettingsStore } from '@renderer/stores/settings';
import { DEFAULT_METER, type WaveformStyleOption } from '@renderer/utils/types';
import {
  FILTER_ACTIVE,
  currentBeat,
  paramAtTravel,
  paramKey,
  type MixerParamSpec
} from '@renderer/utils/sessionCore';

type Plan = { tracks: string; library: string | null };
type Rect = { x: number; y: number; width: number; height: number };
type LiveDeckId = (typeof DECKS_DISPOSITION)[number];

// Travels are 0..1 along the control. A null travel leaves the control at its default.
// `barBeat` is where in the bar the deck stands when the shot is taken.
type DeckScene = {
  atSec: number;
  barBeat: number;
  playing: boolean;
  loop: boolean;
  fader: number;
  low: number | null;
  filter: number | null;
};

declare global {
  interface Window {
    beatmatcherPlan?: () => Promise<unknown>;
    beatmatcherCapture?: (name: string, regions: Record<string, Rect>) => Promise<void>;
    beatmatcherDone?: (error: string | null) => Promise<void>;
  }
}

const WAIT_MS = 180_000;

// The moment in the June 2026 screenshot, so every release redraws the same mix. Its rings
// show the playing decks a moment before the next bar and the paused one on a downbeat.
const SCENE: Record<LiveDeckId, DeckScene> = {
  A: { atSec: 73.5, barBeat: 3.5, playing: true, loop: true, fader: 1, low: 0.05, filter: 0.7 },
  B: { atSec: 107.5, barBeat: 3.5, playing: true, loop: true, fader: 1, low: 0.05, filter: null },
  C: { atSec: 187.5, barBeat: 3.5, playing: true, loop: false, fader: 1, low: null, filter: null },
  D: { atSec: 165.5, barBeat: 0, playing: false, loop: false, fader: 1, low: null, filter: null }
};
const SCENE_BPM = 140;
const SCENE_MIXER = 'classic-4band';
const SCENE_WAVEFORM_STYLE: WaveformStyleOption = 'blended';
// Long enough for the meters to reach the music.
const LEAD_IN_BEATS = 8;
const BEAT_MS = 60_000 / SCENE_BPM;
// Ends just after the shot's beat, so the playhead sits at the end of the loop.
const LOOP_END_PAST_SHOT_BEATS = 0.5;
const EDIT_AT_FRACTION = 0.4;

const PERFORMANCE_REGIONS = {
  deck: '.perf__deck-a',
  mixer: '.perf__center',
  library: '.perf__collection'
};

function isPlan(value: unknown): value is Plan {
  if (typeof value !== 'object' || value === null) return false;
  const plan: Record<string, unknown> = { ...value };
  return (
    typeof plan.tracks === 'string' && (plan.library === null || typeof plan.library === 'string')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function until(condition: () => boolean, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (condition()) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      stop();
      reject(new Error(`timed out waiting for ${label}`));
    }, WAIT_MS);
    const stop = watch(condition, (met) => {
      if (!met) return;
      window.clearTimeout(timer);
      stop();
      resolve();
    });
  });
}

async function fetchPlan(): Promise<Plan> {
  const plan: unknown = await window.beatmatcherPlan?.();
  if (!isPlan(plan)) throw new Error('the screenshot runner sent no plan');
  return plan;
}

async function capture(name: string, selectors: Record<string, string> = {}): Promise<void> {
  const send = window.beatmatcherCapture;
  if (!send) throw new Error('the screenshot runner exposes no capture');
  await nextPaint();
  const regions = Object.fromEntries(
    Object.entries(selectors).flatMap(([key, selector]) => {
      const element = document.querySelector(selector);
      if (!element) return [];
      const { x, y, width, height } = element.getBoundingClientRect();
      return [[key, { x, y, width, height }]];
    })
  );
  await send(name, regions);
}

async function load(deck: Deck, path: string): Promise<void> {
  const loadable = useCollectionStore().getLoadableTrack(path);
  if (!loadable) throw new Error(`${path} has no analysis to load from`);
  await deck.loadTrack(loadable);
  await until(() => deck.bandsReady, `the waveform of ${path}`);
}

function setAtTravel(
  deckId: LiveDeckId,
  spec: MixerParamSpec | undefined,
  travel: number | null
): void {
  if (!spec) return;
  const value = travel === null ? spec.defaultValue : paramAtTravel(spec, travel);
  useMixerStore().setParam(deckId, paramKey(spec.slot, spec.param), value);
}

// Same size, because a deck file is a copy of the library track it stands for.
function libraryTwin(path: string, libraryFiles: string[]): string | null {
  const tracks = useCollectionStore().tracks;
  const size = tracks.find((track) => track.path === path)?.size;
  const twin = tracks.find(
    (track) => track.path !== null && libraryFiles.includes(track.path) && track.size === size
  );
  return twin?.path ?? null;
}

async function importTracks(paths: string[]): Promise<void> {
  const collection = useCollectionStore();
  await collection.addFilesFromPaths(paths);
  collection.analyzeAll();
  await until(
    () =>
      paths.every((path) => {
        const status = collection.tracks.find((track) => track.path === path)?.status;
        return status === 'ready' || status === 'error';
      }),
    'the BPM analysis'
  );
}

function secAtBeat(deck: Deck, beat: number): number {
  return deck.beatOffset + (beat * 60) / (deck.trackBpm ?? SCENE_BPM);
}

function shotBeat(deck: Deck, scene: DeckScene): number {
  const beatsPerBar = DEFAULT_METER.beatsPerBar;
  const near = currentBeat(scene.atSec, deck.beatOffset, deck.trackBpm ?? SCENE_BPM);
  return Math.round((near - scene.barBeat) / beatsPerBar) * beatsPerBar + scene.barBeat;
}

async function stagePerformance(deckOrder: LiveDeckId[], paths: string[]) {
  const decks = useDecksStore();
  const mixer = useMixerStore();

  await Promise.all(deckOrder.map((id, index) => load(decks.decks[id], paths[index])));

  const shotBeats = new Map<LiveDeckId, number>();
  for (const id of deckOrder) {
    const deck = decks.decks[id];
    const scene = SCENE[id];
    const beat = shotBeat(deck, scene);
    shotBeats.set(id, beat);
    deck.setTargetBpm(SCENE_BPM);
    for (const spec of mixer.eqSpecs) {
      setAtTravel(id, spec, spec.param === 'low' ? scene.low : null);
    }
    setAtTravel(id, mixer.faderSpec, scene.fader);
    setAtTravel(id, mixer.filterSpec, scene.filter);
    // Set either way, because the filters-at-startup setting can have engaged it already.
    mixer.setParam(id, FILTER_ACTIVE, scene.filter === null ? 0 : 1);
    await deck.seekTo(secAtBeat(deck, scene.playing ? beat - LEAD_IN_BEATS : beat));
  }

  const playing = deckOrder.filter((id) => SCENE[id].playing);
  const looping = deckOrder.filter((id) => SCENE[id].loop).map((id) => decks.decks[id]);
  await Promise.all(playing.map((id) => decks.decks[id].togglePlay()));
  // A loop of one whole bar, so wrapping round it never moves a deck's place in the bar.
  const beatsPerBar = DEFAULT_METER.beatsPerBar;
  await sleep(BEAT_MS * (LEAD_IN_BEATS - beatsPerBar + LOOP_END_PAST_SHOT_BEATS));
  await Promise.all(looping.map((deck) => deck.setLoopIn()));
  await sleep(BEAT_MS * beatsPerBar);
  await Promise.all(looping.map((deck) => deck.setLoopOut()));
  // Placed again at the last moment, so the time the lead-in took never shows in the rings.
  await Promise.all(
    playing.map((id) => decks.decks[id].seekTo(secAtBeat(decks.decks[id], shotBeats.get(id) ?? 0)))
  );
  await capture('performance', PERFORMANCE_REGIONS);
}

async function stageEdit(path: string) {
  const decks = useDecksStore();
  await useAppModeStore().switchTo('edit');
  await load(decks.deckE, path);
  await decks.deckE.seekTo((decks.deckE.trackData?.duration ?? 0) * EDIT_AT_FRACTION);
  await decks.deckE.togglePlay();
  await sleep(2500);
  await capture('edit');
  await decks.deckE.stop();
}

async function stage(plan: Plan): Promise<void> {
  const collection = useCollectionStore();
  const mixer = useMixerStore();
  const settings = useSettingsStore();
  await until(() => settings.hydrated, 'settings');

  await mixer.setMixer(SCENE_MIXER);
  settings.setWaveformStyle(SCENE_WAVEFORM_STYLE);
  mixer.setDeckCount(4);
  if (mixer.showWaveformStrip) mixer.toggleWaveformStrip();
  if (collection.bigLibrary) collection.toggleBigLibrary();

  const deckFiles = (await collection.scanFolders([plan.tracks])).sort();
  if (deckFiles.length < DECKS_DISPOSITION.length) {
    throw new Error(
      `${plan.tracks} has ${deckFiles.length} tracks, and the stage needs ${DECKS_DISPOSITION.length}`
    );
  }
  const libraryFiles = plan.library ? (await collection.scanFolders([plan.library])).sort() : [];
  // Library first, so the list reads in the order the app shows it.
  await importTracks([...libraryFiles, ...deckFiles]);

  const deckPaths = deckFiles.map((path) => {
    const twin = libraryTwin(path, libraryFiles);
    if (!twin) return path;
    const copy = collection.tracks.find((track) => track.path === path);
    if (copy) collection.removeTrack(copy.id);
    return twin;
  });

  // Name order, so naming the files is how a folder says which deck plays what.
  const deckOrder = [...DECKS_DISPOSITION].sort();
  await stagePerformance(deckOrder, deckPaths);
  await stageEdit(deckPaths[deckOrder.length] ?? deckPaths[0]);
}

export async function stageScreenshots(): Promise<void> {
  const done = window.beatmatcherDone;
  if (!done) return;
  try {
    await stage(await fetchPlan());
    await done(null);
  } catch (error) {
    console.error('[screenshots]', error);
    await done(String(error));
  }
}
