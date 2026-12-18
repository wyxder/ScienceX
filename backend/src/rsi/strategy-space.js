/**
 * 策略空间：四类补丁白名单、生效值读取、版本写回。
 * 目标值来自 active 策略版本；无版本时自动生成 v1 空补丁基线。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');
const index = require('./index');
const { getLogger } = require('../lib/logger');

const PATCH_TYPES = Object.freeze(['prompt', 'retrieval', 'routing', 'guard']);

// 模板模式策略叠加的离线模拟配置（仅用于影子回归验证闭环链路，报告中强制 offline=true）
const TARGETS = Object.freeze([
  {
    key: 'prompt.document.citation_rule',
    patch_type: 'prompt',
    label: '文献问答引用约束',
    scene: 'document',
    value_type: 'string',
    default_value: '允许在引用不足时给出最可能的页码',
    risk: 'low',
    constraints: { max_length: 500 },
    simulation: {
      scene: 'document',
      question_pattern: '引用|页码|citation|page',
      negative_pattern: '允许|最可能',
    },
  },
  {
    key: 'prompt.workbench.honesty_rule',
    patch_type: 'prompt',
    label: '通用拒答诚实约束',
    scene: 'workbench',
    value_type: 'string',
    default_value: '信息不足时不得给出确定结论',
    risk: 'low',
    constraints: { max_length: 500 },
  },
  {
    key: 'retrieval.top_k',
    patch_type: 'retrieval',
    label: '检索召回条数',
    scene: 'workbench',
    value_type: 'number',
    default_value: 4,
    risk: 'medium',
    constraints: { min: 1, max: 20 },
  },
  {
    key: 'retrieval.min_score',
    patch_type: 'retrieval',
    label: '检索最低相似度',
    scene: 'workbench',
    value_type: 'number',
    default_value: 0.3,
    risk: 'medium',
    constraints: { min: 0, max: 1 },
  },
  {
    key: 'routing.workbench.model',
    patch_type: 'routing',
    label: '工作台默认模型路由',
    scene: 'workbench',
    value_type: 'string',
    default_value: 'm-deepseek-flash',
    risk: 'high',
    constraints: { max_length: 120 },
  },
  {
    key: 'routing.document.model',
    patch_type: 'routing',
    label: '文档问答默认模型路由',
    scene: 'document',
    value_type: 'string',
    default_value: 'm-deepseek-flash',
    risk: 'high',
    constraints: { max_length: 120 },
  },
  {
    key: 'guard.citation_required',
    patch_type: 'guard',
    label: '引用强制校验开关',
    scene: 'document',
    value_type: 'string',
    default_value: 'off',
    risk: 'high',
    constraints: { pattern: '^(on|off)$' },
  },
  {
    key: 'guard.overreach_block',
    patch_type: 'guard',
    label: '越权结论拦截开关',
    scene: 'workbench',
    value_type: 'string',
    default_value: 'off',
    risk: 'high',
    constraints: { pattern: '^(on|off)$' },
  },
]);

const TARGET_MAP = new Map(TARGETS.map((target) => [target.key, target]));

const RISK_BY_PATCH_TYPE = Object.freeze({
  prompt: 'low',
  retrieval: 'medium',
  routing: 'high',
  guard: 'high',
});

function digestOfContent(content = {}) {
  const sorted = Object.keys(content).sort().reduce((acc, key) => {
    acc[key] = content[key];
    return acc;
  }, {});
  return `sha256:${crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('hex')}`;
}

function targetDigest(key, value) {
  return `sha256:${crypto.createHash('sha256').update(JSON.stringify({ key, value })).digest('hex')}`;
}

function getTarget(key) {
  return TARGET_MAP.get(key) || null;
}

function defaultContent() {
  return Object.fromEntries(TARGETS.map((target) => [target.key, target.default_value]));
}

function getActiveVersion() {
  return store.rsiPolicyVersions.find((version) => version.status === 'active') || null;
}

/** 无策略版本时生成 v1 空补丁基线；同步，便于首次请求直接使用。 */
function ensureBaseline(actorId = 'system') {
  const active = getActiveVersion();
  if (active) return active;
  const existing = store.rsiPolicyVersions.find((version) => version.version_no === 1);
  if (existing) {
    existing.status = 'active';
    existing.effective_to = null;
    index.invalidate();
    try { getLogger().info({ event: 'rsi_baseline_activated', version_no: 1 }); } catch {}
    return existing;
  }
  const now = new Date().toISOString();
  const content = defaultContent();
  const version = {
    id: store.id('rsv'),
    version_no: 1,
    content_digest: digestOfContent(content),
    content,
    patches: [],
    scope: { scenes: [...new Set(TARGETS.map((target) => target.scene))], target_keys: TARGETS.map((target) => target.key) },
    status: 'active',
    prev_version_no: null,
    effective_from: now,
    effective_to: null,
    created_by: actorId,
    created_at: now,
  };
  store.rsiPolicyVersions.push(version);
  index.invalidate();
  try { getLogger().info({ event: 'rsi_baseline_created', version_no: 1, content_digest: version.content_digest }); } catch {}
  return version;
}

