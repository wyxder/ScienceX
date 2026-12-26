/**
 * A · MAPL 四层记忆库（rsi_user_memories）。
 * - 证据等级：E1 用户确认 0.95 / E2 重复行为 0.80 / E3 单次推断 0.50 / E4 模型猜测 0.30
 * - E1/E2 可直接生效；E3/E4 进入 pending_confirm，用户确认后升级为 E1。
 * - 冲突消解：recency × confidence × explicitness 加权，落选记忆置 superseded（不物理删除）。
 * - 衰减：按 decay_half_life_days 半衰期计算 effective_confidence，低于 0.30 置 dormant，不再注入。
 * - 遗忘权：软删后检索立即过滤（索引为内存状态查询，无外部异步索引）。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');
const { assertSelfOrAdmin } = require('./access');
const { getLogger } = require('../lib/logger');

const MEMORY_TYPES = Object.freeze(['working', 'episodic', 'semantic', 'procedural']);
const EVIDENCE_CONFIDENCE = Object.freeze({ E1: 0.95, E2: 0.8, E3: 0.5, E4: 0.3 });
const EVIDENCE_EXPLICITNESS = Object.freeze({ E1: 1.0, E2: 0.8, E3: 0.5, E4: 0.3 });
const TYPE_HALF_LIFE = Object.freeze({ working: 1, episodic: 90, semantic: 180, procedural: 180 });
const DORMANT_THRESHOLD = 0.3;
const CAPACITY = 3000;

function dayFactor(iso, halfLifeDays) {
  if (!iso) return 1;
  const days = Math.max(0, (Date.now() - new Date(iso).getTime()) / 86400000);
  return Math.pow(0.5, days / Math.max(1, halfLifeDays));
}

function effectiveConfidence(memory) {
  if (['deleted', 'dormant', 'superseded'].includes(memory.status)) return 0;
  const factor = dayFactor(memory.last_confirmed_at || memory.created_at, memory.decay_half_life_days);
  return Number((memory.confidence * factor).toFixed(3));
}

function scoreOf(memory) {
  const recency = dayFactor(memory.last_confirmed_at || memory.created_at, memory.decay_half_life_days);
  const explicit = EVIDENCE_EXPLICITNESS[memory.evidence_level] || 0.5;
  return Number((recency * memory.confidence * explicit).toFixed(4));
}

function normalizeUser(actor, userId) {
  const target = String(userId || actor.id || '').trim();
  assertSelfOrAdmin(actor, target);
  return target;
}

function trimCapacity() {
  if (store.rsiUserMemories.length < CAPACITY) return;
  const dormant = store.rsiUserMemories.find((item) => ['deleted', 'dormant', 'superseded'].includes(item.status));
  if (dormant) store.rsiUserMemories.splice(store.rsiUserMemories.indexOf(dormant), 1);
  else store.rsiUserMemories.pop();
}

function resolveConflict(userId, slotKey, candidate) {
  if (!slotKey || candidate.status !== 'active') return null;
  const current = store.rsiUserMemories.find(
    (item) => item.user_id === userId && item.slot_key === slotKey && item.status === 'active' && item.id !== candidate.id
  );
  if (!current) return null;
  const currentScore = scoreOf(current);
  const candidateScore = scoreOf(candidate);
  if (candidateScore >= currentScore) {
    current.status = 'superseded';
    current.superseded_by = candidate.id;
    current.updated_at = new Date().toISOString();
    return { winner: candidate.id, loser: current.id, current_score: currentScore, candidate_score: candidateScore };
  }
  candidate.status = 'superseded';
  candidate.superseded_by = current.id;
  return { winner: current.id, loser: candidate.id, current_score: currentScore, candidate_score: candidateScore };
}

/**
 * 新增记忆。
 * @param {object} input {user_id?, memory_type, slot_key?, content, summary?, evidence_level?, confidence?, source_refs?, decay_half_life_days?}
 */
