// What Caltrans' feeds say about a drive. Pure; unit-tested against records
// captured from the live feeds during the 2026-12-30 US-50 closure.
//
// THE RULE THIS FILE EXISTS FOR: a closure outranks every other reading, and
// missing data is never "clear". On 2026-12-30 US-50 was shut from Sly Park to
// Meyers while both chain-control points AT Echo Summit still read R-0, "no
// chain controls". A dashboard reading only the summit's chain control would
// have shown the closed pass as wide open. So three independent feeds are read
// (chain control, lane closures, highway signs) and the worst one wins.
//
// Caltrans CWWP2 (cwwp2.dot.ca.gov): keyless, sends CORS headers.
//   cc   chain control    lcs  lane closures
//   cms  message signs    rwis road-weather stations

export const STALE_FEED_MS = 30 * 60_000;
export const STALE_RWIS_MS = 90 * 60_000;

// Low → high. 'unknown' sits above 'clear': an unread status is a reason to look.
export const LEVELS = ['clear', 'unknown', 'r1', 'r2', 'r3', 'held', 'closed'];
export const rank = (l) => LEVELS.indexOf(l);
const worst = (xs) => xs.reduce((a, b) => (rank(b) > rank(a) ? b : a), 'clear');

export const LEVEL_LABEL = {
  clear: 'Open',
  unknown: 'Unknown',
  r1: 'R-1 chains',
  r2: 'R-2 chains',
  r3: 'R-3 chains',
  held: 'Traffic held',
  closed: 'Closed',
};
// Caltrans' own definitions, shortened. R-3's is their published wording; it
// was not in the feed when this was written.
export const LEVEL_MEANS = {
  r1: 'Chains required, except passenger vehicles and light trucks with snow tires on two drive wheels. Carry chains.',
  r2: 'Chains required, except 4WD/AWD with snow-tread tires on all four wheels. 4WD/AWD must still carry chains.',
  r3: 'Chains required on all vehicles, no exceptions.',
  held: 'All traffic is being held at a checkpoint.',
};

const CODE_LEVEL = { 'R-0': 'clear', 'R-1': 'r1', 'R-2': 'r2', 'R-3': 'r3', HT: 'held', RC: 'closed', 'ROAD CLOSED': 'closed' };
const TRUCK_CODES = { MAX: 'maximum chains for trucks', TS: 'trucks screened for chains', TTA: 'truck-trailers turned around' };

// ---------------------------------------------------------------------------
// Small parsers
// ---------------------------------------------------------------------------
const PT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
/** Caltrans stamps are Pacific wall time with no offset → epoch ms, or null. */
export function pacificMs(date, time) {
  const wall = Date.parse(`${date}T${time}Z`);
  if (!Number.isFinite(wall)) return null;
  const offsetAt = (t) => {
    const p = Object.fromEntries(PT.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  const guess = wall - offsetAt(wall);
  return wall - offsetAt(guess);
}
const num = (v) => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
};
const yes = (v) => String(v).toLowerCase() === 'true';
const ENT = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>' };
const text = (s) => String(s ?? '').replace(/&(amp|apos|quot|lt|gt);/g, (_, k) => ENT[k]).replace(/\s+/g, ' ').trim();

/** "Crestview MTCE Stn. / 8 Mi. N of Jct. 203 _ _ (15)8" → "Crestview MTCE Stn." */
export function placeName(raw) {
  let s = text(String(raw ?? '').replace(/[ _]{3,}.*$/, ''));
  const parts = s.split(' / ');
  // Prefer the half that names a place: "Jct. 270 / Bodie Rd." → Bodie Rd.
  const vague = /^\d|^Jct/i.test(parts[0]) && parts[1] && !/^\d/.test(parts[1]);
  s = vague ? parts[1] : parts[0];
  s = s.replace(/\s*\((unselect|holding)[^)]*\)?/i, '').replace(/^Route\s+(\d+)/, 'Hwy $1').replace(/\bMTCE Stn\.?/i, 'maintenance station');
  if (s.length > 3 && s === s.toUpperCase()) s = s.toLowerCase().replace(/(^|[\s-])\w/g, (m) => m.toUpperCase());
  return s.trim().replace(/\.$/, '');
}

const rows = (feed, key) => (Array.isArray(feed?.data) ? feed.data.map((r) => r?.[key]).filter(Boolean) : []);
const within = (mp, [a, b]) => mp != null && mp >= a && mp <= b;

