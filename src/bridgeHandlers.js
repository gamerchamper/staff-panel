import path from 'path';
import { upsertLinkedServer } from './staffStore.js';
import { appendChatArchive } from './services/chatArchive.js';
import { appendLine } from './services/consoleStore.js';
import { persistConsoleLine } from './services/consolePersist.js';
import { upsertPlayer } from './services/playerProfile.js';
import { invalidateWorldMapCache } from './services/worldMap.js';
import { savePlayerSkin, syncSkinsFromHeartbeat } from './services/playerSkins.js';
import { recordPunishmentFromBridge } from './services/punishments.js';
import { recordModerationEvent } from './services/moderationFeed.js';
import {
  syncPunishmentToVelocity,
  syncActiveNetworkBansToVelocity,
  shouldSyncType,
} from './services/punishmentSync.js';
import { getSettings } from './permissionService.js';
import { finalizePunishmentCase } from './services/punishmentCaseFlow.js';
import { consumeMinecraftLinkCode, audit } from './staffStore.js';

export function wireBridgeEvents(ctx) {
  const { db, bridge } = ctx;

  bridge.on('connected', ({ serverId, serverName, bridgeType }) => {
    try {
      upsertLinkedServer(db, serverId, serverName);
    } catch (err) {
      console.error('[bridge] linked server upsert failed:', err.message);
    }
    if (bridgeType === 'velocity') {
      const bridgeOpts = { filesDefaultServer: getSettings(db).filesDefaultServer };
      syncActiveNetworkBansToVelocity(db, bridge, bridgeOpts).catch((err) => {
        console.error('[bridge] velocity ban sync failed:', err.message);
      });
    }
  });

  bridge.on('chat', (data) => {
    try {
      handleChatEvent(ctx, data);
    } catch (err) {
      console.error('[bridge] chat persist failed:', err.message);
    }
  });

  bridge.on('player_join', (data) => {
    try {
      upsertPlayer(db, {
        uuid: data.uuid,
        username: data.player,
        ip: data.ip,
        serverId: data.serverId,
        serverName: data.serverName,
      });
      invalidateWorldMapCache();
      if (data.skinTexture) {
        savePlayerSkin(db, {
          uuid: data.uuid,
          username: data.player,
          skinTexture: data.skinTexture,
        });
      }
    } catch (err) {
      console.error('[bridge] player_join failed:', err.message);
    }
  });

  bridge.on('player_skin', (data) => {
    try {
      if (data.uuid && data.skinTexture) {
        savePlayerSkin(db, {
          uuid: data.uuid,
          username: data.player,
          skinTexture: data.skinTexture,
        });
      }
    } catch (err) {
      console.error('[bridge] player_skin failed:', err.message);
    }
  });

  bridge.on('heartbeat', (data) => {
    try {
      syncSkinsFromHeartbeat(db, data);
    } catch (err) {
      console.error('[bridge] heartbeat skin sync failed:', err.message);
    }
  });

  bridge.on('moderation_event', (data) => {
    try {
      recordModerationEvent(db, data);
    } catch (err) {
      console.error('[bridge] moderation_event failed:', err.message);
    }
  });

  bridge.on('punishment', (data) => {
    try {
      const result = recordPunishmentFromBridge(db, data);
      if (result && !result.duplicate) {
        finalizePunishmentCase(ctx, result).catch((err) => {
          console.error('[bridge] ingame case discord:', err.message);
        });
        const origin = bridge.get(data.serverId);
        if (origin?.bridgeType !== 'velocity' && shouldSyncType(data.type)) {
          const bridgeOpts = { filesDefaultServer: getSettings(db).filesDefaultServer };
          syncPunishmentToVelocity(
            bridge,
            {
              type: data.type,
              playerName: result.playerName,
              reason: result.reason,
              staffUsername: result.staffUsername,
              expiresAt: result.expiresAt,
              ip: data.ip ?? null,
              punishmentUid: result.punishmentUid,
            },
            { banKickText: data.banKickText, kickMessage: data.kickMessage, bridgeOpts }
          ).catch((err) => {
            console.error('[bridge] velocity punishment sync failed:', err.message);
          });
        }
      }
    } catch (err) {
      console.error('[bridge] punishment persist failed:', err.message);
    }
  });

  bridge.on('bridge_request', (req) => {
    if (req.action !== 'minecraft_link') return;
    try {
      const code = String(req.payload?.code || '').trim();
      const uuid = String(req.payload?.uuid || req.payload?.playerUuid || '').trim();
      const username = String(req.payload?.username || req.payload?.playerName || '').trim();
      const result = consumeMinecraftLinkCode(db, code, { uuid, username });
      if (!result.ok) {
        req.respond(false, null, result.error);
        return;
      }
      audit(db, result.staff.username, 'minecraft.link', `${username} (${uuid}) from ${req.serverId || 'server'}`);
      req.respond(true, {
        panelUsername: result.staff.username,
        message: `Linked to panel account ${result.staff.username}`,
      });
    } catch (err) {
      req.respond(false, null, err.message);
    }
  });

  bridge.on('console', (data) => {
    try {
      const line = {
        level: data.level,
        message: data.message,
        ts: data.ts || Date.now(),
      };
      const serverId = data.serverId || 'default';
      appendLine(serverId, data.serverName, line);
      persistConsoleLine(db, serverId, data.serverName, line);
    } catch (err) {
      console.error('[console] Failed to persist line:', err.message);
    }
  });
}

function handleChatEvent(ctx, data) {
  const { db, rootDir, config } = ctx;
  const dataDir = path.join(rootDir, config.dataDir || 'data');
  const serverRow = db.prepare('SELECT chat_enabled FROM linked_servers WHERE slug = ?').get(data.serverId);
  if (serverRow && !serverRow.chat_enabled) return;

  db.prepare(`
    INSERT INTO chat_log (
      server_id, server_name, player_uuid, player_name, display_name,
      prefix, suffix, primary_group, message, message_legacy, channel, recipient, ts
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    data.serverId || 'default',
    data.serverName || null,
    data.uuid ?? null,
    data.player,
    data.displayName ?? null,
    data.prefix ?? null,
    data.suffix ?? null,
    data.primaryGroup ?? null,
    data.message,
    data.messageLegacy ?? data.message,
    data.channel || 'global',
    data.recipient ?? null,
    data.ts || Date.now()
  );

  if (data.uuid && data.player) {
    upsertPlayer(db, {
      uuid: data.uuid,
      username: data.player,
      serverId: data.serverId,
      serverName: data.serverName,
    });
    if (data.skinTexture) {
      savePlayerSkin(db, {
        uuid: data.uuid,
        username: data.player,
        skinTexture: data.skinTexture,
      });
    }
  }

  appendChatArchive(dataDir, {
    serverId: data.serverId || 'default',
    serverName: data.serverName,
    uuid: data.uuid,
    player: data.player,
    displayName: data.displayName,
    prefix: data.prefix,
    suffix: data.suffix,
    primaryGroup: data.primaryGroup,
    message: data.message,
    messageLegacy: data.messageLegacy ?? data.message,
    channel: data.channel || 'global',
    ts: data.ts || Date.now(),
  });
}
