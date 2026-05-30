import express from 'express';
import { audit } from '../staffStore.js';
import { getPanelPublicBase } from '../services/panelConfig.js';
import {
  createShareLink,
  revokeShareLink,
  getShareLinkRow,
} from '../services/shareLinks.js';

export function createShareRoutes(ctx) {
  const router = express.Router();
  const { db, config } = ctx;
  const { requireStaff, requirePerm } = ctx.auth;

  router.use(requireStaff);

  router.post('/', requirePerm('share.create'), (req, res) => {
    try {
      const { resourceType, resourceId, messageId, ttlHours, label } = req.body || {};
      const created = createShareLink(db, {
        resourceType,
        resourceId,
        messageId,
        ttlHours,
        label,
        createdBy: req.staff.username,
      });
      const panelOrigin = getPanelPublicBase(config).origin;
      const url = `${panelOrigin}/share/${created.token}`;
      audit(
        db,
        req.staff.username,
        'share.create',
        JSON.stringify({
          resourceType: created.resourceType,
          resourceId: created.resourceId,
          messageId: created.messageId,
          token: created.token,
        })
      );
      res.status(201).json({ ...created, url });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.delete('/:token', requirePerm('share.create'), (req, res) => {
    const token = String(req.params.token || '').trim();
    const row = getShareLinkRow(db, token);
    if (!row) return res.status(404).json({ error: 'Not found' });
    revokeShareLink(db, token, req.staff.username);
    audit(db, req.staff.username, 'share.revoke', token);
    res.json({ ok: true });
  });

  return router;
}
