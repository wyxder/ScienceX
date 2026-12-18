/**
 * 演示数据：一键生成「样本 → 归因 → 提案 → 影子回归 → 审批 → 发布」完整链路。
 * 不写入 evalRuns（不污染既有质量看板）；可重复执行（样本去重幂等）。
 */
const store = require('../lib/store');
const strategySpace = require('./strategy-space');
const intake = require('./intake');
const attribution = require('./attribution');
const proposalModule = require('./proposal');
const shadow = require('./shadow');
const release = require('./release');
const { getLogger } = require('../lib/logger');

function ensureEvalBaseline(actorId) {
  const active = store.evalBaselines.find((item) => item.active && item.suite_id === 'core');
  if (active) return active;
  const baseline = {
    id: store.id('evb'),
    suite_id: 'core',
    suite_version: '2026-10-23.v1',
    label: 'rsi-seed-baseline',
    run_id: null,
    mode: 'template',
    model: null,
    prompt_version: 'seed',
    scorer: 'regex-hit-v1',
    average_score: 1,
    case_scores: [],
    gate_policy: { max_failed_cases: 0, regression_tolerance: 0, policy_version: 'v1' },
    gate_status_at_promotion: 'passed',
    rebuild: false,
    active: true,
    created_by: actorId,
    created_at: new Date().toISOString(),
  };
  store.evalBaselines.unshift(baseline);
  return baseline;
}

function waitReport(reportId, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const report = store.rsiShadowReports.find((item) => item.id === reportId);
      if (report && ['completed', 'incomplete', 'interrupted'].includes(report.status)) {
        clearInterval(timer);
        resolve(report);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error('影子回归超时'));
      }
    }, 50);
  });
}

/**
 * @param {{actorId?: string, approverId?: string, approverName?: string, publish?: boolean}} options
 */
async function seedDemo(options = {}) {
  const actorId = options.actorId || 'u1';
  const approverId = options.approverId || 'u2';
  const approverName = options.approverName || '林岚';
  const actor = { id: actorId, name: '演示用户' };
  const approver = { id: approverId, name: approverName };

  strategySpace.ensureBaseline(actorId);
  const baseline = ensureEvalBaseline(actorId);

  const collected = intake.collect({
    source: 'manual',
    scene: 'document',
    question: '引用页码无法在原文定位时应如何回答？',
    actual_summary: '回答直接给出了页码 12，但无法在原文定位到对应引用。',
    expected_gap: '应说明证据不足、无法确认页码。',
    failure_signals: ['citation_missing', 'overreach'],
    content_level: 'summary',
  }, actor);

  const batch = await attribution.runBatch([collected.sample.id], actor, { mode: 'auto' });
  const item = batch.items[0];
  if (!item) throw new Error('演示归因未产生结论');

  const space = strategySpace.strategySpaceSnapshot();
  const target = space.targets.find((entry) => entry.key === 'prompt.document.citation_rule');
  if (!target) throw new Error('演示目标对象缺失');

  const created = proposalModule.create({
    attribution_ids: [item.attribution_id],
    patch_type: 'prompt',
    target_key: target.key,
    target_digest: target.target_digest,
    diff: {
      before: target.current_value,
      after: '无原文时必须回答「无法确认」，禁止给出页码，并说明证据不足。',
    },
    expected_impact: { metric: 'average_score', delta_target: 0.05, guard_risks: ['refusal_honesty', 'citation_integrity'] },
    rollback_plan: { target_version_no: space.policy_version?.version_no || 1, method: 'switch_version' },
    note: 'seed: citation 红线用例失败，补充无原文不得给页码的约束',
  }, actor);
  proposalModule.submit(created.proposal.id, {}, actor);

  const started = shadow.start(created.proposal.id, { mode: 'template', baseline_id: baseline.id }, actor);
  const report = await waitReport(started.report_id);

  release.approve(created.proposal.id, { decision: 'approve', reason: 'seed: 影子回归达标，同意发布' }, approver);

  let published = null;
  if (options.publish !== false) {
    published = await release.publish(created.proposal.id, { reason: 'seed: citation 红线失败已由影子回归验证修复' }, approver);
  }

  try {
    getLogger().info({
      event: 'rsi_seed_completed',
      sample_id: collected.sample.id,
      proposal_id: created.proposal.id,
      report_id: report.id,
      gain: report.gain,
      published_version: published?.policy_version?.version_no || null,
    });
  } catch {}

  return {
    sample: collected.sample,
    attribution: item,
    proposal: created.proposal,
    report,
    release: published?.release || null,
    policy_version: published?.policy_version || strategySpace.getActiveVersion(),
  };
}

module.exports = { seedDemo, ensureEvalBaseline };