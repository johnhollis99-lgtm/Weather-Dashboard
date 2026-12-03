import { describe, expect, it } from 'vitest';
import { elevationQualifier, parseAlert, parseAlerts, segments, tierFromEvent, tierFromVtec } from './alerts.js';
import tahoeAlerts from './__fixtures__/2026-12-03/south-lake-tahoe-alerts.json';

// The same shape src/api/nws.js getActiveAlerts() produces.
const fromFeature = (f) => ({
  id: f.id,
  event: f.properties.event,
  severity: f.properties.severity,
  headline: f.properties.headline,
  nwsHeadline: f.properties.parameters?.NWSheadline?.[0] ?? null,
  vtec: f.properties.parameters?.VTEC ?? [],
  description: f.properties.description,
  onset: f.properties.onset,
  ends: f.properties.ends,
  expires: f.properties.expires,
  areaDesc: f.properties.areaDesc,
});

describe('tier parsing', () => {
  it('reads the VTEC significance letter', () => {
    expect(tierFromVtec(['/O.CON.KREV.WW.Y.0014.000000T0000Z-261204T1200Z/'])).toBe('advisory');
    expect(tierFromVtec('/O.NEW.KREV.WS.W.0003.261204T0000Z-261205T1800Z/')).toBe('warning');
    expect(tierFromVtec('/O.NEW.KSTO.WS.A.0002.261205T0000Z-261206T1800Z/')).toBe('watch');
    expect(tierFromVtec(['garbage'])).toBeNull();
    expect(tierFromVtec(undefined)).toBeNull();
  });

  it('reads the event name', () => {
    expect(tierFromEvent('Winter Storm Warning')).toBe('warning');
    expect(tierFromEvent('Wind Advisory')).toBe('advisory');
    expect(tierFromEvent('Special Weather Statement')).toBe('statement');
    expect(tierFromEvent('Blue Alert')).toBeNull();
  });
});

describe('fail safe — never suppress, escalate when unsure', () => {
  it('ranks an unrecognised alert WITH warnings and keeps it', () => {
    const p = parseAlert({ event: 'Blue Alert', severity: 'Unknown' });
    expect(p.tier).toBe('unknown');
    expect(p.rank).toBe(0);
    expect(p.ambiguous).toBe(true);
  });

  it('takes the HIGHER tier when the event name and VTEC disagree', () => {
    const p = parseAlert({ event: 'Winter Weather Advisory', vtec: ['/O.UPG.KREV.WS.W.0003.261204T0000Z-261205T1800Z/'] });
    expect(p.tier).toBe('warning');
    expect(p.reasons[0]).toMatch(/advisory.*warning/);
  });

  it('escalates an Extreme-severity advisory to the warning row', () => {
    expect(parseAlert({ event: 'Wind Advisory', severity: 'Extreme' }).tier).toBe('warning');
  });

  it('returns every alert it is given — malformed, expired and low-tier included', () => {
    const input = [
      { event: 'Special Weather Statement' },
      {},
      null,
      { event: 'Winter Storm Warning', expires: '2000-01-01T00:00:00Z' },
      { event: 'Frost Advisory' },
    ];
    const out = parseAlerts(input);
    expect(out).toHaveLength(input.length);
    expect(out[0].tier).toMatch(/warning|unknown/);
    expect(out.map((a) => a.event)).toContain('Unnamed NWS alert');
  });

  it('orders warnings, then watches, advisories, statements — stable within a tier', () => {
    const out = parseAlerts([{ event: 'Frost Advisory' }, { event: 'Flood Watch' }, { event: 'High Wind Warning' }, { event: 'Wind Advisory' }]);
    expect(out.map((a) => a.event)).toEqual(['High Wind Warning', 'Flood Watch', 'Frost Advisory', 'Wind Advisory']);
  });
});

describe('qualifiers — verbatim on an ambiguous parse', () => {
  it('splits the * WHAT / WHERE / WHEN segments', () => {
    const s = segments('* WHAT...Snow.\n\n* WHERE...Greater Lake\nTahoe Area.\n\n* WHEN...Until 4 AM PST Friday.');
    expect(s).toEqual({ what: 'Snow.', where: 'Greater Lake Tahoe Area.', when: 'Until 4 AM PST Friday.' });
  });

  it('extracts one clean elevation qualifier as its own sentence', () => {
    const q = elevationQualifier('Heavy snow. Total snow accumulations 12 to 24 inches above 7000 feet. Winds gusting to 60 mph.');
    expect(q).toEqual({ text: 'Total snow accumulations 12 to 24 inches above 7000 feet.', ambiguous: false, ft: 7000, dir: 'above' });
  });

  it('marks two qualifiers ambiguous and returns the WHAT text verbatim', () => {
    const what = 'Snow. Snow accumulations between 3 to 6 inches above 7000 ft. Additional snow accumulations of 1 to 3 inches below 7000 ft.';
    expect(elevationQualifier(what)).toEqual({ text: what, ambiguous: true });
  });

  it('parses today’s recorded Tahoe advisory: advisory tier, ambiguous qualifier, NWS text verbatim', () => {
    const [p] = parseAlerts(tahoeAlerts.features.map(fromFeature));
    expect(p.event).toBe('Winter Weather Advisory');
    expect(p.tier).toBe('advisory');
    expect(p.headline).toBe('WINTER WEATHER ADVISORY REMAINS IN EFFECT UNTIL 4 AM PST FRIDAY');
    expect(p.qualifier.ambiguous).toBe(true);
    expect(p.qualifier.text).toContain('3 to 6 inches above 7000 ft');
    expect(p.qualifier.text).toContain('1 to 3 inches below 7000 ft');
    expect(p.qualifier.text).toContain('Winds gusting as high as 65 mph along the Sierra crest.');
    expect(p.where).toBe('Greater Lake Tahoe Area.');
    expect(p.ambiguous).toBe(true);
  });
});
