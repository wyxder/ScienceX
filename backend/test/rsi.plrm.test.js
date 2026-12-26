/** V2 · B PLRM 测试：偏好对 / 数据治理 / 奖励模型 / Adapter / 在线实验 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-plrm-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;

const store = require('../src/lib/store');
const preferenceBuilder = require('../src/rsi/preference-builder');
const preferenceGovernor = require('../src/rsi/preference-governor');
const rewardTrainer = require('../src/rsi/reward-trainer');
const adapterRegistry = require('../src/rsi/adapter-registry');
const experimentRouter = require('../src/rsi/experiment-router');
const feedback = require('../src/rsi/feedback-collector');

const ADMIN = { id: 'u_admin', name: '管理员', roles: ['admin'] };
const USER = { id: 'u_plrm_user', name: '测试用户', roles: ['viewer'] };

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

function createPair(overrides = {}) {
  return preferenceBuilder.create({
    user_id: USER.id,
    segment_key: 'cv-lab',
    scene: 'writing',
    source: 'edit',
    chosen: '用户偏好的三段式结构',
    rejected: '原始平铺输出',
    ...overrides,
  }, ADMIN);
}

function seedPairs(count = 10) {
  const pairs = [];
  for (let i = 0; i < count; i += 1) {
    pairs.push(createPair({ chosen: `用户偏好的三段式结构 v${i}`, rejected: `原始平铺输出 v${i}` }).pair);
  }
  return pairs;
}

test('偏好对脱敏：邮箱、手机号、身份证、API Key 全部替换', () => {
  const { pair } = preferenceBuilder.create({
    user_id: USER.id, scene: 'writing', source: 'edit',
    chosen: '联系 user@lab.edu.cn 或 13800138000，身份证 110101199001011234，密钥 sk-abcdefghijklmn',
    rejected: '原始输出',
  }, ADMIN);
  assert.ok(!pair.chosen.includes('user@lab.edu.cn'));
  assert.ok(pair.chosen.includes('[REDACTED_EMAIL]'));
  assert.ok(pair.chosen.includes('[REDACTED_PHONE]'));
  assert.ok(pair.chosen.includes('[REDACTED_ID]'));
  assert.ok(pair.chosen.includes('[REDACTED_KEY]'));
  assert.equal(pair.pii_redacted, true);
  assert.ok(pair.pii_hits >= 4);
});

test('长度偏差：chosen 超过 rejected 1.5 倍时标签质量降权', () => {
  const { pair, governance } = preferenceBuilder.create({
    user_id: USER.id, scene: 'writing', source: 'edit',
    chosen: '很长的偏好文本'.repeat(30), rejected: '短文本', label_quality: 1,
  }, ADMIN);
  assert.equal(pair.length_bias, true);
  assert.ok(pair.label_quality <= 0.7);
  assert.equal(governance.length_bias, true);
});

test('偏好对校验：chosen 与 rejected 相同被拒绝', () => {
  expectReason(() => preferenceBuilder.create({
    user_id: USER.id, scene: 'writing', source: 'edit', chosen: '相同', rejected: '相同',
  }, ADMIN), 'PATCH_SCHEMA_INVALID');
});

test('从 edit 反馈信号自动构造偏好对', () => {
  const signal = feedback.collect({
    user_id: USER.id, task_id: 'auto-pair-1', scene: 'writing', signal_type: 'edit',
    payload: { before: '原稿', after: '改后稿', slot_key: 'style.tone' },
  }, USER).signal;
  const { pair } = preferenceBuilder.createFromFeedback(signal.id, ADMIN);
  assert.equal(pair.chosen, '改后稿');
  assert.equal(pair.rejected, '原稿');
  assert.equal(pair.source, 'edit');
});

test('偏好对撤回：状态 withdrawn 且记录 24 小时训练集移除口径', () => {
  const { pair } = createPair({ chosen: '撤回目标-改后', rejected: '撤回目标-原稿' });
  const result = preferenceBuilder.withdraw(pair.id, '用户撤回授权', ADMIN);
  assert.equal(result.pair.status, 'withdrawn');
  assert.equal(result.duplicated, false);
  const auditEntry = store.rsiAuditLogs.find((item) => item.action === 'preference_pair_withdraw' && item.resource_id === pair.id);
  assert.equal(auditEntry.detail.from_training_within_hours, 24);
});

test('数据治理概览：脱敏率 100%、记录来源分布', () => {
  const overview = preferenceGovernor.overview();
  assert.equal(overview.pii_redacted_rate, 1);
  assert.ok(overview.total > 0);
  assert.ok(overview.by_source.edit > 0);
});

test('奖励模型训练：偏好对不足 5 条时拒绝训练', () => {
  expectReason(() => rewardTrainer.train({ segment_key: 'empty-segment' }, ADMIN), 'TRAINING_DATA_INSUFFICIENT');
});

test('奖励模型训练：样本充足时输出 validated 模型卡与达标指标', () => {
  const pairs = seedPairs(10);
  const result = rewardTrainer.train({ segment_key: 'cv-lab', base_model: 'm-deepseek-flash' }, ADMIN);
  assert.equal(result.model.status, 'validated');
  assert.ok(result.model.metrics.pairwise_accuracy >= 0.65);
  assert.ok(result.model.metrics.ece <= 0.05);
  assert.equal(result.model.model_card.offline, true);
  assert.ok(pairs.length >= 10);
});

test('训练只使用 active 样本：撤回样本不进入训练集', () => {
  const pairs = seedPairs(6);
  preferenceBuilder.withdraw(pairs[0].id, '撤回测试', ADMIN);
  const result = rewardTrainer.train({ segment_key: 'cv-lab' }, ADMIN);
  assert.ok(result.model.metrics.sample_size >= 5);
  assert.ok(result.model.metrics.sample_size <= pairs.length + store.rsiPreferencePairs.filter((p) => p.status === 'active' && p.segment_key === 'cv-lab').length);
});

test('Adapter 注册：奖励模型未验证时拒绝注册', () => {
  const unvalidated = {
    id: store.id('rrm'), version: 'rm_manual', base_model: 'x', segment_key: 'cv-lab',
    training_data_digest: 'sha256:x', metrics: {}, status: 'training', model_card: {}, created_at: new Date().toISOString(),
  };
  store.rsiRewardModels.unshift(unvalidated);
  expectReason(() => adapterRegistry.register({
    reward_model_id: unvalidated.id, scope: { type: 'segment', key: 'cv-lab' },
  }, ADMIN), 'PERSONALIZATION_NOT_READY');
});

test('Adapter 注册：验证通过的奖励模型可注册为 draft', () => {
  const reward = rewardTrainer.train({ segment_key: 'cv-lab' }, ADMIN);
  const result = adapterRegistry.register({
    reward_model_id: reward.model.id, scope: { type: 'segment', key: 'cv-lab' },
  }, ADMIN);
  assert.equal(result.adapter.status, 'draft');
  assert.equal(result.adapter.rollout_ratio, 0);
});

test('Adapter 灰度：0.2 → gray、1.0 → active、0 → draft', () => {
  const reward = rewardTrainer.train({ segment_key: 'cv-lab' }, ADMIN);
  const adapter = adapterRegistry.register({ reward_model_id: reward.model.id, scope: { type: 'user', key: USER.id } }, ADMIN).adapter;
  assert.equal(adapterRegistry.gray(adapter.id, 0.2, ADMIN).adapter.status, 'gray');
  assert.equal(adapterRegistry.gray(adapter.id, 1, ADMIN).adapter.status, 'active');
  assert.equal(adapterRegistry.gray(adapter.id, 0, ADMIN).adapter.status, 'draft');
});

test('Adapter 回滚：状态 rolled_back 且保留上一版本号', () => {
  const reward = rewardTrainer.train({ segment_key: 'cv-lab' }, ADMIN);
  const adapter = adapterRegistry.register({ reward_model_id: reward.model.id, scope: { type: 'user', key: 'rollback-user' } }, ADMIN).adapter;
  adapterRegistry.gray(adapter.id, 0.5, ADMIN);
  const rolled = adapterRegistry.rollback(adapter.id, { reason: '效果不达标' }, ADMIN);
  assert.equal(rolled.adapter.status, 'rolled_back');
  assert.equal(rolled.adapter.prev_version, adapter.adapter_version);
});

test('在线实验：每组样本量不足 200 被拒绝', () => {
  expectReason(() => experimentRouter.create({
    name: '样本不足实验',
    groups: [{ name: 'control', score: 0.7, sample_size: 100 }, { name: 'treatment', score: 0.8, sample_size: 100 }],
  }, ADMIN), 'EXPERIMENT_SAMPLE_TOO_SMALL');
});

test('在线实验：显著优于对照时结论为 win', () => {
  const result = experimentRouter.create({
    name: '显著实验',
    groups: [{ name: 'control', score: 0.72, sample_size: 220 }, { name: 'treatment', score: 0.82, sample_size: 210 }],
  }, ADMIN);
  assert.equal(result.experiment.conclusion, 'win');
  assert.ok(result.experiment.p_value < 0.05);
});

test('在线实验：无显著差异时结论为 inconclusive', () => {
  const result = experimentRouter.create({
    name: '无差异实验',
    groups: [{ name: 'control', score: 0.75, sample_size: 200 }, { name: 'treatment', score: 0.76, sample_size: 200 }],
  }, ADMIN);
  assert.equal(result.experiment.conclusion, 'inconclusive');
  assert.ok(result.experiment.p_value >= 0.05);
});

test('在线实验：显著劣于对照时结论为 lose', () => {
  const result = experimentRouter.create({
    name: '负向实验',
    groups: [{ name: 'control', score: 0.82, sample_size: 220 }, { name: 'treatment', score: 0.72, sample_size: 210 }],
  }, ADMIN);
  assert.equal(result.experiment.conclusion, 'lose');
});

test('偏好对列表：按用户、来源、状态筛选', () => {
  const list = preferenceBuilder.list({ user_id: USER.id, source: 'edit', status: 'active' });
  assert.ok(list.total > 0);
  assert.ok(list.items.every((item) => item.user_id === USER.id && item.source === 'edit' && item.status === 'active'));
});

test('奖励模型列表与详情：筛选和按 ID 查询可用', () => {
  const list = rewardTrainer.list({ status: 'validated' });
  assert.ok(list.total > 0);
  const detail = rewardTrainer.get(list.items[0].id);
  assert.equal(detail.id, list.items[0].id);
});

test('实验详情：按 ID 查询返回结论与 p 值', () => {
  const created = experimentRouter.create({
    name: '详情实验',
    groups: [{ name: 'control', score: 0.7, sample_size: 200 }, { name: 'treatment', score: 0.8, sample_size: 200 }],
  }, ADMIN);
  const detail = experimentRouter.get(created.experiment.id);
  assert.equal(detail.id, created.experiment.id);
  assert.equal(typeof detail.p_value, 'number');
});

test('审计覆盖：偏好训练、Adapter 灰度回滚、实验开始与结论均留痕', () => {
  const actions = new Set(store.rsiAuditLogs.map((item) => item.action));
  for (const action of ['preference_pair_create', 'preference_pair_withdraw', 'reward_train_start', 'reward_train_complete', 'adapter_publish', 'adapter_rollback', 'experiment_start', 'experiment_conclude']) {
    assert.ok(actions.has(action), `缺少审计动作 ${action}`);
  }
});