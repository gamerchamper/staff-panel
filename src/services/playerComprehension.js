/**
 * Player Comprehension — multi-signal analysis of chat, geo, punishments, tickets, and play patterns.
 * Produces staff-oriented trait scores, inferred motives/goals, and actionable briefing.
 */

import { getPlayerProfile } from './playerProfile.js';
import { buildPlayerLookup } from './playerLookup.js';
import { lookupIpsGeo } from './ipGeo.js';
import {
  fetchPlanPlayer,
  fetchPlanPlayersTable,
  getPlayerPlanSettings,
} from './playerPlan.js';
import {
  LEADERBOARD_REFRESH_INTERVAL_MS,
  getCachedLeaderboard,
  planCacheKey,
  saveLeaderboardCache,
} from './comprehensionLeaderboardCache.js';
import { recordComprehensionHistory } from './comprehensionHistory.js';
import { scanPlayerDiscordMentions, discordHitsToMessages } from './discordPlayerScan.js';

const MS_DAY = 86_400_000;
const DISCORD_TEXT_BLEND = 0.44;

/** Weighted keyword lexicons (Minecraft / community context). */
const LEXICONS = {
  helpSeeking: [
    'help',
    'how do',
    'how to',
    'where is',
    'where are',
    'what is',
    'can someone',
    'anyone know',
    'stuck',
    'lost',
    'confused',
    'need help',
    'looking for',
  ],
  helping: ['here you go', 'you can', 'try this', 'use /', 'go to', 'i think you', 'tip:', 'fyi'],
  social: ['lol', 'lmao', 'haha', 'gg', 'ty', 'thanks', 'thank you', 'welcome', 'hi', 'hey', 'hello', 'brb', 'afk'],
  conflict: ['stfu', 'shut up', 'idiot', 'dumb', 'trash', 'noob', 'ez', 'cope', 'mad', 'cry', 'loser', 'kys'],
  toxic: ['fuck', 'shit', 'bitch', 'asshole', 'retard', 'rape', 'nazi', 'hitler'],
  trade: ['buy', 'sell', 'trade', 'shop', 'auction', 'ah', 'pay', 'coins', 'money', '$', 'deal'],
  pvp: ['kill', 'pvp', 'fight', 'raid', 'grief', 'steal', 'stole', 'trap', 'base', 'invade'],
  grind: ['farm', 'grind', 'mining', 'mine', 'enchant', 'xp', 'level', 'progress', 'build', 'building'],
  staffMention: ['admin', 'mod', 'staff', 'report', 'ban', 'mute', 'appeal', 'ticket'],
  positive: ['love', 'awesome', 'great', 'nice', 'cool', 'fun', 'enjoy', 'appreciate', 'best'],
  negative: ['hate', 'sucks', 'worst', 'boring', 'dead', 'quit', 'leaving', 'unfair', 'rigged'],
  rules: ['hack', 'hacker', 'xray', 'cheat', 'cheater', 'exploit', 'duping', 'alt', 'ban evade'],
};

const MOTIVE_RULES = [
  {
    id: 'learn_survival',
    label: 'Learning the server',
    goals: ['Understand mechanics', 'Find resources', 'Progress safely'],
    when: (s) => s.helpSeeking >= 55 && s.grind >= 40 && s.toxicity < 35,
    confidence: (s) => Math.min(95, 40 + s.helpSeeking * 0.4 + (100 - s.toxicity) * 0.2),
  },
  {
    id: 'social_belonging',
    label: 'Social connection',
    goals: ['Make friends', 'Participate in chat', 'Feel part of the community'],
    when: (s) =>
      (s.social >= 60 && s.pmRatio >= 25 && s.toxicity < 45) ||
      (s.discordSocial >= 45 && s.social >= 50 && s.toxicity < 50),
    confidence: (s) =>
      Math.min(92, 35 + s.social * 0.4 + (s.discordLinked ? 15 : 0) + s.discordSocial * 0.15),
  },
  {
    id: 'discord_community',
    label: 'Discord community presence',
    goals: ['Stay connected on Discord', 'Discuss server off-game', 'Coordinate with players'],
    when: (s) => s.discordSocial >= 50 && s.toxicity < 55,
    confidence: (s) => Math.min(90, 30 + s.discordSocial * 0.55),
  },
  {
    id: 'economic',
    label: 'Economic progress',
    goals: ['Accumulate wealth', 'Trade efficiently', 'Dominate markets'],
    when: (s) => s.trade >= 50,
    confidence: (s) => Math.min(90, 30 + s.trade * 0.55),
  },
  {
    id: 'competitive_pvp',
    label: 'Competitive / PvP focus',
    goals: ['Win fights', 'Dominate others', 'Test skills against players'],
    when: (s) => s.pvp >= 55 && s.conflict >= 35,
    confidence: (s) => Math.min(88, 25 + s.pvp * 0.5 + s.conflict * 0.15),
  },
  {
    id: 'rule_breaking',
    label: 'Rule-bending or cheating suspicion',
    goals: ['Gain unfair advantage', 'Avoid consequences', 'Push boundaries'],
    when: (s) => s.rules >= 40 || s.punishmentSeverity >= 50 || s.altRisk >= 55,
    confidence: (s) =>
      Math.min(94, 20 + s.rules * 0.4 + s.punishmentSeverity * 0.35 + s.altRisk * 0.2),
  },
  {
    id: 'staff_resolution',
    label: 'Seeking staff resolution',
    goals: ['Resolve a dispute', 'Appeal punishment', 'Report another player'],
    when: (s) => s.staffMention >= 45 || s.ticketOpener,
    confidence: (s) => Math.min(93, 35 + s.staffMention * 0.4 + (s.ticketOpener ? 25 : 0)),
  },
  {
    id: 'frustrated',
    label: 'Frustration / dissatisfaction',
    goals: ['Vent frustration', 'Change outcomes', 'May churn if ignored'],
    when: (s) => s.negative >= 45 && (s.punishmentSeverity >= 30 || s.conflict >= 35),
    confidence: (s) => Math.min(90, 30 + s.negative * 0.4 + s.conflict * 0.2),
  },
  {
    id: 'casual_fun',
    label: 'Casual enjoyment',
    goals: ['Relax and play', 'Low-stakes fun', 'Minimal commitment'],
    when: (s) => s.social >= 40 && s.toxicity < 30 && s.punishmentSeverity < 25,
    confidence: (s) => Math.min(85, 40 + s.social * 0.3 + (100 - s.toxicity) * 0.25),
  },
  {
    id: 'afk_progression',
    label: 'AFK / passive progression',
    goals: ['Farm while away', 'Accumulate resources offline', 'Low chat engagement'],
    when: (s) => s.planAfkFocus >= 65 && s.grind >= 40,
    confidence: (s) => Math.min(88, 30 + s.planAfkFocus * 0.45 + s.grind * 0.2),
  },
  {
    id: 'returning_player',
    label: 'Returning after absence',
    goals: ['Catch up on changes', 'Re-learn meta', 'Test if server still fits'],
    when: (s) => s.planRetentionRisk >= 50 && s.veteran >= 45,
    confidence: (s) => Math.min(86, 35 + s.planRetentionRisk * 0.4 + s.veteran * 0.2),
  },
  {
    id: 'established_regular',
    label: 'Established regular',
    goals: ['Maintain progress', 'Stay in community loop', 'Long-term account'],
    when: (s) => s.veteran >= 60 && s.planEngagement >= 45 && s.planRuleRisk < 40,
    confidence: (s) => Math.min(90, 40 + s.veteran * 0.35 + s.planEngagement * 0.2),
  },
  {
    id: 'pvp_hunter',
    label: 'PvP hunter (analytics)',
    goals: ['Seek player combat', 'Dominate opponents', 'High combat activity'],
    when: (s) => s.planPvp >= 55,
    confidence: (s) => Math.min(92, 35 + s.planPvp * 0.5),
  },
  {
    id: 'land_builder',
    label: 'Land / claims builder',
    goals: ['Secure territory', 'Protect builds', 'Long-term base investment'],
    when: (s) => s.planBuilder >= 50,
    confidence: (s) => Math.min(85, 30 + s.planBuilder * 0.55),
  },
  {
    id: 'moderation_watch',
    label: 'Under moderation scrutiny',
    goals: ['Avoid further punishment', 'May appeal or argue', 'Heightened staff visibility'],
    when: (s) => s.planRuleRisk >= 55 || s.planStaffHeat >= 50,
    confidence: (s) => Math.min(94, 25 + s.planRuleRisk * 0.45 + s.planStaffHeat * 0.25),
  },
];

