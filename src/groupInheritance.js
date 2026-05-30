/** Group permission inheritance helpers. */

export function groupByIdMap(groups) {
  return Object.fromEntries(groups.map((g) => [g.id, g]));
}

export function resolveParentGroupId(groups, parentGroupSlug) {
  const slug = String(parentGroupSlug || '').trim();
  if (!slug) return null;
  const parent = groups.find((g) => g.slug === slug);
  return parent?.id ?? null;
}

export function wouldCreateInheritanceCycle(groups, groupId, newParentId) {
  if (!newParentId) return false;
  if (groupId === newParentId) return true;
  const byId = groupByIdMap(groups);
  const visited = new Set();
  let current = newParentId;
  while (current) {
    if (current === groupId) return true;
    if (visited.has(current)) return true;
    visited.add(current);
    current = byId[current]?.parent_group_id ?? null;
  }
  return false;
}

export function descendantSlugs(groups, groupId) {
  const out = new Set();
  const walk = (id) => {
    for (const g of groups) {
      if (g.parent_group_id === id && !out.has(g.slug)) {
        out.add(g.slug);
        walk(g.id);
      }
    }
  };
  walk(groupId);
  return out;
}

export function invalidParentSlugs(groups, groupSlug) {
  const group = groups.find((g) => g.slug === groupSlug);
  const invalid = new Set(['owner']);
  if (!group) return invalid;
  invalid.add(group.slug);
  for (const slug of descendantSlugs(groups, group.id)) invalid.add(slug);
  return invalid;
}

export function collectInheritedPermissions(group, groups, byGroupDirect) {
  if (!group?.parent_group_id) return [];
  const byId = groupByIdMap(groups);
  const set = new Set();
  let current = byId[group.parent_group_id];
  const visited = new Set();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    for (const p of byGroupDirect[current.slug] || []) set.add(p);
    current = current.parent_group_id ? byId[current.parent_group_id] : null;
  }
  return [...set].sort();
}

export function collectEffectivePermissions(group, groups, byGroupDirect, deniedSlugs = []) {
  const denied = new Set(deniedSlugs);
  const set = new Set(collectInheritedPermissions(group, groups, byGroupDirect));
  for (const p of byGroupDirect[group.slug] || []) set.add(p);
  for (const p of denied) set.delete(p);
  return [...set].sort();
}

export function buildEffectiveMap(groups, byGroupDirect, byGroupDenies = {}) {
  const effective = {};
  for (const g of groups) {
    if (g.slug === 'owner') continue;
    effective[g.slug] = collectEffectivePermissions(g, groups, byGroupDirect, byGroupDenies[g.slug] || []);
  }
  return effective;
}

export function enrichGroupRow(group, groups, byGroupDirect, byGroupDenies = {}) {
  const byId = groupByIdMap(groups);
  const parent = group.parent_group_id ? byId[group.parent_group_id] : null;
  const directPermissions = [...(byGroupDirect[group.slug] || [])].sort();
  const inheritedPermissions = collectInheritedPermissions(group, groups, byGroupDirect);
  const deniedPermissions = [...(byGroupDenies[group.slug] || [])].sort();
  const effectivePermissions =
    group.slug === 'owner'
      ? ['*']
      : collectEffectivePermissions(group, groups, byGroupDirect, deniedPermissions);
  return {
    ...group,
    builtIn: !!group.built_in,
    parentGroupId: group.parent_group_id ?? null,
    parentGroupSlug: parent?.slug ?? null,
    parentGroupName: parent?.name ?? null,
    directPermissions,
    inheritedPermissions,
    deniedPermissions,
    effectivePermissions,
    permissions: effectivePermissions,
  };
}
