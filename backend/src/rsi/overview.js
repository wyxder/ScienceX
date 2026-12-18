/**
 * 闭环概览：KPI、告警、趋势与数据新鲜度。
 * 全部基于内存聚合，不写库、不调模型；低样本量时标记 insufficient，前端禁止渲染趋势结论。
 */
const store = require('../lib/store');
const index = require('./index');
const recover = require('./recover');
const { getRsiConfig } = require('./config');

const DAY_MS = 86400000;

function withinDays(iso, days) {
  return new Date(iso).getTime() >= Date.now() - days * DAY_MS;
}

function getOverview() {
  recover.recoverInterrupted();
  const config = getRsiConfig();
  const proposals = store.rsiProposals;
  const reports = store.rsiShadowReports;

  const pendingAttributions = store.rsiAttributions.filter(
    (item) => ['pending', 'pending_confirm'].includes(item.status)
  ).length;
  const openProposals = proposals.filter(
    (item) => ['draft', 'review', 'needs_review', 'approved'].includes(item.status)
  ).length;

  const completedReports = reports
    .filter((item) => item.status === 'completed')
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const lastReport = completedReports[0] || null;

  const releases7d = store.rsiReleases.filter((item) => withinDays(item.created_at, 7)).length;
  const rollbacks7d = store.rsiReleases.filter(
    (item) => item.status === 'rolled_back' && item.rolled_back?.at && withinDays(item.rolled_back.at, 7)
  ).length;
  const redlineBlocks7d = reports.filter(
    (item) => typeof item.redline_failed_count === 'number' && item.redline_failed_count > 0 && withinDays(item.created_at, 7)
  ).length;

  const alerts = [];
  const dualSignPending = proposals
    .filter((item) => item.status === 'review' && item.risk_effective === 'high')
    .filter((item) => {
      const confirmed = new Set((item.approvals || []).filter((a) => a.decision === 'approve').map((a) => a.approver_id));
      return confirmed.size < 2;
    })
    .map((item) => item.id);
  if (dualSignPending.length) alerts.push({ code: 'DUAL_SIGN_PENDING', count: dualSignPending.length, proposal_ids: dualSignPending });

  const smokeAbnormal = store.rsiReleases.filter((item) => item.status === 'abnormal').map((item) => item.proposal_id);
  if (smokeAbnormal.length) alerts.push({ code: 'SMOKE_ABNORMAL', count: smokeAbnormal.length, proposal_ids: smokeAbnormal });

  const shadowInterrupted = reports.filter((item) => item.status === 'interrupted').map((item) => item.proposal_id);
  if (shadowInterrupted.length) alerts.push({ code: 'SHADOW_INTERRUPTED', count: shadowInterrupted.length, proposal_ids: shadowInterrupted });

  const activeBaseline = store.evalBaselines.find((item) => item.active && item.suite_id === 'core');
  if (!activeBaseline) alerts.push({ code: 'NO_BASELINE', count: 1, proposal_ids: [] });

  const trendGain = completedReports
    .slice(0, 20)
    .reverse()
    .map((item) => ({ at: item.finished_at || item.created_at, gain: item.gain }));
  const trendGate = store.evalRuns
    .filter((item) => ['passed', 'failed'].includes(item.status))
    .slice(0, 20)
    .reverse()
    .map((item) => ({ at: item.finished_at || item.created_at, rate: item.status === 'passed' ? 1 : 0 }));

  const sampleSizeHint = completedReports.length < 2 ? 'insufficient' : 'ok';

  return {
    kpi: {
      pending_attributions: pendingAttributions,
      open_proposals: openProposals,
      last_gain: lastReport
        ? {
            report_id: lastReport.id,
            gain: lastReport.gain,
            sample_size: lastReport.sampling?.executed_cases ?? lastReport.case_results?.length ?? 0,
            conclusion: lastReport.conclusion,
          }
        : null,
      releases_7d: releases7d,
      rollbacks_7d: rollbacks7d,
      redline_blocks_7d: redlineBlocks7d,
    },
    alerts,
    trend: { gain: trendGain, gate_pass_rate: trendGate },
    data_freshness: { generated_at: new Date().toISOString(), sample_size_hint: sampleSizeHint },
    config: {
      gain_threshold: config.gain_threshold,
      guard_tolerance: config.guard_tolerance,
      dual_sign_enabled: config.dual_sign_enabled,
    },
  };
}

module.exports = { getOverview };