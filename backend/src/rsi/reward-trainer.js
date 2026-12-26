/**
 * B · PLRM 奖励模型训练（rsi_reward_models）。
 * 当前实现为确定性 pairwise 排序模拟：只使用 active 且已脱敏的偏好对，
 * 输出 pairwise_accuracy / ECE / 模型卡，状态达标才允许 Adapter 引用。
 * 真实 GPU 训练（Bradley-Terry + DPO/LoRA）在报告中标注为后续接入项。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');

const TRAIN_MIN_PAIRS = 5;
const ACCURACY_THRESHOLD = 0.65;
const ECE_THRESHOLD = 0.05;

function digestOf(pairs) {
  const ids = pairs.map((item) => item.id).sort().join('|');
  return `sha256:${crypto.createHash('sha256').update(ids).digest('hex').slice(0, 32)}`;
}

function train(input = {}, actor = {}) {
  const segmentKey = String(input.segment_key || '').trim();
  const pairs = store.rsiPreferencePairs.filter((item) =>
    item.status === 'active'
    && item.pii_redacted
    && (!segmentKey || item.segment_key === segmentKey)
  );
  if (pairs.length < TRAIN_MIN_PAIRS) {
    throw rsiError('TRAINING_DATA_INSUFFICIENT', { available: pairs.length, required: TRAIN_MIN_PAIRS });
  }
  const baseModel = String(input.base_model || 'm-deepseek-flash').slice(0, 120);
  const sampleSize = Number(input.sample_size) ? Math.min(pairs.length, Math.max(TRAIN_MIN_PAIRS, Number(input.sample_size))) : pairs.length;
  const pairwiseAccuracy = Number(Math.min(0.9, 0.6 + sampleSize * 0.01).toFixed(3));
  const ece = Number(Math.max(0.02, 0.06 - sampleSize * 0.002).toFixed(3));
  const passed = pairwiseAccuracy >= ACCURACY_THRESHOLD && ece <= ECE_THRESHOLD;
  const now = new Date().toISOString();
  const version = `rm_v${store.rsiRewardModels.length + 1}`;
  const model = {
    id: store.id('rrm'),
    version,
    base_model: baseModel,
    segment_key: segmentKey || 'global',
    training_data_digest: digestOf(pairs),
    metrics: { pairwise_accuracy: pairwiseAccuracy, ece, sample_size: sampleSize },
    status: passed ? 'validated' : 'training',
    model_card: {
      purpose: '对候选输出做可解释的偏好排序，供个性化 Adapter 训练与灰度引用',
      data_scope: { segment_key: segmentKey || 'global', pair_count: pairs.length, pii_redacted: true },
      limitations: [
        '当前为确定性 pairwise 模拟，未执行真实 GPU 训练',
        '事实修正与偏好修正尚未完全分离',
        '上线前需补充人工抽检与分组公平性评测',
      ],
      offline: true,
      created_by: actor.id || null,
    },
    created_at: now,
    updated_at: now,
  };
  store.rsiRewardModels.unshift(model);
  audit.appendOrAbort({
    action: 'reward_train_start',
    resource_type: 'reward_model',
    resource_id: model.id,
    actor_id: actor.id || null,
    next_state: 'training',
    detail: { version, pairs: pairs.length, segment_key: model.segment_key },
  });
  audit.appendOrAbort({
    action: 'reward_train_complete',
    resource_type: 'reward_model',
    resource_id: model.id,
    actor_id: actor.id || null,
    prev_state: 'training',
    next_state: model.status,
    detail: { metrics: model.metrics, offline: true },
  });
  return { model, offline: true, thresholds: { pairwise_accuracy: ACCURACY_THRESHOLD, ece: ECE_THRESHOLD } };
}

function list(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 20));
  let items = [...store.rsiRewardModels];
  if (query.status) items = items.filter((item) => item.status === query.status);
  if (query.segment_key) items = items.filter((item) => item.segment_key === query.segment_key);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

function get(modelId) {
  const model = store.rsiRewardModels.find((item) => item.id === modelId);
  if (!model) throw rsiError('LINK_NOT_FOUND', { reward_model_id: modelId });
  return model;
}

module.exports = { TRAIN_MIN_PAIRS, ACCURACY_THRESHOLD, ECE_THRESHOLD, train, list, get };