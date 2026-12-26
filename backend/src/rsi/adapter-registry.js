/**
 * B · PLRM 个性化 Adapter 注册表（rsi_adapters）。
 * 生命周期：draft → gray → active → rolled_back；只允许引用 validated/active 的奖励模型。
 * 当前不注入真实模型网关，仅提供 resolve() 供后续 model-gateway 路由接入。
 */
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');

const SCOPE_TYPES = Object.freeze(['user', 'segment']);

function register(input = {}, actor = {}) {
  const rewardModelId = String(input.reward_model_id || '').trim();
  const rewardModel = store.rsiRewardModels.find((item) => item.id === rewardModelId);
  if (!rewardModel) throw rsiError('LINK_NOT_FOUND', { reward_model_id: rewardModelId });
  if (!['validated', 'active'].includes(rewardModel.status)) {
    throw rsiError('PERSONALIZATION_NOT_READY', { reason: 'reward_model_not_validated', status: rewardModel.status });
  }
  const scope = input.scope || {};
  if (!SCOPE_TYPES.includes(scope.type) || !String(scope.key || '').trim()) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'scope' });
  }
  const now = new Date().toISOString();
  const adapter = {
    id: store.id('rad'),
    adapter_version: `ad_v${store.rsiAdapters.length + 1}`,
    base_model: String(input.base_model || rewardModel.base_model).slice(0, 120),
    reward_model_id: rewardModel.id,
    training_config: input.training_config && typeof input.training_config === 'object'
      ? input.training_config
      : { method: 'DPO+LoRA', lora_rank: 8, lr: 0.0001, epochs: 1, offline: true },
    scope: { type: scope.type, key: String(scope.key).slice(0, 128) },
    status: 'draft',
    rollout_ratio: 0,
    prev_version: null,
    created_by: actor.id || null,
    created_at: now,
    updated_at: now,
  };
  store.rsiAdapters.unshift(adapter);
  audit.appendOrAbort({
    action: 'adapter_publish',
    resource_type: 'adapter',
    resource_id: adapter.id,
    actor_id: actor.id || null,
    next_state: 'draft',
    detail: { reward_model_id: rewardModel.id, scope: adapter.scope },
  });
  return { adapter };
}

function find(adapterId) {
  const adapter = store.rsiAdapters.find((item) => item.id === adapterId);
  if (!adapter) throw rsiError('LINK_NOT_FOUND', { adapter_id: adapterId });
  return adapter;
}

function gray(adapterId, ratioValue, actor = {}) {
  const adapter = find(adapterId);
  const ratio = Number(ratioValue);
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'rollout_ratio' });
  }
  const before = adapter.status;
  adapter.rollout_ratio = Number(ratio.toFixed(3));
  adapter.status = ratio >= 1 ? 'active' : ratio > 0 ? 'gray' : 'draft';
  adapter.updated_at = new Date().toISOString();
  audit.appendOrAbort({
    action: 'adapter_publish',
    resource_type: 'adapter',
    resource_id: adapter.id,
    actor_id: actor.id || null,
    prev_state: before,
    next_state: adapter.status,
    detail: { rollout_ratio: adapter.rollout_ratio },
  });
  return { adapter };
}

function rollback(adapterId, payload = {}, actor = {}) {
  const adapter = find(adapterId);
  if (adapter.status === 'rolled_back') return { adapter, duplicated: true };
  const before = adapter.status;
  adapter.prev_version = adapter.adapter_version;
  adapter.status = 'rolled_back';
  adapter.rollout_ratio = 0;
  adapter.updated_at = new Date().toISOString();
  audit.appendOrAbort({
    action: 'adapter_rollback',
    resource_type: 'adapter',
    resource_id: adapter.id,
    actor_id: actor.id || null,
    prev_state: before,
    next_state: 'rolled_back',
    reason: String(payload.reason || '').slice(0, 500),
    detail: { prev_version: adapter.prev_version, rollback_within_minutes: 5 },
  });
  return { adapter };
}

function list(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 20));
  let items = [...store.rsiAdapters];
  if (query.status) items = items.filter((item) => item.status === query.status);
  if (query.scope_type) items = items.filter((item) => item.scope?.type === query.scope_type);
  if (query.scope_key) items = items.filter((item) => item.scope?.key === query.scope_key);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

function get(adapterId) {
  return find(adapterId);
}

/** 运行时路由钩子：按用户 / 用户群解析可用 Adapter（当前不接模型网关）。 */
function resolve(scopeType, key) {
  return store.rsiAdapters.filter((item) =>
    item.scope?.type === scopeType
    && item.scope?.key === key
    && ['gray', 'active'].includes(item.status)
  )[0] || null;
}

module.exports = { SCOPE_TYPES, register, gray, rollback, list, get, resolve };