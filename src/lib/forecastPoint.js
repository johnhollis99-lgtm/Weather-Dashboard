// Forecast point: how well does the NWS grid cell describe the place picked?
//
// An NWS gridpoint forecast is for a ~2.5 km cell at that cell's MEAN terrain
// height. In the mountains the cell can sit hundreds of feet above or below
// the spot you care about, and temperature / snow amounts scale with that gap
// (Echo Summit's own cell is 925 ft below the summit — see passes.js).
//
// Pure. Elevations in, a flag out.

import { mToFt } from './units.js';

// More than this between the cell and the location → amber. 500 ft is about
// 1.5 °C (~3 °F) of standard-atmosphere temperature difference — enough to flip
// rain/snow near the snow level and to change a snowfall amount materially.
export const FORECAST_POINT_DELTA_FT = 500;

/**
 * @param {object} a
 * @param {number} a.gridElevationM      NWS forecastGridData properties.elevation.value
 * @param {number} a.locationElevationM  terrain at the picked point (Open-Meteo `elevation`,
 *                                       Copernicus DEM90 — keyless, already in every response)
 * @returns {{ gridFt, locationFt, deltaFt, flag: 'ok'|'amber'|'unknown', summary }}
 *   deltaFt = grid − location: positive means the forecast describes HIGHER ground
 *   (colder, snowier) than where you are.
 */
export function forecastPoint({ gridElevationM, locationElevationM }) {
  if (!Number.isFinite(gridElevationM) || !Number.isFinite(locationElevationM)) {
    return { gridFt: null, locationFt: null, deltaFt: null, flag: 'unknown', summary: 'Grid-cell elevation unavailable.' };
  }
  const gridFt = Math.round(mToFt(gridElevationM));
  const locationFt = Math.round(mToFt(locationElevationM));
  const deltaFt = gridFt - locationFt;
  const flag = Math.abs(deltaFt) > FORECAST_POINT_DELTA_FT ? 'amber' : 'ok';
  const dir = deltaFt > 0 ? 'above' : 'below';
  const summary =
    flag === 'amber'
      ? `The NWS forecast cell averages ${Math.abs(deltaFt).toLocaleString('en-US')} ft ${dir} this location — ` +
        `expect it to run ${deltaFt > 0 ? 'colder/snowier' : 'warmer/wetter'} than conditions here.`
      : `NWS forecast cell is within ${FORECAST_POINT_DELTA_FT} ft of this location (${deltaFt >= 0 ? '+' : ''}${deltaFt} ft).`;
  return { gridFt, locationFt, deltaFt, flag, summary };
}
