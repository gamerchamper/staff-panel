/** Groups & permissions admin view (split layout + inheritance). */

export async function loadAdminGroups(ctx) {
  const { api, escapeHtml, icon, state, $, $$, categorizePermissions } = ctx;
  if (typeof categorizePermissions !== 'function') {
    throw new Error('categorizePermissions is required');
  }
  ctx.categorizePermissions = categorizePermissions;
  ctx.$ = $;
  ctx.$$ = $$;
  const listEl = $('#admin-groups-list');
  const detailEl = $('#admin-groups-detail');
  if (!listEl || !detailEl) return;

  try {
    const [{ groups }, { permissions }] = await Promise.all([
      api('/admin/groups'),
      api('/admin/permissions'),
    ]);
    state.groupsCatalog = groups;
    state.groupsPermissions = permissions;

    const selectable = groups.filter((g) => g.slug !== 'owner');
    if (!state.groupsSelectedSlug || !groups.some((g) => g.slug === state.groupsSelectedSlug)) {
      state.groupsSelectedSlug = selectable[0]?.slug ?? null;
    }
    const selected = groups.find((g) => g.slug === state.groupsSelectedSlug);
    state.groupsSavedParentSlug = selected?.parentGroupSlug ?? '';

    renderGroupsList(ctx, groups);
    renderGroupDetail(ctx, groups, permissions);
    bindGroupsPage(ctx, groups, permissions);
  } catch (e) {
    detailEl.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
    listEl.innerHTML = '';
  }
}

function renderGroupsList(ctx, groups) {
  const { escapeHtml, icon, state, $, $$ } = ctx;
  const listEl = $('#admin-groups-list');
  const owner = groups.find((g) => g.slug === 'owner');
  const rest = groups.filter((g) => g.slug !== 'owner');

  listEl.innerHTML = `
    ${owner ? `<button type="button" class="groups-list-item owner ${state.groupsSelectedSlug === 'owner' ? 'active' : ''}" data-group-slug="owner">
      <span class="material-icons-round">workspace_premium</span>
      <span class="groups-list-text">
        <strong>${escapeHtml(owner.name)}</strong>
        <span class="muted">Full access</span>
      </span>
    </button>` : ''}
  ${rest
    .map((g) => {
      const inherit = g.parentGroupName
        ? `<span class="muted">Inherits ${escapeHtml(g.parentGroupName)}</span>`
        : `<span class="muted">${(g.effectivePermissions || []).length} permissions</span>`;
      return `<button type="button" class="groups-list-item ${state.groupsSelectedSlug === g.slug ? 'active' : ''}" data-group-slug="${escapeHtml(g.slug)}">
        <span class="material-icons-round">${g.builtIn ? 'shield' : 'group'}</span>
        <span class="groups-list-text">
          <strong>${escapeHtml(g.name)}</strong>
          <span class="mono muted">${escapeHtml(g.slug)}</span>
          ${inherit}
        </span>
      </button>`;
    })
    .join('')}`;

  $$('.groups-list-item', listEl).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.groupsSelectedSlug = btn.dataset.groupSlug;
      renderGroupsList(ctx, groups);
      renderGroupDetail(ctx, groups, state.groupsPermissions);
      bindGroupDetail(ctx, groups, state.groupsPermissions);
    });
  });
}

