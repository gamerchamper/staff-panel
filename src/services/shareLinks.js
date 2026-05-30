/**
 * Universal staff share links — public read-only views without IPs or Discord IDs.
 */

import { randomBytes } from 'crypto';
import { getSettings } from '../permissionService.js';
import { getTicket, getTicketMessages } from './tickets.js';
import { getPunishmentCase } from './punishmentCases.js';

const TOKEN_BYTES = 24;
const DEFAULT_TTL_HOURS = 168;
const MAX_TTL_HOURS = 720;

const RESOURCE_TYPES = new Set([
  'ticket',
  'ticket_message',
  'punishment',
  'punishment_case',
  'punishment_case_message',
  'chat',
]);

function parseAttachments(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isSafeMediaUrl(url) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return false;
  return !/javascript:/i.test(u);
}

export function sanitizeShareAttachments(raw) {
  return parseAttachments(raw)
    .filter((a) => isSafeMediaUrl(a.proxyUrl || a.url))
    .map((a) => ({
      url: a.proxyUrl || a.url,
      name: String(a.name || 'attachment').slice(0, 120),
      contentType: a.contentType || null,
      width: a.width || null,
      height: a.height || null,
    }));
}

const IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const DISCORD_SNOWFLAKE_RE = /\b\d{17,20}\b/g;

/** Strip Minecraft § / hex color codes for plain titles and Discord embed text. */
export function stripMcFormatting(text) {
  let s = String(text || '');
  s = s.replace(/§x((?:§[0-9a-fA-F]){6})+/gi, '');
  s = s.replace(/§[0-9a-fA-Fk-or]/gi, '');
  s = s.replace(/&#[0-9a-fA-F]{6}/gi, '');
  return s.replace(/\s+/g, ' ').trim();
}

export function stripSensitiveText(text) {
  return String(text || '')
    .replace(IP_RE, '[redacted]')
    .replace(DISCORD_SNOWFLAKE_RE, '[redacted]');
}

/** Chat body for share view — message text without duplicated legacy name prefix. */
function chatShareBody(row) {
  const raw = String(row.message || '').trim();
  if (raw) return stripSensitiveText(raw);
  const legacy = String(row.message_legacy || '').trim();
  if (!legacy) return '';
  const colon = legacy.indexOf(': ');
  if (colon > 0 && colon < 120) {
    return stripSensitiveText(legacy.slice(colon + 2));
  }
  return stripSensitiveText(legacy);
}

function chatShareDisplayLine(row) {
  const name = row.display_name || row.player_name || 'Player';
  const body = chatShareBody(row);
  if (!body) return stripSensitiveText(name);
  return `${name}: ${body}`;
}

function publicAuthorLabel(row, { hideStaff = true } = {}) {
  const type = row.author_type || row.authorType || row.author_role || row.authorRole;
  if (type === 'staff' || type === 'moderator') {
    return hideStaff ? 'Staff' : row.author_name || row.authorName || row.author_username || 'Staff';
  }
  if (type === 'bot') return 'Bot';
  if (type === 'opener') return row.author_name || row.authorName || 'Player';
  if (type === 'discord') return 'Discord user';
  if (type === 'system' || row.author_username === 'system') return 'System';
  return row.author_name || row.authorName || row.author_username || row.player_name || 'User';
}

function formatPublicMessage(row, opts) {
  const ts = row.ts ?? row.created_at ?? row.createdAt;
  return {
    id: row.id,
    author: publicAuthorLabel(row, opts),
    authorRole: row.author_type || row.author_type || row.message_type || row.messageType || null,
    content: stripSensitiveText(row.content || row.message || ''),
    ts,
    attachments: sanitizeShareAttachments(row.attachments_json),
  };
}

function shareEnabled(settings) {
  return settings.shareLinksEnabled !== false;
}

function defaultTtlHours(settings) {
  const n = Number(settings.shareLinksTtlHours);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_TTL_HOURS, n) : DEFAULT_TTL_HOURS;
}

export function createShareLink(
  db,
  { resourceType, resourceId, messageId, createdBy, ttlHours, label } = {}
) {
  const settings = getSettings(db);
  if (!shareEnabled(settings)) {
    throw new Error('Share links are disabled in panel settings');
  }
  const type = String(resourceType || '').trim();
  const id = Number(resourceId);
  if (!RESOURCE_TYPES.has(type) || !Number.isFinite(id) || id < 1) {
    throw new Error('Invalid share resource');
  }

  // Ensure resource exists before minting token
  buildPublicSharePayload(db, { resourceType: type, resourceId: id, messageId }, { validateOnly: true });

  const hours = Math.min(
    MAX_TTL_HOURS,
    Math.max(1, Number(ttlHours) || defaultTtlHours(settings))
  );
  const token = randomBytes(TOKEN_BYTES).toString('hex');
  const now = Date.now();
  const expiresAt = now + hours * 3600_000;
  const meta = messageId ? JSON.stringify({ messageId: Number(messageId) }) : null;

  db.prepare(
    `INSERT INTO share_links (
      token, resource_type, resource_id, resource_meta, label,
      created_by, created_at, expires_at, revoked, view_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`
  ).run(
    token,
    type,
    id,
    meta,
    label ? String(label).slice(0, 120) : null,
    String(createdBy || 'staff'),
    now,
    expiresAt
  );

  return {
    token,
    resourceType: type,
    resourceId: id,
    messageId: messageId ? Number(messageId) : null,
    expiresAt,
    createdAt: now,
  };
}