// ---------------------------------------------------------------------------
// Chain control
// ---------------------------------------------------------------------------
export function chainPoints(feed, route, range) {
  return rows(feed, 'cc')
    .filter((x) => x.location?.route === route && within(num(x.location.milepost), range) && yes(x.inService))
    .map((x) => {
      const code = text(x.statusData?.status);
      const truck = TRUCK_CODES[code] ?? null;
      return {
        id: x.index,
        name: placeName(x.location.locationName),
        mp: num(x.location.milepost),
        ft: num(x.location.elevation),
        dir: x.location.direction || null,
        code,
        truck,
        level: truck ? null : (CODE_LEVEL[code.toUpperCase()] ?? 'unknown'),
        // "Holding only" points hold traffic; they never carry an R rating, so
        // their R-0 says nothing about the road. Echo Summit's are these.
        holdingOnly: /holding/i.test(x.location.locationName),
        means: text(x.statusData?.statusDescription),
        since: pacificMs(x.statusData?.statusTimestamp?.statusDate, x.statusData?.statusTimestamp?.statusTime),
        feedAt: pacificMs(x.recordTimestamp?.recordDate, x.recordTimestamp?.recordTime),
      };
    })
    .sort((a, b) => a.mp - b.mp);
}

/** Points that say something about the road surface or access, in route order. */
const rated = (points) => points.filter((p) => p.level && !(p.holdingOnly && p.level === 'clear'));

/** Consecutive points at one level → [{ level, mp0, mp1, from, to }]. The two directions of one checkpoint count as one place. */
export function chainRuns(points) {
  const places = [];
  for (const p of rated(points)) {
    const last = places.at(-1);
    if (last && p.mp - last.mp < 0.25) {
      if (rank(p.level) > rank(last.level)) last.level = p.level;
    } else places.push({ mp: p.mp, name: p.name, level: p.level });
  }
  const runs = [];
  for (const p of places) {
    const r = runs.at(-1);
    if (r && r.level === p.level) Object.assign(r, { mp1: p.mp, to: p.name });
    else runs.push({ level: p.level, mp0: p.mp, mp1: p.mp, from: p.name, to: p.name });
  }
  return runs;
}

// ---------------------------------------------------------------------------
// Lane closures
// ---------------------------------------------------------------------------
// Off the travelled road: a shut rest area or ramp does not close the highway.
const NOT_MAINLINE = /ramp|connector|rest area|surface street/i;

/**
 * Caltrans marks each entry by radio code: 1097 = work has begun, 1098 = done,
 * 1022 = cancelled.
 * state 'active' (1097) · 'unconfirmed' (start time passed, no 1097) · 'scheduled'
 */
export function laneClosures(feed, route, range, now) {
  const out = [];
  for (const x of rows(feed, 'lcs')) {
    const b = x.location?.begin;
    const e = x.location?.end;
    const cl = x.closure;
    if (!cl || (b?.beginRoute !== route && e?.endRoute !== route)) continue;
    if (yes(cl.code1098?.isCode1098) || yes(cl.code1022?.isCode1022)) continue;
    if (NOT_MAINLINE.test(cl.facility || '')) continue;
    const a = num(b?.beginMilepost);
    const z = num(e?.endMilepost);
    const mps = [a, z].filter((v) => v != null);
    const mp0 = mps.length ? Math.min(...mps) : null;
    const mp1 = mps.length ? Math.max(...mps) : null;
    // Some closures arrive with no milepost at all. Keep them: better a closure
    // from elsewhere on this route than a missed one here.
    if (mp0 != null && (mp1 < range[0] || mp0 > range[1])) continue;
    const ts = cl.closureTimestamp || {};
    const start = num(ts.closureStartEpoch) != null ? num(ts.closureStartEpoch) * 1000 : null;
    const end = yes(ts.isClosureEndIndefinite) || num(ts.closureEndEpoch) == null ? null : num(ts.closureEndEpoch) * 1000;
    const begun = yes(cl.code1097?.isCode1097);
    if (!begun && end != null && end < now) continue;
    out.push({
      id: x.index,
      full: /^full$/i.test(text(cl.typeOfClosure)),
      type: text(cl.typeOfClosure),
      work: text(cl.typeOfWork),
      from: placeName(b?.beginLocationName),
      to: placeName(e?.endLocationName),
      mp0,
      mp1,
      start,
      end,
      delayMin: num(cl.estimatedDelay),
      state: begun ? 'active' : start != null && start > now ? 'scheduled' : 'unconfirmed',
    });
  }
  return out.sort((p, q) => (p.mp0 ?? -1) - (q.mp0 ?? -1));
}

// ---------------------------------------------------------------------------
// Message signs
// ---------------------------------------------------------------------------
const SIGN_NOISE = /\bDUI\b|MINUTES TO|SEAT ?BELT|\bPHONE\b|LITTER|MOVE OVER|EXPRESS LANE/i;