/** When Plan data exists, traits/motives weight Plan this much (rest = panel chat/geo). */
const PLAN_BLEND_WEIGHT = 0.58;

function blendScore(panelScore, planScore, hasPlan) {
  if (!hasPlan || planScore == null) return panelScore;
  return clamp(panelScore * (1 - PLAN_BLEND_WEIGHT) + planScore * PLAN_BLEND_WEIGHT);
}

/**
 * Convert normalized Plan player into 0–100 scores used by the comprehension engine.
 */
function buildPlanSignals(planPlayer) {
  if (!planPlayer) return null;

  const playtimeDays = (planPlayer.playtimeMs || 0) / MS_DAY;
  const playtime7dH = (planPlayer.playtime7d || 0) / 3_600_000;
  const playtime30dH = (planPlayer.playtime30d || 0) / 3_600_000;
  const kdr30 = parseFloat(String(planPlayer.playerKdr30d || '0')) || 0;
  const balance = Number(planPlayer.balance);
  const hasBalance = Number.isFinite(balance);

  const engagement = clamp(
    (planPlayer.activityIndex || 0) * 0.85 +
      Math.min(35, playtime7dH * 4) +
      Math.min(25, (planPlayer.sessions7d || 0) * 4) +
      (planPlayer.online ? 15 : 0)
  );

  const veteran = clamp(
    Math.log10(playtimeDays + 1) * 32 +
      Math.min(35, (planPlayer.sessionCount || 0) * 1.5) +
      Math.min(20, playtimeDays / 3)
  );

  const competitiveness = clamp(
    (planPlayer.playerKills7d || 0) * 14 +
      (planPlayer.playerKills30d || 0) * 5 +
      kdr30 * 12 +
      Math.min(25, (planPlayer.deaths7d || 0) * 2)
  );

  const grinding = clamp(
    Math.log10((planPlayer.mobKills30d || 0) + (planPlayer.mobKillCount || 0) + 1) * 28 +
      Math.min(30, playtime30dH * 2) +
      (planPlayer.afkRatio >= 50 && planPlayer.mobKills30d > 20 ? 15 : 0)
  );

  const economic = clamp(
    (hasBalance && balance > 10_000 ? 75 : hasBalance && balance > 2_000 ? 55 : hasBalance && balance > 500 ? 35 : 0) +
      Math.min(25, (planPlayer.claimCount || 0) * 4)
  );

  const ruleRisk = clamp(
    (planPlayer.banned ? 95 : 0) +
      (planPlayer.jailed ? 55 : 0) +
      (planPlayer.muted ? 30 : 0) +
      (planPlayer.kickCount || 0) * 14 +
      (planPlayer.operator ? -15 : 0)
  );

  const social = clamp(
    (planPlayer.discordLinked ? 35 : 8) +
      Math.min(30, 100 - (planPlayer.afkRatio || 0) * 0.35) +
      Math.min(20, (planPlayer.sessions30d || 0) * 2)
  );

  const staffHeat = clamp(
    (planPlayer.muted ? 40 : 0) +
      (planPlayer.jailed ? 45 : 0) +
      (planPlayer.banned ? 50 : 0) +
      (planPlayer.kickCount || 0) * 10
  );

  const retentionRisk =
    playtimeDays >= 2 && playtime30dH < 0.5 && (planPlayer.sessions30d || 0) === 0 ? 70 : playtime7dH < 0.25 ? 45 : 0;

  const recentActivity = clamp(playtime7dH * 8 + (planPlayer.sessions7d || 0) * 8);

  const builder = clamp((planPlayer.claimCount || 0) * 12 + (planPlayer.claimCount >= 3 ? 20 : 0));

  const cooperation = clamp(
    55 -
      ruleRisk * 0.35 +
      (planPlayer.discordLinked ? 10 : 0) +
      (engagement > 50 && competitiveness < 40 ? 15 : 0)
  );

  return {
    engagement,
    veteran,
    competitiveness,
    grinding,
    economic,
    ruleRisk,
    social,
    staffHeat,
    retentionRisk,
    recentActivity,
    builder,
    cooperation,
    afkFocus: planPlayer.afkRatio || 0,
    pvpScore: competitiveness,
    inactive: (planPlayer.activityIndex || 0) < 12 && playtime30dH < 0.3,
    playtimeDays,
    playtime30dH,
  };
}

