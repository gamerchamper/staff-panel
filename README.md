# Normal Staff Panel v2

Staff moderation platform for Minecraft networks: **web panel**, **Discord bot**, **Paper StaffBridge**, and **Velocity StaffBridge**.

## Features

- **Multi-server** — each Paper/Velocity backend connects with its own `server-id`; owner toggles which servers show in chat
- **Owner rank** — full control: staff users, groups, permissions, sessions, login logs, panel settings
- **Dynamic permissions** — editable groups in the web panel (stored in SQLite)
- **LuckPerms chat** — prefix, suffix, primary group, and display name in chat log (Minecraft color codes rendered)
- **Chat auto-refresh** — configurable interval; incremental polling
- **Login auditing** — IP, browser, OS, device on every sign-in; owner views all sessions and can revoke them
- **Inventory** — disabled by default; owner can re-enable in Settings
- **2FA (TOTP)** — any authenticator app
- **Discord** — `/link` and `/mc` moderation commands

## Quick start

### 1. Staff panel (Node.js 20+)

```bash
cd StaffPanel
npm install
npm run setup
# Edit config.json — sessionSecret, bridgeToken, discord.*
# Edit staff-users.txt — change default passwords (includes owner account)
npm start
```

- **Web UI:** http://localhost:3848 (panel port)
- **API + bridge:** http://localhost:3847 (api port — plugins connect here)

Default accounts (after first boot from `staff-users.txt`):

| User | Password | Group |
|------|----------|-------|
| owner | changeme | Owner (all permissions) |
| admin | changeme | Admin |
| moderator | changeme | Moderator |
| helper | changeme | Helper |

### 2. Paper backend plugin

```bash
cd plugin/StaffBridge
./gradlew build
cp build/libs/StaffBridge-*.jar /path/to/server/plugins/
```

`plugins/StaffBridge/config.yml`:

```yaml
panel-url: "ws://127.0.0.1:3847/mc-bridge"
bridge-token: "<same as config.json bridgeToken>"
server-id: "survival"
server-name: "Survival"
```

Requires **LuckPerms** (optional but recommended for formatted chat).

### 3. Velocity proxy plugin (optional)

```bash
cd plugin/StaffBridgeVelocity
./gradlew build
cp build/libs/StaffBridgeVelocity-*.jar /path/to/velocity/plugins/
```

Edit `plugins/staffbridgevelocity/config.properties` — same `bridge-token`, set `server-id=velocity`.

Install **LuckPerms** on the proxy for proxy-level chat formatting.

**Velocity bridge (v1.0.2+)** forwards to the panel:

- Proxy chat (`channel=proxy`)
- Player logins with **IP** (for Players → IPs / alts)
- `/msg`, `/tell`, `/w`, `/r`, etc. run on the proxy
- **Proxy console** (live log + run Velocity commands from the panel)
- Network-wide **online list** (per-backend server in heartbeat)
- `/staffbridge reload` and `/staffbridge status` (permission `staffbridge.admin`)

Punishments, backend game console, files, and inventories still require **StaffBridge on backend Paper** servers; the panel routes those to Paper bridges automatically.

### 4. Discord

1. Discord Developer Portal → bot token → `config.json`
2. Set `discord.clientId`, `discord.guildId`
3. Staff: web panel → Discord → generate code → `/link <code>` in Discord

## Owner panel sections

| Section | Permission |
|---------|------------|
| Staff users | `staff.users.manage` |
| Groups & permissions | `staff.groups.manage` |
| Linked servers (chat visibility) | `staff.servers.manage` |
| Sessions | `staff.sessions.view` |
| Login history | `staff.logins.view` |
| Settings (inventory, chat refresh) | `staff.settings.manage` |

## Bridge connection URL

Plugins connect automatically with query params:

```
ws://host:3847/mc-bridge?token=...&serverId=survival&serverName=Survival&type=paper
```

Velocity uses `type=velocity`.

## Security

- Change all default passwords immediately
- Use HTTPS reverse proxy in production (`apiPublicUrl` / `panelPublicUrl` in config.json). These are the **browser-facing** URLs (e.g. `https://apipanel.example.com`) and are **not** rewritten to match `apiPort` / `panelPort` when behind Cloudflare or nginx.
- Set `trustProxy: true` when the panel sits behind a reverse proxy so cookies and IP allowlists see real client IPs.
- Add every public panel/API hostname under `cors.allowedHostnames` (or full origins in `cors.allowedOrigins`) when the UI and API are on different hosts.
- Proxy `/api/*` to the Node API process — do **not** serve `config.json` as a static file on API routes (that exposes secrets).
- The **panel** host only serves public `/api/player-heads/*` (no staff auth). All other `/api/*` calls must go to `apiPublicUrl` (the UI uses `Authorization: Bearer` from login). Do not proxy the full API onto the panel hostname.
- Enable 2FA for owner/admin accounts
- Keep `bridge-token` secret — it authorizes full server control

## Project layout

```
StaffPanel/
  src/           Node server
  public/        Web UI
  plugin/
    StaffBridge/         Paper plugin
    StaffBridgeVelocity/ Velocity plugin
  staff-users.txt
  config.json
```
