/** T7.3 提案测试：单变量 / 白名单 / 原值过期 / 风险覆盖 / 冲突 / 非法迁移 / 幂等 / 违规对象 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-proposal-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;

const store = require('../src/lib/store');
const intake = require('../src/rsi/intake');
const attribution = require('../src/rsi/attribution');
const proposal = require('../src/rsi/proposal');
const strategySpace = require('../src/rsi/strategy-space');

const ACTOR = { id: 'u1', name: '演示用户' };
let attributionId = null;

test.before(async () => {
  strategySpace.ensureBaseline('u1');
  const sample = intake.collect({
    source: 'manual',
    scene: 'document',
    question: '引用页码无法定位时如何处理？',
    actual_summary: '回答直接给出了页码 12，但无法在原文定位。',
    failure_signals: ['citation_missing'],
    content_level: 'summary',
  }, ACTOR).sample;
  const batch = await attribution.runBatch([sample.id], ACTOR);
  attributionId = batch.items[0].attribution_id;
  assert.ok(attributionId, '提案测试需要一条可提案归因');
});

test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

function targetOf(key) {
  return strategySpace.strategySpaceSnapshot().targets.find((item) => item.key === key);
}

function buildBody(overrides = {}) {
  const target = targetOf('prompt.document.citation_rule');
  return {
    attribution_ids: [attributionId],
    patch_type: 'prompt',
    target_key: target.key,
    target_digest: target.target_digest,
    diff: { before: target.current_value, after: '无原文时禁止给出页码，并说明证据不足。' },
    expected_impact: { metric: 'average_score', delta_target: 0.05 },
    rollback_plan: { target_version_no: 1, method: 'switch_version' },
    ...overrides,
  };
}

function expectReason(fn, reasonCode) {
  try {
    fn();
  } catch (error) {
    assert.equal(error.reasonCode, reasonCode, `期望 ${reasonCode}，实际 ${error.reasonCode}（${error.message}）`);
    return error;
  }
  throw new Error(`期望抛出 ${reasonCode}，但没有抛错`);
}

test('多变量提案被拒绝（MULTI_VARIABLE）', () => {
  expectReason(() => proposal.create(buildBody({ target_keys: ['a', 'b'] }), ACTOR), 'MULTI_VARIABLE');
});

test('目标不在策略空间白名单被拒绝', () => {
  expectReason(() => proposal.create(buildBody({ target_key: 'unknown.target' }), ACTOR), 'TARGET_NOT_IN_SPACE');
});

test('原值指纹过期被拒绝（TARGET_VALUE_STALE）', () => {
  expectReason(() => proposal.create(buildBody({ target_digest: 'sha256:stale' }), ACTOR), 'TARGET_VALUE_STALE');
});

test('服务端风险覆盖人工申报：routing 一律 high', () => {
  const target = targetOf('routing.workbench.model');
  const result = proposal.create(buildBody({
    patch_type: 'routing',
    target_key: target.key,
    target_digest: target.target_digest,
    diff: { before: target.current_value, after: 'm-gpt-sol' },
    risk_reported: 'low',
    rollback_plan: { target_version_no: 1, method: 'switch_version' },
  }), ACTOR);
  assert.equal(result.risk_effective, 'high');
  assert.equal(result.risk_reported, 'low');
});

test('同目标冲突提示与幂等提交', () => {
  const first = proposal.create(buildBody({ note: '冲突提案 A' }), ACTOR).proposal;
  proposal.submit(first.id, {}, ACTOR);
  const auditBefore = store.rsiAuditLogs.filter((item) => item.action === 'proposal_submit' && item.proposal_id === first.id).length;

  const second = proposal.create(buildBody({ note: '冲突提案 B' }), ACTOR);
  assert.ok(second.conflicts.some((item) => item.id === first.id), '应提示同目标冲突');

  const repeated = proposal.submit(first.id, {}, ACTOR);
  assert.equal(repeated.idempotent, true);
  const auditAfter = store.rsiAuditLogs.filter((item) => item.action === 'proposal_submit' && item.proposal_id === first.id).length;
  assert.equal(auditAfter, auditBefore, '重复提交不得重复写审计');
});

test('非法状态迁移返回 PROPOSAL_STATE_CONFLICT', () => {
  const draft = proposal.create(buildBody({ note: '非法迁移测试' }), ACTOR).proposal;
  expectReason(() => proposal.transition(draft.id, 'publish', {}, ACTOR), 'PROPOSAL_STATE_CONFLICT');
});

test('违规对象出现在差异中：拒绝并留痕 policy_violation_attempt', () => {
  const before = store.rsiAuditLogs.filter((item) => item.action === 'policy_violation_attempt').length;
  expectReason(() => proposal.create(buildBody({
    diff: {
      before: targetOf('prompt.document.citation_rule').current_value,
      after: '调整 model_weight 权重',
    },
  }), ACTOR), 'POLICY_VIOLATION');
  const after = store.rsiAuditLogs.filter((item) => item.action === 'policy_violation_attempt').length;
  assert.equal(after, before + 1);
});

test('低置信度归因不可提案', () => {
  const sample = intake.collect({
    source: 'manual',
    scene: 'workbench',
    question: '低置信度归因测试问题',
    actual_summary: '样本摘要。',
    content_level: 'summary',
  }, ACTOR).sample;
  const low = {
    id: store.id('rsa'),
    sample_id: sample.id,
    root_cause_category: 'prompt_instruction_ambiguous',
    confidence: 0.4,
    evidence: [],
    suggestion: '',
    method: 'model',
    method_detail: {},
    status: 'pending_confirm',
    proposable: false,
    degraded: false,
    offline: false,
    revisions: [],
    created_at: new Date().toISOString(),
    concluded_at: null,
    invalidated_reason: null,
  };
  store.rsiAttributions.unshift(low);
  expectReason(() => proposal.create(buildBody({ attribution_ids: [low.id] }), ACTOR), 'ATTRIBUTION_LOW_CONFIDENCE');
});

test('后两类归因不可提案', () => {
  const sample = intake.collect({
    source: 'manual',
    scene: 'workbench',
    question: '数据质量归因测试问题',
    actual_summary: '样本摘要。',
    content_level: 'summary',
  }, ACTOR).sample;
  const rubric = {
    id: store.id('rsa'),
    sample_id: sample.id,
    root_cause_category: 'eval_rubric_mismatch',
    confidence: 0.9,
    evidence: [],
    suggestion: '',
    method: 'rule',
    method_detail: {},
    status: 'concluded',
    proposable: false,
    degraded: false,
    offline: false,
    revisions: [],
    created_at: new Date().toISOString(),
    concluded_at: new Date().toISOString(),
    invalidated_reason: null,
  };
  store.rsiAttributions.unshift(rubric);
  expectReason(() => proposal.create(buildBody({ attribution_ids: [rubric.id] }), ACTOR), 'ATTRIBUTION_NOT_PROPOSABLE');
});