export function revokeShareLink(db, token, staffUsername) {
  const row = db.prepare('SELECT * FROM share_links WHERE token = ?').get(token);
  if (!row) return false;
  db.prepare('UPDATE share_links SET revoked = 1 WHERE token = ?').run(token);
  return { ok: true, token, revokedBy: staffUsername };
}

export function getShareLinkRow(db, token) {
  return db.prepare('SELECT * FROM share_links WHERE token = ?').get(token);
}

function assertShareRowValid(row) {
  if (!row) return { ok: false, error: 'Share link not found', status: 404 };
  if (row.revoked) return { ok: false, error: 'This share link was revoked', status: 410 };
  if (Number(row.expires_at) < Date.now()) {
    return { ok: false, error: 'This share link has expired', status: 410 };
  }
  return { ok: true };
}

export function buildPublicSharePayload(
  db,
  { resourceType, resourceId, messageId },
  { validateOnly = false, hideStaff } = {}
) {
  const settings = getSettings(db);
  const hide = hideStaff ?? settings.publicPunishmentsHideStaff !== false;
  const type = resourceType;
  const id = Number(resourceId);
  const msgId = messageId != null ? Number(messageId) : null;

  if (type === 'punishment') {
    let row = db.prepare('SELECT * FROM punishments WHERE id = ?').get(id);
    if (!row) {
      row = db.prepare('SELECT * FROM punishments WHERE punishment_uid = ?').get(String(resourceId));
    }
    if (!row) throw new Error('Punishment not found');
    return {
      kind: 'punishment',
      title: `${String(row.type || 'punishment').toUpperCase()} — ${row.player_name}`,
      subtitle: row.reason || 'Moderation record',
      punishment: {
        id: row.punishment_uid || row.id,
        playerName: row.player_name,
        type: row.type,
        reason: stripSensitiveText(row.reason),
        serverId: row.server_id || null,
        active: !!row.active,
        expiresAt: row.expires_at || null,
        createdAt: row.ts,
        staff: hide ? 'Staff' : row.staff_username,
      },
      messages: [],
      previewImage: null,
    };
  }

  if (type === 'ticket' || type === 'ticket_message') {
    const ticket = getTicket(db, id);
    if (!ticket) throw new Error('Ticket not found');
    const rawMsgs = getTicketMessages(db, ticket.id);
    const msgs = rawMsgs.map((m) => formatPublicMessage(m, { hideStaff: hide }));
    const filtered =
      type === 'ticket_message' && msgId
        ? msgs.filter((m) => m.id === msgId)
        : msgs;
    if (type === 'ticket_message' && msgId && !filtered.length) {
      throw new Error('Ticket message not found');
    }
    const previewImage = pickPreviewImage(filtered.length ? filtered : msgs);
    return {
      kind: type === 'ticket_message' ? 'ticket_message' : 'ticket',
      title: `${ticket.ticket_number} — ${ticket.subject || 'Support ticket'}`,
      subtitle: `Status: ${ticket.status}`,
      ticket: {
        ticketNumber: ticket.ticket_number,
        status: ticket.status,
        subject: stripSensitiveText(ticket.subject),
        openerDisplay: ticket.opener_mc_name || ticket.opener_name || 'Player',
        openedAt: ticket.opened_at,
        closedAt: ticket.closed_at || null,
      },
      messages: filtered,
      previewImage,
    };
  }

  if (type === 'punishment_case' || type === 'punishment_case_message') {
    const bundle = getPunishmentCase(db, id);
    if (!bundle?.case) throw new Error('Case not found');
    const c = bundle.case;
    const rawMsgs = bundle.messages || [];
    const msgs = rawMsgs.map((m) =>
      formatPublicMessage(
        {
          ...m,
          author_type: m.author_role,
          author_name: m.author_username,
        },
        { hideStaff: hide }
      )
    );
    const filtered =
      type === 'punishment_case_message' && msgId
        ? msgs.filter((m) => m.id === msgId)
        : msgs;
    if (type === 'punishment_case_message' && msgId && !filtered.length) {
      throw new Error('Case message not found');
    }
    const previewImage = pickPreviewImage(filtered.length ? filtered : msgs);
    return {
      kind: type === 'punishment_case_message' ? 'punishment_case_message' : 'punishment_case',
      title: `Case #${c.id} — ${c.player_name}`,
      subtitle: `${String(c.type || '').toUpperCase()} · ${c.status}`,
      case: {
        id: c.id,
        playerName: c.player_name,
        type: c.type,
        status: c.status,
        reason: stripSensitiveText(c.reason),
        staff: hide ? 'Staff' : c.staff_username,
        createdAt: c.created_at,
        active: !!c.active,
        expiresAt: c.expires_at || null,
      },
      messages: filtered,
      previewImage,
    };
  }

  if (type === 'chat') {
    const row = db.prepare('SELECT * FROM chat_log WHERE id = ?').get(id);
    if (!row) throw new Error('Chat message not found');
    const authorRaw = row.display_name || row.player_name || 'Player';
    const authorPlain = stripMcFormatting(authorRaw) || 'Player';
    const msg = {
      id: row.id,
      author: authorRaw,
      authorPlain,
      authorRole: 'chat',
      content: chatShareBody(row),
      contentFormatted: chatShareDisplayLine(row),
      ts: row.ts,
      attachments: [],
      channel: row.channel || 'global',
      serverName: row.server_name || row.server_id || null,
    };
    return {
      kind: 'chat',
      title: `Chat — ${authorPlain}`,
      subtitle: `${msg.channel}${msg.serverName ? ` · ${msg.serverName}` : ''}`,
      chat: msg,
      messages: [
        {
          ...msg,
          content: msg.contentFormatted || msg.content,
        },
      ],
      previewImage: null,
    };
  }

  throw new Error('Unsupported resource type');
}

