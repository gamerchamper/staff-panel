import express from 'express';
import {
  listStaffRepSummaries,
  getStaffRepProfile,
  buildStaffRepProfileUrl,
} from '../services/staffReputation.js';

export function createReputationRoutes(ctx) {
  const router = express.Router();
  const { db, config } = ctx;
  const { requireStaff, requirePerm } = ctx.auth;

  router.use(requireStaff);

  router.get('/', requirePerm('reputation.view'), (_req, res) => {
    const staff = listStaffRepSummaries(db).map((row) => ({
      ...row,
      profileUrl: buildStaffRepProfileUrl(config, row.username),
    }));
    res.json({ staff });
  });

  router.get('/me', requireStaff, (req, res) => {
    const profile = getStaffRepProfile(db, req.staff.username, {
      limit: Number(req.query.limit) || 50,
    });
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    res.json({
      ...profile,
      profileUrl: buildStaffRepProfileUrl(config, req.staff.username),
    });
  });

  router.get('/staff/:username', requirePerm('reputation.view'), (req, res) => {
    const profile = getStaffRepProfile(db, req.params.username, {
      limit: Number(req.query.limit) || 50,
    });
    if (!profile) return res.status(404).json({ error: 'Staff not found' });
    res.json({
      ...profile,
      profileUrl: buildStaffRepProfileUrl(config, profile.staff.username),
    });
  });

  return router;
}