/** Does this sign say the route it stands on is shut? ("EBAY CLOSED" on US-50 does not.) */
export function signSaysClosed(page, route) {
  const n = /\d+/.exec(route)?.[0];
  const s = text(page).toUpperCase();
  if (/CLOSED TO (?!ALL|TRAFFIC|THRU)/.test(s)) return false; // "CLOSED TO TRUCKS"
  return new RegExp(`(^|[^0-9])${n} (IS )?CLOSED`).test(s) || /\bROAD(WAY)? CLOSED/.test(s) || /\bHIGHWAY CLOSED/.test(s);
}

export function signs(feed, route, range) {
  const out = [];
  for (const x of rows(feed, 'cms')) {
    if (x.location?.route !== route || !within(num(x.location.milepost), range) || !yes(x.inService)) continue;
    if (/blank/i.test(x.message?.display || '')) continue;
    const pages = [1, 2]
      .map((p) => [1, 2, 3].map((l) => text(x.message?.[`phase${p}`]?.[`phase${p}Line${l}`])).filter(Boolean))
      .filter((l) => l.length);
    const all = pages.flat().join(' ');
    if (!all || SIGN_NOISE.test(all)) continue;
    out.push({
      id: `${x.index}@${x.location.milepost}`,
      place: text(x.location.locationName).replace(/^\d+\s*-\s*/, '').replace(/^(US|SR)[ -]?\d+\s+(At\s+|[NSEW]B\s+)?/i, '').replace(/_/g, ' '),
      mp: num(x.location.milepost),
      dir: x.location.direction || null,
      pages: pages.map((l) => l.join(' ')),
      closed: pages.some((l) => signSaysClosed(l.join(' '), route)),
      at: pacificMs(x.message?.messageTimestamp?.messageDate, x.message?.messageTimestamp?.messageTime),
    });
  }
  return out.sort((a, b) => a.mp - b.mp);
}

// ---------------------------------------------------------------------------
// Road-weather stations
// ---------------------------------------------------------------------------
/** NTCIP units: tenths of °C, tenths of m/s; 1001 / 65535 = missing. Old readings are dropped, not shown. */
export function roadWeather(feed, route, range, now) {
  return rows(feed, 'rwis')
    .filter((x) => x.location?.route === route && within(num(x.location.milepost), range) && yes(x.inService))
    .map((x) => {
      const at = num(x.recordTimestamp?.recordEpoch) != null ? num(x.recordTimestamp.recordEpoch) * 1000 : pacificMs(x.recordTimestamp?.recordDate, x.recordTimestamp?.recordTime);
      const d = x.rwisData || {};
      const t = num(d.temperatureData?.essTemperatureSensorTable?.[0]?.essTemperatureSensorEntry?.essAirTemperature);
      const w = d.windData || {};
      const [avg, spot, gust] = [w.essAvgWindSpeed, w.essSpotWindSpeed, w.essMaxWindGustSpeed].map(num);
      // A stuck or iced anemometer repeats one number in every field.
      const stuck = gust != null && gust === spot && gust === avg;
      return {
        id: x.index,
        name: text(x.location.locationName).replace(/^US-395\s*:\s*/, ''),
        mp: num(x.location.milepost),
        ft: num(x.location.elevation),
        tempC: t != null && t > -600 && t < 600 ? t / 10 : null,
        gustMs: !stuck && gust != null && gust >= 0 && gust < 800 ? gust / 10 : null,
        at,
      };
    })
    .filter((s) => s.at != null && now - s.at < STALE_RWIS_MS && (s.tempC != null || s.gustMs != null))
    .sort((a, b) => a.mp - b.mp);
}

// ---------------------------------------------------------------------------
// The verdict
// ---------------------------------------------------------------------------
const FEED_NAME = { cc: 'chain control', lcs: 'lane closures', cms: 'highway signs' };

/**
 * @param {object} corridor  entry of CORRIDORS / ALTERNATES
 * @param {object} feeds     { cc: {3: {ok, value}|{ok:false,error}, 9: …}, lcs, cms, rwis }
 * @returns {{ level, why, points, runs, closures, closed, signs, works, weather, trucks, gaps, asOf }}
 *   closed  the closures/points/signs that make this 'closed'
 *   gaps    what could not be read; non-empty means "Open" is never claimed
 */
