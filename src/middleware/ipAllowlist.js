import { getSettings } from '../permissionService.js';
import { checkPanelAccess } from '../services/ipAllowlist.js';
import { isPanelPublicApiPath } from './panelPublicApi.js';

export function createIpAllowlistMiddleware(db) {
  return (req, res, next) => {
    if (
      req.path.startsWith('/api/public') ||
      isPanelPublicApiPath(req.path) ||
      req.path === '/records' ||
      req.path.startsWith('/share') ||
      req.path.startsWith('/rep')
    ) {
      return next();
    }
    const settings = getSettings(db);
    const check = checkPanelAccess(settings, req);
    if (check.allowed) return next();

    const wantsJson =
      req.path.startsWith('/api') ||
      req.path === '/runtime-config.json' ||
      req.headers.accept?.includes('application/json');
    if (wantsJson) {
      return res.status(403).json({ error: check.message, ip: check.ip });
    }
    res.status(403).type('html').send(`<!DOCTYPE html><html><body style="font-family:system-ui;background:#0a0606;color:#f5ebe8;padding:2rem">
      <h1>Access denied</h1>
      <p>${check.message}</p>
      <p style="color:#a08078">Your IP: ${check.ip}</p>
    </body></html>`);
  };
}
