import { describe, it, expect } from 'vitest';
import { migrateUnitPrefs, MIGRATED_KEY, SYSTEM_KEY, WIND_KEY } from './unitPrefs.js';
import { stormModeNarrative } from './soundingMath.js';
import {
  compass8,
  toDisplay,
  cToF,
  fToC,
  mToFt,
  ftToM,
  mmToIn,
  msToKt,
  kmhToMs,
  deltaCToF,
  display,
  displayParts,
  SYSTEMS,
} from './units.js';

// ── Raw converters against known pairs ───────────────────────────────────────
describe('converters (known pairs)', () => {
  it('0°C → 32°F', () => expect(cToF(0)).toBeCloseTo(32, 9));
  it('100°C → 212°F', () => expect(cToF(100)).toBeCloseTo(212, 9));
  it('1000 m → 3281 ft', () => {
    expect(mToFt(1000)).toBeCloseTo(3280.84, 2);
    expect(Math.round(mToFt(1000))).toBe(3281);
  });
  it('25.4 mm → 1.00 in', () => expect(mmToIn(25.4)).toBeCloseTo(1.0, 9));
  it('1 m/s → 1.944 kt', () => expect(msToKt(1)).toBeCloseTo(1.94384, 5));

  it('round-trips and helpers', () => {
    expect(fToC(32)).toBeCloseTo(0, 9);
    expect(fToC(212)).toBeCloseTo(100, 9);
    expect(kmhToMs(3.6)).toBeCloseTo(1, 9);
    expect(deltaCToF(10)).toBeCloseTo(18, 9); // a 10°C difference == an 18°F difference
    expect(ftToM(3280.84)).toBeCloseTo(1000, 2);
    expect(mToFt(ftToM(7234))).toBeCloseTo(7234, 6); // pass elevations survive the round trip
  });

  it('all converters are null-safe', () => {
    for (const f of [cToF, fToC, mToFt, ftToM, mmToIn, msToKt, kmhToMs, deltaCToF]) {
      expect(f(null)).toBeNull();
    }
  });
});

// ── Registry formatting + precision ──────────────────────────────────────────
describe('display() formatting & precision', () => {
  it('matches the spec examples', () => {
    expect(display('height', 1524, 'imperial')).toBe('5,000 ft'); // 1524 m → 5000 ft
    expect(display('cape', 2400, 'imperial')).toBe('2,400 J/kg');
  });

  it('temperature → whole degrees', () => {
    expect(display('temperature', 0, 'imperial')).toBe('32 °F');
    expect(display('temperature', 37.78, 'imperial')).toBe('100 °F');
    expect(display('temperature', 0, 'metric')).toBe('0 °C');
  });

  it('heights → nearest 100 ft (imperial) / nearest 10 m (metric)', () => {
    expect(display('height', 1234, 'imperial')).toBe('4,000 ft'); // 4048 ft → 4000
    expect(display('height', 1234, 'metric')).toBe('1,230 m'); // 1234 → 1230
    // kft axis variant keeps one decimal
    expect(display('heightKft', 1524, 'imperial')).toBe('5.0 kft');
  });

  it('lapse rate → 1 dp, °F/1000 ft (imperial) vs °C/km (metric)', () => {
    expect(displayParts('lapseRate', 6.5, 'metric').text).toBe('6.5 °C/km');
    // 6.5 °C/km × 9/5 ÷ 3.28084 ≈ 3.57 → "3.6 °F/1000 ft"
    expect(display('lapseRate', 6.5, 'imperial')).toBe('3.6 °F/1000 ft');
  });

  it('PWAT → 2 dp inches (imperial) / 1 dp mm (metric)', () => {
    expect(display('pwat', 25.4, 'imperial')).toBe('1.00 in');
    expect(display('pwat', 25.4, 'metric')).toBe('25.4 mm');
  });

  it('every wind (shear included) → whole mph (imperial) / 1 dp m/s (metric) — never kt', () => {
    expect(display('wind', 10, 'imperial')).toBe('22 mph'); // 10 m/s → 22.37 → 22
    expect(display('wind', 10, 'metric')).toBe('10.0 m/s');
    expect(display('wind', 10, 'imperial')).toBe(display('windSurface', 10, 'imperial'));
  });

  it('surface wind → whole mph (imperial) / 1 dp m/s (metric)', () => {
    expect(display('windSurface', 10, 'imperial')).toBe('22 mph'); // 10 m/s → 22.37 → 22
    expect(display('windSurface', 10, 'metric')).toBe('10.0 m/s');
  });

  it('null/NaN → em dash', () => {
    expect(display('temperature', null, 'imperial')).toBe('—');
    expect(display('height', NaN, 'metric')).toBe('—');
  });

  it('unknown quantity key throws', () => {
    expect(() => display('bogus', 1, 'imperial')).toThrow(/Unknown quantity/);
  });
});

