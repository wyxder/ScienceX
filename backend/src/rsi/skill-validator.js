/**
 * C · ARSE 技能验证：Schema 校验、工具白名单、权限最小化、历史轨迹回放。
 * 验证通过才把技能置为 validated；验证报告保留在技能上供审批查看。
 */
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');
const trajectoryCollector = require('./trajectory-collector');

const DANGEROUS_TOOLS = Object.freeze(['shell.exec', 'file.write', 'payment.create', 'admin.sql']);

function validate(skillId, actor = {}) {
  const skill = store.rsiSkills.find((item) => item.id === skillId);
  if (!skill) throw rsiError('LINK_NOT_FOUND', { skill_id: skillId });
  const checks = [];
  const steps = Array.isArray(skill.steps_template) ? skill.steps_template : [];

  checks.push({
    code: 'schema', label: 'Schema 完整性',
    pass: Boolean(skill.name && skill.description && steps.length >= 1 && steps.length <= 7),
    detail: steps.length >= 1 && steps.length <= 7 ? `${steps.length} 步，字段完整` : '步骤数必须为 1–7',
  });
  const unknownTools = steps.map((step) => step.tool).filter((tool) => !trajectoryCollector.TOOL_WHITELIST.includes(tool));
  checks.push({
    code: 'tool_whitelist', label: '工具白名单',
    pass: unknownTools.length === 0, detail: unknownTools.length ? `未登记工具：${unknownTools.join(',')}` : '全部工具在白名单内',
  });
  const dangerous = steps.map((step) => step.tool).filter((tool) => DANGEROUS_TOOLS.includes(tool));
  checks.push({
    code: 'least_privilege', label: '权限最小化',
    pass: dangerous.length === 0, detail: dangerous.length ? `危险工具：${dangerous.join(',')}` : '未使用高权限工具',
  });
  const selfDependency = (skill.dependencies || []).includes(skill.id);
  checks.push({
    code: 'dependency', label: '依赖合法性',
    pass: !selfDependency, detail: selfDependency ? '技能依赖自身' : '依赖关系合法',
  });
  const replayMatches = store.rsiTrajectories.filter((trajectory) => {
    if (trajectory.outcome !== 'success') return false;
    const tools = new Set((trajectory.steps || []).map((step) => step.tool));
    return steps.every((step) => tools.has(step.tool) || step.tool === 'skill.invoke');
  }).length;
  checks.push({
    code: 'historical_replay', label: '历史轨迹回放',
    pass: replayMatches >= 1, detail: `匹配成功轨迹 ${replayMatches} 条`,
  });

  const passed = checks.every((check) => check.pass);
  const report = {
    id: store.id('rskr'),
    skill_id: skill.id,
    passed,
    checks,
    replay_matches: replayMatches,
    score: Number((checks.filter((check) => check.pass).length / checks.length).toFixed(2)),
    offline: true,
    validated_by: actor.id || null,
    created_at: new Date().toISOString(),
  };
  skill.validation_report = report;
  skill.updated_at = report.created_at;
  if (passed) skill.status = 'validated';
  const version = store.rsiSkillVersions
    .filter((item) => item.skill_id === skill.id)
    .sort((a, b) => b.version - a.version)[0];
  if (version) version.validation_report = { id: report.id, passed: report.passed, score: report.score };
  audit.appendOrAbort({
    action: 'skill_validate',
    resource_type: 'skill',
    resource_id: skill.id,
    actor_id: actor.id || null,
    prev_state: skill.status,
    next_state: passed ? 'validated' : skill.status,
    detail: { passed, score: report.score, replay_matches: replayMatches },
  });
  return { skill, report };
}

module.exports = { DANGEROUS_TOOLS, validate };