function clamp(n, lo = 0, hi = 100) {
  const v = Number(n);
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function normalizeText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/§[0-9a-fk-or]/gi, '')
    .replace(/[^\w\s$?']/g, ' ');
}

function scoreLexicon(text, terms) {
  const t = normalizeText(text);
  if (!t.trim()) return 0;
  let hits = 0;
  for (const term of terms) {
    if (term.length <= 2) {
      if (t.includes(term)) hits++;
    } else if (t.includes(term)) {
      hits += term.split(/\s+/).length > 1 ? 2 : 1;
    }
  }
  const words = t.split(/\s+/).filter(Boolean).length || 1;
  return clamp((hits / Math.sqrt(words)) * 45 + hits * 8);
}

function analyzeMessages(messages) {
  const corpus = messages.map((m) => m.message || m.message_legacy || '').join('\n');
  const lines = messages.map((m) => normalizeText(m.message || m.message_legacy || '')).filter(Boolean);

  let capsLines = 0;
  let questionLines = 0;
  let exclaimLines = 0;
  let totalChars = 0;

  for (const raw of messages) {
    const msg = String(raw.message || raw.message_legacy || '');
    if (!msg.trim()) continue;
    totalChars += msg.length;
    if (/[A-Z]{4,}/.test(msg) && msg === msg.toUpperCase()) capsLines++;
    if (msg.includes('?')) questionLines++;
    if (msg.includes('!')) exclaimLines++;
  }

  const lexScores = {};
  for (const [key, terms] of Object.entries(LEXICONS)) {
    lexScores[key] = scoreLexicon(corpus, terms);
  }

  const perLineAvg = lines.length ? totalChars / lines.length : 0;
  const toxicity = clamp(lexScores.toxic * 1.2 + lexScores.conflict * 0.85);
  const cooperation = clamp(lexScores.helping * 0.9 + lexScores.positive * 0.5 - toxicity * 0.3);
  const aggression = clamp(lexScores.conflict * 0.9 + lexScores.pvp * 0.4 + capsLines * 3);

  return {
    lexScores,
    toxicity,
    cooperation,
    aggression,
    capsRate: lines.length ? clamp((capsLines / lines.length) * 100) : 0,
    questionRate: lines.length ? clamp((questionLines / lines.length) * 100) : 0,
    exclaimRate: lines.length ? clamp((exclaimLines / lines.length) * 100) : 0,
    avgMessageLength: Math.round(perLineAvg),
    sampleSize: messages.length,
  };
}

/** Blend in-game chat analysis with Discord guild + ticket message text. */
function mergeTextAnalysis(panelText, discordText) {
  if (!discordText || discordText.sampleSize < 2) return panelText;
  const w = clamp(DISCORD_TEXT_BLEND + Math.min(12, discordText.sampleSize), 0, 52) / 100;
  const p = 1 - w;
  const lexScores = {};
  const keys = new Set([
    ...Object.keys(panelText.lexScores || {}),
    ...Object.keys(discordText.lexScores || {}),
  ]);
  for (const key of keys) {
    lexScores[key] = clamp(
      (panelText.lexScores[key] || 0) * p + (discordText.lexScores[key] || 0) * w
    );
  }
  return {
    ...panelText,
    lexScores,
    toxicity: clamp(panelText.toxicity * p + discordText.toxicity * w),
    cooperation: clamp(panelText.cooperation * p + discordText.cooperation * w),
    aggression: clamp(panelText.aggression * p + discordText.aggression * w),
    sampleSize: panelText.sampleSize + discordText.sampleSize,
    panelSampleSize: panelText.sampleSize,
    discordSampleSize: discordText.sampleSize,
    discordBlendWeight: Math.round(w * 100),
  };
}

function buildDiscordSignals(discordScan) {
  if (!discordScan?.available) return null;
  const msgs = discordScan.messages || [];
  const linked = discordScan.linkedMembers?.length || 0;
  const authorMsgs = msgs.filter(
    (m) => m.matchType === 'linked_user' || m.matchType === 'author_mc_match' || m.matchType === 'saved_discord'
  ).length;
  const mentionMsgs = msgs.filter((m) => String(m.matchType || '').startsWith('content')).length;
  const ticketDb = msgs.filter((m) => m.source === 'ticket_db').length;

  return {
    messageCount: msgs.length,
    linkedMemberCount: linked,
    authorMessageCount: authorMsgs,
    mentionCount: mentionMsgs,
    ticketDbCount: ticketDb,
    socialBoost: clamp(linked * 12 + authorMsgs * 4 + Math.min(30, msgs.length * 2)),
    staffHeat: clamp(
      (discordScan.profile?.excludeAutoDiscordMatch ? 0 : linked ? 15 : 0) +
        msgs.filter((m) => LEXICONS.staffMention.some((t) => normalizeText(m.content || '').includes(t)))
          .length *
          8
    ),
    hasLinkedIdentity: linked > 0 || !!discordScan.profile?.discordUsername,
  };
}

function activityPattern(messages, sessions, planPlayer) {
  const hours = new Array(24).fill(0);
  for (const m of messages) {
    const h = new Date(Number(m.ts)).getHours();
    if (Number.isFinite(h)) hours[h]++;
  }
  for (const s of sessions) {
    const h = new Date(Number(s.ts)).getHours();
    if (Number.isFinite(h)) hours[h]++;
  }
  for (const s of planPlayer?.sessionEvents || []) {
    const h = new Date(s.ts).getHours();
    if (!Number.isFinite(h)) continue;
    const weight = Math.max(1, Math.min(8, Math.round((s.lengthMs || 0) / 3_600_000) + 1));
    hours[h] += weight;
  }

  const peakHour = hours.indexOf(Math.max(...hours));
  const total = hours.reduce((a, b) => a + b, 0) || 1;
  const night = hours.slice(0, 6).reduce((a, b) => a + b, 0) / total;
  const evening = hours.slice(18, 24).reduce((a, b) => a + b, 0) / total;

  let gaps = [];
  const tsList = [
    ...messages.map((m) => Number(m.ts)),
    ...sessions.map((s) => Number(s.ts)),
    ...(planPlayer?.sessionEvents || []).map((s) => s.ts),
  ]
    .filter((t) => t > 0)
    .sort((a, b) => a - b);
  for (let i = 1; i < tsList.length; i++) {
    gaps.push(tsList[i] - tsList[i - 1]);
  }
  gaps = gaps.filter((g) => g > 0 && g < MS_DAY * 14);
  let medianGap =
    gaps.length > 0 ? gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : null;

  let returnFrequency =
    medianGap == null
      ? 'unknown'
      : medianGap < MS_DAY
        ? 'daily'
        : medianGap < MS_DAY * 4
          ? 'regular'
          : 'sporadic';

  if (planPlayer) {
    if ((planPlayer.sessions7d || 0) >= 5) returnFrequency = 'daily';
    else if ((planPlayer.sessions30d || 0) >= 8) returnFrequency = 'regular';
    else if (planPlayer.playtime30d === 0 && (planPlayer.playtimeMs || 0) > MS_DAY) returnFrequency = 'sporadic';
    if (planPlayer.sessionEvents?.length >= 2 && !medianGap) {
      const planGaps = [];
      const ev = planPlayer.sessionEvents.map((s) => s.ts).sort((a, b) => a - b);
      for (let i = 1; i < ev.length; i++) planGaps.push(ev[i] - ev[i - 1]);
      const pg = planGaps.filter((g) => g > 0 && g < MS_DAY * 14);
      if (pg.length) medianGap = pg.sort((a, b) => a - b)[Math.floor(pg.length / 2)];
    }
  }

  return {
    peakHour: total > 0 ? peakHour : null,
    hourlyCounts: hours,
    totalEvents: total,
    nightOwlScore: clamp(night * 100),
    eveningScore: clamp(evening * 100),
    medianReturnGapMs: medianGap,
    returnFrequency,
    planInfluenced: !!planPlayer,
  };
}

function punishmentSeverity(punishments) {
  if (!punishments.length) return { score: 0, active: 0, types: [] };
  const weights = {
    ban: 90,
    tempban: 75,
    ipban: 95,
    mute: 45,
    warn: 25,
    kick: 35,
  };
  let score = 0;
  const types = new Set();
  let active = 0;
  for (const p of punishments) {
    const t = String(p.type || '').toLowerCase();
    types.add(t);
    score = Math.max(score, weights[t] || 40);
    if (p.active) active++;
  }
  return { score, active, types: [...types] };
}

async function buildGeoProfile(db, ips) {
  const unique = [...new Set((ips || []).map((r) => r.ip).filter(Boolean))].slice(0, 40);
  if (!unique.length) {
    return {
      countries: [],
      regions: [],
      timezoneHints: [],
      vpnSuspicion: 0,
      stability: 50,
      entries: [],
    };
  }

  const geoResults = await lookupIpsGeo(db, unique);
  const countries = new Map();
  const regions = new Map();
  const timezones = new Map();
  const entries = [];

  for (const g of geoResults) {
    if (g.status !== 'success' && !g.country) continue;
    entries.push({
      ip: g.ip,
      country: g.country,
      countryCode: g.countryCode,
      region: g.regionName,
      city: g.city,
      lat: g.lat,
      lon: g.lon,
      timezone: g.timezone,
    });
    if (g.country) countries.set(g.country, (countries.get(g.country) || 0) + 1);
    if (g.regionName) regions.set(g.regionName, (regions.get(g.regionName) || 0) + 1);
    if (g.timezone) timezones.set(g.timezone, (timezones.get(g.timezone) || 0) + 1);
  }

  const countryCount = countries.size;
  const vpnSuspicion = clamp(
    (countryCount > 3 ? 35 : countryCount > 1 ? 15 : 0) +
      (unique.length > 8 ? 25 : unique.length > 4 ? 12 : 0)
  );

  const topCountry = [...countries.entries()].sort((a, b) => b[1] - a[1])[0];
  const stability =
    countryCount <= 1 && unique.length <= 3 ? 85 : countryCount <= 2 ? 60 : 35;

  return {
    countries: [...countries.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count })),
    regions: [...regions.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({ name, count })),
    timezoneHints: [...timezones.entries()].map(([tz, count]) => ({ tz, count })),
    vpnSuspicion,
    stability: clamp(stability),
    primaryCountry: topCountry?.[0] || null,
    entries,
  };
}

