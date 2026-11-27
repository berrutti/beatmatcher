export const TRACK_ROW_HEIGHT = 32;
const TRACK_ROW_BUFFER = 6;

export type RowWindow = {
  start: number;
  end: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
};

export function visibleRowWindow(
  total: number,
  scrollTop: number,
  headerHeight: number,
  viewportHeight: number
): RowWindow {
  const scrollWithinRows = Math.max(0, scrollTop - headerHeight);
  const firstVisible = Math.floor(scrollWithinRows / TRACK_ROW_HEIGHT);
  const visibleRowCount = Math.ceil(viewportHeight / TRACK_ROW_HEIGHT);
  const start = Math.max(0, firstVisible - TRACK_ROW_BUFFER);
  const end = Math.min(total, firstVisible + visibleRowCount + TRACK_ROW_BUFFER);
  return {
    start,
    end,
    topSpacerHeight: start * TRACK_ROW_HEIGHT,
    bottomSpacerHeight: (total - end) * TRACK_ROW_HEIGHT
  };
}
