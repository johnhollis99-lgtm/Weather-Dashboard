// One-time migration of saved unit preferences.
//
// mph became the only imperial wind unit on 2026-12-03 (knots are no longer
// displayed anywhere). Wind follows the °F/°C system toggle — imperial → mph,
// metric → m/s — so there is no separate wind-unit control. A stored wind
// preference of "kt" (key `wx.windUnit`) is rewritten to "mph" once; a system
// value that is not 'imperial' | 'metric' (e.g. a stray "kt") falls back to
// imperial. No build of this dashboard is known to have written either value;
// the migration exists so that if one did, it cannot resurrect knots.
//
// Pure apart from the storage object it is handed, so it is testable with a fake.

export const SYSTEM_KEY = 'wx.unitSystem';
export const WIND_KEY = 'wx.windUnit';
export const MIGRATED_KEY = 'wx.unitPrefsMigrated';
export const MIGRATION_VERSION = '2026-12-03-mph';

/**
 * @param {Storage} storage  localStorage or a fake with getItem/setItem
 * @returns {{ ran: boolean, changed: string[] }}
 */
export function migrateUnitPrefs(storage) {
  try {
    if (storage.getItem(MIGRATED_KEY) === MIGRATION_VERSION) return { ran: false, changed: [] };
    const changed = [];
    if (String(storage.getItem(WIND_KEY) ?? '').toLowerCase() === 'kt') {
      storage.setItem(WIND_KEY, 'mph');
      changed.push(WIND_KEY);
    }
    const sys = storage.getItem(SYSTEM_KEY);
    if (sys != null && sys !== 'imperial' && sys !== 'metric') {
      storage.setItem(SYSTEM_KEY, 'imperial');
      changed.push(SYSTEM_KEY);
    }
    storage.setItem(MIGRATED_KEY, MIGRATION_VERSION);
    return { ran: true, changed };
  } catch {
    return { ran: false, changed: [] }; // storage unavailable — nothing to migrate
  }
}
