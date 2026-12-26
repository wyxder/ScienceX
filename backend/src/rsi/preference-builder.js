/**
 * B · PLRM 偏好对构造（rsi_preference_pairs）。
 * 来源：编辑 diff / 多候选选择 / 重试序列 / 显式评分 / 审稿修改。
 * 构造时立即做 PII 脱敏与长度偏差降权，保证进入训练集的样本已治理。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');
const { assertSelfOrAdmin } = require('./access');
const feedback = require('./feedback-collector');

const SOURCES = Object.freeze(['edit', 'choice', 'retry', 'rating', 'review_edit']);
const PII_PATTERNS = Object.freeze([
  { type: 'email', regex: /[\w.+-]+@[\w-]+\.[\w.-]+/g, replacement: '[REDACTED_EMAIL]' },
  { type: 'phone', regex: /\b1[3-9]\d{9}\b/g, replacement: '[REDACTED_PHONE]' },
  { type: 'id_card', regex: /\b\d{17}[\dXx]\b/g, replacement: '[REDACTED_ID]' },
  { type: 'bank_card', regex: /\b\d{16,19}\b/g, replacement: '[REDACTED_CARD]' },
  { type: 'api_key', regex: /\bsk-[A-Za-z0-9_-]{12,}\b/g, replacement: '[REDACTED_KEY]' },
]);

function redact(text) {
  let output = String(text ?? '');
  let hits = 0;
  for (const pattern of PII_PATTERNS) {
    output = output.replace(pattern.regex, () => {
      hits += 1;
      return pattern.replacement;
    });
  }
  return { text: output, hits };
}

function digest(text) {
  return `sha256:${crypto.createHash('sha256').update(String(text ?? '')).digest('hex')}`;
}

function normalizeUser(actor, userId) {
  const target = String(userId || actor.id || '').trim();
  assertSelfOrAdmin(actor, target);
  return target;
}

function create(input = {}, actor = {}) {
  const userId = normalizeUser(actor, input.user_id);
  if (!SOURCES.includes(input.source)) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'source' });
  const chosenRaw = String(input.chosen || '').trim();
  const rejectedRaw = String(input.rejected || '').trim();
  if (!chosenRaw || !rejectedRaw) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'chosen/rejected' });
  if (chosenRaw === rejectedRaw) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'chosen', reason: 'identical_to_rejected' });
  const chosen = redact(chosenRaw);
  const rejected = redact(rejectedRaw);
  const piiHits = chosen.hits + rejected.hits;
  let labelQuality = Number.isFinite(input.label_quality) ? Math.min(1, Math.max(0, Number(input.label_quality))) : 0.8;
  const lengthBias = chosenRaw.length > rejectedRaw.length * 1.5;
  if (lengthBias) labelQuality = Number((labelQuality * 0.7).toFixed(3));
  if (piiHits > 0) labelQuality = Number(Math.max(0, labelQuality - 0.05).toFixed(3));

  const pair = {
    id: store.id('rpr'),
    user_id: userId,
    segment_key: String(input.segment_key || 'default').slice(0, 64),
    scene: feedback.SCENES.includes(input.scene) ? input.scene : 'workbench',
    prompt_digest: input.prompt_digest ? String(input.prompt_digest).slice(0, 200) : digest(`${input.source}|${userId}|${Date.now()}`),
    chosen: chosen.text.slice(0, 20000),
    rejected: rejected.text.slice(0, 20000),
    source: input.source,
    label_quality: labelQuality,
    pii_redacted: true,
    pii_hits: piiHits,
    length_bias: lengthBias,
    status: 'active',
    withdrawn_at: null,
    withdraw_reason: null,
    created_at: new Date().toISOString(),
  };
  store.rsiPreferencePairs.unshift(pair);
  audit.appendOrAbort({
    action: 'preference_pair_create',
    resource_type: 'preference_pair',
    resource_id: pair.id,
    actor_id: actor.id || null,
    next_state: 'active',
    detail: {
      user_id: userId, source: pair.source, label_quality: labelQuality, pii_hits: piiHits, length_bias: lengthBias,
    },
  });
  return { pair, governance: { pii_redacted: true, pii_hits: piiHits, length_bias: lengthBias, label_quality: labelQuality } };
}

/** 从已采集的反馈信号自动构造偏好对（edit / rating / retry）。 */
function createFromFeedback(signalId, actor = {}) {
  const signal = store.rsiFeedbackSignals.find((item) => item.id === signalId);
  if (!signal) throw rsiError('LINK_NOT_FOUND', { signal_id: signalId });
  const payload = signal.payload || {};
  let chosen = null;
  let rejected = null;
  let source = null;
  if (signal.signal_type === 'edit') {
    chosen = payload.after;
    rejected = payload.before;
    source = 'edit';
  } else if (signal.signal_type === 'retry') {
    chosen = payload.chosen || payload.after;
    rejected = payload.rejected || payload.before;
    source = 'retry';
  } else if (signal.signal_type === 'rating') {
    chosen = payload.chosen;
    rejected = payload.rejected;
    source = 'rating';
  }
  if (!chosen || !rejected) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'payload', reason: 'signal_missing_pair_text' });
  }
  return create({
    user_id: signal.user_id,
    segment_key: payload.segment_key,
    scene: signal.scene,
    prompt_digest: digest(`${signal.task_id || signal.id}|${signal.signal_type}`),
    chosen,
    rejected,
    source,
    label_quality: signal.signal_type === 'edit' ? 0.85 : 0.7,
  }, actor);
}

function listAll() {
  return [...store.rsiPreferencePairs];
}

function list(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 20));
  let items = [...store.rsiPreferencePairs];
  if (query.user_id) items = items.filter((item) => item.user_id === query.user_id);
  if (query.source) items = items.filter((item) => item.source === query.source);
  if (query.status) items = items.filter((item) => item.status === query.status);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

function withdraw(pairId, reason, actor = {}) {
  const pair = store.rsiPreferencePairs.find((item) => item.id === pairId);
  if (!pair) throw rsiError('LINK_NOT_FOUND', { pair_id: pairId });
  assertSelfOrAdmin(actor, pair.user_id);
  if (!String(reason || '').trim()) throw rsiError('REASON_REQUIRED');
  if (pair.status === 'withdrawn') {
    return { pair, duplicated: true };
  }
  pair.status = 'withdrawn';
  pair.withdrawn_at = new Date().toISOString();
  pair.withdraw_reason = String(reason).slice(0, 500);
  audit.appendOrAbort({
    action: 'preference_pair_withdraw',
    resource_type: 'preference_pair',
    resource_id: pair.id,
    actor_id: actor.id || null,
    prev_state: 'active',
    next_state: 'withdrawn',
    reason: pair.withdraw_reason,
    detail: { user_id: pair.user_id, from_training_within_hours: 24 },
  });
  return { pair, duplicated: false };
}

module.exports = { SOURCES, PII_PATTERNS, redact, create, createFromFeedback, listAll, list, withdraw };