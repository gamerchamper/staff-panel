import { getSetting } from '../permissionService.js';
import {
  addTicketMessage,
  disableTicketAiAutomation,
  getTicket,
  getTicketMessages,
  isTicketTerminalStatus,
  logTicketEvent,
  markTicketAiReplySent,
  ticketHasNonOpenerParticipant,
} from './tickets.js';
import { getOllamaStatus, promptOllama } from './ollamaAi.js';

const DEFAULT_AUTO_REPLY = `Thanks for opening a ticket!

A staff member will respond as soon as possible. Please include any relevant details (username, screenshots, what you tried) so we can help faster.

Do not ping staff repeatedly — we'll get to you shortly.`;
const DEFAULT_AI_FALLBACK = `Thanks, I received your update. A staff member will review this ticket shortly. If relevant, please add screenshots, timestamps, usernames, or any extra details that help us verify the issue.`;
const TICKET_AI_REPLY_COOLDOWN_MS = 2_500;
const ticketAiReplyInFlight = new Set();

export function getTicketAutoReplySettings(db) {
  const enabled = getSetting(db, 'ticket_auto_reply_enabled', 'false') === 'true';
  const message = getSetting(db, 'ticket_auto_reply_message', DEFAULT_AUTO_REPLY) || DEFAULT_AUTO_REPLY;
  return { enabled, message: message.trim() || DEFAULT_AUTO_REPLY };
}

export function getTicketAiDefaultSettings(db) {
  return {
    aiAutoReplyEnabled: getSetting(db, 'ticket_ai_auto_reply_default_enabled', 'false') === 'true',
    aiAutoReplyKeepResponding:
      getSetting(db, 'ticket_ai_auto_reply_keep_responding_default', 'false') === 'true',
  };
}

function parseFormData(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function trimCodeFences(text) {
  const raw = String(text || '').trim();
  const fence = raw.match(/^```(?:\w+)?\s*([\s\S]*?)\s*```$/i);
  return fence ? fence[1].trim() : raw;
}

function isAiRefusal(text) {
  const raw = String(text || '').toLowerCase();
  return (
    raw.includes('cannot provide real-time or personal data') ||
    raw.includes('violate privacy') ||
    raw.includes('privacy norms') ||
    raw.includes('cannot assist with that request') ||
    raw.includes('cannot provide') && raw.includes('privacy')
  );
}

function normalizeAiReply(text) {
  const raw = trimCodeFences(text)
    .replace(/^assistant\s*:\s*/i, '')
    .trim();
  if (!raw) return '';
  if (isAiRefusal(raw)) return DEFAULT_AI_FALLBACK;
  return raw.length > 1800 ? `${raw.slice(0, 1797)}...` : raw;
}

function getLastOpenerMessage(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].author_type === 'opener') return messages[i];
  }
  return null;
}

function openerMessageSourceId(ticketId, openerMessage) {
  return openerMessage?.discord_message_id || `ticket-open:${ticketId}`;
}

function getLastAiTicketReply(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.author_type === 'bot' && m.panel_staff_name === 'AI auto-response') return m;
  }
  return null;
}

function normalizeCompareText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function textSimilarity(a, b) {
  const left = normalizeCompareText(a);
  const right = normalizeCompareText(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const wordsA = left.split(' ').filter(Boolean);
  const wordsB = new Set(right.split(' ').filter(Boolean));
  if (!wordsA.length) return 0;
  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared++;
  }
  return shared / wordsA.length;
}

function isNearDuplicateAiReply(candidate, previousContent) {
  if (!candidate || !previousContent) return false;
  if (normalizeCompareText(candidate) === normalizeCompareText(previousContent)) return true;
  return textSimilarity(candidate, previousContent) >= 0.72;
}

function buildTicketAiPrompt(ticket, lastOpener, previousAiReply) {
  const latest = String(lastOpener?.content || '').trim();
  const lines = [
    'Write the next support reply for this Minecraft ticket.',
    'Reply ONLY to the player\'s latest message below — do not re-ask about older form fields if they already followed up in chat.',
    '',
    `Player's latest message:\n${latest || '(see form data in context)'}`,
  ];
  if (previousAiReply?.content) {
    lines.push(
      '',
      'You already posted this earlier in the ticket (do NOT repeat, paraphrase, or reuse the same wording):',
      String(previousAiReply.content).trim()
    );
  }
  lines.push(
    '',
    'Acknowledge what they just said, help with their actual request, and ask at most one short follow-up only if truly needed.'
  );
  return lines.join('\n');
}

function buildTicketAiContext(ticket, messages, lastOpener) {
  const formData = parseFormData(ticket.form_data);
  const previousAiReply = getLastAiTicketReply(messages);
  const recentMessages = messages.slice(-12).map((msg) => ({
    authorType: msg.author_type || '',
    authorName: msg.author_name || '',
    panelStaffName: msg.panel_staff_name || '',
    content: msg.content || '',
    ts: msg.ts || 0,
  }));
  return {
    ticketNumber: ticket.ticket_number,
    status: ticket.status,
    subject: ticket.subject || '',
    openerName: ticket.opener_name || '',
    openerMcName: ticket.opener_mc_name || '',
    formData,
    latestOpenerMessage: {
      content: lastOpener?.content || '',
      ts: lastOpener?.ts || 0,
      fromTicketForm: !lastOpener?.discord_message_id,
    },
    previousAiReply: previousAiReply
      ? { content: previousAiReply.content, ts: previousAiReply.ts }
      : null,
    recentMessages,
  };
}

