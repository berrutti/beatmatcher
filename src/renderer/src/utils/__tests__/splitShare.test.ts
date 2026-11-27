import { describe, it, expect } from 'vitest';
import { lowerPaneShare } from '../splitShare';

const TOP = 100;
const HEIGHT = 400;
const MIN_UPPER = 60;
const MIN_LOWER = 90;

function shareAt(pointerY: number): number {
  return lowerPaneShare(pointerY, TOP, HEIGHT, MIN_UPPER, MIN_LOWER);
}

describe('lowerPaneShare', () => {
  it('gives the lower pane everything below the divider', () => {
    expect(shareAt(TOP + HEIGHT / 2)).toBe(0.5);
    expect(shareAt(TOP + HEIGHT / 4)).toBe(0.75);
  });

  it('leaves the upper pane its minimum when dragged to the top', () => {
    expect(shareAt(TOP - 500)).toBe((HEIGHT - MIN_UPPER) / HEIGHT);
  });

  it('leaves the lower pane its minimum when dragged to the bottom', () => {
    expect(shareAt(TOP + HEIGHT + 500)).toBe(MIN_LOWER / HEIGHT);
  });

  it('stays a share when the split is shorter than both minimums', () => {
    const share = lowerPaneShare(TOP, TOP, 100, MIN_UPPER, MIN_LOWER);
    expect(share).toBeGreaterThanOrEqual(0);
    expect(share).toBeLessThanOrEqual(1);
  });

  it('splits evenly when there is nothing to measure', () => {
    expect(lowerPaneShare(TOP, TOP, 0, MIN_UPPER, MIN_LOWER)).toBe(0.5);
  });
});
