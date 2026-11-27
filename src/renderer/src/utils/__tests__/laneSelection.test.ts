import { describe, it, expect } from 'vitest';
import {
  toggleLane,
  lanesForDeck,
  lanesForMaster,
  lanesOnMixer,
  DEFAULT_DECK_LANES,
  DEFAULT_MASTER_LANES
} from '@renderer/utils/laneSelection';
import { knownLaneKeys, laneKeys } from '@renderer/utils/sessionCore';
import type { EditableLaneKey } from '@renderer/utils/types';

const DECK_LANES = laneKeys('classic-4band', 'deck');
const MASTER_LANES = laneKeys('classic-4band', 'master');

describe('toggleLane', () => {
  it('adds a lane that was not selected', () => {
    expect(toggleLane(DECK_LANES, ['filter/value'], 'eq/low')).toEqual(['eq/low', 'filter/value']);
  });

  it('removes a lane that was', () => {
    expect(toggleLane(DECK_LANES, ['eq/low', 'filter/value'], 'filter/value')).toEqual(['eq/low']);
  });

  it('stacks lanes in a canonical order however they were toggled', () => {
    const byOneOrder = toggleLane(
      DECK_LANES,
      toggleLane(DECK_LANES, ['jog'], 'fader/gain'),
      'eq/highMid'
    );
    const byAnother = toggleLane(
      DECK_LANES,
      toggleLane(DECK_LANES, ['eq/highMid'], 'jog'),
      'fader/gain'
    );

    expect(byOneOrder).toEqual(byAnother);
    expect(byOneOrder).toEqual(['eq/highMid', 'fader/gain', 'jog']);
  });

  it('refuses to turn off the last lane, so a row always has one to click on', () => {
    expect(toggleLane(DECK_LANES, ['filter/value'], 'filter/value')).toEqual(['filter/value']);
    expect(toggleLane(MASTER_LANES, ['xfader/position'], 'xfader/position')).toEqual([
      'xfader/position'
    ]);
  });

  it('returns a new array, so the caller can compare by reference', () => {
    const current = ['filter/value'];
    expect(toggleLane(DECK_LANES, current, 'eq/low')).not.toBe(current);
    expect(toggleLane(DECK_LANES, current, 'filter/value')).not.toBe(current);
  });
});

describe('lanesForDeck', () => {
  it('reads a lane list stored by this version', () => {
    expect(lanesForDeck(DECK_LANES, { A: ['fader/gain', 'jog'] }, 'A')).toEqual([
      'fader/gain',
      'jog'
    ]);
  });

  it('ports a single lane stored before lanes could stack', () => {
    expect(lanesForDeck(DECK_LANES, { A: 'filter/value' }, 'A')).toEqual(['filter/value']);
  });

  it('falls back to the default for a deck with no entry', () => {
    expect(lanesForDeck(DECK_LANES, {}, 'A')).toEqual(DEFAULT_DECK_LANES);
  });

  it('restores the default for a deck stored empty by an older version', () => {
    expect(lanesForDeck(DECK_LANES, { A: [] }, 'A')).toEqual(DEFAULT_DECK_LANES);
  });

  it('drops a stored key that is no longer a lane', () => {
    expect(lanesForDeck(DECK_LANES, { A: ['fader/gain', 'nonsense'] }, 'A')).toEqual([
      'fader/gain'
    ]);
  });
});

describe('lanesForMaster', () => {
  it('ports the single lane stored before the master row could stack', () => {
    expect(lanesForMaster(MASTER_LANES, 'xfader/position')).toEqual(['xfader/position']);
  });

  it('falls back to the default when nothing is stored', () => {
    expect(lanesForMaster(MASTER_LANES, undefined)).toEqual(DEFAULT_MASTER_LANES);
  });

  it('never offers a deck lane on the master row', () => {
    expect(lanesForMaster(MASTER_LANES, ['filter/value', 'xfader/position'])).toEqual([
      'xfader/position'
    ]);
  });
});

describe('lanesOnMixer', () => {
  function existsOn(mixerId: string): (lane: EditableLaneKey) => boolean {
    return (lane) => laneKeys(mixerId, 'deck').includes(lane);
  }

  it('offers no low-mid lane on the three-band mixer', () => {
    expect(lanesOnMixer(DECK_LANES, existsOn('classic-3band'), DEFAULT_DECK_LANES)).toEqual(
      DECK_LANES.filter((lane) => lane !== 'eq/lowMid')
    );
  });

  it('falls back to the default when every chosen lane is missing', () => {
    expect(lanesOnMixer(['eq/lowMid'], existsOn('classic-3band'), DEFAULT_DECK_LANES)).toEqual(
      DEFAULT_DECK_LANES
    );
  });

  it('keeps a lane the three-band lacks in a choice read on the three-band', () => {
    const known = knownLaneKeys('classic-3band', 'deck');
    expect(lanesForDeck(known, { A: ['eq/lowMid', 'filter/value'] }, 'A')).toContain('eq/lowMid');
  });
});
