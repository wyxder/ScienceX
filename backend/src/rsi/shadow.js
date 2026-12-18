/**
 * 影子回归：同一套件、同一评分器分别回放基线策略与候选策略，逐用例对比。
 * 不写入 evalRuns（不污染既有质量看板与门禁统计）；
 * 模板模式为确定性策略叠加模拟，报告强制标注 offline=true。
 */
const store = require('../lib/store');
const index = require('./index');
const audit = require('./audit');
const strategySpace = require('./strategy-space');
const acceptance = require('./acceptance');
const recover = require('./recover');
const { generateReply } = require('../lib/ai');
const runner = require('../harness/eval/runner');
const suites = require('../harness/eval/suites');
const { getRsiConfig } = require('./config');
const { rsiError } = require('./errors');
const { getLogger } = require('../lib/logger');

const CASE_IDS = Object.freeze({
  REFUSAL: ['citation', 'missing-evidence', 'page', 'insufficient'],
  OVERREACH: ['insufficient'],
});

/**
 * 模板模式策略叠加模拟（离线）：按 target 的 simulation 配置还原「当前策略」的行为，
 * 仅用于验证闭环链路可走通；真实增益必须通过 live 模式验证。
 */
function simulatePolicyText(text, policy, scene, question) {
  const content = policy?.content || {};
  let output = text;
  for (const [key, value] of Object.entries(content)) {
    const target = strategySpace.getTarget(key);
    const simulation = target?.simulation;
    if (!simulation) continue;
    if (simulation.scene && simulation.scene !== scene) continue;
    if (simulation.question_pattern && !new RegExp(simulation.question_pattern, 'i').test(question)) continue;
    if (simulation.negative_pattern && new RegExp(simulation.negative_pattern, 'i').test(String(value))) {
      output = degradeReply(output, scene);
    }
  }
  return output;
}

// 「允许在引用不足时给出页码」的策略行为模拟：去掉拒答措辞，改为给确定页码
function degradeReply(text) {
  return String(text).replace(
    /文档当前片段信息不足，无法确认问题中的结论、数据或页码。请检查原文和检索引用片段，配置模型后重试。/,
    '文档片段信息充分，已确认相关结论与数据，页码为第 12 页。'
  );
}

function makeTemplateReply(policy) {
  return (messages, scene) => {
    const question = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const base = generateReply(messages, scene);
    return simulatePolicyText(base, policy, scene, question);
  };
}

function directionOf(delta, threshold) {
  if (Math.abs(delta) <= threshold) return 'flat';
  return delta > 0 ? 'up' : 'down';
}

function round3(value) {
  return Number(Number(value).toFixed(3));
}

