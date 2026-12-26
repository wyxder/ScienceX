/**
 * A · MAPL 个性化编排与用户级版本。
 * compose：按任务检索 Top-K 记忆 → 排序压缩 → 生成个性化 Prompt Patch；
 * preview：返回补丁 + 个人评估；
 * publish/rollback：用户级策略版本激活与回滚（完整复用 V1 审批、回滚、审计口径）。
 */
const store = require('../lib/store');
const audit = require('./audit');
const memoryStore = require('./memory-store');
const profileBuilder = require('./profile-builder');
const personalEval = require('./personal-eval');
const { rsiError } = require('./errors');
const { assertSelfOrAdmin } = require('./access');
const { getLogger } = require('../lib/logger');

const VERSION_CAPACITY = 500;

function normalizeUser(actor, userId) {
  const target = String(userId || actor.id || '').trim();
  assertSelfOrAdmin(actor, target);
  return target;
}

function compose(userId, options = {}, actor = {}) {
  const target = normalizeUser(actor, userId);
  let profile = profileBuilder.get(target, actor);
  if (!profile.id) profile = profileBuilder.build(target, actor);
  const memories = memoryStore.search(target, {
    query: options.query || options.task || '',
    max_tokens: options.max_tokens || 1000,
    limit: options.limit || 12,
  });
  const prefs = profileBuilder.promptPreferences(profile);
  const memoryLines = memories.items.map((item, index) =>
    `${index + 1}. [${item.memory_type}/${item.evidence_level}] ${item.injected_text}`
  );
  const systemSuffix = [
    prefs.length ? `【用户偏好】${prefs.join('；')}` : '【用户偏好】暂无已确认偏好',
    memoryLines.length ? `【相关记忆】\n${memoryLines.join('\n')}` : '【相关记忆】暂无',
  ].join('\n');
  const patch = {
    scope: {
      user_id: target,
      scenes: options.scene ? [options.scene] : ['workbench', 'document', 'review'],
      target_keys: ['prompt.personalization'],
    },
    system_suffix: systemSuffix.slice(0, 8000),
    preferences: {
      language: profile.language,
      style_prefs: profile.style_prefs,
      format_prefs: profile.format_prefs,
      domain_tags: profile.domain_tags,
    },
    memory_ids: memories.items.map((item) => item.id),
    memory_snapshot_digest: memoryStore.snapshotDigest(target),
    budget: { max_tokens: memories.budget_tokens, used_tokens: memories.used_tokens, truncated: memories.truncated },
    memory_count: memories.items.length,
  };
  return { user_id: target, profile_version: profile.version, patch, memories: memories.items, evaluation: personalEval.evaluate(target, patch) };
}

function preview(userId, options = {}, actor = {}) {
  return compose(userId, options, actor);
}

function publishVersion(userId, payload = {}, actor = {}) {
  const target = normalizeUser(actor, userId);
  if (payload.opt_in !== true) throw rsiError('OPT_IN_REQUIRED');
  const evaluation = personalEval.evaluate(target);
  if (evaluation.conclusion !== 'passed') {
    throw rsiError('PERSONALIZATION_NOT_READY', { blockers: evaluation.blockers, evaluation });
  }
  const composed = compose(target, { scene: payload.scene, query: payload.query }, actor);
  const now = new Date().toISOString();
  if (store.rsiPersonalizationVersions.length >= VERSION_CAPACITY) {
    const removable = store.rsiPersonalizationVersions.find((item) => item.status === 'rolled_back');
    if (removable) store.rsiPersonalizationVersions.splice(store.rsiPersonalizationVersions.indexOf(removable), 1);
  }
  const versionNo = store.rsiPersonalizationVersions
    .filter((item) => item.user_id === target)
    .reduce((max, item) => Math.max(max, item.version_no || 0), 0) + 1;
  for (const item of store.rsiPersonalizationVersions) {
    if (item.user_id === target && item.status === 'active') {
      item.status = 'stable';
      item.effective_to = now;
    }
  }
  const version = {
    id: store.id('rspv'),
    user_id: target,
    version_no: versionNo,
    base_policy_version_no: Number(payload.base_policy_version_no) || 1,
    memory_snapshot_digest: composed.patch.memory_snapshot_digest,
    prompt_patch: composed.patch,
    scope: composed.patch.scope,
    status: 'active',
    acceptance_report_id: payload.acceptance_report_id || null,
    evaluation,
    approved_by: Array.isArray(payload.approved_by) && payload.approved_by.length
      ? payload.approved_by.map(String)
      : [actor.id || 'unknown'],
    effective_from: now,
    effective_to: null,
    created_by: actor.id || null,
    created_at: now,
  };
  store.rsiPersonalizationVersions.unshift(version);
  audit.appendOrAbort({
    action: 'personalization_publish',
    resource_type: 'personalization_version',
    resource_id: version.id,
    actor_id: actor.id || null,
    prev_state: versionNo > 1 ? `v${versionNo - 1}` : null,
    next_state: `v${versionNo}`,
    detail: { user_id: target, memory_snapshot_digest: version.memory_snapshot_digest, evaluation: evaluation.conclusion },
  });
  try {
    getLogger().info({ event: 'rsi_personalization_published', version_id: version.id, user_id: target, version_no: versionNo });
  } catch {}
  return { version, evaluation };
}

function rollbackVersion(versionId, payload = {}, actor = {}) {
  const version = store.rsiPersonalizationVersions.find((item) => item.id === versionId);
  if (!version) throw rsiError('LINK_NOT_FOUND', { version_id: versionId });
  assertSelfOrAdmin(actor, version.user_id);
  if (version.status === 'rolled_back') {
    return { version, restored: null, duplicated: true };
  }
  const now = new Date().toISOString();
  version.status = 'rolled_back';
  version.effective_to = now;
  const previous = store.rsiPersonalizationVersions
    .filter((item) => item.user_id === version.user_id && item.id !== version.id && item.status === 'stable')
    .sort((a, b) => b.version_no - a.version_no)[0] || null;
  if (previous) {
    previous.status = 'active';
    previous.effective_from = now;
    previous.effective_to = null;
  }
  audit.appendOrAbort({
    action: 'personalization_rollback',
    resource_type: 'personalization_version',
    resource_id: version.id,
    actor_id: actor.id || null,
    prev_state: 'active',
    next_state: 'rolled_back',
    reason: String(payload.reason || '').slice(0, 500),
    detail: { user_id: version.user_id, restored_version_id: previous?.id || null },
  });
  return { version, restored: previous };
}

function listVersions(userId, actor = {}) {
  const target = normalizeUser(actor, userId);
  return {
    items: [...store.rsiPersonalizationVersions]
      .filter((item) => item.user_id === target)
      .sort((a, b) => b.version_no - a.version_no),
  };
}

function activeVersion(userId) {
  return store.rsiPersonalizationVersions.find((item) => item.user_id === userId && item.status === 'active') || null;
}

module.exports = { compose, preview, publishVersion, rollbackVersion, listVersions, activeVersion };