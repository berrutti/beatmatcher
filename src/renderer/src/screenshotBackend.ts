import type { InvokeArgs } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { DECKS_DISPOSITION, EDIT_DECK_ID } from '@renderer/stores/decks';

type TrackFixture = {
  path: string;
  size: number;
  tags: Record<string, string | null>;
  coverArt: string | null;
  duration: number;
  sampleRate: number;
  bpm: number | null;
  silenceEnd: number;
  pointsPerSec: number;
  bandReference: number;
  pointsFile: string;
  pointCount: number;
};

type Track = TrackFixture & { points: Float32Array };

type LoopRegion = { startSec: number; endSec: number; beats: number };

type Transport = {
  track: Track | null;
  positionSec: number;
  anchoredAt: number;
  playing: boolean;
  rate: number;
  cuePointSec: number;
  loopActive: boolean;
  loopRegion: LoopRegion | null;
  fader: number;
};

const FIXTURES = '/__fixtures';
const FIXTURE_GROUPS = ['decks', 'library'];
const DEVICE = { id: 'speakers', name: 'MacBook Pro Speakers', isDefault: true, channels: 2 };
// The order a dense point holds its values in, as the engine writes them.
const AMPLITUDE_OFFSET = 3;
const POINT_STRIDE = 4;

function isFixture(value: unknown): value is TrackFixture {
  if (typeof value !== 'object' || value === null) return false;
  const fixture: Record<string, unknown> = { ...value };
  return (
    typeof fixture.path === 'string' &&
    typeof fixture.size === 'number' &&
    typeof fixture.tags === 'object' &&
    typeof fixture.duration === 'number' &&
    typeof fixture.pointsPerSec === 'number' &&
    typeof fixture.pointsFile === 'string' &&
    typeof fixture.pointCount === 'number'
  );
}

function argument(payload: InvokeArgs | undefined, key: string): unknown {
  if (!payload || Array.isArray(payload)) return undefined;
  if (payload instanceof ArrayBuffer || payload instanceof Uint8Array) return undefined;
  return payload[key];
}

function text(payload: InvokeArgs | undefined, key: string): string {
  const value = argument(payload, key);
  return typeof value === 'string' ? value : '';
}

function number(payload: InvokeArgs | undefined, key: string): number {
  const value = argument(payload, key);
  return typeof value === 'number' ? value : 0;
}

function emptyTransport(): Transport {
  return {
    track: null,
    positionSec: 0,
    anchoredAt: 0,
    playing: false,
    rate: 1,
    cuePointSec: 0,
    loopActive: false,
    loopRegion: null,
    fader: 1
  };
}

function positionOf(deck: Transport): number {
  let position = deck.positionSec;
  if (deck.playing) position += ((performance.now() - deck.anchoredAt) / 1000) * deck.rate;
  const region = deck.loopRegion;
  const length = region ? region.endSec - region.startSec : 0;
  if (deck.loopActive && region && length > 0 && position >= region.endSec) {
    position = region.startSec + ((position - region.startSec) % length);
  }
  return Math.min(position, deck.track?.duration ?? position);
}

function anchor(deck: Transport): void {
  deck.positionSec = positionOf(deck);
  deck.anchoredAt = performance.now();
}

function syncPayload(deck: Transport, regionCleared = false) {
  return {
    isPlaying: deck.playing,
    isCueing: false,
    cuePointSec: deck.cuePointSec,
    positionSec: positionOf(deck),
    loopActive: deck.loopActive,
    loopRegionCleared: regionCleared,
    loopRegion: deck.loopRegion
  };
}

function levelOf(deck: Transport): number {
  const track = deck.track;
  if (!deck.playing || !track) return 0;
  const point = Math.floor(positionOf(deck) * track.pointsPerSec);
  return (track.points[point * POINT_STRIDE + AMPLITUDE_OFFSET] ?? 0) * deck.fader;
}

function regionPoints(track: Track, startSec: number, endSec: number, count: number): ArrayBuffer {
  const points = new Float32Array(count * POINT_STRIDE);
  for (let index = 0; index < count; index++) {
    const sec = startSec + ((index + 0.5) / count) * (endSec - startSec);
    const source = Math.min(
      track.pointCount - 1,
      Math.max(0, Math.floor(sec * track.pointsPerSec))
    );
    points.set(
      track.points.subarray(source * POINT_STRIDE, (source + 1) * POINT_STRIDE),
      index * POINT_STRIDE
    );
  }
  return points.buffer;
}

async function loadGroup(group: string): Promise<TrackFixture[]> {
  const response = await fetch(`${FIXTURES}/${group}/index.json`);
  if (!response.ok) return [];
  const listed: unknown = await response.json();
  const fixtures = Array.isArray(listed) ? listed.filter(isFixture) : [];
  return fixtures.map((fixture) => ({ ...fixture, pointsFile: `${group}/${fixture.pointsFile}` }));
}

async function loadFixtures(): Promise<Map<string, TrackFixture>> {
  const groups = await Promise.all(FIXTURE_GROUPS.map(loadGroup));
  return new Map(groups.flat().map((fixture) => [fixture.path, fixture]));
}

async function trackFor(fixture: TrackFixture): Promise<Track> {
  const response = await fetch(`${FIXTURES}/${fixture.pointsFile}`);
  return { ...fixture, points: new Float32Array(await response.arrayBuffer()) };
}

