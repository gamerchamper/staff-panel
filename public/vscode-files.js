/**
 * VS Code–style server file explorer (tree, tabs, editor, palette).
 */

import { detectLanguage, highlightCode } from './syntaxHighlight.js';

const FILE_ICON = {
  json: 'file-json',
  yaml: 'file-code',
  java: 'file-code',
  javascript: 'file-code',
  typescript: 'file-code',
  markdown: 'markdown',
  xml: 'file-code',
  properties: 'settings-gear',
  image: 'file-media',
  default: 'file',
};

let mountEl = null;
let ctx = null;
let fs = null;
let keyHandler = null;
let sashDrag = null;
let resizeHandler = null;
let resizeObserver = null;

function layoutWorkbenchHeight() {
  const host = mountEl;
  const workbench = host?.querySelector('.vscode-workbench');
  if (!host || !workbench) return;
  const top = host.getBoundingClientRect().top;
  const hint = host.querySelector('.files-hint-vsc');
  const hintH = hint ? hint.offsetHeight + 10 : 0;
  const bottomPad = 16;
  const h = Math.max(360, window.innerHeight - top - hintH - bottomPad);
  workbench.style.height = `${h}px`;
  workbench.style.minHeight = `${h}px`;
  workbench.style.maxHeight = `${h}px`;
}

function createFsState() {
  return {
    expanded: new Set(['.']),
    cache: new Map(),
    loading: new Set(),
    openTabs: [],
    activePath: null,
    sidebarVisible: true,
    sidebarWidth: 260,
    findOpen: false,
    findQuery: '',
    selectedTreePath: null,
    routeMeta: null,
    flatIndex: [],
    treeReady: false,
  };
}

export function unmountVscodeFiles() {
  if (keyHandler) {
    document.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler);
    resizeHandler = null;
  }
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (sashDrag) {
    document.removeEventListener('mousemove', sashDrag.move);
    document.removeEventListener('mouseup', sashDrag.up);
    sashDrag = null;
  }
  mountEl = null;
  ctx = null;
  fs = null;
}

