import type { SceneItem, ViewContext } from '@renderer/utils/timelineEngine';
import {
  TrackWaveform,
  waveColumns,
  type MasterSublane,
  type RowLayout,
  type WaveColumns
} from '@renderer/utils/timelineDraw';
import {
  computeRowLayout,
  stackLanes,
  selectionSpansFor,
  type ClipSelectionRef
} from '@renderer/utils/timelineLayout';
import {
  tickRowItem,
  deckChromeItem,
  clipBandItem,
  jogLaneItem,
  laneSurfaceItem,
  filterRegionItem,
  filterSelectionItem,
  laneSeparatorItem,
  waveformSeparatorItem,
  masterChromeItem,
  masterLaneItem,
  rowDividersItem,
  playheadItem,
  overviewItem,
  frameGuttersItem
} from '@renderer/utils/timelineItems';
import { FILTER_VALUE } from '@renderer/utils/sessionCore';
import { MASTER_ROW_ID, type DeckId } from '@renderer/utils/types';
import type {
  Clip,
  LoadedSpan,
  DeckLanes,
  MasterLanes,
  EditableLaneKey,
  LanePoint,
  TransportBlock
} from '@renderer/utils/types';

export type SceneInput = {
  vc: ViewContext;
  decks: readonly DeckId[];
  clips: Clip[];
  blocks: Record<string, TransportBlock[]>;
  loadedSpans: LoadedSpan[];
  deckLanes: Record<string, DeckLanes>;
  masterLanes: MasterLanes;
  deckJog: Record<string, LanePoint[]>;
  waveforms: Map<string, TrackWaveform>;
  editMode: boolean;
  lanesFor: (deck: string) => EditableLaneKey[];
  masterLanesFor: () => EditableLaneKey[];
  laneHeightFor: (deck: string, key: EditableLaneKey) => number;
  waveformHeightFor: (deck: string) => number;
  openLaneFor: (deck: string) => EditableLaneKey | null;
  badgeAlphaFor: (deck: string) => number;
  menuOpenFor: (deck: string) => boolean;
  // The span a "reset this move" would clear, shown while its menu is open.
  resetPreview: { deck: string; lane: EditableLaneKey; startMs: number; endMs: number } | null;
  accentFor: (deck: string) => string;
  // Named by the locale, so the timeline never spells a lane or a deck out itself.
  laneLabel: (key: EditableLaneKey) => string;
  deckLabel: (deck: string) => string;
  badgeLabel: (deck: string) => string;
  audibleFor: (deck: string) => boolean;
  soloFor: (deck: string) => boolean;
  clipSelection: ClipSelectionRef[];
  filterSelection: { deck: string; startMs: number; endMs: number } | null;
};

export type SceneResult = {
  items: SceneItem[];
  rows: RowLayout[];
  contentHeight: number;
  playheadBottomY: number;
};

export type OverlayInput = {
  rows: RowLayout[];
  playheadBottomY: number;
  playheadMs: number;
  durationMs: number;
  clips: Clip[];
  decks: readonly DeckId[];
  accentFor: (deck: string) => string;
  overlays: SceneItem[];
};

function resetHighlight(
  preview: SceneInput['resetPreview'],
  deck: string,
  lane: EditableLaneKey
): { lane: EditableLaneKey; startMs: number; endMs: number } | null {
  if (!preview || preview.deck !== deck || preview.lane !== lane) return null;
  return { lane, startMs: preview.startMs, endMs: preview.endMs };
}

