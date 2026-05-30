import fs from 'fs';
import path from 'path';

function configPath(rootDir) {
  return path.join(rootDir, 'config.json');
}

function explicitPortFromUrl(urlString) {
  if (!urlString) return null;
  try {
    const u = new URL(String(urlString).trim());
    if (u.port) return Number(u.port);
  } catch {
    /* ignore */
  }
  return null;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

/** Public URL origin as configured — do not inject the process listen port (reverse-proxy safe). */
function normalizePublicUrl(urlString, listenPort, fallbackHost = 'localhost') {
  if (!urlString) return `http://${fallbackHost}:${listenPort}`;
  try {
    const u = new URL(String(urlString).trim());
    if (LOCAL_HOSTS.has(u.hostname.toLowerCase()) && !u.port) {
      u.port = String(listenPort);
    }
    return u.origin;
  } catch {
    return `http://${fallbackHost}:${listenPort}`;
  }
}

/**
 * Only derive listen ports from public URLs on local dev hosts.
 * Production URLs (https://host or :443) must not override apiPort/panelPort.
 */
function deriveListenPortFromPublicUrl(urlString, fallbackPort) {
  const p = explicitPortFromUrl(urlString);
  if (p == null) return fallbackPort;
  try {
    const host = new URL(String(urlString).trim()).hostname.toLowerCase();
    if (!LOCAL_HOSTS.has(host)) return fallbackPort;
    if (p === 80 || p === 443) return fallbackPort;
    return p;
  } catch {
    return fallbackPort;
  }
}

function parseCorsEntryList(raw) {
  if (raw == null) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(/[\n,;]+/);
  return [...new Set(items.map((s) => String(s).trim()).filter(Boolean))];
}

export function normalizeCorsConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return { allowedOrigins: [], allowedHostnames: [] };
  }
  return {
    allowedOrigins: parseCorsEntryList(raw.allowedOrigins),
    allowedHostnames: parseCorsEntryList(raw.allowedHostnames),
  };
}

function hostnameMatchesAllowEntry(hostname, entry) {
  const host = String(hostname || '').toLowerCase();
  const rule = String(entry || '').trim().toLowerCase();
  if (!rule || !host) return false;
  if (rule.startsWith('*.')) {
    const suffix = rule.slice(1);
    return host === rule.slice(2) || host.endsWith(suffix);
  }
  if (host === rule) return true;
  return host.endsWith(`.${rule}`);
}

function getConfiguredPublicHostnames(config) {
  const hosts = new Set();
  for (const base of [getApiPublicBase(config), getPanelPublicBase(config)]) {
    if (base?.hostname) hosts.add(base.hostname.toLowerCase());
  }
  return hosts;
}

/** Whether a browser Origin header may call the API with credentials. */
export function isOriginAllowedForCors(requestOrigin, config) {
  if (!requestOrigin) return true;
  try {
    const req = new URL(requestOrigin);
    const cfg = normalizeConfig(config);
    const cors = normalizeCorsConfig(cfg.cors);

    for (const origin of cors.allowedOrigins) {
      try {
        if (new URL(origin).origin === requestOrigin) return true;
      } catch {
        if (hostnameMatchesAllowEntry(req.hostname, origin)) return true;
      }
    }

    for (const hostRule of cors.allowedHostnames) {
      if (hostnameMatchesAllowEntry(req.hostname, hostRule)) return true;
    }

    for (const host of getConfiguredPublicHostnames(cfg)) {
      if (req.hostname === host) return true;
    }

    const local = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
    if (local.has(req.hostname)) {
      for (const host of getConfiguredPublicHostnames(cfg)) {
        if (local.has(host)) return true;
      }
    }
  } catch {
    /* ignore */
  }
  return false;
}

