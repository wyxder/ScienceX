/**
 * 组会 PPT 生成器回归：10 套模板、真实 .pptx 输出、下载路径解析。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const deck = require('../src/lib/deck');

test('PPT 模板库：10 套学术模板', () => {
  assert.equal(deck.TEMPLATES.length, 10);
  assert.equal(new Set(deck.TEMPLATES.map((item) => item.id)).size, 10);
});

test('PPT 生成：输出真实 zip 格式的 .pptx 并可被下载路由解析', async () => {
  const result = await deck.buildDeck({ source: '组会功能验收', template: 'academic-blue', userId: 'u1' });
  try {
    assert.equal(result.pages, 12);
    assert.equal(result.template, 'academic-blue');
    assert.match(result.download_url, new RegExp(`/api/v1/decks/${result.id}/download`));
    const file = deck.resolveDeckFile(result.id);
    assert.ok(file && fs.existsSync(file), '生成文件应存在');
    assert.equal(fs.readFileSync(file).subarray(0, 2).toString('latin1'), 'PK', '.pptx 应为 zip 容器');
  } finally {
    const file = deck.resolveDeckFile(result.id);
    if (file) fs.unlinkSync(file);
  }
});