// The drives in and out of South Lake Tahoe, and the cameras along them.
// Registry only (no logic): roads.js decides what the feeds mean.
//
// `mp` is Caltrans' statewide MILEPOST for the route (the `milepost` field of
// the CWWP2 feeds), not the county postmile: it runs on through county lines,
// so one number line covers a whole drive. Read off the live feeds 2026-12-30.
//
// profile: [milepost, feet, label?] — milepost and elevation of Caltrans' own
// chain-control / camera points, same source and date, except where noted.

import { passById } from './passes.js';

const caltrans = (d, slug) => `https://cwwp2.dot.ca.gov/data/d${d}/cctv/image/${slug}/${slug}.jpg`;
// District 3 also publishes a live-video page per camera; District 9 is stills only.
const video = (slug) => `https://cwwp2.dot.ca.gov/vm/loc/d3/${slug}.htm`;
const d3 = (id, name, slug, mp, extra = {}) => ({ id, name, mp, op: 'Caltrans', src: caltrans(3, slug), page: video(slug), live: true, everyMin: 2, ...extra });
const d9 = (id, name, slug, mp, extra = {}) => ({ id, name, mp, op: 'Caltrans', src: caltrans(9, slug), page: 'https://quickmap.dot.ca.gov/', everyMin: 5, ...extra });
// Nevada 511 stills. Ids from nvroads.com/cctv, 2026-12-30.
export const NDOT_CAMS_URL = 'https://www.nvroads.com/cctv';
const nv = (id, name, n, mp, extra = {}) => ({ id, name, mp, op: 'NDOT', src: `https://www.nvroads.com/map/Cctv/${n}`, page: NDOT_CAMS_URL, everyMin: 5, ...extra });

const ECHO = passById('echo-summit');
const KINGSBURY = passById('kingsbury-grade');

export const CORRIDORS = [
  {
    id: 'us50',
    title: 'US-50 up the hill',
    from: 'Placerville',
    to: 'South Lake Tahoe',
    route: 'US-50',
    districts: [3],
    mp: [46, 110],
    signMp: [36, 110], // signs on the approach announce closures ahead
    profile: [
      [46.3, 1867, 'Placerville'],
      [48.7, 2240],
      [51.7, 2926],
      [57.3, 3641],
      [59.8, 3982, 'Pollock Pines'],
      [62.7, 3641],
      [66.6, 3231],
      [75.7, 3953, 'Kyburz'],
      [80.3, 4957],
      [82.9, 5515],
      [86.1, 5728, 'Strawberry'],
      [88.0, 6158],
      [92.0, 6909],
      [95.0, ECHO.elevationFt, 'Echo Summit'],
      [98.2, 6453],
      [98.6, 6341, 'Meyers'],
      [103.6, 6286],
      [107.5, 6256, 'South Lake'],
      [108.6, 6283],
    ],
  },
  {
    id: 'us395',
    title: 'US-395 + Kingsbury Grade',
    from: 'Sherwin Grade',
    to: 'South Lake Tahoe',
    route: 'US-395',
    districts: [9],
    mp: [232, 354],
    signMp: [215, 354],
    profile: [
      [232.9, 4517, 'Sherwin Grade'],
      [236.3, 5511],
      [237.5, 5823],
      [240.3, 6853],
      [244.4, 7037, 'Toms Place'],
      [248.6, 6873],
      [253.3, 7063],
      [259.1, 7290, 'Mammoth Jct'],
      [264.5, 7572],
      [267.9, 7519],
      [270.4, 8031],
      [273.8, 7719],
      [277.8, 7066],
      [285.4, 6748, 'Lee Vining'],
      [286.9, 6522],
      [293.0, 6971],
      [294.8, 7463],
      [297.2, 8149, 'Conway Summit'],
      [301.6, 7316],
      [303.4, 6870],
      [308.3, 6496, 'Bridgeport'],
      [313.9, 6551],
      [319.2, 7201],
      [324.5, 7214],
      [327.4, 6902],
      [333.5, 6181],
      [340.0, 5459, 'Walker'],
      [345.9, 5131],
      [353.7, 5049, 'NV line'],
    ],
    // Nevada has no Caltrans mileposts and no keyless status feed, so this leg
    // is drawn for shape only and never coloured. Distances are APPROXIMATE
    // road miles past the state line; elevations are place elevations
    // (Open-Meteo geocoder) and passes.js.
    nevada: {
      profile: [
        [375, 4751, 'Gardnerville'],
        [380, 4760],
        [387, KINGSBURY.elevationFt, 'Kingsbury'],
        [390, 6283], // Stateline
      ],
      label: 'Topaz Lake → Gardnerville → Kingsbury Grade (SR-207) → Stateline',
    },
  },
];