/** Apply defaults and migrate legacy httpPort / publicUrl. */
export function normalizeConfig(raw) {
  const cfg = { ...raw };
  const legacyPort = cfg.httpPort != null ? Number(cfg.httpPort) : null;
  const legacyUrl = cfg.publicUrl ? String(cfg.publicUrl).trim() : null;

  const apiPortDefault = Number(cfg.apiPort ?? legacyPort) || 3847;
  cfg.apiPort = deriveListenPortFromPublicUrl(cfg.apiPublicUrl, apiPortDefault);

  if (cfg.panelPort == null) {
    cfg.panelPort = legacyPort != null ? legacyPort + 1 : cfg.apiPort + 1;
  }
  cfg.panelPort = deriveListenPortFromPublicUrl(
    cfg.panelPublicUrl,
    Number(cfg.panelPort) || cfg.apiPort + 1
  );
  if (cfg.panelPort === cfg.apiPort) cfg.panelPort = cfg.apiPort + 1;

  if (!cfg.apiPublicUrl) {
    cfg.apiPublicUrl = legacyUrl || `http://localhost:${cfg.apiPort}`;
  } else {
    cfg.apiPublicUrl = normalizePublicUrl(cfg.apiPublicUrl, cfg.apiPort);
  }
  if (!cfg.panelPublicUrl) {
    cfg.panelPublicUrl = legacyUrl || `http://localhost:${cfg.panelPort}`;
  } else {
    cfg.panelPublicUrl = normalizePublicUrl(cfg.panelPublicUrl, cfg.panelPort);
  }

  cfg.cors = normalizeCorsConfig(cfg.cors);

  if (cfg.ollama && typeof cfg.ollama === 'object') {
    const o = { ...cfg.ollama };
    if (o.baseUrl) o.baseUrl = String(o.baseUrl).trim().replace(/\/+$/, '');
    if (o.model) o.model = String(o.model).trim();
    if (o.requestTimeoutMs != null) {
      o.requestTimeoutMs = Math.max(5000, Number(o.requestTimeoutMs) || 15000);
    }
    if (o.chatTimeoutMs != null) {
      o.chatTimeoutMs = Math.max(30000, Number(o.chatTimeoutMs) || 300000);
    }
    if (o.numCtx != null) o.numCtx = Math.max(512, Math.min(8192, Number(o.numCtx) || 2048));
    if (o.numPredict != null) o.numPredict = Math.max(64, Math.min(4096, Number(o.numPredict) || 512));
    if (o.maxContextChars != null) {
      o.maxContextChars = Math.max(4000, Math.min(120000, Number(o.maxContextChars) || 32000));
    }
    cfg.ollama = o;
  }

  return cfg;
}

/** CORS Access-Control-Allow-Origin value (request origin when allowed, else panel default for non-browser). */
export function resolveCorsOrigin(requestOrigin, config) {
  const panelOrigin = getPanelPublicBase(config).origin;
  if (!requestOrigin) return panelOrigin;
  if (isOriginAllowedForCors(requestOrigin, config)) return requestOrigin;
  return null;
}

export function readPanelConfig(rootDir) {
  const p = configPath(rootDir);
  return normalizeConfig(JSON.parse(fs.readFileSync(p, 'utf8')));
}

export function writePanelConfig(rootDir, updates) {
  const p = configPath(rootDir);
  const current = readPanelConfig(rootDir);
  const merged = { ...current, ...updates };
  if (updates.cors != null) {
    merged.cors = { ...(current.cors || {}), ...updates.cors };
  }
  const next = normalizeConfig(merged);

  if (updates.apiPort != null) next.apiPort = Number(updates.apiPort);
  if (updates.panelPort != null) next.panelPort = Number(updates.panelPort);
  if (updates.apiPublicUrl != null) next.apiPublicUrl = String(updates.apiPublicUrl).trim();
  if (updates.panelPublicUrl != null) next.panelPublicUrl = String(updates.panelPublicUrl).trim();
  if (updates.bridgeToken != null && updates.bridgeToken !== '') {
    next.bridgeToken = String(updates.bridgeToken).trim();
  }

  delete next.httpPort;
  delete next.publicUrl;

  if (next.apiPort === next.panelPort) {
    throw new Error('API port and panel port must be different');
  }

  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, p);
  return next;
}

