/**
 * C · ARSE 任务轨迹采集（rsi_trajectories）。
 * 结构化记录计划、工具调用、观察结果与用户反馈；步骤工具必须在白名单内。
 */
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');
const { assertSelfOrAdmin } = require('./access');
const { redact } = require('./preference-builder');

const TOOL_WHITELIST = Object.freeze([
  'chat.completion',
  'literature.search',
  'document.qa',
  'rag.retrieve',
  'chart.render',
  'review.generate',
  'citation.verify',
  'file.read',
  'skill.invoke',
]);
const SCENES = Object.freeze(['workbench', 'document', 'review', 'writing', 'chart']);
const OUTCOMES = Object.freeze(['success', 'partial', 'failed']);

function normalizeSteps(steps) {
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > 50) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'steps', reason: 'require_1_to_50' });
  }
  return steps.map((step, index) => {
    if (!step || typeof step !== 'object') throw rsiError('PATCH_SCHEMA_INVALID', { field: `steps[${index}]` });
    const tool = String(step.tool || '').trim();
    if (!TOOL_WHITELIST.includes(tool)) {
      throw rsiError('POLICY_VIOLATION', { field: `steps[${index}].tool`, tool, reason: 'tool_not_whitelisted' });
    }
    const observation = redact(String(step.observation || '')).text.slice(0, 4000);
    return {
      order: index + 1,
      tool,
      params: step.params && typeof step.params === 'object' ? step.params : {},
      observation,
      status: ['ok', 'failed', 'skipped'].includes(step.status) ? step.status : 'ok',
      duration_ms: Number.isFinite(step.duration_ms) ? Math.max(0, Number(step.duration_ms)) : null,
    };
  });
}

function collect(input = {}, actor = {}) {
  const userId = String(input.user_id || actor.id || '').trim();
  assertSelfOrAdmin(actor, userId);
  const taskId = String(input.task_id || '').trim();
  if (!taskId) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'task_id' });
  if (!SCENES.includes(input.scene)) throw rsiError('INVALID_SCENE', { scene: input.scene });
  if (!OUTCOMES.includes(input.outcome)) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'outcome' });
  const steps = normalizeSteps(input.steps);
  const trajectory = {
    id: store.id('rtr'),
    task_id: taskId,
    user_id: userId,
    scene: input.scene,
    plan: input.plan && typeof input.plan === 'object' ? input.plan : {},
    steps,
    outcome: input.outcome,
    user_feedback: input.user_feedback && typeof input.user_feedback === 'object' ? input.user_feedback : {},
    pii_redacted: true,
    reflection: null,
    created_at: new Date().toISOString(),
  };
  store.rsiTrajectories.unshift(trajectory);
  audit.appendOrAbort({
    action: 'trajectory_collect',
    resource_type: 'trajectory',
    resource_id: trajectory.id,
    actor_id: actor.id || null,
    next_state: trajectory.outcome,
    detail: { user_id: userId, task_id: taskId, scene: trajectory.scene, steps: steps.length },
  });
  return { trajectory };
}

function list(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 20));
  let items = [...store.rsiTrajectories];
  if (query.user_id) items = items.filter((item) => item.user_id === query.user_id);
  if (query.scene) items = items.filter((item) => item.scene === query.scene);
  if (query.outcome) items = items.filter((item) => item.outcome === query.outcome);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

function get(trajectoryId) {
  const trajectory = store.rsiTrajectories.find((item) => item.id === trajectoryId);
  if (!trajectory) throw rsiError('LINK_NOT_FOUND', { trajectory_id: trajectoryId });
  return trajectory;
}

module.exports = { TOOL_WHITELIST, SCENES, OUTCOMES, collect, list, get };