export function mountVscodeFiles(root, dependencies) {
  unmountVscodeFiles();
  mountEl = root;
  ctx = dependencies;
  fs = createFsState();

  const serverName =
    ctx.state.serverList?.find((s) => s.serverId === ctx.state.consoleServer)?.serverName ||
    ctx.state.consoleServer;
  const proxySelected =
    ctx.state.serverList?.find((s) => s.serverId === ctx.state.consoleServer)?.bridgeType ===
    'velocity';
  const canEdit = ctx.hasPerm('server.files.edit');

  root.innerHTML = `
    ${proxySelected && !ctx.state.settings?.filesDefaultServer ? `<p class="files-hint-vsc">Proxy selected — files load from the first online backend. Set a default in <strong>Admin → Settings</strong>.</p>` : ''}
    <div class="vscode-workbench" id="vscode-workbench" style="--vsc-sidebar-width: ${fs.sidebarWidth}px">
      <div class="vscode-titlebar">
        <div class="vscode-titlebar-title">
          <i class="codicon codicon-folder-opened"></i>
          <strong>${ctx.escapeHtml(serverName)}</strong>
          <span>— Server files</span>
        </div>
        <div class="vscode-titlebar-actions">
          ${canEdit ? `<button type="button" class="vscode-btn primary" id="vsc-save" title="Save (Ctrl+S)"><i class="codicon codicon-save"></i> Save</button>` : ''}
          <button type="button" class="vscode-btn" id="vsc-refresh" title="Refresh explorer"><i class="codicon codicon-refresh"></i></button>
        </div>
      </div>
      <div class="vscode-route-banner hidden" id="vsc-route-banner"></div>
      <div class="vscode-body">
        <div class="vscode-activitybar" role="navigation" aria-label="Activity bar">
          <button type="button" class="vscode-activity-item active" id="vsc-act-explorer" title="Explorer (Ctrl+B)"><i class="codicon codicon-files"></i></button>
        </div>
        <div class="vscode-sidebar-wrap">
          <aside class="vscode-sidebar" id="vsc-sidebar">
            <div class="vscode-sidebar-header">
              <span>Explorer</span>
              <div class="vscode-sidebar-toolbar">
                <button type="button" class="vscode-btn" id="vsc-collapse-all" title="Collapse all"><i class="codicon codicon-collapse-all"></i></button>
                <button type="button" class="vscode-btn" id="vsc-tree-refresh" title="Refresh"><i class="codicon codicon-refresh"></i></button>
              </div>
            </div>
            <div class="vscode-tree" id="vsc-tree" role="tree"></div>
          </aside>
          <div class="vscode-sash" id="vsc-sash" title="Drag to resize"></div>
        </div>
        <div class="vscode-main">
          <div class="vscode-tabs" id="vsc-tabs"></div>
          <div class="vscode-breadcrumb hidden" id="vsc-breadcrumb"></div>
          <div class="vscode-editor-area" id="vsc-editor-area">
            <div class="vscode-welcome" id="vsc-welcome">
              <i class="codicon codicon-files"></i>
              <h2>Server files</h2>
              <p class="muted">Open a file from the explorer or press <kbd>Ctrl+P</kbd> to quick open.</p>
              <p class="muted">${canEdit ? 'Edit and save with <kbd>Ctrl+S</kbd>.' : 'View-only — you do not have edit permission.'}</p>
            </div>
          </div>
        </div>
      </div>
      <footer class="vscode-statusbar" id="vsc-statusbar">
        <span class="vscode-statusbar-item" id="vsc-st-modified">Ready</span>
        <span class="vscode-statusbar-spacer"></span>
        <span class="vscode-statusbar-item" id="vsc-st-pos">Ln 1, Col 1</span>
        <span class="vscode-statusbar-item" id="vsc-st-lang">Plain Text</span>
        <span class="vscode-statusbar-item">UTF-8</span>
        <span class="vscode-statusbar-item" id="vsc-st-server">${ctx.escapeHtml(serverName)}</span>
      </footer>
    </div>
    <div class="vscode-overlay hidden" id="vsc-palette-overlay" aria-hidden="true">
      <div class="vscode-palette" role="dialog" aria-label="Command palette">
        <input type="text" class="vscode-palette-input" id="vsc-palette-input" placeholder="Type a command or file name…" autocomplete="off" />
        <div class="vscode-palette-list" id="vsc-palette-list"></div>
      </div>
    </div>
    <div class="vscode-toast-host" id="vsc-toasts"></div>
  `;

  bindWorkbenchEvents(canEdit);
  renderTree();
  renderTabs();
  restoreTabsFromState();
  prefetchCommonDirs();

  resizeHandler = () => layoutWorkbenchHeight();
  window.addEventListener('resize', resizeHandler);
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => layoutWorkbenchHeight());
    const observeEl = document.querySelector('.main') || document.querySelector('#view-root');
    if (observeEl) resizeObserver.observe(observeEl);
  }
  requestAnimationFrame(() => {
    layoutWorkbenchHeight();
    setTimeout(layoutWorkbenchHeight, 50);
  });
}

async function prefetchCommonDirs() {
  const dirs = ['plugins', 'config', 'world', 'worlds'];
  for (const d of dirs) {
    try {
      await fetchList(d);
    } catch {
      /* optional dirs */
    }
  }
  rebuildFlatIndex();
}

function bindWorkbenchEvents(canEdit) {
  const $ = (id) => mountEl.querySelector(id);

  $('#vsc-save')?.addEventListener('click', () => saveActiveTab());
  $('#vsc-refresh')?.addEventListener('click', () => refreshExplorer(true));
  $('#vsc-tree-refresh')?.addEventListener('click', () => refreshExplorer(true));
  $('#vsc-collapse-all')?.addEventListener('click', () => {
    fs.expanded = new Set(['.']);
    renderTree();
  });
  $('#vsc-act-explorer')?.addEventListener('click', () => toggleSidebar());

  const sash = $('#vsc-sash');
  sash?.addEventListener('mousedown', (e) => startSashDrag(e));

  const tree = $('#vsc-tree');
  tree?.addEventListener('click', onTreeClick);

  keyHandler = (e) => onGlobalKeydown(e, canEdit);
  document.addEventListener('keydown', keyHandler);

  const paletteInput = $('#vsc-palette-input');
  paletteInput?.addEventListener('input', () => renderPaletteList(paletteInput.value));
  paletteInput?.addEventListener('keydown', (e) => onPaletteKeydown(e));
  $('#vsc-palette-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'vsc-palette-overlay') closePalette();
  });
}

function startSashDrag(e) {
  e.preventDefault();
  const sash = mountEl.querySelector('#vsc-sash');
  const startX = e.clientX;
  const startW = fs.sidebarWidth;
  sash?.classList.add('dragging');

  const move = (ev) => {
    const w = Math.min(Math.max(160, startW + (ev.clientX - startX)), window.innerWidth * 0.5);
    fs.sidebarWidth = w;
    mountEl.querySelector('#vscode-workbench')?.style.setProperty('--vsc-sidebar-width', `${w}px`);
  };
  const up = () => {
    sash?.classList.remove('dragging');
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    sashDrag = null;
  };
  sashDrag = { move, up };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}

