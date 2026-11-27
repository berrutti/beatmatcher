import { describe, it, expect } from 'vitest';
import { visibleRowWindow, TRACK_ROW_HEIGHT } from '../rowWindow';

const HEADER = 22;
const VIEWPORT = 10 * TRACK_ROW_HEIGHT;

describe('visibleRowWindow', () => {
  it('builds only the rows on screen plus a few either side', () => {
    const rows = visibleRowWindow(10_000, HEADER + 500 * TRACK_ROW_HEIGHT, HEADER, VIEWPORT);
    expect(rows.start).toBeLessThanOrEqual(500);
    expect(rows.end).toBeGreaterThanOrEqual(510);
    expect(rows.end - rows.start).toBeLessThan(30);
  });

  it('keeps the scroll height of every row it leaves out', () => {
    const total = 10_000;
    const rows = visibleRowWindow(total, HEADER + 500 * TRACK_ROW_HEIGHT, HEADER, VIEWPORT);
    const built = (rows.end - rows.start) * TRACK_ROW_HEIGHT;
    expect(rows.topSpacerHeight + built + rows.bottomSpacerHeight).toBe(total * TRACK_ROW_HEIGHT);
  });

  it('never runs past either end of the list', () => {
    const top = visibleRowWindow(3, 0, HEADER, VIEWPORT);
    expect(top).toEqual({ start: 0, end: 3, topSpacerHeight: 0, bottomSpacerHeight: 0 });
  });
});