export function corridorStatus(corridor, feeds, now = Date.now()) {
  const collect = (kind, fn) =>
    corridor.districts.flatMap((d) => {
      const r = feeds[kind]?.[d];
      return r?.ok ? fn(r.value) : [];
    });
  const gaps = [];
  for (const kind of ['cc', 'lcs', 'cms']) {
    if (corridor.districts.some((d) => feeds[kind]?.[d] && !feeds[kind][d].ok)) gaps.push(`${FEED_NAME[kind]} feed unavailable`);
  }
  // Every file repeats one build time on its records.
  const feedTimes = corridor.districts.flatMap((d) =>
    ['cc', 'lcs'].map((kind) => {
      const x = feeds[kind]?.[d]?.ok ? rows(feeds[kind][d].value, kind)[0] : null;
      return x ? { kind, at: pacificMs(x.recordTimestamp?.recordDate, x.recordTimestamp?.recordTime) } : null;
    }),
  ).filter(Boolean);
  for (const f of feedTimes) if (f.at != null && now - f.at > STALE_FEED_MS) gaps.push(`${FEED_NAME[f.kind]} feed has stopped updating`);
  const times = feedTimes.map((f) => f.at).filter((v) => v != null);

  const points = collect('cc', (v) => chainPoints(v, corridor.route, corridor.mp)).sort((a, b) => a.mp - b.mp);
  if (!points.length && !gaps.some((g) => g.startsWith(FEED_NAME.cc))) gaps.push('no chain-control points reported');
  const closures = collect('lcs', (v) => laneClosures(v, corridor.route, corridor.mp, now));
  const signList = collect('cms', (v) => signs(v, corridor.route, corridor.signMp));

  const full = closures.filter((x) => x.full && x.state === 'active');
  const ccClosed = points.filter((p) => p.level === 'closed');
  const signClosed = signList.filter((s) => s.closed);
  const runs = chainRuns(points);

  let level = worst(rated(points).map((p) => p.level));
  if (full.length || signClosed.length) level = 'closed';
  if (level === 'clear' && gaps.length) level = 'unknown';

  return {
    level,
    points,
    runs,
    closed: level === 'closed' ? { full, points: ccClosed, signs: signClosed } : null,
    pendingFull: closures.filter((x) => x.full && x.state !== 'active'),
    works: closures.filter((x) => !x.full && x.state === 'active'),
    signs: signList,
    weather: collect('rwis', (v) => roadWeather(v, corridor.route, corridor.mp, now)),
    trucks: [...new Set(points.map((p) => p.truck).filter(Boolean))],
    gaps: [...new Set(gaps)],
    asOf: times.length ? Math.min(...times) : null,
  };
}

/** One plain sentence: where, and since when. */
export function statusSentence(s, fmtTime) {
  const span = (a, b) => (a && b && a !== b ? `from ${a} to ${b}` : `at ${a || b || 'an unnamed point'}`);
  if (s.level === 'closed') {
    const f = s.closed.full[0];
    if (f) {
      const until = f.end ? `expected to reopen ${fmtTime(f.end)}` : 'no reopening time given';
      return `Closed ${span(f.from, f.to)}${f.start ? ` since ${fmtTime(f.start)}` : ''}, ${until}.`;
    }
    const p = s.closed.points;
    if (p.length) return `Closed to traffic ${span(p[0].name, p.at(-1).name)}.`;
    return `Highway sign at ${s.closed.signs[0].place}: “${s.closed.signs[0].pages[0]}”.`;
  }
  if (s.level === 'held') return `Traffic is being held at ${s.points.find((p) => p.level === 'held')?.name}.`;
  if (['r1', 'r2', 'r3'].includes(s.level)) {
    const at = s.runs.filter((r) => r.level === s.level).map((r) => span(r.from, r.to));
    return `Chain controls ${at.join('; ')}.`;
  }
  if (s.level === 'unknown') return 'Cannot confirm this road is open. Check QuickMap before driving.';
  return 'No closures or chain controls reported.';
}

/**
 * Level that colours the profile at a milepost. Half-way points split
 * neighbouring runs. null = no checkpoint speaks for this stretch: past the
 * last one, a closure at that checkpoint applies to the road behind it, so
 * colouring on would paint South Lake Tahoe itself as closed.
 */
const REACH_MI = 0.5;
export function levelAt(s, mp) {
  if (s.closed?.full.some((f) => f.mp0 != null && mp >= f.mp0 && mp <= f.mp1)) return 'closed';
  const { runs } = s;
  if (!runs.length || mp < runs[0].mp0 - REACH_MI || mp > runs.at(-1).mp1 + REACH_MI) return null;
  for (let i = 0; i < runs.length; i++) {
    const hi = i === runs.length - 1 ? Infinity : (runs[i].mp1 + runs[i + 1].mp0) / 2;
    if (mp <= hi) return runs[i].level;
  }
  return null;
}
