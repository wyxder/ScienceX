/**
 * 只追加审计：不导出 update/remove 能力，删除请求由路由层恒拒绝并留痕。
 * 审计落盘失败时抛错，由调用方中止整笔动作（宁可不操作，也不产生无审计的变更）。
 */
const store = require('../lib/store');
const { getLogger } = require('../lib/logger');
const index = require('./index');
const { getRsiConfig } = require('./config');
const { rsiError } = require('./errors');

const ACTIONS = Object.freeze([
  'sample_collect',
  'sample_revoke',
  'attribution_run',
  'attribution_override',
  'proposal_create',
  'proposal_submit',
  'proposal_approve',
  'proposal_reject',
  'shadow_started',
  'shadow_completed',
  'publish',
  'smoke',
  'rollback',
  'policy_violation_attempt',
  'audit_delete_attempt',
  'config_update',
  // V2 · A MAPL
  'feedback_signal_collect',
  'memory_write',
  'memory_update',
  'memory_delete',
  'profile_update',
  'personalization_publish',
  'personalization_rollback',
  // V2 · B PLRM
  'preference_pair_create',
  'preference_pair_withdraw',
  'reward_train_start',
  'reward_train_complete',
  'adapter_publish',
  'adapter_rollback',
  'experiment_start',
  'experiment_conclude',
  // V2 · C ARSE
  'trajectory_collect',
  'trajectory_reflect',
  'skill_draft',
  'skill_validate',
  'skill_publish',
  'skill_rollback',
  'skill_deprecate',
  'skill_invoke',
]);

function append(entry = {}) {
  if (!entry.action) throw new Error('审计记录必须包含 action');
  const record = {
    id: store.id('rsu'),
    proposal_id: entry.proposal_id || null,
    resource_type: entry.resource_type || 'proposal',
    resource_id: entry.resource_id || entry.proposal_id || null,
    action: entry.action,
    actor_id: entry.actor_id || null,
    actor_role: entry.actor_role || null,
    prev_state: entry.prev_state === undefined ? null : entry.prev_state,
    next_state: entry.next_state === undefined ? null : entry.next_state,
    reason: entry.reason || '',
    request_id: entry.request_id || null,
    duration_ms: Number.isFinite(entry.duration_ms) ? entry.duration_ms : null,
    detail: entry.detail || null,
    at: new Date().toISOString(),
  };
  store.rsiAuditLogs.unshift(record);
  index.invalidate();
  return record;
}

function inTimeRange(entry, from, to) {
  const at = new Date(entry.at).getTime();
  if (from && at < new Date(from).getTime()) return false;
  if (to && at > new Date(to).getTime()) return false;
  return true;
}

function filterEntries(filter = {}) {
  const { proposal_id, actor_id, action, from, to } = filter;
  return store.rsiAuditLogs.filter((entry) => {
    if (proposal_id && entry.proposal_id !== proposal_id) return false;
    if (actor_id && entry.actor_id !== actor_id) return false;
    if (action && entry.action !== action) return false;
    return inTimeRange(entry, from, to);
  });
}

function query(filter = {}) {
  const config = getRsiConfig();
  const page = Math.max(1, Number(filter.page) || 1);
  const pageSize = Math.min(config.audit_page_max, Math.max(1, Number(filter.page_size) || 50));
  const items = filterEntries(filter);
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

function exportEntries(filter = {}) {
  const config = getRsiConfig();
  const items = filterEntries(filter);
  const capped = items.slice(0, config.audit_export_max);
  return { items: capped, truncated: items.length > capped.length, total: items.length };
}

/** 只追加自检：模块不得暴露任何可变 API。 */
function assertAppendOnly() {
  if (typeof module.exports.update !== 'undefined' || typeof module.exports.remove !== 'undefined') {
    throw new Error('审计模块泄露了可变 API');
  }
  return true;
}

/** 结构化日志：固定字段集合，便于审计与排障关联。 */
function logStateChange(ctx = {}) {
  const startedAt = ctx.started_at || Date.now();
  try {
    getLogger().info({
      event: ctx.event || 'rsi_state_change',
      resource_type: ctx.resource_type || 'proposal',
      resource_id: ctx.resource_id || null,
      actor: ctx.actor || null,
      prev_state: ctx.prev_state === undefined ? null : ctx.prev_state,
      next_state: ctx.next_state === undefined ? null : ctx.next_state,
      duration_ms: Number.isFinite(ctx.duration_ms) ? ctx.duration_ms : Math.max(0, Date.now() - startedAt),
    });
  } catch {}
}

/** 审计不可用时抛 503，调用方必须中止动作。 */
function appendOrAbort(entry) {
  try {
    return append(entry);
  } catch (error) {
    throw rsiError('AUDIT_UNAVAILABLE', { cause: error?.message });
  }
}

module.exports = {
  ACTIONS,
  append,
  appendOrAbort,
  query,
  exportEntries,
  filterEntries,
  assertAppendOnly,
  logStateChange,
};