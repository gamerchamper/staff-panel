import express from 'express';
import { audit } from '../staffStore.js';
import { saveDiscordBotConfig } from '../discord/discordConfig.js';
import {
  restartDiscordBot,
  getDiscordStatus,
  listGuildChannels,
  fetchChannelMessages,
  sendChannelMessage,
  listGuildMembers,
} from '../discord/discordManager.js';

export function createDiscordRoutes(ctx) {
  const router = express.Router();
  const { requireStaff, requirePerm } = ctx.auth;

  router.use(requireStaff);
  router.use(requirePerm('discord.bot.manage'));

  router.get('/bot/config', (req, res) => {
    res.json(getDiscordStatus(ctx));
  });

  router.put('/bot/config', async (req, res) => {
    try {
      const body = req.body || {};
      saveDiscordBotConfig(ctx.db, {
        token: body.token,
        clientId: body.clientId,
        guildId: body.guildId,
        enabled: body.enabled,
      });
      audit(ctx.db, req.staff.username, 'discord.bot.config', 'updated');

      let restartError = null;
      if (body.restart !== false) {
        const ok = await restartDiscordBot(ctx);
        if (!ok) {
          const cfg = getDiscordStatus(ctx);
          if (cfg.enabled && cfg.tokenSet) {
            restartError =
              'Settings saved, but the bot could not connect. Check the token, Client ID, and that Message Content + Server Members intents are enabled in the Discord Developer Portal.';
          } else if (body.enabled) {
            restartError = 'Settings saved. Add a valid bot token to connect.';
          }
        }
      }

      res.json({ ...getDiscordStatus(ctx), saved: true, restartError });
    } catch (e) {
      console.error('[Discord] Config save error:', e);
      res.status(500).json({ error: e.message || 'Failed to save Discord settings' });
    }
  });

  router.post('/bot/restart', async (req, res) => {
    const ok = await restartDiscordBot(ctx);
    audit(ctx.db, req.staff.username, 'discord.bot.restart', ok ? 'ok' : 'failed');
    res.json({ ok, ...getDiscordStatus(ctx) });
  });

  router.get('/bot/channels', async (req, res) => {
    try {
      res.json(await listGuildChannels(ctx));
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.get('/bot/channels/:channelId/messages', async (req, res) => {
    try {
      const limit = Math.min(100, Number(req.query.limit) || 50);
      const messages = await fetchChannelMessages(ctx, req.params.channelId, limit);
      res.json({ messages });
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.post('/bot/channels/:channelId/messages', async (req, res) => {
    try {
      const content = String(req.body?.content || '');
      const result = await sendChannelMessage(
        ctx,
        req.params.channelId,
        content,
        req.staff.username
      );
      audit(ctx.db, req.staff.username, 'discord.bot.send', req.params.channelId);
      res.json(result);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/bot/members', async (req, res) => {
    try {
      const limit = Math.min(200, Number(req.query.limit) || 100);
      const query = String(req.query.q || '');
      res.json(await listGuildMembers(ctx, { limit, query }));
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  return router;
}
