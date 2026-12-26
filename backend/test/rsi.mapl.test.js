/** V2 · A MAPL 测试：反馈信号 / 四层记忆 / 画像 / 个性化编排 / 个人评估 / 版本治理 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = path.join(os.tmpdir(), `sciencex-rsi-mapl-${process.pid}`);
process.env.SCIENCEX_DATA_DIR = testDataDir;

const store = require('../src/lib/store');
const feedback = require('../src/rsi/feedback-collector');
const memoryStore = require('../src/rsi/memory-store');
const profileBuilder = require('../src/rsi/profile-builder');
const personalEval = require('../src/rsi/personal-eval');
const composer = require('../src/rsi/personalization-composer');
const audit = require('../src/rsi/audit');

const ADMIN = { id: 'u_admin', name: '管理员', roles: ['admin'] };
const USER = { id: 'u_mapl_user', name: '测试用户', roles: ['viewer'] };
const OTHER = { id: 'u_other', name: '他人', roles: ['viewer'] };

test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

function expectReason(fn, reasonCode) {
  try {
    fn();
  } catch (error) {
    assert.equal(error.reasonCode, reasonCode, `期望 ${reasonCode}，实际 ${error.reasonCode}`);
    return error;
  }
  throw new Error(`期望抛出 ${reasonCode}，但未抛错`);
}

function seedPersonalData(userId, tag) {
  for (let i = 0; i < 10; i += 1) {
    feedback.collect({
      user_id: userId,
      task_id: `${tag}-edit-${i}`,
      scene: 'workbench',
      signal_type: 'edit',
      dedupe_key: `${tag}-edit-${i}`,
      payload: { before: '平铺初稿', after: '三段式结构 + 表格', slot_key: 'format.section_order' },
    }, ADMIN);
  }
  for (let i = 0; i < 20; i += 1) {
    feedback.collect({
      user_id: userId,
      task_id: `${tag}-adopt-${i}`,
      scene: 'workbench',
      signal_type: 'adopt',
      dedupe_key: `${tag}-adopt-${i}`,
      payload: { adopted: true },
    }, ADMIN);
  }
  memoryStore.add({
    user_id: userId, memory_type: 'semantic', slot_key: 'format.section_order',
    content: '三段式结构', evidence_level: 'E1',
  }, ADMIN);
  memoryStore.add({
    user_id: userId, memory_type: 'semantic', slot_key: 'style.citation_style',
    content: 'Nature 格式', evidence_level: 'E1',
  }, ADMIN);
}

test('反馈信号采集：edit 信号入库并按类型赋权', () => {
  const result = feedback.collect({
    user_id: USER.id, task_id: 'task-1', scene: 'workbench', signal_type: 'edit',
    payload: { before: 'a', after: 'b', slot_key: 'style.tone' },
  }, USER);
  assert.equal(result.duplicated, false);
  assert.equal(result.signal.signal_weight, 0.9);
  assert.equal(result.signal.user_id, USER.id);
});

test('反馈信号幂等：相同 dedupe_key 返回既有记录', () => {
  const payload = {
    user_id: USER.id, task_id: 'task-idem', scene: 'workbench', signal_type: 'adopt',
    dedupe_key: 'idem-key-1', payload: { adopted: true },
  };
  const first = feedback.collect(payload, USER);
  const second = feedback.collect(payload, USER);
  assert.equal(first.duplicated, false);
  assert.equal(second.duplicated, true);
  assert.equal(second.signal.id, first.signal.id);
});

test('反馈信号非法类型与跨用户写入被拒绝', () => {
  expectReason(() => feedback.collect({ user_id: USER.id, scene: 'workbench', signal_type: 'unknown' }, USER), 'PATCH_SCHEMA_INVALID');
  expectReason(() => feedback.collect({ user_id: OTHER.id, scene: 'workbench', signal_type: 'adopt' }, USER), 'ROLE_FORBIDDEN');
});

test('记忆证据等级：E1 直接生效，E3 进入待确认', () => {
  const e1 = memoryStore.add({
    user_id: USER.id, memory_type: 'semantic', slot_key: 'language', content: 'zh', evidence_level: 'E1',
  }, USER);
  const e3 = memoryStore.add({
    user_id: USER.id, memory_type: 'semantic', slot_key: 'style.tone', content: '克制', evidence_level: 'E3',
  }, USER);
  assert.equal(e1.memory.status, 'active');
  assert.equal(e3.memory.status, 'pending_confirm');
  assert.equal(e3.memory.confidence, 0.5);
});

test('记忆确认：E3 待确认记忆升级为 E1 并生效', () => {
  const pending = memoryStore.add({
    user_id: USER.id, memory_type: 'semantic', slot_key: 'style.formality', content: '正式', evidence_level: 'E4',
  }, USER);
  const confirmed = memoryStore.confirm(pending.memory.id, USER);
  assert.equal(confirmed.status, 'active');
  assert.equal(confirmed.evidence_level, 'E1');
  assert.ok(confirmed.confidence >= 0.95);
});

test('冲突消解：低证据新记忆待确认，不覆盖高证据旧记忆', () => {
  const userId = 'u_conflict_low';
  const oldMemory = memoryStore.add({
    user_id: userId, memory_type: 'semantic', slot_key: 'style.tone', content: '克制', evidence_level: 'E1',
  }, ADMIN);
  const newMemory = memoryStore.add({
    user_id: userId, memory_type: 'semantic', slot_key: 'style.tone', content: '活泼', evidence_level: 'E3',
  }, ADMIN);
  assert.equal(newMemory.memory.status, 'pending_confirm');
  assert.equal(newMemory.conflict, null);
  const old = store.rsiUserMemories.find((item) => item.id === oldMemory.memory.id);
  assert.equal(old.status, 'active');
});

test('冲突消解：同槽位新高证据记忆替代旧记忆且旧记录保留', () => {
  const userId = 'u_conflict_high';
  const oldMemory = memoryStore.add({
    user_id: userId, memory_type: 'semantic', slot_key: 'style.tone', content: '克制', evidence_level: 'E1',
  }, ADMIN);
  const newMemory = memoryStore.add({
    user_id: userId, memory_type: 'semantic', slot_key: 'style.tone', content: '亲和', evidence_level: 'E1',
  }, ADMIN);
  assert.equal(newMemory.memory.status, 'active');
  const old = store.rsiUserMemories.find((item) => item.id === oldMemory.memory.id);
  assert.equal(old.status, 'superseded');
  assert.equal(old.superseded_by, newMemory.memory.id);
});

test('记忆检索：按相关性排序并遵守 token 预算', () => {
  const userId = 'u_search_budget';
  for (let i = 0; i < 12; i += 1) {
    memoryStore.add({
      user_id: userId, memory_type: 'semantic', slot_key: `note.item${i}`,
      content: `检索预算测试记忆内容第 ${i} 条，需要包含一些用于估算 token 的中文文本。`,
      evidence_level: 'E1',
    }, ADMIN);
  }
  const result = memoryStore.search(userId, { query: '预算', max_tokens: 120 });
  assert.ok(result.used_tokens <= 120, `实际 token ${result.used_tokens}`);
  assert.ok(result.items.length > 0);
});

test('记忆衰减：半衰期后置信度低于阈值转 dormant 且不再注入', () => {
  const userId = 'u_decay';
  const added = memoryStore.add({
    user_id: userId, memory_type: 'working', slot_key: 'episode.temp',
    content: '临时偏好', evidence_level: 'E2', decay_half_life_days: 1,
  }, ADMIN);
  const memory = store.rsiUserMemories.find((item) => item.id === added.memory.id);
  memory.last_confirmed_at = new Date(Date.now() - 3 * 86400000).toISOString();
  memory.created_at = memory.last_confirmed_at;
  const decayed = memoryStore.runDecay(userId);
  assert.ok(decayed.dormant >= 1);
  assert.equal(memory.status, 'dormant');
  assert.equal(memoryStore.search(userId, {}).items.length, 0);
});

test('遗忘权：软删后检索立即移除且时延 ≤ 5 秒', () => {
  const userId = 'u_forget';
  const added = memoryStore.add({
    user_id: userId, memory_type: 'semantic', slot_key: 'note.temp', content: '待删除', evidence_level: 'E1',
  }, ADMIN);
  const removed = memoryStore.remove(added.memory.id, ADMIN);
  assert.equal(removed.status, 'deleted');
  assert.ok(removed.effective_ms <= 5000);
  assert.equal(memoryStore.search(userId, {}).items.length, 0);
  const auditEntry = store.rsiAuditLogs.find((item) => item.action === 'memory_delete' && item.resource_id === added.memory.id);
  assert.ok(auditEntry);
  assert.equal(auditEntry.detail.user_id, userId);
});

test('画像构建：记忆槽位聚合为 language / style / format / domain', () => {
  const userId = 'u_profile';
  const memories = [
    { slot_key: 'language', content: 'zh' },
    { slot_key: 'style.citation_style', content: 'Nature 格式' },
    { slot_key: 'format.output_format', content: 'markdown 表格' },
    { slot_key: 'domain.tag', content: '微表情识别' },
  ];
  for (const memory of memories) {
    memoryStore.add({ user_id: userId, memory_type: 'semantic', ...memory, evidence_level: 'E1' }, ADMIN);
  }
  const profile = profileBuilder.build(userId, ADMIN);
  assert.equal(profile.language, 'zh');
  assert.equal(profile.style_prefs.citation_style, 'Nature 格式');
  assert.equal(profile.format_prefs.output_format, 'markdown 表格');
  assert.ok(profile.domain_tags.includes('微表情识别'));
  assert.ok(profile.version >= 1);
});

test('画像修正：手动 PATCH 后版本递增且不丢已有字段', () => {
  const userId = 'u_profile_patch';
  profileBuilder.patch(userId, { style_prefs: { tone: '克制' } }, ADMIN);
  const updated = profileBuilder.patch(userId, { format_prefs: { table_preference: '三线表' } }, ADMIN);
  assert.equal(updated.style_prefs.tone, '克制');
  assert.equal(updated.format_prefs.table_preference, '三线表');
  assert.equal(updated.version, 2);
});

test('个性化编排：生成 Prompt Patch、记忆快照指纹与预算', () => {
  const userId = 'u_compose';
  seedPersonalData(userId, 'compose');
  const result = composer.compose(userId, { scene: 'workbench', query: '三段式' }, ADMIN);
  assert.ok(result.patch.system_suffix.includes('用户偏好'));
  assert.ok(result.patch.memory_ids.length >= 1);
  assert.match(result.patch.memory_snapshot_digest, /^sha256:/);
  assert.ok(result.patch.budget.used_tokens <= result.patch.budget.max_tokens);
});

test('个人评估：数据不足返回 HOLDOUT_INSUFFICIENT，不伪造通过', () => {
  const evaluation = personalEval.evaluate('u_no_data', null);
  assert.equal(evaluation.conclusion, 'failed');
  assert.ok(evaluation.blockers.includes('HOLDOUT_INSUFFICIENT'));
  assert.equal(evaluation.offline, true);
});

test('个人评估：构造充分反馈后七项检查全部通过', () => {
  const userId = 'u_eval_pass';
  seedPersonalData(userId, 'eval');
  const evaluation = personalEval.evaluate(userId, null);
  assert.equal(evaluation.conclusion, 'passed', JSON.stringify(evaluation.checks));
  assert.equal(evaluation.checks.length, 7);
  assert.ok(evaluation.checks.every((check) => check.pass));
});

test('个性化发布：缺少 opt_in 拒绝发布', () => {
  const userId = 'u_publish_no_optin';
  expectReason(() => composer.publishVersion(userId, {}, ADMIN), 'OPT_IN_REQUIRED');
});

test('个性化发布与回滚：v1 稳定、v2 激活后可回滚到 v1', () => {
  const userId = 'u_publish_rollback';
  seedPersonalData(userId, 'publish');
  const first = composer.publishVersion(userId, { opt_in: true }, ADMIN);
  assert.equal(first.version.status, 'active');
  const second = composer.publishVersion(userId, { opt_in: true }, ADMIN);
  assert.equal(second.version.status, 'active');
  const rolled = composer.rollbackVersion(second.version.id, { reason: '回滚测试' }, ADMIN);
  assert.equal(rolled.version.status, 'rolled_back');
  assert.equal(rolled.restored.id, first.version.id);
  assert.equal(rolled.restored.status, 'active');
});

test('个性化版本列表：按用户隔离', () => {
  seedPersonalData('u_list_a', 'lista');
  composer.publishVersion('u_list_a', { opt_in: true }, ADMIN);
  const listA = composer.listVersions('u_list_a', ADMIN);
  const listB = composer.listVersions('u_list_b', ADMIN);
  assert.equal(listA.items.length, 1);
  assert.equal(listB.items.length, 0);
});

test('审计覆盖：记忆写/删、画像更新、个性化发布/回滚均有只追加流水', () => {
  const actions = new Set(store.rsiAuditLogs.map((item) => item.action));
  for (const action of ['memory_write', 'memory_delete', 'profile_update', 'personalization_publish', 'personalization_rollback']) {
    assert.ok(actions.has(action), `缺少审计动作 ${action}`);
  }
});