/** T7.5 发布回滚测试：三门槛 / 双签 / 自审禁止 / 写回失败保持旧版本 / 回滚快照缺失 / 审计阻断 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-release-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;

const store = require('../src/lib/store');
const acceptance = require('../src/rsi/acceptance');
const release = require('../src/rsi/release');
const strategySpace = require('../src/rsi/strategy-space');
const audit = require('../src/rsi/audit');
const { seedDemo } = require('../src/rsi/seed');

const ACTOR = { id: 'u1', name: '演示用户' };
const APPROVER = { id: 'u2', name: '林岚' };
const CONFIG = { gain_threshold: 0.03, guard_tolerance: 0.02 };

test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

function expectReason(fn, reasonCode) {
  try {
    fn();
  } catch (error) {
    assert.equal(error.reasonCode, reasonCode, `期望 ${reasonCode}，实际 ${error.reasonCode}（${error.message}）`);
    return error;
  }
  throw new Error(`期望抛出 ${reasonCode}，但没有抛错`);
}

async function expectReasonAsync(fn, reasonCode) {
  try {
    await fn();
  } catch (error) {
    assert.equal(error.reasonCode, reasonCode, `期望 ${reasonCode}，实际 ${error.reasonCode}（${error.message}）`);
    return error;
  }
  throw new Error(`期望抛出 ${reasonCode}，但没有抛错`);
}

test('三门槛：护栏超限或红线失败一票否决，增益不足不通过', () => {
  const guardBlocked = acceptance.evaluate({
    gain: 0.05,
    metrics: { guard: [{ key: 'refusal_honesty', delta: -0.03, applicable: true }] },
    redline_failed_count: 0,
  }, CONFIG);
  assert.equal(guardBlocked.conclusion, 'failed');
  assert.equal(guardBlocked.checks.length, 3);
  assert.ok(guardBlocked.blockers.includes('GUARD_EXCEEDED'));

  const redlineBlocked = acceptance.evaluate({
    gain: 0.1,
    metrics: { guard: [] },
    redline_failed_count: 1,
  }, CONFIG);
  assert.equal(redlineBlocked.conclusion, 'failed');
  assert.ok(redlineBlocked.blockers.includes('REDLINE_FAILED'));

  const gainBlocked = acceptance.evaluate({
    gain: 0.029,
    metrics: { guard: [] },
    redline_failed_count: 0,
  }, CONFIG);
  assert.equal(gainBlocked.conclusion, 'failed');
  assert.ok(gainBlocked.blockers.includes('GAIN_BELOW_THRESHOLD'));

  const passed = acceptance.evaluate({
    gain: 0.05,
    metrics: { guard: [{ key: 'citation_integrity', delta: -0.01, applicable: true }] },
    redline_failed_count: 0,
  }, CONFIG);
  assert.equal(passed.conclusion, 'passed');
  assert.equal(passed.can_approve, true);
});

test('无报告时验收不报错，返回 NO_REPORT', () => {
  const result = acceptance.evaluate(null, CONFIG);
  assert.equal(result.conclusion, 'undetermined');
  assert.deepEqual(result.blockers, ['NO_REPORT']);
});

test('双签：高风险需两名不同审批人，同一人重复确认不计数', () => {
  const dual = {
    id: store.id('rsp'),
    attribution_ids: [],
    patch_type: 'guard',
    target_key: 'guard.citation_required',
    target_digest: 'sha256:x',
    diff: { before: 'off', after: 'on' },
    expected_impact: { metric: 'average_score', delta_target: 0.05, guard_risks: [] },
    risk_effective: 'high',
    risk_reported: 'high',
    rollback_plan: { target_version_no: 1, method: 'switch_version' },
    status: 'review',
    state_version: 1,
    visible_dataset: 'attribution_set',
    conflicts_with: [],
    parallel_of: null,
    note: '',
    approvals: [],
    created_by: 'u1',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  store.rsiProposals.unshift(dual);

  const first = release.approve(dual.id, { decision: 'approve', reason: '同意' }, APPROVER);
  assert.equal(first.dual_sign.missing, 1);
  assert.equal(first.status, 'review');

  const repeated = release.approve(dual.id, { decision: 'approve', reason: '再次确认' }, APPROVER);
  assert.equal(repeated.dual_sign.confirmed_by.length, 1);
  assert.equal(repeated.dual_sign.missing, 1);

  const second = release.approve(dual.id, { decision: 'approve', reason: '第二签' }, { id: 'u3', name: '第二审批人' });
  assert.equal(second.dual_sign.missing, 0);
  assert.equal(second.status, 'approved');
});

test('创建人自审被拒绝（SELF_APPROVAL_FORBIDDEN）', () => {
  const created = seedDemoProposalFixture();
  expectReason(() => release.approve(created.id, { decision: 'approve', reason: '自审' }, ACTOR), 'SELF_APPROVAL_FORBIDDEN');
});

function seedDemoProposalFixture() {
  const fixture = {
    id: store.id('rsp'),
    attribution_ids: [],
    patch_type: 'prompt',
    target_key: 'prompt.document.citation_rule',
    target_digest: 'sha256:x',
    diff: { before: 'a', after: 'b' },
    expected_impact: { metric: 'average_score', delta_target: 0.05, guard_risks: [] },
    risk_effective: 'low',
    risk_reported: 'low',
    rollback_plan: { target_version_no: 1, method: 'switch_version' },
    status: 'review',
    state_version: 1,
    visible_dataset: 'attribution_set',
    conflicts_with: [],
    parallel_of: null,
    note: '',
    approvals: [],
    created_by: 'u1',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  store.rsiProposals.unshift(fixture);
  return fixture;
}

test('发布写回失败保持旧版本与 approved 状态；审计不可用中止动作；发布与回滚成功', async () => {
  strategySpace.ensureBaseline('u1');
  const seeded = await seedDemo({ actorId: 'u1', approverId: 'u2', publish: false });
  const proposalId = seeded.proposal.id;
  const activeBefore = strategySpace.getActiveVersion();
  assert.equal(activeBefore.version_no, 1);

  // 1) 审计不可用：整笔动作中止（503 AUDIT_UNAVAILABLE）
  const originalUnshift = store.rsiAuditLogs.unshift;
  store.rsiAuditLogs.unshift = () => { throw new Error('audit down'); };
  assert.throws(
    () => audit.appendOrAbort({ action: 'publish' }),
    (error) => error.reasonCode === 'AUDIT_UNAVAILABLE' && error.statusCode === 503
  );
  store.rsiAuditLogs.unshift = originalUnshift;

  // 2) 写回失败：新版本回滚、active 不变、提案仍 approved
  const originalPersist = store.persist;
  store.persist = async () => { throw new Error('disk full'); };
  await expectReasonAsync(
    () => release.publish(proposalId, { reason: '写回失败测试' }, APPROVER),
    'PERSIST_FAILED'
  );
  store.persist = originalPersist;
  assert.equal(strategySpace.getActiveVersion().version_no, 1, '写回失败不得切换 active');
  assert.equal(store.rsiProposals.find((item) => item.id === proposalId).status, 'approved');

  // 3) 正常发布：生成 v2 + 冒烟通过
  const published = await release.publish(proposalId, { reason: '发布测试' }, APPROVER);
  assert.equal(published.policy_version.version_no, 2);
  assert.equal(published.release.status, 'published');
  assert.equal(published.smoke.conclusion, 'passed');
  assert.equal(published.release.before_snapshot.version_no, 1);
  assert.equal(strategySpace.getActiveVersion().version_no, 2);

  // 4) 重复发布被拒
  await expectReasonAsync(
    () => release.publish(proposalId, { reason: '重复发布' }, APPROVER),
    'RELEASE_STATE_CONFLICT'
  );

  // 5) 回滚到 v1，只切状态不改内容
  const v1BeforeRollback = JSON.stringify(store.rsiPolicyVersions.find((item) => item.version_no === 1).content);
  const rolled = await release.rollback(published.release.id, { reason: '回滚测试' }, APPROVER);
  assert.equal(rolled.policy_version.version_no, 1);
  assert.equal(JSON.stringify(rolled.policy_version.content), v1BeforeRollback, '回滚只切状态，不修改内容');
  assert.equal(strategySpace.getActiveVersion().version_no, 1);
  assert.equal(store.rsiProposals.find((item) => item.id === proposalId).status, 'rolled_back');

  // 6) 回滚快照缺失：置 rollback_failed 并拒绝后续发布类动作
  const brokenRelease = {
    id: store.id('rsl'),
    proposal_id: 'rsp_missing_snapshot',
    report_id: null,
    version_no: 99,
    content_digest: 'sha256:x',
    before_snapshot: { version_no: 404, content: {} },
    after_snapshot: { version_no: 99, content: {} },
    confirmers: [],
    reason: 'fixture',
    status: 'published',
    smoke: null,
    rolled_back: null,
    operator_id: 'u2',
    created_at: new Date().toISOString(),
  };
  store.rsiReleases.unshift(brokenRelease);
  await expectReasonAsync(
    () => release.rollback(brokenRelease.id, { reason: '快照缺失测试' }, APPROVER),
    'ROLLBACK_TARGET_MISSING'
  );
  assert.equal(brokenRelease.status, 'rollback_failed');
});