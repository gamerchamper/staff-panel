import { audit } from '../staffStore.js';
import { DEFAULT_TICKET_STATUSES, getTicketStatuses, isTicketTerminalStatus } from './ticketStatus.js';
import { handleTicketReopened } from './staffReputation.js';

let ticketSeq = 0;

/** Reset in-process ticket number bump after restart (DB count is source of truth). */
export function initTicketSequence() {
  ticketSeq = 0;
}

/** Flush tickets to disk immediately after create/update (avoids lost tickets on crash). */
export function persistTicketsDb(db) {
  if (typeof db.save === 'function') db.save();
}

export function nextTicketNumber(db) {
  const row = db.prepare('SELECT COUNT(*) AS c FROM tickets').get();
  const n = (row?.c ?? 0) + 1 + ticketSeq;
  ticketSeq++;
  return `T-${String(n).padStart(5, '0')}`;
}

export function createTicket(db, data) {
  const num = data.ticketNumber || nextTicketNumber(db);
  const now = Date.now();
  const formJson = JSON.stringify(data.formData || {});
  db.prepare(`
    INSERT INTO tickets (
      ticket_number, status, opener_name, opener_discord_id, opener_mc_name,
      subject, discord_channel_id, form_data, opened_at, ai_auto_reply_enabled, ai_auto_reply_keep_responding
    ) VALUES (?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    num,
    data.openerName,
    data.openerDiscordId ?? null,
    data.openerMcName ?? null,
    data.subject || 'Support ticket',
    data.discordChannelId ?? null,
    formJson,
    now,
    data.aiAutoReplyEnabled ? 1 : 0,
    data.aiAutoReplyKeepResponding ? 1 : 0
  );
  const id = db.prepare('SELECT id FROM tickets WHERE ticket_number = ?').get(num).id;
  logTicketEvent(db, id, 'opened', data.openerName, 'Ticket created');
  if (data.initialMessage) {
    addTicketMessage(db, {
      ticketId: id,
      authorType: 'opener',
      authorName: data.openerName,
      content: data.initialMessage,
    });
  }
  const ticket = getTicket(db, id);
  persistTicketsDb(db);
  return ticket;
}

export function getTicket(db, id) {
  return db.prepare('SELECT * FROM tickets WHERE id = ?').get(id);
}

export function getTicketByChannel(db, channelId) {
  // `discord_channel_id` is not enforced unique in SQLite. When duplicates exist, pick the newest ticket row.
  return db
    .prepare('SELECT * FROM tickets WHERE discord_channel_id = ? ORDER BY opened_at DESC, id DESC LIMIT 1')
    .get(channelId);
}

export function listTickets(db, { status, search, limit = 50, offset = 0 } = {}) {
  let sql = 'SELECT * FROM tickets WHERE 1=1';
  const params = [];
  if (status) {
    sql += ' AND status = ?';
    params.push(status);
  }
  if (search) {
    sql += ' AND (opener_name LIKE ? OR ticket_number LIKE ? OR subject LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q);
  }
  sql += ' ORDER BY opened_at DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);
  return db.prepare(sql).all(...params);
}

export function addTicketMessage(db, {
  ticketId,
  authorType,
  authorName,
  staffId,
  content,
  discordMessageId,
  authorDiscordId,
  panelStaffName,
  attachmentsJson,
  ts: messageTs,
}) {
  if (discordMessageId) {
    const existing = getMessageByDiscordId(db, discordMessageId);
    if (existing) {
      if (attachmentsJson) {
        db.prepare('UPDATE ticket_messages SET attachments_json = ? WHERE id = ?').run(
          attachmentsJson,
          existing.id
        );
      }
      return existing.ts;
    }
  }
  const ts = messageTs || Date.now();
  db.prepare(`
    INSERT INTO ticket_messages (
      ticket_id, author_type, author_name, staff_id, content, discord_message_id,
      author_discord_id, panel_staff_name, attachments_json, ts
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    ticketId,
    authorType,
    authorName,
    staffId ?? null,
    content,
    discordMessageId ?? null,
    authorDiscordId ?? null,
    panelStaffName ?? null,
    attachmentsJson ?? null,
    ts
  );
  return ts;
}

export function dedupeTicketMessages(messages) {
  const seen = new Set();
  return messages.filter((m) => {
    const key = m.discord_message_id || `${m.ts}|${m.author_name}|${m.content}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function getTicketMessages(db, ticketId) {
  return db.prepare('SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY ts ASC').all(ticketId);
}

export function getTicketMessagesSince(db, ticketId, since = 0) {
  return db
    .prepare('SELECT * FROM ticket_messages WHERE ticket_id = ? AND ts > ? ORDER BY ts ASC')
    .all(ticketId, since);
}

export function getLatestDiscordMessageId(db, ticketId) {
  const row = db
    .prepare(`
      SELECT discord_message_id FROM ticket_messages
      WHERE ticket_id = ? AND discord_message_id IS NOT NULL
      ORDER BY ts DESC LIMIT 1
    `)
    .get(ticketId);
  return row?.discord_message_id ?? null;
}

export { DEFAULT_TICKET_STATUSES as TICKET_STATUSES, getTicketStatuses, isTicketTerminalStatus };

export function updateTicketStatus(db, ticketId, status, staffUsername, detail) {
  const normalized = String(status || '').trim().toLowerCase();
  const allowedStatuses = getTicketStatuses(db);
  if (!allowedStatuses.includes(normalized)) {
    throw new Error(`Invalid status. Allowed: ${allowedStatuses.join(', ')}`);
  }
  const existing = getTicket(db, ticketId);
  const wasTerminal = existing ? isTicketTerminalStatus(existing.status) : false;
  const now = Date.now();
  if (isTicketTerminalStatus(normalized)) {
    db.prepare(`
      UPDATE tickets SET status = ?, closed_at = ?, closed_by = ? WHERE id = ?
    `).run(normalized, now, staffUsername || null, ticketId);
  } else {
    db.prepare(`
      UPDATE tickets SET status = ?, closed_at = NULL, closed_by = NULL WHERE id = ?
    `).run(normalized, ticketId);
    if (wasTerminal) handleTicketReopened(db, ticketId);
  }
  logTicketEvent(db, ticketId, 'status', staffUsername, detail || `Status → ${normalized}`);
  audit(db, staffUsername || 'system', 'ticket.status', `${ticketId} → ${normalized}`);
  const updated = getTicket(db, ticketId);
  persistTicketsDb(db);
  return updated;
}

export function closeTicket(db, ticketId, staffUsername, reason) {
  updateTicketStatus(db, ticketId, 'closed', staffUsername, reason || 'Closed');
}

export function reopenTicket(db, ticketId, staffUsername) {
  updateTicketStatus(db, ticketId, 'open', staffUsername, 'Ticket reopened');
}

export function getMessageByDiscordId(db, discordMessageId) {
  if (!discordMessageId) return null;
  return db.prepare('SELECT * FROM ticket_messages WHERE discord_message_id = ?').get(discordMessageId);
}

export function setTicketAiAutoReply(db, ticketId, { enabled, keepResponding } = {}, staffUsername) {
  const current = getTicket(db, ticketId);
  if (!current) throw new Error('Ticket not found');
  const nextEnabled = enabled == null ? !!current.ai_auto_reply_enabled : !!enabled;
  const nextKeepResponding =
    keepResponding == null ? !!current.ai_auto_reply_keep_responding : !!keepResponding;
  db.prepare(
    'UPDATE tickets SET ai_auto_reply_enabled = ?, ai_auto_reply_keep_responding = ? WHERE id = ?'
  ).run(nextEnabled ? 1 : 0, nextKeepResponding ? 1 : 0, ticketId);
  if (enabled != null) {
    logTicketEvent(
      db,
      ticketId,
      nextEnabled ? 'ai_auto_reply_enabled' : 'ai_auto_reply_disabled',
      staffUsername,
      nextEnabled ? 'AI auto-response enabled' : 'AI auto-response disabled'
    );
  }
  if (keepResponding != null) {
    logTicketEvent(
      db,
      ticketId,
      nextKeepResponding ? 'ai_auto_reply_keep_enabled' : 'ai_auto_reply_keep_disabled',
      staffUsername,
      nextKeepResponding ? 'AI keep-responding enabled' : 'AI keep-responding disabled'
    );
  }
  audit(
    db,
    staffUsername || 'system',
    'ticket.ai_auto_reply',
    `${ticketId} → ${nextEnabled ? 'on' : 'off'}${nextKeepResponding ? ' · keep' : ''}`
  );
  return getTicket(db, ticketId);
}

export function ticketHasNonOpenerParticipant(db, ticketId) {
  const row = db
    .prepare(
      `
    SELECT 1 FROM ticket_messages
    WHERE ticket_id = ?
      AND (
        author_type IN ('discord', 'staff')
        OR (
          author_type = 'bot'
          AND panel_staff_name IS NOT NULL
          AND panel_staff_name != 'AI auto-response'
        )
      )
    LIMIT 1
  `
    )
    .get(ticketId);
  return !!row;
}

/** Turn off AI auto-response and keep-responding for this ticket. */
export function disableTicketAiAutomation(db, ticketId, actor = 'system', detail = 'AI automation disabled') {
  const current = getTicket(db, ticketId);
  if (!current) return current;
  const wasEnabled = !!current.ai_auto_reply_enabled;
  const wasKeep = !!current.ai_auto_reply_keep_responding;
  if (!wasEnabled && !wasKeep) return current;

  db.prepare(
    'UPDATE tickets SET ai_auto_reply_enabled = 0, ai_auto_reply_keep_responding = 0 WHERE id = ?'
  ).run(ticketId);

  if (wasEnabled) {
    logTicketEvent(db, ticketId, 'ai_auto_reply_disabled', actor, detail);
  }
  if (wasKeep) {
    logTicketEvent(db, ticketId, 'ai_auto_reply_keep_disabled', actor, detail);
  }
  audit(db, actor || 'system', 'ticket.ai_auto_reply', `${ticketId} → off (${detail})`);
  return getTicket(db, ticketId);
}

/** @deprecated Prefer disableTicketAiAutomation — kept for callers that only meant to drop keep-responding. */
export function disableTicketAiKeepResponding(db, ticketId, actor = 'system', detail = 'Keep responding disabled') {
  return disableTicketAiAutomation(db, ticketId, actor, detail);
}

export function markTicketAiReplySent(db, ticketId, ts = Date.now(), sourceMessageId = null) {
  db.prepare('UPDATE tickets SET last_ai_reply_at = ?, last_ai_reply_for_message_id = ? WHERE id = ?').run(
    ts,
    sourceMessageId ?? null,
    ticketId
  );
  return getTicket(db, ticketId);
}

export function logTicketEvent(db, ticketId, action, staffUsername, detail) {
  db.prepare(`
    INSERT INTO ticket_events (ticket_id, action, staff_username, detail, ts)
    VALUES (?, ?, ?, ?, ?)
  `).run(ticketId, action, staffUsername ?? null, detail ?? null, Date.now());
}

export function getFormFields(db) {
  return db.prepare('SELECT * FROM ticket_form_fields ORDER BY sort_order ASC, id ASC').all();
}

export function saveFormFields(db, fields) {
  db.prepare('DELETE FROM ticket_form_fields').run();
  fields.forEach((f, i) => {
    db.prepare(`
      INSERT INTO ticket_form_fields (label, field_key, required, field_type, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `).run(f.label, f.fieldKey || f.field_key, f.required ? 1 : 0, f.fieldType || f.field_type || 'short', i);
  });
}

export function getTicketEvents(db, ticketId) {
  return db.prepare('SELECT * FROM ticket_events WHERE ticket_id = ? ORDER BY ts ASC').all(ticketId);
}