function computeTraits(signals) {
  const plan = signals.planSignals;
  const hasPlan = !!plan;

  const tenureDays =
    plan?.playtimeDays ||
    (signals.firstSeen && signals.lastSeen
      ? Math.max(1, (signals.lastSeen - signals.firstSeen) / MS_DAY)
      : 1);

  const panelVeteran = clamp(Math.log10(tenureDays + 1) * 35 + signals.messageCount / 50);
  const panelEngagement = clamp(
    Math.log10(signals.messageCount + 1) * 30 + signals.joinCount * 2 + signals.uniqueServers * 8
  );

  const panelRuleCompliance = clamp(
    100 -
      signals.punishmentSeverity * 0.85 -
      signals.text.lexScores.rules * 0.5 -
      signals.altRisk * 0.3 -
      (hasPlan ? plan.ruleRisk * 0.35 : 0)
  );

  let geoStability = signals.geo.stability;
  if (hasPlan && signals.geo.planCountries?.length > 2) {
    geoStability = clamp(geoStability - signals.geo.planCountries.length * 8);
  }

  const discord = signals.discordSignals;
  const panelSocial = clamp(
    (signals.text.lexScores?.social || 0) * 0.7 +
      signals.pmRatio * 0.35 +
      panelEngagement * 0.2 +
      (discord?.socialBoost || 0) * 0.35
  );

  return {
    socialEngagement: blendScore(panelSocial, plan?.social, hasPlan),
    cooperation: blendScore(clamp(signals.text.cooperation), plan?.cooperation, hasPlan),
    ruleCompliance: hasPlan
      ? blendScore(panelRuleCompliance, clamp(100 - plan.ruleRisk), true)
      : panelRuleCompliance,
    helpSeeking: clamp(
      signals.text.lexScores.helpSeeking +
        (hasPlan && plan.inactive && plan.recentActivity < 30 ? 12 : 0)
    ),
    competitiveness: blendScore(
      clamp(signals.text.lexScores.pvp * 0.6 + signals.text.aggression * 0.4),
      plan?.competitiveness,
      hasPlan
    ),
    economicFocus: blendScore(clamp(signals.text.lexScores.trade), plan?.economic, hasPlan),
    grindingFocus: blendScore(clamp(signals.text.lexScores.grind), plan?.grinding, hasPlan),
    toxicityRisk: clamp(
      signals.text.toxicity +
        signals.punishmentSeverity * 0.25 +
        (hasPlan ? plan.ruleRisk * 0.12 : 0)
    ),
    staffAttention: blendScore(
      clamp(
        signals.text.lexScores.staffMention * 0.7 +
          (signals.ticketOpener ? 35 : 0) +
          signals.punishmentSeverity * 0.2 +
          (discord?.staffHeat || 0) * 0.4 +
          (discord?.ticketDbCount > 0 ? 12 : 0)
      ),
      plan?.staffHeat,
      hasPlan
    ),
    veteranScore: blendScore(panelVeteran, plan?.veteran, hasPlan),
    engagement: blendScore(panelEngagement, plan?.engagement, hasPlan),
    geoStability,
    altRisk: signals.altRisk,
    positivity: clamp(
      signals.text.lexScores.positive -
        signals.text.lexScores.negative * 0.5 +
        50 +
        (hasPlan && plan.recentActivity > 40 ? 8 : 0) -
        (hasPlan && plan.ruleRisk > 50 ? 10 : 0)
    ),
  };
}

