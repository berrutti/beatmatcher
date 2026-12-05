import { describe, it, expect, vi } from 'vitest';
import type { SceneItem, ViewContext } from '@renderer/utils/timelineEngine';
import type { DeckId, EditableLaneKey } from '@renderer/utils/types';
import { LABEL_W } from '@renderer/utils/timelineDraw';

// Tag the row-divider item so we can locate it in the composed scene.
vi.mock('@renderer/utils/timelineItems', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/utils/timelineItems')>();
  return {
    ...actual,
    rowDividersItem: () => ({
      __tag: 'dividers',
      bounds: () => ({ x: 0, y: 0, w: 0, h: 0 }),
      draw: () => {},
      hitTest: () => null
    })
  };
});

const { buildScene, buildOverlay } = await import('@renderer/composables/useTimelineScene');
type SceneInput = Parameters<typeof buildScene>[0];

const vc = {
  mixerId: 'classic-4band',
  laneOriginY: 16,
  scrollViewport: { top: 0, bottom: 1000 },
  view: { start: 0, duration: 1000 },
  trackW: 100,
  canvasW: 132,
  canvasH: 1000,
  msToX: (ms: number) => ms,
  xToMs: (x: number) => x
} as ViewContext;

function input(masterLane: EditableLaneKey = 'gain/gain'): SceneInput {
  return {
    vc,
    decks: ['A'] as DeckId[],
    clips: [],
    blocks: {},
    loadedSpans: [],
    deckLanes: {},
    masterLanes: { params: {} },
    deckJog: {},
    waveforms: new Map(),
    editMode: false,
    lanesFor: () => ['filter/value'],
    masterLanesFor: () => [masterLane],
    laneHeightFor: () => 64,
    waveformHeightFor: () => 80,
    openLaneFor: () => null,
    badgeAlphaFor: () => 0,
    menuOpenFor: () => false,
    resetPreview: null,
    accentFor: () => '#ffffff',
    laneLabel: (key: string) => key.toUpperCase(),
    deckLabel: (deck: string) => `DECK ${deck}`,
    badgeLabel: () => 'MUTE',
    audibleFor: () => true,
    soloFor: () => false,
    clipSelection: [],
    filterSelection: null
  };
}

describe('the master row', () => {
  function hitsAt(items: SceneItem[], x: number, y: number) {
    return items.map((item) => item.hitTest?.({ x, y }, vc) ?? null).filter((hit) => hit !== null);
  }

  const insideMasterRow = 20;

  it('opens the lane picker from its label column', () => {
    const { items } = buildScene(input());

    expect(hitsAt(items, 4, insideMasterRow)).toContainEqual(
      expect.objectContaining({ target: 'laneDropdown', deck: 'master' })
    );
  });

  it('reports the lane on display, not a fixed one', () => {
    const gain = buildScene(input('gain/gain'));
    const xfader = buildScene(input('xfader/position'));
    const trackX = LABEL_W + 10;

    expect(hitsAt(gain.items, trackX, insideMasterRow)).toContainEqual(
      expect.objectContaining({ target: 'lane', deck: 'master', part: 'gain/gain' })
    );
    expect(hitsAt(xfader.items, trackX, insideMasterRow)).toContainEqual(
      expect.objectContaining({ target: 'lane', deck: 'master', part: 'xfader/position' })
    );
  });
});

describe('the jog lane', () => {
  function jogInput(): SceneInput {
    return {
      ...input(),
      editMode: true,
      lanesFor: () => ['jog'],
      deckJog: {
        A: [
          { ms: 0, value: 0 },
          { ms: 500, value: 30 },
          { ms: 520, value: 0 }
        ]
      }
    };
  }

  it('reports a lane hit across its surface, so the shared draw gesture arms', () => {
    const { items, rows } = buildScene(jogInput());
    const lane = rows[0].lanes[0];
    const y = lane.top + lane.height / 2;

    const hits = items
      .map((item) => item.hitTest?.({ x: LABEL_W + 10, y }, vc) ?? null)
      .filter((hit) => hit !== null);

    const laneHit = hits.find((hit) => hit?.target === 'lane');
    expect(laneHit?.part).toBe('jog');
    expect(laneHit?.deck).toBe('A');
  });

  it('still opens the lane picker from the label column', () => {
    const { items, rows } = buildScene(jogInput());
    const lane = rows[0].lanes[0];

    const hits = items
      .map((item) => item.hitTest?.({ x: 4, y: lane.top + lane.height / 2 }, vc) ?? null)
      .filter((hit) => hit !== null);

    expect(hits).toContainEqual(expect.objectContaining({ target: 'laneDropdown', deck: 'A' }));
  });
});

describe('buildOverlay z-order', () => {
  it('draws row dividers after gesture overlays so previews never cover the divider', () => {
    const overlay: SceneItem = {
      bounds: () => ({ x: 0, y: 0, w: 1, h: 1 }),
      draw: () => {},
      hitTest: () => null
    };
    const items = buildOverlay({
      rows: [],
      playheadBottomY: 0,
      playheadMs: 0,
      durationMs: 1000,
      clips: [],
      decks: ['A'],
      accentFor: () => '#ffffff',
      overlays: [overlay]
    });

    const overlayIdx = items.indexOf(overlay);
    const dividerIdx = items.findIndex((it) => (it as { __tag?: string }).__tag === 'dividers');

    expect(overlayIdx).toBeGreaterThanOrEqual(0);
    expect(dividerIdx).toBeGreaterThan(overlayIdx);
  });
});

describe('the master row sizes like any other', () => {
  it('takes each lane height from storage and pushes the deck rows below the stack', () => {
    const stacked: SceneInput = {
      ...input(),
      masterLanesFor: () => ['gain/gain', 'xfader/position'],
      laneHeightFor: () => 70
    };

    const { rows } = buildScene(stacked);

    expect(rows[0].top).toBe(16 + 70 * 2);
  });

  it('offers a separator under each master lane, so either can be dragged', () => {
    const stacked: SceneInput = {
      ...input(),
      masterLanesFor: () => ['gain/gain', 'xfader/position'],
      laneHeightFor: () => 70
    };

    const { items } = buildScene(stacked);
    const separatorAt = (y: number) =>
      items
        .map((item) => item.hitTest?.({ x: 200, y }, vc) ?? null)
        .find((hit) => hit?.target === 'laneSeparator');

    expect(separatorAt(16 + 70)?.deck).toBe('master');
    expect(separatorAt(16 + 70)?.data).toBe('gain/gain');
    expect(separatorAt(16 + 140)?.data).toBe('xfader/position');
  });
});
