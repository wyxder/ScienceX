/**
 * 影子回归中断恢复：服务重启或超时后把 running 报告置 interrupted 并保留已完成逐用例结果，
 * 杜绝「运行结束但无结论」的状态。
 */
const store = require('../lib/store');
const index = require('./index');
const { getRsiConfig } = require('./config');
const { getLogger } = require('../lib/logger');

let lastRecoverAt = 0;
const RECOVER_THROTTLE_MS = 5000;

function recoverInterrupted(force = false) {
  const now = Date.now();
  if (!force && now - lastRecoverAt < RECOVER_THROTTLE_MS) return { recovered: 0, invalid: 0 };
  lastRecoverAt = now;
  const config = getRsiConfig();
  let recovered = 0;
  let invalid = 0;

  for (const report of store.rsiShadowReports) {
    if (report.status === 'running') {
      const startedAt = new Date(report.started_at || report.created_at).getTime();
      if (Number.isFinite(startedAt) && now - startedAt > config.shadow_stale_ms) {
        report.status = 'interrupted';
        report.interrupt_reason = '服务重启或运行超时';
        report.finished_at = new Date(now).toISOString();
        report.duration_ms = now - startedAt;
        recovered += 1;
      }
    }
    // 终态完整性扫描：completed 必须有结论
    if (report.status === 'completed' && !report.conclusion) {
      report.status = 'interrupted';
      report.interrupt_reason = '结论缺失，已按中断处理';
      invalid += 1;
    }
  }

  if (recovered || invalid) {
    index.invalidate();
    try {
      getLogger().warn({ event: 'rsi_shadow_recovered', recovered, invalid }, '影子回归中断恢复');
    } catch {}
    Promise.resolve(store.persist()).catch(() => {});
  }
  return { recovered, invalid };
}

module.exports = { recoverInterrupted };