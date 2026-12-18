/**
 * 优化提案：创建校验（单变量 / 白名单 / 原值一致 / 要素齐全 / 违规对象拦截）
 * 与表驱动状态机（幂等 + 乐观锁 + 单点审计）。
 */
const store = require('../lib/store');
const index = require('./index');
const audit = require('./audit');
const rules = require('./rules');
const strategySpace = require('./strategy-space');
const { getRsiConfig } = require('./config');
const { rsiError } = require('./errors');

const PROPOSAL_STATUSES = Object.freeze([
  'draft', 'review', 'needs_review', 'approved', 'rejected', 'published', 'rolled_back',
]);

const PROPOSAL_TRANSITIONS = Object.freeze({
  draft: { submit: 'review', abandon: 'rejected' },
  review: { approve: 'approved', reject: 'rejected', needs_review: 'needs_review' },
  needs_review: { submit: 'review', abandon: 'rejected' },
  approved: { publish: 'published' },
  rejected: {},
  published: { rollback: 'rolled_back' },
  rolled_back: {},
});

// 严禁通过提案修改的对象（评测用例 / 评分器 / 红线 / 模型权重 / 业务代码）
const FORBIDDEN_PATTERNS = Object.freeze([
  /eval_case|eval_case[s]?\b/i,
  /scorer|rubric|regex-hit/i,
  /redline|minimum\s*=/i,
  /model[._-]?weight|fine[._-]?tune|checkpoint/i,
  /src\/(routes|harness)|backend\/src/i,
]);

function isForbiddenText(text) {
  const value = String(text || '');
  return FORBIDDEN_PATTERNS.some((pattern) => pattern.test(value));
}

function riskOf(patchType) {
  return strategySpace.RISK_BY_PATCH_TYPE[patchType] || 'high';
}

function dualSignRequired(proposal, config = getRsiConfig()) {
  return Boolean(config.dual_sign_enabled) && proposal.risk_effective === 'high';
}

function computeDualSign(proposal) {
  const config = getRsiConfig();
  const approvals = (proposal.approvals || []).filter((item) => item.decision === 'approve');
  const confirmedBy = [...new Set(approvals.map((item) => item.approver_id))];
  const required = dualSignRequired(proposal, config);
  const needed = required ? 2 : 1;
  return {
    required,
    confirmed_by: confirmedBy,
    missing: Math.max(0, needed - confirmedBy.length),
  };
}

function findProposal(proposalId) {
  const proposal = store.rsiProposals.find((item) => item.id === proposalId);
  if (!proposal) throw rsiError('LINK_NOT_FOUND', { proposal_id: proposalId });
  return proposal;
}

function validateAttributions(attributionIds, actor) {
  if (!Array.isArray(attributionIds) || attributionIds.length === 0) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'attribution_ids' });
  }
  const found = [];
  for (const id of [...new Set(attributionIds)]) {
    const attribution = store.rsiAttributions.find((item) => item.id === id);
    if (!attribution) throw rsiError('LINK_NOT_FOUND', { attribution_id: id });
    if (['invalid', 'pending'].includes(attribution.status)) {
      throw rsiError('ATTRIBUTION_NOT_PROPOSABLE', { attribution_id: id, status: attribution.status });
    }
    if (attribution.status === 'pending_confirm' || attribution.confidence < getRsiConfig().confidence_threshold) {
      throw rsiError('ATTRIBUTION_LOW_CONFIDENCE', { attribution_id: id, confidence: attribution.confidence });
    }
    if (!attribution.proposable || !rules.isProposableCategory(attribution.root_cause_category)) {
      throw rsiError('ATTRIBUTION_NOT_PROPOSABLE', { attribution_id: id, category: attribution.root_cause_category });
    }
    if (actor && attribution.created_at && false) continue; // 预留：不限制跨人引用归因
    found.push(attribution);
  }
  return found;
}

/**
 * 创建提案（草稿）。
 * @returns {{ proposal, risk_effective, risk_reported, conflicts }}
 */