// Other ways in, same rules, shown as one line each.
export const ALTERNATES = [
  { id: 'i80', title: 'I-80 Donner Summit', from: 'Baxter', to: 'Floriston', route: 'I-80', districts: [3], mp: [146, 198], signMp: [146, 198] },
  { id: 'sr88', title: 'SR-88 Carson Pass', from: 'Dew Drop', to: 'Paynesville', route: 'SR-88', districts: [10], mp: [63, 120], signMp: [63, 120] },
  { id: 'luther', title: 'SR-89 Luther Pass', from: 'Woodfords', to: 'Meyers', route: 'SR-89', districts: [3, 10], mp: [28, 38], signMp: [28, 38] },
  { id: 'emerald', title: 'SR-89 Emerald Bay', from: 'South Lake', to: 'Tahoma', route: 'SR-89', districts: [3], mp: [44, 60], signMp: [44, 60] },
  { id: 'sr267', title: 'SR-267 Brockway', from: 'Truckee', to: 'Kings Beach', route: 'SR-267', districts: [3], mp: [0, 11], signMp: [0, 11] },
];

// Nevada-side roads with no status feed: named so their absence is not read as "clear".
export const NEVADA_ROADS = ['SR-207 Kingsbury Grade', 'US-50 Spooner Summit', 'SR-431 Mt Rose', 'US-395 Topaz–Minden'];

const c = {
  echo: d3('echo', 'Echo Summit', 'hwy50atechosummit', 95.0, { ft: ECHO.elevationFt }),
  meyers: d3('meyers', 'Meyers', 'hwy50atmeyers', 98.7, { ft: 6345 }),
  y: d3('the-y', 'The “Y” — US-50 at SR-89', 'hwy50athwy89', 103.6, { ft: 6286 }),
  skirun: d3('ski-run', 'Ski Run Blvd, downtown', 'hwy50atskirun', 107.5, { ft: 6256 }),
  conway: d9('conway', 'Conway Summit', 'us395conwaysummit', 297.2, { ft: 8149 }),
  kingsTop: nv('kingsbury-top', 'Kingsbury Grade at Tramway', 7826, 387),
  zephyr: nv('zephyr-cove', 'Zephyr Cove', 7872),
  cave: nv('cave-rock', 'Cave Rock', 7833),
  spooner: nv('spooner', 'Spooner Summit', 7853, undefined, { ft: passById('spooner-summit').elevationFt }),
  rose: nv('mt-rose', 'Mt Rose Summit', 7428, undefined, { ft: passById('mt-rose-summit').elevationFt }),
  sand: nv('sand-harbor', 'Sand Harbor, SR-28', 7854),
  crystal: nv('crystal-bay', 'Crystal Bay, SR-28', 7849),
  kingsBeach: d3('kings-beach', 'Kings Beach', 'hwy28athwy267kingsbeach', undefined, { ft: 6256 }),
  brockway: d3('brockway', 'Brockway Summit', 'hwy267atbrockwaysummit', undefined, { ft: passById('brockway-summit').elevationFt }),
};

