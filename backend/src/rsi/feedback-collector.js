/**
 * A · MAPL 反馈信号采集（rsi_feedback_signals）。
 * 显式信号：rating / preference_set；隐式信号：adopt / edit / reject / retry / abandon。
 * 以 dedupe_key 幂等，重复上报返回既有记录，不重复写审计。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');
const { assertSelfOrAdmin } = require('./access');
const { getLogger } = require('../lib/logger');

const SCENES = Object.freeze(['workbench', 'document', 'review', 'writing', 'chart']);
const SIGNAL_TYPES = Object.freeze(['rating', 'adopt', 'edit', 'reject', 'retry', 'abandon', 'preference_set']);
const SIGNAL_WEIGHTS = Object.freeze({
  rating: 0.8,
  adopt: 1.0,
  edit: 0.9,
  reject: 0.7,
  retry: 0.6,
  abandon: 0.5,
  preference_set: 1.0,
});
const CAPACITY = 5000;

function fingerprint(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);
}

function normalizePayload(payload) {
  if (payload === undefined || payload === null) return {};
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'payload' });
  }
  const text = JSON.stringify(payload);
  if (text.length > 10000) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'payload', reason: 'too_large' });
  return payload;
}

function trimCapacity() {
  if (store.rsiFeedbackSignals.length < CAPACITY) return;
  store.rsiFeedbackSignals.pop();
}

/**
 * @param {object} input {user_id?, task_id?, scene, signal_type, payload?, dedupe_key?}
 * @param {object} actor 当前登录用户
 * @returns {{ signal: object, duplicated: boolean }}
 */
function collect(input = {}, actor = {}) {
  const userId = String(input.user_id || actor.id || '').trim();
  assertSelfOrAdmin(actor, userId);
  if (!SCENES.includes(input.scene)) throw rsiError('INVALID_SCENE', { scene: input.scene });
  if (!SIGNAL_TYPES.includes(input.signal_type)) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'signal_type' });
  }
  const taskId = String(input.task_id || '').trim() || null;
  const payload = normalizePayload(input.payload);
  const dedupeKey = String(input.dedupe_key || '').trim()
    || `feedback|${userId}|${taskId || ''}|${input.scene}|${input.signal_type}|${fingerprint(payload)}`;

  const existing = store.rsiFeedbackSignals.find((item) => item.dedupe_key === dedupeKey);
  if (existing) return { signal: existing, duplicated: true };

  trimCapacity();
  const signal = {
    id: store.id('rsf'),
    user_id: userId,
    task_id: taskId,
    scene: input.scene,
    signal_type: input.signal_type,
    payload,
    signal_weight: SIGNAL_WEIGHTS[input.signal_type],
    dedupe_key: dedupeKey,
    created_at: new Date().toISOString(),
  };
  store.rsiFeedbackSignals.unshift(signal);
  audit.appendOrAbort({
    action: 'feedback_signal_collect',
    resource_type: 'feedback_signal',
    resource_id: signal.id,
    actor_id: actor.id || null,
    next_state: signal.signal_type,
    detail: { user_id: userId, scene: signal.scene, task_id: taskId, weight: signal.signal_weight },
  });
  try {
    getLogger().info({ event: 'rsi_feedback_collected', signal_id: signal.id, user_id: userId, signal_type: signal.signal_type });
  } catch {}
  return { signal, duplicated: false };
}

function list(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 20));
  let items = [...store.rsiFeedbackSignals];
  if (query.user_id) items = items.filter((item) => item.user_id === query.user_id);
  if (query.scene) items = items.filter((item) => item.scene === query.scene);
  if (query.signal_type) items = items.filter((item) => item.signal_type === query.signal_type);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

function stats(userId) {
  const items = store.rsiFeedbackSignals.filter((item) => item.user_id === userId);
  const byType = Object.fromEntries(SIGNAL_TYPES.map((type) => [type, 0]));
  for (const item of items) byType[item.signal_type] += 1;
  const positive = byType.adopt + byType.rating + byType.preference_set;
  const negative = byType.reject + byType.abandon;
  return {
    user_id: userId,
    total: items.length,
    by_type: byType,
    adopt_ratio: items.length ? Number((byType.adopt / items.length).toFixed(3)) : 0,
    positive_ratio: items.length ? Number((positive / items.length).toFixed(3)) : 0,
    negative_ratio: items.length ? Number((negative / items.length).toFixed(3)) : 0,
  };
}

module.exports = { SCENES, SIGNAL_TYPES, SIGNAL_WEIGHTS, collect, list, stats };