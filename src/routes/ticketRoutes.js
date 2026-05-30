import express from 'express';
import multer from 'multer';
import { setSetting } from '../permissionService.js';
import {
  listTickets,
  getTicket,
  getTicketMessages,
  getTicketMessagesSince,
  getTicketEvents,
  getFormFields,
  saveFormFields,
  addTicketMessage,
  disableTicketAiAutomation,
  logTicketEvent,
  closeTicket,
  reopenTicket,
  setTicketAiAutoReply,
  updateTicketStatus,
  isTicketTerminalStatus,
} from '../services/tickets.js';
import { getTicketStatuses } from '../services/ticketStatus.js';
import {
  getTicketDiscordConfig,
  saveTicketDiscordConfig,
  setupTicketPanel,
  sendTicketReplyToDiscord,
  closeTicketDiscord,
  syncTicketMessagesFromDiscord,
  syncTicketMessagesIncremental,
  formatTicketMessagesForApi,
  reopenTicketChannel,
  setTicketStatusChannel,
} from '../discord/ticketHandler.js';
import { DISCORD_MAX_FILE_BYTES, DISCORD_MAX_FILES_PER_MESSAGE } from '../discord/discordUploadLimits.js';
import { audit } from '../staffStore.js';
import { processTicketTerminalClose } from '../services/staffReputation.js';

const ticketReplyUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: DISCORD_MAX_FILE_BYTES, files: DISCORD_MAX_FILES_PER_MESSAGE },
});

