/**
 * Background geocoding for world map join IPs (ip-api.com ~45 lookups/min).
 */

import { getSettings } from '../permissionService.js';
import { countPendingJoinGeoLookups, geocodePendingJoinIps } from './worldMap.js';

let geoInFlight = null;

async function runWorldGeoJob(ctx, reason) {
  if (geoInFlight) return geoInFlight;

  geoInFlight = (async () => {
    const { db } = ctx;
    try {
      const settings = getSettings(db);
      if (settings.worldGeoAutoEnabled === false) return;

      const pending = countPendingJoinGeoLookups(db);
      if (pending < 1) return;

      const batch = Math.max(1, Math.min(45, Number(settings.worldGeoAutoBatchSize) || 20));
      const result = await geocodePendingJoinIps(db, { limit: batch });

      if (result.processed > 0) {
        console.log(
          `[World Geo] ${reason}: geocoded ${result.processed} IP(s), ${result.remaining} remaining`
        );
        if (typeof db.save === 'function') db.save();
      }
    } catch (e) {
      console.warn(`[World Geo] Job failed (${reason}):`, e.message);
    } finally {
      geoInFlight = null;
    }
  })();

  return geoInFlight;
}

/**
 * Periodically resolve uncached public join IPs for the world map.
 */
export function startWorldGeoScheduler(ctx) {
  const settings = getSettings(ctx.db);
  if (settings.worldGeoAutoEnabled === false) {
    console.log('[World Geo] Auto-geocode disabled in settings');
    return;
  }

  const intervalMs = Math.max(
    60_000,
    Math.min(60 * 60_000, (Number(settings.worldGeoAutoIntervalMinutes) || 5) * 60_000)
  );

  const run = (reason) => {
    runWorldGeoJob(ctx, reason).catch(() => {});
  };

  setTimeout(() => run('startup'), 45_000);

  const interval = setInterval(() => run('interval'), intervalMs);
  if (interval.unref) interval.unref();

  const mins = intervalMs / 60_000;
  console.log(
    `[World Geo] Scheduler active — every ${mins} min, up to ${settings.worldGeoAutoBatchSize || 20} IP(s) per run`
  );
}
