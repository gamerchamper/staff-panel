import {
  reloadPermissions,
  staffHasPermission,
  listPermissionsForGroup,
  getGroupSlug,
} from '../permissionService.js';
import { getStaffById } from '../staffStore.js';
import { staffFromRequest, verifyToken } from '../auth.js';
import { isSessionValid, touchSession } from '../staffStore.js';

export function createAuthMiddleware(ctx) {
  const { db, config } = ctx;
  reloadPermissions(db);

  function requireStaff(req, res, next) {
    const payload = staffFromRequest(req, config.sessionSecret);
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });

    if (payload.sessionToken && !isSessionValid(db, payload.sessionToken)) {
      return res.status(401).json({ error: 'Session expired or revoked' });
    }

    const staff = getStaffById(db, payload.sub);
    if (!staff) return res.status(401).json({ error: 'Unauthorized' });

    if (payload.sessionToken) touchSession(db, payload.sessionToken);

    const groupSlug = getGroupSlug(db, staff);
    req.staff = staff;
    req.groupSlug = groupSlug;
    req.tokenPayload = payload;
    req.permissions = listPermissionsForGroup(groupSlug);
    next();
  }

  function requirePerm(permission) {
    return (req, res, next) => {
      if (!staffHasPermission(req.groupSlug, permission)) {
        return res.status(403).json({ error: 'Permission denied' });
      }
      next();
    };
  }

  return { requireStaff, requirePerm };
}
