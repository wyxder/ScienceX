/**
 * C · ARSE 技能草案抽取（rsi_skills + rsi_skill_versions）。
 * 至少两条同场景成功轨迹才能归纳；步骤模板控制 1–7 步，避免组合爆炸。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');
const trajectoryCollector = require('./trajectory-collector');

function digestOf(skill) {
  const base = JSON.stringify({
    name: skill.name,
    level: skill.level,
    steps: skill.steps_template,
    dependencies: skill.dependencies,
  });
  return `sha256:${crypto.createHash('sha256').update(base).digest('hex').slice(0, 32)}`;
}

function draft(input = {}, actor = {}) {
  const ids = Array.isArray(input.trajectory_ids) ? [...new Set(input.trajectory_ids.map(String))] : [];
  if (ids.length < 2) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'trajectory_ids', reason: 'need_at_least_two' });
  const trajectories = ids.map((id) => trajectoryCollector.get(id));
  const successful = trajectories.filter((item) => item.outcome === 'success');
  if (successful.length < 2) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'trajectory_ids', reason: 'need_two_successful' });

  const scene = successful[0].scene;
  const templateSource = successful
    .slice()
    .sort((a, b) => b.steps.length - a.steps.length)[0];
  const steps = templateSource.steps.slice(0, 7).map((step, index) => ({
    order: index + 1,
    tool: step.tool,
    params_hint: Object.keys(step.params || {}).slice(0, 8),
    expected_status: 'ok',
  }));
  const level = String(input.level || (steps.length <= 1 ? 'atomic' : 'composite'));
  if (!['atomic', 'composite', 'role'].includes(level)) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'level' });
  }
  const name = String(input.name || `${scene}-workflow-${Date.now().toString(36)}`).slice(0, 120);
  const now = new Date().toISOString();
  const skill = {
    id: store.id('rsk'),
    namespace: ['user', 'team', 'global'].includes(input.namespace) ? input.namespace : 'user',
    name,
    level,
    description: String(input.description || `从 ${successful.length} 条成功轨迹归纳的 ${scene} 工作流`).slice(0, 2000),
    applicable_scenes: Array.isArray(input.applicable_scenes) && input.applicable_scenes.length
      ? input.applicable_scenes.filter((item) => trajectoryCollector.SCENES.includes(item)).slice(0, 10)
      : [scene],
    preconditions: input.preconditions && typeof input.preconditions === 'object' ? input.preconditions : {},
    steps_template: steps,
    examples: successful.slice(0, 3).map((item) => ({ trajectory_id: item.id, outcome: item.outcome })),
    acceptance_criteria: input.acceptance_criteria && typeof input.acceptance_criteria === 'object'
      ? input.acceptance_criteria
      : { success_rate: 0.85, max_steps: 7 },
    dependencies: Array.isArray(input.dependencies) ? input.dependencies.map(String).slice(0, 10) : [],
    status: 'draft',
    created_by: actor.id || null,
    created_at: now,
    updated_at: now,
  };
  const version = {
    id: store.id('rskv'),
    skill_id: skill.id,
    version: 1,
    content_digest: digestOf(skill),
    change_summary: '初始草案：从成功轨迹自动归纳',
    validation_report: null,
    approved_by: [],
    status: 'pending',
    created_at: now,
  };
  store.rsiSkills.unshift(skill);
  store.rsiSkillVersions.unshift(version);
  audit.appendOrAbort({
    action: 'skill_draft',
    resource_type: 'skill',
    resource_id: skill.id,
    actor_id: actor.id || null,
    next_state: 'draft',
    detail: { name: skill.name, level: skill.level, steps: steps.length, trajectories: ids.length },
  });
  return { skill, version };
}

module.exports = { draft };