// Each view is listed in driving order. A camera may appear in several views.
export const CAMERA_VIEWS = [
  {
    id: 'us50',
    label: 'US-50 up the hill',
    cams: [
      d3('spring', 'Placerville, Spring St', 'hwy50atspring', 46.3, { ft: 1856 }),
      d3('snows', 'Camino, Snows Rd', 'snowed50eb1', 53.8, { ft: 3172 }),
      d3('sly', 'Pollock Pines, Sly Park Rd', 'slyparked50eb1', 58.9, { ft: 3838 }),
      d3('riverton', 'Riverton', 'hwy50atrivertonsandhouse', 66.6, { ft: 3231 }),
      d3('icehouse', 'Ice House Rd', 'hwy50aticehouse', 68.2, { ft: 3264 }),
      d3('wrights', 'Wrights Lake Rd', 'hwy50atwrightslake1', 82.4, { ft: 5400 }),
      d3('twin', 'Twin Bridges', 'hwy50attwinbridges', 87.9, { ft: 6161 }),
      d3('sierra', 'Sierra-at-Tahoe Rd', 'hwy50atsierraeb', 92.0, { ft: 6909 }),
      c.echo,
      c.meyers,
      d3('pioneer', 'Pioneer Trail', 'pioneertrailed50eb1', 99.6, { ft: 6351 }),
      c.y,
      c.skirun,
    ],
  },
  {
    id: 'us395',
    label: 'US-395 + Kingsbury',
    cams: [
      d9('toms', 'Toms Place, top of Sherwin', 'us395tomsplace', 244.5, { ft: 7037 }),
      d9('crowley', 'Crowley Lake', 'us395crowleylake', 247.8, { ft: 6886 }),
      d9('mcgee', 'McGee Creek', 'us395mcgeecreekroad', 250.9, { ft: 6906 }),
      d9('crestview', 'Crestview', 'us395crestview', 268.0, { ft: 7529 }),
      d9('obsidian', 'Obsidian Dome (Deadman)', 'us395obsidiandome', 270.4, { ft: 8031 }),
      c.conway,
      d9('bridgeport', 'Bridgeport', 'us395bridgeport', 308.4, { ft: 6486 }),
      d9('sonora', 'Sonora Junction, SR-108', 'us395sr108sonorajunction', 327.4, { ft: 6902 }),
      nv('topaz', 'Topaz Lake', 7776, 354.5),
      nv('leviathan', 'Leviathan Mine Rd', 7894, 358),
      nv('holbrook', 'Holbrook Junction', 7839, 361),
      nv('gardnerville', 'Gardnerville', 7852, 375),
      nv('kingsbury-east', 'Kingsbury Grade, valley side', 7848, 383),
      c.kingsTop,
      c.skirun,
    ],
  },
  { id: 'summits', label: 'Summits', cams: [c.echo, c.kingsTop, c.spooner, c.rose, c.brockway, c.conway] },
  { id: 'lake', label: 'Lake & town', cams: [c.skirun, c.y, c.zephyr, c.cave, c.sand, c.crystal, c.kingsBeach] },
];

// Private operators: their pages, opened in a new tab. Not embedded, because
// none of them publishes permission to. Each page checked 2026-12-30.
export const CAMERA_LINKS = [
  {
    group: 'Beach & lakefront',
    links: [
      { name: 'Idle Hour lakefront', by: 'Tahoe Weather Cam', url: 'https://tahoeweathercam.com/idlehour-slaketahoe.html' },
      { name: 'Edgewood beach', by: 'Edgewood Tahoe', url: 'https://www.edgewoodtahoe.com/webcam' },
    ],
  },
  {
    group: 'Downtown & Heavenly Village',
    links: [
      { name: 'Heavenly Village: US-50, gondola, ice rink', by: 'The Shops at Heavenly', url: 'https://theshopsatheavenly.com/webcams/' },
      { name: 'Tahoe Keys Blvd at US-50', by: 'Tahoe Weather Cam', url: 'https://tahoeweathercam.com/hwy50keysblvd.html' },
      { name: 'Ski Run Center', by: 'Tahoe Weather Cam', url: 'https://tahoeweathercam.com/skiruncenter.html' },
    ],
  },
  {
    group: 'On the mountain',
    links: [
      { name: 'Heavenly', by: 'Vail Resorts', url: 'https://www.skiheavenly.com/the-mountain/mountain-conditions/mountain-cams.aspx' },
      { name: 'Kirkwood', by: 'Vail Resorts', url: 'https://www.kirkwood.com/the-mountain/mountain-conditions/mountain-cams.aspx' },
      { name: 'Sierra-at-Tahoe', by: 'Sierra-at-Tahoe', url: 'https://www.sierraattahoe.com/live-cams/' },
    ],
  },
  {
    group: 'Carson Valley',
    links: [
      { name: 'US-395 Gardnerville', by: 'Tahoe Weather Cam', url: 'https://tahoeweathercam.com/bigdaddyshwy395.html' },
      { name: 'Genoa', by: 'Tahoe Weather Cam', url: 'https://tahoeweathercam.com/genoa.html' },
    ],
  },
];