export function getApiPublicBase(config) {
  const cfg = normalizeConfig(config);
  try {
    return new URL(cfg.apiPublicUrl);
  } catch {
    return new URL(`http://localhost:${cfg.apiPort}`);
  }
}

export function getPanelPublicBase(config) {
  const cfg = normalizeConfig(config);
  try {
    return new URL(cfg.panelPublicUrl);
  } catch {
    return new URL(`http://localhost:${cfg.panelPort}`);
  }
}

/** WebSocket base URL for StaffBridge (always on API server). */
export function getBridgeWsBase(config) {
  const base = getApiPublicBase(config);
  const wsProto = base.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${base.host}/mc-bridge`;
}

export function buildBridgeConnectUrl(config, { serverId, serverName, bridgeType = 'paper' }) {
  const base = getBridgeWsBase(config);
  const cfg = normalizeConfig(config);
  const params = new URLSearchParams({
    token: cfg.bridgeToken || '',
    serverId,
    serverName: serverName || serverId,
    type: bridgeType || 'paper',
  });
  return `${base}?${params.toString()}`;
}

export function maskToken(token) {
  if (!token || token.length < 8) return '••••••••';
  return `${token.slice(0, 4)}••••${token.slice(-4)}`;
}

export function buildPluginConfigSnippet(config, server) {
  const cfg = normalizeConfig(config);
  const wsUrl = getBridgeWsBase(cfg);
  const lines = [
    '# StaffBridge — paste into plugins/StaffBridge/config.yml',
    `panel-url: "${wsUrl}"`,
    `bridge-token: "${cfg.bridgeToken || 'YOUR_BRIDGE_TOKEN'}"`,
    `server-id: "${server.slug}"`,
    `server-name: "${server.displayName || server.slug}"`,
    'reconnect-seconds: 5',
  ];
  if (server.bridgeType === 'velocity') {
    lines.push('# (Velocity proxy uses config.properties — see panel for Velocity snippet)');
  }
  return lines.join('\n');
}

export function buildVelocityConfigSnippet(config, server) {
  const wsUrl = getBridgeWsBase(config);
  const cfg = normalizeConfig(config);
  return [
    '# StaffBridgeVelocity — config.properties',
    `panel-url=${wsUrl}`,
    `bridge-token=${cfg.bridgeToken || 'YOUR_BRIDGE_TOKEN'}`,
    `server-id=${server.slug}`,
    `server-name=${server.displayName || server.slug}`,
    'reconnect-seconds=5',
  ].join('\n');
}

export function getPanelConfigForApi(rootDir, config) {
  const cfg = normalizeConfig(config || readPanelConfig(rootDir));
  const apiBase = getApiPublicBase(cfg);
  const panelBase = getPanelPublicBase(cfg);
  return {
    apiPort: cfg.apiPort,
    panelPort: cfg.panelPort,
    apiPublicUrl: cfg.apiPublicUrl,
    panelPublicUrl: cfg.panelPublicUrl,
    apiWebUrl: apiBase.origin,
    panelWebUrl: panelBase.origin,
    bridgeTokenSet: !!(cfg.bridgeToken && !cfg.bridgeToken.includes('CHANGE_ME')),
    bridgeTokenMasked: maskToken(cfg.bridgeToken),
    bridgeWsBase: getBridgeWsBase(cfg),
    portsSeparated: cfg.panelPort !== cfg.apiPort,
    trustProxy: cfg.trustProxy === true || cfg.trustProxy === 1 || cfg.trustProxy === '1',
    cors: cfg.cors,
  };
}

export function getPanelCorsOrigin(config) {
  return getPanelPublicBase(config).origin;
}

export function getTrustProxySetting(config) {
  const v = normalizeConfig(config).trustProxy;
  if (v === true || v === 1 || v === '1') return 1;
  if (v === false || v === 0 || v === '0' || v == null) return false;
  return v;
}
