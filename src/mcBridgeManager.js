import { WebSocketServer } from 'ws';
import { EventEmitter } from 'events';

/**
 * Manages multiple Minecraft/Velocity bridge connections (one per server id).
 */
export class McBridgeManager extends EventEmitter {
  /** @type {Map<string, ServerBridge>} */
  #servers = new Map();

  constructor(bridgeToken) {
    super();
    this.bridgeToken = bridgeToken;
  }

  attach(httpServer) {
    this.wss = new WebSocketServer({ server: httpServer, path: '/mc-bridge' });
    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '', 'http://localhost');
      if (url.searchParams.get('token') !== this.bridgeToken) {
        ws.close(4001, 'Unauthorized');
        return;
      }
      const serverId = url.searchParams.get('serverId') || 'default';
      const serverName = url.searchParams.get('serverName') || serverId;
      const bridgeType = url.searchParams.get('type') || 'paper';

      const existing = this.#servers.get(serverId);
      if (existing) {
        try {
          existing.ws.close();
        } catch {
          /* ignore */
        }
      }

      const bridge = new ServerBridge(serverId, serverName, bridgeType, ws);
      this.#servers.set(serverId, bridge);

      ws.on('message', (raw) => bridge.handleMessage(raw.toString(), this));
      ws.on('close', () => {
        if (this.#servers.get(serverId) === bridge) {
          this.#servers.delete(serverId);
          this.emit('disconnected', { serverId });
        }
      });