// Answers only what staging a screenshot asks for.
export async function installScreenshotBackend(): Promise<void> {
  const fixtures = await loadFixtures();
  const transports = new Map<string, Transport>(
    [...DECKS_DISPOSITION, EDIT_DECK_ID].map((id) => [id, emptyTransport()])
  );
  let masterGain = 1;

  function deckOf(payload: InvokeArgs | undefined): Transport {
    const id = text(payload, 'deck');
    const existing = transports.get(id);
    if (existing) return existing;
    const created = emptyTransport();
    transports.set(id, created);
    return created;
  }

  async function loadTrack(payload: InvokeArgs | undefined) {
    const fixture = fixtures.get(text(payload, 'path'));
    if (!fixture) throw new Error(`no fixture for ${text(payload, 'path')}`);
    const track = await trackFor(fixture);
    const deck = deckOf(payload);
    const offset = number(payload, 'beatOffsetSec');
    Object.assign(deck, emptyTransport(), { track, positionSec: offset, cuePointSec: offset });

    const progress = {
      deck: text(payload, 'deck'),
      loadId: number(payload, 'loadId'),
      pointsReady: track.pointCount,
      totalPoints: track.pointCount,
      pointsPerSec: track.pointsPerSec
    };
    await emit('waveform-progress', progress);
    await emit('bands-ready', {
      deck: progress.deck,
      loadId: progress.loadId,
      bandReference: track.bandReference
    });

    return {
      duration: track.duration,
      sampleRate: track.sampleRate,
      bpm: track.bpm,
      silenceEnd: track.silenceEnd,
      coverArt: track.coverArt
    };
  }

  function loopOut(deck: Transport) {
    const bpm = deck.track?.bpm ?? null;
    if (bpm === null) return null;
    anchor(deck);
    const beatSec = 60 / bpm;
    const beats = Math.max(1, Math.round((deck.positionSec - deck.cuePointSec) / beatSec));
    const region = {
      startSec: deck.cuePointSec,
      endSec: deck.cuePointSec + beats * beatSec,
      beats
    };
    deck.loopRegion = region;
    deck.loopActive = true;
    return { ...region, seekToSec: null };
  }

  async function handle(command: string, payload: InvokeArgs | undefined): Promise<unknown> {
    switch (command) {
      case 'plugin:store|load':
        return 1;
      case 'plugin:store|get':
        return [null, false];
      case 'list_recoverable':
        return [];
      case 'list_audio_devices':
        return [DEVICE];
      case 'set_mixer':
        return [];
      case 'scan_folder': {
        const folder = `${text(payload, 'path').replace(/\/$/, '')}/`;
        return [...fixtures.keys()].filter((path) => path.startsWith(folder));
      }
      case 'files_info': {
        const paths = argument(payload, 'paths');
        if (!Array.isArray(paths)) return [];
        return paths.map((path) =>
          typeof path === 'string' ? (fixtures.get(path)?.size ?? null) : null
        );
      }
      case 'read_track_tags':
        return fixtures.get(text(payload, 'path'))?.tags ?? {};
      case 'analyze_track': {
        const fixture = fixtures.get(text(payload, 'path'));
        if (!fixture) throw new Error(`no fixture for ${text(payload, 'path')}`);
        return {
          duration: fixture.duration,
          sampleRate: fixture.sampleRate,
          bpm: fixture.bpm,
          silenceEnd: fixture.silenceEnd,
          coverArt: null
        };
      }
      case 'load_track':
        return loadTrack(payload);
      case 'get_dense_points': {
        const track = deckOf(payload).track;
        if (!track) return new ArrayBuffer(0);
        const from = number(payload, 'fromPoint') * POINT_STRIDE;
        const to = number(payload, 'toPoint') * POINT_STRIDE;
        return track.points.slice(from, to).buffer;
      }
      case 'get_spectral_waveform_region': {
        const track = deckOf(payload).track;
        if (!track) return new ArrayBuffer(0);
        return regionPoints(
          track,
          number(payload, 'startSec'),
          number(payload, 'endSec'),
          number(payload, 'numPoints')
        );
      }
      case 'toggle_play': {
        const deck = deckOf(payload);
        anchor(deck);
        deck.playing = !deck.playing;
        return syncPayload(deck);
      }
      case 'seek': {
        const deck = deckOf(payload);
        deck.positionSec = number(payload, 'sec');
        deck.anchoredAt = performance.now();
        return syncPayload(deck);
      }
      case 'stop': {
        const deck = deckOf(payload);
        anchor(deck);
        deck.playing = false;
        return null;
      }
      case 'set_loop_in': {
        const deck = deckOf(payload);
        anchor(deck);
        deck.cuePointSec = deck.positionSec;
        deck.loopActive = false;
        deck.loopRegion = null;
        return syncPayload(deck, true);
      }
      case 'set_loop_out':
        return loopOut(deckOf(payload));
      case 'set_playback_rate': {
        const deck = deckOf(payload);
        anchor(deck);
        deck.rate = number(payload, 'rate') || 1;
        return null;
      }
      case 'set_deck_param':
        if (text(payload, 'slot') === 'fader' && text(payload, 'param') === 'gain') {
          deckOf(payload).fader = number(payload, 'value');
        }
        return null;
      case 'set_master_gain':
        masterGain = number(payload, 'gain');
        return null;
      case 'get_deck_levels':
        return Object.fromEntries(
          DECKS_DISPOSITION.map((id) => {
            const deck = transports.get(id);
            const level = deck ? levelOf(deck) : 0;
            return [id, [level, level]];
          })
        );
      case 'get_master_level': {
        const levels = DECKS_DISPOSITION.map((id) => {
          const deck = transports.get(id);
          return deck ? levelOf(deck) : 0;
        });
        const level = Math.max(...levels) * masterGain;
        return [level, level];
      }
      default:
        return null;
    }
  }

  mockWindows('main');
  mockIPC(handle, { shouldMockEvents: true });
}