function renderGroupDetail(ctx, groups, permissions) {
  const { escapeHtml, icon, state, $ } = ctx;
  const categorizePermissions = ctx.categorizePermissions;
  const detailEl = $('#admin-groups-detail');
  const slug = state.groupsSelectedSlug;
  const group = groups.find((g) => g.slug === slug);

  if (!group) {
    detailEl.innerHTML = `<div class="panel-body groups-detail-empty">
      <span class="material-icons-round">shield</span>
      <p>Select a group from the list, or create a new one.</p>
    </div>`;
    return;
  }

  if (group.slug === 'owner') {
    detailEl.innerHTML = `<div class="panel-head">${icon('workspace_premium')} Owner</div>
      <div class="panel-body groups-owner-detail">
        <p>This group has unrestricted access to every permission in the panel.</p>
        <p class="muted">Owner permissions cannot be edited or inherited from another group.</p>
      </div>`;
    return;
  }

  const invalidParents = invalidParentOptions(groups, group.slug);
  const parentOptions = groups
    .filter((g) => g.slug !== 'owner' && !invalidParents.has(g.slug))
    .map(
      (g) =>
        `<option value="${escapeHtml(g.slug)}" ${g.slug === group.parentGroupSlug ? 'selected' : ''}>${escapeHtml(g.name)} (${escapeHtml(g.slug)})</option>`
    )
    .join('');

  if (!categorizePermissions) {
    detailEl.innerHTML = `<p class="error">Permission categories failed to load.</p>`;
    return;
  }

  const blocks = categorizePermissions(permissions);
  const inheritedSet = new Set(group.inheritedPermissions || []);
  const directSet = new Set(group.directPermissions || []);
  const deniedSet = new Set(group.deniedPermissions || []);
  const hasParent = inheritedSet.size > 0 || !!group.parentGroupSlug;

  const permHint = hasParent
    ? 'Checked = this group has the permission. Inherited items come from the parent — uncheck to block for this group only.'
    : 'Checked = granted directly to this group.';

  const unifiedBlocks = blocks
    .map((block) => {
      const items = block.items;
      if (!items.length) return '';
      const onCount = items.filter((p) => {
        const effective = (inheritedSet.has(p.slug) || directSet.has(p.slug)) && !deniedSet.has(p.slug);
        return effective;
      }).length;
      return `<details class="groups-perm-block" ${onCount < items.length ? 'open' : ''}>
        <summary>${escapeHtml(block.title)} <span class="groups-perm-count">${onCount}/${items.length}</span></summary>
        <div class="perm-tiles">${items
          .map((p) => {
            const isInherited = inheritedSet.has(p.slug);
            const isDirect = directSet.has(p.slug);
            const isDenied = deniedSet.has(p.slug);
            const effective = (isInherited || isDirect) && !isDenied;
            let sourceHint = '';
            if (isInherited && isDenied) sourceHint = ' · blocked (was inherited)';
            else if (isInherited && isDirect) sourceHint = ' · inherited + direct';
            else if (isInherited) sourceHint = ' · inherited';
            else if (isDirect) sourceHint = ' · direct';
            return `<label class="perm-tile ${effective ? 'on' : ''} ${isInherited ? 'perm-inherited' : ''}">
              <input type="checkbox" data-g="${escapeHtml(group.slug)}" data-p="${escapeHtml(p.slug)}" data-was-inherited="${isInherited ? '1' : '0'}" ${effective ? 'checked' : ''} hidden />
              <span class="perm-tile-check material-icons-round">${effective ? 'check_circle' : 'radio_button_unchecked'}</span>
              <span class="perm-tile-label">${escapeHtml(p.slug)}</span>
              <span class="perm-tile-desc">${escapeHtml(p.description || '')}${sourceHint}</span>
            </label>`;
          })
          .join('')}</div>
      </details>`;
    })
    .join('');

  detailEl.innerHTML = `
    <div class="panel-head groups-detail-head">
      <div>
        <h3>${escapeHtml(group.name)}</h3>
        <span class="mono muted">${escapeHtml(group.slug)}</span>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="groups-save-perms">${icon('save')} Save permissions</button>
    </div>
    <div class="panel-body groups-detail-body">
      <section class="groups-settings-card">
        <h4>${icon('tune')} Group settings</h4>
        <div class="groups-settings-grid">
          <label>Display name<input type="text" id="group-edit-name" value="${escapeHtml(group.name)}" /></label>
          <label>Rank<input type="number" id="group-edit-rank" min="0" max="99" value="${Number(group.rank) || 0}" /></label>
          <label>Inherit from
            <select id="group-edit-parent">
              <option value="">None</option>
              ${parentOptions}
            </select>
          </label>
        </div>
        <div class="groups-settings-actions">
          <button type="button" class="btn btn-ghost btn-sm" id="groups-save-settings">${icon('save')} Save settings</button>
          <span id="groups-settings-msg" class="muted"></span>
        </div>
      </section>

      <div class="groups-stats-row">
        <span class="groups-stat"><strong>${(group.inheritedPermissions || []).length}</strong> inherited</span>
        <span class="groups-stat"><strong>${(group.deniedPermissions || []).length}</strong> blocked</span>
        <span class="groups-stat"><strong>${(group.directPermissions || []).length}</strong> direct</span>
        <span class="groups-stat"><strong>${(group.effectivePermissions || []).length}</strong> effective</span>
      </div>

      <div class="groups-perms-panel">
        <section class="groups-perm-section groups-perm-section-unified">
          <div class="groups-section-head">
            <h4>${icon('shield')} Permissions</h4>
            <p class="muted">${permHint}</p>
          </div>
          <div class="groups-perm-scroll">${unifiedBlocks}</div>
        </section>
      </div>
      <p id="groups-perms-msg" class="error hidden"></p>
    </div>`;
}

