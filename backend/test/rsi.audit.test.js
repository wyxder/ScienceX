/** T0.4 审计测试：只追加 / 4 维过滤 / 导出上限 / 结构化日志字段 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-audit-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;
process.env.RSI_AUDIT_EXPORT_MAX = '100';

const store = require('../src/lib/store');
const audit = require('../src/rsi/audit');

test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

test('审计模块不暴露 update / remove 可变 API', () => {
  assert.equal(audit.update, undefined);
  assert.equal(audit.remove, undefined);
  assert.equal(audit.assertAppendOnly(), true);
});

test('append 写入只追加记录并补全固定字段', () => {
  const record = audit.append({
    action: 'proposal_create',
    proposal_id: 'rsp_audit_1',
    actor_id: 'u1',
    prev_state: null,
    next_state: 'draft',
    reason: '测试',
    request_id: 'req_test',
    duration_ms: 12,
  });
  assert.match(record.id, /^rsu_/);
  assert.equal(record.proposal_id, 'rsp_audit_1');
  assert.equal(record.resource_type, 'proposal');
  assert.equal(record.resource_id, 'rsp_audit_1');
  assert.equal(record.prev_state, null);
  assert.equal(record.next_state, 'draft');
  assert.ok(record.at);
});

test('4 维过滤（提案 / 操作人 / 动作 / 时间）生效且时间倒序', () => {
  audit.append({ action: 'publish', proposal_id: 'rsp_audit_2', actor_id: 'u2' });
  audit.append({ action: 'rollback', proposal_id: 'rsp_audit_2', actor_id: 'u2' });
  audit.append({ action: 'publish', proposal_id: 'rsp_audit_3', actor_id: 'u1' });

  const byProposal = audit.query({ proposal_id: 'rsp_audit_2' });
  assert.equal(byProposal.total, 2);
  const byActor = audit.query({ actor_id: 'u2' });
  assert.equal(byActor.total, 2);
  const byAction = audit.query({ action: 'publish' });
  assert.equal(byAction.total, 2);
  const byRange = audit.query({ from: '2000-01-01T00:00:00.000Z', to: '2999-01-01T00:00:00.000Z' });
  assert.equal(byRange.total, store.rsiAuditLogs.length);
  const none = audit.query({ from: '2999-01-02T00:00:00.000Z' });
  assert.equal(none.total, 0);
  assert.ok(new Date(byProposal.items[0].at).getTime() >= new Date(byProposal.items[1].at).getTime());
});

test('导出上限生效并回传截断标记', () => {
  for (let index = 0; index < 120; index += 1) {
    audit.append({ action: 'proposal_create', proposal_id: `rsp_bulk_${index}`, actor_id: 'u1' });
  }
  const result = audit.exportEntries({});
  assert.equal(result.items.length, 100, '导出上限 RSI_AUDIT_EXPORT_MAX=100');
  assert.equal(result.truncated, true);
  assert.ok(result.total >= result.items.length);
});

test('查询分页生效', () => {
  const page1 = audit.query({ page: 1, page_size: 2 });
  const page2 = audit.query({ page: 2, page_size: 2 });
  assert.equal(page1.items.length, 2);
  assert.notEqual(page1.items[0].id, page2.items[0]?.id);
  assert.equal(page1.page_size, 2);
});

test('logStateChange 固定字段集合可调用（不抛错）', () => {
  assert.doesNotThrow(() => audit.logStateChange({
    event: 'rsi_test_event',
    resource_type: 'proposal',
    resource_id: 'rsp_audit_1',
    actor: 'u1',
    prev_state: 'draft',
    next_state: 'review',
    duration_ms: 5,
  }));
});

test('append 缺少 action 时抛错（避免无动作审计）', () => {
  assert.throws(() => audit.append({ actor_id: 'u1' }), /必须包含 action/);
});