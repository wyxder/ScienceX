/** T7.1 契约测试：R1–R29 契约已注册（入参不被静默清空）+ 审计不可删除 + OpenAPI 同源 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-contract-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;
process.env.HARNESS_EVAL_LIVE_ENABLED = 'false';

const app = require('../src/server');
const store = require('../src/lib/store');

let server;
let baseUrl;
let token;
let approverToken;

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  const login = async (email) => {
    const response = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: '123456' }),
    });
    return (await response.json()).data.token;
  };
  token = await login('demo@sciencex.cn');
  approverToken = await login('approver@sciencex.cn');
});

test.after(async () => {
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await store.flush().catch(() => {});
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

async function request(pathname, options = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${options.token || token}`,
      ...(options.headers || {}),
    },
  });
  return { response, body: await response.json() };
}

test('R1–R65 全部接口在 OpenAPI 中可见（65 个 method+path / 56 个 path 键）', async () => {
  const { body } = await request('/openapi.json');
  const rsiPaths = Object.entries(body.paths).filter(([pathKey]) => pathKey.startsWith('/api/v1/rsi'));
  const operationCount = rsiPaths.reduce((sum, [, item]) => sum + Object.keys(item).length, 0);
  assert.equal(rsiPaths.length, 56, `RSI path 键应为 56，实际 ${rsiPaths.length}`);
  assert.equal(operationCount, 65, `RSI operation 应为 65，实际 ${operationCount}`);
  for (const expected of [
    '/api/v1/rsi/samples', '/api/v1/rsi/attributions/run', '/api/v1/rsi/strategy-space',
    '/api/v1/rsi/proposals', '/api/v1/rsi/proposals/{id}/shadow-runs', '/api/v1/rsi/shadow-reports/{id}',
    '/api/v1/rsi/proposals/{id}/acceptance', '/api/v1/rsi/proposals/{id}/publish',
    '/api/v1/rsi/releases/{id}/rollback', '/api/v1/rsi/policy-versions/active',
    '/api/v1/rsi/audit', '/api/v1/rsi/audit/export', '/api/v1/rsi/audit/{id}',
    '/api/v1/rsi/overview', '/api/v1/rsi/config',
    // V2 · A MAPL
    '/api/v1/rsi/feedback/signals', '/api/v1/rsi/users/{id}/profile', '/api/v1/rsi/users/{id}/memories',
    '/api/v1/rsi/memories/{id}', '/api/v1/rsi/users/{id}/personalization/preview',
    '/api/v1/rsi/users/{id}/personalization/versions', '/api/v1/rsi/personalization/versions/{id}/rollback',
    // V2 · B PLRM
    '/api/v1/rsi/preference-pairs', '/api/v1/rsi/preference-pairs/{id}/withdraw',
    '/api/v1/rsi/reward-models/train', '/api/v1/rsi/reward-models', '/api/v1/rsi/reward-models/{id}',
    '/api/v1/rsi/adapters', '/api/v1/rsi/adapters/{id}/gray', '/api/v1/rsi/adapters/{id}/rollback',
    '/api/v1/rsi/experiments', '/api/v1/rsi/experiments/{id}',
    // V2 · C ARSE
    '/api/v1/rsi/trajectories', '/api/v1/rsi/trajectories/{id}', '/api/v1/rsi/trajectories/{id}/reflect',
    '/api/v1/rsi/skills/draft', '/api/v1/rsi/skills', '/api/v1/rsi/skills/search', '/api/v1/rsi/skills/{id}',
    '/api/v1/rsi/skills/{id}/validate', '/api/v1/rsi/skills/{id}/publish', '/api/v1/rsi/skills/{id}/rollback',
    '/api/v1/rsi/skills/{id}/deprecate', '/api/v1/rsi/skill-usages', '/api/v1/rsi/skill-usages/stats',
  ]) {
    assert.ok(body.paths[expected], `OpenAPI 缺少路径 ${expected}`);
  }
});

test('查询类入参不被契约清空：samples 分页与筛选生效', async () => {
  const { body } = await request('/rsi/samples?page=2&page_size=7&source=manual&scene=document');
  assert.equal(body.code, 0);
  assert.equal(body.data.page, 2, 'page 被清空说明契约未注册');
  assert.equal(body.data.page_size, 7, 'page_size 被清空说明契约未注册');
});

test('POST 请求体不被契约清空：采样缺 question 返回契约校验而非字段全空', async () => {
  const { response, body } = await request('/rsi/samples', {
    method: 'POST',
    body: JSON.stringify({ source: 'manual', scene: 'document' }),
  });
  assert.equal(response.status, 400);
  assert.equal(body.code, 40011);
  assert.ok(Array.isArray(body.data.details) && body.data.details.some((item) => item.field.includes('question')));
});

test('提案查询入参不被清空：status/risk 组合筛选生效', async () => {
  const { body } = await request('/rsi/proposals?status=review&risk=high&page=1&page_size=9');
  assert.equal(body.code, 0);
  assert.equal(body.data.page_size, 9);
  assert.equal(body.data.total, 0);
});

test('DELETE /rsi/audit/:id 恒 403 并写入删除尝试审计', async () => {
  const before = store.rsiAuditLogs.filter((item) => item.action === 'audit_delete_attempt').length;
  const { response, body } = await request('/rsi/audit/rsu_not_exist', { method: 'DELETE' });
  assert.equal(response.status, 403);
  assert.equal(body.code, 40009);
  assert.equal(body.data.details.reason_code, 'AUDIT_IMMUTABLE');
  const after = store.rsiAuditLogs.filter((item) => item.action === 'audit_delete_attempt').length;
  assert.equal(after, before + 1);
});

test('核心路由契约未被破坏：harness 评测接口仍可用', async () => {
  const { body } = await request('/harness/eval/suites');
  assert.equal(body.code, 0);
  assert.ok(body.data.items.some((item) => item.id === 'core'));
});

test('审批人可登录且角色正确（双签演示账号）', async () => {
  const response = await fetch(`${baseUrl}/user/profile`, {
    headers: { Authorization: `Bearer ${approverToken}` },
  });
  const body = await response.json();
  assert.equal(body.code, 0);
  assert.ok(body.data.roles.includes('approver'));
  assert.ok(!body.data.roles.includes('engineer'));
});