import express from 'express';
import { listPublicPunishmentRecords } from '../services/punishmentRecords.js';
import { resolvePublicShare } from '../services/shareLinks.js';
import {
  resolvePublicReferral,
  submitRepFromReferral,
  buildStaffRepProfileUrl,
} from '../services/staffReputation.js';
import { buildStaffProfile } from '../services/staffProfile.js';

export function createPublicRoutes(ctx) {
  const router = express.Router();
  const { db } = ctx;

  router.get('/punishments', (req, res) => {
    const data = listPublicPunishmentRecords(db, req.query);
    if (!data.enabled) {
      return res.status(403).json({ error: 'Public punishment records are disabled' });
    }
    res.json(data);
  });

  router.get('/punishments/player/:name', (req, res) => {
    const data = listPublicPunishmentRecords(db, {
      ...req.query,
      player: req.params.name,
      limit: req.query.limit || 100,
    });
    if (!data.enabled) {
      return res.status(403).json({ error: 'Public punishment records are disabled' });
    }
    res.json(data);
  });

  router.get('/rep/referral/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    const resolved = resolvePublicReferral(db, token);
    if (!resolved.ok) {
      return res.status(resolved.status || 404).json({ error: resolved.error });
    }
    const { referral, alreadyUsed, entry } = resolved;
    res.json({
      referral: {
        ticketNumber: referral.ticketNumber,
        staffUsername: referral.staffUsername,
        openerName: referral.openerName,
        expiresAt: referral.expiresAt,
        alreadyUsed,
      },
      entry: entry || null,
      staffProfileUrl: buildStaffRepProfileUrl(ctx.config, referral.staffUsername),
    });
  });

  router.post('/rep/referral/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    const result = submitRepFromReferral(db, token, {
      rating: req.body?.rating,
      comment: req.body?.comment,
      authorName: req.body?.authorName,
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    res.json({
      ok: true,
      entry: result.entry,
      staffProfileUrl: buildStaffRepProfileUrl(ctx.config, result.entry.staffUsername),
    });
  });

  /** @deprecated Use /staff-profile/:username — kept for older clients. */
  router.get('/rep/staff/:username', async (req, res) => {
    const profile = await buildStaffProfile(db, ctx.config, req.params.username, {
      discordClient: ctx.discordClient,
      publicView: true,
    });
    if (!profile) return res.status(404).json({ error: 'Staff not found' });
    res.json(profile);
  });

  router.get('/staff-profile/:username', async (req, res) => {
    const profile = await buildStaffProfile(db, ctx.config, req.params.username, {
      discordClient: ctx.discordClient,
      publicView: true,
    });
    if (!profile) return res.status(404).json({ error: 'Staff not found' });
    res.json(profile);
  });

  router.get('/share/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    if (!/^[a-f0-9]{48}$/i.test(token)) {
      return res.status(400).json({ error: 'Invalid share link' });
    }
    const result = resolvePublicShare(db, token, { incrementView: true });
    if (!result.ok) {
      return res.status(result.status || 404).json({ error: result.error });
    }
    res.json(result);
  });

  return router;
}
