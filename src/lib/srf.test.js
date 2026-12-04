import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { expandUgc, officialPeak, parseIssued, parseSrf, parseSurfHeight, srfForZone, srfPeriodWindow } from './srf.js';
import { SURF_SPOTS } from './surfSpots.js';

const fx = (n) => readFileSync(new URL(`./__fixtures__/2026-12-03/${n}`, import.meta.url), 'utf8');
const LOX = parseSrf(fx('srf-lox.txt'));
const SGX = parseSrf(fx('srf-sgx.txt'));

describe('UGC expansion', () => {
  it('bare numbers inherit the prefix, ranges expand, expiry ends the list', () => {
    expect(expandUgc('CAZ362-364-041400-')).toEqual(['CAZ362', 'CAZ364']);
    expect(expandUgc('CAZ043-041115-')).toEqual(['CAZ043']);
    expect(expandUgc('CAZ087>090-ORZ001-041400-')).toEqual(['CAZ087', 'CAZ088', 'CAZ089', 'CAZ090', 'ORZ001']);
  });
});

describe('SRF product parse (real LOX + SGX, 2026-12-03)', () => {
  it('finds every segment and its zones', () => {
    expect(LOX.segments.map((s) => s.zones)).toEqual([['CAZ362', 'CAZ364'], ['CAZ354'], ['CAZ349', 'CAZ350'], ['CAZ340', 'CAZ346']]);
    expect(SGX.segments.map((s) => s.zones)).toEqual([['CAZ552'], ['CAZ043']]);
    expect(LOX.issued).toBe('1232 PM PST Thu Dec 3 2026');
  });

  it('LA County / Malibu: 3 to 5 feet, sets to 6, both periods', () => {
    const z = srfForZone(LOX, 'CAZ364');
    expect(z.found).toBe(true);
    expect(z.names).toEqual(['Malibu Coast', 'Los Angeles County Beaches']);
    expect(z.headlines).toContain('HIGH RIP CURRENT RISK');
    expect(z.periods.map((p) => p.name)).toEqual(['This afternoon through Friday', 'Saturday']);
    expect(z.periods[0].height).toEqual({ lo: 3, hi: 5, setsFt: 6, trend: null });
    expect(srfForZone(LOX, 'CAZ362').periods[1].height.hi).toBe(5);
  });

  it('Ventura: wrapped continuation text, building trend', () => {
    const p = srfForZone(LOX, 'CAZ354').periods[0];
    expect(p.text).toBe('2 to 4 feet, building to 4 to 7 feet with local sets to 9 feet tonight and Friday.');
    expect(p.height).toEqual({ lo: 2, hi: 4, setsFt: 9, trend: { verb: 'building', lo: 4, hi: 7 } });
  });

  it('San Diego County: 3 to 6, then 4 to 7; indented tide sub-fields do not leak in', () => {
    const z = srfForZone(SGX, 'CAZ043');
    expect(z.periods[0].height).toEqual({ lo: 3, hi: 6, setsFt: 7, trend: null });
    expect(z.periods[1].height).toEqual({ lo: 4, hi: 7, setsFt: null, trend: null });
    expect(z.periods[0].text).toBe('3 to 6 feet. Sets to 7 feet.');
  });

  it('every registry spot resolves to a zone in its office product', () => {
    for (const s of SURF_SPOTS) {
      const z = srfForZone(s.srf.office === 'LOX' ? LOX : SGX, s.srf.zone);
      expect(z.found, s.id).toBe(true);
      expect(z.names, s.id).toContain(s.srf.zoneName);
    }
  });
});

