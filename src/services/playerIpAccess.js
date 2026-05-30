import { staffHasPermission } from '../permissionService.js';

export function canViewPlayerIps(groupSlug) {
  return staffHasPermission(groupSlug, 'players.view_ip');
}

function stripPunishmentIp(row) {
  if (!row?.ip) return row;
  const { ip, ...rest } = row;
  return rest;
}

export function redactPlayerListEntry(player, canViewIp) {
  if (canViewIp || !player) return player;
  return { ...player, ipCount: 0, joinCount: 0 };
}

export function redactPlayerProfilePayload(data, canViewIp) {
  if (canViewIp || !data) return data;
  return {
    ...data,
    ips: [],
    altsByIp: {},
    sessions: (data.sessions || []).map((s) => ({ ...s, ip: null })),
    stats: data.stats ? { ...data.stats, uniqueIps: 0, altIps: 0 } : data.stats,
    punishments: (data.punishments || []).map(stripPunishmentIp),
  };
}

export function redactLookupPayload(data, canViewIp) {
  if (canViewIp || !data) return data;
  return {
    ...data,
    ips: [],
    altsByIp: {},
    sessions: (data.sessions || []).map((s) => ({ ...s, ip: null })),
    stats: data.stats ? { ...data.stats, ips: 0 } : data.stats,
    punishments: (data.punishments || []).map(stripPunishmentIp),
  };
}

export function redactPunishmentRecords(records, canViewIp) {
  if (canViewIp) return records;
  return (records || []).map(stripPunishmentIp);
}