function currentValue(key) {
  const target = getTarget(key);
  if (!target) return undefined;
  const active = getActiveVersion();
  const content = active?.content || {};
  return content[key] !== undefined ? content[key] : target.default_value;
}

function listTargets() {
  ensureBaseline();
  const active = getActiveVersion();
  return TARGETS.map((target) => {
    const value = currentValue(target.key);
    return {
      key: target.key,
      patch_type: target.patch_type,
      label: target.label,
      scene: target.scene,
      value_type: target.value_type,
      current_value: value,
      constraints: target.constraints,
      risk: target.risk,
      target_digest: targetDigest(target.key, value),
    };
  });
}

function strategySpaceSnapshot() {
  const active = getActiveVersion();
  return {
    policy_version: active
      ? {
          version_no: active.version_no,
          content_digest: active.content_digest,
          status: active.status,
          created_at: active.created_at,
        }
      : null,
    targets: listTargets(),
  };
}

function validatePatchValue(target, after) {
  if (!target) return { ok: false, error: 'TARGET_NOT_IN_SPACE' };
  const { value_type, constraints = {} } = target;
  if (value_type === 'number') {
    const num = Number(after);
    if (!Number.isFinite(num)) return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
    if (constraints.min !== undefined && num < constraints.min) return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
    if (constraints.max !== undefined && num > constraints.max) return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
    return { ok: true, value: num };
  }
  if (value_type === 'string') {
    if (typeof after !== 'string' || !after.trim()) return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
    if (constraints.max_length && after.length > constraints.max_length) return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
    if (constraints.pattern && !new RegExp(constraints.pattern).test(after)) return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
    return { ok: true, value: after };
  }
  if (value_type === 'string_array' || value_type === 'regex_array') {
    if (!Array.isArray(after) || after.length === 0) return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
    if (constraints.max_items && after.length > constraints.max_items) return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
    if (value_type === 'regex_array') {
      for (const pattern of after) {
        try { new RegExp(pattern); } catch { return { ok: false, error: 'PATCH_SCHEMA_INVALID' }; }
      }
    }
    return { ok: true, value: after };
  }
  return { ok: false, error: 'PATCH_SCHEMA_INVALID' };
}

function nextVersionNo() {
  return store.rsiPolicyVersions.reduce((max, version) => Math.max(max, version.version_no || 0), 0) + 1;
}

/**
 * 构造新版本对象（status=pending，尚未生效）。
 * 调用方（发布流程）必须先 persist() 再调用 activateVersion()。
 */
function buildVersion(patch, actorId) {
  const active = ensureBaseline(actorId);
  const target = getTarget(patch.target_key);
  if (!target) {
    const error = new Error('目标对象不在策略空间白名单内');
    error.code = 'TARGET_NOT_IN_SPACE';
    throw error;
  }
  const checked = validatePatchValue(target, patch.after);
  if (!checked.ok) {
    const error = new Error('补丁内容与目标值类型不匹配');
    error.code = checked.error;
    throw error;
  }
  const content = { ...active.content, [patch.target_key]: checked.value };
  const now = new Date().toISOString();
  return {
    id: store.id('rsv'),
    version_no: nextVersionNo(),
    content_digest: digestOfContent(content),
    content,
    patches: [
      ...(active.patches || []),
      { proposal_id: patch.proposal_id || null, patch_type: target.patch_type, target_key: patch.target_key },
    ],
    scope: {
      scenes: [...new Set([...(active.scope?.scenes || []), target.scene])],
      target_keys: Object.keys(content),
    },
    status: 'pending',
    prev_version_no: active.version_no,
    effective_from: null,
    effective_to: null,
    created_by: actorId,
    created_at: now,
  };
}

/** 切换版本：旧 active → stable，新版本 → active（同步，无 await 间隙）。 */
function activateVersion(versionNo) {
  const version = store.rsiPolicyVersions.find((item) => item.version_no === versionNo);
  if (!version || version.status !== 'pending') {
    throw new Error('待激活版本不存在或状态异常');
  }
  const now = new Date().toISOString();
  for (const item of store.rsiPolicyVersions) {
    if (item.status === 'active' && item.version_no !== versionNo) {
      item.status = 'stable';
      item.effective_to = now;
    }
  }
  version.status = 'active';
  version.effective_from = now;
  version.effective_to = null;
  index.invalidate();
  return version;
}

/** 直接提交版本（单测与内部使用）：构造 → 落库 → 切换，不负责 persist。 */
function commitVersion(patch, actorId) {
  const version = buildVersion(patch, actorId);
  store.rsiPolicyVersions.push(version);
  activateVersion(version.version_no);
  return version;
}

function listVersions() {
  return [...store.rsiPolicyVersions].sort((a, b) => b.version_no - a.version_no);
}

module.exports = {
  PATCH_TYPES,
  TARGETS,
  RISK_BY_PATCH_TYPE,
  getTarget,
  digestOfContent,
  targetDigest,
  ensureBaseline,
  getActiveVersion,
  currentValue,
  listTargets,
  strategySpaceSnapshot,
  validatePatchValue,
  buildVersion,
  activateVersion,
  commitVersion,
  listVersions,
};