function inferMotives(signals, traits) {
  const plan = signals.planSignals;
  const s = {
    helpSeeking: traits.helpSeeking,
    social: traits.socialEngagement,
    trade: traits.economicFocus,
    pvp: traits.competitiveness,
    grind: traits.grindingFocus,
    toxicity: traits.toxicityRisk,
    conflict: signals.text.aggression,
    negative: signals.text.lexScores.negative,
    rules: signals.text.lexScores.rules,
    staffMention: signals.text.lexScores.staffMention,
    punishmentSeverity: Math.max(signals.punishmentSeverity, plan?.ruleRisk ? plan.ruleRisk * 0.6 : 0),
    altRisk: traits.altRisk,
    pmRatio: signals.pmRatio,
    ticketOpener: signals.ticketOpener || (signals.discordSignals?.ticketDbCount > 0),
    veteran: traits.veteranScore,
    discordSocial: signals.discordSignals?.socialBoost ?? 0,
    discordLinked: signals.discordSignals?.hasLinkedIdentity ?? false,
    planEngagement: plan?.engagement ?? 0,
    planAfkFocus: plan?.afkFocus ?? 0,
    planRetentionRisk: plan?.retentionRisk ?? 0,
    planPvp: plan?.pvpScore ?? 0,
    planBuilder: plan?.builder ?? 0,
    planRuleRisk: plan?.ruleRisk ?? 0,
    planStaffHeat: plan?.staffHeat ?? 0,
  };

  const motives = [];
  for (const rule of MOTIVE_RULES) {
    if (!rule.when(s)) continue;
    const confidence = clamp(rule.confidence(s));
    motives.push({
      id: rule.id,
      label: rule.label,
      goals: rule.goals,
      confidence,
      summary: `${rule.label} (${confidence}% confidence)`,
    });
  }

  motives.sort((a, b) => b.confidence - a.confidence);

  if (!motives.length) {
    motives.push({
      id: 'explore',
      label: 'General exploration',
      goals: ['Discover server features', 'Undetermined long-term goals'],
      confidence: 45,
      summary: 'Insufficient strong signals — treat as neutral explorer',
    });
  }

  return motives.slice(0, 5);
}