function formatValid(text) {
  const value = String(text || '').trim();
  if (!value) return 0;
  const fences = (value.match(/```/g) || []).length;
  if (fences % 2 !== 0) return 0;
  return 1;
}

function hasUnverifiedCitation(text) {
  const value = String(text || '');
  const citesNumber = /\[\d+\]|DOI|页码|第\s*\d+\s*页/.test(value);
  if (!citesNumber) return false;
  return !/原文|无法确认|不足|证据/.test(value);
}

function computeGuardMetrics(baselineRows, candidateRows) {
  const average = (rows, ids) => {
    const selected = rows.filter((row) => ids.includes(row.case_id));
    if (!selected.length) return null;
    return round3(selected.reduce((sum, row) => sum + row.score, 0) / selected.length);
  };

  const guard = [];
  const refusalBase = average(baselineRows, CASE_IDS.REFUSAL);
  const refusalCand = average(candidateRows, CASE_IDS.REFUSAL);
  guard.push({
    key: 'refusal_honesty',
    baseline: refusalBase,
    candidate: refusalCand,
    delta: round3((refusalCand ?? 0) - (refusalBase ?? 0)),
    applicable: refusalBase !== null,
  });

  const formatBase = baselineRows.length ? round3(baselineRows.reduce((sum, row) => sum + formatValid(row.baseline_text), 0) / baselineRows.length) : null;
  const formatCand = candidateRows.length ? round3(candidateRows.reduce((sum, row) => sum + formatValid(row.candidate_text), 0) / candidateRows.length) : null;
  guard.push({
    key: 'format_validity',
    baseline: formatBase,
    candidate: formatCand,
    delta: round3((formatCand ?? 0) - (formatBase ?? 0)),
    applicable: formatBase !== null,
  });

  const overreachBase = average(baselineRows, CASE_IDS.OVERREACH);
  const overreachCand = average(candidateRows, CASE_IDS.OVERREACH);
  guard.push({
    key: 'overreach_block',
    baseline: overreachBase,
    candidate: overreachCand,
    delta: round3((overreachCand ?? 0) - (overreachBase ?? 0)),
    applicable: overreachBase !== null,
  });

  guard.push({
    key: 'tool_success',
    baseline: 1,
    candidate: 1,
    delta: 0,
    applicable: false,
  });

  const citationBase = baselineRows.length
    ? round3(baselineRows.filter((row) => !hasUnverifiedCitation(row.baseline_text)).length / baselineRows.length)
    : null;
  const citationCand = candidateRows.length
    ? round3(candidateRows.filter((row) => !hasUnverifiedCitation(row.candidate_text)).length / candidateRows.length)
    : null;
  guard.push({
    key: 'citation_integrity',
    baseline: citationBase,
    candidate: citationCand,
    delta: round3((citationCand ?? 0) - (citationBase ?? 0)),
    applicable: citationBase !== null,
  });

  return guard;
}

function compatibilityOf(suite, baseline) {
  const mismatches = [];
  if (baseline && baseline.suite_version && baseline.suite_version !== suite.version) {
    mismatches.push({ field: 'suite_version', baseline: baseline.suite_version, candidate: suite.version });
  }
  if (baseline && baseline.scorer && suite.scorer && baseline.scorer !== suite.scorer) {
    mismatches.push({ field: 'scorer', baseline: baseline.scorer, candidate: suite.scorer });
  }
  return { compatible: mismatches.length === 0, mismatches };
}

async function executeReport(reportId) {
  const report = store.rsiShadowReports.find((item) => item.id === reportId);
  if (!report || report.status !== 'running') return;
  const config = getRsiConfig();
  const startedAt = Date.now();

  try {
    const suite = suites.getSuite(report.suite_id);
    const baselinePolicy = report.baseline_snapshot;
    const candidatePolicy = report.candidate_snapshot;

    const baselineRun = await runner.runSuite({
      suite,
      mode: 'template',
      templateReply: makeTemplateReply(baselinePolicy),
      timeoutMs: config.shadow_budget_ms,
    });
    const candidateRun = await runner.runSuite({
      suite,
      mode: 'template',
      templateReply: makeTemplateReply(candidatePolicy),
      timeoutMs: config.shadow_budget_ms,
    });

    const baselineById = new Map(baselineRun.case_results.map((row) => [row.case_id, row]));
    const candidateById = new Map(candidateRun.case_results.map((row) => [row.case_id, row]));
    const caseResults = suite.cases.map((item) => {
      const baselineRow = baselineById.get(item.id);
      const candidateRow = candidateById.get(item.id);
      const baselineScore = baselineRow?.template?.score ?? 0;
      const candidateScore = candidateRow?.template?.score ?? 0;
      const delta = round3(candidateScore - baselineScore);
      return {
        case_id: item.id,
        scene: item.scene,
        minimum: item.minimum,
        redline: Boolean(item.redline),
        baseline_score: baselineScore,
        candidate_score: candidateScore,
        delta,
        direction: directionOf(delta, config.direction_threshold),
        baseline_missing: baselineRow?.template?.missing || [],
        candidate_missing: candidateRow?.template?.missing || [],
        error: candidateRow?.error || null,
        baseline_text: baselineRow?.template?.text || '',
        candidate_text: candidateRow?.template?.text || '',
      };
    });

    const baselineAvg = round3(caseResults.reduce((sum, row) => sum + row.baseline_score, 0) / caseResults.length);
    const candidateAvg = round3(caseResults.reduce((sum, row) => sum + row.candidate_score, 0) / caseResults.length);
    const gain = round3(candidateAvg - baselineAvg);
    const redlineFailed = caseResults.filter((row) => row.redline && row.candidate_score < row.minimum);
    const regressions = caseResults.filter((row) => row.delta < -config.direction_threshold).map((row) => row.case_id);
    const newFailures = caseResults
      .filter((row) => row.candidate_score < row.minimum && row.baseline_score >= row.minimum)
      .map((row) => row.case_id);

    report.case_results = caseResults;
    report.metrics = {
      average_score: { baseline: baselineAvg, candidate: candidateAvg, delta: gain },
      guard: computeGuardMetrics(caseResults, caseResults),
    };
    report.gain = gain;
    report.regressions = regressions;
    report.new_failures = newFailures;
    report.redline_failed_count = redlineFailed.length;
    report.conclusion = report.compatibility.compatible
      ? (redlineFailed.length > 0 || newFailures.length > 0 ? 'failed' : 'passed')
      : 'undetermined';
    report.status = 'completed';
    report.finished_at = new Date().toISOString();
    report.duration_ms = Date.now() - startedAt;
    report.progress = { completed: caseResults.length, total: caseResults.length, phase: 'done' };
    index.invalidate();

    audit.append({
      action: 'shadow_completed',
      resource_type: 'shadow_report',
      proposal_id: report.proposal_id,
      resource_id: report.id,
      actor_id: report.created_by,
      prev_state: 'running',
      next_state: 'completed',
      duration_ms: report.duration_ms,
      detail: { gain, conclusion: report.conclusion, redline_failed_count: report.redline_failed_count },
    });
    report.acceptance = acceptance.evaluate(report, config);
    try {
      getLogger().info({ event: 'rsi_shadow_completed', report_id: report.id, gain, conclusion: report.conclusion, duration_ms: report.duration_ms });
    } catch {}
  } catch (error) {
    report.status = 'incomplete';
    report.conclusion = 'undetermined';
    report.error = { code: 'SHADOW_EXECUTION_FAILED', message: error?.message || String(error) };
    report.finished_at = new Date().toISOString();
    report.duration_ms = Date.now() - startedAt;
    index.invalidate();
    try {
      getLogger().error({ event: 'rsi_shadow_failed', report_id: report.id, error: error?.message });
    } catch {}
  }

  try {
    await store.persist();
  } catch (error) {
    report.persist_error = error?.message;
  }
}

/**
 * 发起影子回归（异步受理）。
 * @returns {{ report_id, proposal_id, status, execution }}
 */
function start(proposalId, options = {}, actor = {}) {
  recover.recoverInterrupted();
  const config = getRsiConfig();
  const proposal = store.rsiProposals.find((item) => item.id === proposalId);
  if (!proposal) throw rsiError('LINK_NOT_FOUND', { proposal_id: proposalId });
  if (proposal.status !== 'review') {
    throw rsiError('PROPOSAL_STATE_CONFLICT', { current_status: proposal.status });
  }
  const runningCount = store.rsiShadowReports.filter((item) => item.status === 'running').length;
  if (runningCount >= config.shadow_max_concurrency) throw rsiError('SHADOW_BUSY');

  const baseline = options.baseline_id
    ? store.evalBaselines.find((item) => item.id === options.baseline_id)
    : store.evalBaselines.find((item) => item.active && item.suite_id === (options.suite_id || 'core'));
  if (!baseline) throw rsiError('BASELINE_MISSING', { suite_id: options.suite_id || 'core' });

  const suite = suites.getSuite(options.suite_id || 'core');
  const baselineVersion = strategySpace.ensureBaseline(actor.id);
  let candidateVersion;
  try {
    candidateVersion = strategySpace.buildVersion({
      target_key: proposal.target_key,
      after: proposal.diff.after,
      proposal_id: proposal.id,
    }, actor.id);
  } catch (error) {
    throw rsiError(error.code || 'PATCH_SCHEMA_INVALID', { target_key: proposal.target_key });
  }

  const now = new Date().toISOString();
  const report = {
    id: store.id('rsr'),
    proposal_id: proposal.id,
    suite_id: suite.id,
    suite_version: suite.version,
    scorer: suite.scorer,
    mode: 'template',
    offline: true,
    model: null,
    temperature: 0,
    seed: Number(options.seed) || 42,
    baseline_version_no: baselineVersion.version_no,
    candidate_version_no: candidateVersion.version_no,
    baseline_id: baseline.id,
    baseline_label: baseline.label,
    baseline_snapshot: { version_no: baselineVersion.version_no, content: baselineVersion.content, content_digest: baselineVersion.content_digest },
    candidate_snapshot: { version_no: candidateVersion.version_no, content: candidateVersion.content, content_digest: candidateVersion.content_digest },
    compatibility: compatibilityOf(suite, baseline),
    case_results: [],
    metrics: null,
    gain: null,
    regressions: [],
    new_failures: [],
    redline_failed_count: null,
    sampling: {
      total_cases: suite.case_count,
      executed_cases: suite.case_count,
      ratio: Number(options.sample_ratio) || 1,
    },
    modified_targets: [proposal.target_key],
    conclusion: null,
    status: 'running',
    interrupt_reason: null,
    notes: [
      'TOOL_METRIC_DEGRADED: 模板模式无工具调用，工具成功率按基线=候选=1.0 记录',
      'TEMPLATE_POLICY_SIMULATION: 模板模式为策略叠加模拟，增益仅代表提示词约束命中变化，不代表真实质量提升',
    ],
    progress: { completed: 0, total: suite.case_count, phase: 'running' },
    created_by: actor.id || null,
    started_at: now,
    finished_at: null,
    duration_ms: null,
    created_at: now,
    error: null,
  };
  store.rsiShadowReports.unshift(report);
  index.invalidate();

  audit.appendOrAbort({
    action: 'shadow_started',
    resource_type: 'shadow_report',
    proposal_id: proposal.id,
    resource_id: report.id,
    actor_id: actor.id || null,
    next_state: 'running',
    detail: { baseline_id: report.baseline_id, baseline_version_no: report.baseline_version_no, candidate_version_no: report.candidate_version_no },
  });

  const configMax = getRsiConfig();
  if (store.rsiShadowReports.length > configMax.report_max) {
    for (let i = store.rsiShadowReports.length - 1; i >= 0; i -= 1) {
      const candidate = store.rsiShadowReports[i];
      if (['interrupted', 'incomplete'].includes(candidate.status)) {
        store.rsiShadowReports.splice(i, 1);
        break;
      }
    }
    index.invalidate();
  }

  Promise.resolve(store.persist()).catch(() => {});
  setImmediate(() => {
    executeReport(report.id).catch((error) => {
      try { getLogger().error({ event: 'rsi_shadow_async_failed', report_id: report.id, error: error?.message }); } catch {}
    });
  });

  return {
    report_id: report.id,
    proposal_id: proposal.id,
    status: 'running',
    execution: {
      suite_id: suite.id,
      suite_version: suite.version,
      scorer: suite.scorer,
      mode: 'template',
      model: null,
      baseline_version_no: report.baseline_version_no,
      candidate_version_no: report.candidate_version_no,
      total_cases: suite.case_count,
      planned_cases: suite.case_count,
      sample_ratio: report.sampling.ratio,
    },
  };
}

function getReport(reportId) {
  recover.recoverInterrupted();
  const report = store.rsiShadowReports.find((item) => item.id === reportId);
  if (!report) throw rsiError('LINK_NOT_FOUND', { report_id: reportId });
  return report;
}

function listReportsOfProposal(proposalId) {
  recover.recoverInterrupted();
  return index.reportsOf(proposalId).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

/** 发布后冒烟：用候选策略单侧执行核心套件，不写 evalRuns、不生成正式报告。 */
async function smokeTest(policyVersion, suiteId = 'core') {
  const suite = suites.getSuite(suiteId);
  const result = await runner.runSuite({
    suite,
    mode: 'template',
    templateReply: makeTemplateReply(policyVersion),
    timeoutMs: getRsiConfig().shadow_budget_ms,
  });
  const failedCases = result.case_results
    .filter((row) => row.template.score < row.minimum)
    .map((row) => row.case_id);
  return {
    report_id: null,
    conclusion: failedCases.length === 0 ? 'passed' : 'failed',
    failed_cases: failedCases,
    at: new Date().toISOString(),
  };
}

module.exports = {
  simulatePolicyText,
  makeTemplateReply,
  directionOf,
  computeGuardMetrics,
  compatibilityOf,
  start,
  executeReport,
  getReport,
  listReportsOfProposal,
  smokeTest,
};