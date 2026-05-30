import { getSetting, setSetting } from '../permissionService.js';
import { CASE_STATUSES, CASE_PUNISH_TYPES, updateCaseStatus, updateCaseType } from './punishmentCases.js';

const STATUS_TAG_MAP_KEY = 'discord_punishment_forum_tag_map';
const TYPE_TAG_MAP_KEY = 'discord_punishment_forum_type_tag_map';

function parseTagMapRaw(raw, valueKey, allowedValues) {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row) => ({
        tagId: String(row.tagId || row.tag_id || '').trim(),
        [valueKey]: String(row[valueKey] || row.status || row.type || '')
          .trim()
          .toLowerCase(),
        tagName: row.tagName || row.tag_name ? String(row.tagName || row.tag_name).trim() : '',
      }))
      .filter(
        (row) =>
          row.tagId &&
          /^\d{17,20}$/.test(row.tagId) &&
          allowedValues.includes(row[valueKey])
      );
  } catch {
    return [];
  }
}

function saveTagMap(db, key, entries, valueKey, allowedValues) {
  const normalized = [];
  const seen = new Set();
  for (const row of Array.isArray(entries) ? entries : []) {
    const tagId = String(row.tagId || row.tag_id || '').trim();
    const value = String(row[valueKey] || row.status || row.type || '')
      .trim()
      .toLowerCase();
    if (!tagId || !/^\d{17,20}$/.test(tagId)) continue;
    if (!allowedValues.includes(value)) continue;
    const dedupeKey = `${tagId}:${value}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    normalized.push({
      tagId,
      [valueKey]: value,
      tagName: row.tagName || row.tag_name ? String(row.tagName || row.tag_name).trim().slice(0, 80) : '',
    });
  }
  setSetting(db, key, JSON.stringify(normalized));
  return normalized;
}

export function getPunishmentForumTagMap(db) {
  return parseTagMapRaw(getSetting(db, STATUS_TAG_MAP_KEY, '[]'), 'status', CASE_STATUSES);
}

export function savePunishmentForumTagMap(db, entries) {
  return saveTagMap(db, STATUS_TAG_MAP_KEY, entries, 'status', CASE_STATUSES);
}

export function getPunishmentForumTypeTagMap(db) {
  return parseTagMapRaw(getSetting(db, TYPE_TAG_MAP_KEY, '[]'), 'type', CASE_PUNISH_TYPES);
}

/** Unique panel statuses that have at least one forum tag mapped. */
export function getMappedCaseStatuses(db) {
  return [...new Set(getPunishmentForumTagMap(db).map((m) => m.status))];
}

/** Unique panel types that have at least one forum tag mapped. */
export function getMappedCaseTypes(db) {
  return [...new Set(getPunishmentForumTypeTagMap(db).map((m) => m.type))];
}

function withCurrentValue(values, current) {
  const cur = String(current || '').toLowerCase();
  const list = [...values];
  if (cur && !list.includes(cur)) list.unshift(cur);
  return list;
}

export function getSelectableCaseStatuses(db, currentStatus) {
  return withCurrentValue(getMappedCaseStatuses(db), currentStatus);
}

export function getSelectableCaseTypes(db, currentType) {
  return withCurrentValue(getMappedCaseTypes(db), currentType);
}

export function assertStatusMappedToForumTag(db, status) {
  const normalized = String(status || '').trim().toLowerCase();
  const mapped = getMappedCaseStatuses(db);
  if (mapped.length === 0) {
    throw new Error(
      'No status forum tags configured. Add tag → status mappings in Settings → Discord punishment forum.'
    );
  }
  if (!mapped.includes(normalized)) {
    throw new Error(
      `Status "${normalized}" is not linked to a forum tag. Add the mapping in Settings → Discord punishment forum.`
    );
  }
  return normalized;
}

export function assertTypeMappedToForumTag(db, type) {
  const normalized = String(type || '').trim().toLowerCase();
  const mapped = getMappedCaseTypes(db);
  if (mapped.length === 0) {
    throw new Error(
      'No type forum tags configured. Add tag → type mappings in Settings → Discord punishment forum.'
    );
  }
  if (!mapped.includes(normalized)) {
    throw new Error(
      `Type "${normalized}" is not linked to a forum tag. Add the mapping in Settings → Discord punishment forum.`
    );
  }
  return normalized;
}

export function savePunishmentForumTypeTagMap(db, entries) {
  return saveTagMap(db, TYPE_TAG_MAP_KEY, entries, 'type', CASE_PUNISH_TYPES);
}

function resolveValueFromAppliedTags(appliedTagIds, tagMap, valueKey) {
  if (!tagMap?.length || !appliedTagIds?.length) return null;
  const byTag = new Map(tagMap.map((m) => [m.tagId, m[valueKey]]));
  for (const id of appliedTagIds) {
    const sid = String(id);
    if (byTag.has(sid)) return byTag.get(sid);
  }
  return null;
}

export function resolveStatusFromAppliedTags(appliedTagIds, tagMap) {
  return resolveValueFromAppliedTags(appliedTagIds, tagMap, 'status');
}

export function resolveTypeFromAppliedTags(appliedTagIds, typeTagMap) {
  return resolveValueFromAppliedTags(appliedTagIds, typeTagMap, 'type');
}

/** Build Discord applied tag IDs for a case (preserves unmapped tags). */
export function buildAppliedTagsForCase(thread, db, caseRow, overrides = {}) {
  const statusMap = getPunishmentForumTagMap(db);
  const typeMap = getPunishmentForumTypeTagMap(db);
  const status = String(overrides.status ?? caseRow?.status ?? 'unknown').toLowerCase();
  const type = String(overrides.type ?? caseRow?.type ?? 'unknown').toLowerCase();

  const allMapped = new Set([
    ...statusMap.map((m) => m.tagId),
    ...typeMap.map((m) => m.tagId),
  ]);

  const keep = (thread?.appliedTags || []).filter((id) => !allMapped.has(String(id)));
  const statusTags = statusMap.filter((m) => m.status === status).map((m) => m.tagId);
  const typeTags = typeMap.filter((m) => m.type === type).map((m) => m.tagId);

  return [...new Set([...keep, ...statusTags, ...typeTags])];
}

/** Tag IDs for a case status + type (no existing thread). */
export function buildAppliedTagIdsForValues(db, status, type) {
  const statusMap = getPunishmentForumTagMap(db);
  const typeMap = getPunishmentForumTypeTagMap(db);
  const statusNorm = String(status || '').toLowerCase();
  const typeNorm = String(type || '').toLowerCase();
  const statusTags = statusMap.filter((m) => m.status === statusNorm).map((m) => m.tagId);
  const typeTags = typeMap.filter((m) => m.type === typeNorm).map((m) => m.tagId);
  return [...new Set([...statusTags, ...typeTags])];
}

/**
 * Forum channels often require at least one tag when creating a post.
 * Prefer mapped status + type tags, then any mapped tag, then the channel default.
 */
export function resolveRequiredForumTagIds(db, status, type, parentChannel) {
  const tags = buildAppliedTagIdsForValues(db, status, type);
  if (tags.length) return tags;

  const typeMap = getPunishmentForumTypeTagMap(db);
  const statusMap = getPunishmentForumTagMap(db);
  const typeNorm = String(type || '').toLowerCase();
  const statusNorm = String(status || '').toLowerCase();

  const typeMatch = typeMap.find((m) => m.type === typeNorm);
  if (typeMatch) return [typeMatch.tagId];
  const statusMatch = statusMap.find((m) => m.status === statusNorm);
  if (statusMatch) return [statusMatch.tagId];
  if (typeMap.length) return [typeMap[0].tagId];
  if (statusMap.length) return [statusMap[0].tagId];

  const available = parentChannel?.availableTags;
  if (available?.length) return [available[0].id];
  return [];
}

async function setThreadAppliedTags(thread, nextTagIds) {
  const current = thread.appliedTags || [];
  if (
    nextTagIds.length === current.length &&
    nextTagIds.every((id, i) => String(id) === String(current[i]))
  ) {
    return false;
  }
  await thread.setAppliedTags(nextTagIds);
  return true;
}

export async function applyCaseTagsToDiscordThread(client, db, caseRow, overrides = {}) {
  if (!caseRow?.discord_thread_id || !client?.isReady()) return false;

  const statusMap = getPunishmentForumTagMap(db);
  const typeMap = getPunishmentForumTypeTagMap(db);
  if (!statusMap.length && !typeMap.length) return false;

  const thread = await client.channels.fetch(caseRow.discord_thread_id).catch(() => null);
  if (!thread?.isThread?.()) return false;

  const next = buildAppliedTagsForCase(thread, db, caseRow, overrides);
  return setThreadAppliedTags(thread, next);
}

export async function applyCaseStatusToDiscordThread(client, db, caseRow, status) {
  return applyCaseTagsToDiscordThread(client, db, caseRow, { status });
}

export async function applyCaseTypeToDiscordThread(client, db, caseRow, type) {
  return applyCaseTagsToDiscordThread(client, db, caseRow, { type });
}

export function syncCaseStatusFromThreadTagsByCaseId(db, caseId, thread) {
  const tagMap = getPunishmentForumTagMap(db);
  if (!tagMap.length || !thread?.appliedTags?.length) return null;
  const status = resolveStatusFromAppliedTags(thread.appliedTags, tagMap);
  if (!status) return null;
  return updateCaseStatus(db, caseId, status);
}

export function syncCaseTypeFromThreadTagsByCaseId(db, caseId, thread) {
  const typeMap = getPunishmentForumTypeTagMap(db);
  if (!typeMap.length || !thread?.appliedTags?.length) return null;
  const type = resolveTypeFromAppliedTags(thread.appliedTags, typeMap);
  if (!type) return null;
  return updateCaseType(db, caseId, type);
}

/** Sync panel status + type from forum thread tags. */
export function syncCaseFromThreadTagsByCaseId(db, caseId, thread) {
  const status = syncCaseStatusFromThreadTagsByCaseId(db, caseId, thread);
  const type = syncCaseTypeFromThreadTagsByCaseId(db, caseId, thread);
  return { status, type };
}

export async function fetchForumAvailableTags(client, channelId) {
  if (!client?.isReady() || !channelId) return [];
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.availableTags?.length) return [];
  return channel.availableTags.map((t) => ({
    id: t.id,
    name: t.name,
    moderated: !!t.moderated,
    emoji: t.emoji?.name || t.emoji?.id || null,
  }));
}