function pickPreviewImage(messages) {
  for (const m of messages || []) {
    for (const a of m.attachments || []) {
      const ct = String(a.contentType || '').toLowerCase();
      const name = String(a.name || '').toLowerCase();
      if (ct.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(name)) {
        return a.url;
      }
    }
  }
  return null;
}

export function resolvePublicShare(db, token, { incrementView = true } = {}) {
  const settings = getSettings(db);
  if (!shareEnabled(settings)) {
    return { ok: false, error: 'Share links are disabled', status: 403 };
  }

  const row = getShareLinkRow(db, token);
  const valid = assertShareRowValid(row);
  if (!valid.ok) return valid;

  let messageId = null;
  if (row.resource_meta) {
    try {
      const meta = JSON.parse(row.resource_meta);
      if (meta?.messageId != null) messageId = Number(meta.messageId);
    } catch {
      /* ignore */
    }
  }

  const payload = buildPublicSharePayload(db, {
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    messageId,
  });

  if (incrementView) {
    db.prepare('UPDATE share_links SET view_count = view_count + 1 WHERE token = ?').run(token);
  }

  return {
    ok: true,
    share: {
      token: row.token,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      label: row.label,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      viewCount: (row.view_count || 0) + (incrementView ? 1 : 0),
    },
    payload,
  };
}

export function buildShareOgMeta(payload, panelOrigin, token) {
  const title = `${stripMcFormatting(payload.title || 'Staff record')} · Normal Survival`;
  const description = stripMcFormatting(payload.subtitle || 'Shared moderation record').slice(0, 300);
  const image = payload.previewImage || `${panelOrigin}/assets/logo.png`;
  const url = `${panelOrigin}/share/${token}`;

  return {
    title,
    description,
    image,
    url,
  };
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderSharePageHtml({ token, meta, apiOrigin }) {
  const ogTitle = escapeHtml(meta.title);
  const ogDesc = escapeHtml(meta.description);
  const ogImage = escapeHtml(meta.image);
  const ogUrl = escapeHtml(meta.url || `${apiOrigin}/share/${token}`);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${ogTitle}</title>
  <meta name="description" content="${ogDesc}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Normal Survival" />
  <meta property="og:title" content="${ogTitle}" />
  <meta property="og:description" content="${ogDesc}" />
  <meta property="og:image" content="${ogImage}" />
  <meta property="og:url" content="${ogUrl}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${ogTitle}" />
  <meta name="twitter:description" content="${ogDesc}" />
  <meta name="twitter:image" content="${ogImage}" />
  <meta name="robots" content="noindex, nofollow" />
  <link rel="icon" type="image/png" href="/assets/favicon.png" />
  <link rel="stylesheet" href="/share.css" />
</head>
<body class="share-page">
  <div class="share-shell">
    <header class="share-brand">
      <img src="/assets/logo.png" alt="Normal Survival" width="40" height="40" />
      <div>
        <strong>Normal Survival</strong>
        <span class="muted">Shared staff record</span>
      </div>
    </header>
    <main id="share-root" class="share-root" data-token="${escapeHtml(token)}">
      <div class="share-loading">Loading…</div>
    </main>
    <footer class="share-footer muted">Private information (IPs, account IDs) is not shown on shared links.</footer>
  </div>
  <script type="module" src="/share-viewer.js"></script>
</body>
</html>`;
}