function add(input = {}, actor = {}) {
  const userId = normalizeUser(actor, input.user_id);
  if (!MEMORY_TYPES.includes(input.memory_type)) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'memory_type' });
  }
  const content = String(input.content || '').trim();
  if (!content) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'content' });
  if (content.length > 4000) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'content', reason: 'too_long' });
  const evidence = input.evidence_level || 'E3';
  if (!EVIDENCE_CONFIDENCE[evidence]) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'evidence_level' });
  const slotKey = String(input.slot_key || (input.memory_type === 'episodic' ? 'episode.latest' : 'note.general')).trim();
  if (!/^[a-z][a-z0-9_.]{1,63}$/.test(slotKey)) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'slot_key' });

  const now = new Date().toISOString();
  const memory = {
    id: store.id('rsm'),
    user_id: userId,
    memory_type: input.memory_type,
    slot_key: slotKey,
    content,
    summary: String(input.summary || '').trim().slice(0, 1000) || null,
    embedding_id: `emb_${crypto.createHash('sha256').update(`${userId}|${slotKey}|${content}`).digest('hex').slice(0, 16)}`,
    confidence: Number.isFinite(input.confidence) ? Math.min(1, Math.max(0, Number(input.confidence))) : EVIDENCE_CONFIDENCE[evidence],
    evidence_level: evidence,
    source_refs: Array.isArray(input.source_refs) ? input.source_refs.slice(0, 10).map(String) : [],
    status: ['E1', 'E2'].includes(evidence) ? 'active' : 'pending_confirm',
    superseded_by: null,
    decay_half_life_days: Number.isFinite(input.decay_half_life_days)
      ? Math.max(1, Number(input.decay_half_life_days))
      : TYPE_HALF_LIFE[input.memory_type] || 90,
    last_confirmed_at: ['E1', 'E2'].includes(evidence) ? now : null,
    expires_at: input.memory_type === 'working'
      ? new Date(Date.now() + 86400000).toISOString()
      : null,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
  const conflict = resolveConflict(userId, slotKey, memory);
  trimCapacity();
  store.rsiUserMemories.unshift(memory);
  audit.appendOrAbort({
    action: 'memory_write',
    resource_type: 'memory',
    resource_id: memory.id,
    actor_id: actor.id || null,
    next_state: memory.status,
    detail: { user_id: userId, memory_type: memory.memory_type, slot_key: slotKey, evidence_level: evidence, conflict },
  });
  try {
    getLogger().info({ event: 'rsi_memory_written', memory_id: memory.id, user_id: userId, memory_type: memory.memory_type, status: memory.status });
  } catch {}
  return { memory: decorate(memory), conflict };
}

function decorate(memory) {
  return {
    ...memory,
    effective_confidence: effectiveConfidence(memory),
    is_effective: memory.status === 'active' && effectiveConfidence(memory) >= DORMANT_THRESHOLD,
  };
}

function confirm(memoryId, actor = {}) {
  const memory = store.rsiUserMemories.find((item) => item.id === memoryId);
  if (!memory) throw rsiError('LINK_NOT_FOUND', { memory_id: memoryId });
  assertSelfOrAdmin(actor, memory.user_id);
  const before = memory.status;
  memory.status = 'active';
  memory.evidence_level = 'E1';
  memory.confidence = Math.max(memory.confidence, EVIDENCE_CONFIDENCE.E1);
  memory.last_confirmed_at = new Date().toISOString();
  memory.updated_at = memory.last_confirmed_at;
  audit.appendOrAbort({
    action: 'memory_update',
    resource_type: 'memory',
    resource_id: memory.id,
    actor_id: actor.id || null,
    prev_state: before,
    next_state: 'active',
    reason: '用户确认记忆',
    detail: { evidence_level: 'E1' },
  });
  return decorate(memory);
}