async function refreshExplorer(clearCache) {
  if (clearCache) {
    fs.cache.clear();
    fs.loading.clear();
    fs.treeReady = false;
    rebuildFlatIndex();
  }
  await renderTree({ preserveScroll: false });
  toast('Explorer refreshed', 'success');
}

async function fetchList(path) {
  const key = path || '.';
  if (fs.cache.has(key)) return fs.cache.get(key);
  const data = await ctx.api(
    `/server/fs?server=${encodeURIComponent(ctx.state.consoleServer)}&op=list&path=${encodeURIComponent(key === '.' ? '' : key)}`
  );
  ctx.updateFsRouteBanner(data);
  fs.routeMeta = data;
  updateRouteBanner();
  fs.cache.set(key, data);
  rebuildFlatIndex();
  return data;
}

function rebuildFlatIndex() {
  const items = [];
  for (const [dir, data] of fs.cache) {
    for (const e of data.entries || []) {
      if (!e.directory) {
        items.push({ path: e.path, name: e.name, dir });
      }
    }
  }
  fs.flatIndex = items;
}

function updateRouteBanner() {
  const el = mountEl?.querySelector('#vsc-route-banner');
  if (!el || !fs.routeMeta?.routedFrom) {
    el?.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  el.textContent = `Files from ${fs.routeMeta.routedToName || fs.routeMeta.routedTo} — proxy has no direct file access`;
}

function fileIconClass(name, isDir, expanded) {
  if (isDir) return expanded ? 'folder-open' : 'folder';
  const lang = detectLanguage(name);
  if (['json'].includes(lang)) return 'file-json';
  if (['yaml'].includes(lang)) return 'file-yaml';
  if (['java', 'javascript', 'typescript'].includes(lang)) return 'file-java';
  if (['properties', 'ini', 'toml'].includes(lang)) return 'file-config';
  if (lang === 'skript') return 'file-skript';
  if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(name)) return 'file-image';
  return 'file-default';
}

function codiconForRow(name, isDir, expanded) {
  const ic = fileIconClass(name, isDir, expanded);
  if (ic === 'folder' || ic === 'folder-open') return `codicon-${ic === 'folder-open' ? 'folder-opened' : 'folder'}`;
  if (ic === 'file-json') return 'codicon-json';
  if (ic === 'file-yaml') return 'codicon-file-code';
  if (ic === 'file-java') return 'codicon-file-code';
  if (ic === 'file-config') return 'codicon-settings-gear';
  if (ic === 'file-skript') return 'codicon-file-code';
  if (ic === 'file-image') return 'codicon-file-media';
  return 'codicon-file';
}

