/**
 * C · ARSE 反思引擎：成功 / 失败 / 用户偏好三问复盘，产出可抽取技能的洞察。
 */
const store = require('../lib/store');
const audit = require('./audit');
const { rsiError } = require('./errors');
const trajectoryCollector = require('./trajectory-collector');

function reflect(trajectoryId, actor = {}) {
  const trajectory = trajectoryCollector.get(trajectoryId);
  const steps = trajectory.steps || [];
  const okSteps = steps.filter((step) => step.status === 'ok');
  const failedSteps = steps.filter((step) => step.status === 'failed');
  const tools = [...new Set(steps.map((step) => step.tool))];
  const feedback = trajectory.user_feedback || {};

  const whatWorked = okSteps.length
    ? `成功的 ${okSteps.length} 个步骤集中在：${[...new Set(okSteps.map((step) => step.tool))].join(' → ')}`
    : '没有成功步骤，需从失败原因重建方案';
  const whatFailed = failedSteps.length
    ? `失败步骤：${failedSteps.map((step) => `${step.tool}(${String(step.observation).slice(0, 80)})`).join('；')}`
    : '本次未出现工具级失败';
  const userPreference = feedback.preference
    ? String(feedback.preference).slice(0, 500)
    : feedback.edit_summary
      ? `用户修改摘要：${String(feedback.edit_summary).slice(0, 500)}`
      : '用户未留下显式修改，按默认工作流沉淀';

  const suggestedLevel = steps.length <= 1 ? 'atomic' : steps.length <= 7 ? 'composite' : 'role';
  const reflection = {
    at: new Date().toISOString(),
    questions: [
      { question: '哪些步骤做对了？', answer: whatWorked },
      { question: '哪里失败或返工？', answer: whatFailed },
      { question: '用户改了什么、偏好是什么？', answer: userPreference },
    ],
    insights: [
      { kind: 'success_pattern', value: trajectory.outcome === 'success' ? tools.join(' → ') : null },
      { kind: 'failure_pattern', value: failedSteps.map((step) => step.tool) },
      { kind: 'preference_signal', value: userPreference },
    ],
    suggested_skill: {
      name: `${trajectory.scene}-${tools.slice(0, 2).join('-') || 'workflow'}-v1`,
      level: suggestedLevel,
      step_count: steps.length,
      tools,
      contain_failures: failedSteps.length > 0,
    },
    reflected_by: actor.id || null,
  };
  trajectory.reflection = reflection;
  audit.appendOrAbort({
    action: 'trajectory_reflect',
    resource_type: 'trajectory',
    resource_id: trajectory.id,
    actor_id: actor.id || null,
    next_state: 'reflected',
    detail: { outcome: trajectory.outcome, insight_count: reflection.insights.length },
  });
  return { trajectory, reflection };
}

module.exports = { reflect };