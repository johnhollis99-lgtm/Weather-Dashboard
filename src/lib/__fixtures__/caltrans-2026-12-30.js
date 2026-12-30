// Records captured from Caltrans CWWP2 on 2026-12-30, ~11:10 PST, during the
// US-50 full closure (Sly Park → Meyers, "unstable snow"). Trimmed to the
// fields roads.js reads; values are verbatim. Rebuilt into the feeds' shape.

export const NOW = Date.UTC(2026, 11, 30, 19, 13, 0); // 11:13 PST

const stamp = { recordDate: '2026-12-30', recordTime: '11:10:02' };
const cc = (route, [index, milepost, elevation, status, locationName, date = '2026-12-29', time = '16:19:00', direction = 'East']) => ({
  cc: {
    index, recordTimestamp: stamp, inService: 'true',
    location: { route, milepost: String(milepost), elevation: String(elevation), locationName, direction },
    statusData: { status, statusDescription: '', statusTimestamp: { statusDate: date, statusTime: time } },
  },
});

export const cc50 = [
  ['3-ED-50-20.18-E-159', 48.72, 2240, 'R-0', 'Placerville East City Limits(Pointview)'],
  ['3-ED-50-R028.81-E-164', 57.34, 3641, 'R-0', 'Saw Mill Under Crossing'],
  ['3-ED-50-R031.3-E-165', 59.84, 3982, 'RC', 'Pollock Pines (Sly Park)', '2026-12-30', '04:30:00'],
  ['3-ED-50-34.3-W-166', 62.68, 3641, 'R-0', 'Fresh Pond'],
  ['3-ED-50-38.21-E-168', 66.59, 3231, 'R-0', 'Riverton (unselect for split control)'],
  ['3-ED-50-47.4-E-169', 75.72, 3953, 'HT', 'Sand Flat', '2026-12-30', '01:23:00'],
  ['3-ED-50-47.4-E-169a', 75.72, 3953, 'MAX', 'Sand Flat'],
  ['3-ED-50-52-E-170', 80.3, 4957, 'R-2', "Fred's Place"],
  ['3-ED-50-54.6-E-171', 82.86, 5515, 'R-2', "Wright's Lake"],
  ['3-ED-50-57.8-E-172', 86.06, 5728, 'R-2', 'Strawberry'],
  ['3-ED-50-59.7-W-173', 87.97, 6158, 'R-2', 'Twin Bridges'],
  ['3-ED-50-59.71-E-174', 87.97, 6158, 'R-2', 'Twin Bridges'],
  ['3-ED-50-66.82-E-252', 94.98, 7401, 'R-0', 'Echo Summit (Holding only)', '2026-12-30', '05:58:00'],
  ['3-ED-50-70.02-W-253', 98.16, 6453, 'R-0', 'Chiapa (Holding only)', '2026-12-30', '05:58:00'],
  ['3-ED-50-70.42-W-175', 98.58, 6341, 'RC', 'Meyers', '2026-12-30', '04:30:00'],
].map((r) => cc('US-50', r));

const pad = ' _ _ _ _ _ _ _ _(15)8 _ (14)20';
export const cc395 = [
  ['9-INY-395-R 128.1-N-I22', 232.9, 4517, 'R-0', `Foot of Sherwin Grade / Gorge Rd.${pad}`],
  ['9-MNO-395-R 2.2-N-D00', 236.3, 5511, 'R-0', `16 Mi. N of Bishop${pad}`],
  ['9-MNO-395-R 3.3-N-D02', 237.5, 5823, 'R-1', `Sandshed / 17 Mi. N of Bishop${pad}`],
  ['9-MNO-395-R 10.6-N-D08', 244.7, 7040, 'R-1', `Toms Place / 25 Mi. N of Bishop${pad}`],
  ['9-MNO-395-30.7-N-D24', 264.5, 7572, 'R-1', `Scenic Loop Rd. / 4.5 Mi. N of Jct. 203${pad}`],
  ['9-MNO-395-34-N-D32', 267.9, 7519, 'R-2', `Crestview MTCE Stn. / 8 Mi. N of Jct. 203${pad}`],
  ['9-MNO-395-51.9-N-D44', 285.4, 6748, 'R-2', `Lee Vining / JNO High School${pad}`],
  ['9-MNO-395-69.9-S-D67', 303.4, 6870, 'R-2', `Jct. 270 / Bodie Rd.${pad}`],
  ['9-MNO-395-74.8-S-D69', 308.3, 6496, 'R-1', `1.5 Mi. S of Bridgeport${pad}`],
  ['9-MNO-395-120.2-S-D99', 353.7, 5049, 'R-1', `Nevada State Line${pad}`],
].map((r) => cc('US-395', r));

export const cc88 = [
  ['10-ALP-88-1.9-E-1', 97.99, 7880, 'ROAD CLOSED', 'EAST OF CAPLES LAKE - CARSON PASS', '2026-12-29', '19:50:00'],
  ['10-ALP-88-12.9-W-16W', 109.57, 7096, 'R-2', "PICKETT'S JUNCTION"],
].map((r) => cc('SR-88', r));