/**
 * Post automated staff-style reply in Discord ticket channel.
 */
export async function sendTicketAutoReply(client, db, ticket) {
  const { enabled, message } = getTicketAutoReplySettings(db);
  if (!enabled || !client || !ticket?.discord_channel_id || ticket?.ai_auto_reply_enabled) return false;

  const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
  if (!channel?.isTextBased?.()) return false;

  const sent = await channel.send({
    content: message,
    allowedMentions: { parse: [] },
  });

  addTicketMessage(db, {
    ticketId: ticket.id,
    authorType: 'bot',
    authorName: client.user?.username || 'Staff Panel',
    content: message,
    discordMessageId: sent.id,
    authorDiscordId: client.user?.id,
    ts: sent.createdTimestamp,
  });

  return true;
}

export async function sendTicketAiAutoReply(client, db, ticketLike) {
  const ticket = getTicket(db, ticketLike?.id);
  if (!ticket?.id) return false;
  const lockKey = String(ticket.id);
  if (ticketAiReplyInFlight.has(lockKey)) return false;
  ticketAiReplyInFlight.add(lockKey);
  try {
    return await sendTicketAiAutoReplyInner(client, db, ticket);
  } finally {
    ticketAiReplyInFlight.delete(lockKey);
  }
}

async function sendTicketAiAutoReplyInner(client, db, ticket) {
  if (!ticket?.ai_auto_reply_enabled || !client || !ticket.discord_channel_id) return false;
  if (ticketHasNonOpenerParticipant(db, ticket.id)) {
    disableTicketAiAutomation(
      db,
      ticket.id,
      'system',
      'AI disabled because another participant joined the ticket'
    );
    return false;
  }
  if (isTicketTerminalStatus(ticket.status)) return false;
  if (ticket.last_ai_reply_at && Date.now() - Number(ticket.last_ai_reply_at || 0) < TICKET_AI_REPLY_COOLDOWN_MS) {
    return false;
  }

  const messages = getTicketMessages(db, ticket.id);
  const lastOpener = getLastOpenerMessage(messages);
  const formData = parseFormData(ticket.form_data);
  if (!lastOpener && !Object.keys(formData).length) return false;

  const sourceMessageId = openerMessageSourceId(ticket.id, lastOpener);
  if (ticket.last_ai_reply_for_message_id && ticket.last_ai_reply_for_message_id === sourceMessageId) {
    return false;
  }

  const status = await getOllamaStatus({ autoSetup: false });
  if (!status.connected || !status.modelAvailable || status.setupInProgress) return false;

  const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
  if (!channel?.isTextBased?.()) return false;

  const previousAiReply = getLastAiTicketReply(messages);
  const system = `You are the first-response assistant for a Minecraft support ticket inside StaffPanel.
Reply directly to the player in 2 to 5 short sentences.
Respond to their most recent message in the thread — never repeat an earlier reply you already sent in this ticket.
Be calm, helpful, and specific to what they just said.
Do not mention privacy policies, safety policies, or refuse ordinary support requests.
Do not invent actions already taken by staff.
Do not re-introduce the ticket or ask again for details they already provided in their latest message.
Do not add signatures, roleplay, markdown headings, bullet lists, or labels like "Staff Member:".
Return exactly one final player-facing message, not multiple options or conditional drafts.`;
  const prompt = buildTicketAiPrompt(ticket, lastOpener, previousAiReply);
  const context = buildTicketAiContext(ticket, messages, lastOpener);

  let ai = await promptOllama({
    prompt,
    system,
    context,
    temperature: previousAiReply ? 0.35 : 0.2,
  });
  let content = normalizeAiReply(ai.text) || DEFAULT_AI_FALLBACK;

  if (previousAiReply && isNearDuplicateAiReply(content, previousAiReply.content)) {
    ai = await promptOllama({
      prompt: `${prompt}\n\nYour last draft was too similar to your previous reply. Write a clearly different response that addresses the player's latest message.`,
      system,
      context,
      temperature: 0.45,
    });
    content = normalizeAiReply(ai.text) || DEFAULT_AI_FALLBACK;
  }

  if (previousAiReply && isNearDuplicateAiReply(content, previousAiReply.content)) {
    const latest = String(lastOpener?.content || '').trim();
    content =
      latest.length > 0
        ? `Got it — thanks for the update. I've noted what you said${latest.length < 120 ? `: "${latest}"` : ''}. A staff member will follow up in this ticket shortly.`
        : DEFAULT_AI_FALLBACK;
  }
  const sent = await channel.send({
    content,
    allowedMentions: { parse: [] },
  });

  addTicketMessage(db, {
    ticketId: ticket.id,
    authorType: 'bot',
    authorName: client.user?.username || 'Staff Panel',
    content,
    discordMessageId: sent.id,
    authorDiscordId: client.user?.id,
    panelStaffName: 'AI auto-response',
    ts: sent.createdTimestamp,
  });
  markTicketAiReplySent(db, ticket.id, sent.createdTimestamp, sourceMessageId);
  if (!ticket.ai_auto_reply_keep_responding) {
    db.prepare('UPDATE tickets SET ai_auto_reply_enabled = 0 WHERE id = ?').run(ticket.id);
  }
  logTicketEvent(db, ticket.id, 'ai_auto_reply', 'system', content.slice(0, 200));
  return true;
}