function update(memoryId, patch = {}, actor = {}) {
  const memory = store.rsiUserMemories.find((item) => item.id === memoryId);
  if (!memory) throw rsiError('LINK_NOT_FOUND', { memory_id: memoryId });
  assertSelfOrAdmin(actor, memory.user_id);
  const before = { content: memory.content, confidence: memory.confidence, half_life: memory.decay_half_life_days };
  if (patch.content !== undefined) {
    const content = String(patch.content).trim();
    if (!content) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'content' });
    memory.content = content.slice(0, 4000);
  }
  if (patch.summary !== undefined) memory.summary = String(patch.summary).trim().slice(0, 1000) || null;
  if (patch.confidence !== undefined) {
    if (!Number.isFinite(patch.confidence) || patch.confidence < 0 || patch.confidence > 1) {
      throw rsiError('PATCH_SCHEMA_INVALID', { field: 'confidence' });
    }
    memory.confidence = Number(patch.confidence);
  }
  if (patch.decay_half_life_days !== undefined) {
    if (!Number.isFinite(patch.decay_half_life_days) || patch.decay_half_life_days < 1) {
      throw rsiError('PATCH_SCHEMA_INVALID', { field: 'decay_half_life_days' });
    }
    memory.decay_half_life_days = Number(patch.decay_half_life_days);
  }
  if (patch.confirm === true) {
    memory.status = 'active';
    memory.evidence_level = 'E1';
    memory.confidence = Math.max(memory.confidence, EVIDENCE_CONFIDENCE.E1);
    memory.last_confirmed_at = new Date().toISOString();
  }
  memory.updated_at = new Date().toISOString();
  audit.appendOrAbort({
    action: 'memory_update',
    resource_type: 'memory',
    resource_id: memory.id,
    actor_id: actor.id || null,
    prev_state: JSON.stringify(before),
    next_state: JSON.stringify({ content: memory.content, confidence: memory.confidence, half_life: memory.decay_half_life_days }),
    detail: { user_id: memory.user_id, slot_key: memory.slot_key },
  });
  return decorate(memory);
}

function remove(memoryId, actor = {}) {
  const memory = store.rsiUserMemories.find((item) => item.id === memoryId);
  if (!memory) throw rsiError('LINK_NOT_FOUND', { memory_id: memoryId });
  assertSelfOrAdmin(actor, memory.user_id);
  if (memory.status === 'deleted') {
    return { memory_id: memory.id, status: 'deleted', effective_ms: 0, duplicated: true };
  }
  const started = Date.now();
  memory.status = 'deleted';
  memory.deleted_at = new Date().toISOString();
  memory.updated_at = memory.deleted_at;
  const elapsed = Date.now() - started;
  audit.appendOrAbort({
    action: 'memory_delete',
    resource_type: 'memory',
    resource_id: memory.id,
    actor_id: actor.id || null,
    prev_state: 'active',
    next_state: 'deleted',
    reason: '用户行使遗忘权（软删）',
    detail: { user_id: memory.user_id, slot_key: memory.slot_key, effective_ms: elapsed },
  });
  return { memory_id: memory.id, status: 'deleted', effective_ms: elapsed };
}

function list(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 20));
  let items = [...store.rsiUserMemories];
  if (query.user_id) items = items.filter((item) => item.user_id === query.user_id);
  if (query.memory_type) items = items.filter((item) => item.memory_type === query.memory_type);
  if (query.status) items = items.filter((item) => item.status === query.status);
  if (query.slot_key) items = items.filter((item) => item.slot_key === query.slot_key);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize).map(decorate),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

function relevanceOf(memory, query) {
  if (!query) return 1;
  const haystack = `${memory.slot_key} ${memory.content} ${memory.summary || ''}`.toLowerCase();
  const tokens = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return 1;
  const hits = tokens.filter((token) => haystack.includes(token)).length;
  const typeBonus = memory.memory_type === 'procedural' || memory.memory_type === 'semantic' ? 0.15 : 0;
  return Number((hits / tokens.length + typeBonus).toFixed(3));
}

