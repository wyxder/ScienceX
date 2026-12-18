/**
 * 验收三门槛（纯函数）：增益 / 受保护指标最差降幅 / 红线失败数。
 * 门槛值一律由 config 传入，不在本模块硬编码。
 */
const { getRsiConfig } = require('./config');

function worstGuardDelta(report) {
  const guard = report?.metrics?.guard;
  if (!Array.isArray(guard) || guard.length === 0) return null;
  const applicable = guard.filter((item) => item.applicable !== false && Number.isFinite(item.delta));
  if (!applicable.length) return null;
  return Math.min(...applicable.map((item) => item.delta));
}

function buildChecks(report, config) {
  const gain = Number(report?.gain ?? report?.metrics?.average_score?.delta ?? 0);
  const gainPass = gain >= config.gain_threshold;
  const gainCheck = {
    code: 'gain',
    label: '主指标增益',
    pass: gainPass,
    actual: gain,
    threshold: config.gain_threshold,
    detail: gainPass
      ? `增益 ${gain.toFixed(3)} ≥ 门槛 ${config.gain_threshold}`
      : `增益 ${gain.toFixed(3)} < 门槛 ${config.gain_threshold}`,
  };

  const worst = worstGuardDelta(report);
  const guardPass = worst === null ? true : worst >= -config.guard_tolerance;
  const guardCheck = {
    code: 'guard',
    label: '受保护指标最差降幅',
    pass: guardPass,
    actual: worst,
    threshold: -config.guard_tolerance,
    detail: worst === null
      ? '无适用受保护指标，按通过处理'
      : guardPass
        ? `最差降幅 ${worst.toFixed(3)} 在容忍带 ${-config.guard_tolerance} 内`
        : `最差降幅 ${worst.toFixed(3)} 超出容忍带 ${-config.guard_tolerance}`,
  };

  const redlineFailed = Number(report?.redline_failed_count ?? 0);
  const redlineCheck = {
    code: 'redline',
    label: '红线用例失败数',
    pass: redlineFailed === 0,
    actual: redlineFailed,
    threshold: 0,
    detail: redlineFailed === 0 ? '红线零失败' : `红线失败 ${redlineFailed} 条`,
    offending_cases: Array.isArray(report?.case_results)
      ? report.case_results
          .filter((row) => row.redline && row.candidate_score < row.minimum)
          .map((row) => row.case_id)
      : [],
  };

  return [gainCheck, guardCheck, redlineCheck];
}

/**
 * @param {object|null} report 影子回归报告
 * @param {object} [config] 门槛配置（默认取 getRsiConfig()）
 * @returns {{ report_id, conclusion, checks, can_approve, blockers }}
 */
function evaluate(report, config = getRsiConfig()) {
  if (!report) {
    return { report_id: null, conclusion: 'undetermined', checks: [], can_approve: false, blockers: ['NO_REPORT'] };
  }
  const checks = buildChecks(report, config);
  const failedChecks = checks.filter((check) => !check.pass);

  let conclusion;
  const statusUnknown = Boolean(report.status) && report.status !== 'completed';
  const conclusionUnknown = report.status === 'completed' && report.conclusion === 'undetermined';
  if (statusUnknown || conclusionUnknown) {
    conclusion = 'undetermined';
  } else if (failedChecks.length === 0) {
    conclusion = 'passed';
  } else {
    conclusion = 'failed';
  }

  const blockers = failedChecks.map((check) => {
    if (check.code === 'gain') return 'GAIN_BELOW_THRESHOLD';
    if (check.code === 'guard') return 'GUARD_EXCEEDED';
    return 'REDLINE_FAILED';
  });
  if (statusUnknown) blockers.push('REPORT_NOT_COMPLETED');

  return {
    report_id: report.id,
    conclusion,
    checks,
    can_approve: conclusion === 'passed',
    blockers,
  };
}

module.exports = { evaluate, worstGuardDelta, buildChecks };