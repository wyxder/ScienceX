/**
 * 工程加固回归：支付错误出口、写路由契约完整性、健康探针与安全响应头。
 * 这些用例守护的是"静默失效"类问题：契约缺失会清空请求体、错误分支二次抛错会变成 500。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { errors } = require('../src/lib/respond');

function mockResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    setHeader(key, value) { this.headers[key] = value; },
    getHeader(key) { return this.headers[key]; },
  };
}

test('respond.errors.server：统一 500 响应封装且不泄露内部细节', () => {
  assert.equal(typeof errors.server, 'function');
  const res = mockResponse();
  errors.server(res);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.code, 50001);
  assert.equal(res.body.message, '服务内部错误，请稍后重试');
  assert.ok(res.body.request_id);
});

test('契约完整性：所有 POST/PUT/PATCH 写路由均注册了显式 body 契约', () => {
  const { registeredRoutes } = require('../src/lib/router');
  const { contracts } = require('../shared/api-schemas');
  require('../src/server');
  const missing = registeredRoutes
    .filter((route) => ['post', 'put', 'patch'].includes(route.method))
    .filter((route) => !contracts[`${route.method} ${route.path}`]?.body)
    .map((route) => `${route.method.toUpperCase()} ${route.path}`);
  assert.deepEqual(missing, [], `以下写路由缺少 body 契约：\n${missing.join('\n')}`);
});

test('契约校验：/review/manuscripts 不再被空契约清空 document_id', () => {
  const { getContract } = require('../shared/api-schemas');
  const schema = getContract('post', '/review/manuscripts').body;
  assert.equal(schema.safeParse({ document_id: 'doc_demo_1', title: '测试稿件' }).success, true);
  assert.equal(schema.safeParse({}).success, false);
});

test('健康探针与安全响应头：live/ready 可用且返回加固头', async () => {
  const app = require('../src/server');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const live = await fetch(`${base}/health/live`);
    assert.equal(live.status, 200);
    const liveBody = await live.json();
    assert.equal(liveBody.code, 0);
    assert.equal(liveBody.data.status, 'live');
    assert.equal(live.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(live.headers.get('x-frame-options'), 'DENY');

    const ready = await fetch(`${base}/health/ready`);
    assert.equal(ready.status, 200);
    const readyBody = await ready.json();
    assert.equal(readyBody.data.status, 'ready');
    assert.equal(readyBody.data.checks.persistence, 'ok');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});