function sortDirEntries(entries) {
  return [...(entries || [])].sort((a, b) => {
    if (a.directory !== b.directory) return a.directory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

async function renderTree(options = {}) {
  const tree = mountEl?.querySelector('#vsc-tree');
  if (!tree || !ctx.state.consoleServer) return;

  const preserveScroll = options.preserveScroll !== false && fs.treeReady;
  const scrollTop = tree.scrollTop;

  if (!fs.treeReady) {
    tree.innerHTML = '<div class="vscode-tree-loading">Loading…</div>';
  }

  try {
    const html = await buildChildrenHtml('.', 0);
    tree.innerHTML = html || '<div class="vscode-tree-loading">Empty</div>';
    fs.treeReady = true;
    if (preserveScroll) {
      tree.scrollTop = scrollTop;
    }
    if (options.scrollToPath) {
      const row = tree.querySelector(
        `.vscode-tree-row[data-path="${CSS.escape(options.scrollToPath)}"]`
      );
      row?.scrollIntoView({ block: 'nearest' });
    }
  } catch (e) {
    tree.innerHTML = `<div class="vscode-tree-error">${ctx.escapeHtml(e.message)}</div>`;
  }
}

async function buildChildrenHtml(dirPath, depth) {
  if (fs.loading.has(dirPath)) {
    return `<div class="vscode-tree-loading" style="padding-left:${depth * 12 + 28}px">Loading…</div>`;
  }
  fs.loading.add(dirPath);
  let data;
  try {
    data = await fetchList(dirPath === '.' ? '.' : dirPath);
  } catch (e) {
    fs.loading.delete(dirPath);
    return `<div class="vscode-tree-error" style="padding-left:${depth * 12 + 28}px">${ctx.escapeHtml(e.message)}</div>`;
  }
  fs.loading.delete(dirPath);

  const entries = sortDirEntries(data.entries);
  let html = '';

  if (dirPath !== '.') {
    const parent = dirPath.includes('/') ? dirPath.replace(/\/[^/]+$/, '') : '.';
    html += treeRowHtml(parent, '..', true, false, depth, true);
  }

  for (const e of entries) {
    const expanded = fs.expanded.has(e.path);
    html += treeRowHtml(e.path, e.name, e.directory, expanded, depth, false, e.size);
    if (e.directory && expanded) {
      html += await buildChildrenHtml(e.path, depth + 1);
    }
  }
  return html;
}

function treeRowHtml(path, name, isDir, expanded, depth, isParent, size) {
  const pad = depth * 12 + 4;
  const chevron = isDir
    ? `<span class="codicon codicon-chevron-right vscode-tree-chevron ${expanded ? 'expanded' : ''}"></span>`
    : `<span class="vscode-tree-chevron empty"></span>`;
  const iconCls = fileIconClass(name, isDir, expanded);
  const codicon = codiconForRow(name, isDir, expanded);
  const meta =
    !isDir && size != null ? `<span class="vscode-tree-meta">${formatSize(size)}</span>` : '';
  const selected = fs.selectedTreePath === path ? 'selected' : '';
  return `<div class="vscode-tree-row ${selected}" role="treeitem" data-path="${ctx.escapeHtml(path)}" data-dir="${isDir ? '1' : '0'}" data-parent="${isParent ? '1' : '0'}" style="padding-left:${pad}px" aria-expanded="${isDir ? expanded : undefined}">
    ${chevron}
    <i class="codicon ${codicon} vscode-tree-icon ${iconCls}"></i>
    <span class="vscode-tree-label">${ctx.escapeHtml(name)}</span>
    ${meta}
  </div>`;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function onTreeClick(e) {
  const row = e.target.closest('.vscode-tree-row');
  if (!row) return;
  const path = row.dataset.path;
  const isDir = row.dataset.dir === '1';
  const isParent = row.dataset.parent === '1';

  fs.selectedTreePath = path;
  mountEl.querySelectorAll('.vscode-tree-row.selected').forEach((r) => r.classList.remove('selected'));
  row.classList.add('selected');

  if (isDir) {
    if (isParent) {
      fs.expanded.add(path);
      await renderTree({ preserveScroll: true, scrollToPath: path });
      return;
    }
    if (fs.expanded.has(path)) fs.expanded.delete(path);
    else fs.expanded.add(path);
    await renderTree({ preserveScroll: true, scrollToPath: path });
  } else {
    await openFile(path);
  }
}

function getTab(path) {
  return fs.openTabs.find((t) => t.path === path);
}

function getActiveTab() {
  return fs.openTabs.find((t) => t.path === fs.activePath);
}

async function openFile(path) {
  let tab = getTab(path);
  if (!tab) {
    tab = {
      path,
      content: '',
      savedContent: '',
      dirty: false,
      language: detectLanguage(path),
      loading: true,
      readOnly: !ctx.hasPerm('server.files.edit'),
    };
    fs.openTabs.push(tab);
  }
  fs.activePath = path;
  ctx.state.fsOpenFile = path;
  renderTabs();
  renderEditorShell();
  setStatusLoading();

  try {
    const data = await ctx.api(
      `/server/fs?server=${encodeURIComponent(ctx.state.consoleServer)}&op=read&path=${encodeURIComponent(path)}`
    );
    ctx.updateFsRouteBanner(data);
    fs.routeMeta = data;
    updateRouteBanner();
    tab.content = data.content ?? '';
    tab.savedContent = tab.content;
    tab.dirty = false;
    tab.loading = false;
    tab.language = detectLanguage(path);
    tab.readOnly = !ctx.hasPerm('server.files.edit');
    ctx.state.fsEditorContent = tab.content;
    ctx.state.fsOpenFile = path;
  } catch (err) {
    tab.content = `/* Error: ${err.message} */`;
    tab.savedContent = tab.content;
    tab.loading = false;
    tab.readOnly = true;
  }

  renderEditorContent();
  renderBreadcrumb();
  updateStatusBar();
}

function renderTabs() {
  const bar = mountEl?.querySelector('#vsc-tabs');
  if (!bar) return;
  if (!fs.openTabs.length) {
    bar.innerHTML = '';
    return;
  }
  bar.innerHTML = fs.openTabs
    .map((t) => {
      const name = t.path.split('/').pop();
      const active = t.path === fs.activePath ? 'active' : '';
      const ic = codiconForRow(name, false, false);
      return `<div class="vscode-tab ${active}" data-path="${ctx.escapeHtml(t.path)}" title="${ctx.escapeHtml(t.path)}">
        <i class="codicon ${ic}"></i>
        ${t.dirty ? '<span class="vscode-tab-dot" title="Unsaved changes"></span>' : ''}
        <span class="vscode-tab-label">${ctx.escapeHtml(name)}</span>
        <button type="button" class="vscode-tab-close" data-close="${ctx.escapeHtml(t.path)}" aria-label="Close"><i class="codicon codicon-close"></i></button>
      </div>`;
    })
    .join('');

  bar.querySelectorAll('.vscode-tab').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) return;
      const path = el.dataset.path;
      fs.activePath = path;
      ctx.state.fsOpenFile = path;
      renderTabs();
      renderEditorContent();
      renderBreadcrumb();
      updateStatusBar();
    });
  });
  bar.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(btn.dataset.close);
    });
  });
}

