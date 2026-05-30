import path from 'path';
import { getSettings } from '../permissionService.js';
import { getPlayerPlanSettings } from './playerPlan.js';
import { buildComprehensionLeaderboard } from './playerComprehension.js';
import {
  LEADERBOARD_REFRESH_INTERVAL_MS,
  initLeaderboardCache,
  isLeaderboardCacheStale,
  planCacheKey,
} from './comprehensionLeaderboardCache.js';

let refreshInFlight = null;

async function runLeaderboardRefresh(ctx, reason) {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const settings = getSettings(ctx.db);
      const planCfg = getPlayerPlanSettings(settings);
      if (!planCfg.configured) return;

      await buildComprehensionLeaderboard(ctx.db, {
        settings,
        config: ctx.config,
        discordClient: ctx.discordClient,
        dataDir: ctx.dataDir,
        refresh: true,
        background: true,
        defaultChatServer: settings.chatDefaultServer,
      });
      console.log(`[Comprehension LB] Background refresh complete (${reason})`);
    } catch (e) {
      console.warn(`[Comprehension LB] Background refresh failed (${reason}):`, e.message);
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

/**
 * Load disk cache on startup; refresh when stale; repeat every few hours.
 */
export function startComprehensionLeaderboardScheduler(ctx) {
  const dataDir = ctx.dataDir;
  if (!dataDir) return;

  initLeaderboardCache(dataDir);

  const scheduleStartupRefresh = () => {
    const settings = getSettings(ctx.db);
    const planCfg = getPlayerPlanSettings(settings);
    if (!planCfg.configured) return;

    const key = planCacheKey(planCfg);
    if (isLeaderboardCacheStale(dataDir, key)) {
      setTimeout(() => runLeaderboardRefresh(ctx, 'startup'), 20_000);
    }
  };

  scheduleStartupRefresh();

  const interval = setInterval(
    () => runLeaderboardRefresh(ctx, 'interval'),
    LEADERBOARD_REFRESH_INTERVAL_MS
  );
  if (interval.unref) interval.unref();

  const hours = LEADERBOARD_REFRESH_INTERVAL_MS / (60 * 60 * 1000);
  console.log(`[Comprehension LB] Scheduler active — refresh every ${hours}h`);
}
