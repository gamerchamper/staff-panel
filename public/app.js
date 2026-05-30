import { mcTextToHtml, ansiToHtml } from './mcColors.js';
import { mountVscodeFiles, unmountVscodeFiles } from './vscode-files.js';
import { loadAdminPayments } from './payments-ui.js';
import { loadAdminGroups } from './groups-ui.js';
import {
  renderPlayerAnalyticsShell,
  loadPlayerAnalyticsData,
  renderPlayerAnalyticsContent,
} from './playerAnalytics.js';

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const icon = (name) => `<span class="material-icons-round">${name}</span>`;

function panelLoadingHtml(label = 'Loading') {
  return `<div class="panel-loading" role="status" aria-live="polite" aria-busy="true">
    <div class="panel-loading-inner">
      <img class="panel-loading-logo" src="/assets/logo.png" alt="Normal Survival" />
      <div class="panel-loading-spinner" aria-hidden="true"></div>
      <p class="panel-loading-label">${escapeHtml(label)}</p>
    </div>
  </div>`;
}

function setPanelLoading(el, label = 'Loading') {
  if (el) el.innerHTML = panelLoadingHtml(label);
}

function themedCheckboxHtml(id, label, checked, desc = '') {
  const on = checked ? 'on' : '';
  const iconName = checked ? 'check_circle' : 'radio_button_unchecked';
  return `<label class="setting-toggle perm-tile ${on}" for="${escapeHtml(id)}">
    <input type="checkbox" id="${escapeHtml(id)}" ${checked ? 'checked' : ''} hidden />
    <span class="perm-tile-check material-icons-round">${iconName}</span>
    <span class="perm-tile-label">${escapeHtml(label)}</span>
    ${desc ? `<span class="perm-tile-desc">${escapeHtml(desc)}</span>` : ''}
  </label>`;
}

function bindThemedCheckboxes(root = document) {
  $$(`.setting-toggle input[type="checkbox"]`, root).forEach((input) => {
    if (input.dataset.themedBound) return;
    input.dataset.themedBound = '1';
    input.addEventListener('change', () => {
      const tile = input.closest('.setting-toggle');
      if (!tile) return;
      tile.classList.toggle('on', input.checked);
      const check = tile.querySelector('.perm-tile-check');
      if (check) check.textContent = input.checked ? 'check_circle' : 'radio_button_unchecked';
    });
  });
}

function readThemedCheckbox(id) {
  return $(`#${id}`)?.checked ?? false;
}

function renderCaseRoleBadge(m) {
  const msgType = m.messageType || m.message_type;
  const role = m.authorRole || m.author_role || '';
  if (msgType === 'discord' && m.discordRoleName) {
    const color = m.discordRoleColor;
    const style = color
      ? ` style="--discord-role-color:${escapeHtml(color)};color:${escapeHtml(color)};border-color:${escapeHtml(color)};background-color:${escapeHtml(color)}1a"`
      : '';
    return `<span class="case-role-badge discord-role"${style}>${escapeHtml(m.discordRoleName)}</span>`;
  }
  if (role && role !== 'discord') {
    return `<span class="case-role-badge">${escapeHtml(role)}</span>`;
  }
  if (msgType === 'discord') {
    return `<span class="case-role-badge discord-role">Member</span>`;
  }
  if (role) return `<span class="case-role-badge">${escapeHtml(role)}</span>`;
  return '';
}

let state = {
  user: null,
  permissions: [],
  settings: {
    inventoryEnabled: false,
    chatAutoRefresh: true,
    chatRefreshSeconds: 2,
    chatDefaultServer: '',
    filesDefaultServer: '',
    ipAllowlistEnabled: false,
    ticketStatuses: [],
    ticketStatusesRaw: '',
  },
  serverList: [],
  chatPunishPlayer: '',
  token: localStorage.getItem('staff_token'),
  selectedPlayer: null,
  view: 'dashboard',
  bridgeOnline: false,
  servers: [],
  chatSince: 0,
  chatSinceId: 0,
  chatBuffer: [],
  chatRenderedKeys: new Set(),
  chatFollow: true,
  chatPollInFlight: false,
  chatPollAbort: null,
  chatTimer: null,
  chatServerFilterChosen: false,
  consoleSince: 0,
  consoleSinceId: 0,
  consoleEmptyPolls: 0,
  consoleBuffer: [],
  consoleRenderedKeys: new Set(),
  consoleFollow: true,
  consoleServer: '',
  consoleTimer: null,
  serverSubTab: 'console',
  fsDir: '.',
  fsOpenFile: '',
  fsEditorContent: '',
  consoleView: 'live',
  consoleArchiveDay: null,
  profilePlayer: null,
  staffProfileUsername: null,
  profileTab: 'overview',
  profileIpSubTab: 'overview',
  profileGeoCache: null,
  ticketTimer: null,
  ticketMsgPollTimer: null,
  ticketMsgPollInFlight: false,
  ticketMsgSince: 0,
  ticketMsgKeys: new Set(),
  ticketFollow: true,
  serverFilter: '',
  lookupQuery: '',
  lookupServerFilter: '',
  lookupData: null,
  comprehensionQuery: '',
  comprehensionServerFilter: '',
  comprehensionData: null,
  comprehensionLeaderboard: null,
  comprehensionLeaderboardLoading: false,
  auditFilter: '',
  profileChatServer: null,
  selectedTicketId: null,
  ticketStatusFilter: '',
  selectedCaseId: null,
  casePollTimer: null,
  modFeedFilter: '',
  modFeedSearch: '',
  modFeedPollTimer: null,
  analyticsQuery: '',
  analyticsData: null,
  caseMsgSince: 0,
  caseRenderedMsgKeys: new Set(),
  casePollInFlight: false,
  caseFollowMessages: true,
  punishActions: [],
  chatHistoryDate: new Date().toISOString().slice(0, 10),
  apiBase: '',
  playerBlacklist: [],
  worldServerFilter: '',
  worldSearchQuery: '',
  loginDiscord: null,
  loginSecurity: null,
  loginChallenge: null,
  loginFormLoadedAt: 0,
  loginTurnstileToken: null,
  loginTurnstileWidgetId: null,
  discord2faCode: null,
  paymentMonth: null,
  paymentMonths: [],
  paymentPeriod: 'this_month',
  groupsSelectedSlug: null,
  ticketStatuses: [],
  aiStatus: null,
  aiPrompt: '',
  aiSystemPrompt:
    'You are a local Minecraft staff assistant. Be concise, evidence-based, and cautious. Do not invent facts.',
  aiResponse: null,
  aiLoading: false,
  aiRestarting: false,
  aiUseComprehensionContext: true,
  comprehensionAi: null,
  aiStatusTimer: null,
  comprehensionAiTimer: null,
  overviewData: null,
  auditData: null,
  leaderboardData: null,
  economyContext: null,
  ticketListData: null,
  ticketDetailData: null,
  caseListData: null,
  caseDetailData: null,
  aiContextSelections: {
    lookup: true,
    comprehension: false,
    profile: false,
    tickets: false,
    cases: false,
    economy: false,
    dashboard: false,
    leaderboard: false,
    audit: false,
    chat: false,
    console: false,
  },
  publicProfileUsername: null,
  comprehensionAiContextSelections: {
    scores: true,
    plan: true,
    discord: true,
    behavior: true,
    geo: true,
    history: true,
    evidence: true,
    briefing: true,
    stats: true,
  },
};

async function loadRuntimeConfig() {
  const res = await fetch('/runtime-config.json');
  if (!res.ok) throw new Error('Could not load runtime config');
  const cfg = await res.json();
  state.apiBase = String(cfg.apiUrl || '').replace(/\/$/, '');
}

async function api(path, opts = {}) {
  const base = state.apiBase || '';
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(`${base}/api${path}`, { ...opts, headers, credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

async function publicApi(path, opts = {}) {
  const base = state.apiBase || '';
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  const res = await fetch(`${base}/api${path}`, { ...opts, headers, credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function parsePublicStaffProfilePath() {
  const m = location.pathname.match(/^\/staff\/([^/]+)\/?$/i);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).trim();
  } catch {
    return String(m[1] || '').trim();
  }
}

function staffProfilePath(username) {
  return `/staff/${encodeURIComponent(String(username || '').trim())}`;
}

const DISCORD_MAX_FILE_BYTES = 25 * 1024 * 1024;
const DISCORD_MAX_FILES = 10;

async function apiFormData(path, formData, opts = {}) {
  const base = state.apiBase || '';
  const headers = { ...(opts.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(`${base}/api${path}`, {
    method: opts.method || 'POST',
    body: formData,
    headers,
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function validateDiscordFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length > DISCORD_MAX_FILES) {
    throw new Error(`Maximum ${DISCORD_MAX_FILES} files per message`);
  }
  for (const f of files) {
    if (f.size > DISCORD_MAX_FILE_BYTES) {
      throw new Error(`"${f.name}" exceeds Discord's 25 MB limit`);
    }
  }
  return files;
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderCaseReplyFileList(fileInput, listId = 'case-reply-files-list') {
  const listEl = $(`#${listId}`);
  if (!listEl || !fileInput) return;
  const files = Array.from(fileInput.files || []);
  if (!files.length) {
    listEl.innerHTML = '';
    return;
  }
  listEl.innerHTML = files
    .map((f) => `<span class="case-reply-file-chip">${escapeHtml(f.name)} <span class="muted">(${formatFileSize(f.size)})</span></span>`)
    .join('');
}

function hasPerm(p) {
  if (state.user?.groupSlug === 'owner') return true;
  return state.permissions.includes(p);
}

function canManageStaffIdentity() {
  return state.user?.groupSlug === 'owner';
}

function canViewPlayerIps() {
  return hasPerm('players.view_ip');
}

function hasAnyPunishPerm() {
  return [
    'punish.mute',
    'punish.unmute',
    'punish.warn',
    'punish.kick',
    'punish.ban',
    'punish.tempban',
    'punish.unban',
    'punish.ipban',
    'punish.ipunban',
  ].some((p) => hasPerm(p));
}

/** Sidebar tab id → tabs.* permission slug */
const NAV_TAB_PERM = {
  dashboard: 'tabs.dashboard',
  chat: 'tabs.chat',
  'chat-history': 'tabs.chat_history',
  server: 'tabs.server',
  'player-lookup': 'tabs.player_lookup',
  'player-comprehension': 'tabs.player_comprehension',
  'player-analytics': 'tabs.player_analytics',
  players: 'tabs.players',
  inventory: 'tabs.inventory',
  punish: 'tabs.punish',
  'punishment-cases': 'tabs.punishment_cases',
  'moderation-feed': 'tabs.moderation_feed',
  leaderboard: 'tabs.leaderboard',
  world: 'tabs.world',
  tickets: 'tabs.tickets',
  'ticket-config': 'tabs.ticket_config',
  discord: 'tabs.discord',
  'discord-bot': 'tabs.discord_bot',
  security: 'tabs.security',
  'admin-users': 'tabs.staff_users',
  'admin-groups': 'tabs.staff_groups',
  'admin-servers': 'tabs.staff_servers',
  'admin-sessions': 'tabs.staff_sessions',
  'admin-logins': 'tabs.staff_logins',
  'admin-settings': 'tabs.staff_settings',
  'admin-payments': 'tabs.payments',
  'admin-punishments': 'tabs.punishment_config',
  'audit-log': 'tabs.audit_log',
  economy: 'tabs.economy',
  ai: 'tabs.ai',
  reputation: 'tabs.reputation',
};

function hasTab(viewId) {
  const perm = NAV_TAB_PERM[viewId];
  if (!perm) return false;
  if (viewId === 'inventory' && !state.settings.inventoryEnabled) return false;
  if (viewId === 'player-analytics') {
    return hasPerm(perm) || hasPerm('players.comprehension');
  }
  return hasPerm(perm);
}

/** Views opened from sidebar profile, links, etc. — not listed in the nav menu. */
const INTERNAL_PANEL_VIEWS = new Set(['staff-profile']);

function ensureAllowedView() {
  const allowed = navItems().map(([id]) => id);
  if (!allowed.length) {
    state.view = 'dashboard';
    return;
  }
  if (INTERNAL_PANEL_VIEWS.has(state.view)) return;
  if (!allowed.includes(state.view)) {
    state.view = allowed[0];
  }
}

function chatLinePlayerName(m) {
  return String(m.player_name || m.playerName || '').trim();
}

function resolveDefaultChatServer() {
  const def = String(state.settings.chatDefaultServer || '').trim();
  if (!def) return '';
  if (state.servers?.some((s) => s.serverId === def)) return def;
  return def;
}

function applyChatServerFilterDefaults() {
  const def = resolveDefaultChatServer();
  if (def && !state.chatServerFilterChosen) state.serverFilter = def;
  const sel = $('#chat-server-filter');
  if (sel) sel.value = state.serverFilter || '';
}

function bumpChatCursor(messages, cursor = {}) {
  let ts = Number(cursor.ts) || 0;
  let id = Number(cursor.id) || 0;
  for (const m of messages || []) {
    const nextTs = Number(m.ts);
    const nextId = Number(m.id);
    if (Number.isFinite(nextTs) && nextTs > ts) ts = nextTs;
    if (Number.isFinite(nextId) && nextId > id) id = nextId;
  }
  return { ts, id };
}

function ensureChatPollRunning() {
  if (state.view !== 'chat' || !$('#chat-log')) return;
  if (!state.settings.chatAutoRefresh) {
    if (state.chatTimer) {
      clearInterval(state.chatTimer);
      state.chatTimer = null;
    }
    return;
  }
  const ms = Math.max(1000, (state.settings.chatRefreshSeconds || 2) * 1000);
  if (state.chatTimer) return;
  state.chatTimer = setInterval(() => loadChatMessages(false), ms);
}

function clearTimers() {
  if (state.chatPollAbort) {
    state.chatPollAbort.abort();
    state.chatPollAbort = null;
  }
  state.chatPollInFlight = false;
  if (state.chatTimer) clearInterval(state.chatTimer);
  if (state.ticketTimer) clearInterval(state.ticketTimer);
  if (state.ticketMsgPollTimer) clearInterval(state.ticketMsgPollTimer);
  if (state.consoleTimer) clearInterval(state.consoleTimer);
  state.chatTimer = null;
  state.ticketTimer = null;
  state.ticketMsgPollTimer = null;
  state.consoleTimer = null;
}

function formatTs(ts) {
  const n = Number(ts);
  if (!n || Number.isNaN(n)) return '—';
  const d = new Date(n);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

/** Compact timestamp for narrow player timeline sidebar */
function formatTimelineTs(ts) {
  const n = Number(ts);
  if (!n || Number.isNaN(n)) return '—';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function shareLinkBtnHtml({ resourceType, resourceId, messageId, title = 'Copy public share link', compact = false }) {
  if (!hasPerm('share.create')) return '';
  const id = Number(resourceId);
  if (!Number.isFinite(id) || id < 1) return '';
  const label = compact ? icon('link') : `${icon('link')} Share`;
  return `<button type="button" class="btn btn-ghost btn-sm share-link-btn" title="${escapeHtml(title)}"
    data-share-type="${escapeHtml(resourceType)}"
    data-share-id="${id}"
    ${messageId != null && Number.isFinite(Number(messageId)) ? `data-share-message-id="${Number(messageId)}"` : ''}>${label}</button>`;
}

async function handleShareLinkClick(btn) {
  const resourceType = btn.dataset.shareType;
  const resourceId = Number(btn.dataset.shareId);
  const messageId = btn.dataset.shareMessageId ? Number(btn.dataset.shareMessageId) : undefined;
  btn.disabled = true;
  try {
    const data = await api('/shares', {
      method: 'POST',
      body: JSON.stringify({ resourceType, resourceId, messageId }),
    });
    const url = data.url;
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      const prev = btn.innerHTML;
      btn.innerHTML = `${icon('check')} Copied`;
      setTimeout(() => {
        btn.innerHTML = prev;
      }, 2200);
    } else {
      prompt('Share link (copy):', url);
    }
  } catch (e) {
    alert(e.message);
  } finally {
    btn.disabled = false;
  }
}

function bindShareLinkButtons() {
  if (document.body.dataset.shareBound) return;
  document.body.dataset.shareBound = '1';
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.share-link-btn');
    if (!btn) return;
    e.preventDefault();
    handleShareLinkClick(btn);
  });
}

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  if (d > 0) return `${d}d ${h % 24}h ${m % 60}m`;
  if (h > 0) return `${h}h ${m % 60}m ${s % 60}s`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

function render() {
  clearTimers();
  const app = $('#app');
  if (state.publicProfileUsername) {
    app.innerHTML = renderPublicStaffProfileShell();
    bindPublicStaffProfileShell();
    return;
  }
  if (!state.user) {
    app.innerHTML = renderLogin();
    bindLogin();
    return;
  }
  ensureAllowedView();
  app.innerHTML = renderPanel();
  bindPanel();
  refreshStatus();
}

function renderPublicStaffProfileShell() {
  const loggedIn = !!state.user;
  return `<div class="public-profile-layout">
    <header class="public-profile-bar">
      <a href="/" class="public-profile-brand">
        <img src="/assets/logo.png" alt="Normal Survival" width="40" height="40" />
        <span>Normal Survival</span>
      </a>
      <div class="public-profile-bar-actions">
        ${
          loggedIn
            ? `<a href="/" class="btn btn-ghost btn-sm">${icon('dashboard')} Staff panel</a>`
            : `<a href="/" class="btn btn-primary btn-sm">${icon('login')} Staff login</a>`
        }
      </div>
    </header>
    <main class="public-profile-main">
      <div class="staff-profile-page staff-profile-page--public" id="staff-profile-root">${panelLoadingHtml('Loading profile')}</div>
    </main>
    <footer class="public-profile-footer"><span class="muted">Verified ticket reviews from closed support tickets</span></footer>
  </div>`;
}

function bindPublicStaffProfileShell() {
  loadPublicStaffProfileView();
}

function renderLogin() {
  const dc = state.loginDiscord || {};
  const discordPrimary = dc.enabled && dc.configured;
  const showPassword = !discordPrimary || dc.allowPasswordFallback;
  const discord2fa = !!state.discord2faCode;

  const discordBlock = discordPrimary
    ? `
        <div class="discord-login-embed">
          <div class="discord-login-brand">
            <svg class="discord-logo" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037 12.3 12.3 0 0 0-.608 1.25 18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>
            <div>
              <strong>Sign in with Discord</strong>
              <p class="muted">Use your Discord account linked to the staff server${dc.allowRegister ? ' — new staff can register automatically' : ''}.</p>
            </div>
          </div>
          <a class="btn btn-discord" id="discord-login-btn" href="${escapeHtml(dc.loginUrl || '#')}">
            ${icon('login')} Continue with Discord
          </a>
        </div>`
    : '';

  const securityOn = state.loginSecurity?.enabled !== false;
  const securityBadge = securityOn
    ? `<p class="login-security-badge">${icon('shield')} Protected sign-in · bot &amp; brute-force detection</p>`
    : '';

  const passwordBlock = showPassword && !discord2fa
    ? `
        ${discordPrimary ? '<div class="login-divider"><span>or use password</span></div>' : ''}
        <form id="login-form" method="post" action="/" autocomplete="on">
          <input type="text" name="website" class="login-trap" tabindex="-1" autocomplete="off" aria-hidden="true" />
          <label>${icon('person')} Username</label>
          <input id="login-username" name="username" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required />
          <label>${icon('lock')} Password</label>
          <input id="login-password" name="password" type="password" autocomplete="current-password" required />
          <div id="totp-block" class="hidden">
            <label>${icon('pin')} Authenticator code</label>
            <input name="totp" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code" />
          </div>
          <div id="login-turnstile" class="login-turnstile"></div>
          <button type="submit" class="btn btn-primary btn-action" id="login-submit-btn" disabled>${icon('login')} Sign in</button>
        </form>`
    : '';

  const discord2faBlock = discord2fa
    ? `
        <p class="muted" style="text-align:center;margin-bottom:16px">Discord sign-in verified — enter your authenticator code.</p>
        <form id="discord-2fa-form" method="post" action="/" autocomplete="on">
          <label>${icon('pin')} Authenticator code</label>
          <input name="totp" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code" required autofocus />
          <button type="submit" class="btn btn-primary btn-action" style="margin-top:12px">${icon('login')} Complete sign in</button>
        </form>`
    : '';

  return `
    <div class="login-wrap">
      <div class="login-card animate-in ${discordPrimary ? 'login-card-discord' : ''}">
        <img class="login-logo" src="/assets/logo.png" alt="Normal Survival" />
        <h1>Staff Panel</h1>
        <p class="sub">Normal Survival staff moderation</p>
        ${securityBadge}
        <div id="login-error" class="error hidden"></div>
        ${discordBlock}
        ${discord2faBlock}
        ${passwordBlock}
      </div>
    </div>`;
}

function navItems() {
  return [
    ['dashboard', 'Dashboard', 'dashboard', hasTab('dashboard')],
    ['audit-log', 'Audit log', 'history_edu', hasTab('audit-log') && hasPerm('audit.view')],
    ['economy', 'Economy', 'inventory_2', hasTab('economy') && hasPerm('economy.view')],
    ['chat', 'Live chat', 'forum', hasTab('chat')],
    ['chat-history', 'Chat history', 'history', hasTab('chat-history')],
    ['server', 'Server', 'dns', hasTab('server')],
    ['player-lookup', 'Player lookup', 'manage_search', hasTab('player-lookup')],
    ['player-comprehension', 'Player Comprehension', 'psychology', hasTab('player-comprehension')],
    ['ai', 'AI', 'smart_toy', hasTab('ai') && hasPerm('ai.view')],
    ['players', 'Players', 'person_search', hasTab('players')],
    ['inventory', 'Inventory', 'inventory_2', hasTab('inventory')],
    ['punish', 'Punishments', 'gavel', hasTab('punish')],
    ['punishment-cases', 'Completed punishments', 'folder_special', hasTab('punishment-cases')],
    ['moderation-feed', 'Failed Attempts', 'shield', hasTab('moderation-feed')],
    ['player-analytics', 'Player Analytics', 'insights', hasTab('player-analytics')],
    ['leaderboard', 'Leaderboard', 'emoji_events', hasTab('leaderboard')],
    ['world', 'World', 'public', hasTab('world')],
    ['tickets', 'Tickets', 'confirmation_number', hasTab('tickets')],
    ['reputation', 'Staff reputation', 'thumb_up', hasTab('reputation') && hasPerm('reputation.view')],
    ['ticket-config', 'Ticket setup', 'settings', hasTab('ticket-config')],
    ['discord', 'Discord', 'chat', hasTab('discord')],
    ['discord-bot', 'Bot', 'smart_toy', hasTab('discord-bot')],
    ['security', '2FA', 'security', hasTab('security')],
    ['admin-users', 'Staff', 'group', hasTab('admin-users')],
    ['admin-groups', 'Groups', 'shield', hasTab('admin-groups')],
    ['admin-servers', 'Servers', 'dns', hasTab('admin-servers')],
    ['admin-sessions', 'Sessions', 'devices', hasTab('admin-sessions')],
    ['admin-logins', 'Logins', 'history', hasTab('admin-logins')],
    ['admin-settings', 'Settings', 'tune', hasTab('admin-settings')],
    ['admin-payments', 'Payment History', 'payments', hasTab('admin-payments')],
    ['admin-punishments', 'Punishments', 'gavel', hasTab('admin-punishments')],
  ].filter(([, , , ok]) => ok);
}

function renderPanel() {
  const nav = navItems();
  const sections = [];
  let last = '';
  for (const [id, label, ic, ok] of nav) {
    const sec = id.startsWith('admin') || id === 'ticket-config' ? 'Admin' : id.startsWith('ticket') ? 'Support' : 'Main';
    if (sec !== last && (sec === 'Admin' || sec === 'Support')) {
      sections.push({ type: 'label', text: sec });
      last = sec;
    }
    sections.push({ type: 'btn', id, label, ic });
  }

  return `
    <div class="layout">
      <aside class="sidebar">
        <div class="sidebar-brand">
          <img src="/assets/logo.png" alt="Normal Survival" />
          <span>Staff Panel</span>
        </div>
        <nav class="sidebar-nav" aria-label="Panel navigation">
        ${sections
          .map((s) =>
            s.type === 'label'
              ? `<div class="nav-section">${s.text}</div>`
              : `<button class="nav-btn ${state.view === s.id ? 'active' : ''}" data-view="${s.id}">
                  ${icon(s.ic)} ${s.label}
                </button>`
          )
          .join('')}
        </nav>
        <div class="sidebar-footer">
          <button type="button" class="sidebar-user-card" id="sidebar-user-profile" title="View your staff profile">
            ${staffMcHeadHtml(state.user, 44)}
            <div class="sidebar-user-meta">
              <strong>${escapeHtml(state.user.username)}</strong>
              <span class="group-badge">${escapeHtml(state.user.groupName || state.user.groupSlug || '')}</span>
            </div>
          </button>
          <button class="btn btn-ghost btn-sm" id="logout-btn" style="margin-top:10px;width:100%">
            ${icon('logout')} Sign out
          </button>
        </div>
      </aside>
      <main class="main animate-in">
        <div class="topbar">
          <h2>${panelViewTitle()}</h2>
          ${hasPerm('players.lookup') ? `<div class="global-search-wrap" id="global-search-wrap">
            <span class="material-icons-round global-search-icon">search</span>
            <input type="search" id="global-player-search" class="global-search-input" placeholder="Search player…" autocomplete="off" maxlength="36" />
            <div id="global-search-results" class="global-search-dropdown hidden"></div>
          </div>` : ''}
          <div id="status-pill" class="status-pill offline"><span class="dot"></span> Checking…</div>
        </div>
        <div id="view-root">${renderView()}</div>
      </main>
    </div>`;
}

function panelViewTitle() {
  if (state.view === 'staff-profile') {
    const target = state.staffProfileUsername || state.user?.username;
    if (!target || target === state.user?.username) return 'My profile';
    return `${target} — Staff profile`;
  }
  return navItems().find(([id]) => id === state.view)?.[1] || 'Panel';
}

function staffMcHeadHtml(user, size = 40, className = 'staff-profile-head') {
  const u = user || {};
  const uuid = u.minecraftUuid;
  if (uuid) {
    return `<img class="${className}" src="${playerHeadUrl(uuid, u.minecraftUsername, size)}" width="${size}" height="${size}" alt="" loading="lazy"${playerHeadImgAttrs(size)} />`;
  }
  return `<span class="${className} staff-profile-head-empty" style="--head-size:${size}px" aria-hidden="true"><span class="material-icons-round">person</span></span>`;
}

function openStaffProfile(username) {
  const name = username ? String(username).trim() : state.user?.username;
  if (!name) return;
  if (state.user && canManageStaffIdentity()) {
    state.publicProfileUsername = null;
    state.staffProfileUsername = username ? name : null;
    state.view = 'staff-profile';
    render();
    return;
  }
  window.location.href = staffProfilePath(name);
}

function renderView() {
  switch (state.view) {
    case 'staff-profile':
      return `<div class="staff-profile-page" id="staff-profile-root">${panelLoadingHtml('Loading profile')}</div>`;
    case 'chat':
      return `<div class="chat-page">
        <div class="panel chat-main-panel">
          <div class="panel-head chat-panel-head">
            <div class="chat-head-left">${icon('forum')} Live chat <span class="live-badge">● LIVE</span></div>
            <select id="chat-server-filter" class="select-sm" title="Filter by server"><option value="">All servers</option></select>
          </div>
          <div class="panel-body chat-log mc-font" id="chat-log">${panelLoadingHtml('Loading chat')}</div>
        </div>
        ${hasAnyPunishPerm()
          ? `<div class="panel chat-punish-panel">
          <div class="panel-head">${icon('gavel')} Quick punish</div>
          <div class="panel-body chat-punish-dock">
            <p class="muted chat-punish-hint" id="chat-punish-hint">Click a chat message to select that player.</p>
            <form class="punish-form-card" id="chat-punish-form">
              <div class="punish-form-grid">
                <label>Type<select id="chat-punish-type" class="select-sm"><option value="">Loading…</option></select></label>
                <label>Player<input type="text" id="chat-punish-player" placeholder="Player name" value="${escapeHtml(state.chatPunishPlayer || '')}" /></label>
                <label>Reason<input type="text" id="chat-punish-reason" placeholder="Reason" /></label>
                <label class="punish-dur-field">Duration (min)<input type="number" id="chat-punish-duration" class="chat-punish-dur" min="1" placeholder="Minutes" /></label>
              </div>
              <button type="button" class="btn btn-primary btn-sm btn-action" id="chat-punish-submit">${icon('gavel')} Submit</button>
            </form>
            <div id="chat-punish-msg"></div>
          </div>
        </div>`
          : ''}
      </div>`;
    case 'server':
      return `<div class="server-workspace">
        <div class="server-toolbar">
          <select id="server-picker" class="select-sm"><option value="">Select server…</option></select>
          <div class="server-subtabs">
            ${hasPerm('console.view') ? `<button type="button" class="subtab ${state.serverSubTab === 'console' ? 'active' : ''}" data-sub="console">${icon('terminal')} Console</button>` : ''}
            ${hasPerm('server.files.view') ? `<button type="button" class="subtab ${state.serverSubTab === 'files' ? 'active' : ''}" data-sub="files">${icon('folder')} Files</button>` : ''}
          </div>
        </div>
        <div id="server-subview"></div>
      </div>`;
    case 'player-lookup':
      return `<div class="player-lookup-page">
        <div class="panel lookup-search-bar">
          <div class="panel-body lookup-search-bar-inner">
            <form class="player-lookup-search" id="player-lookup-form">
              <span class="lookup-search-title">${icon('manage_search')} Player lookup</span>
              <input type="text" id="player-lookup-input" class="player-lookup-input" placeholder="Username or UUID…" autocomplete="off" maxlength="36" value="${escapeHtml(state.lookupQuery || '')}" />
              <button type="submit" class="btn btn-primary">${icon('search')} Search</button>
            </form>
          </div>
        </div>
        <div id="player-lookup-results" class="lookup-results-host">
          <p class="player-lookup-empty muted">Enter a Minecraft username or UUID and press Search.</p>
        </div>
      </div>`;
    case 'player-comprehension':
      return `<div class="player-comprehension-page">
        <div class="panel comp-search-bar">
          <div class="panel-body comp-search-body">
            <div class="comp-search-top">
              <h2 class="comp-search-title">${icon('psychology')} Player Comprehension</h2>
              <p class="comp-search-desc muted">Multi-signal analysis: chat, geo, punishments, tickets, and play patterns. Algorithmic — verify with evidence.</p>
            </div>
            <form class="comp-search-form" id="comprehension-form">
              <input type="text" id="comprehension-input" class="comp-search-input" placeholder="Username or UUID…" autocomplete="off" maxlength="36" value="${escapeHtml(state.comprehensionQuery || '')}" aria-label="Player username or UUID" />
              <div class="comp-search-actions">
                <button type="submit" class="btn btn-primary comp-analyze-btn">${icon('auto_awesome')} Analyze</button>
                <p class="comp-search-hint muted" id="comp-search-hint">Enter a player and press <strong>Analyze</strong> to generate a staff briefing.</p>
              </div>
            </form>
          </div>
        </div>
        <div class="panel comp-leaderboard-panel" id="comp-leaderboard-panel">
          <div class="panel-head comp-leaderboard-head">
            <span>${icon('leaderboard')} Top 30 active (Plan) — overall score</span>
            <button type="button" class="btn btn-ghost btn-sm" id="comp-leaderboard-refresh" title="Force rescan now (auto-refreshes every 3 hours)">${icon('refresh')} Rescan</button>
          </div>
          <div class="panel-body" id="comp-leaderboard-body">
            <p class="muted comp-leaderboard-placeholder">Loading activity leaderboard…</p>
          </div>
        </div>
        <div id="comprehension-results" class="comp-results-host"></div>
      </div>`;
    case 'ai':
      return `<div class="ai-page">
        <div class="ai-shell">
          <div class="ai-topbar">
            <div class="ai-topbar-copy">
              <h2>${icon('smart_toy')} Local AI</h2>
              <p class="muted">Chat with local <code>phi3:mini</code> for player profiling, staff notes, and moderation analysis.</p>
            </div>
            ${renderAiToolbarActions()}
          </div>
          <div id="ai-status-card">${renderAiStatusCard(state.aiStatus)}</div>
          <div class="ai-thread" id="ai-prompt-result">${renderAiPromptResult(state.aiResponse)}</div>
          <div class="ai-composer-wrap">
            <form id="ai-prompt-form" class="ai-prompt-form">
              <textarea id="ai-prompt-input" class="ai-prompt-input" rows="5" placeholder="Message Local AI...">${escapeHtml(state.aiPrompt || '')}</textarea>
              <div class="ai-composer-toolbar">
                <div class="ai-composer-meta">
                  ${renderAiContextPicker()}
                  <details class="ai-advanced">
                    <summary>Advanced instructions</summary>
                    <label class="ai-advanced-label">System prompt</label>
                    <textarea id="ai-system-input" class="ai-system-input" rows="4" placeholder="System instructions">${escapeHtml(state.aiSystemPrompt || '')}</textarea>
                  </details>
                </div>
                <button type="submit" class="btn btn-primary ai-send-btn" id="ai-prompt-submit">${icon('send')} Send</button>
              </div>
            </form>
          </div>
        </div>
      </div>`;
    case 'players':
      return `<div class="players-page">
        ${hasPerm('staff.settings.manage') ? `        <div class="panel player-blacklist-panel">
          <div class="panel-head">${icon('block')} Player blacklist <span class="muted">(owner — hidden from Players list &amp; all chat views)</span></div>
          <div class="panel-body" id="player-blacklist-admin">
            <p class="muted">Blacklisted usernames are hidden from the player list and profiles.</p>
            <div class="player-blacklist-add">
              <input type="text" id="bl-username" placeholder="Username" maxlength="16" />
              <input type="text" id="bl-note" placeholder="Note (optional)" />
              <button type="button" class="btn btn-warn btn-sm" id="bl-add">${icon('block')} Blacklist</button>
            </div>
            <div id="bl-msg"></div>
            <div id="player-blacklist-list" class="player-blacklist-list">${panelLoadingHtml('Loading blacklist')}</div>
          </div>
        </div>` : ''}
        <div class="grid-2 players-layout">
        <div class="panel players-list-panel">
          <div class="panel-head">${icon('person_search')} Players
            <span class="muted" id="players-count"></span>
            <input type="text" id="player-search" class="select-sm" placeholder="Search username…" style="min-width:160px" />
            <button type="button" class="btn btn-ghost btn-sm" id="players-refresh" title="Refresh">${icon('refresh')}</button>
          </div>
          <div class="panel-body players-list-body" id="player-list">${panelLoadingHtml('Loading players')}</div>
        </div>
        <div class="panel players-profile-panel">
          <div class="panel-head" id="profile-head">${icon('badge')} Player profile</div>
          <div class="panel-body players-profile-body" id="player-profile">
            <span class="muted">Select a player to view saved chat, alts, and punishments.</span>
          </div>
        </div>
      </div></div>`;
    case 'chat-history':
      return `<div class="panel"><div class="panel-head">${icon('history')} Chat archive</div>
        <div class="panel-body">
          <div class="filters-row">
            <input type="date" id="hist-date" value="${state.chatHistoryDate}" />
            <input type="text" id="hist-player" placeholder="Player filter" />
            <input type="text" id="hist-q" placeholder="Search messages" />
            <select id="hist-server" class="select-sm"><option value="">All servers</option></select>
            <button class="btn btn-primary btn-sm" id="hist-load">${icon('search')} Load</button>
          </div>
          <div class="chat-log mc-font" id="hist-log">Select a date and load.</div>
        </div></div>`;
    case 'reputation':
      return `<div class="reputation-page" id="reputation-page">
        <div class="panel reputation-panel">
          <div class="panel-head">${icon('thumb_up')} Staff reputation
            <button type="button" class="btn btn-ghost btn-sm" id="rep-refresh">${icon('refresh')}</button>
          </div>
          <div class="panel-body" id="reputation-root">${panelLoadingHtml('Loading reputation')}</div>
        </div>
      </div>`;
    case 'tickets':
      const ticketStatuses = state.ticketStatuses?.length ? state.ticketStatuses : DEFAULT_TICKET_STATUSES;
      return `<div class="tickets-layout-3">
        <div class="panel ticket-list-panel"><div class="panel-head">${icon('confirmation_number')} Tickets
          <select id="ticket-filter" class="select-sm">
            <option value=""${state.ticketStatusFilter === '' ? ' selected' : ''}>All</option>
            ${ticketStatuses.map((s) => `<option value="${escapeHtml(s)}"${state.ticketStatusFilter === s ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}
          </select></div>
          <div class="panel-body ticket-list-body" id="ticket-list">${panelLoadingHtml('Loading tickets')}</div></div>
        <div class="panel ticket-detail-panel"><div class="panel-head" id="ticket-detail-head">Select a ticket</div>
          <div class="panel-body ticket-detail-body" id="ticket-detail"><span class="muted">Choose a ticket from the list.</span></div></div>
        <div class="panel ticket-sidebar-panel"><div class="panel-head">${icon('person')} Minecraft player</div>
          <div class="panel-body ticket-player-sidebar" id="ticket-player-sidebar"><span class="muted">Select a ticket with an MC username.</span></div></div>
      </div>`;
    case 'ticket-config':
      return `<div class="panel"><div class="panel-head">${icon('settings')} Discord ticket system</div>
        <div class="panel-body" id="ticket-config-body">${panelLoadingHtml('Loading ticket settings')}</div></div>`;
    case 'inventory':
      return `<div class="grid-2">
        <div class="panel"><div class="panel-head">${icon('groups')} Players</div><div class="panel-body player-list" id="player-list">${panelLoadingHtml('Loading players')}</div></div>
        <div class="panel"><div class="panel-head">${icon('inventory_2')} <span id="inv-player">select player</span></div>
        <div class="panel-body"><div class="inv-grid" id="inv-grid"></div></div></div></div>`;
    case 'punish':
      return `<div class="panel"><div class="panel-head">${icon('gavel')} Issue punishment</div>
        <div class="panel-body">
          <form class="punish-form-card" id="punish-form">
            <div class="punish-form-grid">
              <label>Type<select id="punish-type" class="select-sm"><option value="">Loading…</option></select></label>
              <label>Player<input id="punish-player" placeholder="Player name" value="${escapeHtml(state.selectedPlayer || '')}" /></label>
              <label>IP (optional)<input id="punish-ip" placeholder="For IP ban / unban" /></label>
              <label>Reason<input id="punish-reason" placeholder="Reason" /></label>
              <label class="punish-dur-field" id="punish-dur-wrap">Duration (min)<input id="punish-duration" type="number" min="1" placeholder="Minutes" /></label>
            </div>
            <p class="muted punish-hint" id="punish-hint">Bans and kicks apply on the Velocity proxy and all connected game servers when linked.</p>
            <button type="button" class="btn btn-primary btn-action" id="punish-submit">${icon('gavel')} Submit punishment</button>
            <div id="punish-msg"></div>
          </form>
        </div></div>
        <div class="panel" style="margin-top:16px"><div class="panel-head">Recent history</div><div class="panel-body" id="punish-history"></div></div>`;
    case 'leaderboard':
      return `<div class="leaderboard-page" id="leaderboard-root">${panelLoadingHtml('Loading leaderboard')}</div>`;
    case 'world':
      return `<div class="world-page" id="world-root">${panelLoadingHtml('Loading world map')}</div>`;
    case 'moderation-feed':
      return `<div class="mod-feed-page">
        <div class="panel">
          <div class="panel-head">${icon('shield')} Failed Attempts</div>
          <div class="panel-body" id="mod-feed-body">${panelLoadingHtml('Loading activity')}</div>
        </div>
      </div>`;
    case 'player-analytics':
      return renderPlayerAnalyticsShell(escapeHtml, icon, state.analyticsQuery || '');
    case 'punishment-cases':
      return `<div class="punishment-cases-layout">
        <div class="panel case-list-panel">
          <div class="panel-head">${icon('folder_special')} Completed punishments
            <input type="text" id="case-search" class="select-sm" placeholder="Search player…" />
          </div>
          <div class="panel-body case-list-body" id="case-list">${panelLoadingHtml('Loading cases')}</div>
        </div>
        <div class="panel case-thread-panel">
          <div class="panel-head" id="case-thread-head">${icon('description')} Case thread</div>
          <div class="panel-body case-thread-body" id="case-thread"><span class="muted">Select a case from the list.</span></div>
        </div>
      </div>`;
    case 'discord-bot':
      return `<div class="discord-bot-layout" id="discord-bot-root">
        <div class="discord-bot-sidebar panel">
          <div class="panel-head">${icon('tag')} Channels</div>
          <div class="panel-body" id="dc-channels">${panelLoadingHtml('Loading channels')}</div>
        </div>
        <div class="discord-bot-main panel">
          <div class="panel-head"><span id="dc-channel-title">Select a channel</span>
            <button type="button" class="btn btn-ghost btn-sm" id="dc-refresh-msgs">${icon('refresh')}</button>
          </div>
          <div class="dc-messages-wrap">
            <div class="dc-messages" id="dc-messages"><span class="muted">Choose a text channel to view and send messages as the bot.</span></div>
          </div>
          <div class="dc-compose">
            <textarea id="dc-compose-input" rows="3" placeholder="Message as bot… (Enter to send, Shift+Enter for newline)" maxlength="2000"></textarea>
            <button type="button" class="btn btn-primary dc-send-btn" id="dc-send" title="Send">${icon('send')}</button>
          </div>
        </div>
        <div class="discord-bot-members panel">
          <div class="panel-head">${icon('groups')} Members
            <input type="text" id="dc-member-search" class="select-sm" placeholder="Search…" />
          </div>
          <div class="panel-body" id="dc-members">${panelLoadingHtml('Loading members')}</div>
        </div>
      </div>`;
    case 'discord':
      return `<div class="panel"><div class="panel-head">${icon('link')} Account linking</div><div class="panel-body">
        <h3 class="settings-subhead">Discord</h3>
        <div id="discord-link-status">${panelLoadingHtml('Loading link status')}</div>
        <p class="muted" style="margin-top:12px">Generate a code, then run <code>/link &lt;code&gt;</code> in Discord. Linking lets punishment thread replies use your Discord name and avatar.</p>
        <button class="btn btn-primary" id="gen-link">${icon('add_link')} Generate code</button>
        <button type="button" class="btn btn-ghost btn-sm" id="discord-refresh-status">${icon('refresh')} Refresh status</button>
        <button type="button" class="btn btn-ghost btn-sm" id="discord-unlink">${icon('link_off')} Unlink Discord</button>
        <h3 class="settings-subhead" style="margin-top:24px">Minecraft</h3>
        <div id="minecraft-link-status">${panelLoadingHtml('Loading link status')}</div>
        <p class="muted" style="margin-top:12px">Use the same code in-game: <code>/sblink &lt;code&gt;</code>. In-game punishments (<code>/sbwarn</code>, <code>/sbban</code>, etc.) will create completed punishment cases and Discord threads under your staff account.</p>
        <button type="button" class="btn btn-ghost btn-sm" id="minecraft-refresh-status">${icon('refresh')} Refresh Minecraft status</button>
        <button type="button" class="btn btn-ghost btn-sm" id="minecraft-unlink">${icon('link_off')} Unlink Minecraft</button>
        <div id="link-result" style="margin-top:16px"></div>
      </div></div>`;
    case 'security':
      return `<div class="panel"><div class="panel-head">${icon('security')} 2FA</div><div class="panel-body">
        <p>Status: <strong>${state.user.totpEnabled ? 'Enabled' : 'Disabled'}</strong></p>
        ${
          !state.user.totpEnabled
            ? `<button class="btn btn-primary" id="setup-2fa">${icon('qr_code_2')} Setup</button>
        <div id="qr-area"></div><input id="totp-confirm" placeholder="6-digit code" inputmode="numeric" />
        <button class="btn btn-primary" id="enable-2fa">Enable</button>`
            : `<p class="muted" style="margin-top:12px">Enter your current authenticator code to remove 2FA from this account.</p>
        <input id="totp-disable" placeholder="6-digit code" inputmode="numeric" style="margin-top:12px" />
        <button class="btn btn-danger" id="disable-2fa" style="margin-top:12px">${icon('link_off')} Remove 2FA</button>
        <p id="disable-2fa-msg" class="error hidden" style="margin-top:12px"></p>`
        }
      </div></div>`;
    case 'admin-users':
      return `<div class="panel"><div class="panel-head">Staff <button class="btn btn-primary btn-sm" id="add-user-btn">${icon('person_add')}</button></div>
        <div class="panel-body" id="admin-users"></div><div id="user-modal" class="hidden"></div></div>`;
    case 'admin-groups':
      return `<div class="groups-page-wrap">
        <div class="groups-layout">
          <aside class="groups-sidebar panel">
            <div class="panel-head groups-sidebar-head">
              <span>${icon('shield')} Groups</span>
              <button type="button" class="btn btn-primary btn-sm" id="groups-new-btn">${icon('add')} New</button>
            </div>
            <div class="panel-body groups-sidebar-body" id="admin-groups-list">${panelLoadingHtml('Loading groups')}</div>
          </aside>
          <section class="groups-detail panel" id="admin-groups-detail">
            <div class="panel-body groups-detail-empty">${panelLoadingHtml('Loading group')}</div>
          </section>
        </div>
        <div id="groups-modal" class="hidden"></div>
      </div>`;
    case 'admin-servers':
      return `<div class="panel"><div class="panel-head">Servers</div><div class="panel-body" id="admin-servers"></div></div>`;
    case 'admin-sessions':
      return `<div class="panel"><div class="panel-head">Sessions</div><div class="panel-body table-wrap" id="admin-sessions"></div></div>`;
    case 'admin-logins':
      return `<div class="panel"><div class="panel-head">Login history</div><div class="panel-body table-wrap" id="admin-logins"></div></div>`;
    case 'admin-settings':
      return `<div class="settings-page-wrap"><div id="admin-settings">${panelLoadingHtml('Loading settings')}</div></div>`;
    case 'admin-payments':
      return `<div class="payments-page-wrap" id="admin-payments">${panelLoadingHtml('Loading payment history')}</div>`;
    case 'admin-punishments':
      return `<div class="panel"><div class="panel-head">${icon('gavel')} Punishment commands</div>
        <div class="panel-body" id="admin-punishments">${panelLoadingHtml('Loading punishment commands')}</div></div>`;
    case 'economy':
      return `<div class="economy-page">
        <div class="panel"><div class="panel-head">${icon('warning')} Inventory anomalies
          <button type="button" class="btn btn-ghost btn-sm" id="economy-snapshot-run">${icon('refresh')} Scan online now</button></div>
          <div class="panel-body"><div id="economy-scan-status" class="muted" style="margin-bottom:12px"></div><div id="economy-anomalies">${panelLoadingHtml('Loading')}</div></div></div>
        ${hasPerm('economy.manage') ? `<div class="panel"><div class="panel-head">${icon('category')} Item rarity catalog</div>
          <div class="panel-body" id="economy-catalog">${panelLoadingHtml('Loading catalog')}</div></div>` : ''}
      </div>`;
    case 'audit-log':
      return `<div class="audit-log-page">
        <div class="panel">
          <div class="panel-head">${icon('history_edu')} Panel audit log</div>
          <div class="panel-body" id="audit-log-body">${panelLoadingHtml('Loading audit log')}</div>
        </div>
      </div>`;
    default:
      return `<div class="staff-overview-page">
        <div class="panel overview-alerts-panel"><div class="panel-head">${icon('notifications_active')} Alerts</div>
          <div class="panel-body" id="overview-alerts">${panelLoadingHtml('Loading alerts')}</div></div>
        <div class="overview-grid-2">
          <div class="panel"><div class="panel-head">${icon('monitor_heart')} Server health</div>
            <div class="panel-body" id="overview-health">${panelLoadingHtml('Loading health')}</div></div>
          <div class="panel"><div class="panel-head">${icon('mood')} Server mood (7 days)</div>
            <div class="panel-body" id="overview-mood">${panelLoadingHtml('Loading mood')}</div></div>
        </div>
        <div class="panel"><div class="panel-head">${icon('groups')} Staff activity</div>
          <div class="panel-body" id="overview-staff-metrics">${panelLoadingHtml('Loading metrics')}</div></div>
        <div class="overview-dash-bottom">
          <div class="panel"><div class="panel-head">${icon('people')} Online</div><div class="panel-body player-list" id="dash-players">…</div></div>
          <div class="panel"><div class="panel-head">${icon('chat')} Recent chat</div><div class="panel-body chat-log mc-font" id="dash-chat">…</div></div>
        </div>
      </div>`;
  }
}

async function loadLoginDiscordConfig() {
  try {
    const base = state.apiBase || '';
    const res = await fetch(`${base}/api/auth/discord/config`, { credentials: 'include' });
    if (res.ok) {
      state.loginDiscord = await res.json();
      state.loginSecurity = state.loginDiscord.loginSecurity || null;
    } else {
      state.loginDiscord = { enabled: false, configured: false };
    }
  } catch {
    state.loginDiscord = { enabled: false, configured: false };
  }
}

async function refreshLoginChallenge() {
  const base = state.apiBase || '';
  const res = await fetch(`${base}/api/auth/login/challenge`, { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not initialize sign-in security');
  state.loginChallenge = data.challenge;
  state.loginFormLoadedAt = data.formLoadedAt || Date.now();
  if (data.loginSecurity) state.loginSecurity = data.loginSecurity;
  return data;
}

function ensureTurnstileScript() {
  return new Promise((resolve, reject) => {
    if (window.turnstile) {
      resolve();
      return;
    }
    if (document.getElementById('cf-turnstile-script')) {
      document.getElementById('cf-turnstile-script').addEventListener('load', () => resolve());
      document.getElementById('cf-turnstile-script').addEventListener('error', reject);
      return;
    }
    const s = document.createElement('script');
    s.id = 'cf-turnstile-script';
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load security check'));
    document.head.appendChild(s);
  });
}

async function mountLoginTurnstile() {
  const siteKey = state.loginSecurity?.turnstileSiteKey;
  const el = $('#login-turnstile');
  if (!siteKey || !el) return;
  try {
    await ensureTurnstileScript();
    if (state.loginTurnstileWidgetId != null && window.turnstile?.remove) {
      try {
        window.turnstile.remove(state.loginTurnstileWidgetId);
      } catch {
        /* ignore */
      }
      state.loginTurnstileWidgetId = null;
    }
    state.loginTurnstileToken = null;
    el.innerHTML = '';
    state.loginTurnstileWidgetId = window.turnstile.render(el, {
      sitekey: siteKey,
      theme: 'dark',
      callback: (token) => {
        state.loginTurnstileToken = token;
      },
      'expired-callback': () => {
        state.loginTurnstileToken = null;
      },
      'error-callback': () => {
        state.loginTurnstileToken = null;
      },
    });
  } catch (e) {
    el.innerHTML = `<p class="error" style="font-size:0.85rem">${escapeHtml(e.message)}</p>`;
  }
}

async function initLoginSecurity() {
  const err = $('#login-error');
  const submitBtn = $('#login-form button[type="submit"]');
  try {
    if (submitBtn) submitBtn.disabled = true;
    await refreshLoginChallenge();
    await mountLoginTurnstile();
    if (err?.dataset.securityWarn) {
      err.classList.add('hidden');
      delete err.dataset.securityWarn;
    }
  } catch (e) {
    if (err) {
      err.textContent = e.message;
      err.classList.remove('hidden');
      err.dataset.securityWarn = '1';
    }
  } finally {
    if (submitBtn) submitBtn.disabled = !state.loginChallenge;
  }
}

function loginSecurityPayload(extra = {}) {
  return {
    challenge: state.loginChallenge,
    formLoadedAt: state.loginFormLoadedAt,
    website: '',
    turnstileToken: state.loginTurnstileToken,
    ...extra,
  };
}

async function finishDiscordLogin(code, totp) {
  const data = await api('/auth/discord/complete', {
    method: 'POST',
    body: JSON.stringify({ code, totp: totp || undefined }),
  });
  if (data.requires2fa) {
    state.discord2faCode = code;
    render();
    return;
  }
  state.discord2faCode = null;
  state.token = data.token;
  localStorage.setItem('staff_token', data.token);
  state.user = data.user;
  state.permissions = data.permissions || [];
  state.playerBlacklist = data.playerBlacklist || [];
  await loadMe();
  const url = new URL(location.href);
  url.searchParams.delete('discord_code');
  url.searchParams.delete('discord_2fa');
  url.searchParams.delete('discord_error');
  history.replaceState(null, '', url.pathname + url.search);
  render();
}

function bindLogin() {
  if ($('#login-form')) initLoginSecurity();

  $('#discord-login-btn')?.addEventListener('click', (e) => {
    const url = state.loginDiscord?.loginUrl;
    if (!url) {
      e.preventDefault();
      const err = $('#login-error');
      if (err) {
        err.textContent = 'Discord login is not configured.';
        err.classList.remove('hidden');
      }
    }
  });

  $('#discord-2fa-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login-error');
    err?.classList.add('hidden');
    const fd = new FormData(e.target);
    try {
      await finishDiscordLogin(state.discord2faCode, fd.get('totp'));
    } catch (ex) {
      if (err) {
        err.textContent = ex.message;
        err.classList.remove('hidden');
      }
    }
  });

  $('#login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login-error');
    const submitBtn = $('#login-submit-btn');
    err.classList.add('hidden');
    const fd = new FormData(e.target);
    if (state.loginSecurity?.requireTurnstile && !state.loginTurnstileToken) {
      err.textContent = 'Complete the security check below before signing in.';
      err.classList.remove('hidden');
      return;
    }
    if (!state.loginChallenge) {
      err.textContent = 'Sign-in security is still loading. Please wait.';
      err.classList.remove('hidden');
      return;
    }
    if (submitBtn) submitBtn.disabled = true;
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: fd.get('username'),
          password: fd.get('password'),
          totp: fd.get('totp') || undefined,
          ...loginSecurityPayload({ website: String(fd.get('website') || '') }),
        }),
      });
      if (data.requires2fa) {
        $('#totp-block').classList.remove('hidden');
        err.textContent = 'Enter 2FA code.';
        err.classList.remove('hidden');
        return;
      }
      state.token = data.token;
      localStorage.setItem('staff_token', data.token);
      state.user = data.user;
      state.permissions = data.permissions || [];
      state.playerBlacklist = data.playerBlacklist || [];
      await loadMe();
      render();
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
      try {
        await refreshLoginChallenge();
        await mountLoginTurnstile();
      } catch {
        /* ignore refresh errors */
      }
    } finally {
      if (submitBtn) submitBtn.disabled = !state.loginChallenge;
    }
  });
}

async function loadMe() {
  const data = await api('/auth/me');
  state.user = data.user;
  state.permissions = data.permissions || [];
  if (data.settings) {
    state.settings = data.settings;
    state.ticketStatuses = data.settings.ticketStatuses || state.ticketStatuses;
  }
  state.playerBlacklist = data.playerBlacklist || [];
}

async function refreshChatAfterBlacklistChange() {
  await loadMe();
  if (state.view === 'chat') {
    state.chatSince = 0;
    state.chatSinceId = 0;
    state.chatBuffer = [];
    state.chatRenderedKeys = new Set();
    loadChatMessages(true);
  }
  if (state.view === 'chat-history') loadHistoryDay();
  if (state.view === 'dashboard') loadDashboard();
}

function bindPanel() {
  $('#sidebar-user-profile')?.addEventListener('click', () => openStaffProfile(null));
  $('#logout-btn')?.addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    state.token = null;
    state.user = null;
    state.discord2faCode = null;
    localStorage.removeItem('staff_token');
    await loadLoginDiscordConfig();
    render();
  });
  $$('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      if (state.view !== 'punishment-cases' && state.casePollTimer) {
        clearInterval(state.casePollTimer);
        state.casePollTimer = null;
      }
      if (state.view !== 'moderation-feed' && state.modFeedPollTimer) {
        clearInterval(state.modFeedPollTimer);
        state.modFeedPollTimer = null;
      }
      render();
    });
  });

  const loaders = {
    dashboard: loadDashboard,
    'audit-log': loadAuditLogView,
    economy: loadEconomyView,
    chat: loadChat,
    'chat-history': loadChatHistory,
    server: loadServer,
    'player-lookup': loadPlayerLookupView,
    'player-comprehension': loadPlayerComprehensionView,
    ai: loadAiView,
    players: loadPlayers,
    inventory: loadInventoryView,
    punish: loadPunishView,
    'punishment-cases': loadPunishmentCasesView,
    'moderation-feed': loadModerationFeedView,
    'player-analytics': loadPlayerAnalyticsView,
    leaderboard: loadLeaderboardView,
    world: loadWorldView,
    tickets: loadTickets,
    reputation: loadReputationView,
    'staff-profile': loadStaffProfileView,
    'ticket-config': loadTicketConfig,
    discord: loadDiscordPage,
    'discord-bot': loadDiscordBot,
    security: bindSecurity,
    'admin-users': loadAdminUsers,
    'admin-groups': () =>
      loadAdminGroups({
        api,
        escapeHtml,
        icon,
        state,
        $,
        $$,
        categorizePermissions,
      }),
    'admin-servers': loadAdminServers,
    'admin-sessions': loadAdminSessions,
    'admin-logins': loadAdminLogins,
    'admin-settings': loadAdminSettings,
    'admin-payments': () =>
      loadAdminPayments({
        api,
        escapeHtml,
        icon,
        hasPerm,
        $,
        panelLoadingHtml,
        themedCheckboxHtml,
        bindThemedCheckboxes,
        readThemedCheckbox,
        state,
      }),
    'admin-punishments': loadAdminPunishments,
  };
  loaders[state.view]?.();
  bindGlobalSearch();
}

let globalSearchTimer = null;

function bindGlobalSearch() {
  const input = $('#global-player-search');
  const dropdown = $('#global-search-results');
  if (!input || !dropdown || input.dataset.bound) return;
  input.dataset.bound = '1';

  const hide = () => dropdown.classList.add('hidden');
  const show = () => dropdown.classList.remove('hidden');

  const run = async () => {
    const q = input.value.trim();
    if (q.length < 2) {
      hide();
      return;
    }
    try {
      const data = await api(`/players/global-search?q=${encodeURIComponent(q)}`);
      const parts = [];
      if (data.blacklisted) {
        parts.push(`<div class="global-search-warn">${icon('block')} Blacklisted — hidden from lists</div>`);
      }
      if (data.online?.length) {
        parts.push(
          `<div class="global-search-section"><span class="muted">Online</span>${data.online
            .map(
              (p) =>
                `<button type="button" class="global-search-item" data-action="lookup" data-u="${escapeHtml(p.name)}">${escapeHtml(p.name)}</button>`
            )
            .join('')}</div>`
        );
      }
      if (data.lookup) {
        parts.push(
          `<div class="global-search-row">
            <button type="button" class="global-search-item" data-action="lookup" data-u="${escapeHtml(data.lookup.username)}">
              <strong>${escapeHtml(data.lookup.username)}</strong>
              <span class="muted">${data.lookup.punishments} punish · ${data.lookup.cases} cases · ${data.lookup.chatMessages} chat</span>
            </button>
            ${hasPerm('players.comprehension') ? `<button type="button" class="btn btn-ghost btn-sm global-search-side" data-action="comp" data-u="${escapeHtml(data.lookup.username)}">Comprehension</button>` : ''}
          </div>`
        );
      }
      for (const r of data.registry || []) {
        if (data.lookup?.username?.toLowerCase() === r.username?.toLowerCase()) continue;
        parts.push(
          `<button type="button" class="global-search-item" data-action="lookup" data-u="${escapeHtml(r.username)}">${escapeHtml(r.username)} <span class="muted">registry</span></button>`
        );
      }
      if (!parts.length) parts.push('<span class="muted global-search-item">No matches</span>');
      dropdown.innerHTML = parts.join('');
      show();
    } catch (e) {
      dropdown.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      show();
    }
  };

  input.addEventListener('input', () => {
    clearTimeout(globalSearchTimer);
    globalSearchTimer = setTimeout(run, 280);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const u = input.value.trim();
      if (u.length >= 2) {
        state.view = 'player-lookup';
        state.lookupQuery = u;
        state.lookupData = null;
        render();
      }
    }
    if (e.key === 'Escape') hide();
  });
  dropdown.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const u = btn.dataset.u;
    if (btn.dataset.action === 'lookup' && u) {
      state.view = 'player-lookup';
      state.lookupQuery = u;
      state.lookupData = null;
      render();
    }
    if (btn.dataset.action === 'comp' && u && hasPerm('players.comprehension')) {
      state.view = 'player-comprehension';
      state.comprehensionQuery = u;
      state.comprehensionData = null;
      render();
    }
    if (btn.dataset.action === 'analytics' && u && hasTab('player-analytics')) {
      state.view = 'player-analytics';
      state.analyticsQuery = u;
      state.analyticsData = null;
      render();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#global-search-wrap')) hide();
  });
}

async function loadEconomyView() {
  const anomEl = $('#economy-anomalies');
  const catEl = $('#economy-catalog');
  const statusEl = $('#economy-scan-status');
  const economyCtx = { anomalies: [], catalog: [] };
  if (anomEl) {
    try {
      const data = await api('/economy/anomalies?limit=50');
      economyCtx.anomalies = data.anomalies || [];
      anomEl.innerHTML = (data.anomalies || []).length
        ? (data.anomalies || [])
            .map(
              (a) => `<div class="overview-alert severity-${escapeHtml(a.severity)}">
                <div><div class="overview-alert-title">${escapeHtml(a.username)} — ${escapeHtml(a.severity)}</div>
                <div class="overview-alert-detail">${escapeHtml(a.summary)} · ${formatTs(a.detectedAt)}</div></div>
                ${!a.acknowledged ? `<button type="button" class="btn btn-ghost btn-sm" data-ack-anom="${a.id}">Dismiss</button>` : ''}
              </div>`
            )
            .join('')
        : '<p class="muted">No anomalies detected yet. Economy snapshots run on the configured interval, and you can also scan online players manually.</p>';
      anomEl.querySelectorAll('[data-ack-anom]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await api(`/economy/anomalies/${btn.dataset.ackAnom}/ack`, { method: 'POST' });
          loadEconomyView();
        });
      });
    } catch (e) {
      anomEl.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
    }
  }
  if (catEl && hasPerm('economy.manage')) {
    try {
      const data = await api('/economy/rarity-catalog');
      economyCtx.catalog = data.items || [];
      const rows = (data.items || [])
        .map(
          (it) => `<tr>
            <td>${it.matchType === 'display_name' ? 'Display name' : 'Material'}</td>
            <td class="${it.matchType === 'material' ? 'mono' : ''}">${escapeHtml(it.matchValue || it.materialKey)}</td>
            <td>${escapeHtml(it.displayName || '')}</td>
            <td>${escapeHtml(it.rarity)}</td>
            <td>${it.maxGainPerHour}</td>
            <td><button type="button" class="btn btn-ghost btn-sm" data-del-rarity="${escapeHtml(it.materialKey)}">Remove</button></td>
          </tr>`
        )
        .join('');
      catEl.innerHTML = `<p class="muted" style="margin-top:0">Leave the material key blank to match by plain-text display name. Minecraft color codes are stripped automatically.</p>
        <form id="economy-add-form" class="economy-add-form">
          <input type="text" id="eco-mat" placeholder="minecraft:diamond (optional)" />
          <input type="text" id="eco-name" placeholder="Display name or label" />
          <select id="eco-rarity" class="select-sm">
            <option value="common">common</option><option value="uncommon">uncommon</option>
            <option value="rare">rare</option><option value="epic">epic</option>
            <option value="legendary">legendary</option><option value="unique">unique</option>
          </select>
          <input type="number" id="eco-max" placeholder="Max/hour" min="0.1" step="1" value="32" />
          <button type="submit" class="btn btn-primary btn-sm">Add / update</button>
        </form>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Match by</th><th>Value</th><th>Display name</th><th>Rarity</th><th>Max/hr</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
      $('#economy-add-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await api('/economy/rarity-catalog', {
          method: 'POST',
          body: JSON.stringify({
            materialKey: $('#eco-mat')?.value,
            displayName: $('#eco-name')?.value,
            rarity: $('#eco-rarity')?.value,
            maxGainPerHour: Number($('#eco-max')?.value),
          }),
        });
        loadEconomyView();
      });
      catEl.querySelectorAll('[data-del-rarity]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const key = btn.dataset.delRarity;
          if (!key) return;
          await api(`/economy/rarity-catalog/${encodeURIComponent(key)}`, { method: 'DELETE' });
          loadEconomyView();
        });
      });
    } catch (e) {
      catEl.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
    }
  }
  state.economyContext = economyCtx;
  const snapBtn = $('#economy-snapshot-run');
  if (snapBtn && !snapBtn.dataset.bound) {
    snapBtn.dataset.bound = '1';
    snapBtn.addEventListener('click', async () => {
      snapBtn.disabled = true;
      if (statusEl) statusEl.innerHTML = '<span class="muted">Scanning online players…</span>';
      try {
        const result = await api('/economy/snapshot-run', { method: 'POST' });
        if (statusEl) {
          const summary = result.reason
            ? escapeHtml(result.reason)
            : `Scanned ${result.scanned || 0} player(s), found ${result.anomalyCount || 0} anomaly(ies), ${result.errors || 0} error(s).`;
          statusEl.innerHTML = `<span class="${result.reason || result.errors ? 'error' : 'muted'}">${summary}</span>`;
        }
        loadEconomyView();
      } catch (e) {
        if (statusEl) statusEl.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      } finally {
        snapBtn.disabled = false;
      }
    });
  }
}

function renderAiStatusCard(status, compact = false) {
  if (!status) {
    return `<p class="muted">${compact ? 'Checking local AI status…' : 'Checking local Ollama status…'}</p>`;
  }
  const stateLabel = status.setupInProgress
    ? `Auto-setup: ${String(status.setupStep || 'starting').replace(/_/g, ' ')}`
    : status.connected
    ? status.modelAvailable
      ? 'Ready'
      : 'Model missing'
    : 'Unavailable';
  const cls = status.connected && status.modelAvailable && !status.setupInProgress ? 'ai-status-good' : 'ai-status-bad';
  const intro = compact ? '' : `<p class="muted" style="margin-top:0">Model <code>${escapeHtml(status.model || 'phi3:mini')}</code> on <code>${escapeHtml(status.baseUrl || '')}</code></p>`;
  const installed =
    !compact && status.installedModels?.length
      ? `<p class="muted ai-installed-models">Installed: ${status.installedModels.map((m) => `<code>${escapeHtml(m)}</code>`).join(', ')}</p>`
      : '';
  const reason = status.reason ? `<p class="muted ai-status-reason">${escapeHtml(status.reason)}</p>` : '';
  const progress = status.setupInProgress
    ? `<p class="muted ai-status-progress">The panel is automatically installing/configuring Ollama. This can take a few minutes.</p>`
    : '';
  const output = status.setupOutput && !compact ? `<pre class="ai-status-output">${escapeHtml(status.setupOutput)}</pre>` : '';
  return `<div class="ai-status-card ${cls}">
    <div class="ai-status-head"><strong>${stateLabel}</strong></div>
    ${intro}
    ${reason}
    ${progress}
    <p class="muted ai-run-hint">Target command: <code>${escapeHtml(status.recommendedCommand || 'ollama run phi3:mini')}</code>.</p>
    ${installed}
    ${output}
  </div>`;
}

function renderAiPromptResult(result) {
  if (!result && !state.aiPrompt) {
    return `<div class="ai-empty-state">
      <div class="ai-empty-icon">${icon('smart_toy')}</div>
      <h3>How can I help?</h3>
      <p class="muted">Ask for a player summary, behavior read, moderation draft, or a second opinion on evidence.</p>
      <div class="ai-suggestion-row">
        <button type="button" class="ai-suggestion-chip" data-ai-suggestion="Summarize the current player's moderation risk and what staff should watch closely.">Summarize current player risk</button>
        <button type="button" class="ai-suggestion-chip" data-ai-suggestion="Write a concise staff note from the current evidence and score signals.">Write a staff note</button>
        <button type="button" class="ai-suggestion-chip" data-ai-suggestion="Explain whether the current player looks risky, neutral, or likely harmless, and why.">Explain the risk level</button>
      </div>
    </div>`;
  }
  if (result?.error) {
    return `<div class="ai-message ai-user-message"><div class="ai-message-label">You</div><div class="ai-message-body">${escapeHtml(state.aiPrompt || '')}</div></div>
      <div class="ai-message ai-assistant-message"><div class="ai-message-label">Local AI</div><div class="ai-message-body"><p class="error">${escapeHtml(result.error)}</p></div></div>`;
  }
  const meta = [result.model ? `Model ${result.model}` : '', result.totalDuration ? `Finished in ${Math.round(result.totalDuration / 1e9)}s` : '']
    .filter(Boolean)
    .join(' · ');
  return `<div class="ai-message ai-user-message">
      <div class="ai-message-label">You</div>
      <div class="ai-message-body">${escapeHtml(state.aiPrompt || '')}</div>
    </div>
    <div class="ai-message ai-assistant-message">
      <div class="ai-message-label">Local AI</div>
      <div class="ai-message-body">
        ${meta ? `<p class="muted ai-output-meta">${escapeHtml(meta)}</p>` : ''}
        <pre class="ai-output-pre">${escapeHtml(result.text || '')}</pre>
      </div>
    </div>`;
}

function aiContextSourceMeta() {
  return [
    {
      id: 'lookup',
      label: 'Player lookup',
      hint: 'Lookup results, punishments, tickets, chat stats',
      available: !!state.lookupData,
    },
    {
      id: 'comprehension',
      label: 'Player comprehension',
      hint: 'Traits, motives, evidence, geo, score, briefing',
      available: !!state.comprehensionData,
    },
    {
      id: 'profile',
      label: 'Player profile',
      hint: 'Saved profile, messages, PMs, punishments, alts',
      available: !!state.profileData,
    },
    {
      id: 'tickets',
      label: 'Tickets',
      hint: 'Selected ticket thread and recent ticket list',
      available: !!state.ticketDetailData || !!state.ticketListData,
    },
    {
      id: 'cases',
      label: 'Punishment cases',
      hint: 'Selected completed case and recent case list',
      available: !!state.caseDetailData || !!state.caseListData,
    },
    {
      id: 'economy',
      label: 'Economy',
      hint: 'Anomalies and rarity catalog',
      available: !!state.economyContext,
    },
    {
      id: 'dashboard',
      label: 'Dashboard overview',
      hint: 'Health, mood, alerts, metrics',
      available: !!state.overviewData,
    },
    {
      id: 'leaderboard',
      label: 'Leaderboard',
      hint: 'Punishment leaderboard snapshot',
      available: !!state.leaderboardData,
    },
    {
      id: 'audit',
      label: 'Audit log',
      hint: 'Recent panel audit entries',
      available: !!state.auditData,
    },
    {
      id: 'chat',
      label: 'Live chat buffer',
      hint: 'Recent loaded live chat messages',
      available: Array.isArray(state.chatBuffer) && state.chatBuffer.length > 0,
    },
    {
      id: 'console',
      label: 'Console buffer',
      hint: 'Recent loaded server console lines',
      available: Array.isArray(state.consoleBuffer) && state.consoleBuffer.length > 0,
    },
  ];
}

function renderAiContextPicker() {
  const sources = aiContextSourceMeta();
  const selectedCount = sources.filter((src) => !!state.aiContextSelections?.[src.id]).length;
  const loadedCount = sources.filter((src) => src.available).length;
  const cards = aiContextSourceMeta()
    .map(
      (src) => `<div class="ai-context-card ${src.available ? 'available' : 'unavailable'}">
        ${themedCheckboxHtml(
          `ai-ctx-${src.id}`,
          src.label,
          !!state.aiContextSelections?.[src.id],
          `${src.available ? 'Loaded' : 'Not loaded yet'} · ${src.hint}`
        )}
      </div>`
    )
    .join('');
  return `<details class="ai-context-picker">
    <summary>AI context <span class="muted">(${selectedCount} selected · ${loadedCount} loaded)</span></summary>
    <div class="ai-context-head">
      <span class="muted">Choose which loaded panel sections are sent with your prompt.</span>
    </div>
    <div class="ai-context-grid">${cards}</div>
  </details>`;
}

function renderAiToolbarActions() {
  return `<div class="ai-topbar-actions">
    <button type="button" class="btn btn-ghost btn-sm" id="ai-status-restart"${state.aiRestarting ? ' disabled' : ''}>${icon('restart_alt')} Restart AI</button>
    <button type="button" class="btn btn-ghost btn-sm" id="ai-status-refresh">${icon('refresh')} Refresh status</button>
  </div>`;
}

function summarizeChatBuffer(limit = 30) {
  return (state.chatBuffer || []).slice(-limit).map((m) => ({
    server: m.server_name || m.serverName || m.server_id || m.serverId || '',
    player: m.player_name || m.playerName || '',
    channel: m.channel || '',
    message: m.message || '',
    ts: m.ts || 0,
  }));
}

function summarizeConsoleBuffer(limit = 40) {
  return (state.consoleBuffer || []).slice(-limit).map((line) => ({
    ts: line.ts || line.time || 0,
    level: line.level || '',
    line: line.line || line.text || '',
  }));
}

function summarizeLookupContext(data) {
  if (!data || typeof data !== 'object') return null;
  const player = data.player || {};
  const stats = data.stats || {};
  return {
    query: data.query || player.username || '',
    player: {
      username: player.username || data.query || '',
      uuid: player.uuid || '',
    },
    nameVariants: (data.nameVariants || []).slice(0, 8),
    stats: {
      chatMessages: stats.chatMessages || 0,
      punishments: stats.punishments || 0,
      cases: stats.cases || 0,
      tickets: stats.tickets || 0,
      ticketMentions: stats.ticketMentions || 0,
      ips: stats.ips || 0,
    },
    punishments: (data.punishments || []).slice(0, 10).map((row) => ({
      type: row.type || '',
      reason: row.reason || '',
      staff: row.staff || '',
      createdAt: row.createdAt || 0,
      active: !!row.active,
    })),
    cases: (data.cases || []).slice(0, 10).map((row) => ({
      id: row.id,
      type: row.type || '',
      status: row.status || '',
      reason: row.reason || '',
    })),
    tickets: (data.tickets || []).slice(0, 12).map((row) => ({
      id: row.id,
      ticketNumber: row.ticketNumber || '',
      status: row.status || '',
      subject: row.subject || '',
      matchReasons: row.matchReasons || [],
      openedAt: row.openedAt || 0,
    })),
    ticketMessageHits: (data.ticketMessageHits || []).slice(0, 10).map((row) => ({
      ticketId: row.ticketId,
      ticketNumber: row.ticketNumber || '',
      ticketStatus: row.ticketStatus || '',
      authorName: row.authorName || '',
      content: row.content || '',
      ts: row.ts || 0,
    })),
    recentChat: (data.chatMessages || []).slice(-12).map((row) => ({
      server: row.server_name || row.server_id || '',
      channel: row.channel || '',
      message: row.message || row.message_legacy || '',
      ts: row.ts || 0,
    })),
  };
}

async function fetchPlayerLookupData(query, serverFilter) {
  let path = `/players/lookup?username=${encodeURIComponent(query)}`;
  if (serverFilter !== undefined && serverFilter !== null && serverFilter !== '') {
    path += `&server=${encodeURIComponent(serverFilter)}`;
  }
  const data = await api(path);
  state.lookupQuery = query;
  state.lookupData = data;
  state.lookupServerFilter = data.chatServerFilter || serverFilter || 'all';
  return data;
}

function extractAiLookupQuery(prompt) {
  const text = String(prompt || '').trim();
  if (!text) return '';
  const banned = new Set(['player', 'players', 'ticket', 'tickets', 'status', 'activity', 'info', 'data', 'details', 'summary']);
  const patterns = [
    /\blookup(?:\s+(?:the|player|mc|minecraft|user))*\s+([A-Za-z0-9_]{2,16})\b/i,
    /\b(?:show|check|get|find|summarize)\s+(?:me\s+)?(?:the\s+)?player\s+([A-Za-z0-9_]{2,16})\b/i,
    /\b(?:activity|status|summary|details|info)\s+(?:of|for)\s+(?:the\s+)?player\s+([A-Za-z0-9_]{2,16})\b/i,
    /\bplayer\s+([A-Za-z0-9_]{2,16})\b/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1] && !banned.has(String(match[1]).toLowerCase())) return match[1];
  }
  return '';
}

async function hydrateAiLookupContextFromPrompt(prompt) {
  if (!state.aiContextSelections?.lookup) return;
  const query = extractAiLookupQuery(prompt);
  if (!query) return;
  const currentName = String(state.lookupData?.player?.username || state.lookupData?.query || '')
    .trim()
    .toLowerCase();
  if (currentName === query.toLowerCase()) return;
  await fetchPlayerLookupData(query, state.lookupServerFilter || '');
}

function trimAiContextValue(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === 'string') return value.length > 800 ? `${value.slice(0, 800)}…` : value;
  if (typeof value !== 'object') return value;
  if (depth > 5) return '[trimmed]';
  if (Array.isArray(value)) {
    const items = value.slice(Math.max(0, value.length - 20));
    return items.map((item) => trimAiContextValue(item, depth + 1));
  }
  const entries = Object.entries(value).slice(0, 50);
  return Object.fromEntries(entries.map(([key, val]) => [key, trimAiContextValue(val, depth + 1)]));
}

function buildSelectedAiContext() {
  const selected = state.aiContextSelections || {};
  const context = {
    currentView: state.view,
    selectedServerFilter: state.serverFilter || '',
  };

  if (selected.lookup && state.lookupData) context.playerLookup = trimAiContextValue(summarizeLookupContext(state.lookupData));
  if (selected.comprehension && state.comprehensionData) context.playerComprehension = trimAiContextValue(state.comprehensionData);
  if (selected.profile && state.profileData) context.playerProfile = trimAiContextValue(state.profileData);
  if (selected.tickets && (state.ticketDetailData || state.ticketListData)) {
    context.tickets = trimAiContextValue({
      selected: state.ticketDetailData || null,
      recent: state.ticketListData || null,
    });
  }
  if (selected.cases && (state.caseDetailData || state.caseListData)) {
    context.punishmentCases = trimAiContextValue({
      selected: state.caseDetailData || null,
      recent: state.caseListData || null,
    });
  }
  if (selected.economy && state.economyContext) context.economy = trimAiContextValue(state.economyContext);
  if (selected.dashboard && state.overviewData) context.dashboard = trimAiContextValue(state.overviewData);
  if (selected.leaderboard && state.leaderboardData) context.leaderboard = trimAiContextValue(state.leaderboardData);
  if (selected.audit && state.auditData) context.auditLog = trimAiContextValue(state.auditData);
  if (selected.chat && state.chatBuffer?.length) context.liveChat = trimAiContextValue(summarizeChatBuffer());
  if (selected.console && state.consoleBuffer?.length) context.console = trimAiContextValue(summarizeConsoleBuffer());

  return Object.keys(context).length > 2 ? context : null;
}

async function loadAiStatus(force = false) {
  if (!force && state.aiStatus && state.aiStatus.connected && state.aiStatus.modelAvailable && !state.aiStatus.setupInProgress) {
    return state.aiStatus;
  }
  try {
    const data = await api('/ai/status');
    state.aiStatus = data;
  } catch (e) {
    state.aiStatus = {
      connected: false,
      model: 'phi3:mini',
      baseUrl: 'http://127.0.0.1:11434',
      installedModels: [],
      modelAvailable: false,
      recommendedCommand: 'ollama run phi3:mini',
      reason: e.message,
    };
  }
  return state.aiStatus;
}

async function loadAiView() {
  clearTimeout(state.aiStatusTimer);
  const statusCard = $('#ai-status-card');
  if (statusCard) {
    statusCard.innerHTML = renderAiStatusCard(await loadAiStatus());
  }
  if (state.aiStatus && (!state.aiStatus.connected || !state.aiStatus.modelAvailable || state.aiStatus.setupInProgress)) {
    state.aiStatusTimer = setTimeout(async () => {
      if (state.view !== 'ai') return;
      const fresh = await loadAiStatus(true);
      const el = $('#ai-status-card');
      if (el) el.innerHTML = renderAiStatusCard(fresh);
      if ($('#ai-prompt-result') && !state.aiResponse && fresh.connected && fresh.modelAvailable && !fresh.setupInProgress) {
        $('#ai-prompt-result').innerHTML = '<p class="muted">Local AI is ready.</p>';
      }
      loadAiView();
    }, 4000);
  }

  const form = $('#ai-prompt-form');
  if (!form || form.dataset.bound) return;
  form.dataset.bound = '1';
  bindThemedCheckboxes(form);
  form.addEventListener('change', (e) => {
    const input = e.target.closest('input[type="checkbox"]');
    if (!input || !input.id.startsWith('ai-ctx-')) return;
    const key = input.id.replace('ai-ctx-', '');
    state.aiContextSelections = { ...(state.aiContextSelections || {}), [key]: input.checked };
  });
  $('#ai-prompt-result')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-ai-suggestion]');
    if (!chip) return;
    const promptInput = $('#ai-prompt-input');
    if (!promptInput) return;
    promptInput.value = chip.dataset.aiSuggestion || '';
    state.aiPrompt = promptInput.value;
    promptInput.focus();
  });

  $('#ai-status-refresh')?.addEventListener('click', async () => {
    const fresh = await loadAiStatus(true);
    const el = $('#ai-status-card');
    if (el) el.innerHTML = renderAiStatusCard(fresh);
  });

  $('#ai-status-restart')?.addEventListener('click', async () => {
    if (state.aiRestarting) return;
    state.aiRestarting = true;
    const btn = $('#ai-status-restart');
    if (btn) btn.disabled = true;
    try {
      const data = await api('/ai/restart', { method: 'POST' });
      state.aiStatus = data.status || data;
      const el = $('#ai-status-card');
      if (el) el.innerHTML = renderAiStatusCard(state.aiStatus);
      if ($('#ai-prompt-result') && !state.aiResponse) {
        $('#ai-prompt-result').innerHTML = '<p class="muted">Restart requested. Waiting for local AI to become ready…</p>';
      }
    } catch (err) {
      const el = $('#ai-status-card');
      if (el) {
        el.innerHTML = `${renderAiStatusCard(state.aiStatus)}<p class="error" style="margin-top:12px">${escapeHtml(err.message)}</p>`;
      }
    } finally {
      state.aiRestarting = false;
      const newBtn = $('#ai-status-restart');
      if (newBtn) newBtn.disabled = false;
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prompt = $('#ai-prompt-input')?.value?.trim() || '';
    const system = $('#ai-system-input')?.value?.trim() || '';
    const result = $('#ai-prompt-result');
    for (const src of aiContextSourceMeta()) {
      state.aiContextSelections[src.id] = readThemedCheckbox(`ai-ctx-${src.id}`);
    }
    state.aiPrompt = prompt;
    state.aiSystemPrompt = system;
    state.aiUseComprehensionContext = !!state.aiContextSelections.comprehension;
    if (!prompt) {
      if (result) result.innerHTML = '<p class="error">Enter a prompt first.</p>';
      return;
    }
    if (result) {
      result.innerHTML = `<div class="ai-message ai-user-message"><div class="ai-message-label">You</div><div class="ai-message-body">${escapeHtml(prompt)}</div></div>
        <div class="ai-message ai-assistant-message"><div class="ai-message-label">Local AI</div><div class="ai-message-body"><p class="muted">Thinking…</p></div></div>`;
    }
    try {
      if (result) {
        result.innerHTML = `<div class="ai-message ai-user-message"><div class="ai-message-label">You</div><div class="ai-message-body">${escapeHtml(prompt)}</div></div>
          <div class="ai-message ai-assistant-message"><div class="ai-message-label">Local AI</div><div class="ai-message-body"><p class="muted">Loading selected panel context…</p></div></div>`;
      }
      await hydrateAiLookupContextFromPrompt(prompt);
      if (result) {
        result.innerHTML = `<div class="ai-message ai-user-message"><div class="ai-message-label">You</div><div class="ai-message-body">${escapeHtml(prompt)}</div></div>
          <div class="ai-message ai-assistant-message"><div class="ai-message-label">Local AI</div><div class="ai-message-body"><p class="muted">Thinking…</p></div></div>`;
      }
      state.aiLoading = true;
      const data = await api('/ai/prompt', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          system,
          context: buildSelectedAiContext(),
        }),
      });
      state.aiResponse = data;
      state.aiStatus = data.status || state.aiStatus;
      if ($('#ai-status-card')) $('#ai-status-card').innerHTML = renderAiStatusCard(state.aiStatus);
      if (result) result.innerHTML = renderAiPromptResult(data);
    } catch (err) {
      state.aiResponse = { error: err.message };
      if (result) result.innerHTML = renderAiPromptResult(state.aiResponse);
      const fresh = await loadAiStatus(true);
      if ($('#ai-status-card')) $('#ai-status-card').innerHTML = renderAiStatusCard(fresh);
    } finally {
      state.aiLoading = false;
    }
  });
}

function comprehensionAiFiltersKey(filters = state.comprehensionAiContextSelections || {}) {
  return Object.entries(filters)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort()
    .join(',');
}

function comprehensionAiSectionMeta() {
  return [
    ['scores', 'Scores', 'Overall score, quality, score history'],
    ['plan', 'Plan', 'Plan settings and configured plan'],
    ['discord', 'Discord', 'Resolved Discord linkage data'],
    ['behavior', 'Behavior', 'Traits, motives, archetypes, language'],
    ['geo', 'Geo', 'Country and region activity'],
    ['history', 'History', 'Punishments, returns, timeline patterns'],
    ['evidence', 'Evidence', 'Quoted evidence snippets'],
    ['briefing', 'Briefing', 'Generated staff briefing block'],
    ['stats', 'Stats', 'Counts and support metrics'],
  ];
}

function renderComprehensionAiContextPicker() {
  const rows = comprehensionAiSectionMeta()
    .map(
      ([id, label, desc]) =>
        themedCheckboxHtml(`comp-ai-ctx-${id}`, label, !!state.comprehensionAiContextSelections?.[id], desc)
    )
    .join('');
  return `<details class="comp-ai-context-picker">
    <summary>Included comprehension context</summary>
    <div class="comp-ai-context-grid">${rows}</div>
    <p class="muted comp-ai-context-hint">Update the selection, then refresh the AI take.</p>
  </details>`;
}

function comprehensionAiKey(data, filters = state.comprehensionAiContextSelections || {}) {
  return `${data?.player?.uuid || data?.query || 'unknown'}:${data?.generatedAt || 0}:${comprehensionAiFiltersKey(filters)}`;
}

function renderComprehensionAiPanel(data) {
  const cached = state.comprehensionAi?.key === comprehensionAiKey(data) ? state.comprehensionAi : null;
  const assessment = cached?.assessment || null;
  const status = cached?.status || state.aiStatus || null;
  let body =
    '<p class="muted">Click <strong>Refresh AI take</strong> to run local AI (not started automatically — avoids overloading Ollama on small servers).</p>';

  if (cached?.loading) {
    body = '<p class="muted">Local AI is reviewing the comprehension data…</p>';
  } else if (cached?.error) {
    body = `<p class="error">${escapeHtml(cached.error)}</p>${renderAiStatusCard(status, true)}`;
  } else if (assessment) {
    body = `<p class="ai-comp-summary">${escapeHtml(assessment.summary || 'No AI summary returned.')}</p>
      <div class="ai-comp-meta">
        <span class="comp-geo-chip">Risk: ${escapeHtml(assessment.riskLevel || 'unknown')}</span>
        ${assessment.confidence != null ? `<span class="comp-geo-chip">Confidence: ${Math.round(assessment.confidence)}%</span>` : ''}
        ${cached.model ? `<span class="comp-geo-chip">Model: ${escapeHtml(cached.model)}</span>` : ''}
      </div>
      <div class="comp-grid-2 ai-comp-grid">
        <div>
          <p><strong>Positive signals</strong></p>
          ${assessment.positives?.length ? `<ul class="comp-briefing-list">${assessment.positives.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '<p class="muted">No strong positives highlighted.</p>'}
        </div>
        <div>
          <p><strong>Concerns</strong></p>
          ${assessment.concerns?.length ? `<ul class="comp-briefing-list">${assessment.concerns.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '<p class="muted">No major concerns highlighted.</p>'}
        </div>
      </div>
      <p style="margin-top:0.75rem"><strong>Suggested next steps</strong></p>
      ${assessment.nextSteps?.length ? `<ul class="comp-briefing-list">${assessment.nextSteps.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '<p class="muted">No follow-up suggested.</p>'}`;
  } else if (status && !status.connected) {
    body = renderAiStatusCard(status, true);
  }

  return `<div class="panel comp-ai-panel">
    <div class="panel-head">${icon('smart_toy')} AI staff take
      <button type="button" class="btn btn-ghost btn-sm" id="comp-ai-refresh">${icon('refresh')} Refresh AI take</button>
    </div>
    <div class="panel-body">${renderComprehensionAiContextPicker()}${body}</div>
  </div>`;
}

function refreshComprehensionAiPanel(data) {
  const host = $('#comp-ai-panel-host');
  if (!host || !hasPerm('ai.view')) return;
  host.innerHTML = renderComprehensionAiPanel(data);
}

async function loadComprehensionAiAssessment(data, force = false) {
  if (!hasPerm('ai.view')) return;
  clearTimeout(state.comprehensionAiTimer);
  const filters = { ...(state.comprehensionAiContextSelections || {}) };
  const key = comprehensionAiKey(data, filters);
  if (!force && state.comprehensionAi?.key === key && (state.comprehensionAi.assessment || state.comprehensionAi.loading)) {
    refreshComprehensionAiPanel(data);
    return;
  }

  const status = await loadAiStatus(force);
  if (!status.connected || !status.modelAvailable) {
    state.comprehensionAi = {
      key,
      loading: false,
      error: status.setupInProgress
        ? `Local AI is auto-setting up (${status.setupStep || 'starting'})`
        : status.reason || 'Local Ollama unavailable',
      status,
    };
    refreshComprehensionAiPanel(data);
    bindComprehensionAiPanel(data);
    if (status.setupInProgress || status.autoSetupSupported) {
      state.comprehensionAiTimer = setTimeout(() => {
        if (state.comprehensionQuery && comprehensionAiKey(data) === key) {
          loadComprehensionAiAssessment(data, true);
        }
      }, 5000);
    }
    return;
  }

  state.comprehensionAi = { key, loading: true, assessment: null, error: '', status };
  refreshComprehensionAiPanel(data);
  bindComprehensionAiPanel(data);
  try {
    const result = await api('/ai/player-comprehension', {
      method: 'POST',
      body: JSON.stringify({ data, contextFilters: filters }),
    });
    state.aiStatus = result.status || state.aiStatus;
    state.comprehensionAi = {
      key,
      loading: false,
      assessment: result.assessment,
      raw: result.raw,
      model: result.model,
      status: result.status || state.aiStatus,
    };
  } catch (e) {
    const fresh = await loadAiStatus(true);
    state.comprehensionAi = {
      key,
      loading: false,
      error: e.message,
      status: fresh,
    };
  }
  refreshComprehensionAiPanel(data);
  bindComprehensionAiPanel(data);
}

function bindComprehensionAiPanel(data) {
  bindThemedCheckboxes($('#comp-ai-panel-host') || document);
  comprehensionAiSectionMeta().forEach(([id]) => {
    $(`#comp-ai-ctx-${id}`)?.addEventListener('change', (e) => {
      state.comprehensionAiContextSelections = {
        ...(state.comprehensionAiContextSelections || {}),
        [id]: !!e.target.checked,
      };
    });
  });
  $('#comp-ai-refresh')?.addEventListener('click', () => {
    loadComprehensionAiAssessment(data, true);
  });
}

async function refreshStatus() {
  try {
    const s = await api('/status');
    state.bridgeOnline = s.bridgeConnected;
    state.servers = s.servers || [];
    if (s.settings) {
      state.settings = s.settings;
      state.ticketStatuses = s.settings.ticketStatuses || state.ticketStatuses;
    }
    const pill = $('#status-pill');
    const n = (s.servers || []).filter((x) => x.online).length;
    if (pill) {
      pill.className = `status-pill ${s.bridgeConnected ? 'online' : 'offline'}`;
      pill.innerHTML = `<span class="dot"></span> ${s.bridgeConnected ? `${n} server(s) online` : 'Offline'}`;
    }
    populateServerSelects();
    if (state.view === 'chat') {
      applyChatServerFilterDefaults();
      ensureChatPollRunning();
    }
  } catch {}
}

function populateServerSelects() {
  for (const sel of ['#chat-server-filter', '#hist-server']) {
    const el = $(sel);
    if (!el) continue;
    const v = el.value;
    el.innerHTML =
      '<option value="">All servers</option>' +
      state.servers.map((s) => `<option value="${escapeHtml(s.serverId)}">${escapeHtml(s.serverName || s.serverId)}</option>`).join('');
    el.value = v;
  }
}

function chatMessageKey(m) {
  return String(m.id || `${m.ts}-${m.player_name || m.playerName}-${m.message}`);
}

function chatServerIdOf(m) {
  return String(m.server_id || m.serverId || 'default').trim();
}

function chatMsgText(m) {
  return String(m.message || m.message_legacy || m.messageLegacy || '').trim();
}

function dedupeChatClient(messages, preferredServerId = '') {
  const serverTypes = Object.fromEntries(
    (state.servers || []).map((s) => [s.serverId, s.bridgeType || 'paper'])
  );
  const rank = (sid) => {
    if (preferredServerId && sid === preferredServerId) return 0;
    if ((serverTypes[sid] || 'paper') === 'velocity') return 2;
    return 1;
  };
  const sorted = [...messages].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const kept = [];
  for (const m of sorted) {
    const text = chatMsgText(m);
    if (!text) {
      kept.push(m);
      continue;
    }
    const pk = String(m.player_uuid || m.playerUuid || m.player_name || m.playerName || '')
      .toLowerCase()
      .trim();
    const ts = m.ts || 0;
    const dupIdx = kept.findIndex((k) => {
      if (Math.abs((k.ts || 0) - ts) > 2500) return false;
      const kPk = String(k.player_uuid || k.playerUuid || k.player_name || k.playerName || '')
        .toLowerCase()
        .trim();
      if (pk && kPk && pk !== kPk) return false;
      return chatMsgText(k) === text;
    });
    if (dupIdx >= 0) {
      if (rank(chatServerIdOf(m)) < rank(chatServerIdOf(kept[dupIdx]))) kept[dupIdx] = m;
      continue;
    }
    kept.push(m);
  }
  return kept;
}

function prepareProfileChatMessages(messages) {
  const def = state.settings?.chatDefaultServer || '';
  const filter =
    state.profileChatServer === null || state.profileChatServer === undefined
      ? def || 'all'
      : state.profileChatServer;
  let list = [...messages];
  if (filter && filter !== 'all') {
    list = list.filter((m) => chatServerIdOf(m) === filter);
  } else {
    list = dedupeChatClient(list, def);
  }
  return list;
}

function listProfileChatServers(messages) {
  const counts = new Map();
  for (const m of messages) {
    const id = chatServerIdOf(m);
    if (!counts.has(id)) {
      counts.set(id, { id, name: m.server_name || m.serverName || id, count: 0 });
    }
    counts.get(id).count++;
  }
  return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function renderProfileChatServerBar(messages) {
  const servers = listProfileChatServers(messages);
  const def = state.settings?.chatDefaultServer || '';
  const cur =
    state.profileChatServer === null || state.profileChatServer === undefined
      ? def || 'all'
      : state.profileChatServer;
  let opts = `<option value="all"${cur === 'all' ? ' selected' : ''}>All servers (deduped)</option>`;
  for (const s of servers) {
    opts += `<option value="${escapeHtml(s.id)}"${cur === s.id ? ' selected' : ''}>${escapeHtml(s.name)} (${s.count})</option>`;
  }
  return `<label class="profile-chat-filter">${icon('dns')} Server
    <select id="profile-chat-server" class="select-sm">${opts}</select></label>`;
}

function renderProfileChatTab(body, messages) {
  const prepared = prepareProfileChatMessages(messages);
  body.innerHTML = `
    <div class="profile-chat-toolbar">${renderProfileChatServerBar(messages)}</div>
    <div class="profile-chat-log chat-log mc-font">${prepared.length ? formatChat(prepared) : '<span class="muted">No messages on this server.</span>'}</div>`;
  $('#profile-chat-server')?.addEventListener('change', (e) => {
    state.profileChatServer = e.target.value;
    renderProfileTab(state.profileData);
  });
}

function messageMatchesClientBlacklist(m) {
  const names = state.playerBlacklist || [];
  if (!names.length || !m) return false;

  const parts = [
    m.player_name,
    m.playerName,
    m.display_name,
    m.displayName,
    m.recipient,
    m.message,
    m.message_legacy,
    m.messageLegacy,
  ]
    .filter((s) => s != null && String(s).trim() !== '')
    .map((s) => String(s));

  for (const name of names) {
    if (!name) continue;
    const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    for (const part of parts) {
      if (re.test(part)) return true;
    }
  }
  return false;
}

function filterChatMessages(messages) {
  if (!messages?.length) return [];
  return messages.filter((m) => !messageMatchesClientBlacklist(m));
}

function normalizeMcUuid(raw) {
  if (!raw) return null;
  const s = String(raw).replace(/-/g, '').trim();
  if (!/^[0-9a-f]{32}$/i.test(s)) return null;
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`.toLowerCase();
}

/** Panel-host URLs only (<img> cannot send Bearer; see src/middleware/panelPublicApi.js). */
function playerHeadUrl(uuid, name, size = 32) {
  const id = normalizeMcUuid(uuid);
  if (!id) return `/api/player-heads/steve.png?size=${size}`;
  return `/api/player-heads/${id}.png?size=${size}`;
}

function playerHeadImgAttrs(size) {
  const fallback = `/api/player-heads/steve.png?size=${size}`;
  return ` onerror="this.onerror=null;this.src='${fallback}'"`;
}

function chatHeadUrl(m) {
  const uuid = m.player_uuid || m.playerUuid;
  const name = chatLinePlayerName(m) || m.player_name || m.playerName;
  return playerHeadUrl(uuid, name, 32);
}

function formatChatLine(m) {
  const t = new Date(m.ts).toLocaleTimeString();
  const server = m.server_name || m.serverName || m.server_id || m.serverId;
  const legacy = m.message_legacy || m.messageLegacy || buildChatName(m) + ': ' + (m.message || '');
  const ch = m.channel && m.channel !== 'global' ? `<span class="group-tag">${escapeHtml(m.channel)}</span>` : '';
  const pmTo = m.recipient ? `<span class="group-tag">→ ${escapeHtml(m.recipient)}</span>` : '';
  const groupTag = (m.primary_group || m.primaryGroup)
    ? `<span class="group-tag">${escapeHtml(m.primary_group || m.primaryGroup)}</span>`
    : '';
  const player = chatLinePlayerName(m);
  const selectable = hasAnyPunishPerm() && player;
  const selected = selectable && state.chatPunishPlayer && player.toLowerCase() === state.chatPunishPlayer.toLowerCase();
  const cls = `chat-line${selectable ? ' chat-line-selectable' : ''}${selected ? ' selected' : ''}`;
  const playerAttr = selectable ? ` data-player="${escapeHtml(player)}"` : '';
  const title = selectable ? ' title="Click to select for punishment"' : '';
  const headUrl = chatHeadUrl(m);
  const head = headUrl
    ? `<img class="chat-head" src="${escapeHtml(headUrl)}" width="32" height="32" alt="" loading="lazy" decoding="async"${playerHeadImgAttrs(32)} />`
    : '';
  const shareBtn =
    m.id && hasPerm('share.create')
      ? shareLinkBtnHtml({ resourceType: 'chat', resourceId: m.id, title: 'Share this chat line', compact: true })
      : '';
  return `<div class="${cls}" data-key="${escapeHtml(chatMessageKey(m))}"${m.id ? ` data-chat-id="${m.id}"` : ''}${playerAttr}${title}>
    ${head}<div class="chat-line-body"><span class="time">${t}</span>
    ${server ? `<span class="server-tag">${escapeHtml(server)}</span>` : ''}${ch}${pmTo}${groupTag}
    ${shareBtn}
    <span class="chat-body mc-font">${mcTextToHtml(legacy)}</span></div></div>`;
}

function formatChat(messages) {
  const visible = filterChatMessages(messages);
  if (!visible.length) return '<span class="muted no-chat-placeholder">No messages yet</span>';
  return visible.map(formatChatLine).join('');
}

function isChatNearBottom(el, threshold = 64) {
  return el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
}

function mountChatScroll(el) {
  if (!el || el.dataset.scrollBound) return;
  el.dataset.scrollBound = '1';
  el.addEventListener('scroll', () => {
    state.chatFollow = isChatNearBottom(el);
  });
}

function renderChatDom(el, fullReplace) {
  if (!el) return;
  if (fullReplace) {
    el.innerHTML = state.chatBuffer.length
      ? ''
      : '<span class="muted no-chat-placeholder">No messages yet</span>';
    state.chatRenderedKeys = new Set();
  }
  let added = 0;
  for (const m of state.chatBuffer) {
    if (messageMatchesClientBlacklist(m)) continue;
    const key = chatMessageKey(m);
    if (state.chatRenderedKeys.has(key)) continue;
    state.chatRenderedKeys.add(key);
    const placeholder = el.querySelector('.no-chat-placeholder');
    if (placeholder) placeholder.remove();
    el.insertAdjacentHTML('beforeend', formatChatLine(m));
    added++;
  }
  if (state.chatFollow && (fullReplace || added > 0)) {
    el.scrollTop = el.scrollHeight;
  }
}

function buildChatName(m) {
  let s = m.prefix || '';
  s += m.display_name || m.displayName || m.player_name || m.playerName || '';
  s += m.suffix || '';
  return s;
}

function overviewBarChart(series, valueKey, className = '') {
  if (!series?.length) return '<p class="muted">No data</p>';
  const max = Math.max(1, ...series.map((s) => s[valueKey] || 0));
  const bars = series
    .map((s) => {
      const v = s[valueKey] || 0;
      const h = Math.max(4, Math.round((v / max) * 68));
      return `<div class="overview-bar ${className}" style="height:${h}px" title="${escapeHtml(s.day)}: ${v}"></div>`;
    })
    .join('');
  const labels = `<div class="overview-bar-labels"><span>${escapeHtml(series[0]?.day || '')}</span><span>${escapeHtml(series[series.length - 1]?.day || '')}</span></div>`;
  return `<div class="overview-bar-chart">${bars}</div>${labels}`;
}

function renderOverviewHealth(health) {
  if (!health?.servers?.length) return '<p class="muted">No servers registered.</p>';
  return `<div class="overview-health-cards">${health.servers
    .map((s) => {
      const err = s.lastConsoleError;
      return `<div class="overview-health-card ${s.online ? 'online' : 'offline'}">
        <strong>${escapeHtml(s.serverName || s.serverId)}</strong>
        <span class="tag ${s.online ? 'online' : ''}">${s.online ? 'Online' : 'Offline'}</span>
        <span class="muted">${escapeHtml(s.bridgeType || '')}</span>
        <div class="overview-health-metrics">
          ${s.onlineCount != null ? `<span>${s.onlineCount}${s.maxPlayers != null ? `/${s.maxPlayers}` : ''} players</span>` : ''}
          ${s.tps != null ? `<span>TPS ${s.tps}</span>` : ''}
          ${s.memoryUsedMb != null ? `<span>RAM ${s.memoryUsedMb}${s.memoryMaxMb ? `/${s.memoryMaxMb}` : ''} MB</span>` : ''}
          ${s.pluginVersion ? `<span>v${escapeHtml(s.pluginVersion)}</span>` : ''}
        </div>
        ${err ? `<p class="muted" style="margin:0.35rem 0 0;font-size:0.78rem">${icon('warning')} ${escapeHtml(err.level)}: ${escapeHtml(err.message)} <span class="muted">· ${formatTs(err.ts)}</span></p>` : '<p class="muted" style="margin:0.35rem 0 0;font-size:0.78rem">No recent console errors</p>'}
      </div>`;
    })
    .join('')}</div>`;
}

function renderOverviewMood(mood) {
  if (!mood) return '<p class="muted">Unavailable</p>';
  const sum = mood.summary || {};
  return `<div class="overview-mood-score" title="Higher is calmer">${mood.moodScore ?? '—'}</div>
    <p class="muted">Mood index · toxicity ${sum.toxicityRate ?? 0}% · ${sum.totalMessages ?? 0} msgs · ${sum.totalPunishments ?? 0} punishments · ${sum.totalTickets ?? 0} tickets</p>
    <p class="muted" style="font-size:0.8rem">Chat toxicity rate (7d)</p>
    ${overviewBarChart(mood.chat, 'toxicityRate', 'toxic')}
    <p class="muted" style="font-size:0.8rem;margin-top:0.65rem">Punishments / day</p>
    ${overviewBarChart(mood.punishments, 'count')}
    <p class="muted" style="font-size:0.8rem;margin-top:0.65rem">Tickets opened / day</p>
    ${overviewBarChart(mood.tickets, 'count')}`;
}

function renderOverviewStaffMetrics(m) {
  if (!m) return '<p class="muted">Unavailable</p>';
  const forum = m.forumSync || {};
  const caseRows = (m.punishmentCases?.byStaff || [])
    .map(
      (s) =>
        `<tr><td>${escapeHtml(s.username)}</td><td>${s.cases}</td><td>${s.forumCases}</td><td>${formatTs(s.lastCaseAt)}</td></tr>`
    )
    .join('');
  const replyRows = (m.tickets?.staffReplies30d || [])
    .map((s) => `<tr><td>${escapeHtml(s.staff)}</td><td>${s.replies}</td></tr>`)
    .join('');
  const avg = m.tickets?.avgFirstResponseMs;
  return `<p class="muted">Forum sync: ${forum.autoSyncEnabled ? 'on' : 'off'} · last scan ${forum.lastScanAt ? formatTs(forum.lastScanAt) : '—'} (${forum.lastScanCount ?? '—'} threads)</p>
    <p class="muted">Tickets with staff response: ${m.tickets?.withStaffResponse ?? 0} · avg first response ${avg != null ? formatDuration(avg) : '—'}</p>
    <div class="table-wrap" style="margin-top:0.65rem"><table class="data-table"><thead><tr><th>Staff</th><th>Cases</th><th>Forum</th><th>Last case</th></tr></thead><tbody>${caseRows || '<tr><td colspan="4" class="muted">No cases</td></tr>'}</tbody></table></div>
    ${replyRows ? `<p class="muted" style="margin-top:0.75rem">Ticket replies (30d)</p><div class="table-wrap"><table class="data-table"><thead><tr><th>Staff</th><th>Replies</th></tr></thead><tbody>${replyRows}</tbody></table></div>` : ''}`;
}

function renderOverviewAlerts(alerts) {
  const list = alerts?.alerts || [];
  if (!list.length) return '<p class="muted">No active alerts.</p>';
  return list
    .map(
      (a) => `<div class="overview-alert severity-${escapeHtml(a.severity || 'info')}">
        <div><div class="overview-alert-title">${escapeHtml(a.title)}</div>
        <div class="overview-alert-detail">${escapeHtml(a.detail)} · ${formatTs(a.ts)}</div></div>
      </div>`
    )
    .join('');
}

async function loadDashboard() {
  if (hasPerm('overview.view')) {
    try {
      const ov = await api('/overview');
      state.overviewData = ov;
      const h = $('#overview-health');
      const m = $('#overview-mood');
      const s = $('#overview-staff-metrics');
      const a = $('#overview-alerts');
      if (h) h.innerHTML = renderOverviewHealth(ov.health);
      if (m) m.innerHTML = renderOverviewMood(ov.mood);
      if (s) s.innerHTML = renderOverviewStaffMetrics(ov.staffMetrics);
      if (a) a.innerHTML = renderOverviewAlerts(ov.alerts);
    } catch (e) {
      const msg = `<p class="error">${escapeHtml(e.message)}</p>`;
      $('#overview-health') && ($('#overview-health').innerHTML = msg);
    }
  } else {
    ['overview-health', 'overview-mood', 'overview-staff-metrics', 'overview-alerts'].forEach((id) => {
      const el = $(`#${id}`);
      if (el) el.innerHTML = '<p class="muted">Requires overview.view permission.</p>';
    });
  }
  try {
    if (hasPerm('players.view')) {
      const p = await api('/online-players');
      const el = $('#dash-players');
      if (el) {
        el.innerHTML =
          (p.players || []).map((x) => `<span class="player-chip">${escapeHtml(x.name)}</span>`).join('') ||
          '<span class="muted">Empty</span>';
      }
    }
    if (hasPerm('chat.view')) {
      let path = '/chat?limit=40';
      const def = resolveDefaultChatServer();
      if (def) path += `&server=${encodeURIComponent(def)}`;
      const c = await api(path);
      const el = $('#dash-chat');
      if (el) {
        el.innerHTML = formatChat(c.messages);
        mountChatLogClickHandler(el);
      }
    }
  } catch (e) {
    const el = $('#dash-players');
    if (el) el.textContent = e.message;
  }
}

const MOD_FEED_FILTERS = [
  ['', 'All'],
  ['join_denied', 'Join blocked'],
  ['mute_blocked', 'Muted chat'],
];

function modFeedPunishLabel(type) {
  if (!type) return '';
  const t = String(type);
  return t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, ' ');
}

function renderModFeedCard(ev) {
  const player = ev.playerName || '—';
  const staff = ev.staffUsername ? escapeHtml(ev.staffUsername) : null;
  const server = ev.serverName || ev.serverId || '';
  const punish = ev.punishmentType ? modFeedPunishLabel(ev.punishmentType) : '';
  let summary = '';
  if (ev.eventType === 'join_denied') {
    summary = `<strong class="mod-feed-player" data-player="${escapeHtml(player)}">${escapeHtml(player)}</strong> was blocked from joining`;
    if (punish) summary += ` (${escapeHtml(punish)})`;
  } else if (ev.eventType === 'mute_blocked') {
    summary = `<strong class="mod-feed-player" data-player="${escapeHtml(player)}">${escapeHtml(player)}</strong> tried to chat while muted`;
  } else {
    summary = escapeHtml(player);
  }
  const reasonBlock = ev.reason
    ? `<div class="mod-feed-reason">${escapeHtml(ev.reason)}</div>`
    : '';
  const preview = ev.messagePreview
    ? `<div class="mod-feed-preview">"${escapeHtml(ev.messagePreview)}"</div>`
    : '';
  const meta = [
    server ? `<span>${icon('dns')} ${escapeHtml(server)}</span>` : '',
    ev.ip ? `<span>${icon('public')} ${escapeHtml(ev.ip)}</span>` : '',
    staff && ev.eventType !== 'punishment' ? `<span>${icon('person')} ${staff}</span>` : '',
  ]
    .filter(Boolean)
    .join('');
  return `<article class="mod-feed-card accent-${escapeHtml(ev.accent || 'default')}" data-id="${ev.id}">
    <div class="mod-feed-icon">${icon(ev.icon || 'info')}</div>
    <div class="mod-feed-head">
      <span class="mod-feed-type">${escapeHtml(ev.label)}</span>
      <time class="mod-feed-time">${formatTs(ev.ts)}</time>
    </div>
    <div class="mod-feed-body">${summary}${reasonBlock}${preview}</div>
    ${meta ? `<div class="mod-feed-meta">${meta}</div>` : ''}
  </article>`;
}

function paDeps() {
  return { api, state, $, escapeHtml, icon, formatTs, setPanelLoading, panelLoadingHtml };
}

async function loadPlayerAnalyticsView() {
  state.view = 'player-analytics';
  const deps = paDeps();
  bindPlayerAnalyticsSearch(deps);
  await loadPlayerAnalyticsData(deps);
}

function bindPlayerAnalyticsSearch(deps) {
  const page = document.querySelector('.player-analytics-page');
  const input = $('#pa-search-input');
  if (!page) return;

  if (input && state.analyticsQuery) input.value = state.analyticsQuery;

  if (page.dataset.paBound === '1') return;
  page.dataset.paBound = '1';

  page.addEventListener('click', (e) => {
    if (e.target.closest('#pa-load-btn')) {
      e.preventDefault();
      void runPlayerAnalyticsSearch(deps);
    }
  });

  page.addEventListener('submit', (e) => {
    const form = e.target.closest('#pa-search-form');
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    void runPlayerAnalyticsSearch(deps);
  });

  page.addEventListener('keydown', (e) => {
    if (e.target.id !== 'pa-search-input' || e.key !== 'Enter') return;
    e.preventDefault();
    void runPlayerAnalyticsSearch(deps);
  });
}

async function runPlayerAnalyticsSearch(deps) {
  const input = $('#pa-search-input');
  const hint = $('#pa-search-hint');
  const q = input?.value?.trim() || '';
  deps.state.analyticsQuery = q;
  if (q.length < 2) {
    if (hint) hint.innerHTML = '<span class="error">Enter at least 2 characters.</span>';
    return;
  }
  if (hint) hint.textContent = '';
  await loadPlayerAnalyticsData(deps);
}

async function loadModerationFeedView() {
  const body = $('#mod-feed-body');
  if (!body) return;
  if (!state.modFeedPollTimer) {
    state.modFeedPollTimer = setInterval(() => {
      if (state.view === 'moderation-feed') loadModerationFeedView({ silent: true });
    }, 12000);
  }
  if (!arguments[0]?.silent) setPanelLoading(body, 'Loading activity');
  try {
    const filter = state.modFeedFilter || '';
    const search = (state.modFeedSearch || '').trim();
    const q = new URLSearchParams({ limit: '80' });
    if (filter) q.set('type', filter);
    if (search) q.set('player', search);
    const data = await api(`/moderation-feed?${q}`);
    const chips = MOD_FEED_FILTERS.map(
      ([val, label]) =>
        `<button type="button" class="mod-feed-chip${filter === val ? ' active' : ''}" data-mod-filter="${escapeHtml(val)}">${escapeHtml(label)}</button>`
    ).join('');
    const cards = (data.events || []).map(renderModFeedCard).join('');
    body.innerHTML = `<div class="mod-feed-toolbar">
        <div class="mod-feed-filters">${chips}</div>
        <input type="search" class="mod-feed-search select-sm" id="mod-feed-search" placeholder="Filter player…" value="${escapeHtml(search)}" />
        <button type="button" class="btn btn-ghost btn-sm" id="mod-feed-refresh">${icon('refresh')}</button>
        <span class="muted">${(data.events || []).length} shown · ${data.total ?? 0} total</span>
      </div>
      <div class="mod-feed-list">${
        cards ||
        `<div class="mod-feed-empty">${icon('shield')}<p>No failed attempts yet.</p><p class="muted">Banned join attempts and muted chat from linked servers appear here.</p></div>`
      }</div>`;
    body.querySelectorAll('.mod-feed-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.modFeedFilter = btn.dataset.modFilter || '';
        loadModerationFeedView();
      });
    });
    $('#mod-feed-search')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        state.modFeedSearch = e.target.value;
        loadModerationFeedView();
      }
    });
    $('#mod-feed-refresh')?.addEventListener('click', () => loadModerationFeedView());
    body.querySelectorAll('.mod-feed-player').forEach((el) => {
      el.addEventListener('click', () => {
        const name = el.dataset.player;
        if (!name) return;
        state.view = 'player-lookup';
        state.lookupQuery = name;
        render();
      });
    });
  } catch (e) {
    body.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
  }
}

async function loadAuditLogView() {
  const body = $('#audit-log-body');
  if (!body) return;
  setPanelLoading(body, 'Loading audit log');
  try {
    const filter = state.auditFilter || '';
    const path = `/audit?limit=200${filter ? `&action=${encodeURIComponent(filter)}` : ''}`;
    const data = await api(path);
    state.auditData = data;
    const rows = (data.audit || [])
      .map(
        (r) => `<tr>
          <td class="mono muted">${formatTs(r.ts)}</td>
          <td>${escapeHtml(r.staff_username)}</td>
          <td><code>${escapeHtml(r.action)}</code></td>
          <td class="lookup-truncate">${escapeHtml(r.detail || '—')}</td>
        </tr>`
      )
      .join('');
    body.innerHTML = `<div class="audit-filter-row">
        <label class="muted">Filter action</label>
        <select id="audit-action-filter" class="select-sm">
          <option value="">All</option>
          <option value="players.ip" ${filter === 'players.ip' ? 'selected' : ''}>Player IP views</option>
          <option value="players.discord" ${filter === 'players.discord' ? 'selected' : ''}>Discord profile</option>
          <option value="console.command" ${filter === 'console.command' ? 'selected' : ''}>Console</option>
          <option value="punish" ${filter === 'punish' ? 'selected' : ''}>Punishments</option>
          <option value="ticket" ${filter === 'ticket' ? 'selected' : ''}>Tickets</option>
        </select>
        <span class="muted">${data.total ?? 0} total entries (showing ${(data.audit || []).length})</span>
      </div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>When</th><th>Staff</th><th>Action</th><th>Detail</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">Empty</td></tr>'}</tbody></table></div>`;
    $('#audit-action-filter')?.addEventListener('change', (e) => {
      state.auditFilter = e.target.value;
      loadAuditLogView();
    });
  } catch (e) {
    body.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
  }
}

function renderPlayerTimeline(events) {
  if (!events?.length) return '<p class="muted">No timeline events.</p>';
  return `<div class="player-timeline">${events
    .map(
      (e) => `<div class="player-timeline-item cat-${escapeHtml(e.category || e.type)}">
        <time class="player-timeline-ts" datetime="${Number(e.ts) || ''}">${formatTimelineTs(e.ts)}</time>
        <div class="player-timeline-content">
          <div class="player-timeline-title">${escapeHtml(e.title)}</div>
          <div class="player-timeline-detail">${escapeHtml(e.detail || '')}</div>
        </div>
      </div>`
    )
    .join('')}</div>`;
}

async function loadPlayerTimeline(username, hostEl) {
  if (!hostEl || !username) return;
  hostEl.innerHTML = '<p class="muted">Loading timeline…</p>';
  try {
    const data = await api(`/players/timeline?username=${encodeURIComponent(username)}`);
    hostEl.innerHTML = `<p class="muted" style="font-size:0.8rem">${data.eventCount} events · ${data.sources?.punishments ?? 0} punishments · ${data.sources?.cases ?? 0} cases</p>${renderPlayerTimeline(data.events)}`;
  } catch (e) {
    hostEl.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
  }
}

async function loadTicketPlayerSidebar(mcName) {
  const side = $('#ticket-player-sidebar');
  if (!side) return;
  const mc = String(mcName || '').trim();
  if (!mc || mc === '—') {
    side.innerHTML = '<span class="muted">No Minecraft username on this ticket.</span>';
    return;
  }
  side.innerHTML = panelLoadingHtml('Loading player');
  try {
    let lookup = null;
    if (hasPerm('players.lookup')) {
      try {
        lookup = await api(`/players/lookup?username=${encodeURIComponent(mc)}`);
      } catch {
        lookup = null;
      }
    }
    const punish = (lookup?.punishments || []).slice(0, 5);
    const compBtn = hasPerm('players.comprehension')
      ? `<button type="button" class="btn btn-ghost btn-sm" id="ticket-side-comp">${icon('psychology')} Comprehension</button>`
      : '';
    const lookupBtn = hasPerm('players.lookup')
      ? `<button type="button" class="btn btn-ghost btn-sm" id="ticket-side-lookup">${icon('manage_search')} Full lookup</button>`
      : '';
    const profileBtn =
      hasPerm('players.profile') && lookup?.player?.uuid
        ? `<button type="button" class="btn btn-ghost btn-sm" id="ticket-side-profile">${icon('person_search')} Profile</button>`
        : '';
    side.innerHTML = `<div class="ticket-sidebar-block"><strong>${escapeHtml(mc)}</strong></div>
      ${compBtn}${lookupBtn}${profileBtn}
      <div class="ticket-sidebar-block"><span class="muted">Recent punishments</span>
        ${punish.length ? punish.map((p) => `<div class="ticket-sidebar-punish"><span class="punish-type-badge ${punishTypeClass(p.type)}">${escapeHtml(String(p.type || '').toUpperCase())}</span> ${escapeHtml(p.reason || '').slice(0, 60)}</div>`).join('') : '<span class="muted">None in panel</span>'}
      </div>
      <div class="ticket-sidebar-block" id="ticket-side-timeline"><span class="muted">Timeline</span></div>`;
    $('#ticket-side-comp')?.addEventListener('click', () => {
      state.view = 'player-comprehension';
      state.comprehensionQuery = mc;
      state.comprehensionData = null;
      render();
    });
    $('#ticket-side-lookup')?.addEventListener('click', () => {
      state.view = 'player-lookup';
      state.lookupQuery = mc;
      state.lookupData = null;
      render();
    });
    $('#ticket-side-profile')?.addEventListener('click', () => {
      const id = lookup?.player?.uuid;
      if (!id) return;
      state.view = 'players';
      state.profilePlayer = id;
      render();
    });
    if (hasPerm('players.lookup')) loadPlayerTimeline(mc, $('#ticket-side-timeline'));
  } catch (e) {
    side.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
  }
}

function loadChat() {
  state.chatSince = 0;
  state.chatSinceId = 0;
  state.chatBuffer = [];
  state.chatRenderedKeys = new Set();
  state.chatFollow = true;
  applyChatServerFilterDefaults();
  const el = $('#chat-log');
  mountChatScroll(el);
  mountChatLogClickHandler(el);
  loadChatPunishDock();
  loadChatMessages(true);
  $('#chat-server-filter')?.addEventListener('change', (e) => {
    state.chatServerFilterChosen = true;
    state.serverFilter = e.target.value;
    state.chatSince = 0;
    state.chatSinceId = 0;
    state.chatBuffer = [];
    state.chatRenderedKeys = new Set();
    state.chatFollow = true;
    loadChatMessages(true);
  });
  ensureChatPollRunning();
}

function selectChatPlayerForPunish(username, lineEl) {
  const name = String(username || '').trim();
  if (!name) return;
  state.chatPunishPlayer = name;
  const input = $('#chat-punish-player');
  if (input) input.value = name;
  const hint = $('#chat-punish-hint');
  if (hint) hint.textContent = `Selected: ${name}`;
  const log = $('#chat-log') || $('#dash-chat');
  if (log) {
    $$('.chat-line', log).forEach((line) => {
      line.classList.toggle('selected', line === lineEl);
    });
  }
  const dock = $('#chat-punish-panel');
  if (dock && state.view === 'chat') {
    dock.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function mountChatLogClickHandler(rootEl) {
  const log = rootEl || $('#chat-log') || $('#dash-chat');
  if (!log || !hasAnyPunishPerm()) return;
  const key = log.id || 'chat-log';
  if (log.dataset.punishClickBound === key) return;
  log.dataset.punishClickBound = key;
  log.addEventListener('click', (e) => {
    const line = e.target.closest('.chat-line-selectable[data-player]');
    if (!line) return;
    selectChatPlayerForPunish(line.dataset.player, line);
  });
}

function fillPunishTypeSelect(selectEl, actions) {
  if (!selectEl) return;
  if (!actions?.length) {
    selectEl.innerHTML = '<option value="">No actions available</option>';
    return;
  }
  selectEl.innerHTML = actions
    .map(
      (a) =>
        `<option value="${escapeHtml(a.id)}" data-needs-duration="${a.needsDuration ? '1' : ''}">${escapeHtml(a.label)}</option>`
    )
    .join('');
}

function bindPunishDurationToggle(typeSelect, durWrap) {
  if (!typeSelect || !durWrap) return;
  const sync = () => {
    const opt = typeSelect.selectedOptions[0];
    const needs = opt?.dataset.needsDuration === '1';
    durWrap.style.display = needs ? '' : 'none';
  };
  typeSelect.removeEventListener('change', typeSelect._punishDurSync);
  typeSelect._punishDurSync = sync;
  typeSelect.addEventListener('change', sync);
  sync();
}

function getPunishActionMeta(type, actions) {
  return (actions || state.punishActions || []).find((a) => a.id === type);
}

async function loadChatPunishDock() {
  if (!hasAnyPunishPerm() || !$('#chat-punish-form')) return;
  try {
    const { actions } = await api('/punishment-actions');
    state.chatPunishActions = actions;
    const sel = $('#chat-punish-type');
    fillPunishTypeSelect(sel, actions);
    bindPunishDurationToggle(sel, $('.punish-dur-field', $('#chat-punish-form')));
    const form = $('#chat-punish-form');
    if (form && !form.dataset.bound) {
      form.dataset.bound = '1';
      form.addEventListener('submit', (e) => e.preventDefault());
    }
    bindActionButton($('#chat-punish-submit'), () => {
      const type = $('#chat-punish-type')?.value;
      const meta = getPunishActionMeta(type, actions);
      doPunish(type, meta?.needsDuration, 'chat-punish');
    });
  } catch (e) {
    const sel = $('#chat-punish-type');
    if (sel) sel.innerHTML = `<option value="">${escapeHtml(e.message)}</option>`;
  }
}

async function loadChatMessages(forceFull) {
  const el = $('#chat-log');
  if (!el) return;
  if (state.chatPollInFlight) return;
  state.chatPollInFlight = true;
  if (state.chatPollAbort) state.chatPollAbort.abort();
  const abort = new AbortController();
  state.chatPollAbort = abort;
  const pollTimeout = setTimeout(() => abort.abort(), 20000);
  try {
    let path = `/chat?limit=200`;
    if (state.serverFilter) path += `&server=${encodeURIComponent(state.serverFilter)}`;
    const fullRefresh = forceFull || !state.chatSinceId;
    if (!fullRefresh) path += `&sinceId=${state.chatSinceId}`;
    const data = await api(path, { signal: abort.signal });
    const incoming = filterChatMessages(data.messages || []);

    if (fullRefresh) {
      state.chatBuffer = incoming;
      renderChatDom(el, true);
    } else if (incoming.length) {
      const seen = new Set(state.chatBuffer.map(chatMessageKey));
      for (const m of incoming) {
        const key = chatMessageKey(m);
        if (!seen.has(key)) {
          state.chatBuffer.push(m);
          seen.add(key);
        }
      }
      renderChatDom(el, false);
    }
    if (incoming.length) {
      const next = bumpChatCursor(incoming, { ts: state.chatSince, id: state.chatSinceId });
      state.chatSince = next.ts;
      state.chatSinceId = next.id;
    }
  } catch (e) {
    if (e.name === 'AbortError') return;
    if (!state.chatBuffer.length) el.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  } finally {
    clearTimeout(pollTimeout);
    if (state.chatPollAbort === abort) state.chatPollAbort = null;
    state.chatPollInFlight = false;
  }
}

async function loadChatHistory() {
  populateServerSelects();
  try {
    const { days } = await api('/chat/days');
    if (days?.length && !days.includes(state.chatHistoryDate)) {
      state.chatHistoryDate = days[0];
      const inp = $('#hist-date');
      if (inp) inp.value = state.chatHistoryDate;
    }
  } catch {}
  $('#hist-load')?.addEventListener('click', loadHistoryDay);
  loadHistoryDay();
}

async function loadHistoryDay() {
  const el = $('#hist-log');
  const date = $('#hist-date')?.value || state.chatHistoryDate;
  const player = $('#hist-player')?.value || '';
  const q = $('#hist-q')?.value || '';
  const server = $('#hist-server')?.value || '';
  setPanelLoading(el, 'Loading chat archive');
  try {
    let path = `/chat/history?date=${encodeURIComponent(date)}`;
    if (player) path += `&player=${encodeURIComponent(player)}`;
    if (q) path += `&q=${encodeURIComponent(q)}`;
    if (server) path += `&server=${encodeURIComponent(server)}`;
    const data = await api(path);
    el.innerHTML = formatChat(
      data.messages.map((m) => ({
        ...m,
        ts: m.ts,
        player_name: m.playerName,
        server_name: m.serverName,
        message_legacy: m.messageLegacy,
        primary_group: m.primaryGroup,
      }))
    );
  } catch (e) {
    el.textContent = e.message;
  }
}

function ticketMessageKey(m) {
  return String(m.id ?? m.discordMessageId ?? `${m.ts}|${m.authorName}|${m.content}`);
}

function renderTicketMessageHtml(m) {
  const type = m.authorType || m.author_type;
  const name = m.displayName || m.authorName || m.author_name;
  const isBot = type === 'bot';
  const avatar = m.avatarUrl
    ? `<img class="case-msg-avatar" src="${escapeHtml(m.avatarUrl)}" width="36" height="36" alt="" loading="lazy" />`
    : `<span class="case-msg-avatar">${escapeHtml((name || '?').charAt(0).toUpperCase())}</span>`;
  const staffLabel = m.panelStaff || (type === 'staff' ? m.authorName || m.author_name : null);
  const badges = [
    isBot && !staffLabel ? `<span class="case-role-badge discord">BOT</span>` : '',
    staffLabel ? `<span class="case-role-badge">${icon('support_agent')} ${escapeHtml(staffLabel)}</span>` : '',
    type === 'opener' ? '<span class="case-role-badge">opener</span>' : '',
    type === 'discord' ? `<span class="case-role-badge discord">${icon('chat')} Discord</span>` : '',
  ].join('');
  const attachments = m.attachments || [];
  const rawContent = String(m.content || '');
  const hideAttachPlaceholder = attachments.length && /^\[\d+ attachment\(s\)\]$/.test(rawContent.trim());
  const body = hideAttachPlaceholder ? '' : escapeHtml(rawContent);
  return `<article class="case-message${isBot ? ' discord' : ''}" data-msg-key="${escapeHtml(ticketMessageKey(m))}">
    ${avatar}
    <div class="case-message-body">
      <header class="case-message-head">
        <strong>${escapeHtml(name)}</strong>
        ${badges}
        <time class="muted">${formatTs(m.ts)}</time>
        ${m.id ? shareLinkBtnHtml({ resourceType: 'ticket_message', resourceId: state.selectedTicketId, messageId: m.id, compact: true }) : ''}
      </header>
      ${body ? `<div class="case-message-content">${body}</div>` : ''}
      ${renderCaseAttachments(attachments)}
    </div>
  </article>`;
}

function startTicketPolling() {
  if (state.ticketMsgPollTimer) clearInterval(state.ticketMsgPollTimer);
  state.ticketTimer = setInterval(updateTicketTimers, 1000);
  const pollMs = Math.max(2000, (state.settings.chatRefreshSeconds || 3) * 1000);
  state.ticketMsgPollTimer = setInterval(() => {
    if (state.view !== 'tickets') return;
    pollTicketMessages();
    refreshTicketListQuiet();
  }, pollMs);
}

function getTicketMessagesScrollEl() {
  return $('#ticket-thread-scroll') || $('.ticket-thread');
}

async function pollTicketMessages() {
  const id = state.selectedTicketId;
  const thread = getTicketMessagesScrollEl();
  if (!id || !thread || state.view !== 'tickets' || state.ticketMsgPollInFlight) return;

  state.ticketMsgPollInFlight = true;
  try {
    const data = await api(`/tickets/${id}/messages?since=${state.ticketMsgSince || 0}`);
    const incoming = data.messages || [];
    if (!incoming.length) return;

    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
    const msgContainer = $('.case-thread-messages', $('#ticket-detail')) || thread;
    for (const m of incoming) {
      const key = ticketMessageKey(m);
      if (state.ticketMsgKeys.has(key)) continue;
      state.ticketMsgKeys.add(key);
      msgContainer.insertAdjacentHTML('beforeend', renderTicketMessageHtml(m));
      state.ticketMsgSince = Math.max(state.ticketMsgSince || 0, m.ts);
    }
    if (atBottom || state.ticketFollow) {
      requestAnimationFrame(() => {
        thread.scrollTop = thread.scrollHeight;
      });
    }
  } catch {
    /* ignore transient poll errors */
  } finally {
    state.ticketMsgPollInFlight = false;
  }
}

function ticketCardHtml(t, selectedId) {
  const sel = Number(selectedId) === Number(t.id) ? ' selected' : '';
  return `<div class="ticket-card ${t.status}${sel}" data-id="${t.id}">
    <strong>${escapeHtml(t.ticketNumber)}</strong> ${ticketStatusPill(t.status)}
    <div class="muted">${escapeHtml(t.openerName)} · ${escapeHtml(t.subject)}</div>
    <div class="ticket-timer" data-opened="${t.openedAt}" data-status="${t.status}" data-closed="${t.closedAt || ''}">
      ${isTicketTerminalStatusUi(t.status) ? formatDuration((t.closedAt || Date.now()) - t.openedAt) : formatDuration(Date.now() - t.openedAt)}
    </div>
  </div>`;
}

function bindTicketListCards() {
  $$('.ticket-card').forEach((card) => {
    card.addEventListener('click', () => openTicketDetail(Number(card.dataset.id)));
  });
}

function updateTicketListSelection(id) {
  const sid = Number(id) || 0;
  $$('.ticket-card').forEach((card) => {
    card.classList.toggle('selected', Number(card.dataset.id) === sid);
  });
}

function renderTicketListHtml(tickets, selectedId) {
  return (
    tickets.map((t) => ticketCardHtml(t, selectedId)).join('') || '<span class="muted">No tickets</span>'
  );
}

async function refreshTicketListQuiet() {
  const filterEl = $('#ticket-filter');
  const filter = filterEl?.value ?? state.ticketStatusFilter ?? '';
  if (filterEl) state.ticketStatusFilter = filter;
  const list = $('#ticket-list');
  if (!list || state.view !== 'tickets') return;
  try {
    let path = '/tickets?limit=80';
    if (filter) path += `&status=${encodeURIComponent(filter)}`;
    const { tickets } = await api(path);
    list.innerHTML = renderTicketListHtml(tickets, state.selectedTicketId);
    bindTicketListCards();
    updateTicketListSelection(state.selectedTicketId);
  } catch {
    /* ignore */
  }
}

function navigateToPunishmentCase(caseId) {
  const id = Number(caseId);
  if (!id) return;
  state.view = 'punishment-cases';
  state.selectedCaseId = id;
  render();
}

function navigateToTicket(ticketId) {
  const id = Number(ticketId);
  if (!id) return;
  state.view = 'tickets';
  state.selectedTicketId = id;
  render();
}

function renderStarRating(rating, { size = 'md', emptyLabel = 'No rating' } = {}) {
  const n = Number(rating);
  if (!Number.isFinite(n) || n <= 0) {
    return `<span class="rep-stars rep-stars--${size} rep-stars--empty" aria-label="${escapeHtml(emptyLabel)}">${icon('star_border')}${icon('star_border')}${icon('star_border')}${icon('star_border')}${icon('star_border')}</span>`;
  }
  const clamped = Math.min(5, Math.max(0, n));
  const full = Math.floor(clamped);
  const half = clamped - full >= 0.35 && full < 5;
  let stars = '';
  for (let i = 0; i < 5; i++) {
    if (i < full) stars += icon('star');
    else if (i === full && half) stars += icon('star_half');
    else stars += icon('star_border');
  }
  return `<span class="rep-stars rep-stars--${size}" aria-label="${clamped.toFixed(1)} out of 5 stars">${stars}</span>`;
}

function renderReputationReviewList(entries, { emptyText } = {}) {
  if (!entries?.length) {
    return `<p class="muted rep-reviews-empty">${escapeHtml(emptyText || 'No ticket reputation reviews yet.')}</p>`;
  }
  return `<div class="rep-review-list">${entries
    .map(
      (e) => `<article class="staff-profile-review rep-review-card">
        <div class="staff-profile-review-top rep-review-card-head">
          <div class="rep-review-rating">${renderStarRating(e.rating, { size: 'sm' })}<strong class="rep-review-num">${e.rating}★</strong></div>
          <span class="muted rep-review-meta">Ticket ${escapeHtml(e.ticketNumber)} · ${formatTs(e.createdAt)}</span>
        </div>
        ${e.comment ? `<p class="rep-review-comment">${escapeHtml(e.comment)}</p>` : '<p class="muted rep-review-comment">No comment left.</p>'}
        <span class="rep-review-author muted">— ${escapeHtml(e.authorName)}</span>
      </article>`
    )
    .join('')}</div>`;
}

function renderStaffProfilePage(data) {
  const s = data.staff || {};
  const lb = data.leaderboard;
  const rep = data.reputation?.summary || {};
  const entries = data.reputation?.entries || [];
  const stats = data.stats || {};
  const isSelf = data.isSelf;
  const isPublic = !!data.isPublicView;
  const rankLabel = data.leaderboardMeta?.rank
    ? `#${data.leaderboardMeta.rank} of ${data.leaderboardMeta.staffCount || '—'}`
    : 'Not ranked yet';

  const heroHead = s.minecraftUuid
    ? `<img class="staff-profile-hero-head" src="${playerHeadUrl(s.minecraftUuid, s.minecraftUsername, 128)}" width="128" height="128" alt=""${playerHeadImgAttrs(128)} />`
    : data.avatarUrl
      ? `<img class="staff-profile-hero-head staff-profile-hero-discord" src="${escapeHtml(data.avatarUrl)}" width="128" height="128" alt="" />`
      : `<span class="staff-profile-hero-head staff-profile-head-empty" style="--head-size:128px"><span class="material-icons-round">person</span></span>`;

  const linkChips = [
    s.minecraftUsername
      ? `<span class="staff-profile-chip">${icon('sports_esports')} ${escapeHtml(s.minecraftUsername)}</span>`
      : `<span class="staff-profile-chip muted">${icon('sports_esports')} Minecraft not linked</span>`,
    s.discordLinked
      ? `<span class="staff-profile-chip">${icon('chat')} Discord linked</span>`
      : `<span class="staff-profile-chip muted">${icon('chat')} Discord not linked</span>`,
  ].join('');

  const repStars =
    rep.reviewCount > 0 && rep.averageRating != null
      ? `<span class="staff-profile-stat-value staff-profile-stat-gold">${rep.averageRating}★</span>`
      : `<span class="staff-profile-stat-value muted">—</span>`;

  const lbBlock = lb
    ? `<div class="staff-profile-lb-grid">
        <div><span class="muted">Rank</span><strong>${rankLabel}</strong></div>
        <div><span class="muted">Cases</span><strong>${lb.count}</strong></div>
        <div><span class="muted">Score</span><strong>${lb.score}</strong></div>
        <div><span class="muted">Velocity</span><strong>${lb.velocity}/day</strong></div>
        <div><span class="muted">Active span</span><strong>${lb.spanDays}d</strong></div>
        <div><span class="muted">Last case</span><strong>${formatTs(lb.lastAt)}</strong></div>
      </div>`
    : `<p class="muted">No completed punishment cases yet — leaderboard stats appear after case work is logged.</p>`;

  const reviewsHtml = renderReputationReviewList(entries);

  const profileUrl = data.profileUrl || data.publicRepUrl;
  const shareBtn = profileUrl
    ? `<button type="button" class="btn btn-ghost btn-sm" data-copy-profile-url="${escapeHtml(profileUrl)}">${icon('link')} Copy profile link</button>`
    : '';

  const onPublicShell = !!state.publicProfileUsername;
  const panelActions = onPublicShell
    ? state.user
      ? `<a href="/" class="btn btn-ghost btn-sm">${icon('dashboard')} Staff panel</a>`
      : ''
    : `${isSelf ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-staff-profile-back>${icon('arrow_back')} Back</button>`}
          ${hasPerm('leaderboard.view') ? `<button type="button" class="btn btn-ghost btn-sm" data-view-jump="leaderboard">${icon('emoji_events')} Leaderboard</button>` : ''}`;

  const eyebrow = isPublic
    ? 'Public staff profile'
    : data.canEditIdentity
      ? 'Staff profile — owner edit'
      : isSelf
        ? 'Your staff profile'
        : 'Staff member';

  const repSummaryBlock =
    rep.reviewCount > 0 && rep.averageRating != null
      ? `<div class="staff-profile-rep-summary">
          ${renderStarRating(rep.averageRating, { size: 'lg' })}
          <span class="staff-profile-rep-summary-text"><strong>${rep.averageRating}</strong> average · ${rep.reviewCount} verified review${rep.reviewCount === 1 ? '' : 's'}</span>
        </div>`
      : '';

  return `<div class="staff-profile-inner">
    <header class="staff-profile-hero">
      <div class="staff-profile-hero-visual">${heroHead}</div>
      <div class="staff-profile-hero-copy">
        <p class="staff-profile-eyebrow">${eyebrow}</p>
        <h2 class="staff-profile-name">${escapeHtml(s.username)}</h2>
        <p class="staff-profile-role">${escapeHtml(s.groupName || s.groupSlug || s.role || 'Staff')}</p>
        <div class="staff-profile-chips">${linkChips}</div>
        ${repSummaryBlock}
        <div class="staff-profile-hero-actions">
          ${panelActions}
          ${shareBtn}
        </div>
      </div>
    </header>
    <div class="staff-profile-stats">
      <div class="staff-profile-stat-card">
        <span class="muted">Reputation</span>
        ${repStars}
        <span class="staff-profile-stat-sub">${rep.reviewCount || 0} review${rep.reviewCount === 1 ? '' : 's'}</span>
      </div>
      <div class="staff-profile-stat-card">
        <span class="muted">Punishment score</span>
        <span class="staff-profile-stat-value">${lb ? lb.score : '—'}</span>
        <span class="staff-profile-stat-sub">${rankLabel}</span>
      </div>
      <div class="staff-profile-stat-card">
        <span class="muted">Tickets closed</span>
        <span class="staff-profile-stat-value">${stats.ticketsClosed ?? 0}</span>
        <span class="staff-profile-stat-sub">${stats.repReferralsIssued ?? 0} rep invites sent</span>
      </div>
      <div class="staff-profile-stat-card">
        <span class="muted">Member since</span>
        <span class="staff-profile-stat-value staff-profile-stat-sm">${formatTs(s.createdAt)}</span>
      </div>
    </div>
    <div class="staff-profile-grid${isPublic ? ' staff-profile-grid--public' : ''}">
      <section class="panel staff-profile-section staff-profile-section--rep">
        <div class="panel-head">${icon('thumb_up')} Ticket reputation <span class="panel-head-badge">${rep.reviewCount || 0}</span></div>
        <div class="panel-body staff-profile-reviews">${reviewsHtml}</div>
      </section>
      <section class="panel staff-profile-section">
        <div class="panel-head">${icon('emoji_events')} Punishment leaderboard</div>
        <div class="panel-body">${lbBlock}</div>
      </section>
    </div>
    ${data.canEditIdentity ? renderStaffIdentityEditor(data) : ''}
  </div>`;
}

function renderStaffIdentityEditor(data) {
  const s = data.staff || {};
  const links = data.identityLinks || [];
  const linkRows = links.length
    ? links
        .map(
          (l) => `<tr data-link-id="${l.id}">
          <td class="mono">${escapeHtml(l.link_type)}</td>
          <td class="mono">${escapeHtml(l.link_value)}</td>
          <td>${escapeHtml(l.label || '')}</td>
          <td><button type="button" class="btn btn-ghost btn-sm btn-action identity-remove" data-link-id="${l.id}">${icon('delete')}</button></td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="4" class="muted">No extra identity links yet.</td></tr>';

  return `<section class="panel staff-profile-section staff-identity-panel">
    <div class="panel-head">${icon('link')} Identity links (owner)</div>
    <div class="panel-body">
      <p class="muted">Merge leaderboard stats across alts. Primary Minecraft/Discord fields update the staff account.</p>
      <div class="staff-identity-primary-grid">
        <label>Minecraft username<input type="text" id="identity-mc-name" value="${escapeHtml(s.minecraftUsername || '')}" placeholder="Steve" /></label>
        <label>Minecraft UUID<input type="text" id="identity-mc-uuid" value="${escapeHtml(s.minecraftUuid || '')}" placeholder="uuid" class="mono" /></label>
        <label>Discord user ID<input type="text" id="identity-discord-id" value="${escapeHtml(s.discordId || '')}" placeholder="snowflake" class="mono" /></label>
      </div>
      <div class="staff-identity-add">
        <label>Type<select id="identity-add-type">
          <option value="panel_username">Panel username</option>
          <option value="discord_id">Discord ID</option>
          <option value="minecraft_username">Minecraft username</option>
          <option value="minecraft_uuid">Minecraft UUID</option>
        </select></label>
        <label>Value<input type="text" id="identity-add-value" placeholder="alt name or ID" /></label>
        <label>Label (optional)<input type="text" id="identity-add-label" placeholder="Alt account" /></label>
        <button type="button" class="btn btn-ghost btn-sm btn-action" id="identity-add-btn">${icon('add')} Add link</button>
      </div>
      <div class="table-wrap staff-identity-table-wrap">
        <table class="data-table staff-identity-table">
          <thead><tr><th>Type</th><th>Value</th><th>Label</th><th></th></tr></thead>
          <tbody>${linkRows}</tbody>
        </table>
      </div>
      <button type="button" class="btn btn-primary btn-action" id="identity-save-btn" style="margin-top:12px">${icon('save')} Save identity</button>
      <p id="identity-save-msg" class="muted" style="margin-top:8px"></p>
    </div>
  </section>`;
}

function bindStaffIdentityEditor(data) {
  if (!data?.canEditIdentity) return;
  const staffId = data.staff?.id;
  if (!staffId) return;

  const pendingRemovals = new Set();
  const pendingAdds = [];

  const msg = () => $('#identity-save-msg');

  const rootQuery = () => $('#staff-profile-root');
  const refreshRemoveHandlers = () => {
    rootQuery()
      ?.querySelectorAll('.identity-remove')
      .forEach((btn) => {
        bindActionButton(btn, () => {
          const id = Number(btn.dataset.linkId);
          if (!id) return;
          pendingRemovals.add(id);
          btn.closest('tr')?.remove();
        });
      });
  };

  bindActionButton($('#identity-add-btn'), () => {
    const type = $('#identity-add-type')?.value;
    const value = $('#identity-add-value')?.value?.trim();
    const label = $('#identity-add-label')?.value?.trim();
    if (!type || !value) {
      if (msg()) msg().textContent = 'Type and value are required.';
      return;
    }
    pendingAdds.push({ type, value, label: label || null });
    $('#identity-add-value').value = '';
    $('#identity-add-label').value = '';
    if (msg()) msg().textContent = `Queued link (${pendingAdds.length} pending). Click Save identity.`;
  });

  refreshRemoveHandlers();

  bindActionButton($('#identity-save-btn'), async () => {
    try {
      if (msg()) msg().innerHTML = '<span class="muted">Saving…</span>';
      const body = {
        minecraftUsername: $('#identity-mc-name')?.value?.trim() || null,
        minecraftUuid: $('#identity-mc-uuid')?.value?.trim() || null,
        discordId: $('#identity-discord-id')?.value?.trim() || null,
        addLinks: pendingAdds,
        removeLinkIds: [...pendingRemovals],
      };
      await api(`/admin/users/${staffId}/identity`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      pendingRemovals.clear();
      pendingAdds.length = 0;
      await reloadStaffProfileView();
    } catch (e) {
      if (msg()) msg().innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
    }
  });
}

async function reloadStaffProfileView() {
  if (state.publicProfileUsername) return loadPublicStaffProfileView();
  return loadStaffProfileView();
}

function bindStaffProfilePageInteractions(root, data) {
  bindStaffIdentityEditor(data);
  root.querySelector('[data-staff-profile-back]')?.addEventListener('click', () => {
    state.view = 'reputation';
    render();
  });
  root.querySelector('[data-view-jump="leaderboard"]')?.addEventListener('click', () => {
    state.view = 'leaderboard';
    render();
  });
  root.querySelectorAll('[data-copy-profile-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.dataset.copyProfileUrl;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        const prev = btn.innerHTML;
        btn.innerHTML = `${icon('check')} Copied`;
        setTimeout(() => {
          btn.innerHTML = prev;
        }, 2000);
      } catch {
        window.prompt('Profile link', url);
      }
    });
  });
}

async function loadStaffProfileView() {
  const root = $('#staff-profile-root');
  if (!root) return;
  setPanelLoading(root, 'Loading profile');
  const target = state.staffProfileUsername || state.user?.username;
  const path =
    !state.staffProfileUsername || state.staffProfileUsername === state.user?.username
      ? '/staff-profile/me'
      : `/staff-profile/${encodeURIComponent(target)}`;
  try {
    const data = await api(path);
    state.staffProfileData = data;
    document.title = `${data.staff?.username || 'Staff'} — Staff profile`;
    root.innerHTML = renderStaffProfilePage(data);
    bindStaffProfilePageInteractions(root, data);
  } catch (e) {
    root.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
  }
}

async function loadPublicStaffProfileView() {
  const root = $('#staff-profile-root');
  if (!root || !state.publicProfileUsername) return;
  setPanelLoading(root, 'Loading profile');
  const username = state.publicProfileUsername;
  try {
    let data;
    if (state.token && canManageStaffIdentity()) {
      data = await api(`/staff-profile/${encodeURIComponent(username)}`);
    } else {
      data = await publicApi(`/public/staff-profile/${encodeURIComponent(username)}`);
    }
    state.staffProfileData = data;
    document.title = `${data.staff?.username || 'Staff'} — Normal Survival`;
    root.innerHTML = renderStaffProfilePage(data);
    bindStaffProfilePageInteractions(root, data);
  } catch (e) {
    root.innerHTML = `<div class="public-profile-error"><p class="error">${escapeHtml(e.message)}</p><p class="muted"><a href="/">Return home</a></p></div>`;
  }
}

async function loadReputationView() {
  const root = $('#reputation-root');
  if (!root) return;
  setPanelLoading(root, 'Loading reputation');
  try {
    const data = await api('/reputation');
    const staff = [...(data.staff || [])].sort((a, b) => {
      const ar = a.reviewCount > 0 ? Number(a.averageRating) || 0 : -1;
      const br = b.reviewCount > 0 ? Number(b.averageRating) || 0 : -1;
      if (br !== ar) return br - ar;
      return (b.reviewCount || 0) - (a.reviewCount || 0);
    });

    const withReviews = staff.filter((s) => s.reviewCount > 0);
    const totalReviews = staff.reduce((n, s) => n + (s.reviewCount || 0), 0);
    const teamAvg =
      withReviews.length > 0
        ? (
            withReviews.reduce((n, s) => n + Number(s.averageRating || 0), 0) / withReviews.length
          ).toFixed(2)
        : null;

    const cards = staff
      .map((s) => {
        const profileHref = s.profileUrl || staffProfilePath(s.username);
        const hasRating = s.reviewCount > 0 && s.averageRating != null;
        const ratingBlock = hasRating
          ? `<div class="rep-card-rating">
              ${renderStarRating(s.averageRating, { size: 'md' })}
              <span class="rep-card-avg"><strong>${s.averageRating}</strong><span class="muted"> / 5</span></span>
            </div>`
          : `<div class="rep-card-rating rep-card-rating--empty"><span class="muted">No reviews yet</span></div>`;
        return `<a class="rep-staff-card" href="${escapeHtml(profileHref)}">
          ${staffMcHeadHtml(
            {
              minecraftUuid: s.minecraftUuid,
              minecraftUsername: s.minecraftUsername,
            },
            56,
            'rep-card-head'
          )}
          <div class="rep-card-body">
            <div class="rep-card-top">
              <strong class="rep-card-name">${escapeHtml(s.username)}</strong>
              <span class="rep-card-role">${escapeHtml(s.role || 'Staff')}</span>
            </div>
            ${ratingBlock}
            <div class="rep-card-foot">
              <span>${s.reviewCount || 0} review${s.reviewCount === 1 ? '' : 's'}</span>
              <span class="rep-card-link">${icon('arrow_forward')}</span>
            </div>
          </div>
        </a>`;
      })
      .join('');

    root.innerHTML = `<p class="reputation-intro muted">Verified reviews come only from ticket openers who received a one-time link when a staff member closed their ticket. Each staff member has a public profile you can share.</p>
      <div class="reputation-summary">
        <div class="reputation-summary-card">
          <span class="muted">Staff tracked</span>
          <strong class="reputation-summary-value">${staff.length}</strong>
        </div>
        <div class="reputation-summary-card">
          <span class="muted">Total reviews</span>
          <strong class="reputation-summary-value">${totalReviews}</strong>
        </div>
        <div class="reputation-summary-card reputation-summary-card--gold">
          <span class="muted">Team average</span>
          <strong class="reputation-summary-value">${teamAvg != null ? `${teamAvg}★` : '—'}</strong>
          ${teamAvg != null ? renderStarRating(teamAvg, { size: 'sm' }) : ''}
        </div>
      </div>
      <div class="rep-staff-grid">${cards || '<p class="muted">No staff accounts yet.</p>'}</div>`;
    $('#rep-refresh')?.addEventListener('click', () => loadReputationView());
  } catch (e) {
    root.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
  }
}

async function loadTickets() {
  const filterEl = $('#ticket-filter');
  if (filterEl && !filterEl.dataset.bound) {
    filterEl.dataset.bound = '1';
    filterEl.addEventListener('change', () => {
      state.ticketStatusFilter = filterEl.value;
      loadTickets();
    });
  }
  const wantId = state.selectedTicketId ? Number(state.selectedTicketId) : null;
  try {
    try {
      const statusData = await api('/tickets/statuses');
      state.ticketStatuses = statusData.statuses || DEFAULT_TICKET_STATUSES;
    } catch {
      state.ticketStatuses = state.ticketStatuses?.length ? state.ticketStatuses : DEFAULT_TICKET_STATUSES;
    }
    populateTicketFilterOptions(filterEl, state.ticketStatuses, state.ticketStatusFilter ?? '');
    const filter = filterEl?.value ?? state.ticketStatusFilter ?? '';
    state.ticketStatusFilter = filter;
    let path = '/tickets?limit=200';
    if (filter) path += `&status=${filter}`;
    let { tickets } = await api(path);
    tickets = tickets || [];
    state.ticketListData = tickets;

    if (wantId && !tickets.some((t) => Number(t.id) === wantId)) {
      try {
        const data = await api(`/tickets/${wantId}`);
        if (data?.ticket) {
          tickets = [data.ticket, ...tickets.filter((t) => Number(t.id) !== wantId)];
        }
      } catch {
        /* ticket may have been deleted */
      }
    }

    const list = $('#ticket-list');
    const selected = wantId || state.selectedTicketId;
    list.innerHTML = renderTicketListHtml(tickets, selected);
    bindTicketListCards();
    updateTicketListSelection(selected);
    if (selected) {
      state.selectedTicketId = Number(selected);
      await openTicketDetail(state.selectedTicketId);
    }
    startTicketPolling();
  } catch (e) {
    $('#ticket-list').textContent = e.message;
  }
}

function updateTicketTimers() {
  $$('.ticket-timer').forEach((el) => {
    const opened = Number(el.dataset.opened);
    const closed = el.dataset.closed ? Number(el.dataset.closed) : null;
    const status = el.dataset.status;
    const ms = isTicketTerminalStatusUi(status) ? (closed || Date.now()) - opened : Date.now() - opened;
    el.textContent = formatDuration(ms);
  });
  const head = $('#ticket-detail-head');
  if (head?.dataset.opened) {
    const ms = isTicketTerminalStatusUi(head.dataset.status)
        ? (Number(head.dataset.closed) || Date.now()) - Number(head.dataset.opened)
        : Date.now() - Number(head.dataset.opened);
    $('#ticket-open-duration').textContent = formatDuration(ms);
  }
}

function populateTicketFilterOptions(filterEl, statuses, selectedValue = '') {
  if (!filterEl) return;
  const list = statuses?.length ? statuses : DEFAULT_TICKET_STATUSES;
  filterEl.innerHTML =
    `<option value="">All</option>` +
    list
      .map((s) => `<option value="${escapeHtml(s)}"${s === selectedValue ? ' selected' : ''}>${escapeHtml(s)}</option>`)
      .join('');
  filterEl.value = selectedValue && list.includes(selectedValue) ? selectedValue : '';
}

function ticketAiAutomationStatus(ticket, messages) {
  if (!ticket?.aiAutoReplyEnabled) return 'Automation off';
  if (isTicketTerminalStatusUi(ticket.status)) return 'Paused because the ticket is closed or resolved';
  const lastMessage = Array.isArray(messages) && messages.length ? messages[messages.length - 1] : null;
  if (!lastMessage) return 'Ready';
  const lastKey = String(lastMessage.discordMessageId || lastMessage.id || '');
  if (lastMessage.authorType === 'opener') {
    if (lastKey && ticket.lastAiReplyForMessageId === lastKey) {
      return ticket.aiAutoReplyKeepResponding ? 'Waiting for the next player message' : 'One-shot reply sent';
    }
    return 'Pending reply to latest player message';
  }
  if (ticket.aiAutoReplyKeepResponding) return 'Waiting for the next player message';
  return ticket.lastAiReplyAt ? 'One-shot reply sent' : 'Ready for the next player message';
}

async function openTicketDetail(id) {
  state.selectedTicketId = Number(id);
  updateTicketListSelection(id);
  const detail = $('#ticket-detail');
  const head = $('#ticket-detail-head');
  setPanelLoading(detail, 'Loading ticket');
  try {
    const data = await api(`/tickets/${id}`);
    state.ticketDetailData = data;
    const t = data.ticket;
    const aiAutomationStatus = ticketAiAutomationStatus(t, data.messages || []);
    head.innerHTML = `${icon('confirmation_number')} ${escapeHtml(t.ticketNumber)} — ${escapeHtml(t.openerName)}`;
    head.dataset.opened = t.openedAt;
    head.dataset.status = t.status;
    head.dataset.closed = t.closedAt || '';
    const statuses = data.statuses || DEFAULT_TICKET_STATUSES;
    const terminal = isTicketTerminalStatusUi(t.status);
    const canReply = hasPerm('tickets.reply') && !terminal;
    const canToggleAi = hasPerm('tickets.reply');
    const canManage = hasPerm('tickets.close');
    const statusOpts = statuses
      .map(
        (s) =>
          `<option value="${escapeHtml(s)}"${s === t.status ? ' selected' : ''}>${escapeHtml(s)}</option>`
      )
      .join('');
    detail.innerHTML = `<div class="ticket-detail-inner">
      <div class="ticket-detail-meta">
        <div class="ticket-share-row">${shareLinkBtnHtml({ resourceType: 'ticket', resourceId: t.id, title: 'Share entire ticket (safe view)' })}</div>
        <p><strong>Subject:</strong> ${escapeHtml(t.subject)}</p>
        <p><strong>MC:</strong> ${escapeHtml(t.openerMcName || '—')} · ${ticketStatusPill(t.status)} · <strong>Duration:</strong> <span id="ticket-open-duration">${formatDuration(t.openDurationMs)}</span></p>
        <div class="ticket-ai-toggle-row">
          <div class="ticket-ai-toggle-copy">
            <strong>${icon('smart_toy')} AI auto-response</strong>
            <span class="muted">${t.aiAutoReplyEnabled ? 'Enabled for the next opener reply' : 'Off for this ticket'}${t.aiAutoReplyKeepResponding ? ' · keep responding is on' : ' · one-shot mode'}${t.lastAiReplyAt ? ` · last AI reply ${formatTs(t.lastAiReplyAt)}` : ''}</span>
            <span class="muted">Status: ${escapeHtml(aiAutomationStatus)}</span>
          </div>
          ${canToggleAi ? `<div class="ticket-ai-toggle-actions">
            <button type="button" class="btn btn-ghost btn-sm" id="ticket-ai-toggle">${t.aiAutoReplyEnabled ? `${icon('toggle_on')} Turn off` : `${icon('toggle_off')} Turn on`}</button>
            <button type="button" class="btn btn-ghost btn-sm" id="ticket-ai-keep-toggle"${t.aiAutoReplyEnabled ? '' : ' disabled'}>${t.aiAutoReplyKeepResponding ? `${icon('repeat_on')} Keep responding on` : `${icon('repeat')} Keep responding off`}</button>
          </div>` : ''}
        </div>
        ${canManage ? `<label class="ticket-status-label">Status
          <select id="ticket-status-select" class="select-sm">${statusOpts}</select>
          <button type="button" class="btn btn-ghost btn-sm" id="ticket-status-save">Update</button>
        </label>
        ${!terminal ? `<label class="ticket-rep-opt" style="display:flex;align-items:center;gap:8px;margin-top:8px">
          <input type="checkbox" id="ticket-request-rep" checked />
          <span>Ask ticket opener to rate me when this ticket is closed or resolved</span>
        </label>` : ''}` : ''}
      </div>
      <div class="ticket-thread-scroll" id="ticket-thread-scroll">
        <div class="case-thread-messages">${data.messages.map((m) => renderTicketMessageHtml(m)).join('') || '<span class="muted">No messages yet.</span>'}</div>
      </div>
      ${canReply ? `<form class="case-reply-form ticket-compose" id="ticket-reply-form">
        <textarea id="ticket-reply" rows="3" placeholder="Reply in Discord… Enter to send, Shift+Enter for new line"></textarea>
        <div class="case-reply-toolbar">
          <label class="btn btn-ghost btn-sm case-attach-btn">
            <input type="file" id="ticket-reply-files" multiple accept="image/*,video/*,audio/*,.pdf,.txt,.zip" hidden />
            ${icon('attach_file')} Attach
          </label>
          <span class="muted case-reply-limit">Up to ${DISCORD_MAX_FILES} files, 25 MB each</span>
        </div>
        <div id="ticket-reply-files-list" class="case-reply-files-list"></div>
        <div class="ticket-action-btns">
          <button type="submit" class="btn btn-primary btn-sm" id="ticket-send">${icon('send')} Send</button>
          ${canManage && !terminal ? `<button type="button" class="btn btn-danger btn-sm" id="ticket-close">${icon('close')} Close</button>` : ''}
          ${canManage && terminal ? `<button type="button" class="btn btn-ghost btn-sm" id="ticket-reopen">${icon('refresh')} Reopen</button>` : ''}
        </div>
        <div id="ticket-msg"></div>
      </form>` : canManage && terminal ? `<div class="ticket-compose"><div class="ticket-action-btns">
          <button type="button" class="btn btn-ghost btn-sm" id="ticket-reopen">${icon('refresh')} Reopen</button>
        </div></div>` : ''}
      </div>`;
    $('#ticket-status-save')?.addEventListener('click', async () => {
      const status = $('#ticket-status-select')?.value;
      const requestStaffRep = $('#ticket-request-rep')?.checked !== false;
      try {
        await api(`/tickets/${id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status, requestStaffRep }),
        });
        openTicketDetail(id);
        loadTickets();
      } catch (e) {
        alert(e.message);
      }
    });
    $('#ticket-ai-toggle')?.addEventListener('click', async () => {
      const btn = $('#ticket-ai-toggle');
      if (btn) btn.disabled = true;
      try {
        await api(`/tickets/${id}/ai-auto-reply`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: !t.aiAutoReplyEnabled }),
        });
        openTicketDetail(id);
        loadTickets();
      } catch (err) {
        alert(err.message);
        if (btn) btn.disabled = false;
      }
    });
    $('#ticket-ai-keep-toggle')?.addEventListener('click', async () => {
      const btn = $('#ticket-ai-keep-toggle');
      if (btn) btn.disabled = true;
      try {
        await api(`/tickets/${id}/ai-auto-reply`, {
          method: 'PATCH',
          body: JSON.stringify({ keepResponding: !t.aiAutoReplyKeepResponding }),
        });
        openTicketDetail(id);
        loadTickets();
      } catch (err) {
        alert(err.message);
        if (btn) btn.disabled = false;
      }
    });
    const sendTicketReply = async (e) => {
      if (e) e.preventDefault();
      const content = $('#ticket-reply')?.value?.trim();
      const filesEl = $('#ticket-reply-files');
      let files = [];
      try {
        files = validateDiscordFiles(filesEl?.files);
      } catch (err) {
        const msgEl = $('#ticket-msg');
        if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(err.message)}</span>`;
        return;
      }
      if (!content && !files.length) return;
      const msgEl = $('#ticket-msg');
      try {
        const fd = new FormData();
        if (content) fd.append('content', content);
        for (const f of files) fd.append('files', f);
        await apiFormData(`/tickets/${id}/reply`, fd);
        openTicketDetail(id);
        loadTickets();
      } catch (err) {
        if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(err.message)}</span>`;
      }
    };
    $('#ticket-reply-form')?.addEventListener('submit', sendTicketReply);
    $('#ticket-reply')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        $('#ticket-reply-form')?.requestSubmit();
      }
    });
    $('#ticket-reply-files')?.addEventListener('change', (e) => {
      try {
        validateDiscordFiles(e.target.files);
        renderCaseReplyFileList(e.target, 'ticket-reply-files-list');
      } catch (err) {
        e.target.value = '';
        renderCaseReplyFileList(e.target, 'ticket-reply-files-list');
        const msgEl = $('#ticket-msg');
        if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(err.message)}</span>`;
      }
    });
    $('#ticket-close')?.addEventListener('click', async () => {
      const reason = prompt('Close reason?') || 'Closed from panel';
      const requestStaffRep = $('#ticket-request-rep')?.checked !== false;
      await api(`/tickets/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'closed', note: reason, requestStaffRep }),
      });
      openTicketDetail(id);
      loadTickets();
    });
    $('#ticket-reopen')?.addEventListener('click', async () => {
      await api(`/tickets/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'open' }) });
      openTicketDetail(id);
      loadTickets();
    });
    state.ticketMsgKeys = new Set();
    state.ticketMsgSince = 0;
    state.ticketFollow = true;
    for (const m of data.messages || []) {
      state.ticketMsgKeys.add(ticketMessageKey(m));
      state.ticketMsgSince = Math.max(state.ticketMsgSince, m.ts);
    }

    const thread = getTicketMessagesScrollEl();
    if (thread) {
      thread.onscroll = () => {
        state.ticketFollow = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
      };
      requestAnimationFrame(() => {
        thread.scrollTop = thread.scrollHeight;
        state.ticketFollow = true;
      });
    }
    loadTicketPlayerSidebar(t.openerMcName);
    startTicketPolling();
  } catch (e) {
    detail.textContent = e.message;
  }
}

async function loadTicketConfig() {
  const el = $('#ticket-config-body');
  try {
    const { discord, formFields } = await api('/tickets/config');
    el.innerHTML = `
      <label class="toggle-row"><input type="checkbox" id="tc-enabled" ${discord.enabled ? 'checked' : ''} /> Enable Discord tickets</label>
      <label>Category channel ID (Discord)</label>
      <input id="tc-category" value="${escapeHtml(discord.categoryId || '')}" placeholder="Category where ticket channels are created" />
      <label>Panel channel ID (button message)</label>
      <input id="tc-panel" value="${escapeHtml(discord.panelChannelId || '')}" placeholder="Channel for Open Ticket button" />
      <label>Staff Discord role ID</label>
      <input id="tc-staff-role" value="${escapeHtml(discord.staffRoleId || '')}" placeholder="Role ID — members see new ticket channels automatically" />
      <p class="muted">Assign <code>tickets.view</code>, <code>tickets.reply</code>, and <code>tickets.close</code> to panel groups for staff. Discord channel names are <code>number-username-status</code> (e.g. <code>00042-steve-open</code>). Commands in ticket channels: <code>/ticket status</code>, <code>/close</code>, <code>/reopen</code>.</p>
      <h4 style="margin:16px 0 8px">Status → Discord category</h4>
      <p class="muted" style="margin-bottom:8px">Move ticket channels when status changes (only for statuses with a category set). Also editable in Admin → Settings.</p>
      <div class="ticket-cat-map-head muted"><span>Status</span><span>Category ID or URL</span></div>
      <div id="tc-cat-map-rows">${renderTicketStatusCategoryEditor(discord.statusCategoryMap, discord.ticketStatuses)}</div>
      <h4 style="margin:16px 0 8px">Form fields (max 5)</h4>
      <div id="tc-fields">${formFields
        .map(
          (f, i) => `<div style="margin-bottom:12px;padding:12px;background:var(--surface2);border-radius:8px">
            <input data-fi="${i}" data-k="label" value="${escapeHtml(f.label)}" placeholder="Label" />
            <input data-fi="${i}" data-k="field_key" value="${escapeHtml(f.field_key)}" placeholder="Key" />
            <select data-fi="${i}" data-k="field_type"><option value="short" ${f.field_type === 'short' ? 'selected' : ''}>Short</option>
              <option value="paragraph" ${f.field_type === 'paragraph' ? 'selected' : ''}>Paragraph</option></select>
            <label><input type="checkbox" data-fi="${i}" data-k="required" ${f.required ? 'checked' : ''} /> Required</label>
          </div>`
        )
        .join('')}</div>
      <button class="btn btn-ghost btn-sm" id="tc-add-field">${icon('add')} Add field</button>
      <div style="margin-top:16px;display:flex;gap:8px">
        <button class="btn btn-primary" id="tc-save">${icon('save')} Save & post panel</button>
        <button class="btn btn-ghost" id="tc-refresh">${icon('refresh')} Refresh panel message</button>
      </div>
      <div id="tc-msg"></div>`;
    $('#tc-save')?.addEventListener('click', saveTicketConfig);
    $('#tc-refresh')?.addEventListener('click', async () => {
      await api('/tickets/panel/refresh', { method: 'POST' });
      $('#tc-msg').innerHTML = '<span style="color:var(--success)">Panel refreshed</span>';
    });
  } catch (e) {
    el.textContent = e.message;
  }
}

async function saveTicketConfig() {
  const fields = [];
  $$('#tc-fields [data-fi]').forEach((inp) => {
    const i = Number(inp.dataset.fi);
    if (!fields[i]) fields[i] = { required: false, field_type: 'short' };
    fields[i][inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : inp.value;
  });
  try {
    await api('/tickets/config', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: $('#tc-enabled').checked,
        categoryId: $('#tc-category').value.trim(),
        panelChannelId: $('#tc-panel').value.trim(),
        staffRoleId: $('#tc-staff-role')?.value?.trim() || '',
        statusCategoryMap: collectTicketStatusCategoryMapFromDom($('#tc-cat-map-rows')),
        formFields: fields.filter((f) => f?.label),
      }),
    });
    $('#tc-msg').innerHTML = '<span style="color:var(--success)">Saved</span>';
  } catch (e) {
    $('#tc-msg').innerHTML = `<span class="error">${e.message}</span>`;
  }
}

async function loadInventoryView() {
  try {
    const data = await api('/online-players');
    const list = $('#player-list');
    list.innerHTML = (data.players || [])
      .map(
        (p) =>
          `<span class="player-chip ${state.selectedPlayer === p.name ? 'selected' : ''}" data-player="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>`
      )
      .join('') || 'Empty';
    $$('.player-chip').forEach((c) =>
      c.addEventListener('click', () => {
        state.selectedPlayer = c.dataset.player;
        loadInv(c.dataset.player);
        $$('.player-chip').forEach((x) => x.classList.toggle('selected', x === c));
      })
    );
    if (state.selectedPlayer) loadInv(state.selectedPlayer);
  } catch (e) {
    $('#player-list').textContent = e.message;
  }
}

async function loadInv(name) {
  $('#inv-player').textContent = name;
  const grid = $('#inv-grid');
  grid.innerHTML = '…';
  try {
    const data = await api(`/inventory/${encodeURIComponent(name)}`);
    grid.innerHTML = (data.slots || [])
      .map((s) => {
        const label = (s.material || '').replace('minecraft:', '');
        return `<div class="inv-slot" title="${escapeHtml(s.displayName || label)}">${s.amount > 1 ? s.amount : ''}${label.slice(0, 4)}</div>`;
      })
      .join('');
  } catch (e) {
    grid.innerHTML = `<span class="error">${e.message}</span>`;
  }
}

async function loadPunishView() {
  try {
    const { actions } = await api('/punishment-actions');
    state.punishActions = actions;
    const sel = $('#punish-type');
    fillPunishTypeSelect(sel, actions);
    bindPunishDurationToggle(sel, $('#punish-dur-wrap'));
    const form = $('#punish-form');
    if (form && !form.dataset.bound) {
      form.dataset.bound = '1';
      form.addEventListener('submit', (e) => e.preventDefault());
    }
    bindActionButton($('#punish-submit'), () => {
      const type = $('#punish-type')?.value;
      const meta = getPunishActionMeta(type);
      doPunish(type, meta?.needsDuration, 'punish');
    });
    const hint = $('#punish-hint');
    if (hint) {
      hint.textContent =
        'Select a punishment type and submit. Temp actions require a duration in minutes.';
    }
  } catch (e) {
    const sel = $('#punish-type');
    if (sel) sel.innerHTML = `<option value="">${escapeHtml(e.message)}</option>`;
  }
  try {
    const hist = await api('/punishments?limit=40');
    $('#punish-history').innerHTML = renderPunishmentHistory(hist.punishments);
  } catch (e) {
    $('#punish-history').textContent = e.message;
  }
}

function showPunishmentProofModal(caseId, info = {}) {
  const existing = $('#punish-proof-modal');
  if (existing) existing.remove();
  const modal = document.createElement('div');
  modal.id = 'punish-proof-modal';
  modal.className = 'punish-proof-overlay';
  modal.innerHTML = `<div class="modal-backdrop punish-proof-backdrop">
    <div class="login-card punish-proof-card">
      <div class="punish-proof-head">
        ${icon('folder_special')}
        <div>
          <h3>Case documentation</h3>
          <p class="muted">Case #${escapeHtml(String(caseId))} · ${escapeHtml(info.type || 'punishment')} · ${escapeHtml(info.playerName || '')}</p>
        </div>
      </div>
      <p class="muted punish-proof-intro">Add proof, screenshots links, chat logs, or context for this punishment. This is stored in the completed punishments thread.</p>
      <textarea id="punish-proof-content" rows="6" placeholder="Paste evidence, links, notes…"></textarea>
      <label class="btn btn-ghost btn-sm case-attach-btn" style="margin-top:10px">
        <input type="file" id="punish-proof-files" multiple accept="image/*,video/*,audio/*,.pdf,.txt,.zip" hidden />
        ${icon('attach_file')} Attach files (Discord, max 25 MB each)
      </label>
      <div id="punish-proof-files-list" class="case-reply-files-list"></div>
      <div class="punish-proof-actions">
        <button type="button" class="btn btn-primary" id="punish-proof-save">${icon('save')} Add to case</button>
        <button type="button" class="btn btn-ghost" id="punish-proof-skip">Skip for now</button>
        <button type="button" class="btn btn-ghost" id="punish-proof-view">Open case thread</button>
      </div>
      <div id="punish-proof-msg"></div>
    </div>
  </div>`;
  document.body.appendChild(modal);
  const close = () => modal.remove();
  $('#punish-proof-skip')?.addEventListener('click', close);
  modal.querySelector('.punish-proof-backdrop')?.addEventListener('click', (e) => {
    if (e.target.classList.contains('punish-proof-backdrop')) close();
  });
  $('#punish-proof-view')?.addEventListener('click', () => {
    state.selectedCaseId = caseId;
    state.view = 'punishment-cases';
    close();
    render();
  });
  $('#punish-proof-files')?.addEventListener('change', (e) => {
    try {
      validateDiscordFiles(e.target.files);
      renderCaseReplyFileList(e.target, 'punish-proof-files-list');
    } catch (err) {
      e.target.value = '';
      renderCaseReplyFileList(e.target, 'punish-proof-files-list');
      if ($('#punish-proof-msg')) $('#punish-proof-msg').innerHTML = `<span class="error">${escapeHtml(err.message)}</span>`;
    }
  });
  $('#punish-proof-save')?.addEventListener('click', async () => {
    const content = $('#punish-proof-content')?.value?.trim();
    const filesEl = $('#punish-proof-files');
    const msg = $('#punish-proof-msg');
    let files = [];
    try {
      files = validateDiscordFiles(filesEl?.files);
    } catch (e) {
      if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      return;
    }
    if (!content && !files.length) {
      if (msg) msg.innerHTML = '<span class="error">Enter proof or attach a file</span>';
      return;
    }
    try {
      const fd = new FormData();
      if (content) fd.append('content', content);
      for (const f of files) fd.append('files', f);
      await apiFormData(`/punishment-cases/${caseId}/messages`, fd);
      if (msg) msg.innerHTML = '<span style="color:var(--success)">Saved to case thread</span>';
      setTimeout(close, 600);
    } catch (e) {
      if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
    }
  });
}

/** Reliable tap/click on iOS Safari (avoids text-selection instead of activating). */
function bindActionButton(btn, handler) {
  if (!btn || btn.dataset.actionBound) return;
  btn.dataset.actionBound = '1';
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    handler(e);
  });
}

async function doPunish(type, needsDuration, prefix = 'punish') {
  if (!type) {
    const msgEl = $(`#${prefix}-msg`);
    if (msgEl) msgEl.innerHTML = '<span class="error">Select a punishment type</span>';
    return;
  }
  const playerName = $(`#${prefix}-player`)?.value?.trim();
  const ip = prefix === 'punish' ? $(`#${prefix}-ip`)?.value?.trim() || null : null;
  const reason = $(`#${prefix}-reason`)?.value?.trim() || 'Staff action';
  const duration = $(`#${prefix}-duration`)?.value;
  const msgEl = $(`#${prefix}-msg`);
  const ipActions = ['ipban', 'ipunban'];
  if (!playerName && !ipActions.includes(type)) {
    if (msgEl) msgEl.innerHTML = '<span class="error">Enter player</span>';
    return;
  }
  if (ipActions.includes(type) && !playerName && !ip) {
    if (msgEl) msgEl.innerHTML = '<span class="error">Enter player or IP</span>';
    return;
  }
  if (needsDuration && (!duration || Number(duration) <= 0)) {
    if (msgEl) msgEl.innerHTML = '<span class="error">Duration (minutes) required</span>';
    return;
  }
  const submitBtn = prefix === 'punish' ? $('#punish-submit') : $('#chat-punish-submit');
  if (submitBtn) submitBtn.disabled = true;
  try {
    const res = await api(`/punish/${type}`, {
      method: 'POST',
      body: JSON.stringify({
        playerName: playerName || '',
        reason,
        durationMinutes: duration ? Number(duration) : null,
        ip,
      }),
    });
    if (msgEl) msgEl.innerHTML = `<span style="color:var(--success)">Punishment applied</span>`;
    const caseId = res.result?.caseId;
    if (caseId) {
      showPunishmentProofModal(caseId, { type, playerName, reason });
    }
    if (prefix === 'punish') loadPunishView();
  } catch (e) {
    if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

/** Discord avatar of the staff / thread creator (case list, not the punished player). */
function renderCaseAuthorAvatar(c, size, imgClass) {
  const author = c.authorAvatarUrl || '';
  const fallbackCls = imgClass.includes('list') ? 'case-list-avatar-fallback' : 'case-list-avatar-fallback';
  if (author) {
    return `<img class="${imgClass} case-avatar-discord" src="${escapeHtml(author)}" width="${size}" height="${size}" alt="" loading="lazy" decoding="async" />`;
  }
  return `<span class="${imgClass} ${fallbackCls}">${icon('person')}</span>`;
}

/** Punished player's Minecraft head (case thread header only). */
function renderCasePlayerHead(c, size, imgClass) {
  const mc = playerHeadUrl(c.player_uuid, c.player_name, size);
  const fallbackCls = imgClass.includes('list') ? 'case-list-avatar-fallback' : 'case-list-avatar-fallback';
  if (mc) {
    return `<img class="${imgClass}" src="${escapeHtml(mc)}" width="${size}" height="${size}" alt="" loading="lazy" decoding="async"${playerHeadImgAttrs(size)} />`;
  }
  return `<span class="${imgClass} ${fallbackCls}">${icon('person')}</span>`;
}

function renderCaseListItem(c) {
  const typeCls = punishTypeClass(c.type);
  const preview = c.reason ? String(c.reason).slice(0, 72) : '—';
  const active = state.selectedCaseId === c.id;
  const discordTag = c.discord_thread_id ? `<span class="case-discord-tag">${icon('chat')}</span>` : '';
  const status = c.status || 'open';
  return `<button type="button" class="case-list-item${active ? ' active' : ''}" data-case-id="${c.id}">
    ${renderCaseAuthorAvatar(c, 40, 'case-list-avatar')}
    <span class="case-list-meta">
      <span class="case-list-top">
        <strong>${escapeHtml(c.player_name || '—')}</strong>
        <span class="punish-type-badge ${typeCls}">${escapeHtml(String(c.type || '').toUpperCase())}</span>
        <span class="case-status-pill status-${escapeHtml(status)}">${escapeHtml(status)}</span>
        ${discordTag}
      </span>
      <span class="case-list-preview muted">${escapeHtml(preview)}</span>
      <span class="case-list-foot muted">${escapeHtml(c.staff_username || '—')} · ${formatTs(c.created_at)} · ${c.message_count || 0} msg</span>
    </span>
  </button>`;
}

function isCaseAttachmentImage(a, url) {
  return (
    (a.contentType && a.contentType.startsWith('image/')) ||
    /\.(png|jpe?g|gif|webp|bmp)(\?|$)/i.test(url) ||
    /\.(png|jpe?g|gif|webp|bmp)$/i.test(a.name || '')
  );
}

function isCaseAttachmentVideo(a, url) {
  return (
    (a.contentType && a.contentType.startsWith('video/')) ||
    /\.(mp4|webm|mov|m4v|ogg)(\?|$)/i.test(url) ||
    /\.(mp4|webm|mov|m4v|ogg)$/i.test(a.name || '')
  );
}

function renderCaseAttachments(attachments) {
  if (!attachments?.length) return '';
  return `<div class="case-attachments">${attachments
    .map((a) => {
      const url = a.proxyUrl || a.url;
      if (!url) return '';
      const label = escapeHtml(a.name || 'attachment');
      if (isCaseAttachmentImage(a, url)) {
        return `<button type="button" class="case-attach-img-btn" data-image-url="${escapeHtml(url)}" data-image-alt="${label}" title="View image">
          <img src="${escapeHtml(url)}" alt="${label}" loading="lazy" decoding="async" />
        </button>`;
      }
      if (isCaseAttachmentVideo(a, url)) {
        return `<div class="case-attach-video-wrap">
          <video class="case-attach-video" src="${escapeHtml(url)}" controls playsinline preload="metadata" title="${label}">
            <a href="${escapeHtml(url)}" target="_blank" rel="noopener">Download video</a>
          </video>
          <span class="case-attach-video-label muted">${label}</span>
        </div>`;
      }
      return `<a class="case-attach-file" href="${escapeHtml(url)}" target="_blank" rel="noopener">${icon('attach_file')} ${label}</a>`;
    })
    .join('')}</div>`;
}

function renderCaseMessage(m) {
  const msgType = m.messageType || m.message_type;
  const author = m.authorUsername || m.author_username;
  const isSystem = msgType === 'system' || author === 'system';
  const ts = m.createdAt ?? m.created_at;
  const avatarUrl = m.avatarUrl;
  const attachments = m.attachments || [];
  const avatar = isSystem
    ? `<span class="case-msg-avatar system">${icon('gavel')}</span>`
    : avatarUrl
      ? `<img class="case-msg-avatar" src="${escapeHtml(avatarUrl)}" width="36" height="36" alt="" />`
      : `<span class="case-msg-avatar">${icon('badge')}</span>`;
  const rawContent = String(m.content || '');
  const hideAttachPlaceholder = attachments.length && /^\[\d+ attachment\(s\)\]$/.test(rawContent.trim());
  const body = isSystem
    ? mcTextToHtml(rawContent.replace(/\*\*/g, ''))
    : hideAttachPlaceholder
      ? ''
      : escapeHtml(rawContent);
  const roleBadge = !isSystem ? renderCaseRoleBadge(m) : '';
  return `<article class="case-message${isSystem ? ' system' : ''}${msgType === 'discord' ? ' discord' : ''}">
    ${avatar}
    <div class="case-message-body">
      <header class="case-message-head">
        <strong>${escapeHtml(isSystem ? 'Moderation system' : author || 'Staff')}</strong>
        ${roleBadge}
        <time class="muted">${formatTs(ts)}</time>
        ${m.id && state.selectedCaseId ? shareLinkBtnHtml({ resourceType: 'punishment_case_message', resourceId: state.selectedCaseId, messageId: m.id, compact: true }) : ''}
      </header>
      ${body ? `<div class="case-message-content${isSystem ? ' mc-font' : ''}">${body}</div>` : ''}
      ${renderCaseAttachments(attachments)}
    </div>
  </article>`;
}

function renderCaseTypeSelect(c, punishTypes) {
  const current = String(c.type || 'unknown').toLowerCase();
  const types = [...new Set([...(punishTypes || []), current])];
  const canChange = types.length > 1;
  const opts = types
    .map((t) => `<option value="${escapeHtml(t)}"${t === current ? ' selected' : ''}>${escapeHtml(t)}</option>`)
    .join('');
  const hint =
    types.length <= 1
      ? '<span class="muted case-tag-map-hint">Map types in Settings → forum tags</span>'
      : '';
  return `<label class="case-type-label">Type
    <select id="case-type-select" class="select-sm"${canChange ? '' : ' disabled'}>${opts}</select>
    <button type="button" class="btn btn-ghost btn-sm" id="case-type-save"${canChange ? '' : ' disabled'}>Update</button>
    ${hint}
  </label>`;
}

function renderCaseStatusSelect(c, statuses) {
  const current = String(c.status || 'unknown').toLowerCase();
  const list = [...new Set([...(statuses || []), current])];
  const canChange = list.length > 1;
  const opts = list
    .map((s) => `<option value="${escapeHtml(s)}"${s === current ? ' selected' : ''}>${escapeHtml(s)}</option>`)
    .join('');
  const hint =
    list.length <= 1
      ? '<span class="muted case-tag-map-hint">Map statuses in Settings → forum tags</span>'
      : '';
  const deleteBtns = [
    hasPerm('punish.case.delete')
      ? `<button type="button" class="btn btn-ghost btn-sm btn-danger-text" id="case-delete-btn" title="Delete case and Discord thread">${icon('delete')} Delete case</button>`
      : '',
    c.discord_thread_id && (hasPerm('punish.case.delete.force') || hasPerm('punish.case.delete'))
      ? `<button type="button" class="btn btn-ghost btn-sm btn-danger-text" id="case-force-delete-btn" title="Remove from panel only — does not delete the Discord thread">Force delete</button>`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `<label class="case-status-label">Status
    <select id="case-status-select" class="select-sm"${canChange ? '' : ' disabled'}>${opts}</select>
    <button type="button" class="btn btn-ghost btn-sm" id="case-status-save"${canChange ? '' : ' disabled'}>Update</button>
    ${hint}
  </label>
  ${deleteBtns}`;
}

function renderCaseThread(data) {
  const c = data.case;
  const headEl = renderCasePlayerHead(c, 48, 'case-thread-player-head');
  const msgs = (data.messages || []).map(renderCaseMessage).join('');
  const discordLink = c.discord_thread_id
    ? `<span class="case-discord-linked muted">${icon('link')} Linked to Discord thread</span>`
    : `<span class="muted">Not linked to Discord</span>`;
  return `<div class="case-thread-header">
    ${headEl}
    <div class="case-thread-header-main">
      <h3 class="case-thread-title">${escapeHtml(c.player_name || '—')}</h3>
      <p class="muted case-thread-sub">
        <span class="punish-type-badge ${punishTypeClass(c.type)}">${escapeHtml(String(c.type || '').toUpperCase())}</span>
        Case #${c.id} · ${escapeHtml(c.staff_username || '—')} · ${discordLink}
      </p>
      <p class="case-thread-reason">${escapeHtml(c.reason || '—')}</p>
      <div class="case-thread-controls">${shareLinkBtnHtml({ resourceType: 'punishment_case', resourceId: c.id, title: 'Share case (safe view)' })} ${renderCaseTypeSelect(c, data.punishTypes)} ${renderCaseStatusSelect(c, data.statuses)}</div>
    </div>
  </div>
  <div class="case-thread-scroll" id="case-thread-scroll">
    <div class="case-thread-messages">${msgs || '<span class="muted">No messages yet.</span>'}</div>
  </div>
  <form class="case-reply-form" id="case-reply-form">
    <textarea id="case-reply-content" rows="2" placeholder="Message… Enter to send, Shift+Enter for new line"></textarea>
    <div class="case-reply-toolbar">
      <label class="btn btn-ghost btn-sm case-attach-btn">
        <input type="file" id="case-reply-files" multiple accept="image/*,video/*,audio/*,.pdf,.txt,.zip,.rar,.7z,.doc,.docx" hidden />
        ${icon('attach_file')} Attach files
      </label>
      <span class="muted case-reply-limit">Up to ${DISCORD_MAX_FILES} files, 25 MB each · uploaded to Discord</span>
    </div>
    <div id="case-reply-files-list" class="case-reply-files-list"></div>
    <button type="submit" class="btn btn-primary btn-sm" id="case-reply-submit">${icon('send')} Send message</button>
    <div id="case-reply-msg" class="case-reply-msg"></div>
  </form>`;
}

function destroyWorldMap(root) {
  if (!root) return;
  if (root._worldSearchTimer) {
    clearTimeout(root._worldSearchTimer);
    root._worldSearchTimer = null;
  }
  if (root._worldSearchOutside) {
    document.removeEventListener('click', root._worldSearchOutside);
    root._worldSearchOutside = null;
  }
  if (root._worldMapApi) {
    root._worldMapApi.destroy();
    root._worldMapApi = null;
  }
  if (root._worldResize) {
    window.removeEventListener('resize', root._worldResize);
    root._worldResize = null;
  }
}

function renderWorldPage(data) {
  const s = data.stats || {};
  const countries = data.countries || [];
  const topCountry = countries[0];
  const showNames = data.canViewPlayerNames !== false;
  const countryRows = countries
    .map(
      (c, i) => `<tr class="world-country-row" data-code="${escapeHtml(c.code || '')}" tabindex="0">
        <td class="world-rank">${i + 1}</td>
        <td class="world-country-name"><span class="world-flag">${c.flag}</span> ${escapeHtml(c.name)}</td>
        <td class="world-joins"><strong>${c.joins ?? 0}</strong></td>
        <td class="world-players muted">${c.players ?? 0}</td>
        <td class="world-percent muted">${c.percent}%</td>
      </tr>`
    )
    .join('');

  const recentRows = (data.recentJoins || [])
    .map(
      (j) => `<tr>
        <td>${showNames && j.username ? escapeHtml(j.username) : '<span class="muted">Hidden</span>'}</td>
        <td>${j.country ? `${escapeHtml(j.country)}` : '<span class="muted">—</span>'}</td>
        <td class="muted">${j.city ? escapeHtml(j.city) : '—'}</td>
        <td class="muted">${formatTs(j.joinedAt)}</td>
      </tr>`
    )
    .join('');

  const playerList = (code) => {
    const c = countries.find((x) => (x.code || '') === code || x.name === code);
    if (!c) return '<div class="panel-body"><p class="muted">Select a country to see recent joins.</p></div>';
    const samples = c.samplePlayers || [];
    const chips = showNames
      ? `<ul class="world-player-chips">${samples
          .map(
            (p) =>
              `<li><button type="button" class="world-player-chip" data-player="${escapeHtml(p.username)}">${escapeHtml(p.username)}</button>${p.city ? `<span class="muted"> · ${escapeHtml(p.city)}</span>` : ''}</li>`
          )
          .join('')}</ul>`
      : `<p class="muted">Player names hidden — ${c.players ?? 0} unique player${(c.players ?? 0) === 1 ? '' : 's'} in this region.</p>`;
    return `<div class="panel-body world-country-detail">
      <h4>${c.flag} ${escapeHtml(c.name)}</h4>
      <p class="muted">${c.joins ?? 0} join${(c.joins ?? 0) === 1 ? '' : 's'} · ${c.players ?? 0} unique player${(c.players ?? 0) === 1 ? '' : 's'} · ${c.percent}% of mapped joins</p>
      ${chips}
      ${showNames && (c.joins ?? 0) > samples.length ? `<p class="muted world-more-note">Showing ${samples.length} of ${c.joins} recent joins from this country.</p>` : ''}
    </div>`;
  };

  const geocodeNote =
    s.pendingGeoLookups > 0
      ? `<p class="world-geocode-note">Still resolving <strong>${s.pendingGeoLookups}</strong> unique join IP${s.pendingGeoLookups === 1 ? '' : 's'}. Use refresh or geocode to fill in more dots.</p>`
      : '';

  const servers = data.servers || [];
  const activeServer = data.serverFilter || state.worldServerFilter || 'all';
  const serverLabel =
    activeServer === 'all'
      ? 'All servers'
      : escapeHtml(servers.find((x) => x.id === activeServer)?.name || activeServer);
  const serverOptions = `<option value="" ${activeServer === 'all' ? 'selected' : ''}>All servers (deduped)</option>${servers
    .map(
      (s) =>
        `<option value="${escapeHtml(s.id)}" ${activeServer === s.id ? 'selected' : ''}>${escapeHtml(s.name)} (${s.joins})</option>`
    )
    .join('')}`;
  const dedupeNote =
    activeServer === 'all' && (s.dedupedRemoved ?? 0) > 0
      ? `<p class="muted world-dedupe-note">Filtered ${s.dedupedRemoved} duplicate proxy/backend join${s.dedupedRemoved === 1 ? '' : 's'} (same player within 10s).</p>`
      : '';

  return `<div class="world-inner">
    <header class="panel world-intro">
      <div>
        <h2 class="world-title">${icon('public')} Player world</h2>
        <p class="muted">Interactive map of logged joins for <strong>${serverLabel}</strong>. Scroll to zoom, drag to pan, hover dots for city details.</p>
        ${dedupeNote}
        ${geocodeNote}
      </div>
      <div class="world-intro-actions">
        <label class="world-server-filter-label">
          <span class="muted">Server</span>
          <select id="world-server-filter" class="select-sm world-server-filter" title="Filter joins by server">${serverOptions}</select>
        </label>
        <button type="button" class="btn btn-ghost btn-sm" id="world-geocode" ${s.pendingGeoLookups ? '' : 'disabled'}>${icon('travel_explore')} Geocode pending</button>
        <button type="button" class="btn btn-ghost btn-sm" id="world-refresh">${icon('refresh')} Refresh map</button>
      </div>
    </header>
    <div class="world-stats-grid">
      <div class="world-stat-tile"><span class="world-stat-n">${s.totalJoins ?? 0}</span><span class="muted">Total joins logged</span></div>
      <div class="world-stat-tile accent"><span class="world-stat-n">${s.mappedJoins ?? 0}</span><span class="muted">Joins on map</span></div>
      <div class="world-stat-tile"><span class="world-stat-n">${s.uniquePlayers ?? 0}</span><span class="muted">Unique players</span></div>
      <div class="world-stat-tile"><span class="world-stat-n">${s.countries ?? 0}</span><span class="muted">Countries</span></div>
      <div class="world-stat-tile"><span class="world-stat-n">${topCountry ? `${topCountry.flag} ${escapeHtml(topCountry.name)}` : '—'}</span><span class="muted">Top region</span></div>
      <div class="world-stat-tile"><span class="world-stat-n">${s.privateOrUnknown ?? 0}</span><span class="muted">Private / pending IP</span></div>
      ${s.pendingGeoLookups ? `<div class="world-stat-tile warn"><span class="world-stat-n">${s.pendingGeoLookups}</span><span class="muted">IPs awaiting geocode</span></div>` : ''}
    </div>
    <div class="world-layout">
      <div class="world-main">
        <div class="panel world-map-panel">
          <div class="panel-head">${icon('map')} Join heat map</div>
          <div class="panel-body world-map-wrap">
            <div class="world-map-search-bar">
              <label class="world-map-search-label" for="world-player-search">
                ${icon('search')}
                <input
                  type="search"
                  id="world-player-search"
                  class="input-sm world-player-search"
                  placeholder="${showNames ? 'Search username…' : 'Player names hidden'}"
                  value="${escapeHtml(state.worldSearchQuery || '')}"
                  autocomplete="off"
                  ${showNames ? '' : 'disabled'}
                />
              </label>
              <div id="world-search-results" class="world-search-results hidden" role="listbox" aria-label="Player search results"></div>
            </div>
            <div id="world-map-leaflet" class="world-map-leaflet" aria-label="Interactive join map"></div>
            <div class="world-map-controls">
              <button type="button" class="world-map-ctrl" id="world-map-reset" title="Reset view">${icon('public')}</button>
              <button type="button" class="world-map-ctrl active" id="world-map-heat-toggle" title="Toggle heat layer" aria-pressed="true">${icon('local_fire_department')}</button>
            </div>
            <div id="world-map-hover-card" class="world-map-hover-card hidden" aria-live="polite"></div>
            <p class="world-map-hint muted">Search players · scroll · zoom · drag · hover markers · click to zoom in</p>
          </div>
        </div>
        <div class="world-under-map">
          <div class="panel world-detail-panel" id="world-country-detail">${playerList(topCountry?.code || topCountry?.name)}</div>
          <div class="panel world-recent-panel">
            <div class="panel-head">${icon('schedule')} Recent joins</div>
            <div class="panel-body world-recent-wrap">
              <table class="data-table world-recent-table">
                <thead><tr><th>Player</th><th>Country</th><th>City</th><th>When</th></tr></thead>
                <tbody>${recentRows || '<tr><td colspan="4" class="muted">No join records.</td></tr>'}</tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
      <aside class="world-side">
        <div class="panel world-countries-panel">
          <div class="panel-head">${icon('flag')} Countries</div>
          <div class="panel-body world-countries-body">
            <table class="data-table world-countries-table">
              <thead><tr><th>#</th><th>Country</th><th>Joins</th><th>Players</th><th>%</th></tr></thead>
              <tbody>${countryRows || '<tr><td colspan="5" class="muted">No geolocated joins yet.</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      </aside>
    </div>
  </div>`;
}

function bindWorldPage(root, data) {
  destroyWorldMap(root);
  const showNames = data.canViewPlayerNames !== false;

  const mapEl = root.querySelector('#world-map-leaflet');
  import('./worldMapLeaflet.js').then(({ initWorldLeafletMap }) => {
    if (!root.isConnected || !mapEl) return;
    root._worldMapApi = initWorldLeafletMap(mapEl, data, {
      onPlayerClick: showNames
        ? (name) => {
            state.view = 'player-lookup';
            state.selectedPlayer = name;
            render();
          }
        : undefined,
    });
    if (root._worldPendingFly) {
      const { lat, lon, zoom } = root._worldPendingFly;
      root._worldMapApi.flyTo(lat, lon, zoom);
      root._worldPendingFly = null;
    }
    if (root._worldPendingSearchHighlight) {
      root._worldMapApi.highlightSearch(root._worldPendingSearchHighlight);
      root._worldPendingSearchHighlight = null;
    }
  });

  root._worldResize = () => {
    const el = root.querySelector('#world-map-leaflet');
    if (el?._leafletMap) setTimeout(() => el._leafletMap.invalidateSize(), 80);
  };
  window.addEventListener('resize', root._worldResize);

  root.querySelector('#world-refresh')?.addEventListener('click', () => loadWorldView(false));
  root.querySelector('#world-geocode')?.addEventListener('click', () => loadWorldView(true));
  root.querySelector('#world-server-filter')?.addEventListener('change', (e) => {
    state.worldServerFilter = e.target.value;
    worldMapClientCache = null;
    worldMapClientCacheServer = null;
    loadWorldView(false);
  });

  const detailEl = root.querySelector('#world-country-detail');
  const countries = data.countries || [];
  root.querySelectorAll('.world-country-row').forEach((row) => {
    const show = () => {
      const code = row.dataset.code;
      const c = countries.find((x) => (x.code || '') === code) || countries.find((x) => x.name === code);
      if (!c || !detailEl) return;
      const chips = showNames
        ? `<ul class="world-player-chips">${(c.samplePlayers || [])
            .map(
              (p) =>
                `<li><button type="button" class="world-player-chip" data-player="${escapeHtml(p.username)}">${escapeHtml(p.username)}</button>${p.city ? `<span class="muted"> · ${escapeHtml(p.city)}</span>` : ''}</li>`
            )
            .join('')}</ul>`
        : `<p class="muted">Player names hidden — ${c.players ?? 0} unique players in this region.</p>`;
      detailEl.innerHTML = `<div class="panel-body world-country-detail">
        <h4>${c.flag} ${escapeHtml(c.name)}</h4>
        <p class="muted">${c.joins ?? 0} joins · ${c.players ?? 0} unique players · ${c.percent}% of mapped joins</p>
        ${chips}
      </div>`;
      if (showNames) bindWorldPlayerChips(detailEl);
      root.querySelectorAll('.world-country-row').forEach((r) => r.classList.toggle('active', r === row));
      if (c.lat != null && c.lon != null) {
        if (root._worldMapApi?.flyTo) root._worldMapApi.flyTo(c.lat, c.lon, 5);
        else root._worldPendingFly = { lat: c.lat, lon: c.lon, zoom: 5 };
      }
    };
    row.addEventListener('click', show);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        show();
      }
    });
  });
  if (countries[0]) root.querySelector('.world-country-row')?.classList.add('active');
  if (showNames) bindWorldPlayerChips(root);
  if (showNames) bindWorldSearch(root);
}

function worldMapSearchUrl(q) {
  const params = new URLSearchParams({ q: String(q || '').trim() });
  const server = String(state.worldServerFilter || '').trim();
  if (server) params.set('server', server);
  return `/players/world-map/search?${params.toString()}`;
}

function bindWorldSearch(root) {
  const input = root.querySelector('#world-player-search');
  const resultsEl = root.querySelector('#world-search-results');
  if (!input || !resultsEl) return;

  const hideResults = () => resultsEl.classList.add('hidden');
  const showResults = () => resultsEl.classList.remove('hidden');

  const highlightResult = (r) => {
    const lat = Number(r.lat);
    const lon = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const label = r.username || undefined;
    if (root._worldMapApi?.highlightSearch) {
      root._worldMapApi.highlightSearch({ lat, lon, label });
    } else {
      root._worldPendingSearchHighlight = { lat, lon, label };
      root._worldPendingFly = { lat, lon, zoom: 13 };
    }
  };

  const renderResults = (items, query) => {
    if (!items.length) {
      resultsEl.innerHTML = `<p class="world-search-empty muted">No players matching “${escapeHtml(query)}”</p>`;
      showResults();
      return;
    }
    resultsEl.innerHTML = items
      .map((r) => {
        const loc = [r.city, r.region, r.country].filter(Boolean).join(', ') || 'Unknown location';
        const joins = r.joinCount ?? 1;
        const meta = `${loc} · ${joins} join${joins === 1 ? '' : 's'}${r.joinedAt ? ` · ${formatTs(r.joinedAt)}` : ''}`;
        return `<button type="button" class="world-search-result" role="option" data-lat="${r.lat}" data-lon="${r.lon}" data-player="${escapeHtml(r.username || '')}">
          <span class="world-search-result-body">
            <span class="world-search-result-name">${escapeHtml(r.username || 'Unknown')}</span>
            <span class="world-search-result-meta muted">${escapeHtml(meta)}</span>
          </span>
          <span class="world-search-result-open" title="Open player lookup">${icon('manage_search')}</span>
        </button>`;
      })
      .join('');
    showResults();
  };

  const runSearch = async (query) => {
    const q = String(query || '').trim();
    state.worldSearchQuery = q;
    if (q.length < 2) {
      hideResults();
      resultsEl.innerHTML = '';
      root._worldMapApi?.clearSearchHighlight?.();
      return;
    }
    try {
      const data = await api(worldMapSearchUrl(q));
      if (!root.isConnected || input.value.trim() !== q) return;
      renderResults(data.results || [], q);
    } catch (e) {
      if (!root.isConnected) return;
      resultsEl.innerHTML = `<p class="world-search-empty error">${escapeHtml(e.message)}</p>`;
      showResults();
    }
  };

  const scheduleSearch = (query) => {
    if (root._worldSearchTimer) clearTimeout(root._worldSearchTimer);
    root._worldSearchTimer = setTimeout(() => runSearch(query), 300);
  };

  input.addEventListener('input', (e) => scheduleSearch(e.target.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideResults();
      root._worldMapApi?.clearSearchHighlight?.();
    }
  });

  resultsEl.addEventListener('click', (e) => {
    const openBtn = e.target.closest('.world-search-result-open');
    const row = e.target.closest('.world-search-result');
    if (!row) return;

    if (openBtn) {
      e.stopPropagation();
      const name = row.dataset.player;
      if (!name) return;
      state.view = 'player-lookup';
      state.selectedPlayer = name;
      render();
      return;
    }

    highlightResult({
      lat: row.dataset.lat,
      lon: row.dataset.lon,
      username: row.dataset.player,
    });
    if (row.dataset.player) {
      input.value = row.dataset.player;
      state.worldSearchQuery = row.dataset.player;
    }
    hideResults();
  });

  if ((state.worldSearchQuery || '').length >= 2) {
    scheduleSearch(state.worldSearchQuery);
  }

  root._worldSearchOutside = (e) => {
    if (!root.isConnected) {
      document.removeEventListener('click', root._worldSearchOutside);
      return;
    }
    if (e.target.closest('.world-map-search-bar')) return;
    hideResults();
  };
  document.addEventListener('click', root._worldSearchOutside);
}

function bindWorldPlayerChips(scope) {
  scope.querySelectorAll('.world-player-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.player;
      if (!name) return;
      state.view = 'player-lookup';
      state.selectedPlayer = name;
      render();
    });
  });
}

let worldMapClientCache = null;
let worldMapClientCacheServer = null;

function worldMapServerQuery() {
  const f = String(state.worldServerFilter || '').trim();
  return f ? `?server=${encodeURIComponent(f)}` : '';
}

function worldMapCacheServerKey() {
  return state.worldServerFilter || 'all';
}

async function geocodeWorldJoinIps(root, { aggressive = false } = {}) {
  let remaining = 1;
  let loops = 0;
  const maxLoops = aggressive ? 40 : 8;
  while (remaining > 0 && loops < maxLoops) {
    setPanelLoading(root, `Geocoding join locations… batch ${loops + 1}`);
    const result = await api('/players/world-map/geocode', {
      method: 'POST',
      body: JSON.stringify({ limit: aggressive ? 100 : 60 }),
    });
    remaining = result.remaining ?? 0;
    loops++;
    if (!result.processed) break;
  }
  return remaining;
}

async function loadWorldView(runGeocode = false) {
  const root = $('#world-root');
  if (!root) return;
  destroyWorldMap(root);

  const cacheKey = worldMapCacheServerKey();
  if (!runGeocode && worldMapClientCache && worldMapClientCacheServer === cacheKey) {
    root.innerHTML = renderWorldPage(worldMapClientCache);
    bindWorldPage(root, worldMapClientCache);
  } else {
    if (runGeocode) {
      worldMapClientCache = null;
      worldMapClientCacheServer = null;
    }
    setPanelLoading(root, runGeocode ? 'Geocoding pending IPs…' : 'Loading world map…');
  }

  try {
    if (runGeocode) {
      await geocodeWorldJoinIps(root, { aggressive: true });
    }
    const data = await api(`/players/world-map${worldMapServerQuery()}`);
    if (data.serverFilter === 'all') state.worldServerFilter = '';
    else if (data.serverFilter) state.worldServerFilter = data.serverFilter;
    worldMapClientCache = data;
    worldMapClientCacheServer = worldMapCacheServerKey();
    root.innerHTML = renderWorldPage(data);
    bindWorldPage(root, data);
  } catch (e) {
    if (!worldMapClientCache) {
      root.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
    }
  }
}

function leaderboardAvatarHtml(row, size = 80, cls = 'leaderboard-avatar') {
  if (row.avatarUrl) {
    return `<img class="${cls}" src="${escapeHtml(row.avatarUrl)}" width="${size}" height="${size}" alt="" loading="lazy" />`;
  }
  return `<span class="${cls} leaderboard-avatar-fallback">${icon('person')}</span>`;
}

function renderLeaderboardPodiumCard(row, medal, place) {
  if (!row) {
    return `<div class="leaderboard-podium-slot empty medal-${medal}"><span class="leaderboard-medal">${place}</span></div>`;
  }
  const medalLabel = medal === 'gold' ? 'Gold' : medal === 'silver' ? 'Silver' : 'Bronze';
  return `<div class="leaderboard-podium-slot medal-${medal}">
    <span class="leaderboard-medal" title="${medalLabel}">#${place}</span>
    ${leaderboardAvatarHtml(row, medal === 'gold' ? 96 : 72)}
    <button type="button" class="btn-link leaderboard-name-link" data-staff-profile="${escapeHtml(row.username)}">${escapeHtml(row.username)}</button>
    <span class="leaderboard-stat-n">${row.count}</span>
    <span class="muted leaderboard-stat-label">punishments</span>
    <span class="leaderboard-score" title="Activity score">${row.score} pts</span>
    <span class="muted leaderboard-meta">${row.velocity}/day · ${row.spanDays}d span</span>
  </div>`;
}

function renderLeaderboardPage(data) {
  const leaders = data.leaders || [];
  const top3 = leaders.slice(0, 3);
  const podium = `
    <div class="leaderboard-podium">
      ${renderLeaderboardPodiumCard(top3[1], 'silver', 2)}
      ${renderLeaderboardPodiumCard(top3[0], 'gold', 1)}
      ${renderLeaderboardPodiumCard(top3[2], 'bronze', 3)}
    </div>`;

  const restRows = leaders
    .slice(3)
    .map(
      (r) => `<tr>
        <td class="lb-rank">${r.rank}</td>
        <td class="lb-staff">
          <div class="leaderboard-row-staff">
            ${leaderboardAvatarHtml(r, 40, 'leaderboard-avatar-sm')}
            <button type="button" class="btn-link staff-profile-link" data-staff-profile="${escapeHtml(r.username)}"><strong>${escapeHtml(r.username)}</strong></button>
          </div>
        </td>
        <td class="lb-num">${r.count}</td>
        <td class="lb-num">${r.velocity}</td>
        <td class="lb-num">${r.spanDays}</td>
        <td class="lb-score"><strong>${r.score}</strong></td>
        <td class="lb-date muted">${formatTs(r.firstAt)}</td>
        <td class="lb-date muted">${formatTs(r.lastAt)}</td>
      </tr>`
    )
    .join('');

  const restTable = leaders.length > 3
    ? `<div class="panel leaderboard-rankings-panel">
        <div class="panel-head">${icon('leaderboard')} Full rankings <span class="muted" style="font-weight:400;font-size:0.85rem">(${leaders.length - 3} more)</span></div>
        <div class="leaderboard-rankings-scroll">
          <table class="leaderboard-rankings-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Staff</th>
                <th>Cases</th>
                <th>/ day</th>
                <th>Span (d)</th>
                <th>Score</th>
                <th>First</th>
                <th>Last</th>
              </tr>
            </thead>
            <tbody>${restRows}</tbody>
          </table>
        </div>
      </div>`
    : leaders.length
      ? ''
      : '';

  const empty = !leaders.length
    ? `<p class="muted leaderboard-empty">No completed punishment cases yet. Rankings appear when staff complete punishments.</p>`
    : '';

  return `<div class="leaderboard-inner">
    <header class="panel leaderboard-intro">
      <div class="panel-body">
        <h2 class="leaderboard-title">${icon('emoji_events')} Punishment leaderboard</h2>
        <p class="muted">Rankings from <strong>${data.totalCases || 0}</strong> completed punishment cases across <strong>${data.staffCount || 0}</strong> staff.</p>
        <p class="muted leaderboard-formula">Activity score = cases² ÷ active days (time between first and last case, minimum 1 day). More cases in a shorter window ranks higher than the same count spread over months.</p>
      </div>
    </header>
    ${empty || podium}
    ${restTable}
  </div>`;
}

async function loadLeaderboardView() {
  const root = $('#leaderboard-root');
  if (!root) return;
  setPanelLoading(root, 'Loading leaderboard');
  try {
    const data = await api('/punishment-leaderboard');
    state.leaderboardData = data;
    root.innerHTML = renderLeaderboardPage(data);
    root.querySelectorAll('[data-staff-profile]').forEach((btn) => {
      btn.addEventListener('click', () => openStaffProfile(btn.dataset.staffProfile));
    });
  } catch (e) {
    root.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
  }
}

async function loadPunishmentCasesView() {
  const listEl = $('#case-list');
  const threadEl = $('#case-thread');
  const search = $('#case-search');
  const wantId = state.selectedCaseId ? Number(state.selectedCaseId) : null;
  try {
    const q = search?.value?.trim();
    const path = q ? `/punishment-cases?player=${encodeURIComponent(q)}&limit=100` : '/punishment-cases?limit=100';
    const data = await api(path);
    let cases = data.cases || [];
    state.caseListData = cases;

    if (wantId && !cases.some((c) => Number(c.id) === wantId)) {
      try {
        const one = await api(`/punishment-cases/${wantId}`);
        if (one?.case) {
          cases = [one.case, ...cases.filter((c) => Number(c.id) !== wantId)];
        }
      } catch {
        /* case may have been deleted */
      }
    }

    if (!cases.length) {
      if (wantId) {
        try {
          await loadCaseDetail(wantId);
          listEl.innerHTML = '<span class="muted">Opened case by ID (not in the recent list).</span>';
          threadEl.innerHTML = threadEl.innerHTML || '';
          return;
        } catch (e) {
          listEl.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
          return;
        }
      }
      listEl.innerHTML = '<span class="muted">No completed punishment cases yet.</span>';
      threadEl.innerHTML = '<span class="muted">Cases appear from panel punishments or when a Discord forum channel is configured in Settings → Discord punishment forum.</span>';
      return;
    }

    state.selectedCaseId =
      wantId && cases.some((c) => Number(c.id) === wantId) ? wantId : cases[0].id;

    listEl.innerHTML = cases.map(renderCaseListItem).join('');
    bindCaseListClicks();
    await loadCaseDetail(state.selectedCaseId);
    if (search && !search.dataset.bound) {
      search.dataset.bound = '1';
      let t;
      search.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(() => loadPunishmentCasesView(), 300);
      });
    }
  } catch (e) {
    listEl.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

function caseMessageKey(m) {
  return String(m.id ?? m.discordMessageId ?? `${m.createdAt}|${m.authorUsername}|${m.content}`);
}

function getCaseMessagesScrollEl() {
  return $('#case-thread-scroll') || $('#case-thread');
}

function isCaseScrollNearBottom(el, threshold = 72) {
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
}

function scrollCaseMessagesToBottom(force = false) {
  const scrollEl = getCaseMessagesScrollEl();
  if (!scrollEl) return;
  if (force || state.caseFollowMessages) {
    scrollEl.scrollTop = scrollEl.scrollHeight;
  }
}

function bindCaseMessagesScroll() {
  const scrollEl = getCaseMessagesScrollEl();
  if (!scrollEl || scrollEl.dataset.scrollBound) return;
  scrollEl.dataset.scrollBound = '1';
  scrollEl.addEventListener('scroll', () => {
    state.caseFollowMessages = isCaseScrollNearBottom(scrollEl);
  });
}

function appendCaseMessages(messages, { forceScroll } = {}) {
  const container = $('.case-thread-messages', $('#case-thread'));
  if (!container || !messages?.length) return;
  const empty = container.querySelector(':scope > .muted');
  if (empty && !container.querySelector('.case-message')) empty.remove();
  let added = 0;
  for (const m of messages) {
    const key = caseMessageKey(m);
    if (state.caseRenderedMsgKeys.has(key)) continue;
    state.caseRenderedMsgKeys.add(key);
    container.insertAdjacentHTML('beforeend', renderCaseMessage(m));
    added++;
  }
  if (added) scrollCaseMessagesToBottom(forceScroll ?? state.caseFollowMessages);
}

async function pollCaseMessages(caseId) {
  if (!caseId || state.casePollInFlight || state.selectedCaseId !== caseId) return;
  state.casePollInFlight = true;
  try {
    const data = await api(`/punishment-cases/${caseId}/messages?since=${state.caseMsgSince || 0}`);
    if (data.messages?.length) {
      appendCaseMessages(data.messages);
      state.caseMsgSince = Math.max(state.caseMsgSince, data.maxTs || 0);
    }
  } catch {
    /* ignore poll errors */
  } finally {
    state.casePollInFlight = false;
  }
}

function startCasePolling(caseId, hasDiscord) {
  if (state.casePollTimer) {
    clearInterval(state.casePollTimer);
    state.casePollTimer = null;
  }
  if (!hasDiscord) return;
  state.casePollTimer = setInterval(() => {
    if (state.view === 'punishment-cases' && state.selectedCaseId === caseId) {
      pollCaseMessages(caseId);
    }
  }, 10000);
}

async function loadCaseDetail(caseId) {
  const threadEl = $('#case-thread');
  const headEl = $('#case-thread-head');
  if (!caseId || !threadEl) return;
  setPanelLoading(threadEl, 'Loading case thread');
  state.caseMsgSince = 0;
  state.caseRenderedMsgKeys = new Set();
  try {
    const data = await api(`/punishment-cases/${caseId}`);
    state.caseDetailData = data;
    if (headEl) headEl.innerHTML = `${icon('description')} Case #${caseId}`;
    threadEl.innerHTML = renderCaseThread(data);
    threadEl.dataset.caseId = String(caseId);
    const container = $('.case-thread-messages', threadEl);
    for (const m of data.messages || []) {
      state.caseRenderedMsgKeys.add(caseMessageKey(m));
    }
    state.caseMsgSince = (data.messages || []).reduce((max, m) => Math.max(max, m.createdAt || 0), 0);

    state.caseFollowMessages = true;
    bindCaseMessagesScroll();
    requestAnimationFrame(() => scrollCaseMessagesToBottom(true));

    const fileInput = $('#case-reply-files');
    if (fileInput && !fileInput.dataset.bound) {
      fileInput.dataset.bound = '1';
      fileInput.addEventListener('change', () => {
        try {
          validateDiscordFiles(fileInput.files);
          renderCaseReplyFileList(fileInput);
        } catch (err) {
          fileInput.value = '';
          renderCaseReplyFileList(fileInput);
          const msgEl = $('#case-reply-msg');
          if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(err.message)}</span>`;
        }
      });
    } else if (fileInput) {
      fileInput.value = '';
      renderCaseReplyFileList(fileInput);
    }

    if (!threadEl.dataset.actionsBound) {
      threadEl.dataset.actionsBound = '1';
      threadEl.addEventListener('keydown', (e) => {
        if (e.target.id !== 'case-reply-content') return;
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          $('#case-reply-form')?.requestSubmit();
        }
      });
      threadEl.addEventListener('click', async (e) => {
        const id = Number(threadEl.dataset.caseId);
        if (e.target.closest('#case-type-save')) {
          const type = $('#case-type-select')?.value;
          try {
            await api(`/punishment-cases/${id}/type`, {
              method: 'PATCH',
              body: JSON.stringify({ type }),
            });
            await loadCaseDetail(id);
            await refreshCaseList();
          } catch (err) {
            alert(err.message);
          }
          return;
        }
        if (e.target.closest('#case-status-save')) {
          const status = $('#case-status-select')?.value;
          try {
            await api(`/punishment-cases/${id}/status`, {
              method: 'PATCH',
              body: JSON.stringify({ status }),
            });
            await refreshCaseList();
            const pill = $('.case-status-pill', threadEl);
            if (pill) {
              pill.textContent = status;
              pill.className = `case-status-pill status-${status}`;
            }
          } catch (err) {
            alert(err.message);
          }
          return;
        }
        if (e.target.closest('#case-delete-btn') || e.target.closest('#case-force-delete-btn')) {
          const force = !!e.target.closest('#case-force-delete-btn');
          const hasDiscord = !!$('.case-discord-linked', threadEl);
          const warn = force
            ? `Force delete case #${id} from the panel only?\n\nThe Discord thread will NOT be deleted (use this if the bot no longer has access).`
            : hasDiscord
              ? `Delete case #${id} and its Discord thread?\n\nThis permanently removes the thread in Discord and the case in the panel.`
              : `Delete case #${id} from the panel?\n\nThis cannot be undone.`;
          if (!confirm(warn)) return;
          const btn = e.target.closest('#case-delete-btn, #case-force-delete-btn');
          if (btn) btn.disabled = true;
          const path = force ? `/punishment-cases/${id}?force=1` : `/punishment-cases/${id}`;
          try {
            await api(path, { method: 'DELETE' });
            if (state.casePollTimer) {
              clearInterval(state.casePollTimer);
              state.casePollTimer = null;
            }
            if (state.selectedCaseId === id) state.selectedCaseId = null;
            await loadPunishmentCasesView();
          } catch (err) {
            const msg = err.message || String(err);
            if (!force && hasDiscord && /force delete/i.test(msg)) {
              if (
                confirm(
                  `${msg}\n\nForce delete this case from the panel only? The Discord thread will remain.`
                )
              ) {
                try {
                  await api(`/punishment-cases/${id}?force=1`, { method: 'DELETE' });
                  if (state.casePollTimer) {
                    clearInterval(state.casePollTimer);
                    state.casePollTimer = null;
                  }
                  if (state.selectedCaseId === id) state.selectedCaseId = null;
                  await loadPunishmentCasesView();
                  return;
                } catch (forceErr) {
                  alert(forceErr.message);
                }
              }
            } else {
              alert(msg);
            }
            if (btn) btn.disabled = false;
          }
        }
      });
      threadEl.addEventListener('submit', async (e) => {
        if (e.target.id !== 'case-reply-form') return;
        e.preventDefault();
        const id = Number(threadEl.dataset.caseId);
        const content = $('#case-reply-content')?.value?.trim();
        const filesEl = $('#case-reply-files');
        const msgEl = $('#case-reply-msg');
        const submitBtn = $('#case-reply-submit');
        let files = [];
        try {
          files = validateDiscordFiles(filesEl?.files);
        } catch (err) {
          if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(err.message)}</span>`;
          return;
        }
        if (!content && !files.length) {
          if (msgEl) msgEl.innerHTML = '<span class="error">Enter a message or attach a file</span>';
          return;
        }
        if (submitBtn) submitBtn.disabled = true;
        if (msgEl) msgEl.innerHTML = '<span class="muted">Sending to Discord…</span>';
        try {
          const fd = new FormData();
          if (content) fd.append('content', content);
          for (const f of files) fd.append('files', f);
          const res = await apiFormData(`/punishment-cases/${id}/messages`, fd);
          if (res.message) {
            appendCaseMessages([res.message], { forceScroll: true });
            state.caseMsgSince = Math.max(state.caseMsgSince, res.message.createdAt || 0);
          }
          const input = $('#case-reply-content');
          if (input) input.value = '';
          if (filesEl) {
            filesEl.value = '';
            renderCaseReplyFileList(filesEl);
          }
          if (msgEl) {
            const who = escapeHtml(res.displayName || state.user?.username || 'Staff');
            msgEl.innerHTML = `<span style="color:var(--success)">Sent to Discord as <strong>${who}</strong></span>`;
          }
          startCasePolling(id, true);
          await refreshCaseList();
        } catch (err) {
          if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(err.message)}</span>`;
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
    startCasePolling(caseId, !!data.case?.discord_thread_id);
  } catch (e) {
    threadEl.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

async function refreshCaseList() {
  const q = $('#case-search')?.value?.trim();
  const path = q ? `/punishment-cases?player=${encodeURIComponent(q)}&limit=100` : '/punishment-cases?limit=100';
  const listData = await api(path);
  const listEl = $('#case-list');
  if (listEl && listData.cases) {
    listEl.innerHTML = listData.cases.map(renderCaseListItem).join('');
    bindCaseListClicks();
  }
}

function bindCaseListClicks() {
  $$('.case-list-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.casePollTimer) {
        clearInterval(state.casePollTimer);
        state.casePollTimer = null;
      }
      state.selectedCaseId = Number(btn.dataset.caseId);
      $$('.case-list-item').forEach((b) => b.classList.toggle('active', b === btn));
      loadCaseDetail(state.selectedCaseId);
    });
  });
}

function renderDiscordLinkStatus(status) {
  if (!status) return '<span class="muted">Could not load status</span>';
  const linked = status.linked;
  let html = `<p>Linked: <strong style="color:${linked ? 'var(--success)' : 'inherit'}">${linked ? 'Yes' : 'No'}</strong>`;
  if (linked && status.discordTag) {
    html += ` · Discord: <strong>${escapeHtml(status.discordTag)}</strong>`;
  }
  if (linked && status.discordId) {
    html += ` <span class="muted">(${escapeHtml(status.discordId)})</span>`;
  }
  html += '</p>';
  if (linked) {
    html += '<p class="muted">Punishment case replies from the panel will appear in Discord under this identity.</p>';
  } else {
    html += '<p class="muted">If Discord says you are already linked, click <strong>Unlink Discord</strong> here, generate a new code, then run <code>/link</code> again.</p>';
  }
  if (status.canSendToDiscord === false) {
    html +=
      '<p class="error">Discord bot is offline or punishment forum channel is not configured in Settings.</p>';
  }
  return html;
}

function renderMinecraftLinkStatus(status) {
  const linked = !!status.linked;
  const mc = status.minecraftUsername || status.minecraftUuid || '—';
  let html = `<p><strong>Minecraft:</strong> ${
    linked
      ? `<span style="color:var(--success)">Linked</span> as <code>${escapeHtml(mc)}</code>`
      : '<span class="muted">Not linked</span>'
  }</p>`;
  if (linked) {
    html += '<p class="muted">In-game punishments are credited to your panel account and create case threads when the punishment forum is configured.</p>';
  } else {
    html += '<p class="muted">Generate a code above, then run <code>/sblink &lt;code&gt;</code> in-game while connected to a server with StaffBridge.</p>';
  }
  return html;
}

async function refreshMinecraftLinkStatus() {
  const el = $('#minecraft-link-status');
  try {
    const status = await api('/minecraft/status');
    if (state.user) {
      state.user.minecraftLinked = status.linked;
      state.user.minecraftUuid = status.minecraftUuid || null;
      state.user.minecraftUsername = status.minecraftUsername || null;
    }
    if (el) el.innerHTML = renderMinecraftLinkStatus(status);
    if (state.view === 'staff-profile' && !state.staffProfileUsername) {
      loadStaffProfileView();
    }
  } catch (e) {
    if (el) el.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

async function refreshDiscordLinkStatus() {
  const el = $('#discord-link-status');
  if (!el) return;
  try {
    const status = await api('/discord/status');
    state.user.discordLinked = status.linked;
    state.user.discordId = status.discordId;
    el.innerHTML = renderDiscordLinkStatus(status);
  } catch (e) {
    el.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

function bindDiscord() {
  if ($('#gen-link')?.dataset.bound) return;
  $('#gen-link').dataset.bound = '1';
  $('#gen-link')?.addEventListener('click', async () => {
    try {
      const data = await api('/discord/link-code', { method: 'POST' });
      $('#link-result').innerHTML = `<p>Code: <strong class="mono">${data.code}</strong></p><p class="muted">Discord: <code>/link ${data.code}</code> · Minecraft: <code>/sblink ${data.code}</code></p><p class="muted">Expires in ${data.expiresInMinutes} minutes.</p>`;
    } catch (e) {
      $('#link-result').innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
    }
  });
  $('#discord-refresh-status')?.addEventListener('click', refreshDiscordLinkStatus);
  $('#discord-unlink')?.addEventListener('click', async () => {
    if (!confirm('Unlink Discord from your staff panel account?')) return;
    try {
      await api('/discord/unlink', { method: 'POST' });
      await loadMe();
      await refreshDiscordLinkStatus();
    } catch (e) {
      alert(e.message);
    }
  });
  $('#minecraft-refresh-status')?.addEventListener('click', refreshMinecraftLinkStatus);
  $('#minecraft-unlink')?.addEventListener('click', async () => {
    if (!confirm('Unlink Minecraft from your staff panel account?')) return;
    try {
      await api('/minecraft/unlink', { method: 'POST' });
      await refreshMinecraftLinkStatus();
      render();
    } catch (e) {
      alert(e.message);
    }
  });
}

async function loadDiscordPage() {
  bindDiscord();
  await refreshDiscordLinkStatus();
  await refreshMinecraftLinkStatus();
}

function bindSecurity() {
  $('#setup-2fa')?.addEventListener('click', async () => {
    const data = await api('/auth/2fa/setup');
    $('#qr-area').innerHTML = `<div class="qr-wrap"><img src="${data.qr}" /><p class="mono">${data.manualKey}</p></div>`;
  });
  $('#enable-2fa')?.addEventListener('click', async () => {
    await api('/auth/2fa/enable', { method: 'POST', body: JSON.stringify({ totp: $('#totp-confirm').value }) });
    await loadMe();
    render();
  });
  $('#disable-2fa')?.addEventListener('click', async () => {
    const errEl = $('#disable-2fa-msg');
    errEl?.classList.add('hidden');
    try {
      await api('/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ totp: $('#totp-disable')?.value }),
      });
      await loadMe();
      render();
    } catch (ex) {
      if (errEl) {
        errEl.textContent = ex.message;
        errEl.classList.remove('hidden');
      }
    }
  });
}

async function loadAdminUsers() {
  try {
    const { users } = await api('/admin/users');
    const { groups } = await api('/admin/groups');
    const canManage = hasPerm('staff.users.manage');
    $('#admin-users').innerHTML = `<table class="data-table"><thead><tr><th>User</th><th>Group</th><th></th></tr></thead><tbody>
      ${users
        .map((u) => {
          const isSelf = state.user?.id === u.id;
          const actions = [
            `<button class="btn btn-ghost btn-sm" data-edit="${u.id}">Edit</button>`,
            canManage && !isSelf
              ? `<button class="btn btn-ghost btn-sm btn-danger-text" data-delete="${u.id}">Remove</button>`
              : '',
          ]
            .filter(Boolean)
            .join(' ');
          return `<tr><td>${escapeHtml(u.username)}</td><td>${escapeHtml(u.group_name || u.group_slug || '')}</td><td class="table-actions">${actions}</td></tr>`;
        })
        .join('')}
    </tbody></table>`;
    $('#add-user-btn')?.addEventListener('click', () => showUserModal(groups));
    $$('[data-edit]').forEach((b) => {
      b.addEventListener('click', () => showUserModal(groups, users.find((u) => u.id === Number(b.dataset.edit))));
    });
    $$('[data-delete]').forEach((b) => {
      b.addEventListener('click', async () => {
        const u = users.find((x) => x.id === Number(b.dataset.delete));
        if (!u || !confirm(`Remove staff member "${u.username}"? Their sessions will be revoked.`)) return;
        try {
          await api(`/admin/users/${u.id}`, { method: 'DELETE' });
          loadAdminUsers();
        } catch (e) {
          alert(e.message);
        }
      });
    });
  } catch (e) {
    $('#admin-users').textContent = e.message;
  }
}

function showUserModal(groups, user = null) {
  const modal = $('#user-modal');
  const isEdit = !!user;
  const currentGroup = user?.group_slug || user?.role || 'helper';
  const viewerIsOwner = state.user?.groupSlug === 'owner';
  const groupOptions = groups.filter((g) => {
    if (g.slug !== 'owner') return true;
    return viewerIsOwner;
  });
  modal.classList.remove('hidden');
  modal.innerHTML = `<div class="modal-backdrop"><div class="login-card user-modal-card">
    <h3>${isEdit ? 'Edit staff' : 'Add staff'}</h3>
    ${
      isEdit
        ? `<label class="user-modal-field">Username
      <input id="mu-username-edit" value="${escapeHtml(user.username)}" autocomplete="off" />
    </label>
    <label class="user-modal-field">Group
      <select id="mu-group">${groupOptions
        .map(
          (g) =>
            `<option value="${escapeHtml(g.slug)}" ${g.slug === currentGroup ? 'selected' : ''}>${escapeHtml(g.name)}</option>`
        )
        .join('')}</select>
    </label>
    <details class="user-modal-advanced">
      <summary>Change password or 2FA (optional)</summary>
      <label class="user-modal-field">New password
        <input id="mu-password" type="password" placeholder="Leave blank to keep current password" autocomplete="new-password" />
      </label>
      ${
        user.totp_enabled
          ? `<label class="user-modal-check"><input type="checkbox" id="mu-reset-2fa" /> Reset 2FA (user must set up again)</label>`
          : ''
      }
    </details>`
        : `<label class="user-modal-field">Username
      <input id="mu-username" placeholder="Username" autocomplete="off" required />
    </label>
    <label class="user-modal-field">Password
      <input id="mu-password" type="password" placeholder="Password" autocomplete="new-password" required />
    </label>
    <label class="user-modal-field">Group
      <select id="mu-group">${groupOptions
        .map((g) => `<option value="${escapeHtml(g.slug)}">${escapeHtml(g.name)}</option>`)
        .join('')}</select>
    </label>`
    }
    <p id="mu-error" class="error hidden"></p>
    <div class="user-modal-actions">
      <button type="button" class="btn btn-ghost" id="mu-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="mu-save">${isEdit ? 'Save changes' : 'Create user'}</button>
    </div>
  </div></div>`;
  $('#mu-cancel')?.addEventListener('click', () => modal.classList.add('hidden'));
  $('#mu-save')?.addEventListener('click', async () => {
    const errEl = $('#mu-error');
    errEl?.classList.add('hidden');
    try {
      if (isEdit) {
        const body = { groupSlug: $('#mu-group')?.value };
        const newUsername = $('#mu-username-edit')?.value?.trim();
        if (newUsername && newUsername !== user.username) body.username = newUsername;
        const newPassword = $('#mu-password')?.value?.trim();
        if (newPassword) body.password = newPassword;
        if ($('#mu-reset-2fa')?.checked) body.reset2fa = true;
        await api(`/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        const username = $('#mu-username')?.value?.trim();
        const password = $('#mu-password')?.value;
        const groupSlug = $('#mu-group')?.value;
        if (!username || !password || !groupSlug) {
          throw new Error('Username, password, and group are required');
        }
        await api('/admin/users', {
          method: 'POST',
          body: JSON.stringify({ username, password, groupSlug }),
        });
      }
      modal.classList.add('hidden');
      loadAdminUsers();
    } catch (e) {
      if (errEl) {
        errEl.textContent = e.message;
        errEl.classList.remove('hidden');
      }
    }
  });
}

const PERM_CATEGORIES = {
  Panel: ['panel.view'],
  Tabs: [
    'tabs.dashboard',
    'tabs.chat',
    'tabs.chat_history',
    'tabs.server',
    'tabs.player_lookup',
    'tabs.player_comprehension',
    'tabs.players',
    'tabs.inventory',
    'tabs.punish',
    'tabs.punishment_cases',
    'tabs.leaderboard',
    'tabs.world',
    'tabs.tickets',
    'tabs.ticket_config',
    'tabs.discord',
    'tabs.discord_bot',
    'tabs.security',
    'tabs.staff_users',
    'tabs.staff_groups',
    'tabs.staff_servers',
    'tabs.staff_sessions',
    'tabs.staff_logins',
    'tabs.staff_settings',
    'tabs.payments',
    'tabs.punishment_config',
  ],
  Chat: ['chat.view'],
  Players: ['players.view', 'players.profile', 'players.view_ip', 'players.lookup', 'players.comprehension', 'inventory.view', 'world.view', 'world.view_players'],
  Punishments: [
    'punish.mute', 'punish.unmute', 'punish.warn', 'punish.kick', 'punish.ban', 'punish.unban', 'punish.history',
    'punish.case.delete', 'punish.case.delete.force', 'leaderboard.view',
  ],
  Discord: ['discord.link', 'discord.command', 'discord.bot.manage'],
  Tickets: ['tickets.view', 'tickets.reply', 'tickets.close', 'tickets.manage', 'tickets.history'],
  Reputation: ['reputation.view'],
  Console: ['console.view', 'console.send'],
  Server: ['server.files.view', 'server.files.edit'],
  Staff: [
    'staff.users.view', 'staff.users.manage', 'staff.groups.manage', 'staff.servers.manage',
    'staff.sessions.view', 'staff.logins.view', 'staff.settings.manage',
  ],
  Payments: ['payments.view', 'payments.manage'],
};

function categorizePermissions(allPerms) {
  const used = new Set();
  const blocks = [];
  for (const [title, slugs] of Object.entries(PERM_CATEGORIES)) {
    const items = allPerms.filter((p) => slugs.includes(p.slug));
    if (items.length) {
      items.forEach((p) => used.add(p.slug));
      blocks.push({ title, items });
    }
  }
  const other = allPerms.filter((p) => !used.has(p.slug));
  if (other.length) blocks.push({ title: 'Other', items: other });
  return blocks;
}

function updateFsRouteBanner(data) {
  const el = $('#fs-route-banner');
  if (!el) return;
  if (data?.routedFrom) {
    el.hidden = false;
    el.textContent = `Files from ${data.routedToName || data.routedTo} — proxy has no file access`;
  } else {
    el.hidden = true;
    el.textContent = '';
  }
}

async function loadServer() {
  try {
    const { servers } = await api('/console/servers');
    state.serverList = servers || [];
    const sel = $('#server-picker');
    if (sel) {
      sel.innerHTML =
        '<option value="">Select server…</option>' +
        servers
          .map((s) => {
            const proxy = s.bridgeType === 'velocity' ? ' [proxy]' : '';
            const online = s.online ? ' ● online' : '';
            const ver =
              s.bridgeType === 'velocity' && s.pluginVersion ? ` v${s.pluginVersion}` : '';
            const outdated =
              s.bridgeType === 'velocity' &&
              s.online &&
              (!s.capabilities?.includes?.('console_command') ||
                (s.pluginVersion && s.pluginVersion < '1.0.2'));
            const warn = outdated ? ' ⚠ old plugin' : '';
            return `<option value="${escapeHtml(s.serverId)}" ${state.consoleServer === s.serverId ? 'selected' : ''}>${escapeHtml(s.serverName || s.serverId)}${proxy}${ver}${online}${warn}</option>`;
          })
          .join('');
      if (!state.consoleServer && servers.length) {
        const onlinePaper = servers.find((s) => s.online && s.bridgeType !== 'velocity');
        const onlineAny = servers.find((s) => s.online);
        state.consoleServer =
          onlinePaper?.serverId || onlineAny?.serverId || servers[0].serverId;
        sel.value = state.consoleServer;
      }
    }
    if (!state.serverSubTab || (state.serverSubTab === 'console' && !hasPerm('console.view'))) {
      state.serverSubTab = hasPerm('server.files.view') ? 'files' : 'console';
    }
    sel?.addEventListener('change', () => {
      state.consoleServer = sel.value;
      state.consoleSince = 0;
      state.consoleSinceId = 0;
      state.consoleBuffer = [];
      state.consoleRenderedKeys = new Set();
      state.fsDir = '.';
      state.fsOpenFile = '';
      renderServerSubView();
    });
    $$('.server-subtabs .subtab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.serverSubTab = btn.dataset.sub;
        $$('.server-subtabs .subtab').forEach((b) =>
          b.classList.toggle('active', b.dataset.sub === state.serverSubTab)
        );
        if (state.consoleTimer) clearInterval(state.consoleTimer);
        renderServerSubView();
      });
    });
    renderServerSubView();
  } catch (e) {
    $('#server-subview').innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

function renderServerSubView() {
  const root = $('#server-subview');
  if (!root) return;
  if (!state.consoleServer) {
    root.innerHTML = '<div class="panel"><div class="panel-body muted">Select a linked server above.</div></div>';
    return;
  }
  if (state.serverSubTab === 'files' && hasPerm('server.files.view')) {
    mountVscodeFiles(root, { api, state, escapeHtml, hasPerm, updateFsRouteBanner });
    return;
  }
  unmountVscodeFiles();
  root.innerHTML = `<div class="console-layout">
    <aside class="console-sessions-panel">
      <div class="console-sessions-head">${icon('history')} Logs</div>
      <button type="button" class="console-session-item ${state.consoleView === 'live' ? 'active' : ''}" data-console-mode="live">${icon('fiber_manual_record')} Live</button>
      <div class="console-session-list" id="console-session-list">${panelLoadingHtml('Loading sessions')}</div>
    </aside>
    <div class="panel console-panel">
      <div class="panel-head">${icon('terminal')} <span id="console-title">Live console</span></div>
      <div class="panel-body console-output mc-font" id="console-log"></div>
      <div class="console-input-row" id="console-input-row">
        <input id="console-cmd" class="console-cmd-input" placeholder="Run server command (no /)…" ${hasPerm('console.send') ? '' : 'disabled'} />
        <button class="btn btn-primary console-run-btn" id="console-send" ${hasPerm('console.send') ? '' : 'disabled'}>${icon('play_arrow')}</button>
      </div>
    </div>
  </div>`;
  const el = $('#console-log');
  el?.addEventListener('scroll', () => {
    state.consoleFollow = isChatNearBottom(el);
  });
  $('#console-send')?.addEventListener('click', sendConsoleCommand);
  $('#console-cmd')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendConsoleCommand();
  });
  $('[data-console-mode="live"]')?.addEventListener('click', () => switchConsoleLive());
  loadConsoleSessions();
  if (state.consoleView === 'live') {
    startConsoleLive();
  } else if (state.consoleArchiveDay) {
    loadConsoleArchive(state.consoleArchiveDay);
  } else {
    startConsoleLive();
  }
}

async function loadConsoleSessions() {
  const list = $('#console-session-list');
  if (!list || !state.consoleServer) return;
  try {
    const { sessions } = await api(`/console/sessions?server=${encodeURIComponent(state.consoleServer)}`);
    const dayItems = (sessions || [])
      .map(
        (s) => `<button type="button" class="console-session-item ${state.consoleView === 'archive' && state.consoleArchiveDay === s.day ? 'active' : ''}" data-day="${escapeHtml(s.day)}">
          <span>${escapeHtml(s.day)}</span>
          <span class="muted">${s.lineCount} lines</span>
        </button>`
      )
      .join('');
    list.innerHTML = dayItems || '<span class="muted">No saved logs yet</span>';
    $$('.console-session-item[data-day]', list).forEach((btn) => {
      btn.addEventListener('click', () => loadConsoleArchive(btn.dataset.day));
    });
  } catch (e) {
    list.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

function switchConsoleLive() {
  state.consoleView = 'live';
  state.consoleArchiveDay = null;
  $$('.console-session-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.consoleMode === 'live');
  });
  const title = $('#console-title');
  if (title) title.textContent = 'Live console';
  $('#console-input-row')?.classList.remove('hidden');
  startConsoleLive();
}

function startConsoleLive() {
  if (state.consoleTimer) clearInterval(state.consoleTimer);
  state.consoleSince = 0;
  state.consoleSinceId = 0;
  state.consoleBuffer = [];
  state.consoleRenderedKeys = new Set();
  state.consoleFollow = true;
  pollConsole(true);
  const ms = Math.max(1000, (state.settings.chatRefreshSeconds || 2) * 1000);
  state.consoleTimer = setInterval(() => {
    if (state.consoleView === 'live') pollConsole(false);
  }, ms);
}

async function loadConsoleArchive(day) {
  state.consoleView = 'archive';
  state.consoleArchiveDay = day;
  if (state.consoleTimer) clearInterval(state.consoleTimer);
  state.consoleTimer = null;
  $$('.console-session-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.day === day);
  });
  const title = $('#console-title');
  if (title) title.textContent = `Console — ${day}`;
  $('#console-input-row')?.classList.add('hidden');
  const el = $('#console-log');
  if (!el) return;
  setPanelLoading(el, 'Loading console archive');
  try {
    const data = await api(
      `/console?server=${encodeURIComponent(state.consoleServer)}&day=${encodeURIComponent(day)}&limit=5000`
    );
    state.consoleBuffer = data.lines || [];
    state.consoleRenderedKeys = new Set();
    state.consoleFollow = false;
    appendConsoleDom(el, true);
  } catch (e) {
    el.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

function punishTypeClass(type) {
  const t = String(type || '').toLowerCase();
  if (!t || t === 'unknown') return 'punish-type-unknown';
  if (t.includes('tempban')) return 'punish-type-ban';
  if (t.includes('ipban') || (t.includes('ban') && !t.includes('unban'))) return 'punish-type-ban';
  if (t.includes('unban') || t.includes('ipunban')) return 'punish-type-other';
  if (t.includes('unmute')) return 'punish-type-mute';
  if (t.includes('mute')) return 'punish-type-mute';
  if (t.includes('kick')) return 'punish-type-kick';
  if (t.includes('warn')) return 'punish-type-warn';
  return 'punish-type-other';
}

function renderPunishmentHistory(rows) {
  if (!rows?.length) return '<span class="muted">No punishment history yet</span>';
  return `<div class="punish-history-list">${rows
    .map((p) => {
      const staff = p.staff_username || p.staffUsername || 'unknown';
      const player = p.player_name || p.playerName || '—';
      const active = p.active ? '<span class="tag online">active</span>' : '<span class="tag">inactive</span>';
      const expires = p.expires_at
        ? `<span class="punish-expires">until ${formatTs(p.expires_at)}</span>`
        : '';
      const ip =
        p.ip && canViewPlayerIps() ? `<span class="punish-server">IP ${escapeHtml(p.ip)}</span>` : '';
      const server = p.server_id ? `<span class="punish-server">${escapeHtml(p.server_id)}</span>` : '';
      return `<div class="punish-history-row">
        <div class="punish-history-top">
          <span class="punish-type-badge ${punishTypeClass(p.type)}">${escapeHtml(String(p.type || '').toUpperCase())}</span>
          ${active}
          <span class="punish-history-time muted">${formatTs(p.ts)}</span>
          ${p.id ? shareLinkBtnHtml({ resourceType: 'punishment', resourceId: p.id, compact: true }) : ''}
        </div>
        <div class="punish-history-player"><strong>${escapeHtml(player)}</strong></div>
        <div class="punish-history-reason">${escapeHtml(p.reason || '—')}</div>
        <div class="punish-history-meta muted">
          <span>${icon('support_agent')} ${escapeHtml(staff)}</span>
          ${server}
          ${ip}
          ${expires}
        </div>
      </div>`;
    })
    .join('')}</div>`;
}

function renderPlayersListItem(p, selectedId) {
  const name = p.username || 'Unknown';
  const id = encodeURIComponent(p.uuid || p.username);
  const sel = selectedId === id || selectedId === p.uuid || selectedId === p.username ? ' selected' : '';
  const last = p.lastSeen ? formatTs(p.lastSeen) : '—';
  const badges = [
    p.messageCount ? `${p.messageCount} msgs` : '',
    canViewPlayerIps() && p.ipCount ? `${p.ipCount} IPs` : '',
    p.punishmentCount ? `${p.punishmentCount} punish` : '',
  ]
    .filter(Boolean)
    .map((b) => `<span class="player-stat-badge">${escapeHtml(b)}</span>`)
    .join('');
  return `<button type="button" class="player-list-item${sel}" data-player-id="${escapeHtml(id)}">
    <span class="player-list-name">${escapeHtml(name)}</span>
    <span class="player-list-meta muted">Last active ${escapeHtml(last)}</span>
    ${badges ? `<span class="player-list-badges">${badges}</span>` : ''}
  </button>`;
}

async function loadPlayerBlacklistAdmin() {
  const listEl = $('#player-blacklist-list');
  const msgEl = $('#bl-msg');
  if (!listEl) return;
  try {
    const { blacklist } = await api('/admin/player-blacklist');
    listEl.innerHTML = blacklist.length
      ? blacklist
          .map(
            (e) => `<div class="player-bl-row">
              <div><strong>${escapeHtml(e.username)}</strong>
                ${e.note ? `<span class="muted"> — ${escapeHtml(e.note)}</span>` : ''}</div>
              <span class="muted">by ${escapeHtml(e.addedBy)} · ${formatTs(e.addedAt)}</span>
              <button type="button" class="btn btn-ghost btn-sm bl-remove" data-user="${escapeHtml(e.username)}">${icon('close')} Remove</button>
            </div>`
          )
          .join('')
      : '<span class="muted">No blacklisted players</span>';
    $$('.bl-remove').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/admin/player-blacklist/${encodeURIComponent(btn.dataset.user)}`, { method: 'DELETE' });
          loadPlayerBlacklistAdmin();
          loadPlayers();
          refreshChatAfterBlacklistChange();
        } catch (e) {
          if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
        }
      });
    });
  } catch (e) {
    listEl.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
  const addBtn = $('#bl-add');
  if (addBtn && !addBtn.dataset.bound) {
    addBtn.dataset.bound = '1';
    addBtn.addEventListener('click', async () => {
    const username = $('#bl-username')?.value?.trim();
    const note = $('#bl-note')?.value?.trim() || '';
    if (!username) {
      if (msgEl) msgEl.innerHTML = '<span class="error">Enter a username</span>';
      return;
    }
    try {
      await api('/admin/player-blacklist', {
        method: 'POST',
        body: JSON.stringify({ username, note }),
      });
      $('#bl-username').value = '';
      $('#bl-note').value = '';
      if (msgEl) msgEl.innerHTML = '<span style="color:var(--success)">Added to blacklist</span>';
      loadPlayerBlacklistAdmin();
      loadPlayers();
      refreshChatAfterBlacklistChange();
      if (state.profilePlayer && state.profilePlayer.toLowerCase() === username.toLowerCase()) {
        state.profilePlayer = null;
        $('#player-profile').innerHTML =
          '<span class="muted">Select a player to view saved chat, alts, and punishments.</span>';
      }
    } catch (e) {
      if (msgEl) msgEl.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
    }
    });
  }
}

function renderLookupChatServerSelect(data) {
  const cur = data.chatServerFilter || state.lookupServerFilter || 'all';
  const servers = data.chatServers || [];
  let opts = `<option value="all"${cur === 'all' ? ' selected' : ''}>All servers (deduped)</option>`;
  for (const s of servers) {
    const label = `${s.name || s.id}${s.bridgeType === 'velocity' ? ' · proxy' : ''} (${s.count})`;
    opts += `<option value="${escapeHtml(s.id)}"${cur === s.id ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  }
  const def = data.defaultChatServer || state.settings?.chatDefaultServer || '';
  const defHint = def
    ? `<span class="muted lookup-server-default">Default: ${escapeHtml(def)}</span>`
    : '';
  return `<div class="lookup-chat-filter-wrap">
    <label class="lookup-chat-filter">${icon('dns')} Chat server
      <select id="lookup-chat-server" class="select-sm">${opts}</select>
    </label>${defHint}</div>`;
}

function renderPlayerLookupResults(data) {
  const p = data.player;
  const stats = data.stats || {};
  const headUuid = p.uuid && p.uuid.length > 8 ? p.uuid : '';
  const lookupHeadSrc = headUuid ? playerHeadUrl(headUuid, p.username, 64) : '/api/player-heads/steve.png?size=64';
  const headImg = `<img class="lookup-head" src="${escapeHtml(lookupHeadSrc)}" width="64" height="64" alt="" loading="lazy" decoding="async"${playerHeadImgAttrs(64)} />`;
  const variants =
    (data.nameVariants || []).length > 1
      ? `<p class="muted lookup-variants">Also seen as: ${data.nameVariants.map((n) => escapeHtml(n)).join(', ')}</p>`
      : '';

  const statTiles = `
    <div class="lookup-stat-grid">
      <div class="lookup-stat"><span class="lookup-stat-n">${stats.chatMessages || 0}</span><span class="muted">Chat</span></div>
      <div class="lookup-stat"><span class="lookup-stat-n">${stats.punishments || 0}</span><span class="muted">Punishments</span></div>
      <div class="lookup-stat"><span class="lookup-stat-n">${stats.cases || 0}</span><span class="muted">Cases</span></div>
      <div class="lookup-stat"><span class="lookup-stat-n">${stats.tickets || 0}</span><span class="muted">Tickets</span></div>
      <div class="lookup-stat"><span class="lookup-stat-n">${stats.ticketMentions || 0}</span><span class="muted">Ticket mentions</span></div>
      ${canViewPlayerIps() ? `<div class="lookup-stat"><span class="lookup-stat-n">${stats.ips || 0}</span><span class="muted">IPs</span></div>` : ''}
    </div>`;

  const punishRows = (data.punishments || [])
    .map(
      (r) => `<tr>
        <td><span class="punish-type-badge ${punishTypeClass(r.type)}">${escapeHtml(String(r.type || '').toUpperCase())}</span></td>
        <td>${escapeHtml(r.reason || '—')}</td>
        <td>${escapeHtml(r.staff || '—')}</td>
        <td>${formatTs(r.createdAt)}</td>
        <td>${r.active ? '<span class="tag online">Active</span>' : '<span class="tag">Inactive</span>'}</td>
      </tr>`
    )
    .join('');

  const caseRows = (data.cases || [])
    .map(
      (c) => `<tr>
        <td>#${c.id}</td>
        <td><span class="punish-type-badge ${punishTypeClass(c.type)}">${escapeHtml(String(c.type || '').toUpperCase())}</span></td>
        <td><span class="case-status-pill status-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span></td>
        <td class="lookup-truncate">${escapeHtml(c.reason || '—')}</td>
        <td>${hasPerm('punish.history') ? `<button type="button" class="btn btn-ghost btn-sm" data-case-id="${c.id}">Open</button>` : ''}</td>
      </tr>`
    )
    .join('');

  const ticketMatchLabel = (reasons) => {
    const r = reasons?.length ? reasons : [];
    if (!r.length) return '—';
    return r.map((x) => escapeHtml(x)).join(', ');
  };

  const ticketRows = (data.tickets || [])
    .map(
      (t) => `<tr>
        <td>${escapeHtml(t.ticketNumber)}</td>
        <td>${ticketStatusPill(t.status)}</td>
        <td class="lookup-truncate">${escapeHtml(t.subject || '—')}</td>
        <td class="muted lookup-truncate">${ticketMatchLabel(t.matchReasons)}</td>
        <td>${formatTs(t.openedAt)}</td>
        <td>${hasPerm('tickets.view') ? `<button type="button" class="btn btn-ghost btn-sm" data-ticket-id="${t.id}">Open</button>` : ''}</td>
      </tr>`
    )
    .join('');

  const ticketHitRows = (data.ticketMessageHits || [])
    .map(
      (h) => `<article class="lookup-ticket-hit">
        <header class="lookup-ticket-hit-head">
          <strong>${escapeHtml(h.ticketNumber)}</strong>
          ${ticketStatusPill(h.ticketStatus)}
          <span class="muted">${formatTs(h.ts)} · ${escapeHtml(h.authorName || '—')}</span>
          ${hasPerm('tickets.view') ? `<button type="button" class="btn btn-ghost btn-sm" data-ticket-id="${h.ticketId}">Open ticket</button>` : ''}
        </header>
        <p class="lookup-ticket-hit-body">${escapeHtml(String(h.content || '').slice(0, 500))}</p>
      </article>`
    )
    .join('');

  const chatMsgs = data.chatMessages || [];
  const chatBlock = chatMsgs.length
    ? formatChat(
        chatMsgs.map((m) => ({
          ...m,
          player_name: m.player_name || p.username,
          server_name: m.server_name || m.server_id,
        }))
      )
    : '<p class="muted lookup-chat-empty">No chat on this server filter.</p>';

  const ipRows = canViewPlayerIps()
    ? (data.ips || [])
        .map(
          (ip) => `<tr>
        <td class="mono">${escapeHtml(ip.ip)}</td>
        <td>${ip.joinCount || 0}</td>
        <td>${formatTs(ip.firstSeen)}</td>
        <td>${formatTs(ip.lastSeen)}</td>
      </tr>`
        )
        .join('')
    : '';

  const altBlocks = canViewPlayerIps()
    ? Object.entries(data.altsByIp || {})
        .map(
          ([ip, alts]) =>
            `<div class="lookup-alt-row"><span class="mono muted">${escapeHtml(ip)}</span> → ${alts.map((a) => escapeHtml(a.username)).join(', ')}</div>`
        )
        .join('')
    : '';

  const profileBtn = hasPerm('players.profile') && p.uuid
    ? `<button type="button" class="btn btn-ghost btn-sm" id="lookup-open-profile" data-player-id="${escapeHtml(p.uuid)}">${icon('person_search')} Full profile</button>`
    : '';
  const compBtn = hasPerm('players.comprehension')
    ? `<button type="button" class="btn btn-ghost btn-sm" id="lookup-open-comprehension" data-username="${escapeHtml(p.username || data.query)}">${icon('psychology')} Comprehension</button>`
    : '';

  const punishPanel = punishRows
    ? `<div class="panel lookup-side-panel"><div class="panel-head">${icon('gavel')} Punishments</div>
        <div class="panel-body table-wrap"><table class="lookup-table"><thead><tr><th>Type</th><th>Reason</th><th>Staff</th><th>When</th><th></th></tr></thead><tbody>${punishRows}</tbody></table></div></div>`
    : '';
  const casesPanel = caseRows
    ? `<div class="panel lookup-side-panel"><div class="panel-head">${icon('folder_special')} Completed cases</div>
        <div class="panel-body table-wrap"><table class="lookup-table"><thead><tr><th>#</th><th>Type</th><th>Status</th><th>Reason</th><th></th></tr></thead><tbody>${caseRows}</tbody></table></div></div>`
    : '';
  const ticketsPanel = ticketRows
    ? `<div class="panel lookup-side-panel"><div class="panel-head">${icon('confirmation_number')} Tickets <span class="muted">(open &amp; closed)</span></div>
        <div class="panel-body table-wrap"><table class="lookup-table"><thead><tr><th>#</th><th>Status</th><th>Subject</th><th>Match</th><th>Opened</th><th></th></tr></thead><tbody>${ticketRows}</tbody></table></div></div>`
    : '';
  const ticketMentionsPanel = ticketHitRows
    ? `<div class="panel lookup-side-panel"><div class="panel-head">${icon('chat')} Ticket message mentions <span class="muted">(${data.ticketMessageHits.length})</span></div>
        <div class="panel-body lookup-ticket-hits">${ticketHitRows}</div></div>`
    : '';
  const ipsPanel =
    canViewPlayerIps() && ipRows
      ? `<div class="panel lookup-side-panel"><div class="panel-head">${icon('lan')} IP addresses</div>
        <div class="panel-body"><div class="table-wrap"><table class="lookup-table"><thead><tr><th>IP</th><th>Joins</th><th>First</th><th>Last</th></tr></thead><tbody>${ipRows}</tbody></table></div>
        ${altBlocks ? `<div class="lookup-alts">${altBlocks}</div>` : ''}</div></div>`
      : '';

  return `<div class="lookup-results">
    <header class="panel lookup-hero">
      <div class="panel-body lookup-header">
        ${headImg}
        <div class="lookup-header-main">
          <h2>${escapeHtml(p.username || data.query)}</h2>
          ${headUuid ? `<p class="mono muted lookup-uuid">${escapeHtml(headUuid)}</p>` : ''}
          ${variants}
          <p class="muted">First seen ${p.firstSeen ? formatTs(p.firstSeen) : '—'} · Last seen ${p.lastSeen ? formatTs(p.lastSeen) : '—'}</p>
          <div class="lookup-header-actions">${profileBtn}${compBtn}</div>
        </div>
      </div>
    </header>
    ${statTiles}
    <div class="lookup-page-grid">
      <div class="panel lookup-chat-panel">
        <div class="panel-head lookup-chat-head">
          <span>${icon('forum')} Chat log <span class="muted">(${chatMsgs.length})</span></span>
          ${renderLookupChatServerSelect(data)}
        </div>
        <div class="panel-body lookup-chat-log chat-log mc-font">${chatBlock}</div>
      </div>
      <div class="lookup-side-col">
        <div class="panel lookup-side-panel"><div class="panel-head">${icon('timeline')} Timeline</div>
          <div class="panel-body" id="lookup-timeline-host"><p class="muted">Loading…</p></div></div>
        ${punishPanel}
        ${casesPanel}
        ${ticketsPanel}
        ${ticketMentionsPanel}
        ${ipsPanel}
      </div>
    </div>
  </div>`;
}

const COMP_TRAIT_META = {
  socialEngagement: { label: 'Social engagement', hint: 'Chat sociability & PM use' },
  cooperation: { label: 'Cooperation', hint: 'Helpful language' },
  ruleCompliance: { label: 'Rule compliance', hint: 'History & rule talk' },
  helpSeeking: { label: 'Help-seeking', hint: 'Questions & guidance' },
  competitiveness: { label: 'Competitiveness', hint: 'PvP / conflict signals' },
  economicFocus: { label: 'Economic focus', hint: 'Trade & economy chat' },
  grindingFocus: { label: 'Progression focus', hint: 'Grind & build talk' },
  toxicityRisk: { label: 'Toxicity risk', hint: 'Hostile language', invert: true },
  staffAttention: { label: 'Staff attention', hint: 'Reports & tickets' },
  veteranScore: { label: 'Veteran presence', hint: 'Tenure & volume' },
  engagement: { label: 'Overall engagement', hint: 'Activity level' },
  geoStability: { label: 'Geo stability', hint: 'Consistent regions' },
  altRisk: { label: 'Alt / shared IP risk', hint: 'Linked accounts', invert: true },
  positivity: { label: 'Positivity', hint: 'Positive vs negative tone' },
};

function compTraitBarClass(score, invert) {
  if (invert) {
    if (score >= 70) return 'danger';
    if (score >= 45) return 'mid';
    return 'good';
  }
  if (score >= 70) return 'good';
  if (score >= 45) return 'mid';
  return 'low';
}

function renderComprehensionTraitBars(traits) {
  return Object.entries(COMP_TRAIT_META)
    .map(([key, meta]) => {
      const score = Math.round(Number(traits[key]) || 0);
      const cls = compTraitBarClass(score, meta.invert);
      return `<div class="comp-trait-row">
        <span class="comp-trait-label">${escapeHtml(meta.label)}<span class="comp-trait-hint">${escapeHtml(meta.hint)}</span></span>
        <div class="comp-trait-bar"><div class="comp-trait-fill ${cls}" style="width:${score}%"></div></div>
        <span class="comp-trait-score">${score}</span>
      </div>`;
    })
    .join('');
}

function formatActivityHourLabel(hour) {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: 'numeric' });
}

function compDiscordStatusBanner(d) {
  const status = d.botStatus || (d.botConnected ? 'unknown' : 'offline');
  const map = {
    live_ok: {
      cls: 'online',
      icon: 'check_circle',
      text: d.guildName
        ? `Bot connected · Live scan on ${d.guildName} (${d.stats?.messagesScanned ?? 0} messages in ${d.stats?.channelsWithAccess ?? d.stats?.channelsScanned ?? 0} channels)`
        : 'Bot connected · Live guild scan completed',
    },
    live_empty: {
      cls: 'warn',
      icon: 'info',
      text: 'Bot connected but no live channel messages matched — try setting Discord username / user ID below',
    },
    guild_missing: {
      cls: 'warn',
      icon: 'warning',
      text: 'Bot online but guild not found — check Guild ID in Settings → Discord bot',
    },
    no_guild: { cls: 'warn', icon: 'warning', text: 'Bot online — set Guild ID in bot settings' },
    offline: {
      cls: 'offline',
      icon: 'cloud_off',
      text: 'Bot not ready — ticket/case DB matches still work; restart bot in Settings',
    },
  };
  const s = map[status] || map.offline;
  return `<div class="comp-discord-status ${s.cls}">
    <span class="material-icons-round">${s.icon}</span>
    <span>${escapeHtml(s.text)}</span>
  </div>`;
}

function renderComprehensionDiscordPanel(discord, player) {
  const d = discord || {};
  const prof = d.profile || {};
  const p = player || {};
  const uuid = p.uuid || '';
  if (!d.available && d.error) {
    return `<div class="panel comp-discord-panel comp-discord-unavailable">
      <div class="panel-head">${icon('chat')} Discord scan</div>
      <div class="panel-body"><p class="error">${escapeHtml(d.error)}</p></div>
    </div>`;
  }

  const linked = (d.linkedMembers || [])
    .map(
      (m) =>
        `<span class="comp-discord-member-chip" title="ID ${escapeHtml(m.id)}">
          <strong>${escapeHtml(m.username)}</strong>
          ${m.displayName && m.displayName !== m.username ? `<span class="muted">· ${escapeHtml(m.displayName)}</span>` : ''}
          <span class="comp-discord-member-reason">${escapeHtml(m.matchReason)}</span>
        </span>`
    )
    .join('');

  const msgRows = (d.messages || [])
    .slice(0, 30)
    .map(
      (m) => `<article class="comp-discord-msg">
        <header class="comp-discord-msg-head">
          <span class="comp-evidence-cat">${escapeHtml(m.matchLabel || m.matchType)}</span>
          <span class="muted">${escapeHtml(m.channelLabel || '')} · ${formatTs(m.ts)}</span>
        </header>
        <p class="comp-discord-msg-author"><strong>${escapeHtml(m.authorName || m.authorUsername || '—')}</strong>${m.authorUsername && m.authorName !== m.authorUsername ? ` <span class="muted">@${escapeHtml(m.authorUsername)}</span>` : ''}</p>
        <p class="comp-discord-msg-body">${escapeHtml(String(m.content || '').slice(0, 400))}</p>
      </article>`
    )
    .join('');

  const stats = d.stats || {};

  return `<div class="panel comp-discord-panel" id="comp-discord-panel" data-player-uuid="${escapeHtml(uuid)}">
    <div class="panel-head">${icon('chat')} Discord scan
      ${d.scannedAt ? `<span class="muted">· ${formatTs(d.scannedAt)}</span>` : ''}
    </div>
    <div class="panel-body comp-discord-body">
      ${compDiscordStatusBanner(d)}
      <div class="comp-discord-layout">
        <section class="comp-discord-config">
          <h4 class="comp-discord-subhead">${icon('tune')} Match identity</h4>
          <p class="muted comp-discord-hint">Set their real Discord identity. MC-name auto-match is optional. Save &amp; rescan refreshes matches and traits.</p>
          <form class="comp-discord-form" id="comp-discord-form" autocomplete="off">
            <input type="hidden" id="comp-disc-uuid" value="${escapeHtml(uuid)}" />
            <input type="hidden" id="comp-disc-mc" value="${escapeHtml(p.username || prof.minecraftUsername || '')}" />
            <div class="comp-discord-fields">
              <label class="comp-discord-field">
                <span>Discord username</span>
                <input type="text" id="comp-disc-username" placeholder="handle (no @)" value="${escapeHtml(prof.discordUsername || '')}" maxlength="32" />
              </label>
              <label class="comp-discord-field">
                <span>Server nickname</span>
                <input type="text" id="comp-disc-nickname" placeholder="Display name in your server" value="${escapeHtml(prof.discordNickname || '')}" maxlength="32" />
              </label>
              <label class="comp-discord-field">
                <span>Discord user ID</span>
                <input type="text" id="comp-disc-userid" class="mono" placeholder="17–20 digit ID or paste &lt;@123&gt;" value="${escapeHtml(prof.discordUserId || '')}" maxlength="24" />
              </label>
            </div>
            <div class="comp-discord-toggles settings-toggles">
              ${themedCheckboxHtml('comp-disc-use-mc', 'Match MC username as Discord author', prof.useMcUsernameMatch !== false, 'When their Discord handle equals their Minecraft name')}
              ${themedCheckboxHtml('comp-disc-exclude-mc', 'Ignore MC username match', prof.excludeAutoDiscordMatch, 'Wrong person shares the same name — uncheck auto-match above')}
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-primary btn-sm" id="comp-disc-save">${icon('refresh')} Save &amp; rescan</button>
            </div>
            <div id="comp-disc-msg" class="settings-msg"></div>
          </form>
        </section>
        <section class="comp-discord-results">
          <div class="comp-discord-stats">
            <div class="comp-discord-stat"><span class="comp-discord-stat-n">${stats.totalMatches ?? 0}</span><span class="muted">matches</span></div>
            <div class="comp-discord-stat"><span class="comp-discord-stat-n">${stats.liveMatches ?? 0}</span><span class="muted">live Discord</span></div>
            <div class="comp-discord-stat"><span class="comp-discord-stat-n">${stats.dbTicketHits ?? 0}</span><span class="muted">tickets / cases</span></div>
            <div class="comp-discord-stat"><span class="comp-discord-stat-n">${stats.messagesScanned ?? 0}</span><span class="muted">msgs scanned</span></div>
          </div>
          ${linked ? `<div class="comp-discord-linked-wrap"><span class="muted">Resolved members:</span><div class="comp-discord-linked">${linked}</div></div>` : ''}
          <div class="comp-discord-messages">${msgRows || '<p class="muted comp-discord-empty">No messages matched — adjust identity fields and rescan.</p>'}</div>
        </section>
      </div>
    </div>
  </div>`;
}

function renderComprehensionPlanPanel(plan, planConfigured) {
  if (!planConfigured) return '';
  if (!plan?.available) {
    const err = plan?.error ? `<span class="error">${escapeHtml(plan.error)}</span>` : 'No data returned.';
    return `<div class="panel comp-plan-panel comp-plan-unavailable">
      <div class="panel-head">${icon('insights')} PlayerPlan analytics</div>
      <div class="panel-body"><p class="muted">PlayerPlan is enabled in settings but this player could not be loaded. ${err}</p></div>
    </div>`;
  }
  const p = plan.player;
  if (!p) return '';

  const flags = [
    p.online ? 'Online now' : null,
    p.banned ? 'Banned' : null,
    p.jailed ? 'Jailed' : null,
    p.muted ? 'Muted' : null,
    p.operator ? 'Operator' : null,
    p.discordLinked ? 'Discord linked' : 'Discord not linked',
  ].filter(Boolean);

  const stat = (label, value) =>
    `<div class="comp-plan-stat"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value ?? '—'))}</dd></div>`;

  const extRows = (plan.player.extensionRows || [])
    .slice(0, 12)
    .map(
      (r) => `<tr><td>${escapeHtml(r.plugin)}</td><td>${escapeHtml(r.label)}</td><td>${escapeHtml(String(r.value ?? '—'))}</td></tr>`
    )
    .join('');

  return `<div class="panel comp-plan-panel">
    <div class="panel-head">${icon('insights')} PlayerPlan analytics <span class="muted">· synced ${formatTs(plan.fetchedAt)}</span></div>
    <div class="panel-body">
      <div class="comp-plan-flags">${flags.map((f) => `<span class="comp-geo-chip">${escapeHtml(f)}</span>`).join('')}</div>
      <dl class="comp-plan-stats">
        ${stat('Total playtime', p.playtimeLabel)}
        ${stat('Active playtime', p.activePlaytimeLabel)}
        ${stat('AFK ratio', `${p.afkRatio}%`)}
        ${stat('Sessions', p.sessionCount)}
        ${stat('Activity index', p.activityIndex)}
        ${stat('Activity group', p.activityGroup || '—')}
        ${stat('Playtime (7d)', p.playtime7dLabel)}
        ${stat('Playtime (30d)', p.playtime30dLabel)}
        ${stat('Sessions (7d / 30d)', `${p.sessions7d} / ${p.sessions30d}`)}
        ${stat('Player kills (7d / 30d)', `${p.playerKills7d} / ${p.playerKills30d}`)}
        ${stat('Deaths (7d)', p.deaths7d)}
        ${stat('Mob kills (30d)', p.mobKills30d)}
        ${stat('KDR (30d)', p.playerKdr30d || '—')}
        ${stat('Favorite server', p.favoriteServer || '—')}
        ${stat('Join address', p.joinAddress || '—')}
        ${stat('Claims', p.claimCount)}
        ${stat('Balance', p.balance != null ? p.balance : '—')}
      </dl>
      ${p.countries?.length ? `<p class="muted">Plan geolocations: ${p.countries.map((c) => escapeHtml(c)).join(', ')}</p>` : ''}
      ${extRows ? `<div class="table-wrap comp-plan-ext-table"><table class="data-table"><thead><tr><th>Plugin</th><th>Field</th><th>Value</th></tr></thead><tbody>${extRows}</tbody></table></div>` : ''}
    </div>
  </div>`;
}

function renderComprehensionActivityBars(activity) {
  const counts = activity?.hourlyCounts;
  if (!counts?.length || !activity?.totalEvents) return '';

  const max = Math.max(...counts, 1);
  const peak = activity.peakHour;
  const peakLabel = peak != null ? formatActivityHourLabel(peak) : '—';

  const bars = counts
    .map((count, h) => {
      const pct = count > 0 ? Math.max(14, Math.round((count / max) * 100)) : 4;
      const isPeak = h === peak && count > 0;
      const label = h % 6 === 0 ? formatActivityHourLabel(h) : '';
      return `<div class="comp-hour-bar" title="${formatActivityHourLabel(h)} — ${count} chat/join event${count === 1 ? '' : 's'}">
        <div class="comp-hour-fill${isPeak ? ' peak' : ''}" style="height:${pct}%"></div>
        <span class="comp-hour-label">${label ? escapeHtml(label) : ''}</span>
      </div>`;
    })
    .join('');

  const returnLabel =
    activity.returnFrequency && activity.returnFrequency !== 'unknown'
      ? ` · Typical return: ${activity.returnFrequency}`
      : '';

  return `<div class="comp-activity-block">
    <p class="comp-activity-heading">When they're usually online</p>
    <p class="muted comp-activity-note">Bars show chat + join activity by hour (your local timezone). Taller = more active.</p>
    <div class="comp-activity-chart" role="img" aria-label="Activity by hour of day">${bars}</div>
    <p class="comp-activity-summary">Most active around <strong>${escapeHtml(peakLabel)}</strong>${escapeHtml(returnLabel)}</p>
  </div>`;
}

function formatComprehensionScoreHistory(h, compact = false) {
  if (!h) return '';
  const fmtDelta = (n) => {
    if (n == null || !Number.isFinite(n)) return '';
    const sign = n > 0 ? '+' : '';
    const cls = n > 0 ? 'comp-delta-up' : n < 0 ? 'comp-delta-down' : 'comp-delta-flat';
    return `<span class="comp-score-delta ${cls}">${sign}${n}</span>`;
  };
  if (h.isFirstScan) {
    return compact
      ? '<p class="comp-score-history muted">First scan recorded</p>'
      : '<p class="comp-score-history muted">First comprehension scan for this player.</p>';
  }
  const parts = [];
  if (h.scoreDelta != null) parts.push(`${fmtDelta(h.scoreDelta)} vs last scan`);
  if (h.scoreDeltaWeek != null) parts.push(`${fmtDelta(h.scoreDeltaWeek)} vs ~7 days ago`);
  if (!parts.length) return '';
  const inner = parts.join(' · ');
  return compact
    ? `<p class="comp-score-history">${inner}</p>`
    : `<p class="comp-score-history muted">Score trend: ${inner}</p>`;
}

function renderComprehensionResults(data) {
  const p = data.player || {};
  const traits = data.traits || {};
  const motives = data.motives || [];
  const briefing = data.briefing || {};
  const geo = data.geo || {};
  const lang = data.language || {};
  const hist = data.history || {};
  const activity = geo.activity || {};
  const quality = data.dataQuality || 0;

  const profileBtn =
    hasPerm('players.profile') && p.uuid
      ? `<button type="button" class="btn btn-ghost btn-sm" id="comp-open-profile" data-player-id="${escapeHtml(p.uuid)}">${icon('person_search')} Full profile</button>`
      : '';
  const lookupBtn = hasPerm('players.lookup')
    ? `<button type="button" class="btn btn-ghost btn-sm" id="comp-open-lookup" data-username="${escapeHtml(p.username || data.query)}">${icon('manage_search')} Player lookup</button>`
    : '';

  const archetypes = (data.archetypes || [])
    .map((a) => `<span class="comp-archetype-pill">${escapeHtml(a.label)} <span class="muted">(${Math.round(a.score)})</span></span>`)
    .join('');

  const motivesHtml = motives.length
    ? motives
        .map(
          (m) => `<div class="comp-motive-card">
          <div class="comp-motive-head"><strong>${escapeHtml(m.label)}</strong><span class="comp-confidence">${Math.round(m.confidence)}%</span></div>
          <ul class="comp-goals">${(m.goals || []).map((g) => `<li>${escapeHtml(g)}</li>`).join('')}</ul>
        </div>`
        )
        .join('')
    : '<p class="muted">No strong motive signals.</p>';

  const evidenceHtml = (data.evidence || []).length
    ? (data.evidence || [])
        .map(
          (e) => `<div class="comp-evidence-item">
          <span class="comp-evidence-cat">${escapeHtml(e.category)}</span>
          ${e.ts ? `<span class="muted">${formatTs(e.ts)} · </span>` : ''}
          ${escapeHtml(e.text)}
        </div>`
        )
        .join('')
    : '<p class="muted">No highlighted evidence snippets.</p>';

  const geoChips = [
    geo.primaryCountry ? `Primary: ${escapeHtml(geo.primaryCountry)}` : '',
    geo.stability != null ? `Stability: ${Math.round(geo.stability)}%` : '',
    geo.vpnSuspicion != null ? `VPN suspicion: ${Math.round(geo.vpnSuspicion)}%` : '',
    activity.returnFrequency ? `Return: ${escapeHtml(activity.returnFrequency)}` : '',
    activity.peakHour != null ? `Peak: ${formatActivityHourLabel(activity.peakHour)}` : '',
  ]
    .filter(Boolean)
    .map((t) => `<span class="comp-geo-chip">${t}</span>`)
    .join('');

  const geoCards = (geo.entries || [])
    .slice(0, 6)
    .map((e) => {
      const g = { ...e, status: 'success' };
      return renderIpGeoCard(g);
    })
    .join('');

  const punishRows = (hist.punishments || [])
    .slice(0, 8)
    .map(
      (pu) => `<tr>
        <td>${escapeHtml(pu.type || '—')}</td>
        <td>${escapeHtml(String(pu.reason || '').slice(0, 80))}</td>
        <td>${formatTs(pu.createdAt)}</td>
      </tr>`
    )
    .join('');

  const tone = lang.dominantTone || 'neutral';
  const toneCls = tone.replace(/_/g, '-');
  const src = data.algorithmSources || {};
  const parts = [];
  if (src.discordMessages > 0) {
    parts.push(`Discord text (${src.discordBlendWeight || 0}% weight, ${src.discordMessages} messages)`);
  }
  if (src.playerPlan) {
    parts.push(`PlayerPlan (${Math.round((src.planBlendWeight || 0.58) * 100)}%)`);
  }
  const blendNote = parts.length
    ? `Traits, motives, and briefing also use: ${parts.join(' · ')}.`
    : '';

  return `<div class="comp-results">
    <div class="comp-disclaimer">${icon('info')} ${escapeHtml(data.disclaimer || 'Algorithmic assessment only.')}${blendNote ? `<br><span class="muted">${escapeHtml(blendNote)}</span>` : ''}</div>
    ${renderComprehensionPlanPanel(data.plan, data.planConfigured)}
    ${renderComprehensionDiscordPanel(data.discord, data.player)}
    <header class="panel comp-hero">
      <div class="panel-body comp-hero-body">
        <div class="comp-hero-main">
          <h2>${escapeHtml(p.username || data.query)}</h2>
          ${p.uuid ? `<p class="mono muted">${escapeHtml(p.uuid)}</p>` : ''}
          <p class="muted">Tenure ${hist.tenureDays != null ? `${hist.tenureDays} days` : '—'} · ${lang.sampleSize || 0} messages analyzed · Generated ${formatTs(data.generatedAt)}</p>
          <div class="comp-hero-actions">${profileBtn}${lookupBtn}</div>
        </div>
        <div class="comp-quality comp-overall-score-wrap">
          <div class="comp-overall-score" title="Higher = lower risk, stronger community signals">${data.overallScore != null ? data.overallScore : '—'}</div>
          <span class="muted">Overall score</span>
          ${formatComprehensionScoreHistory(data.scoreHistory, true)}
        </div>
        <div class="comp-quality">
          <div class="comp-quality-ring" style="--pct:${quality}" data-label="${quality}%"></div>
          <span class="muted">Data quality</span>
        </div>
      </div>
    </header>
    ${hasPerm('ai.view') ? `<div id="comp-ai-panel-host">${renderComprehensionAiPanel(data)}</div>` : ''}
    <div class="comp-grid-2">
      <div class="panel">
        <div class="panel-head">${icon('insights')} Trait profile</div>
        <div class="panel-body"><div class="comp-trait-list">${renderComprehensionTraitBars(traits)}</div></div>
      </div>
      <div class="panel">
        <div class="panel-head">${icon('flag')} Inferred motives & goals</div>
        <div class="panel-body">${motivesHtml}</div>
      </div>
    </div>
    <div class="comp-grid-2">
      <div class="panel">
        <div class="panel-head">${icon('support_agent')} Staff briefing</div>
        <div class="panel-body">
          <p class="comp-briefing-approach"><strong>Approach:</strong> ${escapeHtml(briefing.approach || '—')}</p>
          ${briefing.strengths?.length ? `<p><strong>Strengths</strong></p><ul class="comp-briefing-list">${briefing.strengths.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>` : ''}
          ${briefing.risks?.length ? `<p><strong>Risks</strong></p><ul class="comp-briefing-list">${briefing.risks.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>` : ''}
          ${briefing.tips?.length ? `<p><strong>Tips</strong></p><ul class="comp-briefing-list">${briefing.tips.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>` : ''}
        </div>
      </div>
      <div class="panel">
        <div class="panel-head">${icon('face')} Personality signals</div>
        <div class="panel-body">
          <p class="muted" style="margin-top:0">Dominant tone: <span class="comp-tone-badge ${toneCls}">${escapeHtml(tone)}</span></p>
          <p style="margin:0.65rem 0 0.35rem"><strong>Archetypes</strong></p>
          <div class="comp-archetype-pills">${archetypes || '<span class="muted">—</span>'}</div>
          <dl class="comp-lang-stats" style="margin-top:0.85rem">
            <div class="comp-lang-stat"><dt>Toxicity</dt><dd>${Math.round(lang.toxicity || 0)}</dd></div>
            <div class="comp-lang-stat"><dt>Cooperation</dt><dd>${Math.round(lang.cooperation || 0)}</dd></div>
            <div class="comp-lang-stat"><dt>PM ratio</dt><dd>${Math.round(lang.pmRatio || 0)}%</dd></div>
            <div class="comp-lang-stat"><dt>Questions</dt><dd>${Math.round(lang.questionRate || 0)}%</dd></div>
          </dl>
        </div>
      </div>
    </div>
    <div class="comp-grid-2">
      <div class="panel">
        <div class="panel-head">${icon('public')} Geo & activity</div>
        <div class="panel-body">
          <div class="comp-geo-summary">${geoChips || '<span class="muted">No geo data</span>'}</div>
          ${geo.countries?.length ? `<p class="muted">Countries: ${geo.countries.map((c) => `${escapeHtml(c.name)} (${c.count})`).join(', ')}</p>` : ''}
          <div class="ip-geo-grid">${geoCards || '<span class="muted">No IP geo lookups</span>'}</div>
          ${renderComprehensionActivityBars(activity)}
        </div>
      </div>
      <div class="panel">
        <div class="panel-head">${icon('receipt_long')} Evidence snippets</div>
        <div class="panel-body"><div class="comp-evidence-list">${evidenceHtml}</div></div>
      </div>
    </div>
    ${
      punishRows
        ? `<div class="panel comp-history-mini"><div class="panel-head">${icon('gavel')} Recent punishments</div>
        <div class="panel-body table-wrap"><table class="data-table"><thead><tr><th>Type</th><th>Reason</th><th>When</th></tr></thead><tbody>${punishRows}</tbody></table></div></div>`
        : ''
    }
  </div>`;
}

function formatPlanActiveMs(ms) {
  if (!ms) return '—';
  return formatDuration(Number(ms));
}

function renderComprehensionLeaderboard(data) {
  if (!data?.players?.length) {
    return `<p class="muted comp-leaderboard-placeholder">No players ranked. Enable PlayerPlan in Settings and ensure <code>/v1/playersTable</code> returns data.</p>`;
  }
  const rows = data.players
    .map((p) => {
      const scoreClass =
        p.overallScore >= 70
          ? 'comp-lb-score-high'
          : p.overallScore >= 45
            ? 'comp-lb-score-mid'
            : 'comp-lb-score-low';
      return `<tr class="comp-lb-row">
        <td class="comp-lb-rank">${p.rank}</td>
        <td><strong>${escapeHtml(p.username)}</strong>${p.country ? `<span class="muted"> · ${escapeHtml(p.country)}</span>` : ''}</td>
        <td><span class="comp-lb-score ${scoreClass}">${p.overallScore}</span></td>
        <td class="muted">${escapeHtml(p.primaryArchetype || '—')}</td>
        <td class="muted">${formatPlanActiveMs(p.playtimeActive)}</td>
        <td>${p.activityIndex != null ? Number(p.activityIndex).toFixed(1) : '—'}</td>
        <td class="muted">${p.dataQuality ?? 0}%</td>
        <td><button type="button" class="btn btn-ghost btn-sm comp-lb-open" data-username="${escapeHtml(p.username)}">${icon('psychology')} Report</button></td>
      </tr>`;
    })
    .join('');
  const updatedAt = data.cacheSavedAt || data.generatedAt;
  const refreshH = data.refreshIntervalHours ?? 3;
  const cacheNote = data.cached
    ? `Cached${data.stale ? ' · refresh queued' : ''} · last scan ${formatTs(updatedAt)} · auto-refresh every ${refreshH}h`
    : `Scanned ${formatTs(updatedAt)}`;
  const meta = `Top ${data.playerCount || data.players.length} by Plan active playtime · ranked by overall score · ${cacheNote}${data.planServer ? ` · ${escapeHtml(data.planServer)}` : ''}`;
  return `<p class="muted comp-leaderboard-meta">${meta}</p>
    <div class="table-wrap comp-leaderboard-table-wrap">
      <table class="data-table comp-leaderboard-table">
        <thead><tr>
          <th>#</th><th>Player</th><th>Score</th><th>Archetype</th><th>Active play</th><th>Activity</th><th>Quality</th><th></th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function loadComprehensionLeaderboard(refresh = false) {
  const body = $('#comp-leaderboard-body');
  if (!body) return;
  if (state.comprehensionLeaderboardLoading) return;

  if (!refresh && state.comprehensionLeaderboard?.players?.length) {
    body.innerHTML = renderComprehensionLeaderboard(state.comprehensionLeaderboard);
    bindComprehensionLeaderboard();
    return;
  }

  state.comprehensionLeaderboardLoading = true;
  body.innerHTML = `<p class="muted comp-leaderboard-placeholder">${
    refresh ? 'Rescanning top 30 players…' : 'Loading top 30…'
  }</p>`;
  try {
    const data = await api(
      `/players/comprehension/leaderboard?${refresh ? 'refresh=1&' : ''}_=${Date.now()}`
    );
    state.comprehensionLeaderboard = data;
    body.innerHTML = renderComprehensionLeaderboard(data);
    bindComprehensionLeaderboard();
  } catch (err) {
    body.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
  } finally {
    state.comprehensionLeaderboardLoading = false;
  }
}

function bindComprehensionLeaderboard() {
  const panel = $('#comp-leaderboard-panel');
  if (!panel || panel.dataset.lbBound) return;
  panel.dataset.lbBound = '1';
  $('#comp-leaderboard-refresh')?.addEventListener('click', () => {
    loadComprehensionLeaderboard(true);
  });
  panel.addEventListener('click', (e) => {
    const btn = e.target.closest('.comp-lb-open');
    if (!btn) return;
    e.preventDefault();
    const u = btn.dataset.username?.trim();
    if (!u) return;
    openComprehensionFromLeaderboard(u);
  });
}

async function openComprehensionFromLeaderboard(username) {
  state.comprehensionQuery = username;
  state.comprehensionData = null;
  const input = $('#comprehension-input');
  if (input) input.value = username;
  document.getElementById('comprehension-results')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  await runPlayerComprehension(username, state.comprehensionServerFilter || undefined);
}

async function runPlayerComprehension(query, serverFilter) {
  const results = $('#comprehension-results');
  if (!results) return;
  state.comprehensionQuery = query;
  state.comprehensionAi = null;
  setPanelLoading(results, 'Analyzing player signals');
  try {
    let path = `/players/comprehension?username=${encodeURIComponent(query)}&_=${Date.now()}`;
    if (serverFilter !== undefined && serverFilter !== null) {
      path += `&server=${encodeURIComponent(serverFilter)}`;
    }
    const data = await api(path);
    state.comprehensionData = data;
    results.innerHTML = renderComprehensionResults(data);
    bindComprehensionResults(data);
  } catch (err) {
    state.comprehensionData = null;
    results.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
  }
}

function bindComprehensionDiscordSave() {
  const btn = $('#comp-disc-save');
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = '1';
  btn.addEventListener('click', async () => {
    const msg = $('#comp-disc-msg');
    const uuid = $('#comp-disc-uuid')?.value?.trim();
    const mc = $('#comp-disc-mc')?.value?.trim();
    if (!uuid) {
      if (msg) msg.innerHTML = '<span class="error">Player UUID missing — cannot save.</span>';
      return;
    }
    try {
      if (msg) msg.innerHTML = '<span class="muted">Saving and rescanning…</span>';
      btn.disabled = true;
      await api('/players/discord-profile', {
        method: 'PUT',
        body: JSON.stringify({
          uuid,
          minecraftUsername: mc,
          discordUsername: $('#comp-disc-username')?.value?.trim() || '',
          discordNickname: $('#comp-disc-nickname')?.value?.trim() || '',
          discordUserId: $('#comp-disc-userid')?.value?.trim() || '',
          useMcUsernameMatch: readThemedCheckbox('comp-disc-use-mc'),
          excludeAutoDiscordMatch: readThemedCheckbox('comp-disc-exclude-mc'),
        }),
      });
      state.comprehensionData = null;
      await runPlayerComprehension(
        state.comprehensionQuery || mc,
        state.comprehensionServerFilter || undefined
      );
      if (msg) msg.innerHTML = '<span style="color:var(--success)">Saved — analysis refreshed.</span>';
    } catch (e) {
      if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
    } finally {
      btn.disabled = false;
    }
  });
}

function bindComprehensionResults(data) {
  const panel = $('#comp-discord-panel');
  if (panel) bindThemedCheckboxes(panel);
  bindComprehensionDiscordSave();
  if (hasPerm('ai.view')) {
    refreshComprehensionAiPanel(data);
    bindComprehensionAiPanel(data);
  }
  $('#comp-open-profile')?.addEventListener('click', () => {
    const id = $('#comp-open-profile')?.dataset.playerId;
    if (!id) return;
    state.view = 'players';
    state.profilePlayer = id;
    render();
  });
  $('#comp-open-lookup')?.addEventListener('click', () => {
    const u = $('#comp-open-lookup')?.dataset.username;
    if (!u) return;
    state.view = 'player-lookup';
    state.lookupQuery = u;
    state.lookupData = null;
    render();
  });
}

function loadPlayerComprehensionView() {
  const form = $('#comprehension-form');
  const input = $('#comprehension-input');
  const results = $('#comprehension-results');
  if (!form) return;

  const lbBody = $('#comp-leaderboard-body');
  if (lbBody) {
    if (state.comprehensionLeaderboard) {
      lbBody.innerHTML = renderComprehensionLeaderboard(state.comprehensionLeaderboard);
      bindComprehensionLeaderboard();
    } else if (!state.comprehensionLeaderboardLoading) {
      loadComprehensionLeaderboard(false);
    }
  }

  if (!form.dataset.bound) {
    form.dataset.bound = '1';
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = input?.value?.trim();
      const hint = $('#comp-search-hint');
      if (!q || q.length < 2) {
        if (hint) {
          hint.innerHTML =
            '<span class="error">Enter at least 2 characters, then press <strong>Analyze</strong>.</span>';
        }
        return;
      }
      if (hint) {
        hint.innerHTML =
          'Enter a player and press <strong>Analyze</strong> to generate a staff briefing.';
      }
      await runPlayerComprehension(q, state.comprehensionServerFilter || undefined);
    });
  }

  if (state.comprehensionQuery && input) input.value = state.comprehensionQuery;

  if (state.comprehensionData && results) {
    results.innerHTML = renderComprehensionResults(state.comprehensionData);
    bindComprehensionResults(state.comprehensionData);
    return;
  }

  if (state.comprehensionQuery && results && !results.querySelector('.comp-results')) {
    runPlayerComprehension(state.comprehensionQuery, state.comprehensionServerFilter || undefined);
  }
}

async function runPlayerLookup(query, serverFilter) {
  const results = $('#player-lookup-results');
  if (!results) return;
  state.lookupQuery = query;
  setPanelLoading(results, 'Searching all records');
  try {
    const data = await fetchPlayerLookupData(query, serverFilter);
    results.innerHTML = renderPlayerLookupResults(data);
    bindPlayerLookupResults(data);
  } catch (err) {
    state.lookupData = null;
    results.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
  }
}

function bindPlayerLookupResults(data) {
  const u = data.player?.username || data.query;
  if (u) loadPlayerTimeline(u, $('#lookup-timeline-host'));
  $('#lookup-chat-server')?.addEventListener('change', (e) => {
    const server = e.target.value;
    state.lookupServerFilter = server;
    if (state.lookupQuery) runPlayerLookup(state.lookupQuery, server);
  });
  $('#lookup-open-profile')?.addEventListener('click', () => {
    const id = $('#lookup-open-profile')?.dataset.playerId;
    if (!id) return;
    state.view = 'players';
    state.profilePlayer = id;
    render();
  });
  $('#lookup-open-comprehension')?.addEventListener('click', () => {
    const u = $('#lookup-open-comprehension')?.dataset.username;
    if (!u) return;
    state.view = 'player-comprehension';
    state.comprehensionQuery = u;
    state.comprehensionData = null;
    render();
  });
  $$('[data-case-id]').forEach((btn) => {
    if (!btn.closest('#player-lookup-results')) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      navigateToPunishmentCase(btn.getAttribute('data-case-id'));
    });
  });
  $$('[data-ticket-id]').forEach((btn) => {
    if (!btn.closest('#player-lookup-results')) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      navigateToTicket(btn.getAttribute('data-ticket-id'));
    });
  });
}

function loadPlayerLookupView() {
  const form = $('#player-lookup-form');
  const input = $('#player-lookup-input');
  const results = $('#player-lookup-results');
  if (!form || form.dataset.bound) return;
  form.dataset.bound = '1';
  results.innerHTML =
    '<p class="player-lookup-empty muted">Enter a Minecraft username or UUID and press Search.</p>';
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = input?.value?.trim();
    if (!q || q.length < 2) {
      results.innerHTML = '<p class="error">Enter at least 2 characters.</p>';
      return;
    }
    const server =
      state.lookupServerFilter ||
      state.settings?.chatDefaultServer ||
      '';
    await runPlayerLookup(q, server || undefined);
  });
  if (state.lookupQuery && state.lookupData && results && !results.querySelector('.lookup-results')) {
    results.innerHTML = renderPlayerLookupResults(state.lookupData);
    bindPlayerLookupResults(state.lookupData);
  }
}

async function loadPlayers() {
  if (!hasPerm('players.profile')) {
    $('#player-list').innerHTML =
      '<span class="error">You need <code>players.profile</code> permission to view player records.</span>';
    return;
  }

  if (hasPerm('staff.settings.manage')) loadPlayerBlacklistAdmin();

  state.profileTab = state.profileTab || 'overview';
  state.profileData = null;

  const search = $('#player-search');
  const load = async () => {
    const q = search?.value?.trim() || '';
    try {
      const data = await api(q ? `/players?q=${encodeURIComponent(q)}` : '/players');
      const players = data.players || [];
      const countEl = $('#players-count');
      if (countEl) countEl.textContent = `(${players.length})`;

      $('#player-list').innerHTML = players.length
        ? players.map((p) => renderPlayersListItem(p, state.profilePlayer)).join('')
        : '<span class="muted">No players in database yet — chat and joins are saved automatically when StaffBridge is connected.</span>';

      $$('.player-list-item').forEach((btn) => {
        btn.addEventListener('click', () => openPlayerProfile(btn.dataset.playerId));
      });
    } catch (e) {
      $('#player-list').innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
    }
  };

  if (!search?.dataset.bound) {
    search.dataset.bound = '1';
    search.addEventListener('input', () => {
      clearTimeout(state._playerSearchTimer);
      state._playerSearchTimer = setTimeout(load, 280);
    });
  }
  const refreshBtn = $('#players-refresh');
  if (refreshBtn && !refreshBtn.dataset.bound) {
    refreshBtn.dataset.bound = '1';
    refreshBtn.addEventListener('click', load);
  }
  await load();
  if (state.profilePlayer) openPlayerProfile(state.profilePlayer);
}

function renderIpGeoCard(g) {
  if (!g) return '';
  if (g.private) {
    return `<div class="ip-geo-card ip-geo-private">
      <div class="ip-geo-ip mono">${escapeHtml(g.ip)}</div>
      <p class="muted">${escapeHtml(g.message || 'Private / local network')}</p>
    </div>`;
  }
  if (g.status === 'fail' || g.status === 'error') {
    return `<div class="ip-geo-card ip-geo-error">
      <div class="ip-geo-ip mono">${escapeHtml(g.ip)}</div>
      <p class="error">${escapeHtml(g.message || 'Lookup failed')}</p>
    </div>`;
  }
  const loc = [g.city, g.regionName, g.country].filter(Boolean).join(', ') || 'Unknown location';
  const coords =
    g.lat != null && g.lon != null
      ? `<a href="https://www.openstreetmap.org/?mlat=${g.lat}&mlon=${g.lon}#map=10/${g.lat}/${g.lon}" target="_blank" rel="noopener" class="ip-geo-map-link">${icon('map')} ${g.lat}, ${g.lon}</a>`
      : '';
  return `<div class="ip-geo-card">
    <div class="ip-geo-head">
      <span class="ip-geo-ip mono">${escapeHtml(g.ip)}</span>
      ${g.countryCode ? `<span class="ip-geo-flag">${escapeHtml(g.countryCode)}</span>` : ''}
    </div>
    <div class="ip-geo-loc"><strong>${escapeHtml(loc)}</strong></div>
    <dl class="ip-geo-dl">
      <dt>ISP</dt><dd>${escapeHtml(g.isp || '—')}</dd>
      <dt>Organization</dt><dd>${escapeHtml(g.org || '—')}</dd>
      <dt>ASN</dt><dd class="mono">${escapeHtml(g.as || '—')}</dd>
      <dt>Region</dt><dd>${escapeHtml(g.regionName || '—')}${g.region ? ` (${escapeHtml(g.region)})` : ''}</dd>
      <dt>Timezone</dt><dd>${escapeHtml(g.timezone || '—')}</dd>
      ${g.zip ? `<dt>Postal</dt><dd>${escapeHtml(g.zip)}</dd>` : ''}
    </dl>
    ${coords}
    <p class="muted ip-geo-cached">Cached ${formatTs(g.cachedAt)} · via ip-api.com</p>
  </div>`;
}

function renderIpOverviewTable(ips) {
  if (!ips?.length) return '<span class="muted">No IPs logged yet</span>';
  return `<table class="data-table profile-table"><thead><tr><th>IP address</th><th>Joins</th><th>Servers</th><th>First seen</th><th>Last seen</th></tr></thead>
    <tbody>${ips
      .map(
        (i) => `<tr>
          <td class="mono">${escapeHtml(i.ip)}</td>
          <td>${i.joinCount}</td>
          <td>${escapeHtml((i.servers || []).join(', ') || '—')}</td>
          <td>${formatTs(i.firstSeen)}</td>
          <td>${formatTs(i.lastSeen)}</td>
        </tr>`
      )
      .join('')}</tbody></table>`;
}

function renderIpSessionsTable(sessions) {
  return `<div class="profile-sessions">${(sessions || [])
    .map(
      (sess) => `<div class="profile-session-row">
        <span class="mono">${escapeHtml(sess.ip)}</span>
        <span class="muted">${escapeHtml(sess.serverName || sess.serverId || '')}</span>
        <span class="muted">${formatTs(sess.ts)}</span>
      </div>`
    )
    .join('') || '<span class="muted">No join sessions logged</span>'}</div>`;
}

async function renderIpSubContent(data) {
  const el = $('#ip-sub-body');
  if (!el) return;
  const sub = state.profileIpSubTab || 'overview';

  if (sub === 'overview') {
    el.innerHTML = renderIpOverviewTable(data.ips);
    return;
  }
  if (sub === 'sessions') {
    el.innerHTML = renderIpSessionsTable(data.sessions);
    return;
  }
  if (sub === 'geo') {
    const ips = [...new Set((data.ips || []).map((i) => i.ip).filter(Boolean))];
    if (!ips.length) {
      el.innerHTML = '<span class="muted">No IPs to look up</span>';
      return;
    }
    const cacheKey = ips.sort().join(',');
    if (state.profileGeoCache?.key === cacheKey) {
      el.innerHTML = `<div class="ip-geo-grid">${state.profileGeoCache.results.map(renderIpGeoCard).join('')}</div>`;
      return;
    }
    el.innerHTML = '<span class="muted">Looking up ISP &amp; region info…</span>';
    try {
      const res = await api('/players/geo/lookup', {
        method: 'POST',
        body: JSON.stringify({ ips }),
      });
      state.profileGeoCache = { key: cacheKey, results: res.results || [] };
      el.innerHTML = `<div class="ip-geo-grid">${state.profileGeoCache.results.map(renderIpGeoCard).join('')}</div>`;
    } catch (e) {
      el.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
    }
  }
}

function renderPlayerIpsTab(body, data) {
  if (!canViewPlayerIps()) {
    body.innerHTML =
      '<span class="muted">You need <code>players.view_ip</code> permission to view player IP addresses.</span>';
    return;
  }
  state.profileIpSubTab = state.profileIpSubTab || 'overview';
  const subs = [
    ['overview', 'Overview'],
    ['geo', 'Geolocation'],
    ['sessions', 'Join log'],
  ];
  body.innerHTML = `
    <div class="ip-subtabs">
      ${subs
        .map(
          ([k, label]) =>
            `<button type="button" class="ip-subtab ${state.profileIpSubTab === k ? 'active' : ''}" data-ipsub="${k}">${escapeHtml(label)}</button>`
        )
        .join('')}
    </div>
    <div id="ip-sub-body" class="ip-sub-body"></div>`;
  $$('.ip-subtab', body).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.profileIpSubTab = btn.dataset.ipsub;
      $$('.ip-subtab', body).forEach((b) => b.classList.toggle('active', b.dataset.ipsub === state.profileIpSubTab));
      renderIpSubContent(data);
    });
  });
  renderIpSubContent(data);
}

async function openPlayerProfile(id) {
  state.profilePlayer = id;
  state.profileTab = state.profileTab || 'overview';
  state.profileIpSubTab = 'overview';
  state.profileGeoCache = null;
  const root = $('#player-profile');
  const head = $('#profile-head');
  setPanelLoading(root, 'Loading player profile');
  $$('.player-list-item').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.playerId === id);
  });
  try {
    const data = await api(`/players/${id}`);
    state.profileData = data;
    state.profileChatServer = null;
    const p = data.player;
    const compHeadBtn = hasPerm('players.comprehension')
      ? ` <button type="button" class="btn btn-ghost btn-sm" id="profile-open-comprehension">${icon('psychology')} Comprehension</button>`
      : '';
    head.innerHTML = `${icon('badge')} ${escapeHtml(p.username)} <span class="mono muted profile-uuid">${escapeHtml(p.uuid)}</span>${compHeadBtn}`;

    const tabs = [
      ['overview', 'Overview'],
      ['all', 'All chat'],
      ['chat', 'Global'],
      ['pm', 'PMs'],
      ...(canViewPlayerIps() ? [['ips', 'IPs']] : []),
      ...(canViewPlayerIps() ? [['alts', 'Alts']] : []),
      ['punish', 'Punishments'],
    ];
    if (!canViewPlayerIps() && (state.profileTab === 'ips' || state.profileTab === 'alts')) {
      state.profileTab = 'overview';
    }
    root.innerHTML = `
      <div class="profile-tabs">${tabs
        .map(
          ([k, label]) =>
            `<button type="button" class="ptab ${state.profileTab === k ? 'active' : ''}" data-ptab="${k}">${escapeHtml(label)}</button>`
        )
        .join('')}</div>
      <div class="profile-tab-scroll" id="profile-tab-body"></div>`;
    $$('.ptab', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.profileTab = btn.dataset.ptab;
        if (btn.dataset.ptab !== 'ips') state.profileIpSubTab = 'overview';
        $$('.ptab', root).forEach((b) => b.classList.toggle('active', b.dataset.ptab === state.profileTab));
        renderProfileTab(state.profileData);
      });
    });
    $('#profile-open-comprehension')?.addEventListener('click', () => {
      state.view = 'player-comprehension';
      state.comprehensionQuery = p.username;
      state.comprehensionData = null;
      render();
    });
    renderProfileTab(data);
  } catch (e) {
    root.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

function renderProfileTab(data) {
  const body = $('#profile-tab-body');
  if (!body || !data) return;
  const p = data.player;
  const s = data.stats || {};

  switch (state.profileTab) {
    case 'all':
      renderProfileChatTab(body, data.allMessages || []);
      break;
    case 'chat':
      renderProfileChatTab(body, data.messages || []);
      break;
    case 'pm':
      renderProfileChatTab(body, data.privateMessages || []);
      break;
    case 'ips':
      renderPlayerIpsTab(body, data);
      break;
    case 'alts':
      if (!canViewPlayerIps()) {
        body.innerHTML =
          '<span class="muted">You need <code>players.view_ip</code> permission to view alts linked by IP.</span>';
        break;
      }
      body.innerHTML =
        Object.entries(data.altsByIp || {})
          .map(
            ([ip, alts]) => `<div class="alt-block">
              <h4 class="mono alt-ip">${escapeHtml(ip)}</h4>
              <div class="alt-names">${alts
                .map(
                  (a) =>
                    `<button type="button" class="btn btn-ghost btn-sm alt-link" data-player-id="${escapeHtml(encodeURIComponent(a.uuid))}">${escapeHtml(a.username)}</button>`
                )
                .join('')}</div>
            </div>`
          )
          .join('') || '<span class="muted">No alts detected on shared IPs</span>';
      $$('.alt-link', body).forEach((btn) =>
        btn.addEventListener('click', () => openPlayerProfile(btn.dataset.playerId))
      );
      break;
    case 'punish':
      body.innerHTML = renderPunishmentHistory(data.punishments);
      break;
    default:
      body.innerHTML = `<div class="profile-overview">
        <div class="profile-stat-grid">
          <div class="profile-stat"><span class="profile-stat-val">${s.totalMessages ?? 0}</span><span class="profile-stat-label">Messages</span></div>
          <div class="profile-stat"><span class="profile-stat-val">${s.pmMessages ?? 0}</span><span class="profile-stat-label">PMs</span></div>
          ${
            canViewPlayerIps()
              ? `<div class="profile-stat"><span class="profile-stat-val">${s.uniqueIps ?? 0}</span><span class="profile-stat-label">Unique IPs</span></div>
          <div class="profile-stat"><span class="profile-stat-val">${s.altIps ?? 0}</span><span class="profile-stat-label">IPs w/ alts</span></div>`
              : ''
          }
          <div class="profile-stat"><span class="profile-stat-val">${s.punishments ?? 0}</span><span class="profile-stat-label">Punishments</span></div>
          <div class="profile-stat"><span class="profile-stat-val">${s.uniqueServers ?? 0}</span><span class="profile-stat-label">Servers</span></div>
        </div>
        <dl class="profile-dl">
          <dt>UUID</dt><dd class="mono">${escapeHtml(p.uuid)}</dd>
          <dt>First seen</dt><dd>${formatTs(p.firstSeen)}</dd>
          <dt>Last seen</dt><dd>${formatTs(p.lastSeen)}</dd>
        </dl>
        <p class="muted profile-hint">Data is stored in the panel database from StaffBridge chat, joins, and punishments.</p>
      </div>`;
  }
}

function formatConsoleLine(line) {
  const lvl = (line.level || 'INFO').toLowerCase();
  const cls = lvl.includes('error') || lvl.includes('severe') ? 'log-error' : lvl.includes('warn') ? 'log-warn' : 'log-info';
  const t = new Date(line.ts).toLocaleTimeString();
  const msg = ansiToHtml(line.message || '');
  return `<div class="console-line ${cls}"><span class="time">[${t}]</span> <span class="lvl">${escapeHtml(line.level || '')}</span> <span class="console-msg">${msg}</span></div>`;
}

function consoleLineKey(l) {
  if (l.id != null) return `id:${l.id}`;
  return `${l.ts}:${l.message}`;
}

function bumpConsoleCursor(lines, cursor = {}) {
  let ts = Number(cursor.ts) || 0;
  let id = Number(cursor.id) || 0;
  for (const l of lines || []) {
    const nextTs = Number(l.ts);
    const nextId = Number(l.id);
    if (Number.isFinite(nextTs) && nextTs > ts) ts = nextTs;
    if (Number.isFinite(nextId) && nextId > id) id = nextId;
  }
  return { ts, id };
}

function appendConsoleDom(el, fullReplace) {
  if (!el) return;
  if (fullReplace) {
    el.innerHTML = '';
    state.consoleRenderedKeys = new Set();
  }
  let added = 0;
  for (const l of state.consoleBuffer) {
    const key = consoleLineKey(l);
    if (state.consoleRenderedKeys.has(key)) continue;
    state.consoleRenderedKeys.add(key);
    el.insertAdjacentHTML('beforeend', formatConsoleLine(l));
    added++;
  }
  if (!state.consoleBuffer.length && fullReplace) {
    el.innerHTML = '<span class="muted">Waiting for console output…</span>';
  }
  if (state.consoleFollow && (fullReplace || added > 0)) {
    el.scrollTop = el.scrollHeight;
  }
}

async function pollConsole(forceFull) {
  const el = $('#console-log');
  if (!el || !state.consoleServer || state.consoleView !== 'live') return;
  try {
    let path = `/console?server=${encodeURIComponent(state.consoleServer)}&limit=500`;
    const fullRefresh = forceFull || !state.consoleSinceId;
    if (!fullRefresh) path += `&sinceId=${state.consoleSinceId}`;
    const data = await api(path);
    const lines = data.lines || [];
    if (fullRefresh) {
      state.consoleBuffer = lines;
      appendConsoleDom(el, true);
    } else if (lines.length) {
      const seen = new Set(state.consoleBuffer.map(consoleLineKey));
      for (const l of lines) {
        const k = consoleLineKey(l);
        if (!seen.has(k)) {
          state.consoleBuffer.push(l);
          seen.add(k);
        }
      }
      appendConsoleDom(el, false);
    }
    if (lines.length) {
      state.consoleEmptyPolls = 0;
      const next = bumpConsoleCursor(lines, { ts: state.consoleSince, id: state.consoleSinceId });
      state.consoleSince = next.ts;
      state.consoleSinceId = next.id;
    } else if (!fullRefresh) {
      state.consoleEmptyPolls = (state.consoleEmptyPolls || 0) + 1;
      if (state.consoleEmptyPolls >= 4) {
        state.consoleEmptyPolls = 0;
        state.consoleSinceId = 0;
        return pollConsole(true);
      }
    }
  } catch (e) {
    if (!state.consoleBuffer.length) el.textContent = e.message;
  }
}

async function sendConsoleCommand() {
  if (!hasPerm('console.send') || !state.consoleServer) return;
  const cmd = $('#console-cmd')?.value?.trim();
  if (!cmd) return;
  try {
    await api('/console', {
      method: 'POST',
      body: JSON.stringify({ serverId: state.consoleServer, command: cmd }),
    });
    $('#console-cmd').value = '';
    pollConsole(true);
  } catch (e) {
    alert(e.message);
  }
}

async function loadAdminServers() {
  const root = $('#admin-servers');
  try {
    const data = await api('/admin/servers');
    const servers = data.servers || [];
    const panel = data.panel || {};
    const canEditPanel = hasPerm('staff.settings.manage');

    const panelSection = `
      <section class="servers-panel-config">
        <h3>${icon('dns')} Panel connection</h3>
        <p class="muted">The <strong>web UI</strong> and <strong>API</strong> run on separate ports. Minecraft plugins connect to the <strong>API</strong> WebSocket. Use public URLs your browser and game servers can actually reach.</p>
        <div class="servers-config-grid">
          <label>Panel port (web UI)</label>
          <input type="number" id="cfg-panel-port" min="1024" max="65535" value="${panel.panelPort || 3848}" ${canEditPanel ? '' : 'disabled'} />
          <label>Panel public URL</label>
          <input type="url" id="cfg-panel-public-url" value="${escapeHtml(panel.panelPublicUrl || '')}" placeholder="http://your-host:3848" ${canEditPanel ? '' : 'disabled'} />
          <label>API port</label>
          <input type="number" id="cfg-api-port" min="1024" max="65535" value="${panel.apiPort || 3847}" ${canEditPanel ? '' : 'disabled'} />
          <label>API public URL</label>
          <input type="url" id="cfg-api-public-url" value="${escapeHtml(panel.apiPublicUrl || '')}" placeholder="http://your-host:3847" ${canEditPanel ? '' : 'disabled'} />
          <label>Bridge token</label>
          <input type="password" id="panel-bridge-token" placeholder="${escapeHtml(panel.bridgeTokenMasked || '••••')}" autocomplete="off" ${canEditPanel ? '' : 'disabled'} />
          <label>Panel URL</label>
          <span class="mono muted">${escapeHtml(panel.panelWebUrl || '')}</span>
          <label>API URL</label>
          <span class="mono muted">${escapeHtml(panel.apiWebUrl || '')}</span>
          <label>Bridge WS</label>
          <span class="mono muted">${escapeHtml(panel.bridgeWsBase || '')}</span>
          <label>Trust proxy (Cloudflare / nginx)</label>
          <label class="toggle-row"><input type="checkbox" id="cfg-trust-proxy" ${panel.trustProxy ? 'checked' : ''} ${canEditPanel ? '' : 'disabled'} /> Trust <code>X-Forwarded-*</code> headers</label>
          <label>CORS allowed hostnames</label>
          <textarea id="cfg-cors-hostnames" rows="3" placeholder="panel.example.com&#10;*.normalsurvival.com" ${canEditPanel ? '' : 'disabled'}>${escapeHtml((panel.cors?.allowedHostnames || []).join('\n'))}</textarea>
          <label>CORS allowed origins (optional)</label>
          <textarea id="cfg-cors-origins" rows="2" placeholder="https://panel.example.com" ${canEditPanel ? '' : 'disabled'}>${escapeHtml((panel.cors?.allowedOrigins || []).join('\n'))}</textarea>
        </div>
        <p class="muted" style="margin-top:8px;font-size:0.8rem">Public URLs are used for OAuth and the browser API base — they are <strong>not</strong> forced to match listen ports. Hostnames here allow cross-origin API calls (any port/scheme on that host).</p>
        ${canEditPanel ? `<button type="button" class="btn btn-primary btn-sm" id="panel-config-save" style="margin-top:12px">Save panel config</button>
          <p class="muted" style="margin-top:8px;font-size:0.8rem">Changing ports requires restarting (<code>npm start</code>). Open the panel at the <strong>panel URL</strong> above. Token/API URL updates apply to new plugin connections immediately.</p>` : '<p class="muted" style="margin-top:8px">Only owners can change ports, URLs, and token.</p>'}
        <div id="panel-config-msg"></div>
      </section>`;

    const addSection = `
      <section class="servers-add">
        <h3>${icon('add')} Link a server</h3>
        <p class="muted">Register a server id here, then paste the generated config into StaffBridge on that Minecraft instance. The <strong>server id</strong> must match <code>server-id</code> in the plugin config.</p>
        <div class="servers-config-grid">
          <label>Server id</label>
          <input type="text" id="new-server-slug" placeholder="survival" pattern="[a-z][a-z0-9_-]*" />
          <label>Display name</label>
          <input type="text" id="new-server-name" placeholder="Survival" />
          <label>Bridge type</label>
          <select id="new-server-type">
            <option value="paper">Paper / Spigot (StaffBridge)</option>
            <option value="velocity">Velocity proxy</option>
          </select>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="new-server-add" style="margin-top:10px">${icon('link')} Add server</button>
        <div id="servers-msg"></div>
      </section>`;

    const listSection = `
      <section class="servers-list">
        <h3>Linked servers (${servers.length})</h3>
        ${servers.length ? servers.map((s) => renderServerCard(s)).join('') : '<p class="muted">No servers linked yet. Add one above.</p>'}
      </section>`;

    root.innerHTML = `<div class="servers-page">${panelSection}${addSection}${listSection}</div>`;

    $('#panel-config-save')?.addEventListener('click', savePanelConfig);
    $('#new-server-add')?.addEventListener('click', addLinkedServer);
    bindServerCardEvents();
  } catch (e) {
    root.textContent = e.message;
  }
}

function renderServerCard(s) {
  const status = s.online
    ? '<span class="tag online">online</span>'
    : '<span class="tag">offline</span>';
  const reg = s.registered
    ? ''
    : '<span class="tag unregistered">connected — not registered</span>';
  const last = s.lastSeen ? `<span class="muted">Last seen ${new Date(s.lastSeen).toLocaleString()}</span>` : '';
  const snippet =
    s.bridgeType === 'velocity' ? s.velocitySnippet || s.pluginSnippet : s.pluginSnippet;
  return `<div class="server-card" data-slug="${escapeHtml(s.slug)}">
    <div class="server-card-head">
      <strong>${escapeHtml(s.displayName)}</strong>
      <span class="mono muted">${escapeHtml(s.slug)}</span>
      ${status} ${reg} ${last}
    </div>
    <div class="server-card-fields">
      <label>Display name</label>
      <input class="srv-display" value="${escapeHtml(s.displayName)}" />
      <label>Chat in panel</label>
      <label class="toggle-row"><input type="checkbox" class="srv-chat" ${s.chatEnabled ? 'checked' : ''} /> Show chat</label>
      <label>Expected type</label>
      <select class="srv-type">
        <option value="paper" ${s.bridgeType === 'paper' ? 'selected' : ''}>Paper / Spigot</option>
        <option value="velocity" ${s.bridgeType === 'velocity' ? 'selected' : ''}>Velocity</option>
      </select>
      <label>Notes</label>
      <input class="srv-notes" value="${escapeHtml(s.notes || '')}" placeholder="Optional" />
    </div>
    <div class="server-snippet">
      <label>Plugin config snippet</label>
      <pre class="srv-snippet-pre">${escapeHtml(snippet || '')}</pre>
      <button type="button" class="btn btn-ghost btn-sm srv-copy-snippet">${icon('content_copy')} Copy snippet</button>
      <button type="button" class="btn btn-ghost btn-sm srv-copy-url">${icon('content_copy')} Copy WS URL</button>
    </div>
    <div class="server-card-actions">
      ${s.registered ? `<button type="button" class="btn btn-primary btn-sm srv-save">Save</button>
        <button type="button" class="btn btn-ghost btn-sm srv-delete">Remove</button>` : `<button type="button" class="btn btn-primary btn-sm srv-register">Register this connection</button>`}
    </div>
  </div>`;
}

function bindServerCardEvents() {
  $$('.srv-save').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('.server-card');
      const slug = card.dataset.slug;
      try {
        await api(`/admin/servers/${slug}`, {
          method: 'PATCH',
          body: JSON.stringify({
            displayName: card.querySelector('.srv-display')?.value,
            chatEnabled: card.querySelector('.srv-chat')?.checked,
            bridgeType: card.querySelector('.srv-type')?.value,
            notes: card.querySelector('.srv-notes')?.value,
          }),
        });
        showServersMsg('Saved.', 'success');
        loadAdminServers();
      } catch (e) {
        showServersMsg(e.message, 'error');
      }
    });
  });
  $$('.srv-delete').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('.server-card');
      const slug = card.dataset.slug;
      if (!confirm(`Remove server "${slug}" from the panel?`)) return;
      try {
        await api(`/admin/servers/${slug}`, { method: 'DELETE' });
        loadAdminServers();
      } catch (e) {
        showServersMsg(e.message, 'error');
      }
    });
  });
  $$('.srv-register').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('.server-card');
      const slug = card.dataset.slug;
      try {
        await api('/admin/servers', {
          method: 'POST',
          body: JSON.stringify({
            slug,
            displayName: card.querySelector('.srv-display')?.value || slug,
            bridgeType: card.querySelector('.srv-type')?.value,
            chatEnabled: card.querySelector('.srv-chat')?.checked,
          }),
        });
        loadAdminServers();
      } catch (e) {
        showServersMsg(e.message, 'error');
      }
    });
  });
  $$('.srv-copy-snippet').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pre = btn.closest('.server-card')?.querySelector('.srv-snippet-pre');
      if (pre) {
        navigator.clipboard?.writeText(pre.textContent);
        showServersMsg('Snippet copied.', 'success');
      }
    });
  });
  $$('.srv-copy-url').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const slug = btn.closest('.server-card')?.dataset.slug;
      try {
        const { servers } = await api('/admin/servers');
        const s = servers.find((x) => x.slug === slug);
        if (s?.connectUrl) {
          navigator.clipboard?.writeText(s.connectUrl);
          showServersMsg('WebSocket URL copied.', 'success');
        }
      } catch (e) {
        showServersMsg(e.message, 'error');
      }
    });
  });
}

function showServersMsg(text, kind) {
  const el = $('#servers-msg');
  if (!el) return;
  el.innerHTML =
    kind === 'error'
      ? `<span class="error">${escapeHtml(text)}</span>`
      : `<span style="color:var(--success)">${escapeHtml(text)}</span>`;
}

async function savePanelConfig() {
  const msg = $('#panel-config-msg');
  const btn = $('#panel-config-save');
  try {
    if (btn) btn.disabled = true;
    if (msg) msg.innerHTML = '<span class="muted">Saving…</span>';
    const splitLines = (el) =>
      String(el?.value || '')
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    const body = {
      panelPort: Number($('#cfg-panel-port')?.value),
      panelPublicUrl: $('#cfg-panel-public-url')?.value?.trim(),
      apiPort: Number($('#cfg-api-port')?.value),
      apiPublicUrl: $('#cfg-api-public-url')?.value?.trim(),
      trustProxy: !!$('#cfg-trust-proxy')?.checked,
      cors: {
        allowedHostnames: splitLines($('#cfg-cors-hostnames')),
        allowedOrigins: splitLines($('#cfg-cors-origins')),
      },
    };
    const token = $('#panel-bridge-token')?.value?.trim();
    if (token) body.bridgeToken = token;
    const res = await api('/admin/panel-config', { method: 'PUT', body: JSON.stringify(body) });
    let text = 'Panel config saved to config.json.';
    if (res.requiresRestart) {
      text += ' Restart the panel for port changes to take effect.';
    }
    if (msg) msg.innerHTML = `<span style="color:var(--success)">${escapeHtml(text)}</span>`;
    $('#panel-bridge-token').value = '';
    loadAdminServers();
  } catch (e) {
    if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function addLinkedServer() {
  const slug = $('#new-server-slug')?.value?.trim();
  const displayName = $('#new-server-name')?.value?.trim();
  const bridgeType = $('#new-server-type')?.value;
  if (!slug) return showServersMsg('Enter a server id', 'error');
  try {
    await api('/admin/servers', {
      method: 'POST',
      body: JSON.stringify({ slug, displayName: displayName || slug, bridgeType }),
    });
    $('#new-server-slug').value = '';
    $('#new-server-name').value = '';
    showServersMsg('Server linked. Copy the config snippet into StaffBridge.', 'success');
    loadAdminServers();
  } catch (e) {
    showServersMsg(e.message, 'error');
  }
}

async function loadAdminSessions() {
  try {
    const { sessions } = await api('/admin/sessions');
    $('#admin-sessions').innerHTML = `<table class="data-table"><thead><tr><th>User</th><th>IP</th><th>Browser</th><th>Last</th></tr></thead>
      <tbody>${sessions.map((s) => `<tr><td>${escapeHtml(s.username)}</td><td class="mono">${escapeHtml(s.ip || '')}</td>
        <td>${escapeHtml(s.browser || '')}</td><td>${new Date(s.lastSeen).toLocaleString()}</td></tr>`).join('')}</tbody></table>`;
  } catch (e) {
    $('#admin-sessions').textContent = e.message;
  }
}

async function loadAdminLogins() {
  try {
    const { logs } = await api('/admin/login-logs?limit=80');
    $('#admin-logins').innerHTML = `<table class="data-table"><thead><tr><th>Time</th><th>User</th><th>OK</th><th>IP</th><th>Browser</th></tr></thead>
      <tbody>${logs.map((l) => `<tr><td>${new Date(l.ts).toLocaleString()}</td><td>${escapeHtml(l.username)}</td>
        <td>${l.success ? '✓' : '✗'}</td><td class="mono">${escapeHtml(l.ip || '')}</td><td>${escapeHtml(l.browser || '')}</td></tr>`).join('')}</tbody></table>`;
  } catch (e) {
    $('#admin-logins').textContent = e.message;
  }
}

let punishConfigDraft = [];

function punishServerOptions(servers, selected) {
  const opts = `<option value="">First online server</option>`;
  const srvOpts = (servers || [])
    .map(
      (s) =>
        `<option value="${escapeHtml(s.slug)}" ${selected === s.slug ? 'selected' : ''}>${escapeHtml(s.displayName)} (${escapeHtml(s.slug)})${s.online ? ' · online' : ''}</option>`
    )
    .join('');
  return opts + srvOpts;
}

function renderPunishActionCard(a, idx, servers, placeholders) {
  const mode = a.mode === 'console' ? 'console' : 'bridge';
  const ph = (placeholders || [])
    .map((p) => `<code>${escapeHtml(p.key)}</code>`)
    .join(' ');
  return `<div class="punish-action-card" data-idx="${idx}">
    <div class="punish-action-head">
      <strong>Action #${idx + 1}</strong>
      <button type="button" class="btn btn-ghost btn-sm punish-remove" data-idx="${idx}">${icon('delete')}</button>
    </div>
    <div class="punish-action-grid">
      <label>ID <span class="muted">(slug, used in API)</span></label>
      <input class="pa-id" value="${escapeHtml(a.id)}" placeholder="mute" />
      <label>Button label</label>
      <input class="pa-label" value="${escapeHtml(a.label)}" />
      <label>Permission</label>
      <input class="pa-perm" value="${escapeHtml(a.permission)}" placeholder="punish.mute" />
      <label>Button style</label>
      <select class="pa-btn">
        <option value="btn-ghost" ${a.buttonClass === 'btn-ghost' ? 'selected' : ''}>Ghost</option>
        <option value="btn-warn" ${a.buttonClass === 'btn-warn' ? 'selected' : ''}>Warn</option>
        <option value="btn-danger" ${a.buttonClass === 'btn-danger' ? 'selected' : ''}>Danger</option>
        <option value="btn-primary" ${a.buttonClass === 'btn-primary' ? 'selected' : ''}>Primary</option>
      </select>
      <label>Target server</label>
      <select class="pa-server">${punishServerOptions(servers, a.serverId)}</select>
      <label>Execution mode</label>
      <select class="pa-mode">
        <option value="bridge" ${mode === 'bridge' ? 'selected' : ''}>StaffBridge built-in</option>
        <option value="console" ${mode === 'console' ? 'selected' : ''}>Console commands</option>
      </select>
      <label class="pa-bridge-wrap" style="${mode === 'console' ? 'display:none' : ''}">Bridge type</label>
      <input class="pa-bridge pa-bridge-wrap" style="${mode === 'console' ? 'display:none' : ''}" value="${escapeHtml(a.bridgeType || a.id)}" placeholder="mute, ban, kick…" />
      <label class="pa-cmd-wrap" style="${mode !== 'console' ? 'display:none' : ''}">Commands <span class="muted">(one per line)</span></label>
      <textarea class="pa-cmds pa-cmd-wrap" rows="4" style="${mode !== 'console' ? 'display:none' : ''}" placeholder="lp user {player} mute {duration}m {reason}">${escapeHtml((a.commands || []).join('\n'))}</textarea>
      <label class="toggle-row"><input type="checkbox" class="pa-dur" ${a.needsDuration ? 'checked' : ''} /> Requires duration (minutes)</label>
      <label>History log type</label>
      <input class="pa-history" value="${escapeHtml(a.historyType || a.id)}" />
      <label>Deactivates type <span class="muted">(for unmute/unban)</span></label>
      <input class="pa-deact" value="${escapeHtml(a.deactivates || '')}" placeholder="mute" />
    </div>
    <p class="muted punish-ph-hint">Placeholders: ${ph}</p>
  </div>`;
}

function collectPunishConfigFromDom() {
  return $$('.punish-action-card').map((card) => {
    const mode = card.querySelector('.pa-mode')?.value || 'bridge';
    const cmds = card.querySelector('.pa-cmds')?.value || '';
    const deact = card.querySelector('.pa-deact')?.value?.trim();
    return {
      id: card.querySelector('.pa-id')?.value?.trim(),
      label: card.querySelector('.pa-label')?.value?.trim(),
      permission: card.querySelector('.pa-perm')?.value?.trim(),
      buttonClass: card.querySelector('.pa-btn')?.value || 'btn-ghost',
      serverId: card.querySelector('.pa-server')?.value || null,
      mode,
      bridgeType: card.querySelector('.pa-bridge')?.value?.trim(),
      commands: cmds.split('\n').map((c) => c.trim()).filter(Boolean),
      needsDuration: !!card.querySelector('.pa-dur')?.checked,
      historyType: card.querySelector('.pa-history')?.value?.trim(),
      deactivates: deact || null,
    };
  });
}

async function loadAdminPunishments() {
  const root = $('#admin-punishments');
  try {
    const data = await api('/admin/punishment-config');
    punishConfigDraft = data.actions || [];
    const placeholders = data.placeholders || [];
    const servers = data.servers || [];

    root.innerHTML = `
      <p class="muted">Configure what each punishment button does. Use <strong>Console commands</strong> to run plugin commands (LuckPerms, LiteBans, etc.) on a specific linked server. Use <strong>StaffBridge built-in</strong> for mutes/bans stored by the bridge plugin on that server.</p>
      <div class="punish-config-actions">
        <button type="button" class="btn btn-ghost btn-sm" id="punish-reset-defaults">Restore defaults</button>
        <button type="button" class="btn btn-ghost btn-sm" id="punish-add-action">${icon('add')} Add action</button>
      </div>
      <div id="punish-config-list"></div>
      <button type="button" class="btn btn-primary" id="punish-config-save">Save punishment config</button>
      <div id="punish-config-msg"></div>`;

    const list = $('#punish-config-list');
    const renderList = () => {
      list.innerHTML = punishConfigDraft
        .map((a, i) => renderPunishActionCard(a, i, servers, placeholders))
        .join('');
      bindPunishConfigCards(servers, placeholders);
    };
    renderList();

    $('#punish-add-action')?.addEventListener('click', () => {
      punishConfigDraft.push({
        id: `custom_${punishConfigDraft.length + 1}`,
        label: 'New action',
        permission: 'punish.mute',
        buttonClass: 'btn-ghost',
        serverId: null,
        mode: 'console',
        bridgeType: '',
        commands: ['say Punished {player} for {reason}'],
        needsDuration: false,
        historyType: 'custom',
        deactivates: null,
      });
      renderList();
    });

    $('#punish-reset-defaults')?.addEventListener('click', () => {
      if (!confirm('Restore default punishment actions? Unsaved changes will be lost.')) return;
      punishConfigDraft = structuredClone(data.defaults || []);
      renderList();
    });

    $('#punish-config-save')?.addEventListener('click', async () => {
      const msg = $('#punish-config-msg');
      const btn = $('#punish-config-save');
      try {
        if (btn) btn.disabled = true;
        punishConfigDraft = collectPunishConfigFromDom();
        if (msg) msg.innerHTML = '<span class="muted">Saving…</span>';
        const res = await api('/admin/punishment-config', {
          method: 'PUT',
          body: JSON.stringify({ actions: punishConfigDraft }),
        });
        punishConfigDraft = res.actions || punishConfigDraft;
        if (msg) msg.innerHTML = '<span style="color:var(--success)">Saved. Discord /mc choices updated if bot is online.</span>';
        renderList();
      } catch (e) {
        if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  } catch (e) {
    root.textContent = e.message;
  }
}

function bindPunishConfigCards(servers, placeholders) {
  $$('.punish-action-card .pa-mode').forEach((sel) => {
    sel.addEventListener('change', () => {
      const card = sel.closest('.punish-action-card');
      const console = sel.value === 'console';
      card.querySelectorAll('.pa-bridge-wrap').forEach((el) => {
        el.style.display = console ? 'none' : '';
      });
      card.querySelectorAll('.pa-cmd-wrap').forEach((el) => {
        el.style.display = console ? '' : 'none';
      });
    });
  });
  $$('.punish-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      punishConfigDraft = collectPunishConfigFromDom();
      punishConfigDraft.splice(idx, 1);
      const list = $('#punish-config-list');
      list.innerHTML = punishConfigDraft
        .map((a, i) => renderPunishActionCard(a, i, servers, placeholders))
        .join('');
      bindPunishConfigCards(servers, placeholders);
    });
  });
}

const DEFAULT_TICKET_STATUSES = [
  'open',
  'pending',
  'waiting',
  'in_progress',
  'resolved',
  'closed',
];

function isTicketTerminalStatusUi(status) {
  const s = String(status || '').toLowerCase();
  return s === 'closed' || s === 'resolved';
}

function ticketStatusPill(status) {
  const s = escapeHtml(status || 'open');
  return `<span class="ticket-status-pill status-${s}">${s}</span>`;
}

const DEFAULT_CASE_STATUSES = [
  'unknown',
  'open',
  'mute',
  'tempban',
  'ban',
  'warn',
  'kick',
  'resolved',
  'closed',
];

const DEFAULT_CASE_TYPES = [
  'unknown',
  'mute',
  'unmute',
  'warn',
  'kick',
  'ban',
  'tempban',
  'unban',
  'ipban',
  'ipunban',
];

function renderForumTagMapRow(row, options, idx, field) {
  const isType = field === 'type';
  const value = isType ? row?.type || 'unknown' : row?.status || 'open';
  const opts = (options || (isType ? DEFAULT_CASE_TYPES : DEFAULT_CASE_STATUSES))
    .map(
      (s) =>
        `<option value="${escapeHtml(s)}"${s === value ? ' selected' : ''}>${escapeHtml(s)}</option>`
    )
    .join('');
  const nameHint = row?.tagName ? ` title="${escapeHtml(row.tagName)}"` : '';
  const selectClass = isType ? 'forum-tag-type' : 'forum-tag-status';
  const rowClass = isType ? 'forum-tag-type-map-row' : 'forum-tag-status-map-row';
  return `<div class="forum-tag-map-row ${rowClass}" data-map-field="${field}" data-idx="${idx}">
    <input type="text" class="forum-tag-id select-sm" placeholder="Forum tag ID" value="${escapeHtml(row?.tagId || '')}"${nameHint} />
    <span class="forum-tag-name-hint muted">${row?.tagName ? escapeHtml(row.tagName) : ''}</span>
    <select class="${selectClass} select-sm">${opts}</select>
    <button type="button" class="btn btn-ghost btn-sm forum-tag-remove" title="Remove">${icon('close')}</button>
  </div>`;
}

function renderForumTagMapEditor(tagMap, options, field, defaultRow) {
  const rows = tagMap?.length ? tagMap : [defaultRow];
  return rows.map((row, i) => renderForumTagMapRow(row, options, i, field)).join('');
}

function collectForumTagMapFromDom(container, field) {
  const isType = field === 'type';
  const rows = [];
  const selector = isType ? '.forum-tag-type-map-row' : '.forum-tag-status-map-row';
  $$(selector, container).forEach((row) => {
    const tagId = $('.forum-tag-id', row)?.value?.trim();
    const value = (isType ? $('.forum-tag-type', row) : $('.forum-tag-status', row))?.value?.trim();
    const tagName = $('.forum-tag-name-hint', row)?.textContent?.trim();
    if (!tagId) return;
    if (isType) rows.push({ tagId, type: value || 'unknown', tagName: tagName || '' });
    else rows.push({ tagId, status: value || 'open', tagName: tagName || '' });
  });
  return rows;
}

function bindForumTagMapEditor({ containerId, addBtnId, loadBtnId, options, field, defaultRow, collectLabel }) {
  const container = $(containerId);
  if (!container || container.dataset.bound) return;
  container.dataset.bound = '1';
  const isType = field === 'type';
  const rowSelector = isType ? '.forum-tag-type-map-row' : '.forum-tag-status-map-row';

  $(addBtnId)?.addEventListener('click', () => {
    const idx = $$(rowSelector, container).length;
    container.insertAdjacentHTML('beforeend', renderForumTagMapRow(defaultRow, options, idx, field));
  });

  container.addEventListener('click', (e) => {
    if (!e.target.closest('.forum-tag-remove')) return;
    const row = e.target.closest('.forum-tag-map-row');
    if (row) row.remove();
    if (!container.querySelector(rowSelector)) {
      container.innerHTML = renderForumTagMapRow(defaultRow, options, 0, field);
    }
  });

  $(loadBtnId)?.addEventListener('click', async () => {
    const msg = $('#set-msg');
    const channelId = $('#set-punish-forum-channel')?.value?.trim();
    if (!channelId) {
      if (msg) msg.innerHTML = '<span class="error">Enter a forum channel ID first</span>';
      return;
    }
    try {
      if (msg) msg.innerHTML = panelLoadingHtml('Loading forum tags');
      const data = await api(`/admin/discord/forum-tags?channelId=${encodeURIComponent(channelId)}`);
      const existing = new Set(collectForumTagMapFromDom(container, field).map((r) => r.tagId));
      let added = 0;
      for (const t of data.tags || []) {
        if (existing.has(t.id)) continue;
        const idx = $$(rowSelector, container).length;
        const row = isType
          ? { tagId: t.id, tagName: t.name, type: 'unknown' }
          : { tagId: t.id, tagName: t.name, status: 'unknown' };
        container.insertAdjacentHTML('beforeend', renderForumTagMapRow(row, options, idx, field));
        existing.add(t.id);
        added++;
      }
      if (msg) {
        msg.innerHTML = added
          ? `<span style="color:var(--success)">Added ${added} tag(s) to ${collectLabel}. Set each value and save.</span>`
          : `<span class="muted">No new tags to add to ${collectLabel}.</span>`;
      }
    } catch (e) {
      if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
    }
  });
}

function collectForumStatusTagMapFromDom() {
  return collectForumTagMapFromDom($('#forum-tag-map-rows'), 'status');
}

function collectForumTypeTagMapFromDom() {
  return collectForumTagMapFromDom($('#forum-type-tag-map-rows'), 'type');
}

function renderTicketStatusCategoryEditor(statusCategoryMap, statuses) {
  const map = Object.fromEntries(
    (statusCategoryMap || []).map((r) => [r.status, r.categoryId || ''])
  );
  const list = statuses?.length ? statuses : DEFAULT_TICKET_STATUSES;
  return list
    .map(
      (status) => `<div class="ticket-cat-map-row" data-status="${escapeHtml(status)}">
        <span class="ticket-cat-status"><code>${escapeHtml(status)}</code></span>
        <input type="text" class="ticket-cat-id select-sm" placeholder="Discord category ID (leave empty to skip)" value="${escapeHtml(map[status] || '')}" />
      </div>`
    )
    .join('');
}

function collectTicketStatusCategoryMapFromDom(container) {
  const scope = container || document;
  const out = [];
  $$('.ticket-cat-map-row', scope).forEach((row) => {
    const status = row.dataset.status;
    const categoryId = $('.ticket-cat-id', row)?.value?.trim();
    if (status && categoryId) out.push({ status, categoryId });
  });
  return out;
}

async function loadAdminSettings() {
  try {
    const { settings, caseStatuses, caseTypes, discordLogin: dLogin } = await api('/admin/settings');
    const statuses = caseStatuses?.length ? caseStatuses : DEFAULT_CASE_STATUSES;
    const punishTypes = caseTypes?.length ? caseTypes : DEFAULT_CASE_TYPES;
    let serverOpts = '<option value="">All servers (no default)</option>';
    let filesServerOpts = '<option value="">First online backend</option>';
    try {
      const { servers } = await api('/admin/servers');
      serverOpts += (servers || [])
        .map(
          (s) =>
            `<option value="${escapeHtml(s.slug)}" ${settings.chatDefaultServer === s.slug ? 'selected' : ''}>${escapeHtml(s.displayName || s.slug)}</option>`
        )
        .join('');
    } catch {
      serverOpts += (state.servers || [])
        .map(
          (s) =>
            `<option value="${escapeHtml(s.serverId)}" ${settings.chatDefaultServer === s.serverId ? 'selected' : ''}>${escapeHtml(s.serverName || s.serverId)}</option>`
        )
        .join('');
    }
    try {
      const { servers: live } = await api('/console/servers');
      filesServerOpts += (live || [])
        .filter((s) => s.bridgeType !== 'velocity')
        .map(
          (s) =>
            `<option value="${escapeHtml(s.serverId)}" ${settings.filesDefaultServer === s.serverId ? 'selected' : ''}>${escapeHtml(s.serverName || s.serverId)}</option>`
        )
        .join('');
    } catch {
      filesServerOpts += (state.serverList || [])
        .filter((s) => s.bridgeType !== 'velocity')
        .map(
          (s) =>
            `<option value="${escapeHtml(s.serverId)}" ${settings.filesDefaultServer === s.serverId ? 'selected' : ''}>${escapeHtml(s.serverName || s.serverId)}</option>`
        )
        .join('');
    }
    let discordCardHtml = '';
    let dc = null;
    if (hasPerm('discord.bot.manage')) {
      dc = await api('/discord/bot/config').catch(() => null);
      discordCardHtml = `
          <section class="settings-card settings-card-wide">
            <div class="settings-card-head">${icon('smart_toy')} Discord bot</div>
            <div class="settings-card-body">
              <p class="muted settings-hint">Use the <strong>Bot</strong> tab to message channels. Enable <strong>Message Content</strong> and <strong>Server Members</strong> intents in the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">Developer Portal</a>.</p>
              <div class="discord-config-status ${dc?.connected ? 'online' : 'offline'}">
                <span class="dot"></span>
                ${dc?.connected ? `Connected as <strong>${escapeHtml(dc.bot?.tag || '')}</strong>` : 'Not connected'}
                ${dc?.guild ? ` · ${escapeHtml(dc.guild.name)}` : ''}
              </div>
              <div class="settings-toggles">${themedCheckboxHtml('dc-enabled', 'Bot enabled', dc?.enabled, 'Save & reconnect after changing')}</div>
              <label>Bot token</label>
              <input type="password" id="dc-token" data-token-set="${dc?.tokenSet ? '1' : '0'}" placeholder="${dc?.tokenSet ? dc.tokenMasked : 'Paste bot token'}" autocomplete="off" />
              <div class="settings-field-row">
                <div><label>Application / Client ID</label>
                <input type="text" id="dc-client-id" value="${escapeHtml(dc?.clientId || '')}" placeholder="Client ID" /></div>
                <div><label>Guild / Server ID</label>
                <input type="text" id="dc-guild-id" value="${escapeHtml(dc?.guildId || '')}" placeholder="Server ID" /></div>
              </div>
              ${dc?.inviteUrl ? `<label>Bot invite link</label>
                <div class="invite-url-row">
                  <input type="text" id="dc-invite" readonly value="${escapeHtml(dc.inviteUrl)}" />
                  <button type="button" class="btn btn-ghost btn-sm" id="dc-copy-invite">${icon('content_copy')}</button>
                </div>` : '<p class="muted settings-hint">Set Client ID to generate an invite link.</p>'}
              <div class="btn-row">
                <button type="button" class="btn btn-primary" id="dc-save-bot">Save &amp; reconnect</button>
                <button type="button" class="btn btn-ghost" id="dc-restart-bot">Restart bot</button>
              </div>
              <div id="dc-config-msg"></div>
            </div>
          </section>`;
    }
    $('#admin-settings').innerHTML = `
      <div class="settings-page">
        <header class="settings-page-head">
          <h2>${icon('tune')} Panel settings</h2>
          <p class="muted">Configure chat, access, public records, and Discord integrations.</p>
        </header>
        <div class="settings-grid">
          <section class="settings-card">
            <div class="settings-card-head">${icon('chat')} Chat &amp; dashboard</div>
            <div class="settings-card-body">
              <div class="settings-toggles">${themedCheckboxHtml('set-inv', 'Inventory page', settings.inventoryEnabled, 'Show the inventory tab for staff with permission')}
              ${themedCheckboxHtml('set-ar', 'Chat auto-refresh', settings.chatAutoRefresh, 'Poll live chat automatically')}</div>
              <div class="settings-toggles" style="margin-top:12px">${themedCheckboxHtml('set-economy-monitor', 'Economy anomaly monitor', settings.economyMonitorEnabled !== false, 'Snapshot online inventories and flag suspicious item gains')}
              </div>
              <label>Economy snapshot interval (minutes)</label>
              <input type="number" id="set-economy-min" min="5" max="60" value="${settings.economySnapshotMinutes || 10}" />
              <p class="muted settings-hint">Requires a connected Paper server bridge. Custom item rarities are managed on the Economy tab.</p>
              <div class="settings-toggles" style="margin-top:12px">${themedCheckboxHtml('set-world-geo-auto', 'World map auto-geocode', settings.worldGeoAutoEnabled !== false, 'Resolve pending join IPs in the background for the World tab')}</div>
              <label>World geocode interval (minutes)</label>
              <input type="number" id="set-world-geo-min" min="1" max="60" value="${settings.worldGeoAutoIntervalMinutes || 5}" />
              <label>IPs per geocode run (max 45)</label>
              <input type="number" id="set-world-geo-batch" min="1" max="45" value="${settings.worldGeoAutoBatchSize || 20}" />
              <p class="muted settings-hint">Uses ip-api.com rate limits. Restart the panel after changing the interval.</p>
              <label>Chat refresh interval (seconds)</label>
              <input type="number" id="set-sec" min="1" value="${settings.chatRefreshSeconds || 2}" />
              <label>Default chat server</label>
              <select id="set-chat-server" class="select-sm">${serverOpts}</select>
              <p class="muted settings-hint">Live chat and dashboard preview filter to this server when set.</p>
              <label>Default files server (Velocity proxy)</label>
              <select id="set-files-server" class="select-sm">${filesServerOpts}</select>
              <p class="muted settings-hint">Backend Paper server used for Server → Files when the proxy is selected.</p>
            </div>
          </section>
          <section class="settings-card">
            <div class="settings-card-head">${icon('shield')} Panel access</div>
            <div class="settings-card-body">
              <div class="settings-toggles">${themedCheckboxHtml('set-ip-enabled', 'Restrict panel login by IP', settings.ipAllowlistEnabled, 'Only listed IPs can sign in')}</div>
              <label>Allowed IP addresses</label>
              <textarea id="set-ip-list" class="settings-textarea" rows="5" placeholder="203.0.113.10&#10;192.168.1.0/24&#10;10.0.0.*">${escapeHtml(settings.ipAllowlistRaw || '')}</textarea>
              <p class="muted settings-hint">One per line. IPv4, CIDR, or <code>.*</code> prefixes. <code>127.0.0.1</code> is always allowed.</p>
              <label>Login session lifetime (hours)</label>
              <input type="number" id="set-session-ttl" min="0.25" max="168" step="0.25" value="${settings.sessionTtlHours || 1}" />
            </div>
          </section>
          <section class="settings-card settings-card-wide">
            <div class="settings-card-head">${icon('login')} Discord sign-in</div>
            <div class="settings-card-body">
              <p class="muted settings-hint">Replace username/password login with Discord OAuth. Uses the same <strong>Application / Client ID</strong> and <strong>Guild ID</strong> as the bot below. Add redirect URL in the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">Developer Portal</a> → OAuth2 → Redirects.</p>
              <label>OAuth redirect URL (copy to Discord)</label>
              <div class="invite-url-row">
                <input type="text" id="dc-oauth-redirect" readonly value="${escapeHtml(dLogin?.oauthCallbackUrl || '')}" />
                <button type="button" class="btn btn-ghost btn-sm" id="dc-copy-oauth-redirect">${icon('content_copy')}</button>
              </div>
              <div class="discord-config-status ${dLogin?.configured ? 'online' : 'offline'}" style="margin-top:12px">
                <span class="dot"></span>
                ${dLogin?.configured ? 'Discord login ready' : dLogin?.enabled ? 'Incomplete — set Client ID, Guild ID, and client secret' : 'Disabled'}
              </div>
              <div class="settings-toggles">
                ${themedCheckboxHtml('set-dc-login', 'Enable Discord login', settings.discordLoginEnabled, 'Show Discord sign-in on the login page')}
                ${themedCheckboxHtml('set-dc-register', 'Allow auto-register', settings.discordLoginAllowRegister, 'Create a staff account for new Discord users with the required role')}
                ${themedCheckboxHtml('set-dc-password', 'Allow password fallback', settings.discordLoginAllowPassword !== false, 'Keep username/password form when Discord login is on')}
              </div>
              <div class="settings-field-row">
                <div>
                  <label>OAuth client secret</label>
                  <input type="password" id="dc-oauth-secret" placeholder="${dLogin?.clientSecretSet ? '•••••••• (saved — paste to replace)' : 'Paste client secret from Developer Portal'}" autocomplete="off" />
                </div>
                <div>
                  <label>New staff group (auto-register)</label>
                  <input type="text" id="dc-login-register-group" value="${escapeHtml(settings.discordLoginRegisterGroup || 'helper')}" placeholder="helper" />
                </div>
              </div>
              <label>Required Discord role ID (optional)</label>
              <input type="text" id="dc-login-required-role" value="${escapeHtml(settings.discordLoginRequiredRoleId || '')}" placeholder="Leave empty to allow any server member" />
              <p class="muted settings-hint">Users must have this role in your Discord server to sign in or register. Enable <strong>Server Members Intent</strong> on the bot if you use role checks.</p>
              <div class="settings-toggles" style="margin-top:16px">
                ${themedCheckboxHtml('set-dc-whitelist', 'Restrict to whitelisted Discord user IDs', settings.discordLoginWhitelistEnabled, 'Only listed IDs can use Discord sign-in')}
              </div>
              <label>Allowed Discord user IDs</label>
              <textarea id="dc-login-user-whitelist" class="settings-textarea" rows="5" placeholder="123456789012345678&#10;987654321098765432">${escapeHtml(settings.discordLoginUserIdWhitelistRaw || '')}</textarea>
              <p class="muted settings-hint">One snowflake ID per line (Developer Mode → right-click user → Copy User ID). Mentions like <code>&lt;@123&gt;</code> are accepted. When whitelist is enabled, only these accounts can sign in — including existing staff.</p>
            </div>
          </section>
          <section class="settings-card settings-card-wide">
            <div class="settings-card-head">${icon('confirmation_number')} Ticket auto-reply</div>
            <div class="settings-card-body">
              <p class="muted settings-hint">Optional static welcome message for new tickets. This is separate from the per-ticket AI auto-response toggle inside each ticket.</p>
              <div class="settings-toggles">${themedCheckboxHtml('set-ticket-auto-reply', 'Enable static welcome reply', !!settings.ticketAutoReplyEnabled, 'Post a plain welcome message when a ticket is created')}</div>
              <label>Static welcome message</label>
              <textarea id="set-ticket-auto-msg" class="settings-textarea" rows="6">${escapeHtml(settings.ticketAutoReplyMessage || '')}</textarea>
              <p class="muted settings-hint">Leave empty to use the default “staff will respond shortly” message. New installs default this off.</p>
              <h4 class="settings-subhead" style="margin-top:20px">AI auto-response defaults</h4>
              <p class="muted settings-hint">Applied to each new Discord ticket. AI turns off automatically when staff or another participant types in the channel (per-ticket toggles can still override afterward).</p>
              <div class="settings-toggles">
                ${themedCheckboxHtml('set-ticket-ai-default', 'AI auto-response on for new tickets', !!settings.ticketAiAutoReplyDefaultEnabled, 'Enable Ollama auto-replies when the ticket opener messages')}
                ${themedCheckboxHtml('set-ticket-ai-keep-default', 'Keep responding on for new tickets', !!settings.ticketAiAutoReplyKeepRespondingDefault, 'Continue AI replies to the opener until someone else joins the ticket')}
              </div>
              <h4 class="settings-subhead" style="margin-top:20px">Closed ticket archive forum</h4>
              <p class="muted settings-hint">Optional Discord forum or text channel. When a ticket is moved to <code>closed</code> or <code>resolved</code>, StaffPanel creates a transcript thread there and removes the live ticket channel.</p>
              <label>Archive forum / channel ID or URL</label>
              <input type="text" id="set-ticket-archive-forum" value="${escapeHtml(settings.ticketArchiveForumChannelId || '')}" placeholder="https://discord.com/channels/…" />
              <label style="margin-top:14px">Archive transcript webhook URL (optional)</label>
              <input type="password" id="set-ticket-archive-webhook" value="${escapeHtml(settings.ticketArchiveWebhookUrl || '')}" placeholder="https://discord.com/api/webhooks/…" autocomplete="off" />
              <p class="muted settings-hint">Recommended for forum channels. Create a webhook on the <strong>same forum channel</strong> (Channel settings → Integrations → Webhooks → Copy Webhook URL) and paste it here so archived messages appear with each speaker’s name and avatar. If empty, the bot auto-creates one on that channel (requires Manage Webhooks).</p>
            </div>
          </section>
          <section class="settings-card settings-card-wide">
            <div class="settings-card-head">${icon('tune')} Ticket status presets</div>
            <div class="settings-card-body">
              <p class="muted settings-hint">One status per line. These presets are used in the panel and in the Discord <code>/ticket status</code> command. Required: <code>open</code>, <code>resolved</code>, <code>closed</code>.</p>
              <label>Ticket statuses</label>
              <textarea id="set-ticket-statuses" class="settings-textarea" rows="8">${escapeHtml(settings.ticketStatusesRaw || (settings.ticketStatuses || DEFAULT_TICKET_STATUSES).join('\n'))}</textarea>
              <h4 class="settings-subhead" style="margin-top:20px">Status → Discord category</h4>
              <p class="muted settings-hint">When a ticket status changes (panel or <code>/ticket status</code>), move the ticket channel into the matching category. Leave empty to keep the current category. Channel permission overwrites are preserved.</p>
              <div class="ticket-cat-map-head muted"><span>Status</span><span>Category ID or URL</span></div>
              <div id="ticket-cat-map-rows">${renderTicketStatusCategoryEditor(settings.ticketStatusCategoryMap, settings.ticketStatuses)}</div>
            </div>
          </section>
          <section class="settings-card settings-card-wide">
            <div class="settings-card-head">${icon('insights')} PlayerPlan analytics</div>
            <div class="settings-card-body">
              <p class="muted settings-hint">Connect your <strong>Plan</strong> (Player Analytics) webserver so Player Comprehension can use playtime, sessions, PvP stats, geo, and plugin data (Essentials, LuckPerms, etc.). API docs: <code>GET /v1/player?player=</code> and <code>GET /v1/serverOverview?server=</code></p>
              <div class="settings-toggles">${themedCheckboxHtml('set-plan-enabled', 'Enable PlayerPlan for comprehension', settings.playerPlanEnabled, 'Fetch Plan data when analyzing a player')}</div>
              <label>Plan webserver URL</label>
              <input type="url" id="set-plan-url" value="${escapeHtml(settings.playerPlanBaseUrl || '')}" placeholder="http://216.201.76.231:9068" autocomplete="off" />
              <label>Plan server name</label>
              <input type="text" id="set-plan-server" value="${escapeHtml(settings.playerPlanServerName || '')}" placeholder="Server 1" />
              <p class="muted settings-hint">Must match the server name in Plan exactly (used for server-scoped endpoints).</p>
              <label>Test player (optional)</label>
              <input type="text" id="set-plan-test-player" placeholder="Username to probe on test" maxlength="36" />
              <div class="btn-row" style="margin-top:10px">
                <button type="button" class="btn btn-ghost btn-sm" id="set-plan-test">${icon('link')} Test connection</button>
              </div>
              <div id="set-plan-test-msg" class="settings-msg"></div>
            </div>
          </section>
          <section class="settings-card">
            <div class="settings-card-head">${icon('gavel')} Public punishment records</div>
            <div class="settings-card-body">
              <div class="settings-toggles">
                ${themedCheckboxHtml('set-public-punish', 'Enable public /records page', settings.publicPunishmentsEnabled !== false, 'Public API and records page')}
                ${themedCheckboxHtml('set-hide-staff', 'Hide staff names publicly', settings.publicPunishmentsHideStaff !== false, 'Show as Staff on /records')}
              </div>
            </div>
          </section>
          <section class="settings-card settings-card-wide">
            <div class="settings-card-head">${icon('forum')} Discord punishment forum</div>
            <div class="settings-card-body">
              <p class="muted settings-hint">Forum channel where each punishment has a thread — imported into <strong>Completed punishments</strong>.</p>
              <div class="settings-toggles">${themedCheckboxHtml('set-punish-forum-sync', 'Auto-sync forum threads', settings.punishmentForumAutoSync)}</div>
              <div class="settings-field-row">
                <div><label>Forum / channel ID or URL</label>
                <input type="text" id="set-punish-forum-channel" value="${escapeHtml(settings.punishmentForumChannelId || '')}" placeholder="https://discord.com/channels/…" /></div>
                <div><label>Scan interval (minutes)</label>
                <input type="number" id="set-punish-forum-scan" min="1" max="60" value="${settings.punishmentForumScanMinutes || 3}" /></div>
              </div>
              ${settings.punishmentForumLastScanAt ? `<p class="muted">Last scan: ${new Date(settings.punishmentForumLastScanAt).toLocaleString()} · ${settings.punishmentForumLastScanCount || 0} thread(s)</p>` : ''}
              <button type="button" class="btn btn-ghost btn-sm" id="set-punish-forum-scan-now">${icon('sync')} Scan forum now</button>
              <h4 class="settings-subhead">Forum tag → case status</h4>
              <p class="muted settings-hint">When a thread gets a mapped tag in Discord, the panel case status updates. Changing status in the panel applies the matching tag.</p>
              <div class="forum-tag-map-head muted"><span>Tag ID</span><span>Name</span><span>Panel status</span><span></span></div>
              <div id="forum-tag-map-rows">${renderForumTagMapEditor(settings.punishmentForumTagMap, statuses, 'status', { tagId: '', status: 'open', tagName: '' })}</div>
              <div class="forum-tag-map-actions">
                <button type="button" class="btn btn-ghost btn-sm" id="forum-tag-add">${icon('add')} Add status mapping</button>
                <button type="button" class="btn btn-ghost btn-sm" id="forum-tag-load">${icon('sync')} Load tags (status)</button>
              </div>
              <h4 class="settings-subhead">Forum tag → punishment type</h4>
              <p class="muted settings-hint">Map tags like <em>Ban</em> or <em>Kick</em> to panel types. Thread tag changes sync to the case type; updating type in the panel applies the tag on Discord.</p>
              <div class="forum-tag-map-head muted"><span>Tag ID</span><span>Name</span><span>Panel type</span><span></span></div>
              <div id="forum-type-tag-map-rows">${renderForumTagMapEditor(settings.punishmentForumTypeTagMap, punishTypes, 'type', { tagId: '', type: 'unknown', tagName: '' })}</div>
              <div class="forum-tag-map-actions">
                <button type="button" class="btn btn-ghost btn-sm" id="forum-type-tag-add">${icon('add')} Add type mapping</button>
                <button type="button" class="btn btn-ghost btn-sm" id="forum-type-tag-load">${icon('sync')} Load tags (type)</button>
              </div>
            </div>
          </section>
          ${discordCardHtml}
        </div>
        <div class="settings-footer">
          <button class="btn btn-primary" id="set-save">${icon('save')} Save panel settings</button>
          <div id="set-msg" class="settings-msg"></div>
        </div>
      </div>`;
    bindThemedCheckboxes($('#admin-settings'));
    $('#set-save')?.addEventListener('click', async () => {
      const msg = $('#set-msg');
      const btn = $('#set-save');
      try {
        if (btn) btn.disabled = true;
        if (msg) msg.innerHTML = '<span class="muted">Saving…</span>';
        const data = await api('/admin/settings', {
          method: 'PATCH',
          body: JSON.stringify({
            inventoryEnabled: readThemedCheckbox('set-inv'),
            economyMonitorEnabled: readThemedCheckbox('set-economy-monitor'),
            economySnapshotMinutes: Number($('#set-economy-min')?.value) || 10,
            worldGeoAutoEnabled: readThemedCheckbox('set-world-geo-auto'),
            worldGeoAutoIntervalMinutes: Number($('#set-world-geo-min')?.value) || 5,
            worldGeoAutoBatchSize: Number($('#set-world-geo-batch')?.value) || 20,
            ticketAutoReplyEnabled: readThemedCheckbox('set-ticket-auto-reply'),
            ticketAutoReplyMessage: $('#set-ticket-auto-msg')?.value || '',
            ticketAiAutoReplyDefaultEnabled: readThemedCheckbox('set-ticket-ai-default'),
            ticketAiAutoReplyKeepRespondingDefault: readThemedCheckbox('set-ticket-ai-keep-default'),
            ticketArchiveForumChannelId: $('#set-ticket-archive-forum')?.value?.trim() || '',
            ticketArchiveWebhookUrl: $('#set-ticket-archive-webhook')?.value?.trim() || '',
            chatAutoRefresh: readThemedCheckbox('set-ar'),
            chatRefreshSeconds: Number($('#set-sec').value),
            chatDefaultServer: $('#set-chat-server')?.value || '',
            filesDefaultServer: $('#set-files-server')?.value || '',
            ipAllowlistEnabled: readThemedCheckbox('set-ip-enabled'),
            ipAllowlist: $('#set-ip-list')?.value || '',
            sessionTtlHours: Number($('#set-session-ttl')?.value) || 1,
            publicPunishmentsEnabled: readThemedCheckbox('set-public-punish'),
            publicPunishmentsHideStaff: readThemedCheckbox('set-hide-staff'),
            punishmentForumAutoSync: readThemedCheckbox('set-punish-forum-sync'),
            punishmentForumChannelId: $('#set-punish-forum-channel')?.value?.trim() || '',
            punishmentForumScanMinutes: Number($('#set-punish-forum-scan')?.value) || 3,
            punishmentForumTagMap: collectForumStatusTagMapFromDom(),
            punishmentForumTypeTagMap: collectForumTypeTagMapFromDom(),
            discordLoginEnabled: readThemedCheckbox('set-dc-login'),
            discordLoginAllowRegister: readThemedCheckbox('set-dc-register'),
            discordLoginAllowPassword: readThemedCheckbox('set-dc-password'),
            discordLoginRegisterGroup: $('#dc-login-register-group')?.value?.trim() || 'helper',
            discordLoginRequiredRoleId: $('#dc-login-required-role')?.value?.trim() || '',
            discordLoginWhitelistEnabled: readThemedCheckbox('set-dc-whitelist'),
            discordLoginUserIdWhitelist: $('#dc-login-user-whitelist')?.value || '',
            discordOauthClientSecret: $('#dc-oauth-secret')?.value || '',
            playerPlanEnabled: readThemedCheckbox('set-plan-enabled'),
            playerPlanBaseUrl: $('#set-plan-url')?.value?.trim() || '',
            playerPlanServerName: $('#set-plan-server')?.value?.trim() || '',
            ticketStatuses: $('#set-ticket-statuses')?.value || '',
            ticketStatusCategoryMap: collectTicketStatusCategoryMapFromDom($('#ticket-cat-map-rows')),
          }),
        });
        state.settings = data.settings;
        state.ticketStatuses = data.settings?.ticketStatuses || state.ticketStatuses;
        const catHost = $('#ticket-cat-map-rows');
        if (catHost && data.settings?.ticketStatusCategoryMap) {
          catHost.innerHTML = renderTicketStatusCategoryEditor(
            data.settings.ticketStatusCategoryMap,
            data.settings.ticketStatuses
          );
        }
        if (!state.chatServerFilterChosen) {
          state.serverFilter = state.settings.chatDefaultServer || '';
        }
        applyChatServerFilterDefaults();
        ensureChatPollRunning();
        if (msg) msg.innerHTML = '<span style="color:var(--success)">Panel settings saved.</span>';
      } catch (e) {
        if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    bindForumTagMapEditor({
      containerId: '#forum-tag-map-rows',
      addBtnId: '#forum-tag-add',
      loadBtnId: '#forum-tag-load',
      options: statuses,
      field: 'status',
      defaultRow: { tagId: '', status: 'open', tagName: '' },
      collectLabel: 'status mappings',
    });
    bindForumTagMapEditor({
      containerId: '#forum-type-tag-map-rows',
      addBtnId: '#forum-type-tag-add',
      loadBtnId: '#forum-type-tag-load',
      options: punishTypes,
      field: 'type',
      defaultRow: { tagId: '', type: 'unknown', tagName: '' },
      collectLabel: 'type mappings',
    });
    $('#set-plan-test')?.addEventListener('click', async () => {
      const msg = $('#set-plan-test-msg');
      try {
        if (msg) msg.innerHTML = '<span class="muted">Testing PlayerPlan API…</span>';
        const res = await api('/admin/settings/playerplan-test', {
          method: 'POST',
          body: JSON.stringify({
            baseUrl: $('#set-plan-url')?.value?.trim() || '',
            serverName: $('#set-plan-server')?.value?.trim() || '',
            testPlayer: $('#set-plan-test-player')?.value?.trim() || '',
          }),
        });
        let text = `<span style="color:var(--success)">Connected.</span> Online: ${res.onlinePlayers ?? '—'} · Total players: ${res.totalPlayers ?? '—'}`;
        if (res.timestamp) text += ` · ${escapeHtml(String(res.timestamp))}`;
        if (res.playerSample?.name) {
          text += `<br><span class="muted">Player probe: ${escapeHtml(res.playerSample.name)} (${res.playerSample.sessions ?? 0} sessions)</span>`;
        }
        if (msg) msg.innerHTML = text;
      } catch (e) {
        if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      }
    });
    $('#set-punish-forum-scan-now')?.addEventListener('click', async () => {
      const msg = $('#set-msg');
      try {
        if (msg) msg.innerHTML = '<span class="muted">Scanning Discord forum…</span>';
        const res = await api('/punishment-cases/scan-forum', { method: 'POST' });
        if (msg) {
          msg.innerHTML = `<span style="color:var(--success)">Scan complete: ${res.scanned} thread(s), ${res.created} new, ${res.synced} updated.</span>`;
        }
      } catch (e) {
        if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      }
    });
    $('#dc-save-bot')?.addEventListener('click', saveDiscordBotConfig);
    $('#dc-restart-bot')?.addEventListener('click', restartDiscordBotFromSettings);
    $('#dc-copy-invite')?.addEventListener('click', () => {
      const el = $('#dc-invite');
      if (el) {
        el.select();
        navigator.clipboard?.writeText(el.value);
        $('#dc-config-msg').innerHTML = '<span style="color:var(--success)">Invite link copied</span>';
      }
    });
    $('#dc-copy-oauth-redirect')?.addEventListener('click', () => {
      const el = $('#dc-oauth-redirect');
      if (el) {
        el.select();
        navigator.clipboard?.writeText(el.value);
        const msg = $('#set-msg');
        if (msg) msg.innerHTML = '<span style="color:var(--success)">OAuth redirect URL copied.</span>';
      }
    });
  } catch (e) {
    $('#admin-settings').textContent = e.message;
  }
}

async function saveDiscordBotConfig() {
  const msg = $('#dc-config-msg');
  const btn = $('#dc-save-bot');
  try {
    if (btn) btn.disabled = true;
    if (msg) msg.innerHTML = '<span class="muted">Saving…</span>';

    const enabled = $('#dc-enabled')?.checked;
    const token = $('#dc-token')?.value?.trim();
    const clientId = $('#dc-client-id')?.value?.trim();
    const guildId = $('#dc-guild-id')?.value?.trim();

    const tokenAlreadySet = $('#dc-token')?.dataset.tokenSet === '1';
    if (enabled && !token && !tokenAlreadySet) {
      throw new Error('Paste your bot token before enabling the bot.');
    }

    const body = { clientId, guildId, enabled, restart: true };
    if (token && !/^•+/.test(token)) body.token = token;

    const dc = await api('/discord/bot/config', { method: 'PUT', body: JSON.stringify(body) });

    let html = '<span style="color:var(--success)">Discord settings saved.</span>';
    if (dc.connected) {
      html += ` Connected as <strong>${escapeHtml(dc.bot?.tag || 'bot')}</strong>.`;
    } else if (dc.restartError) {
      html += `<br><span class="error">${escapeHtml(dc.restartError)}</span>`;
    } else if (enabled) {
      html += '<br><span class="muted">Bot enabled — waiting for connection…</span>';
    }
    if (msg) msg.innerHTML = html;

    if (state.view === 'admin-settings') {
      await loadAdminSettings();
    }
    if (state.view === 'discord-bot') loadDiscordBot();
  } catch (e) {
    if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function restartDiscordBotFromSettings() {
  const msg = $('#dc-config-msg');
  try {
    await api('/discord/bot/restart', { method: 'POST' });
    if (msg) msg.innerHTML = '<span style="color:var(--success)">Bot restarted</span>';
    if (state.view === 'discord-bot') loadDiscordBot();
  } catch (e) {
    if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

let dcSelectedChannel = null;

async function loadDiscordBot() {
  const chRoot = $('#dc-channels');
  const memRoot = $('#dc-members');
  if (!chRoot) return;

  try {
    const status = await api('/discord/bot/config');
    if (!status.connected) {
      chRoot.innerHTML = `<p class="error">Bot offline. Set token in <strong>Settings</strong> and save.</p>`;
      memRoot.innerHTML = '<span class="muted">—</span>';
      return;
    }

    const [chData, memData] = await Promise.all([
      api('/discord/bot/channels'),
      api('/discord/bot/members?limit=150'),
    ]);

    state.dcGuildName = chData.guildName;
    renderDcChannels(chData);
    renderDcMembers(memData);

    $('#dc-refresh-msgs')?.addEventListener('click', () => {
      if (dcSelectedChannel) loadDcMessages(dcSelectedChannel);
    });
    $('#dc-send')?.addEventListener('click', sendDcMessage);
    $('#dc-compose-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendDcMessage();
      }
    });
    $('#dc-member-search')?.addEventListener('input', () => {
      clearTimeout(state._dcMemTimer);
      state._dcMemTimer = setTimeout(async () => {
        const q = $('#dc-member-search')?.value?.trim() || '';
        const data = await api(`/discord/bot/members?limit=150&q=${encodeURIComponent(q)}`);
        renderDcMembers(data);
      }, 300);
    });
  } catch (e) {
    chRoot.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

function renderDcChannels(data) {
  const root = $('#dc-channels');
  if (!root) return;
  const textTypes = new Set([0, 5, 15]);
  const renderCh = (c) => {
    if (c.type === 4) return '';
    if (!textTypes.has(c.type)) return '';
    const active = dcSelectedChannel === c.id ? ' active' : '';
    return `<button type="button" class="dc-channel-btn${active}" data-id="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name)}">
      ${icon('tag')} #${escapeHtml(c.name)}
    </button>`;
  };
  let html = '';
  for (const cat of data.tree || []) {
    html += `<div class="dc-cat">${escapeHtml(cat.name)}</div>`;
    for (const c of cat.children || []) html += renderCh(c);
  }
  for (const c of data.uncategorized || []) html += renderCh(c);
  root.innerHTML = html || '<span class="muted">No channels</span>';
  $$('.dc-channel-btn', root).forEach((btn) => {
    btn.addEventListener('click', () => selectDcChannel(btn.dataset.id, btn.dataset.name));
  });
}

function selectDcChannel(id, name) {
  dcSelectedChannel = id;
  const title = $('#dc-channel-title');
  if (title) title.textContent = `#${name}`;
  $$('.dc-channel-btn').forEach((b) => b.classList.toggle('active', b.dataset.id === id));
  loadDcMessages(id);
}

async function loadDcMessages(channelId) {
  const root = $('#dc-messages');
  if (!root) return;
  setPanelLoading(root, 'Loading messages');
  try {
    const { messages } = await api(`/discord/bot/channels/${channelId}/messages?limit=50`);
    root.innerHTML =
      messages
        .map(
          (m) => {
            const isBot = m.author.bot;
            const name = escapeHtml(m.author.displayName || m.author.username);
            const botTag = isBot ? '<span class="bot-badge">BOT</span>' : '';
            return `<div class="dc-msg ${isBot ? 'bot' : ''}">
            <img class="dc-avatar" src="${escapeHtml(m.author.avatarUrl)}" alt="" />
            <div class="dc-msg-body">
              <div class="dc-msg-head"><strong class="${isBot ? 'dc-bot-name' : ''}">${name}</strong>${botTag}
                <span class="muted">${new Date(m.ts).toLocaleString()}</span></div>
              <div class="dc-msg-text">${escapeHtml(m.content || '')}</div>
            </div>
          </div>`;
          }
        )
        .join('') || '<span class="muted">No messages</span>';
    root.scrollTop = root.scrollHeight;
  } catch (e) {
    root.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
  }
}

async function sendDcMessage() {
  if (!dcSelectedChannel) return alert('Select a channel first');
  const input = $('#dc-compose-input');
  const text = input?.value?.trim();
  if (!text) return;
  try {
    await api(`/discord/bot/channels/${dcSelectedChannel}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: text }),
    });
    input.value = '';
    loadDcMessages(dcSelectedChannel);
  } catch (e) {
    alert(e.message);
  }
}

function renderDcMembers(data) {
  const root = $('#dc-members');
  if (!root) return;
  root.innerHTML = `<p class="muted dc-member-count">${data.total} members</p>
    ${(data.members || [])
      .map(
        (m) => `<div class="dc-member">
          <img src="${escapeHtml(m.avatarUrl)}" alt="" class="dc-avatar" />
          <div>
            <div class="dc-member-name">${escapeHtml(m.displayName)}${m.bot ? ' <span class="bot-badge">BOT</span>' : ''}</div>
            <div class="muted mono">@${escapeHtml(m.username)}</div>
            ${m.roles?.length ? `<div class="dc-roles">${m.roles.slice(0, 3).map((r) => `<span class="role-pill" style="border-color:${r.color || '#666'}">${escapeHtml(r.name)}</span>`).join('')}</div>` : ''}
          </div>
        </div>`
      )
      .join('')}`;
}

const caseImageViewerState = { zoom: 1, minZoom: 0.25, maxZoom: 4 };

function mountCaseImageViewer() {
  if ($('#case-image-viewer')) return;
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div id="case-image-viewer" class="case-image-viewer" role="dialog" aria-modal="true" aria-label="Image viewer" hidden>
      <div class="case-image-viewer-backdrop" data-case-viewer-close></div>
      <div class="case-image-viewer-top">
        <span id="case-image-viewer-title" class="case-image-viewer-title"></span>
        <button type="button" class="case-image-viewer-icon-btn" data-case-viewer-close title="Close (Esc)">${icon('close')}</button>
      </div>
      <div class="case-image-viewer-stage" id="case-image-viewer-stage">
        <img id="case-image-viewer-img" class="case-image-viewer-img" alt="" />
      </div>
      <div class="case-image-viewer-toolbar">
        <button type="button" class="case-image-viewer-icon-btn" data-case-viewer-zoom="-0.25" title="Zoom out">${icon('remove')}</button>
        <button type="button" class="case-image-viewer-icon-btn" data-case-viewer-zoom="reset" title="Reset zoom">${icon('fit_screen')}</button>
        <button type="button" class="case-image-viewer-icon-btn" data-case-viewer-zoom="0.25" title="Zoom in">${icon('add')}</button>
        <span id="case-image-viewer-zoom-label" class="case-image-viewer-zoom-label">100%</span>
        <a id="case-image-viewer-open" class="case-image-viewer-link" href="#" target="_blank" rel="noopener" title="Open original">${icon('open_in_new')}</a>
      </div>
    </div>`
  );
}

function applyCaseImageViewerZoom() {
  const img = $('#case-image-viewer-img');
  const label = $('#case-image-viewer-zoom-label');
  const z = caseImageViewerState.zoom;
  if (img) img.style.transform = `scale(${z})`;
  if (label) label.textContent = `${Math.round(z * 100)}%`;
}

function setCaseImageViewerZoom(delta) {
  if (delta === 'reset') {
    caseImageViewerState.zoom = 1;
  } else {
    caseImageViewerState.zoom = Math.min(
      caseImageViewerState.maxZoom,
      Math.max(caseImageViewerState.minZoom, caseImageViewerState.zoom + Number(delta))
    );
  }
  applyCaseImageViewerZoom();
}

function openCaseImageViewer(url, alt = '') {
  mountCaseImageViewer();
  const viewer = $('#case-image-viewer');
  const img = $('#case-image-viewer-img');
  const title = $('#case-image-viewer-title');
  const openLink = $('#case-image-viewer-open');
  if (!viewer || !img) return;
  caseImageViewerState.zoom = 1;
  img.src = url;
  img.alt = alt;
  if (title) title.textContent = alt || 'Attachment';
  if (openLink) {
    openLink.href = url;
  }
  applyCaseImageViewerZoom();
  viewer.hidden = false;
  viewer.classList.add('open');
  document.body.classList.add('case-viewer-open');
}

function closeCaseImageViewer() {
  const viewer = $('#case-image-viewer');
  if (!viewer) return;
  viewer.classList.remove('open');
  viewer.hidden = true;
  document.body.classList.remove('case-viewer-open');
  const img = $('#case-image-viewer-img');
  if (img) img.removeAttribute('src');
}

function bindCaseImageViewer() {
  if (document.body.dataset.caseViewerBound) return;
  document.body.dataset.caseViewerBound = '1';
  mountCaseImageViewer();

  document.body.addEventListener('click', (e) => {
    const imgBtn = e.target.closest('.case-attach-img-btn');
    if (imgBtn?.dataset.imageUrl) {
      e.preventDefault();
      openCaseImageViewer(imgBtn.dataset.imageUrl, imgBtn.dataset.imageAlt || '');
      return;
    }
    if (e.target.closest('[data-case-viewer-close]')) {
      e.preventDefault();
      closeCaseImageViewer();
      return;
    }
    const zoomBtn = e.target.closest('[data-case-viewer-zoom]');
    if (zoomBtn) {
      e.preventDefault();
      setCaseImageViewerZoom(zoomBtn.dataset.caseViewerZoom);
    }
  });

  document.addEventListener('keydown', (e) => {
    const viewer = $('#case-image-viewer');
    if (!viewer?.classList.contains('open')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCaseImageViewer();
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setCaseImageViewerZoom(0.25);
    } else if (e.key === '-') {
      e.preventDefault();
      setCaseImageViewerZoom(-0.25);
    } else if (e.key === '0') {
      e.preventDefault();
      setCaseImageViewerZoom('reset');
    }
  });

  const stage = $('#case-image-viewer-stage');
  stage?.addEventListener(
    'wheel',
    (e) => {
      if (!$('#case-image-viewer')?.classList.contains('open')) return;
      e.preventDefault();
      setCaseImageViewerZoom(e.deltaY < 0 ? 0.15 : -0.15);
    },
    { passive: false }
  );
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function handleDiscordLoginParams() {
  const params = new URLSearchParams(location.search);
  const errMsg = params.get('discord_error');
  if (errMsg) {
    await loadLoginDiscordConfig();
    render();
    const err = $('#login-error');
    if (err) {
      err.textContent = decodeURIComponent(errMsg);
      err.classList.remove('hidden');
    }
    params.delete('discord_error');
    history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : ''));
    return;
  }
  const code = params.get('discord_code');
  const twoFa = params.get('discord_2fa');
  if (twoFa) {
    state.discord2faCode = twoFa;
    await loadLoginDiscordConfig();
    render();
    params.delete('discord_2fa');
    history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : ''));
    return;
  }
  if (code) {
    try {
      if (!state.apiBase) await loadRuntimeConfig();
      await finishDiscordLogin(code);
    } catch (e) {
      await loadLoginDiscordConfig();
      render();
      const err = $('#login-error');
      if (err) {
        err.textContent = e.message;
        err.classList.remove('hidden');
      }
      params.delete('discord_code');
      history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : ''));
    }
  }
  return false;
}

(async function init() {
  try {
    await loadRuntimeConfig();
  } catch (e) {
    document.getElementById('app').innerHTML = `<p class="error">Failed to load config: ${escapeHtml(e.message)}</p>`;
    return;
  }

  const publicUsername = parsePublicStaffProfilePath();
  if (publicUsername) {
    state.publicProfileUsername = publicUsername;
    await handleDiscordLoginParams();
    if (state.token) {
      try {
        await loadMe();
      } catch {
        state.token = null;
        localStorage.removeItem('staff_token');
      }
    }
    bindCaseImageViewer();
    bindShareLinkButtons();
    render();
    return;
  }

  await handleDiscordLoginParams();
  if (!state.token) await loadLoginDiscordConfig();
  if (state.token) {
    try {
      await loadMe();
    } catch {
      state.token = null;
      localStorage.removeItem('staff_token');
    }
  }
  bindCaseImageViewer();
  bindShareLinkButtons();
  render();
  setInterval(() => {
    if (state.user) refreshStatus();
  }, 5000);
})();
