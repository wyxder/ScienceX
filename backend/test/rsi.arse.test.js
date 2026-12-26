/** V2 · C ARSE 测试：轨迹采集 / 反思 / 技能抽取 / 验证 / 发布回滚 / 检索编排 / 使用统计 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-arse-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;

const store = require('../src/lib/store');
const trajectoryCollector = require('../src/rsi/trajectory-collector');
const reflectionEngine = require('../src/rsi/reflection-engine');
const skillExtractor = require('../src/rsi/skill-extractor');
const skillValidator = require('../src/rsi/skill-validator');
const skillRegistry = require('../src/rsi/skill-registry');
const skillRouter = require('../src/rsi/skill-router');
const skillGovernor = require('../src/rsi/skill-governor');

const ADMIN = { id: 'u_admin', name: '管理员', roles: ['admin'] };
const USER = { id: 'u_arse_user', name: '测试用户', roles: ['viewer'] };
const APPROVER = { id: 'u_arse_approver', name: '审批人', roles: ['approver'] };

test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

function expectReason(fn, reasonCode) {
  try {
    fn();
  } catch (error) {
    assert.equal(error.reasonCode, reasonCode, `期望 ${reasonCode}，实际 ${error.reasonCode}`);
    return error;
  }
  throw new Error(`期望抛出 ${reasonCode}，但未抛错`);
}

function makeTrajectory(overrides = {}) {
  return trajectoryCollector.collect({
    user_id: USER.id,
    task_id: `task-${Math.random().toString(36).slice(2, 8)}`,
    scene: 'workbench',
    outcome: 'success',
    plan: { goal: '综述写作' },
    steps: [
      { tool: 'literature.search', params: { query: 'micro-expression' }, observation: '检索到 30 篇论文', status: 'ok' },
      { tool: 'rag.retrieve', params: { top_k: 8 }, observation: '召回关键段落', status: 'ok' },
      { tool: 'chart.render', params: { type: 'bar' }, observation: '生成对比图', status: 'ok' },
    ],
    user_feedback: { preference: '先检索再聚类再写 gap' },
    ...overrides,
  }, ADMIN).trajectory;
}

function createSkillDraft() {
  const first = makeTrajectory({ task_id: 'skill-trajectory-1' });
  const second = makeTrajectory({ task_id: 'skill-trajectory-2' });
  return skillExtractor.draft({ trajectory_ids: [first.id, second.id], name: '综述检索-聚类-写作', level: 'composite' }, ADMIN);
}

test('轨迹采集：结构化步骤入库且观察结果完成 PII 脱敏', () => {
  const trajectory = makeTrajectory({
    steps: [{ tool: 'document.qa', params: {}, observation: '联系人 user@lab.edu.cn', status: 'ok' }],
  });
  assert.equal(trajectory.steps.length, 1);
  assert.ok(trajectory.steps[0].observation.includes('[REDACTED_EMAIL]'));
  assert.equal(trajectory.pii_redacted, true);
});

test('轨迹采集：非白名单工具被拒绝并归为策略违规', () => {
  expectReason(() => trajectoryCollector.collect({
    user_id: USER.id, task_id: 'bad-tool', scene: 'workbench', outcome: 'success',
    steps: [{ tool: 'shell.exec', params: { cmd: 'rm -rf /' }, observation: '' }],
  }, ADMIN), 'POLICY_VIOLATION');
});

test('轨迹采集：空步骤与未知场景被拒绝', () => {
  expectReason(() => trajectoryCollector.collect({ user_id: USER.id, task_id: 'empty', scene: 'workbench', outcome: 'success', steps: [] }, ADMIN), 'PATCH_SCHEMA_INVALID');
  expectReason(() => trajectoryCollector.collect({ user_id: USER.id, task_id: 'scene', scene: 'unknown', outcome: 'success', steps: [{ tool: 'file.read' }] }, ADMIN), 'INVALID_SCENE');
});

test('轨迹列表：按用户与结果筛选', () => {
  makeTrajectory({ task_id: 'list-filter-1', outcome: 'failed' });
  const list = trajectoryCollector.list({ user_id: USER.id, outcome: 'failed' });
  assert.ok(list.total >= 1);
  assert.ok(list.items.every((item) => item.user_id === USER.id && item.outcome === 'failed'));
});

test('反思引擎：生成成功/失败/用户偏好三问与技能建议', () => {
  const trajectory = makeTrajectory({ task_id: 'reflect-1' });
  const { reflection } = reflectionEngine.reflect(trajectory.id, ADMIN);
  assert.equal(reflection.questions.length, 3);
  assert.equal(reflection.suggested_skill.level, 'composite');
  assert.ok(reflection.suggested_skill.tools.includes('literature.search'));
});

test('反思引擎：单步任务建议原子技能', () => {
  const trajectory = makeTrajectory({ task_id: 'reflect-atomic', steps: [{ tool: 'citation.verify', params: {}, observation: 'ok', status: 'ok' }] });
  const { reflection } = reflectionEngine.reflect(trajectory.id, ADMIN);
  assert.equal(reflection.suggested_skill.level, 'atomic');
});

test('技能草案：少于两条轨迹被拒绝', () => {
  const trajectory = makeTrajectory({ task_id: 'draft-single' });
  expectReason(() => skillExtractor.draft({ trajectory_ids: [trajectory.id] }, ADMIN), 'PATCH_SCHEMA_INVALID');
});

test('技能草案：不足两条成功轨迹被拒绝', () => {
  const first = makeTrajectory({ task_id: 'draft-fail-1', outcome: 'failed' });
  const second = makeTrajectory({ task_id: 'draft-fail-2', outcome: 'failed' });
  expectReason(() => skillExtractor.draft({ trajectory_ids: [first.id, second.id] }, ADMIN), 'PATCH_SCHEMA_INVALID');
});

test('技能草案：步骤模板控制在 1–7 步并生成 v1 pending 版本', () => {
  const draft = createSkillDraft();
  assert.ok(draft.skill.steps_template.length >= 1);
  assert.ok(draft.skill.steps_template.length <= 7);
  assert.equal(draft.version.version, 1);
  assert.equal(draft.version.status, 'pending');
  assert.equal(draft.skill.status, 'draft');
});

test('技能验证：Schema、白名单、权限、历史回放全部通过', () => {
  const draft = createSkillDraft();
  const result = skillValidator.validate(draft.skill.id, ADMIN);
  assert.equal(result.report.passed, true);
  assert.equal(result.skill.status, 'validated');
  assert.ok(result.report.replay_matches >= 1);
});

test('技能验证：危险工具导致权限最小化检查失败', () => {
  const draft = createSkillDraft();
  const skill = store.rsiSkills.find((item) => item.id === draft.skill.id);
  skill.steps_template.push({ order: 4, tool: 'shell.exec', params_hint: [] });
  const result = skillValidator.validate(skill.id, ADMIN);
  assert.equal(result.report.passed, false);
  assert.equal(result.report.checks.find((check) => check.code === 'least_privilege').pass, false);
});

test('技能验证：无历史轨迹回放匹配时失败', () => {
  const skill = {
    id: store.id('rsk'), namespace: 'user', name: '孤立技能', level: 'atomic',
    description: '没有历史轨迹支撑的技能', applicable_scenes: ['workbench'],
    steps_template: [{ order: 1, tool: 'file.read' }], dependencies: [],
    status: 'draft', created_by: 'u_admin', created_at: new Date().toISOString(),
  };
  store.rsiSkills.unshift(skill);
  store.rsiSkillVersions.unshift({
    id: store.id('rskv'), skill_id: skill.id, version: 1, content_digest: 'sha256:x',
    change_summary: 'fixture', validation_report: null, approved_by: [], status: 'pending', created_at: new Date().toISOString(),
  });
  const result = skillValidator.validate(skill.id, ADMIN);
  assert.equal(result.report.passed, false);
  assert.equal(result.report.checks.find((check) => check.code === 'historical_replay').pass, false);
});

test('技能发布：未验证技能禁止发布', () => {
  const draft = createSkillDraft();
  expectReason(() => skillRegistry.publish(draft.skill.id, {}, APPROVER), 'SKILL_VALIDATION_FAILED');
});

test('技能发布：创建人自审被拒绝', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  expectReason(() => skillRegistry.publish(draft.skill.id, {}, ADMIN), 'SELF_APPROVAL_FORBIDDEN');
});

test('技能发布：审批人发布后版本 active、技能 active', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  const published = skillRegistry.publish(draft.skill.id, { reason: '双签通过' }, APPROVER);
  assert.equal(published.skill.status, 'active');
  assert.equal(published.version.status, 'active');
  assert.equal(published.skill.active_version, 1);
});

test('技能回滚：无历史版本时拒绝', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  skillRegistry.publish(draft.skill.id, {}, APPROVER);
  expectReason(() => skillRegistry.rollback(draft.skill.id, {}, APPROVER), 'ROLLBACK_TARGET_MISSING');
});

test('技能回滚：v2 激活后可回滚到 v1', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  skillRegistry.publish(draft.skill.id, {}, APPROVER);
  const skill = store.rsiSkills.find((item) => item.id === draft.skill.id);
  skill.status = 'validated';
  store.rsiSkillVersions.unshift({
    id: store.id('rskv'), skill_id: skill.id, version: 2, content_digest: 'sha256:v2',
    change_summary: 'v2 优化', validation_report: { id: 'rpt', passed: true, score: 1 },
    approved_by: [], status: 'pending', created_at: new Date().toISOString(),
  });
  skillRegistry.publish(skill.id, {}, APPROVER);
  const rolled = skillRegistry.rollback(skill.id, { to_version: 1, reason: '回滚' }, APPROVER);
  assert.equal(rolled.version.version, 1);
  assert.equal(rolled.version.status, 'active');
});

test('技能淘汰：状态置 deprecated', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  skillRegistry.publish(draft.skill.id, {}, APPROVER);
  const deprecated = skillRegistry.deprecate(draft.skill.id, { reason: '过时' }, APPROVER);
  assert.equal(deprecated.skill.status, 'deprecated');
});

test('技能检索：只返回 active 技能且支持场景过滤', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  skillRegistry.publish(draft.skill.id, {}, APPROVER);
  const result = skillRegistry.search({ query: '综述', scene: 'workbench' });
  assert.ok(result.items.length >= 1);
  assert.ok(result.items.every((item) => item.skill.status === 'active'));
});

test('技能路由：按依赖图拓扑排序输出编排计划', () => {
  const base = createSkillDraft();
  skillValidator.validate(base.skill.id, ADMIN);
  skillRegistry.publish(base.skill.id, {}, APPROVER);
  const child = createSkillDraft();
  const childSkill = store.rsiSkills.find((item) => item.id === child.skill.id);
  childSkill.dependencies = [base.skill.id];
  skillValidator.validate(childSkill.id, ADMIN);
  skillRegistry.publish(childSkill.id, {}, APPROVER);
  const plan = skillRouter.route({ scene: 'workbench', task: '综述' });
  const ids = plan.plan.map((item) => item.skill_id);
  assert.ok(ids.includes(base.skill.id));
  assert.ok(ids.indexOf(base.skill.id) < ids.indexOf(child.skill.id));
});

test('技能路由：依赖环被拒绝', () => {
  const first = createSkillDraft();
  const firstSkill = store.rsiSkills.find((item) => item.id === first.skill.id);
  const second = createSkillDraft();
  const secondSkill = store.rsiSkills.find((item) => item.id === second.skill.id);
  firstSkill.dependencies = [secondSkill.id];
  secondSkill.dependencies = [firstSkill.id];
  for (const skill of [firstSkill, secondSkill]) {
    skill.status = 'validated';
    skill.validation_report = { passed: true };
  }
  skillRegistry.publish(firstSkill.id, {}, APPROVER);
  skillRegistry.publish(secondSkill.id, {}, APPROVER);
  expectReason(() => skillRouter.route({ scene: 'workbench', task: '综述', limit: 10 }), 'SKILL_DEPENDENCY_CYCLE');
});

test('技能使用：记录成功/失败并计算成功率', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  skillRegistry.publish(draft.skill.id, {}, APPROVER);
  skillRegistry.recordUsage({ skill_id: draft.skill.id, task_id: 'usage-a', success: true, duration_ms: 1000, user_edit_distance: 2 }, USER);
  skillRegistry.recordUsage({ skill_id: draft.skill.id, task_id: 'usage-b', success: false, duration_ms: 2000, user_edit_distance: 6 }, USER);
  const stats = skillRegistry.usageStats({ skill_id: draft.skill.id });
  assert.equal(stats.total_usages, 2);
  assert.equal(stats.overall_success_rate, 0.5);
});

test('技能使用：复用率按任务数 ≥ 2 的技能统计', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  skillRegistry.publish(draft.skill.id, {}, APPROVER);
  skillRegistry.recordUsage({ skill_id: draft.skill.id, task_id: 'reuse-1', success: true }, USER);
  skillRegistry.recordUsage({ skill_id: draft.skill.id, task_id: 'reuse-2', success: true }, USER);
  const stats = skillRegistry.usageStats();
  assert.ok(stats.reuse_rate >= 0.3);
});

test('技能使用：未发布技能禁止调用', () => {
  const draft = createSkillDraft();
  expectReason(() => skillRegistry.recordUsage({ skill_id: draft.skill.id, success: true }, USER), 'SKILL_VALIDATION_FAILED');
});

test('技能治理摘要：统计各状态技能数量', () => {
  const summary = skillGovernor.summary();
  assert.ok(summary.total > 0);
  assert.ok(summary.active >= 1);
});

test('技能详情：返回版本列表与使用记录', () => {
  const draft = createSkillDraft();
  skillValidator.validate(draft.skill.id, ADMIN);
  const detail = skillRegistry.get(draft.skill.id);
  assert.equal(detail.skill.id, draft.skill.id);
  assert.ok(detail.versions.length >= 1);
  assert.ok(Array.isArray(detail.usages));
});

test('审计覆盖：轨迹、反思、技能草案/验证/发布/调用均留痕', () => {
  const actions = new Set(store.rsiAuditLogs.map((item) => item.action));
  for (const action of ['trajectory_collect', 'trajectory_reflect', 'skill_draft', 'skill_validate', 'skill_publish', 'skill_invoke']) {
    assert.ok(actions.has(action), `缺少审计动作 ${action}`);
  }
});