function closeTab(path) {
  const tab = getTab(path);
  if (tab?.dirty && !confirm(`Discard unsaved changes to ${path.split('/').pop()}?`)) return;
  fs.openTabs = fs.openTabs.filter((t) => t.path !== path);
  if (fs.activePath === path) {
    const next = fs.openTabs[fs.openTabs.length - 1];
    fs.activePath = next?.path || null;
    ctx.state.fsOpenFile = fs.activePath || '';
  }
  if (!fs.openTabs.length) {
    ctx.state.fsOpenFile = '';
    ctx.state.fsEditorContent = '';
  }
  renderTabs();
  if (fs.activePath) renderEditorContent();
  else showWelcome();
  updateStatusBar();
}

function showWelcome() {
  const area = mountEl?.querySelector('#vsc-editor-area');
  if (!area) return;
  const canEdit = ctx.hasPerm('server.files.edit');
  area.innerHTML = `
    <div class="vscode-welcome" id="vsc-welcome">
      <i class="codicon codicon-files"></i>
      <h2>Server files</h2>
      <p class="muted">Open a file from the explorer or press <kbd>Ctrl+P</kbd> to quick open.</p>
      <p class="muted">${canEdit ? 'Edit and save with <kbd>Ctrl+S</kbd>.' : 'View-only — you do not have edit permission.'}</p>
    </div>`;
  mountEl.querySelector('#vsc-breadcrumb')?.classList.add('hidden');
}

function renderEditorShell() {
  const area = mountEl?.querySelector('#vsc-editor-area');
  const welcome = mountEl?.querySelector('#vsc-welcome');
  welcome?.remove();
  if (!area) return;

  const canEdit = ctx.hasPerm('server.files.edit');
  area.innerHTML = `
    <div class="vscode-find hidden" id="vsc-find">
      <input type="text" id="vsc-find-input" placeholder="Find" />
      <span class="vscode-find-count" id="vsc-find-count"></span>
      <button type="button" class="vscode-btn" id="vsc-find-prev" title="Previous"><i class="codicon codicon-arrow-up"></i></button>
      <button type="button" class="vscode-btn" id="vsc-find-next" title="Next"><i class="codicon codicon-arrow-down"></i></button>
      <button type="button" class="vscode-btn" id="vsc-find-close" title="Close"><i class="codicon codicon-close"></i></button>
    </div>
    <div class="vscode-editor-stack">
      <div class="vscode-gutter" id="vsc-gutter" aria-hidden="true"></div>
      <div class="vscode-editor-wrap">
        <pre class="vscode-highlight" id="vsc-highlight" aria-hidden="true"></pre>
        <textarea class="vscode-editor" id="vsc-editor" spellcheck="false" ${canEdit ? '' : 'readonly'}></textarea>
      </div>
    </div>
  `;

  const editor = area.querySelector('#vsc-editor');
  editor?.addEventListener('input', onEditorInput);
  editor?.addEventListener('scroll', syncEditorScroll);
  editor?.addEventListener('click', updateStatusBar);
  editor?.addEventListener('keyup', updateStatusBar);

  area.querySelector('#vsc-find-close')?.addEventListener('click', () => toggleFind(false));
  area.querySelector('#vsc-find-input')?.addEventListener('input', runFind);
  area.querySelector('#vsc-find-next')?.addEventListener('click', () => findStep(1));
  area.querySelector('#vsc-find-prev')?.addEventListener('click', () => findStep(-1));
}

