/** @typedef {'helper'|'moderator'|'admin'} StaffRole */

export const ROLE_RANK = { helper: 1, moderator: 2, admin: 3 };

export const PERMISSIONS = {
  'panel.view': ['helper', 'moderator', 'admin'],
  'chat.view': ['helper', 'moderator', 'admin'],
  'inventory.view': ['helper', 'moderator', 'admin'],
  'players.view': ['helper', 'moderator', 'admin'],
  'punish.mute': ['helper', 'moderator', 'admin'],
  'punish.unmute': ['helper', 'moderator', 'admin'],
  'punish.warn': ['moderator', 'admin'],
  'punish.kick': ['moderator', 'admin'],
  'punish.ban': ['moderator', 'admin'],
  'punish.tempban': ['moderator', 'admin'],
  'punish.ipban': ['admin'],
  'punish.ipunban': ['admin'],
  'punish.unban': ['moderator', 'admin'],
  'punish.history': ['helper', 'moderator', 'admin'],
  'discord.link': ['helper', 'moderator', 'admin'],
  'discord.command': ['helper', 'moderator', 'admin'],
  'staff.manage': ['admin'],
};

/**
 * @param {StaffRole} role
 * @param {string} permission
 */
export function roleHas(role, permission) {
  const allowed = PERMISSIONS[permission];
  if (!allowed) return false;
  return allowed.includes(role);
}

/**
 * @param {StaffRole} role
 * @param {string[]} permissions
 */
export function roleHasAny(role, permissions) {
  return permissions.some((p) => roleHas(role, p));
}
