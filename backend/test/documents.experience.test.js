/**
 * 论文阅读体验回归：默认不返回演示分析结果；论文 Agent 在无模型密钥时仍能回答任意问题。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

async function withApp(fn) {
  const app = require('../src/server');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(base);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function login(base) {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'demo@sciencex.cn', password: '123456' }),
  });
  const json = await res.json();
  assert.equal(json.code, 0);
  return json.data.token;
}

function collectSSEText(raw) {
  const text = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    try {
      const payload = JSON.parse(line.slice(5).trim());
      if (typeof payload.text === 'string') text.push(payload.text);
    } catch { /* 忽略非 JSON 事件 */ }
  }
  return text.join('');
}

test('文档详情：无 analysis_meta 时仍返回内置示例 mindmap/seven_summary（首屏直接展示）', async () => {
  const store = require('../src/lib/store');
  const doc = store.documents.find((item) => item.id === 'd1');
  assert.ok(doc && doc.mindmap && doc.seven_summary, '测试前置：演示文档应自带示例字段');
  const backup = { analysis_meta: doc.analysis_meta, mindmap: doc.mindmap, seven_summary: doc.seven_summary };
  delete doc.analysis_meta;
  try {
    await withApp(async (base) => {
      const token = await login(base);
      const res = await fetch(`${base}/api/v1/documents/d1`, { headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json();
      assert.equal(json.code, 0);
      assert.ok(json.data.mindmap?.title, '应返回示例思维导图');
      assert.equal(json.data.seven_summary?.length, 7);
      assert.equal(json.data.analysis_meta, undefined);
    });
  } finally {
    Object.assign(doc, backup);
  }
});

test('论文 Agent：无模型密钥时对任意问题返回本地抽取回答', async () => {
  await withApp(async (base) => {
    const token = await login(base);
    const res = await fetch(`${base}/api/v1/documents/d1/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messages: [{ role: 'user', content: '你好，请介绍一下你自己' }] }),
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.match(raw, /event: start/);
    const full = collectSSEText(raw);
    assert.match(full, /本地抽取模式/);
    assert.ok(full.length > 40, '任意问题都应得到非空回答');
  });
});