function renderEditorContent() {
  const tab = getActiveTab();
  if (!tab) {
    showWelcome();
    return;
  }

  if (!mountEl.querySelector('#vsc-editor')) renderEditorShell();

  const editor = mountEl.querySelector('#vsc-editor');
  const pre = mountEl.querySelector('#vsc-highlight');
  if (!editor || !pre) return;

  editor.value = tab.loading ? 'Loading…' : tab.content;
  editor.readOnly = tab.readOnly || tab.loading;

  const useSyntax = tab.language !== 'plaintext';
  editor.classList.toggle('syntax-layer', useSyntax);
  pre.innerHTML = useSyntax ? highlightCode(editor.value, tab.language) + '\n' : ctx.escapeHtml(editor.value);
  if (!useSyntax) pre.textContent = editor.value;

  updateGutter();
  syncEditorScroll();
  mountEl.querySelector('#vsc-breadcrumb')?.classList.remove('hidden');
}

function onEditorInput() {
  const tab = getActiveTab();
  const editor = mountEl?.querySelector('#vsc-editor');
  if (!tab || !editor) return;
  tab.content = editor.value;
  tab.dirty = tab.content !== tab.savedContent;
  ctx.state.fsEditorContent = tab.content;

  const useSyntax = tab.language !== 'plaintext';
  const pre = mountEl?.querySelector('#vsc-highlight');
  if (pre) {
    if (useSyntax) pre.innerHTML = highlightCode(editor.value, tab.language) + '\n';
    else pre.textContent = editor.value;
  }
  updateGutter();
  renderTabs();
  updateStatusBar();
}

function syncEditorScroll() {
  const editor = mountEl?.querySelector('#vsc-editor');
  const pre = mountEl?.querySelector('#vsc-highlight');
  const gutter = mountEl?.querySelector('#vsc-gutter');
  if (editor && pre) {
    pre.scrollTop = editor.scrollTop;
    pre.scrollLeft = editor.scrollLeft;
  }
  if (editor && gutter) gutter.scrollTop = editor.scrollTop;
}

function updateGutter() {
  const editor = mountEl?.querySelector('#vsc-editor');
  const gutter = mountEl?.querySelector('#vsc-gutter');
  if (!editor || !gutter) return;
  const lines = editor.value.split('\n');
  const pos = editor.selectionStart;
  const before = editor.value.slice(0, pos);
  const activeLine = before.split('\n').length;
  gutter.innerHTML = lines
    .map((_, i) => {
      const n = i + 1;
      const cls = n === activeLine ? 'vscode-gutter-line active' : 'vscode-gutter-line';
      return `<div class="${cls}">${n}</div>`;
    })
    .join('');
}

function renderBreadcrumb() {
  const tab = getActiveTab();
  const el = mountEl?.querySelector('#vsc-breadcrumb');
  if (!el || !tab) return;
  const parts = tab.path.split('/').filter(Boolean);
  let acc = '';
  const crumbs = parts.map((p, i) => {
    acc = acc ? `${acc}/${p}` : p;
    const isFile = i === parts.length - 1;
    if (isFile) return `<span>${ctx.escapeHtml(p)}</span>`;
    const dir = acc.includes('/') ? acc : acc;
    return `<button type="button" data-dir="${ctx.escapeHtml(dir)}">${ctx.escapeHtml(p)}</button>`;
  });
  el.innerHTML = crumbs.join('<span class="sep">›</span>');
  el.classList.remove('hidden');
  el.querySelectorAll('button[data-dir]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const dir = btn.dataset.dir;
      fs.expanded.add('.');
      fs.expanded.add(dir);
      fs.selectedTreePath = dir;
      await renderTree();
    });
  });
}

function updateStatusBar() {
  const tab = getActiveTab();
  const mod = mountEl?.querySelector('#vsc-st-modified');
  const pos = mountEl?.querySelector('#vsc-st-pos');
  const lang = mountEl?.querySelector('#vsc-st-lang');
  const bar = mountEl?.querySelector('#vsc-statusbar');
  const editor = mountEl?.querySelector('#vsc-editor');

  if (mod) mod.textContent = tab?.dirty ? '● Modified' : tab ? 'Saved' : 'Ready';
  bar?.classList.toggle('modified', !!tab?.dirty);

  if (lang) lang.textContent = languageLabel(tab?.language || 'plaintext');

  if (pos && editor) {
    const text = editor.value.slice(0, editor.selectionStart);
    const lines = text.split('\n');
    const line = lines.length;
    const col = (lines[lines.length - 1]?.length || 0) + 1;
    pos.textContent = `Ln ${line}, Col ${col}`;
  }
}

function languageLabel(lang) {
  const map = {
    yaml: 'YAML',
    json: 'JSON',
    java: 'Java',
    javascript: 'JavaScript',
    typescript: 'TypeScript',
    markdown: 'Markdown',
    xml: 'XML',
    properties: 'Properties',
    ini: 'INI',
    shell: 'Shell',
    log: 'Log',
    skript: 'Skript',
    plaintext: 'Plain Text',
  };
  return map[lang] || lang;
}

