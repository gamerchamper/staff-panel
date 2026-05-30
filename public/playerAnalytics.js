/**
 * Player Analytics tab — Plan (Player Analytics) API mirror in the staff panel.
 */

function paFormatPlaytime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '0m';
  const mins = Math.floor(n / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 48) return m ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d}d ${rh}h` : `${d}d`;
}

function paStat(label, value, escapeHtml) {
  const displayed = value === null || value === undefined || value === '' ? '—' : String(value);
  return `<div class="pa-stat">
    <span class="pa-stat-label">${escapeHtml(label)}</span>
    <span class="pa-stat-value">${escapeHtml(displayed)}</span>
  </div>`;
}

function planNotConfiguredMessage(err) {
  return /enable playerplan|playerplan.*base url/i.test(String(err || ''));
}

function paSection(title, iconHtml, body) {
  return `<section class="pa-section">
    <div class="pa-section-head">${iconHtml}<span>${title}</span></div>
    <div class="pa-section-body">${body}</div>
  </section>`;
}

function paFlags(p, escapeHtml) {
  const flags = [
    p.online ? { t: 'Online now', cls: 'online' } : { t: 'Offline', cls: '' },
    p.banned ? { t: 'Banned', cls: 'bad' } : null,
    p.jailed ? { t: 'Jailed', cls: 'warn' } : null,
    p.muted ? { t: 'Muted', cls: 'warn' } : null,
    p.operator ? { t: 'Operator', cls: '' } : null,
    p.discordLinked ? { t: 'Discord linked', cls: 'online' } : { t: 'Discord not linked', cls: '' },
  ].filter(Boolean);
  return flags
    .map((f) => `<span class="pa-flag ${f.cls}">${escapeHtml(f.t)}</span>`)
    .join('');
}

function renderPlanExtensions(rows, escapeHtml) {
  if (!rows?.length) return '<p class="muted">No plugin extension data.</p>';
  const byPlugin = {};
  for (const r of rows) {
    const plugin = r.plugin || 'Extension';
    if (!byPlugin[plugin]) byPlugin[plugin] = [];
    byPlugin[plugin].push(r);
  }
  return Object.entries(byPlugin)
    .map(([plugin, items]) => {
      const cells = items
        .map(
          (r) => `<div class="pa-ext-item">
            <span class="label">${escapeHtml(r.label)}</span>
            <span class="value">${escapeHtml(String(r.value ?? '—'))}</span>
          </div>`
        )
        .join('');
      return `<div class="pa-ext-group"><p class="pa-ext-plugin">${escapeHtml(plugin)}</p><div class="pa-ext-grid">${cells}</div></div>`;
    })
    .join('');
}

function renderSessionsTable(sessions, formatTs, escapeHtml) {
  if (!sessions?.length) return '<p class="muted">No sessions recorded.</p>';
  const rows = sessions
    .slice(0, 50)
    .map((s) => {
      const start = s.ts ? formatTs(s.ts) : '—';
      const len = paFormatPlaytime(s.lengthMs);
      const server = escapeHtml(s.serverName || '—');
      return `<tr><td>${start}</td><td>${len}</td><td>${server}</td></tr>`;
    })
    .join('');
  return `<div class="pa-table-wrap"><table class="pa-table"><thead><tr><th>Started</th><th>Length</th><th>Server</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderConnectionsTable(connections, formatTs, escapeHtml) {
  if (!connections?.length) return '<p class="muted">No connection history.</p>';
  const rows = connections
    .map((c) => {
      const ip = c.ip != null ? escapeHtml(String(c.ip)) : '—';
      const geo = escapeHtml(c.geolocation || '—');
      const seen = c.date ? formatTs(Number(c.date)) : '—';
      return `<tr><td>${seen}</td><td class="mono">${ip}</td><td>${geo}</td></tr>`;
    })
    .join('');
  return `<div class="pa-table-wrap"><table class="pa-table"><thead><tr><th>When</th><th>IP</th><th>Location</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderKillSection(p, escapeHtml) {
  return `<div class="pa-stat-grid">
    ${paStat('Player kills (7d)', p.playerKills7d, escapeHtml)}
    ${paStat('Player kills (30d)', p.playerKills30d, escapeHtml)}
    ${paStat('Deaths (7d)', p.deaths7d, escapeHtml)}
    ${paStat('Mob kills (30d)', p.mobKills30d, escapeHtml)}
    ${paStat('KDR (7d)', p.playerKdr7d, escapeHtml)}
    ${paStat('KDR (30d)', p.playerKdr30d, escapeHtml)}
    ${paStat('Total deaths', p.deathCount, escapeHtml)}
    ${paStat('Total mob kills', p.mobKillCount, escapeHtml)}
    ${paStat('Total player kills', p.playerKillCount, escapeHtml)}
  </div>`;
}

function renderActivitySection(p, escapeHtml) {
  return `<div class="pa-stat-grid">
    ${paStat('Playtime (7d)', p.playtime7dLabel, escapeHtml)}
    ${paStat('Playtime (30d)', p.playtime30dLabel, escapeHtml)}
    ${paStat('Sessions (7d)', p.sessions7d, escapeHtml)}
    ${paStat('Sessions (30d)', p.sessions30d, escapeHtml)}
    ${paStat('Activity index', p.activityIndex, escapeHtml)}
    ${paStat('Activity group', p.activityGroup, escapeHtml)}
    ${paStat('Favorite server', p.favoriteServer, escapeHtml)}
    ${paStat('Join address', p.joinAddress, escapeHtml)}
  </div>`;
}

function renderOverviewSection(p, formatTs, escapeHtml) {
  return `<div class="pa-stat-grid">
    ${paStat('Total playtime', p.playtimeLabel, escapeHtml)}
    ${paStat('Active playtime', p.activePlaytimeLabel, escapeHtml)}
    ${paStat('AFK ratio', p.afkRatio != null ? `${p.afkRatio}%` : null, escapeHtml)}
    ${paStat('Sessions', p.sessionCount, escapeHtml)}
    ${paStat('Kicks', p.kickCount, escapeHtml)}
    ${paStat('Registered', p.registered ? formatTs(p.registered) : null, escapeHtml)}
    ${paStat('Last seen', p.lastSeen ? formatTs(p.lastSeen) : null, escapeHtml)}
    ${paStat('Balance', p.balance, escapeHtml)}
    ${paStat('Claims', p.claimCount, escapeHtml)}
  </div>`;
}

function paLayoutFrame(sidebarHtml, mainHtml) {
  return `<aside class="pa-sidebar">${sidebarHtml}</aside>
    <div class="pa-main">${mainHtml}</div>`;
}

export function renderPlayerAnalyticsShell(escapeHtml, icon, query = '') {
  return `<div class="player-analytics-page">
    <div class="panel pa-search-bar">
      <div class="panel-body">
        <form class="pa-search-form" id="pa-search-form" action="javascript:void(0)" method="get">
          <h2 class="pa-search-title">${icon('insights')} Player Analytics</h2>
          <p class="muted pa-search-desc">Live data from your linked Plan webserver — same player page as Player Analytics.</p>
          <div class="pa-search-row">
            <input type="text" id="pa-search-input" class="pa-search-input select-sm" placeholder="Username or UUID…" maxlength="36" value="${escapeHtml(query)}" autocomplete="off" />
            <button type="button" class="btn btn-primary" id="pa-load-btn">${icon('search')} Load player</button>
          </div>
          <p class="muted pa-search-hint" id="pa-search-hint">Enter a player and press Load player.</p>
        </form>
      </div>
    </div>
    <div class="pa-layout" id="pa-layout-host">
      <div class="pa-empty">${icon('person_search')}<p>Search a player or pick one from the list.</p></div>
    </div>
  </div>`;
}

export function renderPlayerAnalyticsContent(data, deps) {
  const { escapeHtml, icon, formatTs } = deps;
  const { plan, overview, table, configured, error } = data;

  if (!configured) {
    return paLayoutFrame(
      '',
      `<div class="pa-empty">${icon('settings')}
        <p>PlayerPlan is not configured.</p>
        <p class="muted">Enable it in Settings → PlayerPlan analytics (base URL + server name).</p></div>`
    );
  }

  const sidebarOverview = overview?.available
    ? `<div class="panel pa-sidebar-panel">
        <div class="panel-head">${icon('dns')} Server overview</div>
        <div class="panel-body">
          <div class="pa-overview-cards">
            <div class="pa-overview-card"><strong>${overview.onlinePlayers ?? '—'}</strong><span>Online</span></div>
            <div class="pa-overview-card"><strong>${overview.totalPlayers ?? '—'}</strong><span>Registered</span></div>
            <div class="pa-overview-card"><strong>${overview.sessions ?? '—'}</strong><span>Sessions</span></div>
            <div class="pa-overview-card"><strong>${overview.newPlayers ?? '—'}</strong><span>Regular</span></div>
          </div>
          ${overview.timestamp ? `<p class="muted pa-overview-ts">Plan snapshot: ${escapeHtml(String(overview.timestamp))}</p>` : ''}
        </div>
      </div>`
    : overview?.error
      ? `<div class="panel pa-sidebar-panel pa-sidebar-hint">
          <div class="panel-head">${icon('dns')} Server overview</div>
          <div class="panel-body"><p class="muted">${escapeHtml(overview.error)}</p></div>
        </div>`
      : '';

  const players = table?.players || [];
  const activeName = (plan?.player?.name || '').toLowerCase();
  const listHtml = players.length
    ? `<div class="panel pa-sidebar-panel pa-players-panel">
        <div class="panel-head">${icon('groups')} Players <span class="muted">· ${players.length}</span></div>
        <div class="panel-body">
          <div class="pa-player-list">${players
            .slice(0, 120)
            .map((row) => {
              const name = escapeHtml(row.playerName || '—');
              const active =
                activeName && (row.playerName || '').toLowerCase() === activeName ? ' active' : '';
              const pt = paFormatPlaytime(row.playtimeActive);
              return `<button type="button" class="pa-player-row${active}" data-pa-player="${escapeHtml(row.playerName || '')}">
                <span><strong>${name}</strong></span>
                <span class="pa-row-meta">${escapeHtml(pt)}</span>
              </button>`;
            })
            .join('')}</div>
        </div>
      </div>`
    : '';

  let mainHtml = '';
  if (error && !plan?.available) {
    mainHtml = `<div class="pa-empty"><p class="error">${escapeHtml(error)}</p></div>`;
  } else if (plan?.available && plan.player) {
    const p = plan.player;

    mainHtml = `<div class="pa-main-scroll">
      <div class="pa-hero">
        <div class="pa-hero-avatar">${icon('person')}</div>
        <div class="pa-hero-info">
          <h3>${escapeHtml(p.name || '—')}</h3>
          <div class="pa-hero-meta">
            <span class="mono">${escapeHtml(p.uuid || '—')}</span>
            <span>${icon('schedule')} Synced ${formatTs(plan.fetchedAt)}</span>
          </div>
          <div class="pa-flags">${paFlags(p, escapeHtml)}</div>
        </div>
      </div>
      ${paSection('Overview', icon('dashboard'), renderOverviewSection(p, formatTs, escapeHtml))}
      ${paSection('Online activity', icon('timeline'), renderActivitySection(p, escapeHtml))}
      ${paSection('PvP & PvE', icon('sports_martial_arts'), renderKillSection(p, escapeHtml))}
      ${paSection('Sessions', icon('history'), renderSessionsTable(p.sessionEvents || [], formatTs, escapeHtml))}
      ${paSection('Connections & geo', icon('public'), renderConnectionsTable(p.connections || [], formatTs, escapeHtml))}
      ${p.countries?.length ? paSection('Countries', icon('flag'), `<p>${p.countries.map((c) => escapeHtml(c)).join(', ')}</p>`) : ''}
      ${paSection('Plugin data', icon('extension'), renderPlanExtensions(p.extensionRows || [], escapeHtml))}
    </div>`;
  } else {
    mainHtml = `<div class="pa-empty">${icon('insights')}
      <p>Select a player from the list or search above.</p>
      <p class="muted">Data is fetched from Plan <code>GET /v1/player</code>.</p></div>`;
  }

  return paLayoutFrame(`${sidebarOverview}${listHtml}`, mainHtml);
}

export async function loadPlayerAnalyticsData(deps) {
  const { api, state, $, escapeHtml, icon, formatTs, setPanelLoading } = deps;
  const host = $('#pa-layout-host');
  if (!host) return;

  const query = (state.analyticsQuery || $('#pa-search-input')?.value || '').trim();
  setPanelLoading(host, 'Loading Plan analytics');

  try {
    const [overviewRes, tableRes] = await Promise.all([
      api('/players/analytics/server-overview').catch((e) => ({
        configured: !planNotConfiguredMessage(e.message),
        error: e.message,
        overview: planNotConfiguredMessage(e.message)
          ? null
          : { available: false, error: e.message },
      })),
      api('/players/analytics/players-table').catch((e) => ({
        configured: !planNotConfiguredMessage(e.message),
        error: e.message,
        table: planNotConfiguredMessage(e.message) ? null : { players: [] },
      })),
    ]);

    let playerRes = null;
    if (query.length >= 2) {
      try {
        playerRes = await api(`/players/analytics?player=${encodeURIComponent(query)}`);
      } catch (e) {
        playerRes = { error: e.message, configured: !planNotConfiguredMessage(e.message) };
      }
    }

    const payload = {
      configured:
        overviewRes.configured !== false &&
        tableRes.configured !== false &&
        playerRes?.configured !== false,
      overview: overviewRes.overview,
      table: tableRes.table,
      error: overviewRes.error || tableRes.error || playerRes?.error,
    };

    if (playerRes?.plan) {
      payload.plan = playerRes.plan;
      state.analyticsData = playerRes.plan;
    } else if (state.analyticsData?.available) {
      payload.plan = state.analyticsData;
    }

    host.innerHTML = renderPlayerAnalyticsContent(payload, { escapeHtml, icon, formatTs });

    host.querySelectorAll('.pa-player-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.paPlayer;
        if (!name) return;
        state.analyticsQuery = name;
        const input = $('#pa-search-input');
        if (input) input.value = name;
        void loadPlayerAnalyticsData(deps);
      });
    });
  } catch (e) {
    host.innerHTML = `<div class="pa-empty"><p class="error">${escapeHtml(e.message)}</p></div>`;
  }
}
