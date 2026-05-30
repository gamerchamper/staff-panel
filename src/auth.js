import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';

export function signToken(staff, sessionSecret, sessionToken, groupSlug, sessionTtlHours = 1) {
  const hours = Math.max(0.25, Number(sessionTtlHours) || 1);
  return jwt.sign(
    {
      sub: staff.id,
      username: staff.username,
      role: staff.role,
      groupSlug,
      sessionToken,
    },
    sessionSecret,
    { expiresIn: Math.round(hours * 3600) }
  );
}

export function verifyToken(token, sessionSecret) {
  try {
    return jwt.verify(token, sessionSecret);
  } catch {
    return null;
  }
}

export function checkPassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

export function verifyTotp(secret, token) {
  return authenticator.verify({ token: token.replace(/\s/g, ''), secret });
}

export async function totpQrDataUrl(username, secret, issuer) {
  const otpauth = authenticator.keyuri(username, issuer, secret);
  return QRCode.toDataURL(otpauth);
}

export function staffFromRequest(req, sessionSecret) {
  const header = req.headers.authorization;
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : null;
  const cookie = req.cookies?.staff_token;
  const token = bearer || cookie;
  if (!token) return null;
  return verifyToken(token, sessionSecret);
}