describe('fail-safe', () => {
  it('a zone not in the product is not found (never a number)', () => {
    expect(srfForZone(LOX, 'CAZ999')).toEqual({ found: false });
    expect(srfForZone(null, 'CAZ043')).toEqual({ found: false });
    expect(parseSrf('garbage\n$$').segments).toEqual([]);
  });
  it('surf text that does not START with a height yields null', () => {
    expect(parseSurfHeight('Variable, see below')).toBeNull();
    expect(parseSurfHeight('Malibu......3 to 5 feet')).toBeNull();
    expect(parseSurfHeight('')).toBeNull();
    expect(parseSurfHeight('5 to 3 feet')).toBeNull();
  });
  it('other recognised shapes', () => {
    expect(parseSurfHeight('1 foot or less.')).toEqual({ lo: 0, hi: 1, setsFt: null, trend: null });
    expect(parseSurfHeight('Around 2 feet.')).toMatchObject({ lo: 2, hi: 2 });
    expect(parseSurfHeight('Flat.')).toMatchObject({ lo: 0, hi: 0 });
  });
});

describe('period windows (rebuilt from the name + issue time, product-local zone)', () => {
  const PST = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h + 8, mi); // PST wall clock → UTC ms
  it('parses the issued line, PST and PDT', () => {
    expect(parseIssued('1232 PM PST Thu Dec 3 2026')).toEqual({ t: PST(2026, 12, 3, 12, 32), offsetH: -8 });
    expect(parseIssued('114 PM PST Thu Dec 3 2026').t).toBe(PST(2026, 12, 3, 13, 14));
    expect(parseIssued('1200 AM PDT Mon Jul 6 2026')).toEqual({ t: Date.UTC(2026, 6, 6, 7), offsetH: -7 });
    expect(parseIssued('garbage')).toBeNull();
  });
  it('LOX 2026-12-03: "This afternoon through Friday" = issue → Sat 00:00; "Saturday" = all Saturday', () => {
    const z = srfForZone(LOX, 'CAZ364');
    expect(z.zones).toEqual(['CAZ362', 'CAZ364']);
    expect(z.periods[0].window).toEqual({ start: PST(2026, 12, 3, 12, 32), end: PST(2026, 12, 5, 0) });
    expect(z.periods[1].window).toEqual({ start: PST(2026, 12, 5, 0), end: PST(2026, 12, 6, 0) });
  });
  it('the API issuanceTime overrides the issued line, the zone still comes from it', () => {
    const t = PST(2026, 12, 3, 12, 40);
    expect(srfForZone(LOX, 'CAZ354', { issuedAt: t }).periods[0].window.start).toBe(t);
  });
  it('today / tonight / weekday night / unknown names', () => {
    const iss = PST(2026, 12, 3, 4, 0); // Thu 4 AM
    expect(srfPeriodWindow('TODAY', iss, -8)).toEqual({ start: iss, end: PST(2026, 12, 3, 18) });
    expect(srfPeriodWindow('TONIGHT', iss, -8)).toEqual({ start: PST(2026, 12, 3, 18), end: PST(2026, 12, 4, 6) });
    expect(srfPeriodWindow('FRIDAY NIGHT', iss, -8)).toEqual({ start: PST(2026, 12, 4, 18), end: PST(2026, 12, 5, 6) });
    expect(srfPeriodWindow('THURSDAY', iss, -8)).toEqual({ start: iss, end: PST(2026, 12, 4, 0) }); // issue day counts
    expect(srfPeriodWindow('WEDNESDAY', iss, -8).start).toBe(PST(2026, 12, 9, 0)); // next week
    expect(srfPeriodWindow('EXTENDED OUTLOOK', iss, -8)).toBeNull();
    expect(srfPeriodWindow('TODAY', NaN, -8)).toBeNull();
  });
  it('officialPeak: a building trend’s target is the peak; subsiding keeps the main range', () => {
    expect(officialPeak({ lo: 2, hi: 4, trend: { verb: 'building', lo: 4, hi: 7 } })).toEqual({ lo: 4, hi: 7 });
    expect(officialPeak({ lo: 4, hi: 6, trend: { verb: 'subsiding', lo: 2, hi: 4 } })).toEqual({ lo: 4, hi: 6 });
    expect(officialPeak({ lo: 3, hi: 5, trend: null })).toEqual({ lo: 3, hi: 5 });
    expect(officialPeak(null)).toBeNull();
  });
});
