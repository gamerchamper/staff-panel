import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import http from 'http';
import { openDatabase } from './db.js';
import { bootstrapStaffFromFile } from './staffStore.js';
import { McBridgeManager } from './mcBridgeManager.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createApiRoutes } from './routes/apiRoutes.js';
import { createAdminRoutes } from './routes/adminRoutes.js';
import { createTicketRoutes } from './routes/ticketRoutes.js';
import { createPlayerRoutes } from './routes/playerRoutes.js';
import { createPlayerHeadRoutes } from './routes/playerHeadRoutes.js';
import { createDiscordRoutes } from './routes/discordRoutes.js';
import { createPaymentRoutes } from './routes/paymentRoutes.js';
import { createPublicRoutes } from './routes/publicRoutes.js';
import { createReputationRoutes } from './routes/reputationRoutes.js';
import { createShareRoutes } from './routes/shareRoutes.js';
import {
  resolvePublicShare,
  buildShareOgMeta,
  renderSharePageHtml,
} from './services/shareLinks.js';
import { expireStalePunishments } from './services/punishmentRecords.js';
import { createAuthMiddleware } from './middleware/permissions.js';
import { wireBridgeEvents } from './bridgeHandlers.js';
import { startDiscordBot } from './discord/bot.js';
import { seedDatabase } from './seed.js';
import { migrateNewPermissions } from './migratePerms.js';
import { initTicketSequence } from './services/tickets.js';
import { backfillPlayerRegistry } from './services/playerProfile.js';
import { bindConsolePersistDb, flushConsolePersist } from './services/consolePersist.js';
import { runDatabaseMaintenance, logDatabaseMaintenance, getDatabaseStats } from './dbMaintenance.js';
import { reloadPermissions, getSettings } from './permissionService.js';
import { startComprehensionLeaderboardScheduler } from './services/comprehensionLeaderboardScheduler.js';
import { startWorldGeoScheduler } from './services/worldGeoScheduler.js';
import { ensureDefaultRarityCatalog, snapshotOnlinePlayerInventories } from './services/inventoryEconomy.js';
import {
  configureOllamaFromApp,
  getOllamaStatus,
  ollamaOptsFromConfig,
  startOllamaAutoSetup,
} from './services/ollamaAi.js';
import { createIpAllowlistMiddleware } from './middleware/ipAllowlist.js';
import { createPanelPublicApiGuard } from './middleware/panelPublicApi.js';
import {
  normalizeConfig,
  resolveCorsOrigin,
  getApiPublicBase,
  getPanelPublicBase,
  getTrustProxySetting,
} from './services/panelConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, '..');

