const roleCache = new Map();
const CACHE_MS = 5 * 60 * 1000;

/**
 * Highest non-@everyone role for a guild member (for message badges).
 */
export async function resolveMemberDisplayRole(client, guildId, userId) {
  if (!client?.isReady?.() || !guildId || !userId) return null;

  const key = `${guildId}:${userId}`;
  const hit = roleCache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_MS) {
    return { name: hit.name, color: hit.color };
  }

  try {
    const guild = client.guilds.cache.get(guildId) || (await client.guilds.fetch(guildId).catch(() => null));
    if (!guild) return null;

    const member =
      guild.members.cache.get(userId) || (await guild.members.fetch(userId).catch(() => null));
    if (!member) return null;

    const roles = member.roles.cache
      .filter((r) => r.id !== guild.id)
      .sort((a, b) => b.position - a.position);

    const top = roles.first();
    const name = top?.name || 'Member';
    let color = top?.hexColor || null;
    if (color === '#000000') color = null;

    const out = { name, color };
    roleCache.set(key, { ...out, ts: Date.now() });
    return out;
  } catch {
    return null;
  }
}
