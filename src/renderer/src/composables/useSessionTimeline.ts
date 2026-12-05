import { computed, type Ref } from 'vue';
import type { ParsedSession } from '@renderer/stores/session';
import { blocksForDeck, buildTimeline } from '@renderer/utils/sessionCore';
import { DECK_ORDER } from '@renderer/utils/timelineDraw';
import { PITCH_RANGE_OPTIONS } from '@renderer/stores/settings';
import type {
  Clip,
  LoadedSpan,
  LanePoint,
  DeckLanes,
  MasterLanes,
  TransportBlock
} from '@renderer/utils/types';

function defaultNameForPath(path: string): string {
  return (
    path
      .split('/')
      .pop()
      ?.replace(/\.[^.]+$/, '') ?? path
  );
}

export function useSessionTimeline(
  session: Ref<ParsedSession | null>,
  nameForPath: (path: string) => string = defaultNameForPath,
  gridForPath: (path: string) => { bpm: number; beatOffsetSec: number } | null = () => null
) {
  const built = computed<{
    clips: Clip[];
    loadedSpans: LoadedSpan[];
    deckLanes: Record<string, DeckLanes>;
    masterLanes: MasterLanes;
    deckJog: Record<string, LanePoint[]>;
  }>(() => {
    if (!session.value) {
      return {
        clips: [],
        loadedSpans: [],
        deckLanes: {},
        masterLanes: { params: {} },
        deckJog: {}
      };
    }
    return buildTimeline(
      session.value.events,
      session.value.durationMs,
      PITCH_RANGE_OPTIONS,
      session.value.mixerId,
      nameForPath,
      gridForPath
    );
  });

  const clips = computed(() => built.value.clips);
  const loadedSpans = computed(() => built.value.loadedSpans);
  const deckLanes = computed(() => built.value.deckLanes);
  const masterLanes = computed(() => built.value.masterLanes);
  const deckJog = computed(() => built.value.deckJog);
  // Once per edit, because hit tests run on every pointer move.
  const blocks = computed<Record<string, TransportBlock[]>>(() =>
    Object.fromEntries(DECK_ORDER.map((deck) => [deck, blocksForDeck(built.value.clips, deck)]))
  );

  return { clips, loadedSpans, deckLanes, masterLanes, deckJog, blocks };
}