const no = { isCode1098: 'false' };
export const lcs = ({ index, route, from, to, a, z, type = 'Full', facility = 'Conventional Hwy', work = 'Emergency Work', start, end = 32503708740, indef = 'true', c97 = 'true', c98 = 'false', c22 = 'false' }) => ({
  lcs: {
    index, recordTimestamp: { recordDate: '2026-12-30', recordTime: '11:08:02' },
    location: { begin: { beginRoute: route, beginLocationName: from, beginMilepost: String(a) }, end: { endRoute: route, endLocationName: to, endMilepost: String(z) } },
    closure: {
      closureTimestamp: { closureStartEpoch: String(start), closureEndEpoch: String(end), isClosureEndIndefinite: indef },
      facility, typeOfClosure: type, typeOfWork: work, estimatedDelay: 'Not Reported',
      code1097: { isCode1097: c97 }, code1098: { ...no, isCode1098: c98 }, code1022: { isCode1022: c22 },
    },
  },
});
export const LCS50 = lcs({ index: 'T50AA-0001-2026-12-30-04:01:00', route: 'US-50', from: 'Sly Park Rd', to: 'Route 89 (South)', a: 59.836, z: 98.786, start: 1798632060 });
export const LCS50_NIGHTWORK = lcs({ index: 'C50BA-0003-2026-12-30-19:01:00', route: 'US-50', from: 'Bridal Veil Falls Rd', to: 'Alder Creek Rd', a: 65.605, z: 72.217, type: 'One-Way Traffic', work: 'Drainage Work', start: 1798686060, end: 1798725540, indef: 'false', c97: 'false' });
export const LCS395_REST = lcs({ index: 'T395CA-0001-2026-11-18-12:01:00', route: 'US-395', from: 'Route 395', to: 'Crestview Rest Area', a: 266.329, z: 266.387, facility: 'Rest Area', work: 'Winter Closure', start: 1795032060 });
export const LCS88 = lcs({ index: 'T88GA-0002-2026-12-29-17:01:00', route: 'SR-88', from: 'Dew Drop Road (East)', to: '', a: 'Not Reported', z: 'Not Reported', work: 'Heavy Snow', start: 1798592460 });

export const cms = (index, route, milepost, name, display, lines, inService = 'true') => ({
  cms: {
    index, inService, recordTimestamp: stamp,
    location: { route, milepost: String(milepost), locationName: name, direction: 'East' },
    message: {
      messageTimestamp: { messageDate: '2026-12-30', messageTime: '04:56:39' }, display,
      phase1: { phase1Line1: lines[0] ?? '', phase1Line2: lines[1] ?? '', phase1Line3: lines[2] ?? '' },
      phase2: { phase2Line1: lines[3] ?? '', phase2Line2: lines[4] ?? '', phase2Line3: lines[5] ?? '' },
    },
  },
});
export const cms3 = [
  cms('1229', 'US-50', 48.37, '001 - Placerville', '1 Page (Normal)', ['UNSTABLE SNOW ', 'US-50 CLOSED', 'AT SLY PARK']),
  cms('1231', 'US-50', 87.1, '007 - Twin Bridges', 'Blank', []),
  cms('1233', 'US-50', 103.75, '043 - 50/89 Jct', '2 Pages (Extended)', ['US50/ 89N /89S', 'CHAINS REQUIRED', '', 'WB-50 CLOSED', 'EBAY CLOSED']),
];
export const cms9 = [
  cms('V3', 'US-395', 247.79, '14 - US 395 NB Crowley Lake', '2 Pages (Extended)', ['SNOW/ICE', 'CHAINS REQUIRED', 'USE CAUTION', 'HIGH WINDS', 'HI-PROFILE VEHS', 'NOT RECOMMENDED']),
  cms('V8', 'US-395', 285.17, '8 - US 395 SB', '2 Pages (Extended)', ['', 'DON&apos;T DUI', '', '4 DUI DEATHS', '', 'EVERY DAY IN CA']),
];

const rwis = (index, name, milepost, elevation, t, [avg, spot, gust], date = '2026-12-30', time = '11:00:03') => ({
  rwis: {
    index, inService: 'true', recordTimestamp: { recordDate: date, recordTime: time },
    location: { route: 'US-395', locationName: `US-395 : ${name}`, milepost: String(milepost), elevation: String(elevation) },
    rwisData: {
      windData: { essAvgWindSpeed: String(avg), essSpotWindSpeed: String(spot), essMaxWindGustSpeed: String(gust) },
      temperatureData: { essTemperatureSensorTable: [{ essTemperatureSensorEntry: { essAirTemperature: String(t) } }] },
    },
  },
});
export const rwis9 = [
  rwis('4', 'Conway Summit', 297.167, 8146, -2, [240, 240, 240]),
  rwis('24', 'Obsidian Dome', 270.43, 8031, -56, [0, 4, 0], '2026-12-23', '17:00:04'),
  rwis('25', 'SR-108 Sonora Junction', 327.369, 6902, 27, [140, 87, 230]),
];

const ok = (data) => ({ ok: true, value: { data } });
/** The feeds as loadRoads() hands them over. */
export const liveFeeds = () => ({
  cc: { 3: ok(cc50), 9: ok(cc395), 10: ok(cc88) },
  lcs: { 3: ok([LCS50, LCS50_NIGHTWORK]), 9: ok([LCS395_REST]), 10: ok([LCS88]) },
  cms: { 3: ok(cms3), 9: ok(cms9), 10: ok([]) },
  rwis: { 9: ok(rwis9) },
});
export { ok };
