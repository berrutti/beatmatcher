export function lowerPaneShare(
  pointerY: number,
  top: number,
  height: number,
  minUpperPx: number,
  minLowerPx: number
): number {
  if (height <= 0) return 0.5;
  const lowerPx = Math.min(Math.max(top + height - pointerY, minLowerPx), height - minUpperPx);
  return Math.min(Math.max(lowerPx / height, 0), 1);
}