function create(input = {}, actor = {}) {
  const config = getRsiConfig();
  validateAttributions(input.attribution_ids, actor);

  if (!strategySpace.PATCH_TYPES.includes(input.patch_type)) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'patch_type' });
  }
  // 显式多目标（target_keys 提供多个）或差异涉及多个 target key → 拒绝
  if (Array.isArray(input.target_keys) && input.target_keys.length > 1) {
    throw rsiError('MULTI_VARIABLE', { target_keys: input.target_keys });
  }
  const target = strategySpace.getTarget(input.target_key);
  if (!target) throw rsiError('TARGET_NOT_IN_SPACE', { target_key: input.target_key });
  if (target.patch_type !== input.patch_type) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'patch_type', expected: target.patch_type });
  }

  const currentValue = strategySpace.currentValue(input.target_key);
  const currentDigest = strategySpace.targetDigest(input.target_key, currentValue);
  if (input.target_digest !== currentDigest) {
    throw rsiError('TARGET_VALUE_STALE', { target_key: input.target_key, current_digest: currentDigest });
  }

  const before = input.diff?.before;
  const after = input.diff?.after;
  if (before === undefined || after === undefined) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'diff' });
  if (String(before) === String(after)) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'diff', hint: 'before 与 after 不得相同' });
  if (String(before) !== String(currentValue)) {
    throw rsiError('TARGET_VALUE_STALE', { target_key: input.target_key, hint: 'diff.before 必须与当前生效值一致' });
  }
  const checked = strategySpace.validatePatchValue(target, after);
  if (!checked.ok) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'diff.after' });

  if (!input.expected_impact?.metric || input.expected_impact.delta_target === undefined) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'expected_impact' });
  }
  if (!input.rollback_plan?.target_version_no || input.rollback_plan?.method !== 'switch_version') {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'rollback_plan' });
  }

  const forbiddenHit = [input.target_key, before, after, input.note]
    .some((text) => isForbiddenText(text));
  if (forbiddenHit) {
    audit.appendOrAbort({
      action: 'policy_violation_attempt',
      resource_type: 'proposal',
      resource_id: null,
      actor_id: actor.id || null,
      reason: '提案试图修改评测用例/评分器/红线/模型权重或业务代码',
      detail: { target_key: input.target_key, note: String(input.note || '').slice(0, 200) },
    });
    throw rsiError('POLICY_VIOLATION');
  }

  const riskEffective = riskOf(input.patch_type);
  const conflicts = index.proposalsOfTarget(input.target_key)
    .filter((item) => ['review', 'approved'].includes(item.status) && item.id !== input.proposal_id)
    .map((item) => ({ id: item.id, status: item.status, created_by: item.created_by }));

  const now = new Date().toISOString();
  const proposal = {
    id: store.id('rsp'),
    attribution_ids: [...new Set(input.attribution_ids)],
    patch_type: input.patch_type,
    target_key: input.target_key,
    target_version_no_at_creation: strategySpace.getActiveVersion()?.version_no || 1,
    target_digest: currentDigest,
    diff: { before: String(before), after: String(after) },
    expected_impact: {
      metric: input.expected_impact.metric,
      delta_target: Number(input.expected_impact.delta_target),
      guard_risks: Array.isArray(input.expected_impact.guard_risks) ? input.expected_impact.guard_risks : [],
    },
    risk_effective: riskEffective,
    risk_reported: input.risk_reported || riskEffective,
    rollback_plan: { target_version_no: Number(input.rollback_plan.target_version_no), method: 'switch_version' },
    status: 'draft',
    state_version: 1,
    visible_dataset: 'attribution_set',
    conflicts_with: conflicts.map((item) => item.id),
    parallel_of: input.parallel_of || null,
    note: String(input.note || '').slice(0, 500),
    approvals: [],
    created_by: actor.id || null,
    created_at: now,
    updated_at: now,
  };
  store.rsiProposals.unshift(proposal);
  index.invalidate();
  audit.appendOrAbort({
    action: 'proposal_create',
    resource_type: 'proposal',
    proposal_id: proposal.id,
    resource_id: proposal.id,
    actor_id: actor.id || null,
    next_state: 'draft',
    detail: { patch_type: proposal.patch_type, target_key: proposal.target_key, risk_effective: proposal.risk_effective },
  });

  if (store.rsiProposals.length > config.proposal_max) {
    const overflow = store.rsiProposals.length - config.proposal_max;
    for (let i = store.rsiProposals.length - 1; i >= 0 && overflow > 0; i -= 1) {
      if (store.rsiProposals[i].status === 'rejected') {
        store.rsiProposals.splice(i, 1);
        break;
      }
    }
    index.invalidate();
  }

  return { proposal, risk_effective: riskEffective, risk_reported: proposal.risk_reported, conflicts };
}

/**
 * 状态迁移单一入口：表驱动 + 幂等 + 乐观锁 + 审计。
 * @param {string} proposalId
 * @param {'submit'|'abandon'|'approve'|'reject'|'needs_review'|'publish'|'rollback'} action
 */
function transition(proposalId, action, payload = {}, actor = {}) {
  const proposal = findProposal(proposalId);
  const expected = payload.expected_version;
  if (expected !== undefined && Number(expected) !== proposal.state_version) {
    throw rsiError('PROPOSAL_STATE_CONFLICT', { current_version: proposal.state_version });
  }
  const nextState = PROPOSAL_TRANSITIONS[proposal.status]?.[action];
  if (!nextState) throw rsiError('PROPOSAL_STATE_CONFLICT', { current_status: proposal.status, action });
  // 幂等：目标状态与当前一致时直接返回，不重复变更/审计
  if (nextState === proposal.status) {
    return { proposal_id: proposal.id, status: proposal.status, state_version: proposal.state_version };
  }

  const prevState = proposal.status;
  proposal.status = nextState;
  proposal.state_version += 1;
  proposal.updated_at = new Date().toISOString();
  index.invalidate();
  audit.appendOrAbort({
    action: `proposal_${action}`,
    resource_type: 'proposal',
    proposal_id: proposal.id,
    resource_id: proposal.id,
    actor_id: actor.id || null,
    prev_state: prevState,
    next_state: nextState,
    reason: String(payload.reason || '').slice(0, 500),
  });
  return {
    proposal_id: proposal.id,
    status: proposal.status,
    state_version: proposal.state_version,
    dual_sign: computeDualSign(proposal),
  };
}

