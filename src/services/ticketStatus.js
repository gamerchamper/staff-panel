/** Panel + Discord ticket workflow statuses. */
export const DEFAULT_TICKET_STATUSES = [
  'open',
  'pending',
  'waiting',
  'in_progress',
  'resolved',
  'closed',
];
export const REQUIRED_TICKET_STATUSES = ['open', 'resolved', 'closed'];
export const TICKET_STATUS_SETTINGS_KEY = 'ticket_status_presets';

export function normalizeTicketStatus(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function parseTicketStatusesInput(input, { requireRequired = false } = {}) {
  const parts = Array.isArray(input)
    ? input
    : String(input || '')
        .split(/[\n,]/)
        .map((x) => x.trim());
  const statuses = [...new Set(parts.map(normalizeTicketStatus).filter(Boolean))];
  const finalStatuses = statuses.length ? statuses : [...DEFAULT_TICKET_STATUSES];
  if (finalStatuses.length > 25) {
    throw new Error('Ticket status presets can include at most 25 values');
  }
  if (requireRequired) {
    const missing = REQUIRED_TICKET_STATUSES.filter((s) => !finalStatuses.includes(s));
    if (missing.length) {
      throw new Error(`Ticket status presets must include: ${missing.join(', ')}`);
    }
  }
  return finalStatuses;
}

export function ticketStatusesToText(statuses) {
  return parseTicketStatusesInput(statuses).join('\n');
}

export function getTicketStatuses(db, currentStatus = '') {
  const row = db
    .prepare('SELECT value FROM panel_settings WHERE key = ?')
    .get(TICKET_STATUS_SETTINGS_KEY);
  const statuses = parseTicketStatusesInput(row?.value || '');
  const current = normalizeTicketStatus(currentStatus);
  return current && !statuses.includes(current) ? [...statuses, current] : statuses;
}

export function isTicketTerminalStatus(status) {
  const s = String(status || '').toLowerCase();
  return s === 'closed' || s === 'resolved';
}

export function ticketNumberSlug(ticketNumber) {
  const m = String(ticketNumber || '').match(/(\d+)/);
  if (!m) return '0';
  return m[1].padStart(5, '0');
}

export function ticketUsernameSlug(ticket) {
  const raw = ticket.opener_mc_name || ticket.opener_name || 'user';
  return (
    String(raw)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 24) || 'user'
  );
}

/** Discord channel name: number-username-status */
export function buildTicketChannelName(ticket) {
  const num = ticketNumberSlug(ticket.ticket_number);
  const user = ticketUsernameSlug(ticket);
  const status = String(ticket.status || 'open')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .replace(/_/g, '-');
  return `${num}-${user}-${status}`.slice(0, 100);
}