function dedupeMessages(messages) {
  const seen = new Set();
  const out = [];
  for (const m of messages || []) {
    const msg = String(m.message || m.message_legacy || '').trim();
    if (!msg) continue;
    const key =
      m.id != null
        ? `id:${m.id}`
        : `ts:${m.ts}|${normalizeText(msg).slice(0, 160)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

function collectEvidence(messages, lookup, _traits, planPlayer, discordScan) {
  const evidence = [];
  const seenSnippet = new Set();

  const add = (category, text, ts) => {
    const trimmed = String(text || '').trim();
    if (!trimmed || evidence.length >= 12) return;
    const key = `${category}|${normalizeText(trimmed).slice(0, 160)}`;
    if (seenSnippet.has(key)) return;
    seenSnippet.add(key);
    evidence.push({
      category,
      text: trimmed.slice(0, 200),
      ts: ts || null,
    });
  };

  const classify = (low) => {
    if (LEXICONS.toxic.some((t) => low.includes(t))) return 'toxicity';
    if (LEXICONS.helpSeeking.some((t) => low.includes(t))) return 'help-seeking';
    if (LEXICONS.trade.some((t) => low.includes(t))) return 'economy';
    if (LEXICONS.pvp.some((t) => low.includes(t))) return 'pvp';
    if (LEXICONS.staffMention.some((t) => low.includes(t))) return 'staff';
    if (LEXICONS.conflict.some((t) => low.includes(t))) return 'conflict';
    return null;
  };

  const unique = dedupeMessages(messages);
  const byCategory = new Map();

  for (const m of [...unique].reverse()) {
    const msg = m.message || m.message_legacy || '';
    const low = normalizeText(msg);
    const cat = classify(low);
    if (!cat) continue;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push({ msg, ts: m.ts });
  }

  const categoryOrder = ['toxicity', 'staff', 'conflict', 'pvp', 'help-seeking', 'economy'];
  for (const cat of categoryOrder) {
    const hits = byCategory.get(cat);
    if (hits?.[0]) add(cat, hits[0].msg, hits[0].ts);
  }
  for (const [cat, hits] of byCategory) {
    if (categoryOrder.includes(cat)) continue;
    for (const h of hits) {
      if (evidence.length >= 12) break;
      add(cat, h.msg, h.ts);
    }
  }

  if (lookup?.punishments?.[0]) {
    const p = lookup.punishments[0];
    add('punishment', `${p.type}: ${p.reason}`, p.createdAt);
  }
  if (lookup?.tickets?.[0]) {
    const t = lookup.tickets[0];
    add('ticket', `${t.subject} (${t.status})`, t.openedAt);
  }

  if (planPlayer) {
    const lines = [];
    if (planPlayer.playtimeLabel) lines.push(`${planPlayer.playtimeLabel} total playtime`);
    if (planPlayer.sessionCount) lines.push(`${planPlayer.sessionCount} sessions`);
    if (planPlayer.activityGroup) lines.push(`activity: ${planPlayer.activityGroup}`);
    if (lines.length) add('playerplan', lines.join(' · '), planPlayer.lastSeen);

    if (planPlayer.banned) add('playerplan', 'Banned (Plan / Essentials)', planPlayer.lastSeen);
    if (planPlayer.jailed) add('playerplan', 'Jailed (Essentials)', planPlayer.lastSeen);
    if (planPlayer.muted) add('playerplan', 'Muted (Essentials)', planPlayer.lastSeen);
    if (planPlayer.playerKills7d >= 2) {
      add('pvp', `Plan: ${planPlayer.playerKills7d} player kills (7d)`, planPlayer.lastSeen);
    }
    if (planPlayer.afkRatio >= 75) {
      add('playerplan', `Plan: ${planPlayer.afkRatio}% AFK time`, planPlayer.lastSeen);
    }
    if (planPlayer.claimCount >= 3) {
      add('playerplan', `Plan: ${planPlayer.claimCount} land claims`, planPlayer.lastSeen);
    }
    if (planPlayer.playtime30d === 0 && planPlayer.playtimeMs > MS_DAY) {
      add('playerplan', 'Plan: no playtime in last 30 days (returning/inactive)', planPlayer.lastSeen);
    }
  }

  collectDiscordEvidence(evidence, discordScan, seenSnippet);

  return evidence;
}

function collectDiscordEvidence(evidence, discordScan, seenSnippet) {
  const add = (category, text, ts) => {
    const trimmed = String(text || '').trim();
    if (!trimmed || evidence.length >= 14) return;
    const key = `${category}|${normalizeText(trimmed).slice(0, 160)}`;
    if (seenSnippet.has(key)) return;
    seenSnippet.add(key);
    evidence.push({
      category,
      text: trimmed.slice(0, 200),
      ts: ts || null,
    });
  };

  if (!discordScan?.messages?.length) return;

  const byType = new Map();
  for (const m of discordScan.messages) {
    const t = m.matchType || 'discord';
    if (!byType.has(t)) byType.set(t, m);
  }
  for (const m of byType.values()) {
    add(
      'discord',
      `[${m.matchLabel || m.matchType}] ${m.authorName}: ${m.content}`,
      m.ts
    );
  }
}

function mergePlanGeo(geo, planPlayer) {
  if (!planPlayer?.countries?.length) return geo;
  const countries = new Map((geo.countries || []).map((c) => [c.name, c.count]));
  for (const name of planPlayer.countries) {
    countries.set(name, (countries.get(name) || 0) + 2);
  }
  const countryCount = countries.size;
  const vpnSuspicion = clamp(
    (geo.vpnSuspicion || 0) +
      (countryCount > 3 ? 20 : countryCount > 1 ? 8 : 0) +
      (planPlayer.countries.length > 2 ? 15 : 0)
  );
  const top = [...countries.entries()].sort((a, b) => b[1] - a[1])[0];
  const stability =
    countryCount <= 1 ? clamp(Math.max(geo.stability, 80)) : countryCount <= 2 ? 55 : 30;

  return {
    ...geo,
    countries: [...countries.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count })),
    planCountries: planPlayer.countries,
    vpnSuspicion,
    stability: clamp((geo.stability + stability) / 2),
    primaryCountry: geo.primaryCountry || top?.[0] || null,
  };
}

function staffBriefing(traits, motives, signals, geo) {
  const tips = [];
  const risks = [];
  const strengths = [];
  const plan = signals.planSignals;
  const top = motives[0];

  if (traits.toxicityRisk >= 55) risks.push('Elevated toxicity in language — document before escalating.');
  if (traits.altRisk >= 50) risks.push('Shared IP with other accounts — verify alts before major punishments.');
  if (geo.vpnSuspicion >= 50) risks.push('Geo spread suggests VPN or travel — avoid IP-only conclusions.');
  if (traits.ruleCompliance < 40) risks.push('Poor compliance history — clear, logged warnings recommended.');

  if (traits.cooperation >= 60) strengths.push('Often cooperative in chat — reasoning may work before punishment.');
  if (traits.helpSeeking >= 55) strengths.push('Asks questions — point to wiki/Rules channel when appropriate.');
  if (traits.socialEngagement >= 65) strengths.push('Socially engaged — community mediation can help conflicts.');

  const discord = signals.discordSignals;
  if (discord?.messageCount >= 5) {
    strengths.push(
      `${discord.messageCount} Discord message(s) matched — community context beyond in-game chat.`
    );
  }
  if (discord?.hasLinkedIdentity) {
    tips.push('Discord identity resolved — verify saved username if auto-match looks wrong.');
  }

  if (plan) {
    if (plan.recentActivity >= 50) {
      strengths.push('Plan shows strong recent activity — engaged on the server right now or very recently.');
    }
    if (plan.retentionRisk >= 50) {
      tips.push('Plan: long history but little recent play — treat as returning player; recap rules gently.');
    }
    if (plan.ruleRisk >= 60) {
      risks.push('Plan flags moderation state (ban/jail/mute/kicks) — verify before any in-game action.');
    }
    if (plan.pvpScore >= 55) {
      risks.push('Plan combat stats elevated — pull fight logs if investigating PvP reports.');
    }
    if (plan.afkFocus >= 70) {
      tips.push('Plan: high AFK ratio — disputes may involve farms/AFK rules more than chat tone.');
    }
    if (plan.builder >= 50) {
      strengths.push('Significant land claims in Plan — likely invested in building; grief hits harder.');
    }
    if (plan.inactive) {
      tips.push('Plan activity index low — chat may not reflect how they actually spend time on the server.');
    }
  }

  const approachByMotive = {
    staff_resolution: 'Lead with facts and policy links; they likely want a definitive staff answer.',
    learn_survival: 'Patient, step-by-step guidance builds trust; avoid condescension.',
    competitive_pvp: 'Focus on combat rules and evidence if investigating reports.',
    pvp_hunter: 'Assume combat-first mindset — verify with Plan kill stats and combat logs.',
    frustrated: 'Acknowledge frustration first; de-escalation before rule citations.',
    moderation_watch: 'Keep interaction procedural; they are on moderation radar per Plan + panel.',
    returning_player: 'Welcome back briefly; confirm they know current rules before escalating.',
    afk_progression: 'Clarify AFK/farm rules if relevant; chat silence may be normal for them.',
    established_regular: 'Treat as long-term regular — proportional response, avoid harsh first strikes.',
    land_builder: 'Acknowledge build investment; land/claim context matters in disputes.',
    economic: 'Economy/claims may drive behavior — check balance and shop context.',
  };

  let approach =
    approachByMotive[top?.id] ||
    (plan?.ruleRisk >= 55
      ? 'Moderation-aware tone — Plan shows elevated rule risk.'
      : plan?.engagement >= 60
        ? 'Engaged regular per Plan — direct, respectful communication.'
        : 'Use neutral professional tone and gather context.');

  if (signals.text.questionRate > 30) tips.push('High question rate — they may need onboarding resources.');
  if (signals.returnFrequency === 'sporadic') tips.push('Sporadic return pattern — recap context when engaging.');

  if (top?.id === 'competitive_pvp' || top?.id === 'pvp_hunter') {
    tips.push('Cross-check Plan PvP stats with chat conflict signals before judging intent.');
  }

  return {
    approach,
    tips: tips.slice(0, 6),
    risks: risks.slice(0, 6),
    strengths: strengths.slice(0, 6),
    primaryMotiveId: top?.id || null,
    planInfluenced: !!plan,
  };
}

function personalityArchetype(traits, plan) {
  const afkGrinder = plan ? Math.max(0, (plan.afkFocus - 50) * 0.8 + plan.grinding * 0.2) : 0;
  const scores = [
    { id: 'mentor', label: 'Community helper', score: traits.cooperation + traits.helpSeeking * 0.5 },
    {
      id: 'grinder',
      label: 'Progression-focused',
      score: traits.grindingFocus + traits.engagement * 0.3 + afkGrinder * 0.25,
    },
    { id: 'trader', label: 'Economy-driven', score: traits.economicFocus + (plan?.economic ? plan.economic * 0.2 : 0) },
    {
      id: 'fighter',
      label: 'PvP-oriented',
      score: traits.competitiveness + (plan?.pvpScore ? plan.pvpScore * 0.25 : 0),
    },
    { id: 'socialite', label: 'Social butterfly', score: traits.socialEngagement },
    {
      id: 'wildcard',
      label: 'High-variance',
      score: traits.toxicityRisk + traits.staffAttention * 0.5 + (plan?.ruleRisk ? plan.ruleRisk * 0.15 : 0),
    },
    {
      id: 'veteran',
      label: 'Established player',
      score: traits.veteranScore + (plan?.veteran ? plan.veteran * 0.2 : 0),
    },
    {
      id: 'builder',
      label: 'Base builder',
      score: (plan?.builder || 0) + traits.grindingFocus * 0.25,
    },
  ];
  scores.sort((a, b) => b.score - a.score);
  const deduped = [];
  const seen = new Set();
  for (const x of scores) {
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    deduped.push({ ...x, score: clamp(x.score) });
    if (deduped.length >= 3) break;
  }
  return deduped;
}

function resolveDominantTone(text, traits, plan) {
  if (plan?.ruleRisk >= 65) return 'moderation-risk';
  if (text.toxicity >= 50) return 'hostile';
  if (text.cooperation >= 55) return 'cooperative';
  if (plan?.afkFocus >= 70 && text.lexScores.social < 35) return 'low-chat-active';
  if (text.lexScores.social >= 50 || (plan?.social && plan.social >= 55)) return 'casual-social';
  if (plan?.inactive && text.sampleSize < 15) return 'quiet-inactive';
  return 'neutral';
}

function createPlanOnlyLookup(planPlayer, query, serverFilter = 'all') {
  const username = planPlayer?.username || String(query || '').trim();
  return {
    query: username,
    player: {
      uuid: planPlayer?.uuid || null,
      username,
      firstSeen: planPlayer?.registered || null,
      lastSeen: planPlayer?.lastSeen || null,
      messageCount: 0,
      punishmentCount: 0,
    },
    stats: {
      chatMessages: 0,
      pmMessages: 0,
      servers: 0,
      punishments: 0,
      cases: 0,
      tickets: 0,
      ticketMentions: 0,
      ips: 0,
    },
    ips: [],
    altsByIp: {},
    sessions: [],
    punishments: [],
    cases: [],
    tickets: [],
    ticketMessageHits: [],
    chatMessages: [],
    chatServers: [],
    chatServerFilter: serverFilter,
    nameVariants: [username],
  };
}

function optsServerFilter(opts) {
  const sf = opts?.serverFilter;
  if (sf === undefined || sf === null) return 'all';
  return String(sf).trim() || 'all';
}

/** Single 0–100 score: higher = healthier / lower-risk community member. */
export function computeOverallScore(traits, dataQuality = 50) {
  if (!traits) return 0;
  const positive =
    traits.cooperation * 0.2 +
    traits.ruleCompliance * 0.22 +
    traits.socialEngagement * 0.1 +
    traits.positivity * 0.12 +
    traits.veteranScore * 0.1 +
    traits.engagement * 0.1 +
    traits.helpSeeking * 0.06 +
    traits.grindingFocus * 0.04;
  const risk =
    traits.toxicityRisk * 0.28 +
    traits.altRisk * 0.1 +
    Math.min(traits.staffAttention || 0, 80) * 0.06;
  const raw = positive - risk * 0.45 + 18;
  const qualityFactor = 0.55 + (clamp(dataQuality) / 100) * 0.45;
  return clamp(Math.round(raw * qualityFactor));
}

const LEADERBOARD_SIZE = 30;

function decorateLeaderboardPayload(payload, meta = {}) {
  const generatedAt = payload.generatedAt || Date.now();
  const savedAt = meta.savedAt ?? generatedAt;
  return {
    ...payload,
    cached: meta.cached ?? false,
    stale: meta.stale ?? false,
    cacheSavedAt: savedAt,
    nextRefreshAt: meta.nextRefreshAt ?? savedAt + LEADERBOARD_REFRESH_INTERVAL_MS,
    refreshIntervalHours: LEADERBOARD_REFRESH_INTERVAL_MS / (60 * 60 * 1000),
    backgroundRefresh: meta.backgroundRefresh ?? false,
  };
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      try {
        results[idx] = await fn(items[idx], idx);
      } catch (e) {
        results[idx] = { error: e.message };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Top Plan-active players with light comprehension scan, ranked by overall score.
 * Persisted to disk; background refresh every few hours (see comprehensionLeaderboardCache).
 */
export async function buildComprehensionLeaderboard(db, opts = {}) {
  const force = opts.refresh === true;
  const planCfg = getPlayerPlanSettings(opts.settings);
  if (!planCfg.configured) {
    throw new Error('Enable PlayerPlan in Settings with a base URL first.');
  }

  const dataDir = opts.dataDir;
  const cacheKey = planCacheKey(planCfg);

  if (!force && dataDir) {
    const hit = getCachedLeaderboard(dataDir, cacheKey);
    if (hit?.payload) {
      return decorateLeaderboardPayload(hit.payload, {
        cached: true,
        stale: hit.stale,
        savedAt: hit.savedAt,
        nextRefreshAt: hit.nextRefreshAt,
      });
    }
  }

  const table = await fetchPlanPlayersTable(planCfg);
  const top = [...(table?.players || [])]
    .sort(
      (a, b) =>
        (b.playtimeActive || 0) - (a.playtimeActive || 0) ||
        (b.activityIndex || 0) - (a.activityIndex || 0)
    )
    .slice(0, LEADERBOARD_SIZE);

  const scanned = await mapWithConcurrency(top, 4, async (row) => {
    const username = row.playerName;
    if (!username) return { username: '', error: 'Missing name' };

    const full = await buildPlayerComprehension(db, username, {
      ...opts,
      allowPlanOnly: true,
      skipDiscordLive: true,
    });
    if (!full) return { username, error: 'No data' };

    return {
      username: full.player?.username || username,
      uuid: full.player?.uuid || row.playerUUID,
      overallScore: computeOverallScore(full.traits, full.dataQuality),
      dataQuality: full.dataQuality,
      activityIndex: row.activityIndex,
      playtimeActive: row.playtimeActive,
      sessionCount: row.sessionCount,
      lastSeen: row.lastSeen,
      country: row.country,
      topMotive: full.motives?.[0]?.label || null,
      primaryArchetype: full.archetypes?.[0]?.label || null,
      dominantTone: full.language?.dominantTone || null,
      toxicityRisk: full.traits?.toxicityRisk,
      ruleCompliance: full.traits?.ruleCompliance,
      hasPanelChat: !!full.algorithmSources?.panelChat,
    };
  });

  const players = scanned
    .filter((p) => p && !p.error && Number.isFinite(p.overallScore))
    .sort((a, b) => b.overallScore - a.overallScore)
    .map((p, i) => ({ ...p, rank: i + 1 }));

  const payload = {
    generatedAt: Date.now(),
    planServer: planCfg.serverName || null,
    activityBasis: 'playtimeActive',
    playerCount: players.length,
    scanMode: 'light',
    planTimestamp: table?.timestampLabel || null,
    players,
    errors: scanned.filter((p) => p?.error).length,
  };

  if (dataDir) {
    saveLeaderboardCache(dataDir, cacheKey, payload);
  }

  return decorateLeaderboardPayload(payload, {
    cached: false,
    stale: false,
    savedAt: Date.now(),
    backgroundRefresh: !!opts.background,
  });
}

/**
 * Run full comprehension analysis for a player.
 * @param {object} db
 * @param {string} query username or UUID
 * @param {{ serverFilter?: string, defaultChatServer?: string, settings?: object, allowPlanOnly?: boolean, skipDiscordLive?: boolean }} opts
 */
export async function buildPlayerComprehension(db, query, opts = {}) {
  let lookup = buildPlayerLookup(db, query, opts);

  const planCfg = getPlayerPlanSettings(opts.settings);
  let plan = null;
  if (planCfg.configured) {
    try {
      const ident =
        lookup?.player?.uuid || lookup?.player?.username || String(query || '').trim();
      plan = await fetchPlanPlayer(planCfg, ident);
    } catch (e) {
      plan = { available: false, error: e.message };
    }
  }
  const planPlayer = plan?.player || null;

  if (!lookup && opts.allowPlanOnly && planPlayer) {
    lookup = createPlanOnlyLookup(planPlayer, query, optsServerFilter(opts));
  }
  if (!lookup) return null;

  const profile = getPlayerProfile(db, lookup.player?.uuid || lookup.query);
  const messages = profile?.allMessages || lookup.chatMessages || [];
  const mcUsername = lookup.player?.username || lookup.query;
  const uuid = lookup.player?.uuid || null;

  let discordScan = null;
  if (opts.skipDiscordLive) {
    discordScan = { available: false, skipped: true, reason: 'leaderboard_batch' };
  } else {
    try {
      discordScan = await scanPlayerDiscordMentions({
        db,
        discordClient: opts.discordClient,
        config: opts.config,
        mcUsername,
        uuid,
        staffUsername: opts.staffUsername,
      });
    } catch (e) {
      discordScan = { available: false, error: e.message };
    }
  }

  const discordMessages = discordHitsToMessages(discordScan?.messages);
  const panelText = analyzeMessages(messages);
  const discordText = discordMessages.length ? analyzeMessages(discordMessages) : null;
  const text = mergeTextAnalysis(panelText, discordText);
  const discordSignals = buildDiscordSignals(discordScan);
  const planSignals = buildPlanSignals(planPlayer);
  const activity = activityPattern(messages, profile?.sessions || [], planPlayer);
  const punishBase = punishmentSeverity(lookup.punishments || []);
  const punish = {
    ...punishBase,
    score: clamp(
      Math.max(
        punishBase.score,
        planSignals?.ruleRisk ? planSignals.ruleRisk * 0.75 : 0,
        planPlayer?.banned ? 85 : 0
      )
    ),
  };
  let geo = await buildGeoProfile(db, profile?.ips || lookup.ips || []);
  geo = mergePlanGeo(geo, planPlayer);

  const messageCount = profile?.stats?.totalMessages || lookup.stats?.chatMessages || messages.length;
  const pmCount = profile?.stats?.pmMessages || lookup.stats?.pmMessages || 0;
  const pmRatio = messageCount > 0 ? clamp((pmCount / messageCount) * 100) : 0;
  const altIps = profile?.stats?.altIps || Object.keys(profile?.altsByIp || {}).length || 0;
  const altRisk = clamp(altIps * 22 + (profile?.stats?.uniqueIps > 5 ? 20 : 0));

  const ticketOpener = (lookup.tickets || []).some(
    (t) =>
      t.openerMcName &&
      lookup.player?.username &&
      t.openerMcName.toLowerCase() === lookup.player.username.toLowerCase()
  );

  const signals = {
    firstSeen:
      lookup.player?.firstSeen || profile?.registry?.firstSeen || planPlayer?.registered || null,
    lastSeen: lookup.player?.lastSeen || profile?.registry?.lastSeen || planPlayer?.lastSeen || null,
    messageCount,
    joinCount:
      profile?.registry?.joinCount ||
      profile?.sessions?.length ||
      planPlayer?.sessionCount ||
      0,
    uniqueServers: profile?.stats?.uniqueServers || lookup.stats?.servers || 0,
    text,
    pmRatio,
    punishmentSeverity: punish.score,
    activePunishments: punish.active,
    altRisk,
    ticketOpener,
    geo,
    returnFrequency: activity.returnFrequency,
    plan: planPlayer,
    planSignals,
    discordSignals,
    discordScan,
  };

  const traits = computeTraits(signals);
  const motives = inferMotives(signals, traits);
  const archetypes = personalityArchetype(traits, planSignals);
  const evidence = collectEvidence(messages, lookup, traits, planPlayer, discordScan);
  const briefing = staffBriefing(traits, motives, signals, geo);
  const dominantTone = resolveDominantTone(text, traits, planSignals);

  const dataQuality = clamp(
    (messages.length > 50 ? 35 : messages.length > 10 ? 20 : 5) +
      (lookup.punishments?.length ? 15 : 0) +
      (geo.entries.length ? 15 : 0) +
      (lookup.tickets?.length ? 10 : 0) +
      (profile?.sessions?.length > 5 ? 10 : 0) +
      (planPlayer ? 25 : 0)
  );

  const disclaimer = planPlayer
    ? 'Algorithmic assessment from panel data and PlayerPlan analytics — verify with evidence before staff action.'
    : 'Algorithmic assessment from panel data only — not a diagnosis. Verify with evidence before staff action.';

  const overallScore = computeOverallScore(traits, dataQuality);
  const scoreHistory = recordComprehensionHistory(db, {
    username: mcUsername,
    uuid,
    overallScore,
    dataQuality,
    traits,
    scanMode: 'full',
  });

  return {
    generatedAt: Date.now(),
    query: lookup.query,
    player: lookup.player,
    dataQuality,
    disclaimer,
    plan: plan || { available: false },
    planConfigured: planCfg.configured,
    discord: discordScan || { available: false },
    algorithmSources: {
      panelChat: messages.length > 0,
      panelGeo: geo.entries.length > 0,
      panelPunishments: (lookup.punishments?.length || 0) > 0,
      playerPlan: !!planSignals,
      planBlendWeight: planSignals ? PLAN_BLEND_WEIGHT : 0,
      discordMessages: discordScan?.messages?.length || 0,
      discordBlendWeight: text.discordBlendWeight || 0,
    },
    overallScore,
    scoreHistory,
    traits,
    motives,
    archetypes,
    geo: {
      ...geo,
      activity,
    },
    language: {
      ...text,
      pmRatio,
      dominantTone,
    },
    history: {
      punishments: lookup.punishments?.slice(0, 15) || [],
      cases: lookup.cases?.slice(0, 10) || [],
      tickets: lookup.tickets?.slice(0, 8) || [],
      punishmentSummary: punish,
      tenureDays:
        signals.firstSeen && signals.lastSeen
          ? Math.round((signals.lastSeen - signals.firstSeen) / MS_DAY)
          : null,
    },
    evidence,
    briefing,
    stats: lookup.stats,
  };
}
