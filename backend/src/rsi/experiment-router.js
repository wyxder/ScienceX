/**
 * B · PLRM 个性化在线实验（rsi_personalization_experiments）。
 * 每组样本量必须 ≥ 200；用双比例 z 检验计算 p 值，p < 0.05 才给出 win/lose 结论。
 */
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');

const MIN_SAMPLE_PER_GROUP = 200;

function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const abs = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * abs);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-abs * abs);
  return sign * y;
}

function normalCdf(z) {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

function twoProportionPValue(control, treatment) {
  const n1 = control.sample_size;
  const n2 = treatment.sample_size;
  const p1 = control.score;
  const p2 = treatment.score;
  const pooled = (p1 * n1 + p2 * n2) / (n1 + n2);
  const standardError = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (!standardError) return 1;
  const z = (p2 - p1) / standardError;
  return Number(Math.min(1, Math.max(0, 2 * (1 - normalCdf(Math.abs(z))))).toFixed(4));
}

function validateGroup(group) {
  if (!group || typeof group !== 'object') throw rsiError('PATCH_SCHEMA_INVALID', { field: 'groups' });
  if (!String(group.name || '').trim()) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'groups.name' });
  const sampleSize = Number(group.sample_size);
  if (!Number.isFinite(sampleSize) || sampleSize < MIN_SAMPLE_PER_GROUP) {
    throw rsiError('EXPERIMENT_SAMPLE_TOO_SMALL', { group: group.name, sample_size: group.sample_size, required: MIN_SAMPLE_PER_GROUP });
  }
  const score = Number(group.score);
  if (!Number.isFinite(score) || score < 0 || score > 1) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: `groups.${group.name}.score` });
  }
  return { name: String(group.name), sample_size: sampleSize, score };
}

function create(input = {}, actor = {}) {
  if (!Array.isArray(input.groups) || input.groups.length !== 2) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'groups', reason: 'exactly_two_groups_required' });
  }
  const groups = input.groups.map(validateGroup);
  const [control, treatment] = groups;
  const pValue = twoProportionPValue(control, treatment);
  const significant = pValue < 0.05;
  let conclusion = 'inconclusive';
  if (significant && treatment.score > control.score) conclusion = 'win';
  if (significant && treatment.score < control.score) conclusion = 'lose';
  const now = new Date().toISOString();
  const experiment = {
    id: store.id('rexp'),
    name: String(input.name || '未命名个性化实验').slice(0, 120),
    hypothesis: String(input.hypothesis || '').slice(0, 1000),
    groups,
    sample_size: groups.reduce((sum, group) => sum + group.sample_size, 0),
    metrics: input.metrics && typeof input.metrics === 'object'
      ? input.metrics
      : { primary: 'personalization_gain', guard: ['general_regression_drop'] },
    start_at: now,
    end_at: now,
    conclusion,
    p_value: pValue,
    status: 'completed',
    created_by: actor.id || null,
    created_at: now,
  };
  store.rsiPersonalizationExperiments.unshift(experiment);
  audit.appendOrAbort({
    action: 'experiment_start',
    resource_type: 'personalization_experiment',
    resource_id: experiment.id,
    actor_id: actor.id || null,
    next_state: 'running',
    detail: { name: experiment.name, sample_size: experiment.sample_size },
  });
  audit.appendOrAbort({
    action: 'experiment_conclude',
    resource_type: 'personalization_experiment',
    resource_id: experiment.id,
    actor_id: actor.id || null,
    prev_state: 'running',
    next_state: experiment.conclusion,
    detail: { p_value: pValue, conclusion },
  });
  return { experiment, significant, threshold: { p_value: 0.05, min_sample_per_group: MIN_SAMPLE_PER_GROUP } };
}

function get(experimentId) {
  const experiment = store.rsiPersonalizationExperiments.find((item) => item.id === experimentId);
  if (!experiment) throw rsiError('LINK_NOT_FOUND', { experiment_id: experimentId });
  return experiment;
}

function list(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 20));
  let items = [...store.rsiPersonalizationExperiments];
  if (query.conclusion) items = items.filter((item) => item.conclusion === query.conclusion);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

module.exports = { MIN_SAMPLE_PER_GROUP, twoProportionPValue, create, get, list };