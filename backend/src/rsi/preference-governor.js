/**
 * B · PLRM 偏好数据治理：去噪、去偏、脱敏、授权、撤回统计。
 * 训练入口只接受 status=active 且 pii_redacted=true 的样本。
 */
const store = require('../lib/store');

function overview() {
  const all = store.rsiPreferencePairs;
  const active = all.filter((item) => item.status === 'active');
  const redacted = all.filter((item) => item.pii_redacted);
  const avgQuality = active.length
    ? Number((active.reduce((sum, item) => sum + Number(item.label_quality || 0), 0) / active.length).toFixed(3))
    : 0;
  const bySource = {};
  for (const item of all) bySource[item.source] = (bySource[item.source] || 0) + 1;
  const lengthBias = all.filter((item) => item.length_bias).length;
  return {
    total: all.length,
    active: active.length,
    withdrawn: all.filter((item) => item.status === 'withdrawn').length,
    pii_redacted_rate: all.length ? Number((redacted.length / all.length).toFixed(3)) : 0,
    pii_hits: all.reduce((sum, item) => sum + Number(item.pii_hits || 0), 0),
    length_bias: lengthBias,
    avg_label_quality: avgQuality,
    by_source: bySource,
    trainable: active.filter((item) => item.pii_redacted).length,
  };
}

function governable(pair) {
  const issues = [];
  if (!pair.pii_redacted) issues.push('PII_NOT_REDACTED');
  if (pair.status !== 'active') issues.push(`STATUS_${String(pair.status).toUpperCase()}`);
  if (Number(pair.label_quality) < 0.5) issues.push('LABEL_QUALITY_LOW');
  return { pair_id: pair.id, trainable: issues.length === 0, issues };
}

module.exports = { overview, governable };