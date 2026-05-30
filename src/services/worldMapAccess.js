import { staffHasPermission } from '../permissionService.js';

export function canViewWorldPlayerNames(groupSlug) {
  return staffHasPermission(groupSlug, 'world.view_players');
}

function stripSamplePlayers(samples) {
  return (samples || []).map((p) => ({
    city: p.city,
    region: p.region,
    joinedAt: p.joinedAt,
    serverId: p.serverId,
  }));
}

export function redactWorldMapSearchResults(results, canViewNames) {
  if (canViewNames) return results;
  return (results || []).map((r) => ({
    joinedAt: r.joinedAt,
    serverId: r.serverId,
    country: r.country,
    countryCode: r.countryCode,
    city: r.city,
    region: r.region,
    lat: r.lat,
    lon: r.lon,
    joinCount: r.joinCount,
  }));
}

export function redactWorldMapPayload(data, canViewNames) {
  if (!data) return data;
  if (canViewNames) {
    return { ...data, canViewPlayerNames: true };
  }
  return {
    ...data,
    canViewPlayerNames: false,
    countries: (data.countries || []).map((c) => ({
      ...c,
      samplePlayers: stripSamplePlayers(c.samplePlayers),
    })),
    markers: (data.markers || []).map((m) => ({
      ...m,
      samplePlayers: stripSamplePlayers(m.samplePlayers),
    })),
    recentJoins: (data.recentJoins || []).map((j) => ({
      joinedAt: j.joinedAt,
      serverId: j.serverId,
      country: j.country,
      countryCode: j.countryCode,
      city: j.city,
    })),
  };
}
