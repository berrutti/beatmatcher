// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mount } from '@vue/test-utils';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue({})
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {})
}));

vi.mock('@tauri-apps/plugin-store', () => ({
  load: vi.fn().mockResolvedValue({})
}));

vi.mock('@renderer/utils/storage', () => ({
  storageGet: vi.fn((_key: string, fallback: unknown) => fallback),
  storageSet: vi.fn(),
  STORAGE_KEYS: { deckCount: 'deckCount', showWaveformStrip: 'showWaveformStrip' }
}));

vi.mock('@renderer/stores/settings', () => ({
  LIVE_MIXER_ID: 'classic-4band',
  useSettingsStore: () => ({
    pitchRange: 8,
    nudgeSensitivity: 4,
    recordingBitDepth: 24,
    recordingFormat: 'wav',
    recordSession: false,
    deckAccents: {},
    setDeckAccents: vi.fn()
  })
}));

import Mixer from '@renderer/components/mixer/Mixer.vue';
import { useMixerStore } from '@renderer/stores/mixer';
import { FADER_GAIN } from '@renderer/utils/sessionCore';
import { DECKS_DISPOSITION } from '@renderer/stores/decks';
import type { DeckId } from '@renderer/utils/types';

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const DECKS: DeckId[] = [...DECKS_DISPOSITION];

describe('the mixer under fuzzed swarm drags', () => {
  let wrapper: ReturnType<typeof mount> | null = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.useFakeTimers();
    wrapper = mount(Mixer, { global: { mocks: { $t: (key: string) => key } } });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    faders = null;
    vi.useRealTimers();
  });

  // The component computes each drag as a delta against the dragged deck and only the store
  // clamps. Driven through the real slider so the component's own arithmetic runs.
  // Resolved once per mount: the faders outlive every drag, and re-querying them
  // on each of a few thousand iterations is what the loop spends its time on.
  let faders: HTMLInputElement[] | null = null;

  function faderInputs(): HTMLInputElement[] {
    if (faders) return faders;
    const found = (wrapper?.findAll('input.mixer__fader') ?? []).map((fader) => fader.element);
    const inputs = found.filter((el): el is HTMLInputElement => el instanceof HTMLInputElement);
    if (inputs.length !== found.length) throw new Error('a fader is not an input');
    faders = inputs;
    return inputs;
  }

  function dragFader(index: number, value: number) {
    const all = faderInputs();
    const fader = all[index];
    if (!fader) throw new Error(`no fader ${index} of ${all.length}`);
    fader.value = String(value);
    fader.dispatchEvent(new Event('input'));
  }

  it('keeps every channel in range however the group is dragged', async () => {
    const store = useMixerStore();
    const random = makeRandom(5);
    store.setSwarmMode(true);
    for (const deck of DECKS) store.setSwarmChannel(deck, random() < 0.6);

    // Collected rather than asserted per deck per step: the same inputs and the
    // same invariant, without an expect() call per channel per iteration.
    const outOfRange: string[] = [];
    const moved = new Set<DeckId>();
    for (let step = 0; step < 1500; step++) {
      dragFader(Math.floor(random() * DECKS.length), random());
      await Promise.resolve();

      for (const deck of DECKS) {
        const gain = store.paramValue(deck, FADER_GAIN);
        if (!Number.isFinite(gain) || gain < 0 || gain > 1) {
          outOfRange.push(`step ${step} ${deck}: ${gain}`);
        }
        if (gain !== 1) moved.add(deck);
      }
    }

    expect(outOfRange).toEqual([]);
    expect(moved.size, 'no channel ever moved').toBeGreaterThan(0);
  });

  it('moves the dragged channel to exactly where it was dropped', async () => {
    const store = useMixerStore();
    const random = makeRandom(9);
    store.setSwarmMode(true);
    for (const deck of DECKS) store.setSwarmChannel(deck, true);

    for (let step = 0; step < 500; step++) {
      const index = Math.floor(random() * DECKS.length);
      // Mid-range so the target is never itself clamped, which is what makes this
      // an assertion about the delta rather than about the clamp.
      const target = 0.3 + random() * 0.4;

      dragFader(index, target);
      await Promise.resolve();

      expect(store.paramValue(DECKS[index], FADER_GAIN), `step ${step}`).toBeCloseTo(target, 10);
    }
  });

  it('leaves unselected channels alone in swarm mode', async () => {
    const store = useMixerStore();
    store.setSwarmMode(true);
    store.setSwarmChannel(DECKS[0], true);
    for (const deck of DECKS.slice(1)) store.setSwarmChannel(deck, false);
    const untouched = DECKS[2];
    store.setParam(untouched, FADER_GAIN, 0.42);

    dragFader(0, 0.1);
    await Promise.resolve();
    dragFader(0, 0.9);
    await Promise.resolve();

    expect(store.paramValue(untouched, FADER_GAIN)).toBe(0.42);
  });

  it('moves only the dragged channel with swarm off', async () => {
    const store = useMixerStore();
    const random = makeRandom(13);
    for (const deck of DECKS) store.setParam(deck, FADER_GAIN, 0.5);

    for (let step = 0; step < 300; step++) {
      const index = Math.floor(random() * DECKS.length);
      const target = random();
      dragFader(index, target);
      await Promise.resolve();

      expect(store.paramValue(DECKS[index], FADER_GAIN), `step ${step}`).toBeCloseTo(target, 10);
      for (const [other, deck] of DECKS.entries()) {
        if (other !== index) expect(store.paramValue(deck, FADER_GAIN), `step ${step}`).toBe(0.5);
      }
      store.setParam(DECKS[index], FADER_GAIN, 0.5);
    }
  });
});
