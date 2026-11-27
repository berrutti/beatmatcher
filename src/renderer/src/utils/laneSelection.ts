import { FILTER_VALUE, paramKey } from '@renderer/utils/sessionCore';
import type { EditableLaneKey } from '@renderer/utils/types';

export const DEFAULT_DECK_LANES: EditableLaneKey[] = [FILTER_VALUE];
export const DEFAULT_MASTER_LANES: EditableLaneKey[] = [paramKey('gain', 'gain')];

// Canonical order, so a stack reads the same however its lanes were switched on.
function inCanonicalOrder(
  all: readonly EditableLaneKey[],
  lanes: EditableLaneKey[]
): EditableLaneKey[] {
  return all.filter((key) => lanes.includes(key));
}

// A row with no lanes has no way back: its label column would offer a picker with
// nothing ticked and no lane to click on.
export function toggleLane(
  all: readonly EditableLaneKey[],
  current: readonly EditableLaneKey[],
  lane: EditableLaneKey
): EditableLaneKey[] {
  const without = current.filter((key) => key !== lane);
  if (without.length === current.length) return inCanonicalOrder(all, [...current, lane]);
  return without.length === 0 ? [...current] : without;
}

// Reads what a row had. A version that could only show one lane stored a bare key,
// so that shape is ported rather than discarded.
function lanesFrom(
  all: readonly EditableLaneKey[],
  stored: unknown,
  fallback: readonly EditableLaneKey[]
): EditableLaneKey[] {
  const isKey = (value: unknown): value is EditableLaneKey =>
    typeof value === 'string' && all.some((key) => key === value);
  if (stored === undefined) return [...fallback];
  if (isKey(stored)) return [stored];
  if (!Array.isArray(stored)) return [...fallback];
  const kept = inCanonicalOrder(all, stored.filter(isKey));
  return kept.length === 0 ? [...fallback] : kept;
}

// A lane the session's mixer lacks is hidden rather than dropped from the stored choice, so it
// returns in a session whose mixer has it.
export function lanesOnMixer(
  lanes: readonly EditableLaneKey[],
  exists: (lane: EditableLaneKey) => boolean,
  fallback: readonly EditableLaneKey[]
): EditableLaneKey[] {
  const kept = lanes.filter(exists);
  return kept.length === 0 ? fallback.filter(exists) : kept;
}

export function lanesForDeck(
  all: readonly EditableLaneKey[],
  stored: Record<string, unknown>,
  deck: string
): EditableLaneKey[] {
  return lanesFrom(all, stored[deck], DEFAULT_DECK_LANES);
}

export function lanesForMaster(
  all: readonly EditableLaneKey[],
  stored: unknown
): EditableLaneKey[] {
  return lanesFrom(all, stored, DEFAULT_MASTER_LANES);
}
