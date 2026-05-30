import { getSetting, setSetting } from '../permissionService.js';
import { staffHasPermission } from '../permissionService.js';

const SETTING_KEY = 'punishment_actions';

/** @typedef {'bridge' | 'console'} PunishMode */

/**
 * @typedef {object} PunishmentAction
 * @property {string} id
 * @property {string} label
 * @property {string} permission
 * @property {string} buttonClass
 * @property {string|null} serverId
 * @property {PunishMode} mode
 * @property {string} [bridgeType]
 * @property {string[]} commands
 * @property {boolean} needsDuration
 * @property {string} historyType
 * @property {string|null} deactivates
 */

export const PLACEHOLDER_HELP = [
  { key: '{player}', desc: 'Target player name' },
  { key: '{reason}', desc: 'Punishment reason' },
  { key: '{staff}', desc: 'Staff username from panel' },
  { key: '{duration}', desc: 'Duration in minutes (empty if not set)' },
  { key: '{durationSeconds}', desc: 'Duration in seconds' },
  { key: '{serverId}', desc: 'Linked server slug' },
  { key: '{serverName}', desc: 'Linked server display name' },
];

export const DEFAULT_PUNISHMENT_ACTIONS = [
  {
    id: 'mute',
    label: 'Mute',
    permission: 'punish.mute',
    buttonClass: 'btn-warn',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'mute',
    commands: [],
    needsDuration: true,
    historyType: 'mute',
    deactivates: null,
  },
  {
    id: 'unmute',
    label: 'Unmute',
    permission: 'punish.unmute',
    buttonClass: 'btn-ghost',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'unmute',
    commands: [],
    needsDuration: false,
    historyType: 'unmute',
    deactivates: 'mute',
  },
  {
    id: 'warn',
    label: 'Warn',
    permission: 'punish.warn',
    buttonClass: 'btn-ghost',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'warn',
    commands: [],
    needsDuration: false,
    historyType: 'warn',
    deactivates: null,
  },
  {
    id: 'kick',
    label: 'Kick',
    permission: 'punish.kick',
    buttonClass: 'btn-warn',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'kick',
    commands: [],
    needsDuration: false,
    historyType: 'kick',
    deactivates: null,
  },
  {
    id: 'tempban',
    label: 'Temp Ban',
    permission: 'punish.tempban',
    buttonClass: 'btn-danger',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'tempban',
    commands: [],
    needsDuration: true,
    historyType: 'tempban',
    deactivates: null,
  },
  {
    id: 'ban',
    label: 'Permanent Ban',
    permission: 'punish.ban',
    buttonClass: 'btn-danger',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'ban',
    commands: [],
    needsDuration: false,
    historyType: 'ban',
    deactivates: null,
  },
  {
    id: 'unban',
    label: 'Unban',
    permission: 'punish.unban',
    buttonClass: 'btn-ghost',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'unban',
    commands: [],
    needsDuration: false,
    historyType: 'unban',
    deactivates: 'ban',
  },
  {
    id: 'ipban',
    label: 'IP Ban',
    permission: 'punish.ipban',
    buttonClass: 'btn-danger',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'ipban',
    commands: [],
    needsDuration: false,
    historyType: 'ipban',
    deactivates: null,
  },
  {
    id: 'ipunban',
    label: 'IP Unban',
    permission: 'punish.ipunban',
    buttonClass: 'btn-ghost',
    serverId: null,
    mode: 'bridge',
    bridgeType: 'ipunban',
    commands: [],
    needsDuration: false,
    historyType: 'ipunban',
    deactivates: 'ipban',
  },
];

export function getPunishmentActions(db) {
  const raw = getSetting(db, SETTING_KEY, '');
  if (!raw) return structuredClone(DEFAULT_PUNISHMENT_ACTIONS);
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return structuredClone(DEFAULT_PUNISHMENT_ACTIONS);
    }
    return parsed.map(normalizeAction);
  } catch {
    return structuredClone(DEFAULT_PUNISHMENT_ACTIONS);
  }
}

export function savePunishmentActions(db, actions) {
  const normalized = actions.map(normalizeAction);
  validateActions(normalized);
  setSetting(db, SETTING_KEY, JSON.stringify(normalized));
  return normalized;
}

function normalizeAction(a) {
  const mode = a.mode === 'console' ? 'console' : 'bridge';
  const commands = Array.isArray(a.commands)
    ? a.commands.map((c) => String(c).trim()).filter(Boolean)
    : typeof a.commands === 'string'
      ? a.commands
          .split('\n')
          .map((c) => c.trim())
          .filter(Boolean)
      : [];
  return {
    id: String(a.id || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_'),
    label: String(a.label || a.id || 'Action').trim().slice(0, 64),
    permission: String(a.permission || `punish.${a.id}`).trim(),
    buttonClass: String(a.buttonClass || 'btn-ghost').trim(),
    serverId: a.serverId ? String(a.serverId).trim() : null,
    mode,
    bridgeType: String(a.bridgeType || a.id || '').trim(),
    commands,
    needsDuration: !!a.needsDuration,
    historyType: String(a.historyType || a.id || '').trim(),
    deactivates: a.deactivates ? String(a.deactivates).trim() : null,
  };
}

function validateActions(actions) {
  if (!actions.length) throw new Error('At least one punishment action is required');
  const ids = new Set();
  for (const a of actions) {
    if (!a.id) throw new Error('Each action needs an id');
    if (ids.has(a.id)) throw new Error(`Duplicate action id: ${a.id}`);
    ids.add(a.id);
    if (!a.permission) throw new Error(`Action "${a.id}" needs a permission`);
    if (a.mode === 'bridge' && !a.bridgeType) {
      throw new Error(`Action "${a.id}" bridge mode requires bridgeType`);
    }
    if (a.mode === 'console' && !a.commands.length) {
      throw new Error(`Action "${a.id}" console mode requires at least one command`);
    }
  }
}

export function getActionById(db, id) {
  const actions = getPunishmentActions(db);
  return actions.find((a) => a.id === id) || null;
}

export function listActionsForStaff(db, groupSlug) {
  return getPunishmentActions(db).filter((a) => staffHasPermission(groupSlug, a.permission));
}

export function applyPlaceholders(template, ctx) {
  const durationMin =
    ctx.durationMinutes != null && ctx.durationMinutes > 0 ? Math.floor(ctx.durationMinutes) : null;
  const durationSec = durationMin != null ? durationMin * 60 : null;
  const map = {
    '{player}': ctx.playerName || '',
    '{reason}': ctx.reason || '',
    '{staff}': ctx.staffUsername || 'panel',
    '{duration}': durationMin != null ? String(durationMin) : '',
    '{durationSeconds}': durationSec != null ? String(durationSec) : '',
    '{serverId}': ctx.serverId || '',
    '{serverName}': ctx.serverName || ctx.serverId || '',
    '{expiresAt}': ctx.expiresAt != null ? String(ctx.expiresAt) : '',
  };
  let out = template;
  for (const [key, val] of Object.entries(map)) {
    out = out.split(key).join(val);
  }
  return out.replace(/^\/+/, '').trim();
}