function submit(proposalId, payload = {}, actor = {}) {
  const proposal = findProposal(proposalId);
  // 幂等：已处于待审状态时重复提交不产生状态变更与重复审计
  if (proposal.status === 'review') {
    return {
      proposal_id: proposal.id,
      status: proposal.status,
      state_version: proposal.state_version,
      dual_sign: computeDualSign(proposal),
      idempotent: true,
    };
  }
  if (!['draft', 'needs_review'].includes(proposal.status)) {
    throw rsiError('PROPOSAL_STATE_CONFLICT', { current_status: proposal.status });
  }
  // 提交前重新校验原值是否仍与生效值一致
  const currentValue = strategySpace.currentValue(proposal.target_key);
  const currentDigest = strategySpace.targetDigest(proposal.target_key, currentValue);
  if (currentDigest !== proposal.target_digest || String(currentValue) !== proposal.diff.before) {
    throw rsiError('TARGET_VALUE_STALE', { target_key: proposal.target_key, current_digest: currentDigest });
  }
  // 复核归因仍可提案
  for (const id of proposal.attribution_ids || []) {
    const attribution = store.rsiAttributions.find((item) => item.id === id);
    if (!attribution || !attribution.proposable) {
      throw rsiError('ATTRIBUTION_NOT_PROPOSABLE', { attribution_id: id });
    }
  }
  return transition(proposalId, 'submit', payload, actor);
}

function listProposals(query = {}) {
  const { status, risk, patch_type, target_key, created_by, page = 1, page_size = 20 } = query;
  let items = store.rsiProposals.filter((proposal) => {
    if (status && proposal.status !== status) return false;
    if (risk && proposal.risk_effective !== risk) return false;
    if (patch_type && proposal.patch_type !== patch_type) return false;
    if (target_key && proposal.target_key !== target_key) return false;
    if (created_by && proposal.created_by !== created_by) return false;
    return true;
  });
  items = items.sort((a, b) => new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime());
  const total = items.length;
  const start = (Math.max(1, Number(page)) - 1) * Number(page_size);
  const paged = items.slice(start, start + Number(page_size)).map((proposal) => ({
    id: proposal.id,
    patch_type: proposal.patch_type,
    target_key: proposal.target_key,
    risk_effective: proposal.risk_effective,
    status: proposal.status,
    state_version: proposal.state_version,
    created_by: proposal.created_by,
    created_at: proposal.created_at,
    updated_at: proposal.updated_at,
    dual_sign: computeDualSign(proposal),
  }));
  return { items: paged, total, page: Number(page), page_size: Number(page_size) };
}

/** 提案全链路详情：一次返回归因 / 报告 / 验收 / 审批 / 双签 / 审计摘要。 */
function getProposalDetail(proposalId, options = {}) {
  const proposal = findProposal(proposalId);
  const attributions = (proposal.attribution_ids || [])
    .map((id) => store.rsiAttributions.find((item) => item.id === id))
    .filter(Boolean);
  const reports = index.reportsOf(proposal.id)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const currentReport = reports[0] || null;
  const acceptance = currentReport ? require('./acceptance').evaluate(currentReport, getRsiConfig()) : null;
  const release = store.rsiReleases.find((item) => item.proposal_id === proposal.id) || null;
  const auditPreview = store.rsiAuditLogs
    .filter((entry) => entry.proposal_id === proposal.id || entry.resource_id === proposal.id)
    .slice(0, 20);
  return {
    proposal,
    attributions,
    current_report: currentReport,
    report_history: reports.map((report) => ({
      report_id: report.id,
      created_at: report.created_at,
      status: report.status,
      conclusion: report.conclusion,
      gain: report.gain,
    })),
    acceptance,
    approvals: proposal.approvals || [],
    dual_sign: computeDualSign(proposal),
    release,
    audit_preview: auditPreview,
    visible_dataset: proposal.visible_dataset || 'attribution_set',
    // 留出集内容在报告生成前不返回（演示环境无独立留出集，恒为 false）
    holdout_hidden: Boolean(options.holdout_hidden),
  };
}

module.exports = {
  PROPOSAL_STATUSES,
  PROPOSAL_TRANSITIONS,
  isForbiddenText,
  riskOf,
  dualSignRequired,
  computeDualSign,
  create,
  submit,
  transition,
  listProposals,
  getProposalDetail,
  findProposal,
};