// ── Invariants: CAPE / CIN / pressure are byte-identical across systems ───────
describe('unit-invariant quantities', () => {
  const cases = [
    ['cape', 2415],
    ['cin', -47],
    ['pressure', 850],
  ];
  for (const [q, si] of cases) {
    it(`${q} is identical across imperial & metric`, () => {
      const imperial = display(q, si, 'imperial');
      const metric = display(q, si, 'metric');
      expect(imperial).toBe(metric);
    });
  }

  it('CAPE/CIN snap to nearest 10 J/kg', () => {
    expect(display('cape', 2415, 'imperial')).toBe('2,420 J/kg');
    expect(display('cin', -47, 'metric')).toBe('-50 J/kg');
  });

  it('pressure carries no conversion', () => {
    expect(display('pressure', 850, 'imperial')).toBe('850 hPa');
  });

  it('every quantity renders in every system without throwing', () => {
    const keys = ['temperature', 'tempDelta', 'height', 'elevation', 'heightKft', 'lapseRate', 'pwat', 'wind', 'windSurface', 'pressure', 'cape', 'cin', 'index'];
    for (const key of keys) {
      for (const sys of SYSTEMS) {
        expect(typeof display(key, 1, sys)).toBe('string');
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Surface pressure and visibility follow the toggle.
// ---------------------------------------------------------------------------
// Current Conditions used to hardcode °F/mph and quote pressure and visibility
// in fixed US units, so the header's °C·m toggle silently did not apply to that
// panel. These quantities now live in the registry like everything else.
describe('surface pressure & visibility follow the display system', () => {
  it('formats surface pressure as inHg (imperial) and hPa (metric)', () => {
    // 101325 Pa = standard sea-level pressure = 29.92 inHg = 1013 hPa
    expect(display('pressureSurface', 101325, 'imperial')).toBe('29.92 inHg');
    expect(display('pressureSurface', 101325, 'metric')).toBe('1,013 hPa');
  });

  it('formats visibility as statute miles (imperial) and km (metric)', () => {
    // NWS reports unrestricted visibility as 10 statute miles = 16093.4 m
    expect(display('visibility', 16093.44, 'imperial')).toBe('10.0 mi');
    expect(display('visibility', 16093.44, 'metric')).toBe('16.1 km');
  });

  it('keeps PRESSURE LEVELS unit-invariant — a 500 hPa chart is 500 hPa everywhere', () => {
    // The upper-air `pressure` quantity is deliberately NOT the same as the
    // observed surface `pressureSurface` quantity.
    expect(display('pressure', 500, 'imperial')).toBe(display('pressure', 500, 'metric'));
  });

  it('is null-safe in both systems', () => {
    for (const sys of ['imperial', 'metric']) {
      expect(display('pressureSurface', null, sys)).toBe('—');
      expect(display('visibility', null, sys)).toBe('—');
    }
  });
});

describe('compass8 — direction the wind comes FROM, 8 points', () => {
  it('maps the sector boundaries', () => {
    expect(compass8(22.4)).toBe('N');
    expect(compass8(22.6)).toBe('NE');
    expect(compass8(337.4)).toBe('NW');
    expect(compass8(337.6)).toBe('N');
    expect(compass8(0)).toBe('N');
    expect(compass8(360)).toBe('N');
    expect(compass8(225)).toBe('SW');
    expect(compass8(-45)).toBe('NW');
  });
  it('null / NaN → em dash', () => {
    expect(compass8(null)).toBe('—');
    expect(compass8(undefined)).toBe('—');
    expect(compass8(NaN)).toBe('—');
  });
});

describe('toDisplay — numeric conversion for chart axes', () => {
  it('follows the toggle', () => {
    expect(toDisplay('windSurface', 10, 'imperial')).toBeCloseTo(22.37, 2);
    expect(toDisplay('windSurface', 10, 'metric')).toBe(10);
    expect(toDisplay('precipRate', 25.4, 'imperial')).toBeCloseTo(1, 9);
    expect(toDisplay('temperature', null, 'imperial')).toBeNull();
  });
});

describe('migrateUnitPrefs — a saved "kt" becomes "mph", once', () => {
  const fake = (init = {}) => {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
  };
  it('rewrites a kt wind preference to mph and marks itself done', () => {
    const st = fake({ [WIND_KEY]: 'kt' });
    expect(migrateUnitPrefs(st)).toEqual({ ran: true, changed: [WIND_KEY] });
    expect(st.getItem(WIND_KEY)).toBe('mph');
    expect(st.getItem(MIGRATED_KEY)).toBeTruthy();
    // Second run is a no-op, even if something wrote kt again.
    st.setItem(WIND_KEY, 'kt');
    expect(migrateUnitPrefs(st).ran).toBe(false);
  });
  it('repairs a non-system value in the system key, and leaves valid ones alone', () => {
    const bad = fake({ [SYSTEM_KEY]: 'kt' });
    migrateUnitPrefs(bad);
    expect(bad.getItem(SYSTEM_KEY)).toBe('imperial');
    const ok = fake({ [SYSTEM_KEY]: 'metric' });
    expect(migrateUnitPrefs(ok).changed).toEqual([]);
    expect(ok.getItem(SYSTEM_KEY)).toBe('metric');
  });
  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => {} };
    expect(migrateUnitPrefs(broken)).toEqual({ ran: false, changed: [] });
  });
});

describe('sounding narrative quotes shear through the registry', () => {
  it('says mph in imperial and m/s in metric, never kt', () => {
    const imp = stormModeNarrative({ cape: 2500, cin: -20, shear6km: 50 });
    const met = stormModeNarrative({ cape: 2500, cin: -20, shear6km: 50 }, { system: 'metric' });
    expect(imp).toMatch(/58 mph deep shear/); // 50 kt = 57.5 mph
    expect(met).toMatch(/25\.7 m\/s deep shear/);
    expect(`${imp} ${met}`).not.toMatch(/\bkt\b/);
  });
});
