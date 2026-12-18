/** T7.2 归因测试：规则优先 / 无模型降级 / 证据不可定位 / 低置信度 / 后两类不可提案 / 去重幂等 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-attribution-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;

const store = require('../src/lib/store');
const gateway = require('../src/lib/model-gateway');
const intake = require('../src/rsi/intake');
const attribution = require('../src/rsi/attribution');
const rules = require('../src/rsi/rules');
const prompts = require('../src/rsi/prompts');

const ACTOR = { id: 'u1', name: '演示用户' };
const originalComplete = gateway.complete;

test.after(() => {
  gateway.complete = originalComplete;
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

function collectSample(signals, question, summary) {
  return intake.collect({
    source: 'manual',
    scene: 'document',
    question,
    actual_summary: summary,
    failure_signals: signals,
    content_level: 'summary',
  }, ACTOR).sample;
}

test('规则命中不产生模型调用（规则优先）', async () => {
  let calls = 0;
  gateway.complete = async () => {
    calls += 1;
    return { text: '{}', model: 'stub' };
  };
  const sample = collectSample(['citation_missing'], '引用无法定位怎么办？', '回答给出了页码 12，但无法在原文定位。');
  const batch = await attribution.runBatch([sample.id], ACTOR);
  assert.equal(batch.items.length, 1);
  assert.equal(batch.items[0].method, 'rule');
  assert.equal(batch.items[0].category, 'prompt_instruction_ambiguous');
  assert.equal(calls, 0, '规则命中不得调用模型');
});

test('无模型密钥时未命中样本保持待归因并标记 offline', async () => {
  gateway.complete = async () => null; // 模拟无密钥
  const sample = collectSample([], '一个普通的失败问题', '结果不符合预期。');
  const batch = await attribution.runBatch([sample.id], ACTOR);
  assert.equal(batch.offline, true);
  assert.equal(batch.items.length, 0);
  assert.ok(batch.skipped.some((item) => item.sample_id === sample.id && item.reason === 'MODEL_UNAVAILABLE'));
  assert.equal(store.rsiAttributions.filter((item) => item.sample_id === sample.id).length, 0);
});

test('模型证据无法定位时落 pending 并返回 EVIDENCE_NOT_FOUND', async () => {
  gateway.complete = async () => ({
    text: JSON.stringify({
      category: 'prompt_instruction_ambiguous',
      confidence: 0.9,
      evidence: [{ quote: '这段证据不存在于样本原文', located_in: 'actual_summary' }],
      suggestion: '',
    }),
    model: 'stub',
  });
  const sample = collectSample([], '证据定位测试问题的原文', '样本原文很短。');
  const batch = await attribution.runBatch([sample.id], ACTOR);
  assert.equal(batch.items.length, 0);
  assert.ok(batch.skipped.some((item) => item.sample_id === sample.id && item.reason === 'EVIDENCE_NOT_FOUND'));
  assert.equal(store.rsiAttributions.filter((item) => item.sample_id === sample.id).length, 0);
});

test('模型低置信度 → pending_confirm 且不可提案', async () => {
  gateway.complete = async () => ({
    text: JSON.stringify({ category: 'retrieval_recall_insufficient', confidence: 0.4, evidence: [], suggestion: '' }),
    model: 'stub',
  });
  const sample = collectSample([], '低置信度测试问题', '样本原文可被引用。');
  const batch = await attribution.runBatch([sample.id], ACTOR);
  assert.equal(batch.items.length, 1);
  assert.equal(batch.items[0].status, 'pending_confirm');
  const record = store.rsiAttributions.find((item) => item.sample_id === sample.id);
  assert.equal(record.proposable, false);
});

test('模型非法结构重试后降级为规则兜底并标记 degraded', async () => {
  let calls = 0;
  gateway.complete = async () => {
    calls += 1;
    return { text: '这不是 JSON', model: 'stub' };
  };
  const sample = collectSample([], '结构非法测试问题', '原文内容。');
  const batch = await attribution.runBatch([sample.id], ACTOR);
  assert.equal(calls, 2, '非法结构应重试 1 次');
  assert.equal(batch.items.length, 1);
  assert.equal(batch.items[0].degraded, true);
  assert.equal(batch.items[0].method, 'rule');
  assert.equal(batch.items[0].status, 'pending_confirm');
});

test('数据质量 / 评测口径两类不可提案（规则直出）', () => {
  const dataQuality = rules.matchRule({ signals: ['content_corrupted'], actual_summary: '内容损坏' });
  assert.equal(dataQuality.root_cause_category, 'data_quality');
  assert.equal(dataQuality.proposable, false);
  const rubric = rules.matchRule({ signals: ['rubric_conflict'], actual_summary: '评分点冲突' });
  assert.equal(rubric.root_cause_category, 'eval_rubric_mismatch');
  assert.equal(rubric.proposable, false);
});

test('未命中任何信号的规则返回 null', () => {
  assert.equal(rules.matchRule({ signals: [] }), null);
  assert.equal(rules.matchRule({ signals: ['unknown_signal'] }), null);
});

test('提示词解析：合法 JSON 成功、非法结构失败、密钥脱敏', () => {
  const ok = prompts.parseAttribution('```json\n{"category":"tool_param_error","confidence":0.8,"evidence":[{"quote":"x"}],"suggestion":""}\n```');
  assert.equal(ok.success, true);
  assert.equal(ok.data.category, 'tool_param_error');
  const bad = prompts.parseAttribution('{"category":"not_a_category"}');
  assert.equal(bad.success, false);
  assert.ok(!prompts.redactSecrets('api_key=sk-abcdef1234567890').includes('sk-abcdef'));
});

test('样本重复采集幂等（不新增记录）', () => {
  const payload = {
    source: 'manual',
    scene: 'workbench',
    question: '重复采集幂等测试问题',
    actual_summary: '同一个载荷应只入库一次。',
    content_level: 'summary',
  };
  const first = intake.collect(payload, ACTOR);
  const second = intake.collect(payload, ACTOR);
  assert.equal(first.duplicated, false);
  assert.equal(second.duplicated, true);
  assert.equal(first.sample.id, second.sample.id);
});