function estimateTokens(text) {
  const cjk = (String(text).match(/[\u4e00-\u9fff]/g) || []).length;
  const rest = String(text).length - cjk;
  return Math.ceil(cjk / 2 + rest / 4);
}

/**
 * 记忆检索：relevance × confidence × recency 排序，按 token 预算压缩。
 * 超预算时优先使用情景记忆摘要，再裁剪低分记忆。
 */
function search(userId, options = {}) {
  const budget = Math.min(2000, Math.max(100, Number(options.max_tokens) || 1000));
  const limit = Math.min(50, Math.max(1, Number(options.limit) || 12));
  const candidates = store.rsiUserMemories
    .filter((item) => item.user_id === userId && item.status === 'active')
    .filter((item) => effectiveConfidence(item) >= DORMANT_THRESHOLD)
    .map((item) => ({
      memory: item,
      relevance: relevanceOf(item, options.query),
      score: Number((relevanceOf(item, options.query) * item.confidence * dayFactor(item.last_confirmed_at || item.created_at, item.decay_half_life_days)).toFixed(4)),
    }))
    .filter((item) => item.relevance > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const items = [];
  let used = 0;
  let truncated = false;
  for (const candidate of candidates) {
    const text = candidate.memory.memory_type === 'episodic' && candidate.memory.summary
      ? candidate.memory.summary
      : candidate.memory.content;
    const cost = estimateTokens(text);
    if (used + cost <= budget) {
      items.push({ ...decorate(candidate.memory), relevance: candidate.relevance, score: candidate.score, injected_text: text });
      used += cost;
    } else {
      truncated = true;
    }
  }
  return { items, total: candidates.length, used_tokens: used, budget_tokens: budget, truncated };
}

function runDecay(userId) {
  let dormant = 0;
  for (const memory of store.rsiUserMemories) {
    if (memory.user_id && memory.user_id !== userId) continue;
    if (memory.status !== 'active') continue;
    if (effectiveConfidence(memory) < DORMANT_THRESHOLD) {
      memory.status = 'dormant';
      memory.updated_at = new Date().toISOString();
      dormant += 1;
    }
  }
  return { scanned: store.rsiUserMemories.filter((item) => !userId || item.user_id === userId).length, dormant };
}

function snapshotDigest(userId) {
  const active = store.rsiUserMemories
    .filter((item) => item.user_id === userId && item.status === 'active')
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((item) => `${item.id}:${item.slot_key}:${item.confidence}`);
  return `sha256:${crypto.createHash('sha256').update(active.join('|')).digest('hex').slice(0, 32)}`;
}

function stats(userId) {
  const all = store.rsiUserMemories.filter((item) => item.user_id === userId);
  const active = all.filter((item) => item.status === 'active');
  const confirmed = active.filter((item) => ['E1', 'E2'].includes(item.evidence_level));
  const byType = Object.fromEntries(MEMORY_TYPES.map((type) => [type, all.filter((item) => item.memory_type === type).length]));
  return {
    user_id: userId,
    total: all.length,
    active: active.length,
    pending_confirm: all.filter((item) => item.status === 'pending_confirm').length,
    dormant: all.filter((item) => item.status === 'dormant').length,
    deleted: all.filter((item) => item.status === 'deleted').length,
    by_type: byType,
    memory_precision: active.length ? Number((confirmed.length / active.length).toFixed(3)) : 0,
  };
}

module.exports = {
  MEMORY_TYPES,
  EVIDENCE_CONFIDENCE,
  EVIDENCE_EXPLICITNESS,
  TYPE_HALF_LIFE,
  DORMANT_THRESHOLD,
  effectiveConfidence,
  add,
  confirm,
  update,
  remove,
  list,
  search,
  runDecay,
  snapshotDigest,
  stats,
};