function loadConfig() {
  const configPath = path.join(rootDir, 'config.json');
  if (!fs.existsSync(configPath)) {
    console.error('Missing config.json — copy config.example.json to config.json');
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const config = normalizeConfig(raw);
  configureOllamaFromApp(config);
  console.log(`[Config] ${configPath}`);
  console.log(
    `[Config] API  port ${config.apiPort} → ${config.apiPublicUrl}  |  Panel port ${config.panelPort} → ${config.panelPublicUrl}`
  );
  const ollama = ollamaOptsFromConfig(config);
  if (ollama.baseUrl || ollama.model) {
    console.log(
      `[Config] Ollama ${ollama.baseUrl || 'http://127.0.0.1:11434'} model ${ollama.model || 'phi3:mini'}${ollama.autoSetup === false ? ' (auto-setup off)' : ''}`
    );
  }
  return config;
}

function migrateStaffGroups(db) {
  const rows = db.prepare('SELECT id, role, group_id FROM staff WHERE group_id IS NULL').all();
  for (const s of rows) {
    const g = db.prepare('SELECT id FROM groups WHERE slug = ?').get(s.role || 'helper');
    if (g) db.prepare('UPDATE staff SET group_id = ? WHERE id = ?').run(g.id, s.id);
  }
}

function applyTrustProxy(app, config) {
  const trust = getTrustProxySetting(config);
  if (trust !== false) app.set('trust proxy', trust);
}

function panelCorsMiddleware(config) {
  return (req, res, next) => {
    const allowOrigin = resolveCorsOrigin(req.headers.origin, config);
    if (allowOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(allowOrigin ? 204 : 403);
    next();
  };
}

function createApiApp(ctx) {
  const app = express();
  applyTrustProxy(app, ctx.config);
  app.use((req, res, next) => {
    if (req.path === '/config.json' || req.path.endsWith('/config.json')) {
      return res.status(404).json({ error: 'Not found' });
    }
    next();
  });
  app.use(panelCorsMiddleware(ctx.config));
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(createIpAllowlistMiddleware(ctx.db));

  app.use('/api/public', createPublicRoutes(ctx));
  app.use('/api/shares', createShareRoutes(ctx));
  app.use('/api/auth', createAuthRoutes(ctx));
  app.use('/api/player-heads', createPlayerHeadRoutes(ctx));
  app.use('/api', createApiRoutes(ctx));
  app.use('/api/admin', createAdminRoutes(ctx));
  app.use('/api/tickets', createTicketRoutes(ctx));
  app.use('/api/reputation', createReputationRoutes(ctx));
  app.use('/api/players', createPlayerRoutes(ctx));
  app.use('/api/discord', createDiscordRoutes(ctx));
  app.use('/api/admin/payments', createPaymentRoutes(ctx));

  app.use((req, res) => {
    if (req.path.startsWith('/api') || req.path === '/mc-bridge') {
      return res.status(404).json({ error: 'Not found' });
    }
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}

function createPanelApp(ctx) {
  const publicDir = path.join(rootDir, 'public');
  const app = express();
  applyTrustProxy(app, ctx.config);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(cookieParser());
  app.use(createIpAllowlistMiddleware(ctx.db));
  app.use(createPanelPublicApiGuard());
  app.use('/api/player-heads', createPlayerHeadRoutes(ctx));
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'Not found',
      hint: 'Use the API host (runtime-config.json apiUrl) for authenticated /api routes.',
    });
  });

  app.get('/records', (_req, res) => {
    res.sendFile(path.join(publicDir, 'records.html'));
  });

  app.get('/rep/staff/:username', (req, res) => {
    const u = encodeURIComponent(String(req.params.username || '').trim());
    res.redirect(302, `/staff/${u}`);
  });

  app.get('/rep/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    if (!/^[a-f0-9]{48}$/i.test(token)) {
      return res.status(400).type('html').send('<p>Invalid reputation link.</p>');
    }
    res.sendFile(path.join(publicDir, 'rep.html'));
  });

  app.get('/share/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    if (!/^[a-f0-9]{48}$/i.test(token)) {
      return res.status(400).type('html').send('<p>Invalid share link.</p>');
    }
    const panelOrigin = getPanelPublicBase(ctx.config).origin;
    const apiOrigin = getApiPublicBase(ctx.config).origin;
    const preview = resolvePublicShare(ctx.db, token, { incrementView: false });
    if (!preview.ok) {
      return res
        .status(preview.status || 404)
        .type('html')
        .send(
          `<!DOCTYPE html><html><body style="font-family:system-ui;background:#0a0606;color:#f5ebe8;padding:2rem"><h1>Link unavailable</h1><p>${preview.error}</p></body></html>`
        );
    }
    const meta = buildShareOgMeta(preview.payload, panelOrigin, token);
    res.type('html').send(renderSharePageHtml({ token, meta, apiOrigin }));
  });

  app.get('/runtime-config.json', (_req, res) => {
    const apiOrigin = getApiPublicBase(ctx.config).origin;
    const panelOrigin = getPanelPublicBase(ctx.config).origin;
    res.json({
      apiUrl: apiOrigin,
      panelUrl: panelOrigin,
      apiPort: ctx.config.apiPort,
      panelPort: ctx.config.panelPort,
    });
  });

  app.use(express.static(publicDir));
  app.get('*', (req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}

async function main() {
  const config = loadConfig();
  const dataDir = path.join(rootDir, config.dataDir || 'data');
  const db = await openDatabase(dataDir);

  try {
    const stats = getDatabaseStats(db);
    console.log(
      `[DB] Loaded — chat ${stats.chatRows.toLocaleString()} rows, console ${stats.consoleRows.toLocaleString()} rows, cases ${stats.caseRows}`
    );
    logDatabaseMaintenance(runDatabaseMaintenance(db, { vacuum: true }));
    if (typeof db.save === 'function') db.save();
  } catch (e) {
    console.warn('[DB] Startup maintenance failed:', e.message);
  }

  seedDatabase(db);
  initTicketSequence();
  ensureDefaultRarityCatalog(db);
  migrateNewPermissions(db);
  migrateStaffGroups(db);
  backfillPlayerRegistry(db);
  reloadPermissions(db);

  const staffFile = path.join(rootDir, config.staffUsersFile || 'staff-users.txt');
  const boot = bootstrapStaffFromFile(db, staffFile);
  if (boot.imported > 0) {
    console.log(`[Staff] ${boot.message}`);
  }

  const bridge = new McBridgeManager(config.bridgeToken);
  const auth = createAuthMiddleware({ db, config });
  const settings = getSettings(db);

  bindConsolePersistDb(db);

  const ctx = {
    config,
    db,
    bridge,
    auth,
    settings,
    rootDir,
    dataDir,
  };

  startComprehensionLeaderboardScheduler(ctx);
  startWorldGeoScheduler(ctx);

  const shutdown = () => {
    flushConsolePersist();
    try {
      db.close();
    } catch (e) {
      console.error('[DB] Shutdown save failed:', e.message);
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  process.on('unhandledRejection', (reason) => {
    console.error('[Panel] Unhandled rejection:', reason?.message || reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[Panel] Uncaught exception:', err?.message || err);
  });

  const maintenanceInterval = setInterval(() => {
    try {
      logDatabaseMaintenance(runDatabaseMaintenance(db, { vacuum: false }));
      if (typeof db.save === 'function') db.save();
    } catch (e) {
      console.warn('[DB] Periodic maintenance failed:', e.message);
    }
  }, 6 * 60 * 60 * 1000);
  if (maintenanceInterval.unref) maintenanceInterval.unref();

  wireBridgeEvents(ctx);

  const runEconomySnapshots = async () => {
    try {
      const settings = getSettings(ctx.db);
      if (settings.economyMonitorEnabled === false) return;
      if (!ctx.bridge.anyOnline()) return;
      const result = await snapshotOnlinePlayerInventories(ctx.db, ctx.bridge);
      if (result.reason) {
        console.log(`[Economy] Snapshot skipped: ${result.reason}`);
      } else if (result.anomalyCount > 0 || result.errors > 0) {
        console.log(
          `[Economy] Snapshots: ${result.scanned} players, ${result.anomalyCount} anomaly(ies), ${result.errors} error(s)`
        );
      }
    } catch (e) {
      console.warn('[Economy] Snapshot job failed:', e.message);
    }
  };

  setTimeout(() => runEconomySnapshots(), 60_000);
  let economyIntervalMs = 10 * 60 * 1000;
  try {
    const mins = getSettings(ctx.db).economySnapshotMinutes;
    if (Number.isFinite(mins) && mins >= 5) economyIntervalMs = mins * 60 * 1000;
  } catch {
    /* use default */
  }
  const economyInterval = setInterval(runEconomySnapshots, economyIntervalMs);
  if (economyInterval.unref) economyInterval.unref();

  setInterval(() => {
    try {
      const n = expireStalePunishments(db);
      if (n > 0) console.log(`[Punishments] Expired ${n} record(s)`);
    } catch (e) {
      console.error('[Punishments] Expiry job failed:', e.message);
    }
  }, 60_000);

  const apiApp = createApiApp(ctx);
  const panelApp = createPanelApp(ctx);
  const apiServer = http.createServer(apiApp);
  const panelServer = http.createServer(panelApp);

  bridge.attach(apiServer);

  const onReady = async () => {
    try {
      ctx.discordClient = await startDiscordBot(ctx);
      if (ctx.discordClient) {
        console.log('[Discord] Bot connected');
      } else {
        console.log('[Discord] Bot not started — configure token in Settings (owner)');
      }
    } catch (e) {
      console.error('[Discord] Failed to start:', e.message);
    }
    const ollamaOpts = ollamaOptsFromConfig(ctx.config);
    getOllamaStatus({ ...ollamaOpts, autoSetup: false })
      .then((status) => {
        if (status.connected && status.modelAvailable) {
          console.log(`[AI] Ollama ready (${status.model}) at ${status.baseUrl}`);
        } else if (status.reason) {
          console.log(`[AI] Ollama: ${status.reason}`);
        }
      })
      .catch((e) => {
        console.warn('[AI] Status check failed:', e.message);
      });
    if (ollamaOpts.autoSetup !== false) {
      startOllamaAutoSetup(ollamaOpts).catch((e) => {
        console.warn('[AI] Auto-setup failed:', e.message);
      });
    }
  };

  let apiReady = false;
  let panelReady = false;
  const maybeReady = () => {
    if (apiReady && panelReady) onReady();
  };

  apiServer.listen(config.apiPort, () => {
    console.log(`[API]    ${getApiPublicBase(config).origin}  (bridge: /mc-bridge)`);
    apiReady = true;
    maybeReady();
  });

  panelServer.listen(config.panelPort, () => {
    console.log(`[Panel]  ${getPanelPublicBase(config).origin}`);
    console.log(`[Staff]  Users file: ${staffFile}`);
    console.log(`[Staff]  Inventory: ${settings.inventoryEnabled ? 'enabled' : 'disabled'}`);
    panelReady = true;
    maybeReady();
  });
}

main().catch((err) => {
  console.error('[Panel] Fatal:', err);
  process.exit(1);
});
