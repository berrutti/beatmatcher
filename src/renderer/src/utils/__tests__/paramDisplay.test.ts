import { describe, it, expect } from 'vitest';
import { formatGainDb, formatSeconds } from '../paramDisplay';

describe('formatGainDb', () => {
  it('reads full gain as 0 dB', () => {
    expect(formatGainDb(1)).toBe('0.0 dB');
  });

  it('reads the -2 dB master default as -2.0 dB', () => {
    expect(formatGainDb(0.7943)).toBe('-2.0 dB');
  });

  it('reads half gain as -6 dB', () => {
    expect(formatGainDb(0.5)).toBe('-6.0 dB');
  });

  it('reads silence as minus infinity', () => {
    expect(formatGainDb(0)).toBe('-∞ dB');
  });

  it('never shows a negative zero just under full gain', () => {
    expect(formatGainDb(0.999)).toBe('0.0 dB');
  });
});

describe('formatSeconds', () => {
  it('drops the leading zero below a second', () => {
    expect(formatSeconds(100)).toBe('.1');
  });

  it('shows whole seconds without a decimal', () => {
    expect(formatSeconds(10_000)).toBe('10');
  });
});
