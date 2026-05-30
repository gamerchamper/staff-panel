import express from 'express';
import {
  normalizePlayerUuid,
  renderDefaultSteveHeadPng,
  renderPlayerHeadPng,
} from '../services/playerSkins.js';

/**
 * Public PNG avatars — must stay unauthenticated (see middleware/panelPublicApi.js).
 * Loaded via <img src="/api/player-heads/..."> on the panel host without Bearer tokens.
 */
export function createPlayerHeadRoutes(ctx) {
  const router = express.Router();
  const { db } = ctx;

  function sendHeadPng(res, png) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(png);
  }

  router.get('/:uuid.png', async (req, res) => {
    const raw = String(req.params.uuid || '').toLowerCase();
    const size = Math.min(256, Math.max(16, Number(req.query.size) || 64));

    try {
      if (raw === 'steve' || raw === 'default') {
        return sendHeadPng(res, await renderDefaultSteveHeadPng(size));
      }

      const id = normalizePlayerUuid(req.params.uuid);
      if (!id) return res.status(400).end();

      const png = await renderPlayerHeadPng(db, id, size);
      sendHeadPng(res, png);
    } catch (err) {
      console.error('[player-heads]', err.message);
      try {
        sendHeadPng(res, await renderDefaultSteveHeadPng(size));
      } catch {
        res.status(500).end();
      }
    }
  });

  return router;
}