function groupParentId(g) {
  return g.parentGroupId ?? g.parent_group_id ?? null;
}

function invalidParentOptions(groups, groupSlug) {
  const group = groups.find((g) => g.slug === groupSlug);
  const invalid = new Set(['owner']);
  if (!group) return invalid;
  invalid.add(group.slug);
  const walk = (id) => {
    for (const g of groups) {
      if (groupParentId(g) === id) {
        invalid.add(g.slug);
        walk(g.id);
      }
    }
  };
  walk(group.id);
  return invalid;
}

function bindGroupsPage(ctx, groups, permissions) {
  const { $ } = ctx;
  const newBtn = $('#groups-new-btn');
  if (newBtn && !newBtn.dataset.bound) {
    newBtn.dataset.bound = '1';
    newBtn.addEventListener('click', () => openNewGroupModal(ctx, ctx.state.groupsCatalog || groups));
  }
  bindGroupDetail(ctx, groups, permissions);
}

function collectGroupPermissionPayload(slug, detailRoot, $$) {
  const permissions = [];
  const denies = [];
  $$(`input[data-g="${slug}"][data-p]`, detailRoot).forEach((input) => {
    const perm = input.dataset.p;
    if (!perm) return;
    const wasInherited = input.dataset.wasInherited === '1';
    if (input.checked) {
      if (!wasInherited) permissions.push(perm);
    } else if (wasInherited) {
      denies.push(perm);
    }
  });
  return { permissions, denies };
}

