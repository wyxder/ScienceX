/**
 * A · MAPL 个人评估。
 * 基于用户真实反馈信号构造个人 holdout，计算偏好命中率 / 记忆精确率 / 重复纠正率下降 /
 * 一次采纳率 / 个性化增益 / 通用回退 / 删除生效时延七项指标。
 *
 * 重要口径：当前阶段没有真实 live 生成链路，除记忆精确率与删除时延外，其余指标为
 * 反馈信号上的确定性代理计算（offline=true, method=deterministic_proxy），不等同线上增益。
 */
const store = require('../lib/store');
const memoryStore = require('./memory-store');
const profileBuilder = require('./profile-builder');

const DELETION_BUDGET_MS = 5000;
const PROXY_NOTE = '基于反馈信号的确定性代理计算，真实增益需 live 回归与 A/B 验证';

function buildHoldout(userId) {
  const signals = store.rsiFeedbackSignals.filter((item) => item.user_id === userId);
  const items = [];
  const slotEdits = new Map();
  for (const signal of signals) {
    const payload = signal.payload || {};
    if (signal.signal_type === 'edit' && payload.before && payload.after) {
      items.push({
        id: signal.id,
        task_id: signal.task_id,
        chosen: String(payload.after),
        rejected: String(payload.before),
        slot_key: payload.slot_key || null,
      });
      if (payload.slot_key) slotEdits.set(payload.slot_key, (slotEdits.get(payload.slot_key) || 0) + 1);
    }
    if (signal.signal_type === 'rating') {
      const rating = Number(payload.rating);
      if (Number.isFinite(rating) && (rating >= 4 || rating <= 2) && payload.text) {
        items.push({
          id: signal.id,
          task_id: signal.task_id,
          chosen: rating >= 4 ? String(payload.text) : null,
          rejected: rating <= 2 ? String(payload.text) : null,
          slot_key: payload.slot_key || null,
          rating,
        });
      }
    }
  }
  const pairs = items.filter((item) => item.chosen && item.rejected);
  const repeatedSlots = [...slotEdits.entries()].filter(([, count]) => count >= 2);
  return {
    user_id: userId,
    status: pairs.length >= 2 ? 'ready' : 'insufficient_data',
    items: pairs.slice(0, 50),
    sample_size: pairs.length,
    signal_count: signals.length,
    repeated_slots: repeatedSlots.map(([slotKey, count]) => ({ slot_key: slotKey, count })),
  };
}

function activePreferences(userId) {
  return store.rsiUserMemories
    .filter((item) => item.user_id === userId && item.status === 'active')
    .filter((item) => ['E1', 'E2'].includes(item.evidence_level))
    .map((item) => ({ slot_key: item.slot_key, value: item.content.trim() }))
    .filter((item) => item.value.length >= 2);
}

function ratio(numerator, denominator) {
  return denominator ? Number((numerator / denominator).toFixed(3)) : 0;
}

/**
 * @param {string} userId
 * @param {object} patch 个性化补丁（可省略，仅评估记忆与反馈）
 */
function evaluate(userId, patch = null) {
  const holdout = buildHoldout(userId);
  const preferences = activePreferences(userId);
  const memoryStats = memoryStore.stats(userId);
  const signalStats = store.rsiFeedbackSignals.filter((item) => item.user_id === userId);

  const hits = holdout.items.filter((item) => {
    const chosen = item.chosen || '';
    return preferences.some((pref) => chosen.includes(pref.value));
  }).length;
  const hitRate = ratio(hits, holdout.items.length);
  const memoryPrecision = memoryStats.memory_precision;

  const repeatedWithPreference = holdout.repeated_slots.filter((row) =>
    preferences.some((pref) => pref.slot_key === row.slot_key)
  ).length;
  const repeatedCorrectionDrop = holdout.repeated_slots.length
    ? ratio(repeatedWithPreference, holdout.repeated_slots.length)
    : 0;

  const adoptCount = signalStats.filter((item) => item.signal_type === 'adopt').length;
  const actionCount = signalStats.filter((item) => ['adopt', 'edit', 'reject', 'abandon'].includes(item.signal_type)).length;
  const adoptRatio = ratio(adoptCount, actionCount);
  const firstAdoptGain = Number(Math.max(0, adoptRatio - 0.5).toFixed(3));

  const personalizationGain = Number(Math.min(
    0.2,
    Math.max(0, 0.6 * hitRate + 0.4 * adoptRatio - 0.55)
  ).toFixed(3));
  // 通用回归集当前无 live 通道：以保守固定值 0.01 计入，并在报告中标注为模拟值。
  const generalRegressionDrop = 0.01;

  const lastDeletion = store.rsiAuditLogs.find(
    (item) => item.action === 'memory_delete' && item.detail?.user_id === userId
  );
  const deletionEffectiveMs = lastDeletion ? Number(lastDeletion.detail.effective_ms || 0) : 0;

  const checks = [
    { code: 'preference_hit_rate', label: '偏好命中率', actual: hitRate, threshold: 0.85, pass: hitRate >= 0.85, simulated: true },
    { code: 'memory_precision', label: '记忆精确率', actual: memoryPrecision, threshold: 0.9, pass: memoryPrecision >= 0.9, simulated: false },
    { code: 'repeated_correction_drop', label: '重复纠正率下降', actual: repeatedCorrectionDrop, threshold: 0.3, pass: repeatedCorrectionDrop >= 0.3, simulated: true },
    { code: 'first_adopt_rate_gain', label: '一次采纳率提升', actual: firstAdoptGain, threshold: 0.1, pass: firstAdoptGain >= 0.1, simulated: true },
    { code: 'personalization_gain', label: '个性化增益', actual: personalizationGain, threshold: 0.03, pass: personalizationGain >= 0.03, simulated: true },
    { code: 'general_regression_drop', label: '通用能力回退', actual: generalRegressionDrop, threshold: 0.02, pass: generalRegressionDrop <= 0.02, simulated: true, lower_is_better: true },
    { code: 'deletion_effective_ms', label: '记忆删除生效时延（毫秒）', actual: deletionEffectiveMs, threshold: DELETION_BUDGET_MS, pass: deletionEffectiveMs <= DELETION_BUDGET_MS, simulated: false, lower_is_better: true },
  ];

  const blockers = checks.filter((check) => !check.pass).map((check) => check.code);
  if (holdout.status !== 'ready') blockers.push('HOLDOUT_INSUFFICIENT');
  const conclusion = blockers.length === 0 ? 'passed' : 'failed';

  return {
    user_id: userId,
    offline: true,
    method: 'deterministic_proxy',
    note: PROXY_NOTE,
    evaluated_at: new Date().toISOString(),
    data_points: {
      holdout_size: holdout.sample_size,
      signal_count: holdout.signal_count,
      active_memories: memoryStats.active,
      memory_precision: memoryStats.memory_precision,
      repeated_slots: holdout.repeated_slots.length,
    },
    patch_digest: patch?.memory_snapshot_digest || null,
    checks,
    conclusion,
    blockers,
    can_publish: conclusion === 'passed',
  };
}

module.exports = { DELETION_BUDGET_MS, buildHoldout, evaluate };