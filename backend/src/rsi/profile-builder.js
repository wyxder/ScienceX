/**
 * A · MAPL 用户画像（rsi_user_profiles）。
 * 只聚合生效中的 E1/E2 记忆，按槽位化输出 style_prefs / format_prefs / domain_tags。
 */
const store = require('../lib/store');
const audit = require('./audit');
const memoryStore = require('./memory-store');
const { rsiError } = require('./errors');
const { assertSelfOrAdmin } = require('./access');

const STYLE_SLOTS = Object.freeze({
  'style.formality': 'formality',
  'style.detail_level': 'detail_level',
  'style.citation_style': 'citation_style',
  'style.tone': 'tone',
});
const FORMAT_SLOTS = Object.freeze({
  'format.output_format': 'output_format',
  'format.section_order': 'section_order',
  'format.table_preference': 'table_preference',
});

function emptyProfile(userId) {
  return {
    id: null,
    user_id: userId,
    domain_tags: [],
    language: null,
    style_prefs: {},
    format_prefs: {},
    confidence: 0,
    version: 0,
    status: 'active',
    created_at: null,
    updated_at: null,
  };
}

function normalizeUser(actor, userId) {
  const target = String(userId || actor.id || '').trim();
  assertSelfOrAdmin(actor, target);
  return target;
}

function build(userId, actor = {}) {
  const target = normalizeUser(actor, userId);
  const memories = store.rsiUserMemories
    .filter((item) => item.user_id === target && item.status === 'active')
    .filter((item) => ['E1', 'E2'].includes(item.evidence_level))
    .sort((a, b) => new Date(b.last_confirmed_at || b.created_at).getTime() - new Date(a.last_confirmed_at || a.created_at).getTime());

  const latestBySlot = new Map();
  for (const memory of memories) {
    if (!latestBySlot.has(memory.slot_key)) latestBySlot.set(memory.slot_key, memory);
  }

  const domainTags = [];
  const stylePrefs = {};
  const formatPrefs = {};
  let language = null;
  for (const [slot, memory] of latestBySlot) {
    const value = memory.content.trim();
    if (slot === 'language' || slot === 'pref.language') language = value;
    else if (slot === 'domain.tag' || slot === 'domain_tags') domainTags.push(value);
    else if (STYLE_SLOTS[slot]) stylePrefs[STYLE_SLOTS[slot]] = value;
    else if (FORMAT_SLOTS[slot]) formatPrefs[FORMAT_SLOTS[slot]] = value;
  }

  const confidence = latestBySlot.size
    ? Number(([...latestBySlot.values()].reduce((sum, item) => sum + item.confidence, 0) / latestBySlot.size).toFixed(3))
    : 0;

  const now = new Date().toISOString();
  let profile = store.rsiUserProfiles.find((item) => item.user_id === target && item.status === 'active');
  const prev = profile ? { ...profile } : null;
  if (!profile) {
    profile = emptyProfile(target);
    profile.id = store.id('rsp');
    profile.created_at = now;
    store.rsiUserProfiles.unshift(profile);
  }
  profile.domain_tags = [...new Set(domainTags)].slice(0, 20);
  profile.language = language;
  profile.style_prefs = stylePrefs;
  profile.format_prefs = formatPrefs;
  profile.confidence = confidence;
  profile.version = Number(profile.version || 0) + 1;
  profile.status = 'active';
  profile.updated_at = now;

  audit.appendOrAbort({
    action: 'profile_update',
    resource_type: 'user_profile',
    resource_id: profile.id,
    actor_id: actor.id || null,
    prev_state: prev ? `v${prev.version}` : null,
    next_state: `v${profile.version}`,
    detail: { user_id: target, memory_count: latestBySlot.size, confidence },
  });
  return { ...profile };
}

function get(userId, actor = {}) {
  const target = normalizeUser(actor, userId);
  const profile = store.rsiUserProfiles.find((item) => item.user_id === target && item.status === 'active');
  return profile ? { ...profile } : emptyProfile(target);
}

function patch(userId, payload = {}, actor = {}) {
  const target = normalizeUser(actor, userId);
  let profile = store.rsiUserProfiles.find((item) => item.user_id === target && item.status === 'active');
  if (!profile) {
    profile = emptyProfile(target);
    profile.id = store.id('rsp');
    profile.created_at = new Date().toISOString();
    store.rsiUserProfiles.unshift(profile);
  }
  const before = JSON.stringify({
    domain_tags: profile.domain_tags,
    language: profile.language,
    style_prefs: profile.style_prefs,
    format_prefs: profile.format_prefs,
  });
  if (payload.domain_tags !== undefined) {
    if (!Array.isArray(payload.domain_tags)) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'domain_tags' });
    profile.domain_tags = [...new Set(payload.domain_tags.map((item) => String(item).trim()).filter(Boolean))].slice(0, 20);
  }
  if (payload.language !== undefined) profile.language = String(payload.language).trim() || null;
  if (payload.style_prefs !== undefined) {
    if (!payload.style_prefs || typeof payload.style_prefs !== 'object' || Array.isArray(payload.style_prefs)) {
      throw rsiError('PATCH_SCHEMA_INVALID', { field: 'style_prefs' });
    }
    profile.style_prefs = { ...profile.style_prefs, ...payload.style_prefs };
  }
  if (payload.format_prefs !== undefined) {
    if (!payload.format_prefs || typeof payload.format_prefs !== 'object' || Array.isArray(payload.format_prefs)) {
      throw rsiError('PATCH_SCHEMA_INVALID', { field: 'format_prefs' });
    }
    profile.format_prefs = { ...profile.format_prefs, ...payload.format_prefs };
  }
  profile.version = Number(profile.version || 0) + 1;
  profile.confidence = Math.max(profile.confidence || 0, 0.6);
  profile.updated_at = new Date().toISOString();
  audit.appendOrAbort({
    action: 'profile_update',
    resource_type: 'user_profile',
    resource_id: profile.id,
    actor_id: actor.id || null,
    prev_state: before,
    next_state: JSON.stringify({
      domain_tags: profile.domain_tags,
      language: profile.language,
      style_prefs: profile.style_prefs,
      format_prefs: profile.format_prefs,
    }),
    reason: '用户手动修正画像',
  });
  return { ...profile };
}

function promptPreferences(profile) {
  const parts = [];
  if (profile.language) parts.push(`语言=${profile.language}`);
  for (const [key, value] of Object.entries(profile.style_prefs || {})) parts.push(`${key}=${value}`);
  for (const [key, value] of Object.entries(profile.format_prefs || {})) parts.push(`${key}=${value}`);
  if (profile.domain_tags?.length) parts.push(`领域=${profile.domain_tags.join('、')}`);
  return parts;
}

module.exports = { STYLE_SLOTS, FORMAT_SLOTS, build, get, patch, promptPreferences, emptyProfile };