async function saveGroupPermissions(ctx, slug, detailRoot) {
  const { api, icon, state, $, $$ } = ctx;
  const parentSelect = $('#group-edit-parent');
  const parentChanged =
    parentSelect && (parentSelect.value || '') !== String(state.groupsSavedParentSlug ?? '');

  if (parentChanged) {
    await api(`/admin/groups/${encodeURIComponent(slug)}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: $('#group-edit-name')?.value?.trim(),
        rank: Number($('#group-edit-rank')?.value),
        parentGroupSlug: parentSelect.value || null,
      }),
    });
  }

  const payload = collectGroupPermissionPayload(slug, detailRoot, $$);
  await api(`/admin/groups/${encodeURIComponent(slug)}/permissions`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

function bindGroupDetail(ctx, groups, permissions) {
  const { api, icon, state, $, $$ } = ctx;
  const slug = state.groupsSelectedSlug;
  if (!slug || slug === 'owner') return;

  const detailRoot = $('#admin-groups-detail');

  $$('.perm-tile input[type="checkbox"]', detailRoot).forEach((input) => {
    input.addEventListener('change', () => {
      const tile = input.closest('.perm-tile');
      tile.classList.toggle('on', input.checked);
      const check = tile.querySelector('.perm-tile-check');
      if (check) check.textContent = input.checked ? 'check_circle' : 'radio_button_unchecked';
    });
  });

  const settingsBtn = $('#groups-save-settings');
  if (settingsBtn && !settingsBtn.dataset.bound) {
    settingsBtn.dataset.bound = '1';
    settingsBtn.addEventListener('click', async () => {
    const msg = $('#groups-settings-msg');
    msg.textContent = '';
    try {
      await api(`/admin/groups/${encodeURIComponent(slug)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: $('#group-edit-name')?.value?.trim(),
          rank: Number($('#group-edit-rank')?.value),
          parentGroupSlug: $('#group-edit-parent')?.value || null,
        }),
      });
      msg.textContent = 'Settings saved';
      state.groupsSavedParentSlug = $('#group-edit-parent')?.value || '';
      await loadAdminGroups(ctx);
    } catch (e) {
      msg.textContent = e.message;
      msg.classList.add('error');
    }
    });
  }

  const permsBtn = $('#groups-save-perms');
  if (permsBtn && !permsBtn.dataset.bound) {
    permsBtn.dataset.bound = '1';
    permsBtn.addEventListener('click', async () => {
    const errEl = $('#groups-perms-msg');
    errEl?.classList.add('hidden');
    try {
      await saveGroupPermissions(ctx, slug, detailRoot);
      const btn = $('#groups-save-perms');
      if (btn) {
        btn.innerHTML = `${icon('check')} Saved`;
        setTimeout(() => {
          btn.innerHTML = `${icon('save')} Save permissions`;
        }, 2000);
      }
      await loadAdminGroups(ctx);
    } catch (e) {
      if (errEl) {
        errEl.textContent = e.message;
        errEl.classList.remove('hidden');
      }
    }
    });
  }
}

function openNewGroupModal(ctx, groups) {
  const { escapeHtml, icon, state, $ } = ctx;
  const modal = $('#groups-modal');
  if (!modal) return;

  const parentOptions = groups
    .filter((g) => g.slug !== 'owner')
    .map((g) => `<option value="${escapeHtml(g.slug)}">${escapeHtml(g.name)} (${escapeHtml(g.slug)})</option>`)
    .join('');

  modal.classList.remove('hidden');
  modal.innerHTML = `
    <div class="modal-backdrop" id="groups-modal-backdrop">
      <div class="login-card groups-modal-card animate-in">
        <h3>${icon('group_add')} New group</h3>
        <p class="muted">Create a custom group. You can inherit permissions from an existing group.</p>
        <form id="groups-create-form" class="groups-create-form">
          <label>Slug (lowercase)<input name="slug" required pattern="[a-z0-9_-]+" placeholder="trial-mod" /></label>
          <label>Display name<input name="name" required placeholder="Trial Mod" /></label>
          <label>Rank<input name="rank" type="number" min="0" max="99" value="15" /></label>
          <label>Inherit from
            <select name="parentGroupSlug">
              <option value="">None</option>
              ${parentOptions}
            </select>
          </label>
          <p id="groups-create-error" class="error hidden"></p>
          <div class="groups-modal-actions">
            <button type="button" class="btn btn-ghost" id="groups-modal-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${icon('add')} Create group</button>
          </div>
        </form>
      </div>
    </div>`;

  const close = () => {
    modal.classList.add('hidden');
    modal.innerHTML = '';
  };

  $('#groups-modal-cancel')?.addEventListener('click', close);
  $('#groups-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'groups-modal-backdrop') close();
  });

  $('#groups-create-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#groups-create-error');
    errEl?.classList.add('hidden');
    const fd = new FormData(e.target);
    try {
      await ctx.api('/admin/groups', {
        method: 'POST',
        body: JSON.stringify({
          slug: String(fd.get('slug') || '').toLowerCase(),
          name: fd.get('name'),
          rank: Number(fd.get('rank')),
          parentGroupSlug: fd.get('parentGroupSlug') || null,
        }),
      });
      state.groupsSelectedSlug = String(fd.get('slug') || '').toLowerCase();
      close();
      await loadAdminGroups(ctx);
    } catch (ex) {
      if (errEl) {
        errEl.textContent = ex.message;
        errEl.classList.remove('hidden');
      }
    }
  });
}