export function createTicketRoutes(ctx) {
  const router = express.Router();
  const { db, config, rootDir } = ctx;
  const { requireStaff, requirePerm } = ctx.auth;

  router.use(requireStaff);

  router.get('/statuses', requirePerm('tickets.view'), (req, res) => {
    res.json({ statuses: getTicketStatuses(db) });
  });

  router.get('/', requirePerm('tickets.view'), (req, res) => {
    const status = req.query.status ? String(req.query.status) : null;
    const search = req.query.q ? String(req.query.q) : null;
    const limit = Math.min(100, Number(req.query.limit) || 50);
    const offset = Number(req.query.offset) || 0;
    const tickets = listTickets(db, { status, search, limit, offset }).map(formatTicket);
    res.json({ tickets });
  });

  router.get('/config', requirePerm('tickets.manage'), (req, res) => {
    res.json({
      discord: getTicketDiscordConfig(db),
      formFields: getFormFields(db),
    });
  });

  router.put('/config', requirePerm('tickets.manage'), async (req, res) => {
    const { categoryId, panelChannelId, enabled, staffRoleId, formFields } = req.body || {};
    saveTicketDiscordConfig(db, {
      categoryId,
      panelChannelId,
      enabled: !!enabled,
      staffRoleId,
      statusCategoryMap: req.body?.statusCategoryMap,
    });
    if (Array.isArray(formFields)) {
      saveFormFields(db, formFields);
    }
    audit(db, req.staff.username, 'tickets.config', JSON.stringify({ categoryId, panelChannelId }));

    if (ctx.discordClient && enabled) {
      try {
        await setupTicketPanel(ctx.discordClient, ctx);
      } catch (e) {
        return res.status(400).json({ error: `Discord panel setup failed: ${e.message}` });
      }
    }
    res.json({ ok: true, discord: getTicketDiscordConfig(db), formFields: getFormFields(db) });
  });

  router.post('/panel/refresh', requirePerm('tickets.manage'), async (req, res) => {
    if (!ctx.discordClient) return res.status(503).json({ error: 'Discord bot not connected' });
    await setupTicketPanel(ctx.discordClient, ctx);
    res.json({ ok: true });
  });

  router.get('/:id/messages', requirePerm('tickets.view'), async (req, res) => {
    const ticket = getTicket(db, Number(req.params.id));
    if (!ticket) return res.status(404).json({ error: 'Not found' });

    if (ctx.discordClient?.isReady() && ticket.discord_channel_id) {
      try {
        await syncTicketMessagesIncremental(ctx.discordClient, db, ticket.id);
      } catch (e) {
        console.warn('[Tickets] Incremental sync:', e.message);
      }
    }

    const since = Number(req.query.since) || 0;
    const raw = since > 0 ? getTicketMessagesSince(db, ticket.id, since) : getTicketMessages(db, ticket.id);
    const messages = formatTicketMessagesForApi(raw, ctx.discordClient);

    res.json({
      messages,
      ticketStatus: ticket.status,
      maxTs: messages.length ? Math.max(...messages.map((m) => m.ts)) : since,
    });
  });

  router.get('/:id', requirePerm('tickets.view'), async (req, res) => {
    const ticket = getTicket(db, Number(req.params.id));
    if (!ticket) return res.status(404).json({ error: 'Not found' });

    if (ctx.discordClient?.isReady() && ticket.discord_channel_id) {
      try {
        await syncTicketMessagesFromDiscord(ctx.discordClient, db, ticket.id);
        for (const uid of getTicketMessages(db, ticket.id)
          .map((m) => m.author_discord_id)
          .filter(Boolean)) {
          await ctx.discordClient.users.fetch(uid).catch(() => null);
        }
      } catch (e) {
        console.warn('[Tickets] Discord sync:', e.message);
      }
    }

    const raw = getTicketMessages(db, ticket.id);
    const messages = formatTicketMessagesForApi(raw, ctx.discordClient);

    const events = getTicketEvents(db, ticket.id);
    res.json({
      ticket: formatTicket(ticket),
      messages,
      events,
      statuses: getTicketStatuses(db, ticket.status),
    });
  });

  router.patch('/:id/status', requirePerm('tickets.close'), async (req, res) => {
    const ticket = getTicket(db, Number(req.params.id));
    if (!ticket) return res.status(404).json({ error: 'Not found' });
    try {
      const detail = String(req.body?.note || req.body?.reason || '').trim() || undefined;
      const requestStaffRep = req.body?.requestStaffRep !== false;
      if (ctx.discordClient?.isReady() && ticket.discord_channel_id) {
        const { ticket: updated, archive, repReferral } = await setTicketStatusChannel(
          ctx.discordClient,
          db,
          ticket.id,
          req.body?.status,
          req.staff.username,
          detail,
          { ctx, requestStaffRep, discordStaffId: req.staff.discordId || null, staffId: req.staff.id }
        );
        return res.json({
          ok: true,
          ticket: formatTicket(updated),
          archive: archive || null,
          repReferral: repReferral || null,
        });
      }
      const updated = updateTicketStatus(db, ticket.id, req.body?.status, req.staff.username, detail);
      let repReferral = null;
      try {
        repReferral = await processTicketTerminalClose(ctx, {
          ticketId: ticket.id,
          previousStatus: ticket.status,
          staffUsername: req.staff.username,
          staffId: req.staff.id,
          requestRep: requestStaffRep,
          discordChannelId: ticket.discord_channel_id,
        });
      } catch (e) {
        console.warn('[Reputation] Referral issue failed:', e.message);
      }
      res.json({ ok: true, ticket: formatTicket(updated), repReferral });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.patch('/:id/ai-auto-reply', requirePerm('tickets.reply'), async (req, res) => {
    const ticket = getTicket(db, Number(req.params.id));
    if (!ticket) return res.status(404).json({ error: 'Not found' });
    try {
      const updated = setTicketAiAutoReply(
        db,
        ticket.id,
        {
          enabled: req.body?.enabled,
          keepResponding: req.body?.keepResponding,
        },
        req.staff.username
      );
      res.json({ ok: true, ticket: formatTicket(updated) });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.post(
    '/:id/reply',
    requirePerm('tickets.reply'),
    (req, res, next) => {
      ticketReplyUpload.array('files', DISCORD_MAX_FILES_PER_MESSAGE)(req, res, (err) => {
        if (!err) return next();
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ error: 'A file exceeds Discord\'s 25 MB upload limit' });
        }
        return res.status(400).json({ error: err.message || 'Upload failed' });
      });
    },
    async (req, res) => {
    const content = String(req.body?.content || '').trim();
    const files = req.files || [];
    if (!content && !files.length) return res.status(400).json({ error: 'Message or attachment required' });

    const ticket = getTicket(db, Number(req.params.id));
    if (!ticket) return res.status(404).json({ error: 'Not found' });
    if (isTicketTerminalStatus(ticket.status)) {
      return res.status(400).json({ error: 'Ticket is closed or resolved' });
    }

    logTicketEvent(db, ticket.id, 'reply', req.staff.username, content.slice(0, 200));

    if (ctx.discordClient && ticket.discord_channel_id) {
      try {
        await sendTicketReplyToDiscord(
          ctx.discordClient,
          db,
          ticket.id,
          req.staff.username,
          content,
          req.staff.id,
          files
        );
        disableTicketAiAutomation(
          db,
          ticket.id,
          req.staff.username,
          'AI disabled after staff panel reply'
        );
      } catch (e) {
        return res.status(502).json({ error: `Discord send failed: ${e.message}` });
      }
    } else {
      addTicketMessage(db, {
        ticketId: ticket.id,
        authorType: 'staff',
        authorName: req.staff.username,
        staffId: req.staff.id,
        content,
      });
      disableTicketAiAutomation(
        db,
        ticket.id,
        req.staff.username,
        'AI disabled after staff panel reply'
      );
    }

    audit(db, req.staff.username, 'ticket.reply', ticket.ticket_number);
    res.json({ ok: true });
  }
  );

  router.post('/:id/reopen', requirePerm('tickets.close'), async (req, res) => {
    const ticket = getTicket(db, Number(req.params.id));
    if (!ticket) return res.status(404).json({ error: 'Not found' });
    try {
      if (ctx.discordClient) {
        await reopenTicketChannel(ctx.discordClient, db, ticket.id, req.staff.username, { ctx });
      } else {
        reopenTicket(db, ticket.id, req.staff.username);
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/:id/close', requirePerm('tickets.close'), async (req, res) => {
    const ticket = getTicket(db, Number(req.params.id));
    if (!ticket) return res.status(404).json({ error: 'Not found' });
    const reason = String(req.body?.reason || 'Closed from staff panel').trim();

    try {
      const requestStaffRep = req.body?.requestStaffRep !== false;
      if (ctx.discordClient) {
        await closeTicketDiscord(ctx.discordClient, db, ticket.id, req.staff.username, reason, {
          ctx,
          requestStaffRep,
        });
      } else {
        closeTicket(db, ticket.id, req.staff.username, reason);
        await processTicketTerminalClose(ctx, {
          ticketId: ticket.id,
          previousStatus: ticket.status,
          staffUsername: req.staff.username,
          staffId: req.staff.id,
          requestRep: requestStaffRep,
        });
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
}

function formatTicket(t) {
  const now = Date.now();
  const opened = t.opened_at;
  const durationMs = t.status === 'open' ? now - opened : (t.closed_at || now) - opened;
  return {
    id: t.id,
    ticketNumber: t.ticket_number,
    status: t.status,
    openerName: t.opener_name,
    openerDiscordId: t.opener_discord_id,
    openerMcName: t.opener_mc_name,
    subject: t.subject,
    discordChannelId: t.discord_channel_id,
    discordArchiveThreadId: t.discord_archive_thread_id || null,
    formData: t.form_data ? JSON.parse(t.form_data) : {},
    assignedStaff: t.assigned_staff,
    openedAt: t.opened_at,
    closedAt: t.closed_at,
    closedBy: t.closed_by,
    aiAutoReplyEnabled: !!t.ai_auto_reply_enabled,
    aiAutoReplyKeepResponding: !!t.ai_auto_reply_keep_responding,
    lastAiReplyAt: t.last_ai_reply_at || 0,
    lastAiReplyForMessageId: t.last_ai_reply_for_message_id || '',
    openDurationMs: durationMs,
  };
}
