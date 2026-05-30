import { WebSocketServer } from 'ws';
import { EventEmitter } from 'events';

export class McBridge extends EventEmitter {
  /** @type {import('ws').WebSocket | null} */
  #socket = null;
  /** @type {Map<string, { resolve: Function, reject: Function, timer: NodeJS.Timeout }>} */
  #pending = new Map();
  #seq = 0;

  /**
   * @param {string} token
   */
  constructor(token) {
    super();
    this.token = token;
    this.connected = false;
    this.lastHeartbeat = 0;
    this.serverInfo = { online: [], maxPlayers: 0, motd: '' };
  }

  /**
   * @param {import('http').Server} httpServer
   */
  attach(httpServer) {
    this.wss = new WebSocketServer({ server: httpServer, path: '/mc-bridge' });
    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '', 'http://localhost');
      const auth = url.searchParams.get('token');
      if (auth !== this.token) {
        ws.close(4001, 'Unauthorized');
        return;
      }
      if (this.#socket) {
        try {
          this.#socket.close();
        } catch {
          /* ignore */
        }
      }
      this.#socket = ws;
      this.connected = true;
      this.emit('connected');
      ws.on('message', (raw) => this.#onMessage(raw.toString()));
      ws.on('close', () => {
        if (this.#socket === ws) {
          this.#socket = null;
          this.connected = false;
          this.emit('disconnected');
        }
      });
      ws.on('error', () => {});
    });
  }

  #onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'event') {
      this.emit(msg.event, msg.data);
      if (msg.event === 'heartbeat') {
        this.lastHeartbeat = Date.now();
        this.serverInfo = msg.data;
      }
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

  /**
   * @param {string} action
   * @param {object} payload
   * @param {number} timeoutMs
   */
  request(action, payload = {}, timeoutMs = 8000) {
    if (!this.#socket || this.#socket.readyState !== 1) {
      return Promise.reject(new Error('Minecraft server not connected'));
    }
    const id = `req-${++this.#seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('Request timed out'));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.#socket.send(JSON.stringify({ id, action, payload }));
    });
  }

  isOnline() {
    return this.connected && Date.now() - this.lastHeartbeat < 15000;
  }
}
