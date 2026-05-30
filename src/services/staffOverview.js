/**
 * Staff overview: health, server mood charts, staff activity metrics, alert feed.
 */

import { getSettings } from '../permissionService.js';
import { parsePanelStaffDisplay } from './punishmentLeaderboard.js';

const MS_DAY = 86_400_000;
const MOOD_DAYS = 7;

const TOXIC_TERMS = [
  'trash',
  'noob',
  'ez',
  'hack',
  'cheater',
  'kys',
  'idiot',
  'stupid',
  'dumb',
  'toxic',
  'racist',
  'slur',
  'kill yourself',
];

const ALERT_KEYWORDS = [
  'hack',
  'cheat',
  'dupe',
  'exploit',
  'ddos',
  'dox',
  'staff',
  'admin',
  'report',
  'grief',
  'scam',
];

function dayKey(ts) {
  const d = new Date(Number(ts));
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function lastNDays(n) {
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

function emptyDaySeries(days) {
  return days.map((day) => ({ day, count: 0 }));
}

function messageToxicHit(text) {
  const low = String(text || '').toLowerCase();
  if (!low.trim()) return false;
  return TOXIC_TERMS.some((t) => low.includes(t));
}

function messageKeywordHit(text) {
  const low = String(text || '').toLowerCase();
  if (!low.trim()) return false;
  return ALERT_KEYWORDS.some((t) => low.includes(t));
}

function lastConsoleError(db, serverId) {
  const row = db
    .prepare(
      `
      SELECT message, ts, level FROM console_log
      WHERE server_id = ? AND level IN ('ERROR', 'SEVERE', 'WARN', 'WARNING', 'FATAL')
      ORDER BY ts DESC LIMIT 1
    `
    )
    .get(serverId);
  return row
    ? { message: String(row.message || '').slice(0, 200), ts: row.ts, level: row.level }
    : null;
}

export function buildHealthDashboard(db, bridge) {
  const bridgeServers = bridge.list();
  const linked = db.prepare('SELECT slug, display_name, bridge_type, last_seen FROM linked_servers ORDER BY slug').all();

  const servers = [];
  const seen = new Set();

  for (const b of bridgeServers) {
    seen.add(b.serverId);
    const info = b.info || {};
    servers.push({
      serverId: b.serverId,
      serverName: b.serverName,
      bridgeType: b.bridgeType,
      online: b.online,
      lastHeartbeat: b.lastHeartbeat,
      pluginVersion: b.pluginVersion,
      onlineCount: info.onlineCount ?? info.players?.length ?? null,
      maxPlayers: info.maxPlayers ?? null,
      tps: info.tps ?? info.TPS ?? null,
      memoryUsedMb: info.memoryUsedMb ?? null,
      memoryMaxMb: info.memoryMaxMb ?? null,
      lastConsoleError: lastConsoleError(db, b.serverId),
    });
  }

  for (const row of linked) {
    if (seen.has(row.slug)) continue;
    servers.push({
      serverId: row.slug,
      serverName: row.display_name || row.slug,
      bridgeType: row.bridge_type || 'paper',
      online: false,
      lastHeartbeat: row.last_seen,
      pluginVersion: null,
      onlineCount: null,
      maxPlayers: null,
      tps: null,
      memoryUsedMb: null,
      memoryMaxMb: null,
      lastConsoleError: lastConsoleError(db, row.slug),
    });
  }

  return {
    bridgeConnected: bridge.anyOnline(),
    servers,
    generatedAt: Date.now(),
  };
}

export function buildServerMood(db) {
  const since = Date.now() - MOOD_DAYS * MS_DAY;
  const days = lastNDays(MOOD_DAYS);
  const chatByDay = Object.fromEntries(days.map((d) => [d, { total: 0, toxic: 0 }]));
  const punishByDay = Object.fromEntries(days.map((d) => [d, 0]));
  const ticketByDay = Object.fromEntries(days.map((d) => [d, 0]));

  const chatRows = db
    .prepare(
      `SELECT ts, message, message_legacy FROM chat_log WHERE ts >= ? ORDER BY ts DESC LIMIT 12000`
    )
    .all(since);

  for (const row of chatRows) {
    const dk = dayKey(row.ts);
    if (!dk || !chatByDay[dk]) continue;
    chatByDay[dk].total++;
    const msg = row.message || row.message_legacy || '';
    if (messageToxicHit(msg)) chatByDay[dk].toxic++;
  }

  const punishRows = db
    .prepare(`SELECT ts FROM punishments WHERE ts >= ?`)
    .all(since);
  for (const row of punishRows) {
    const dk = dayKey(row.ts);
    if (dk && punishByDay[dk] != null) punishByDay[dk]++;
  }

  const ticketRows = db
    .prepare(`SELECT opened_at FROM tickets WHERE opened_at >= ?`)
    .all(since);
  for (const row of ticketRows) {
    const dk = dayKey(row.opened_at);
    if (dk && ticketByDay[dk] != null) ticketByDay[dk]++;
  }

  const chatSeries = days.map((day) => {
    const b = chatByDay[day];
    const rate = b.total > 0 ? Math.round((b.toxic / b.total) * 1000) / 10 : 0;
    return { day, messages: b.total, toxicHits: b.toxic, toxicityRate: rate };
  });

  const punishSeries = days.map((day) => ({ day, count: punishByDay[day] || 0 }));
  const ticketSeries = days.map((day) => ({ day, count: ticketByDay[day] || 0 }));

  const totalMsg = chatSeries.reduce((s, x) => s + x.messages, 0);
  const totalToxic = chatSeries.reduce((s, x) => s + x.toxicHits, 0);
  const moodScore = clampMood(
    100 -
      (totalMsg > 0 ? (totalToxic / totalMsg) * 120 : 0) -
      punishSeries.reduce((s, x) => s + x.count, 0) * 1.5 -
      ticketSeries.reduce((s, x) => s + x.count, 0) * 0.8
  );

  return {
    generatedAt: Date.now(),
    days: MOOD_DAYS,
    moodScore,
    chat: chatSeries,
    punishments: punishSeries,
    tickets: ticketSeries,
    summary: {
      totalMessages: totalMsg,
      toxicityRate: totalMsg > 0 ? Math.round((totalToxic / totalMsg) * 1000) / 10 : 0,
      totalPunishments: punishSeries.reduce((s, x) => s + x.count, 0),
      totalTickets: ticketSeries.reduce((s, x) => s + x.count, 0),
    },
  };
}

function clampMood(n) {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function buildStaffActivityMetrics(db) {
  const settings = getSettings(db);
  const caseRows = db
    .prepare(
      `
      SELECT staff_username, created_at, updated_at, status, source, discord_thread_id
      FROM punishment_cases
      WHERE staff_username IS NOT NULL AND TRIM(staff_username) != ''
    `
    )
    .all();

  const byStaff = new Map();
  for (const row of caseRows) {
    const name = parsePanelStaffDisplay(row.staff_username);
    const key = name.toLowerCase();
    if (!byStaff.has(key)) {
      byStaff.set(key, {
        username: name,
        cases: 0,
        forumCases: 0,
        firstCaseAt: row.created_at,
        lastCaseAt: row.created_at,
      });
    }
    const s = byStaff.get(key);
    s.cases++;
    if (row.source === 'discord' || row.discord_thread_id) s.forumCases++;
    s.firstCaseAt = Math.min(s.firstCaseAt, row.created_at);
    s.lastCaseAt = Math.max(s.lastCaseAt, row.created_at);
  }

  const staffCases = [...byStaff.values()]
    .sort((a, b) => b.cases - a.cases)
    .slice(0, 25);

  const ticketResponse = db
    .prepare(
      `
      SELECT t.id, t.ticket_number, t.opener_name, t.opened_at, t.closed_at, t.status,
        MIN(CASE WHEN tm.author_type = 'staff' THEN tm.ts END) AS first_staff_ts,
        COUNT(CASE WHEN tm.author_type = 'staff' THEN 1 END) AS staff_replies
      FROM tickets t
      LEFT JOIN ticket_messages tm ON tm.ticket_id = t.id
      GROUP BY t.id
      HAVING first_staff_ts IS NOT NULL
      ORDER BY t.opened_at DESC
      LIMIT 200
    `
    )
    .all();

  const responseTimes = ticketResponse
    .map((t) => ({
      ticketNumber: t.ticket_number,
      opener: t.opener_name,
      status: t.status,
      responseMs: Number(t.first_staff_ts) - Number(t.opened_at),
      staffReplies: t.staff_replies,
    }))
    .filter((t) => t.responseMs >= 0 && t.responseMs < 30 * MS_DAY);

  const avgResponseMs =
    responseTimes.length > 0
      ? Math.round(responseTimes.reduce((s, t) => s + t.responseMs, 0) / responseTimes.length)
      : null;

  const ticketStaff = db
    .prepare(
      `
      SELECT author_name AS staff, COUNT(*) AS replies
      FROM ticket_messages
      WHERE author_type = 'staff' AND ts >= ?
      GROUP BY author_name
      ORDER BY replies DESC
      LIMIT 15
    `
    )
    .all(Date.now() - 30 * MS_DAY);

  return {
    generatedAt: Date.now(),
    forumSync: {
      lastScanAt: settings.punishmentForumLastScanAt || null,
      lastScanCount: settings.punishmentForumLastScanCount ?? null,
      autoSyncEnabled: settings.punishmentForumAutoSync === true,
    },
    punishmentCases: {
      total: caseRows.length,
      byStaff: staffCases,
    },
    tickets: {
      withStaffResponse: responseTimes.length,
      avgFirstResponseMs: avgResponseMs,
      recentResponseSamples: responseTimes.slice(0, 12),
      staffReplies30d: ticketStaff.map((r) => ({
        staff: parsePanelStaffDisplay(r.staff),
        replies: r.replies,
      })),
    },
  };
}

export function buildAlertFeed(db) {
  const now = Date.now();
  const alerts = [];
  const hourAgo = now - 60 * 60 * 1000;
  const dayAgo = now - MS_DAY;

  const joins1h = db
    .prepare(`SELECT COUNT(*) AS c FROM player_registry WHERE first_seen >= ?`)
    .get(hourAgo)?.c;
  const joins24hAvg = (
    db.prepare(`SELECT COUNT(*) AS c FROM player_registry WHERE first_seen >= ?`).get(dayAgo)?.c || 0
  ) / 24;

  if (joins1h >= 8 && joins1h >= Math.max(5, joins24hAvg * 3)) {
    alerts.push({
      id: `join-spike-${hourAgo}`,
      severity: 'warning',
      category: 'joins',
      title: 'New player join spike',
      detail: `${joins1h} first-time registrations in the last hour (typical ~${Math.round(joins24hAvg)}/hr).`,
      ts: now,
    });
  }

  const repeatIps = db
    .prepare(
      `
      SELECT ip, COUNT(DISTINCT uuid) AS uuid_count,
        GROUP_CONCAT(DISTINCT username) AS names
      FROM player_ip_log
      WHERE ts >= ?
      GROUP BY ip
      HAVING uuid_count >= 3
      ORDER BY uuid_count DESC
      LIMIT 8
    `
    )
    .all(dayAgo);

  for (const row of repeatIps) {
    if (String(row.ip || '').startsWith('10.') || String(row.ip).startsWith('192.168.')) continue;
    alerts.push({
      id: `repeat-ip-${row.ip}`,
      severity: 'high',
      category: 'alts',
      title: 'Shared IP — possible alts',
      detail: `${row.uuid_count} accounts from ${row.ip}: ${String(row.names || '').slice(0, 120)}`,
      ts: now,
    });
  }

  const keywordHits = db
    .prepare(
      `
      SELECT player_name, message, server_id, ts FROM chat_log
      WHERE ts >= ?
      ORDER BY ts DESC
      LIMIT 800
    `
    )
    .all(hourAgo);

  let kwCount = 0;
  for (const row of keywordHits) {
    if (kwCount >= 6) break;
    if (!messageKeywordHit(row.message)) continue;
    kwCount++;
    alerts.push({
      id: `kw-${row.ts}-${row.player_name}`,
      severity: 'info',
      category: 'chat',
      title: `Keyword alert: ${row.player_name}`,
      detail: String(row.message || '').slice(0, 160),
      ts: row.ts,
      serverId: row.server_id,
    });
  }

  const recentPunish = db
    .prepare(
      `SELECT player_name, type, reason, ts FROM punishments WHERE ts >= ? ORDER BY ts DESC LIMIT 5`
    )
    .all(hourAgo);
  for (const p of recentPunish) {
    alerts.push({
      id: `punish-${p.ts}-${p.player_name}`,
      severity: 'info',
      category: 'punishment',
      title: `${p.type}: ${p.player_name}`,
      detail: String(p.reason || '').slice(0, 120),
      ts: p.ts,
    });
  }

  alerts.sort((a, b) => Number(b.ts) - Number(a.ts));

  return {
    generatedAt: now,
    alerts: alerts.slice(0, 40),
  };
}

export function buildStaffOverview(db, bridge) {
  return {
    generatedAt: Date.now(),
    health: buildHealthDashboard(db, bridge),
    mood: buildServerMood(db),
    staffMetrics: buildStaffActivityMetrics(db),
    alerts: buildAlertFeed(db),
  };
}
