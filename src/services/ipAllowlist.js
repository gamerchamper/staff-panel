/** Panel login / UI access by client IP (owner setting). */

export function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    const first = String(forwarded).split(',')[0].trim();
    if (first) return normalizeIp(first);
  }
  const real = req.headers['x-real-ip'];
  if (real) return normalizeIp(String(real).trim());
  const sock = req.socket?.remoteAddress || '';
  return normalizeIp(sock);
}

function normalizeIp(ip) {
  let s = String(ip || '').trim();
  if (s.startsWith('::ffff:')) s = s.slice(7);
  if (s === '::1') return '127.0.0.1';
  return s;
}

export function parseAllowlist(raw) {
  return String(raw || '')
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function matchCidr(clientIp, cidr) {
  const [base, bitsStr] = cidr.split('/');
  const bits = Number(bitsStr);
  if (!base || Number.isNaN(bits) || bits < 0 || bits > 32) return false;
  const ipInt = ipv4ToInt(clientIp);
  const baseInt = ipv4ToInt(base);
  if (ipInt == null || baseInt == null) return false;
  if (bits === 0) return true;
  const mask = bits === 32 ? 0xffffffff : (~0 << (32 - bits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function matchEntry(clientIp, entry) {
  const e = entry.trim();
  if (!e) return false;
  if (e.includes('/')) return matchCidr(clientIp, e);
  if (e.endsWith('.*')) {
    const prefix = e.slice(0, -2);
    return clientIp.startsWith(prefix);
  }
  return clientIp === e;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

export function isIpAllowed(clientIp, allowlistEntries, { allowLoopback = true } = {}) {
  const ip = normalizeIp(clientIp);
  if (allowLoopback && LOOPBACK.has(ip)) return true;
  const list = Array.isArray(allowlistEntries) ? allowlistEntries : parseAllowlist(allowlistEntries);
  if (!list.length) return false;
  return list.some((entry) => matchEntry(ip, entry));
}

export function checkPanelAccess(settings, req) {
  if (!settings?.ipAllowlistEnabled) {
    return { allowed: true };
  }
  const ip = getClientIp(req);
  const allowed = isIpAllowed(ip, settings.ipAllowlist || []);
  return {
    allowed,
    ip,
    message: allowed
      ? null
      : 'Access to the staff panel is restricted from your IP address.',
  };
}