export function buildScene(input: SceneInput): SceneResult {
  const { vc, decks } = input;
  const deckSpecs = decks.map((deckId) => ({
    deckId,
    waveformHeight: input.waveformHeightFor(deckId),
    laneHeights: input.editMode
      ? input.lanesFor(deckId).map((key) => ({ key, height: input.laneHeightFor(deckId, key) }))
      : []
  }));
  // The master lanes sit at the top, directly below the time ruler and above
  // every deck row. The deck rows begin below them.
  const masterTop = vc.laneOriginY;
  const masterSublanes: MasterSublane[] = stackLanes(
    masterTop,
    input.masterLanesFor().map((key) => ({ key, height: input.laneHeightFor(MASTER_ROW_ID, key) }))
  );
  const masterHeight = masterSublanes.reduce((total, lane) => total + lane.height, 0);
  const rows = computeRowLayout(deckSpecs, masterTop + masterHeight);

  const items: SceneItem[] = [];

  items.push(
    masterChromeItem(
      masterTop,
      masterHeight,
      masterSublanes,
      input.laneLabel,
      input.openLaneFor(MASTER_ROW_ID)
    )
  );
  for (const lane of masterSublanes) {
    items.push(
      masterLaneItem(
        lane,
        input.masterLanes,
        resetHighlight(input.resetPreview, MASTER_ROW_ID, lane.key)
      )
    );
    items.push(laneSeparatorItem(lane, MASTER_ROW_ID));
  }

  rows.forEach((row) => {
    const deck = row.deckId;
    items.push(
      deckChromeItem(row, {
        accent: input.accentFor(deck),
        audible: input.audibleFor(deck),
        solo: input.soloFor(deck),
        deckLabel: input.deckLabel(deck),
        badgeLabel: input.badgeLabel(deck),
        laneLabel: input.laneLabel,
        badgeAlpha: input.badgeAlphaFor(deck),
        openLane: input.openLaneFor(deck),
        menuOpen: input.menuOpenFor(deck)
      })
    );
    const deckClips = input.clips.filter((clip) => clip.deck === deck);
    // Sampled once a frame, for the waveform row and every lane under it.
    const clipWaves = new Map(
      deckClips.map((clip): [Clip, WaveColumns] => [
        clip,
        waveColumns(clip, input.waveforms.get(clip.trackPath), vc.msToX, vc.canvasW)
      ])
    );
    items.push(
      clipBandItem(
        row,
        input.clips,
        input.blocks[deck] ?? [],
        input.loadedSpans,
        clipWaves,
        input.accentFor(deck),
        input.audibleFor(deck),
        input.editMode ? selectionSpansFor(input.clipSelection, deck) : []
      )
    );
    for (const lane of row.lanes) {
      if (lane.key === 'jog') {
        items.push(
          jogLaneItem(
            lane,
            deck,
            input.deckJog[deck] ?? [],
            deckClips,
            clipWaves,
            input.accentFor(deck)
          )
        );
      } else {
        items.push(
          laneSurfaceItem(
            lane,
            deck,
            input.deckLanes[deck],
            deckClips,
            clipWaves,
            input.accentFor(deck),
            resetHighlight(input.resetPreview, deck, lane.key)
          )
        );
      }
      if (lane.key === FILTER_VALUE) {
        for (const span of input.deckLanes[deck]?.filterActive ?? []) {
          items.push(filterRegionItem(lane, deck, span));
        }
        const sel = input.filterSelection;
        if (sel && sel.deck === deck) {
          items.push(filterSelectionItem(lane, sel.startMs, sel.endMs));
        }
      }
      // One per lane, so a drag grows the lane it is on rather than the stack.
      items.push(laneSeparatorItem(lane, deck));
    }
    if (row.lanes.length > 0) items.push(waveformSeparatorItem(row, deck));
  });

  const lastRow = rows[rows.length - 1];
  const contentBottom = lastRow ? lastRow.top + lastRow.height : masterTop + masterHeight;
  const playheadBottomY = Math.min(contentBottom, vc.scrollViewport.bottom);

  const contentHeight = rows.reduce((sum, row) => sum + row.height, 0) + masterHeight;

  return { items, rows, contentHeight, playheadBottomY };
}

// Everything from the playhead up, redrawn alone while the playhead or a gesture moves. What
// sits above the playhead is cheap.
export function buildOverlay(input: OverlayInput): SceneItem[] {
  return [
    playheadItem(input.playheadMs, input.playheadBottomY),
    ...input.overlays,
    rowDividersItem(input.rows),
    overviewItem(
      input.durationMs || 1,
      input.clips,
      input.playheadMs,
      Object.fromEntries(input.decks.map((id) => [id, input.accentFor(id)]))
    ),
    frameGuttersItem(),
    // Drawn last so vertical scroll never paints over the ruler.
    tickRowItem()
  ];
}
