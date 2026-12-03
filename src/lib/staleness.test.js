import { describe, expect, it } from 'vitest';
import { STALE_THRESHOLD_MIN, evaluateStaleness } from './staleness.js';

// Moved verbatim from the retired radar.test.js alongside evaluateStaleness.

const NOW = Date.parse('2026-08-11T12:00:00Z');

describe('evaluateStaleness — network-level age', () => {
  it('passes a fresh frame', () => {
    const v = evaluateStaleness({ newestTime: NOW - 4 * 60_000, now: NOW });
    expect(v.level).toBe('fresh');
    expect(Math.round(v.ageMin)).toBe(4);
  });

  it('flags a frame past the threshold and says how old', () => {
    const v = evaluateStaleness({ newestTime: NOW - 40 * 60_000, now: NOW });
    expect(v.level).toBe('stale');
    expect(v.message).toMatch(/40 min old/);
  });

  it('treats the threshold as exclusive at the boundary', () => {
    expect(evaluateStaleness({ newestTime: NOW - STALE_THRESHOLD_MIN * 60_000, now: NOW }).level)
      .toBe('fresh');
    expect(evaluateStaleness({ newestTime: NOW - (STALE_THRESHOLD_MIN + 1) * 60_000, now: NOW }).level)
      .toBe('stale');
  });

  it('reports unknown rather than inventing an age when there is no frame', () => {
    expect(evaluateStaleness({ newestTime: null, now: NOW }).level).toBe('unknown');
  });

  it('calls a future frame clock skew, not extra-fresh', () => {
    // A negative age must never read as the freshest possible data.
    const v = evaluateStaleness({ newestTime: NOW + 10 * 60_000, now: NOW });
    expect(v.level).toBe('unknown');
    expect(v.message).toMatch(/clock/i);
  });
});