function setStatusLoading() {
  const mod = mountEl?.querySelector('#vsc-st-modified');
  if (mod) mod.textContent = 'Loading…';
}

async function saveActiveTab() {
  const tab = getActiveTab();
  if (!tab || tab.readOnly) return;
  const editor = mountEl?.querySelector('#vsc-editor');
  if (editor) tab.content = editor.value;
  try {
    await ctx.api('/server/fs', {
      method: 'PUT',
      body: JSON.stringify({
        serverId: ctx.state.consoleServer,
        path: tab.path,
        content: tab.content,
      }),
    });
    tab.savedContent = tab.content;
    tab.dirty = false;
    ctx.state.fsEditorContent = tab.content;
    renderTabs();
    updateStatusBar();
    toast('Saved', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

function toggleSidebar() {
  fs.sidebarVisible = !fs.sidebarVisible;
  mountEl?.querySelector('#vsc-sidebar')?.classList.toggle('hidden', !fs.sidebarVisible);
  mountEl?.querySelector('#vsc-sash')?.classList.toggle('hidden', !fs.sidebarVisible);
}

function toggleFind(open) {
  fs.findOpen = open ?? !fs.findOpen;
  const el = mountEl?.querySelector('#vsc-find');
  el?.classList.toggle('hidden', !fs.findOpen);
  if (fs.findOpen) mountEl?.querySelector('#vsc-find-input')?.focus();
  else runFind();
}

function runFind() {
  const input = mountEl?.querySelector('#vsc-find-input');
  const count = mountEl?.querySelector('#vsc-find-count');
  const editor = mountEl?.querySelector('#vsc-editor');
  if (!input || !editor) return;
  fs.findQuery = input.value;
  if (!fs.findQuery) {
    if (count) count.textContent = '';
    return;
  }
  const re = new RegExp(fs.findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  const matches = editor.value.match(re);
  if (count) count.textContent = matches ? `${matches.length}` : '0';
}

function findStep(dir) {
  const editor = mountEl?.querySelector('#vsc-editor');
  const input = mountEl?.querySelector('#vsc-find-input');
  if (!editor || !input?.value) return;
  const q = input.value;
  const text = editor.value;
  const start = editor.selectionStart + (dir > 0 ? 1 : 0);
  const idx = dir > 0 ? text.indexOf(q, start) : text.lastIndexOf(q, start - 1);
  if (idx < 0) return;
  editor.focus();
  editor.setSelectionRange(idx, idx + q.length);
  updateStatusBar();
}

function onGlobalKeydown(e, canEdit) {
  if (!mountEl?.isConnected) return;
  const mod = e.ctrlKey || e.metaKey;

  if (mod && e.key === 's') {
    e.preventDefault();
    if (canEdit) saveActiveTab();
    return;
  }
  if (mod && e.key === 'p' && !e.shiftKey) {
    e.preventDefault();
    openQuickOpen();
    return;
  }
  if (mod && e.shiftKey && e.key === 'P') {
    e.preventDefault();
    openCommandPalette();
    return;
  }
  if (mod && e.key === 'b') {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  if (mod && e.key === 'w') {
    e.preventDefault();
    if (fs.activePath) closeTab(fs.activePath);
    return;
  }
  if (mod && e.key === 'f') {
    e.preventDefault();
    toggleFind(true);
    return;
  }
  if (e.key === 'Escape') {
    closePalette();
    toggleFind(false);
  }
}

const PALETTE_COMMANDS = [
  { id: 'save', label: 'File: Save', icon: 'save', run: () => ctx?.hasPerm('server.files.edit') && saveActiveTab() },
  { id: 'close', label: 'View: Close Editor', icon: 'close', run: () => fs?.activePath && closeTab(fs.activePath) },
  { id: 'refresh', label: 'Explorer: Refresh', icon: 'refresh', run: () => refreshExplorer(true) },
  { id: 'sidebar', label: 'View: Toggle Sidebar', icon: 'layout-sidebar-left', run: () => toggleSidebar() },
  {
    id: 'collapse',
    label: 'Explorer: Collapse All',
    icon: 'collapse-all',
    run: () => {
      fs.expanded = new Set(['.']);
      renderTree({ preserveScroll: true });
    },
  },
];

function openCommandPalette() {
  const overlay = mountEl?.querySelector('#vsc-palette-overlay');
  const input = mountEl?.querySelector('#vsc-palette-input');
  if (!overlay || !input) return;
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');
  input.value = '>';
  input.dataset.mode = 'command';
  renderPaletteList('>');
  input.focus();
  input.select();
}

function openQuickOpen() {
  const overlay = mountEl?.querySelector('#vsc-palette-overlay');
  const input = mountEl?.querySelector('#vsc-palette-input');
  if (!overlay || !input) return;
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');
  input.value = '';
  input.dataset.mode = 'files';
  renderPaletteList('');
  input.focus();
}

function closePalette() {
  mountEl?.querySelector('#vsc-palette-overlay')?.classList.add('hidden');
}

function renderPaletteList(query) {
  const list = mountEl?.querySelector('#vsc-palette-list');
  const input = mountEl?.querySelector('#vsc-palette-input');
  if (!list || !input) return;
  const mode = input.dataset.mode || 'files';
  let items = [];

  if (mode === 'command') {
    const q = query.replace(/^>/, '').trim().toLowerCase();
    items = PALETTE_COMMANDS.filter((c) => !q || c.label.toLowerCase().includes(q)).map((c) => ({
      type: 'command',
      label: c.label,
      icon: c.icon,
      id: c.id,
    }));
  } else {
    const q = query.trim().toLowerCase();
    items = fs.flatIndex
      .filter((f) => !q || f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
      .slice(0, 50)
      .map((f) => ({
        type: 'file',
        label: f.name,
        desc: f.path,
        icon: codiconForRow(f.name, false, false).replace('codicon-', ''),
        path: f.path,
      }));
    if (!fs.flatIndex.length && !q) {
      items.push({ type: 'hint', label: 'Expand folders in the explorer to index files', icon: 'info' });
    }
  }

  list.innerHTML = items
    .map(
      (it, i) => `<div class="vscode-palette-item ${i === 0 ? 'focused' : ''}" data-idx="${i}" data-type="${it.type}" data-path="${ctx.escapeHtml(it.path || '')}" data-cmd="${ctx.escapeHtml(it.id || '')}">
      <i class="codicon codicon-${it.icon}"></i>
      <span>${ctx.escapeHtml(it.label)}</span>
      ${it.desc ? `<span class="desc">${ctx.escapeHtml(it.desc)}</span>` : ''}
    </div>`
    )
    .join('');

  list.querySelectorAll('.vscode-palette-item').forEach((el) => {
    el.addEventListener('click', () => activatePaletteItem(el));
  });
  list.dataset.focusIdx = '0';
}

function onPaletteKeydown(e) {
  const list = mountEl?.querySelector('#vsc-palette-list');
  const input = mountEl?.querySelector('#vsc-palette-input');
  if (!list || !input) return;

  if (e.key === 'Enter') {
    e.preventDefault();
    const focused = list.querySelector('.vscode-palette-item.focused') || list.querySelector('.vscode-palette-item');
    if (focused) activatePaletteItem(focused);
    return;
  }

  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const items = [...list.querySelectorAll('.vscode-palette-item')];
    let idx = Number(list.dataset.focusIdx || 0);
    idx = e.key === 'ArrowDown' ? Math.min(idx + 1, items.length - 1) : Math.max(idx - 1, 0);
    list.dataset.focusIdx = String(idx);
    items.forEach((it, i) => it.classList.toggle('focused', i === idx));
    items[idx]?.scrollIntoView({ block: 'nearest' });
    return;
  }

  if (e.key === 'Escape') {
    closePalette();
    return;
  }

  setTimeout(() => renderPaletteList(input.value), 0);
}

function activatePaletteItem(el) {
  const type = el.dataset.type;
  if (type === 'file' && el.dataset.path) {
    closePalette();
    openFile(el.dataset.path);
    return;
  }
  if (type === 'command') {
    const cmd = PALETTE_COMMANDS.find((c) => c.id === el.dataset.cmd);
    closePalette();
    cmd?.run();
  }
}

function toast(message, type = 'success') {
  const host = mountEl?.querySelector('#vsc-toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `vscode-toast ${type}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function restoreTabsFromState() {
  if (ctx.state.fsOpenFile && ctx.state.fsEditorContent != null) {
    const path = ctx.state.fsOpenFile;
    const tab = {
      path,
      content: ctx.state.fsEditorContent,
      savedContent: ctx.state.fsEditorContent,
      dirty: false,
      language: detectLanguage(path),
    };
    fs.openTabs.push(tab);
    fs.activePath = path;
    renderTabs();
    renderEditorShell();
    renderEditorContent();
    renderBreadcrumb();
    updateStatusBar();
  }
}
