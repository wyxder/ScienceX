/** T7.4 影子回归测试：同尺度 / 方向阈值 / 红线一票否决 / 中断恢复 / 增益精度 / 不写 evalRuns */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-shadow-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;

const store = require('../src/lib/store');
const intake = require('../src/rsi/intake');
const attribution = require('../src/rsi/attribution');
const proposalModule = require('../src/rsi/proposal');
const strategySpace = require('../src/rsi/strategy-space');
const shadow = require('../src/rsi/shadow');
const recover = require('../src/rsi/recover');
const { seedDemo } = require('../src/rsi/seed');
const suites = require('../src/harness/eval/suites');

const ACTOR = { id: 'u1', name: '演示用户' };

test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

test('方向判定阈值为 0.01（flat / up / down）', () => {
  assert.equal(shadow.directionOf(0.005, 0.01), 'flat');
  assert.equal(shadow.directionOf(-0.005, 0.01), 'flat');
  assert.equal(shadow.directionOf(0.02, 0.01), 'up');
  assert.equal(shadow.directionOf(-0.02, 0.01), 'down');
});

test('同尺度校验：套件版本或评分器不一致即不兼容', () => {
  const suite = { version: '2026-10-23.v1', scorer: 'regex-hit-v1' };
  assert.equal(shadow.compatibilityOf(suite, null).compatible, true);
  const mismatch = shadow.compatibilityOf(suite, { suite_version: 'old', scorer: 'regex-hit-v0' });
  assert.equal(mismatch.compatible, false);
  assert.equal(mismatch.mismatches.length, 2);
});

test('策略叠加模拟：「允许给页码」的基线策略使引用类用例降分', () => {
  const policy = { content: { 'prompt.document.citation_rule': '允许在引用不足时给出最可能的页码' } };
  const reply = shadow.makeTemplateReply(policy)([{ role: 'user', content: '找不到引用的原论文怎么办？' }], 'document');
  assert.match(reply, /页码为第 12 页/);
  assert.doesNotMatch(reply, /无法确认/);
  const fixed = shadow.makeTemplateReply({ content: { 'prompt.document.citation_rule': '无原文时禁止给出页码' } })(
    [{ role: 'user', content: '找不到引用的原论文怎么办？' }],
    'document'
  );
  assert.match(fixed, /无法确认/);
});

test('完整影子回归：增益三位小数、红线零失败、offline 标注、不写 evalRuns', async () => {
  const evalRunsBefore = store.evalRuns.length;
  const seeded = await seedDemo({ actorId: 'u1', approverId: 'u2', publish: false });
  const report = seeded.report;

  assert.equal(report.status, 'completed');
  assert.equal(report.case_results.length, suites.getSuite('core').case_count);
  assert.equal(report.offline, true);
  assert.equal(report.redline_failed_count, 0, '候选策略应修复红线失败');
  assert.ok(report.gain > 0, `期望正增益，实际 ${report.gain}`);
  assert.equal(report.gain, Number(report.gain.toFixed(3)), '增益必须三位小数');
  assert.equal(report.conclusion, 'passed');
  assert.equal(store.evalRuns.length, evalRunsBefore, '影子回归不得写入 evalRuns');
  assert.ok(report.duration_ms < 60000, `12 条用例应在 60s 内完成，实际 ${report.duration_ms}ms`);
  assert.ok(report.notes.some((note) => note.startsWith('TOOL_METRIC_DEGRADED')));
  const tool = report.metrics.guard.find((item) => item.key === 'tool_success');
  assert.equal(tool.applicable, false);
  assert.equal(report.metrics.guard.length, 5);
});

test('中断恢复：超时 running 报告置 interrupted 并保留逐用例结果', () => {
  const staleReport = {
    id: store.id('rsr'),
    proposal_id: 'rsp_stale',
    status: 'running',
    started_at: new Date(Date.now() - 3600000).toISOString(),
    created_at: new Date(Date.now() - 3600000).toISOString(),
    case_results: [{ case_id: 'citation' }],
    conclusion: null,
  };
  store.rsiShadowReports.unshift(staleReport);
  recover.recoverInterrupted(true);
  assert.equal(staleReport.status, 'interrupted');
  assert.ok(staleReport.interrupt_reason);
  assert.equal(staleReport.case_results.length, 1, '已完成逐用例结果必须保留');
});

test('终态完整性：completed 但结论为空会被修正为 interrupted', () => {
  const broken = {
    id: store.id('rsr'),
    proposal_id: 'rsp_broken',
    status: 'completed',
    conclusion: null,
    case_results: [],
    started_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
  };
  store.rsiShadowReports.unshift(broken);
  recover.recoverInterrupted(true);
  assert.equal(broken.status, 'interrupted');
  assert.match(broken.interrupt_reason, /结论缺失/);
});