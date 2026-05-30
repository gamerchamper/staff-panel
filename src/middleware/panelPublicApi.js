/**
 * Routes allowed on the panel HTTP server (separate from the API port).
 *
 * The panel UI loads some resources via plain <img src="/api/..."> which cannot send
 * Authorization: Bearer (token lives for apiPublicUrl). Do not mount requireStaff
 * routes here — only public, cacheable assets.
 */
export const PANEL_PUBLIC_API_PREFIXES = ['/api/player-heads'];

export function isPanelPublicApiPath(pathname) {
  const p = String(pathname || '');
  return PANEL_PUBLIC_API_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

/** Reject other /api/* on the panel host so misconfiguration cannot repeat the 401 img issue. */
export function createPanelPublicApiGuard() {
  return (req, res, next) => {
    if (!req.path.startsWith('/api')) return next();
    if (isPanelPublicApiPath(req.path)) return next();
    return res.status(404).json({
      error: 'Not found',
      hint: 'Authenticated API calls must use apiPublicUrl from runtime-config.json, not the panel host.',
    });
  };
}
