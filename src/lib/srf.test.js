import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { expandUgc, parseSrf, parseSurfHeight, srfForZone } from './srf.js';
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
    expect(z.periods.map((p) => p.name)).toEqual(['This afternoon through friday', 'Saturday']);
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
