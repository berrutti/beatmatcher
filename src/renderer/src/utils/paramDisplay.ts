export function formatDurationMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function formatSeconds(ms: number): string {
  return `${ms / 1000}`.replace(/^0\./, '.');
}

export function formatGainDb(gain: number): string {
  if (gain <= 0) return '-∞ dB';
  const db = 20 * Math.log10(gain);
  return `${db > -0.05 ? '0.0' : db.toFixed(1)} dB`;
}

export function formatQ(q: number): string {
  return `Q ${q.toFixed(2)}`;
}
