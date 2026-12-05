import { describe, it, expect } from 'vitest';
import { formatLaneValue, laneSpecFor } from '@renderer/utils/sessionEditOps';

const MIXER = 'classic-4band';

describe('a gesture readout', () => {
  it('reads the pitch lane as a deviation', () => {
    expect(formatLaneValue(laneSpecFor('rate', MIXER), 1.02)).toBe('+2.0%');
  });

  it('reads the resonance as a Q, not as a pitch', () => {
    expect(formatLaneValue(laneSpecFor('filter/resonance', MIXER), 2)).toBe('Q 2.00');
  });

  it('reads the tail in milliseconds, then in seconds', () => {
    const tail = laneSpecFor('reverb/tail', MIXER);
    expect(formatLaneValue(tail, 400)).toBe('400 ms');
    expect(formatLaneValue(tail, 6000)).toBe('6.0 s');
  });
});