      this.emit('connected', { serverId, serverName, bridgeType });
    });
  }

  get(serverId) {
    return this.#servers.get(serverId);
  }

  list() {
    return [...this.#servers.values()].map((b) => ({
      serverId: b.serverId,
      serverName: b.serverName,
      bridgeType: b.bridgeType,
      online: b.isOnline(),
      lastHeartbeat: b.lastHeartbeat,
      pluginVersion: b.serverInfo?.pluginVersion || null,
      capabilities: b.serverInfo?.capabilities || null,
      info: b.serverInfo,
    }));
  }

  getCapabilities(serverId) {
    const b = this.#servers.get(serverId);
    if (!b) return [];
    const caps = b.serverInfo?.capabilities;
    if (Array.isArray(caps)) return caps;
    if (caps && typeof caps === 'object') return [...caps];
    return [];
  }

  velocityNeedsUpgrade(serverId) {
    const b = this.#servers.get(serverId);
    if (!b || b.bridgeType !== 'velocity') return false;
    const caps = this.getCapabilities(serverId);
    if (caps.length > 0) return !caps.includes('console_command');
    const ver = String(b.serverInfo?.pluginVersion || '0');
    const parts = ver.split('.').map((n) => Number(n) || 0);
    if (parts[0] < 1) return true;
    if (parts[0] === 1 && (parts[1] || 0) < 2) return true;
    return false;
  }

  /** Whether the connected Velocity proxy reports support for a bridge action. */
  velocitySupportsAction(serverId, action) {
    const b = this.#servers.get(serverId);
    if (!b || b.bridgeType !== 'velocity' || !b.isOnline()) return false;
    const caps = this.getCapabilities(serverId);
    if (caps.length > 0) return caps.includes(action);
    const ver = String(b.serverInfo?.pluginVersion || '0');
    const parts = ver.split('.').map((n) => Number(n) || 0);
    if (action === 'punish') {
      return parts[0] > 1 || (parts[0] === 1 && (parts[1] || 0) >= 3);
    }
    if (action === 'console_command' || action === 'console_history') {
      return parts[0] > 1 || (parts[0] === 1 && (parts[1] || 0) >= 2);
    }
    return true;
  }

  findVelocityId() {
    const row = this.list().find((s) => s.online && s.bridgeType === 'velocity');
    return row?.serverId || null;
  }

  anyOnline() {
    return [...this.#servers.values()].some((b) => b.isOnline());
  }

  listOnlinePaper() {
    return [...this.#servers.values()].filter((b) => b.isOnline() && b.bridgeType !== 'velocity');
  }

  /**
   * When the selected bridge is Velocity, route paper-only actions to a backend game server.
   * @returns {{ serverId: string, routed: boolean, requestedServerId?: string, backendServerName?: string }}
   */
  resolveBridgeServerId(serverId, action, options = {}) {
    const b = this.#servers.get(serverId);
    if (!b?.isOnline()) throw new Error(`Server '${serverId}' is not connected`);
    if (b.bridgeType !== 'velocity' || !McBridgeManager.paperOnlyActions.has(action)) {
      return { serverId, routed: false, requestedServerId: serverId };
    }

    const paperOnline = this.listOnlinePaper();
    if (paperOnline.length === 0) {
      throw new Error(
        'No backend Paper server connected. Link a game server with StaffBridge for files and in-game actions.'
      );
    }

    const preferSlug = String(options.filesDefaultServer || '').trim();
    const preferred = preferSlug ? paperOnline.find((s) => s.serverId === preferSlug) : null;
    const target = preferred || paperOnline[0];
    return {
      serverId: target.serverId,
      routed: true,
      requestedServerId: serverId,
      backendServerName: target.serverName,
    };
  }

  /** Actions that require a backend Paper/Spigot server (not the Velocity proxy). */
  static paperOnlyActions = new Set([
    'inventory',
    'command',
    'fs_list',
    'fs_read',
    'fs_write',
  ]);

  /**
   * Request on first online server, or specific server.
   */
  async request(action, payload = {}, serverId = null, options = {}) {
    if (serverId) {
      const resolved = this.resolveBridgeServerId(serverId, action, options);
      const b = this.#servers.get(resolved.serverId);
      if (!b?.isOnline()) throw new Error(`Server '${resolved.serverId}' is not connected`);
      return b.request(action, payload);
    }
    const online = [...this.#servers.values()].filter((b) => b.isOnline());
    if (online.length === 0) throw new Error('No Minecraft servers connected');
    const paper = online.filter((b) => b.bridgeType !== 'velocity');
    const pool = paper.length > 0 ? paper : online;
    return pool[0].request(action, payload);
  }
}

class ServerBridge {
  constructor(serverId, serverName, bridgeType, ws) {
    this.serverId = serverId;
    this.serverName = serverName;
    this.bridgeType = bridgeType;
    this.ws = ws;
    this.lastHeartbeat = Date.now();
    this.serverInfo = { players: [], onlineCount: 0 };
    this.#pending = new Map();
    this.#seq = 0;
  }

  #pending;
  #seq;

  handleMessage(raw, manager) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'event') {
      const data = { ...msg.data, serverId: this.serverId, serverName: this.serverName };
      if (msg.event === 'heartbeat') {
        this.lastHeartbeat = Date.now();
        this.serverInfo = msg.data;
      }
      manager.emit(msg.event, data);
      return;
    }
    if (msg.type === 'request' && msg.action && msg.id) {
      manager.emit('bridge_request', {
        action: msg.action,
        payload: msg.data || msg.payload || {},
        id: msg.id,
        serverId: this.serverId,
        serverName: this.serverName,
        respond: (ok, data, error) => {
          if (this.ws.readyState !== 1) return;
          this.ws.send(
            JSON.stringify({
              id: msg.id,
              ok: !!ok,
              ...(data ? { data } : {}),
              ...(error ? { error } : {}),
            })
          );
        },
      });
      return;
    }
    if (msg.id && this.#pending.has(msg.id)) {
      const p = this.#pending.get(msg.id);
      clearTimeout(p.timer);
      this.#pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.data);
      else p.reject(new Error(msg.error || 'Bridge error'));
    }
  }

  request(action, payload = {}, timeoutMs = 8000) {
    if (this.ws.readyState !== 1) {
      return Promise.reject(new Error('Server socket not open'));
    }
    const id = `req-${this.serverId}-${++this.#seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('Request timed out'));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, action, payload }));
    });
  }

  reply(id, ok, data, error) {
    const msg = { id, ok };
    if (data) msg.data = data;
    if (error) msg.error = error;
    this.ws.send(JSON.stringify(msg));
  }

  isOnline() {
    return this.ws.readyState === 1 && Date.now() - this.lastHeartbeat < 20000;
  }
}
