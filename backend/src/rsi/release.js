/**
 * 审批、发布写回、回滚与冒烟。
 * 发布顺序：审计前置 → 构造版本快照 → await persist() → 切换 active → 冒烟。
 * 任一步失败都不产生「部分生效」：写回失败保持旧版本与提案 approved。
 */
const store = require('../lib/store');
const index = require('./index');
const audit = require('./audit');
const proposalModule = require('./proposal');
const strategySpace = require('./strategy-space');
const shadow = require('./shadow');
const acceptance = require('./acceptance');
const { getRsiConfig } = require('./config');
const { rsiError } = require('./errors');
const { getLogger } = require('../lib/logger');

function findProposalOrThrow(proposalId) {
  return proposalModule.findProposal(proposalId);
}

function latestCompletedReport(proposalId) {
  return index.reportsOf(proposalId)
    .filter((report) => report.status === 'completed')
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
}

function firstBlockerReason(acceptanceResult) {
  const code = acceptanceResult.blockers[0];
  if (code === 'REPORT_NOT_COMPLETED' || code === 'NO_REPORT') return 'PROPOSAL_STATE_CONFLICT';
  return code;
}

/**
 * 审批决策：提案创建人不得自审（403），同一审批人重复确认不计数，
 * 高风险提案需两名不同审批人；拒绝必须填理由。
 */
function approve(proposalId, payload = {}, actor = {}) {
  const proposal = findProposalOrThrow(proposalId);
  if (proposal.created_by && proposal.created_by === actor.id) {
    throw rsiError('SELF_APPROVAL_FORBIDDEN');
  }
  if (proposal.status !== 'review') {
    throw rsiError('PROPOSAL_STATE_CONFLICT', { current_status: proposal.status });
  }
  const expected = payload.expected_version;
  if (expected !== undefined && Number(expected) !== proposal.state_version) {
    throw rsiError('PROPOSAL_STATE_CONFLICT', { current_version: proposal.state_version });
  }
  const decision = payload.decision;
  if (!['approve', 'reject'].includes(decision)) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'decision' });
  }
  const reason = String(payload.reason || '').trim();
  if (decision === 'reject' && !reason) throw rsiError('REASON_REQUIRED');

  proposal.approvals = Array.isArray(proposal.approvals) ? proposal.approvals : [];
  const already = proposal.approvals.some(
    (item) => item.approver_id === actor.id && item.decision === decision
  );
  const beforeState = proposal.status;
  if (!already) {
    proposal.approvals.push({
      approver_id: actor.id || null,
      approver_name: actor.name || null,
      decision,
      reason: reason.slice(0, 500),
      at: new Date().toISOString(),
    });
  }

  if (decision === 'reject') {
    proposal.status = 'rejected';
    proposal.state_version += 1;
    proposal.updated_at = new Date().toISOString();
    index.invalidate();
    audit.appendOrAbort({
      action: 'proposal_reject',
      resource_type: 'proposal',
      proposal_id: proposal.id,
      resource_id: proposal.id,
      actor_id: actor.id || null,
      prev_state: beforeState,
      next_state: 'rejected',
      reason: reason.slice(0, 500),
    });
    return {
      proposal_id: proposal.id,
      status: proposal.status,
      approvals: proposal.approvals,
      dual_sign: proposalModule.computeDualSign(proposal),
    };
  }

  const dualSign = proposalModule.computeDualSign(proposal);
  if (dualSign.missing === 0) {
    proposal.status = 'approved';
    proposal.state_version += 1;
  }
  proposal.updated_at = new Date().toISOString();
  index.invalidate();

  if (!already) {
    audit.appendOrAbort({
      action: 'proposal_approve',
      resource_type: 'proposal',
      proposal_id: proposal.id,
      resource_id: proposal.id,
      actor_id: actor.id || null,
      prev_state: beforeState,
      next_state: proposal.status,
      reason: reason.slice(0, 500),
      detail: { dual_sign: { required: dualSign.required, confirmed_by: dualSign.confirmed_by, missing: dualSign.missing } },
    });
  }
  return {
    proposal_id: proposal.id,
    status: proposal.status,
    approvals: proposal.approvals,
    dual_sign: dualSign,
  };
}

function ensureAuditWritable(entry) {
  // 审计不可用时抛 503，整笔动作中止（宁可不发布也不产生无审计的变更）
  audit.appendOrAbort(entry);
}

/**
 * 发布写回：生成新策略版本 + 前后快照 + 发布记录 + 发布后冒烟。
 */
async function publish(proposalId, payload = {}, actor = {}) {
  const config = getRsiConfig();
  const proposal = findProposalOrThrow(proposalId);
  if (proposal.status !== 'approved') {
    throw rsiError('RELEASE_STATE_CONFLICT', { current_status: proposal.status });
  }
  if (store.rsiReleases.some((item) => item.proposal_id === proposal.id)) {
    throw rsiError('RELEASE_STATE_CONFLICT', { hint: '同一提案只允许发布一次' });
  }
  const reason = String(payload.reason || '').trim();
  if (!reason) throw rsiError('REASON_REQUIRED');

  const dualSign = proposalModule.computeDualSign(proposal);
  if (dualSign.required && dualSign.missing > 0) {
    throw rsiError('DUAL_SIGN_REQUIRED', { missing: dualSign.missing, confirmed_by: dualSign.confirmed_by });
  }

  const report = latestCompletedReport(proposal.id);
  const verdict = acceptance.evaluate(report || null, config);
  if (!report || !verdict.can_approve) {
    throw rsiError(firstBlockerReason(verdict), { blockers: verdict.blockers, checks: verdict.checks });
  }
  if (payload.expected_version !== undefined && Number(payload.expected_version) !== proposal.state_version) {
    throw rsiError('PROPOSAL_STATE_CONFLICT', { current_version: proposal.state_version });
  }

  const beforeVersion = strategySpace.getActiveVersion();
  if (payload.confirmed_by !== undefined && !Array.isArray(payload.confirmed_by)) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'confirmed_by' });
  }

  ensureAuditWritable({
    action: 'publish',
    resource_type: 'proposal',
    proposal_id: proposal.id,
    resource_id: proposal.id,
    actor_id: actor.id || null,
    prev_state: 'approved',
    next_state: 'published',
    reason: reason.slice(0, 500),
    detail: { report_id: report.id, gain: report.gain, confirmers: dualSign.confirmed_by },
  });

  let version;
  try {
    version = strategySpace.buildVersion({
      target_key: proposal.target_key,
      after: proposal.diff.after,
      proposal_id: proposal.id,
    }, actor.id);
  } catch (error) {
    throw rsiError(error.code || 'PATCH_SCHEMA_INVALID', { target_key: proposal.target_key });
  }

  store.rsiPolicyVersions.push(version);
  index.invalidate();
  try {
    await store.persist();
  } catch (error) {
    // 写回失败：移除 pending 版本，active 保持旧值，提案仍 approved
    const position = store.rsiPolicyVersions.findIndex((item) => item.id === version.id);
    if (position >= 0) store.rsiPolicyVersions.splice(position, 1);
    index.invalidate();
    try {
      getLogger().error({ event: 'rsi_publish_persist_failed', proposal_id: proposal.id, error: error?.message });
    } catch {}
    throw rsiError('PERSIST_FAILED', { cause: error?.message });
  }

  const activeVersion = strategySpace.activateVersion(version.version_no);

  const now = new Date().toISOString();
  const release = {
    id: store.id('rsl'),
    proposal_id: proposal.id,
    report_id: report.id,
    version_no: activeVersion.version_no,
    content_digest: activeVersion.content_digest,
    before_snapshot: {
      version_no: beforeVersion?.version_no || null,
      content: beforeVersion?.content || {},
    },
    after_snapshot: { version_no: activeVersion.version_no, content: activeVersion.content },
    confirmers: dualSign.confirmed_by,
    reason: reason.slice(0, 500),
    status: 'published',
    smoke: null,
    rolled_back: null,
    operator_id: actor.id || null,
    created_at: now,
  };
  store.rsiReleases.unshift(release);
  proposal.status = 'published';
  proposal.state_version += 1;
  proposal.updated_at = now;
  index.invalidate();

  let smoke = null;
  try {
    smoke = await shadow.smokeTest(activeVersion, report.suite_id || 'core');
    release.smoke = smoke;
    if (smoke.conclusion !== 'passed') release.status = 'abnormal';
  } catch (error) {
    release.smoke = { report_id: null, conclusion: 'failed', failed_cases: [], at: new Date().toISOString(), error: error?.message };
    release.status = 'abnormal';
    try {
      getLogger().error({ event: 'rsi_smoke_failed', release_id: release.id, error: error?.message });
    } catch {}
  }

  audit.appendOrAbort({
    action: 'smoke',
    resource_type: 'release',
    proposal_id: proposal.id,
    resource_id: release.id,
    actor_id: actor.id || null,
    detail: release.smoke,
  });

  try {
    getLogger().info({
      event: 'rsi_publish_completed',
      proposal_id: proposal.id,
      release_id: release.id,
      version_no: release.version_no,
      smoke: release.smoke?.conclusion,
    });
  } catch {}

  return {
    release,
    policy_version: activeVersion,
    smoke,
    degraded: false,
  };
}

/**
 * 回滚：只切换版本状态，不修改内容；目标快照缺失则置 rollback_failed 并禁止后续发布类动作。
 */
async function rollback(releaseId, payload = {}, actor = {}) {
  const release = store.rsiReleases.find((item) => item.id === releaseId);
  if (!release) throw rsiError('LINK_NOT_FOUND', { release_id: releaseId });
  if (!['published', 'abnormal'].includes(release.status)) {
    throw rsiError('RELEASE_STATE_CONFLICT', { current_status: release.status });
  }
  const reason = String(payload.reason || '').trim();
  if (!reason) throw rsiError('REASON_REQUIRED');

  const targetNo = release.before_snapshot?.version_no;
  const target = store.rsiPolicyVersions.find((item) => item.version_no === targetNo);
  if (!target || !target.content || !release.before_snapshot?.content) {
    release.status = 'rollback_failed';
    release.rolled_back = {
      at: new Date().toISOString(),
      operator_id: actor.id || null,
      reason: reason.slice(0, 500),
      failure: 'ROLLBACK_TARGET_MISSING',
    };
    index.invalidate();
    audit.appendOrAbort({
      action: 'rollback',
      resource_type: 'release',
      proposal_id: release.proposal_id,
      resource_id: release.id,
      actor_id: actor.id || null,
      prev_state: release.status,
      next_state: 'rollback_failed',
      reason: reason.slice(0, 500),
    });
    Promise.resolve(store.persist()).catch(() => {});
    throw rsiError('ROLLBACK_TARGET_MISSING', { release_id: release.id });
  }
  if (payload.expected_version !== undefined && Number(payload.expected_version) !== (release.version_no || 0)) {
    throw rsiError('PROPOSAL_STATE_CONFLICT', { hint: '发布版本已变更，请刷新' });
  }

  audit.appendOrAbort({
    action: 'rollback',
    resource_type: 'release',
    proposal_id: release.proposal_id,
    resource_id: release.id,
    actor_id: actor.id || null,
    prev_state: release.status,
    next_state: 'rolled_back',
    reason: reason.slice(0, 500),
    detail: { from_version_no: release.version_no, to_version_no: targetNo },
  });

  // 先确保当前状态落盘，再切换 active（切换由响应尾部持久化）
  try {
    await store.persist();
  } catch (error) {
    throw rsiError('PERSIST_FAILED', { cause: error?.message });
  }

  const now = new Date().toISOString();
  for (const version of store.rsiPolicyVersions) {
    if (version.status === 'active' && version.version_no !== targetNo) {
      version.status = 'rolled_back';
      version.effective_to = now;
    }
    if (version.version_no === release.version_no && version.status !== 'rolled_back') {
      version.status = 'rolled_back';
      version.effective_to = now;
    }
  }
  target.status = 'active';
  target.effective_from = target.effective_from || now;
  target.effective_to = null;

  const proposal = store.rsiProposals.find((item) => item.id === release.proposal_id);
  if (proposal && proposal.status === 'published') {
    proposal.status = 'rolled_back';
    proposal.state_version += 1;
    proposal.updated_at = now;
  }

  release.status = 'rolled_back';
  release.rolled_back = {
    at: now,
    operator_id: actor.id || null,
    reason: reason.slice(0, 500),
    from_version_no: release.version_no,
    to_version_no: targetNo,
  };
  index.invalidate();

  let smoke = null;
  try {
    smoke = await shadow.smokeTest(target, 'core');
    release.rollback_smoke = smoke;
  } catch (error) {
    release.rollback_smoke = { conclusion: 'failed', failed_cases: [], at: now, error: error?.message };
  }

  return { release, policy_version: target, smoke };
}

function listReleases(query = {}) {
  const { proposal_id, status, page = 1, page_size = 20 } = query;
  let items = store.rsiReleases.filter((release) => {
    if (proposal_id && release.proposal_id !== proposal_id) return false;
    if (status && release.status !== status) return false;
    return true;
  });
  items = items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const total = items.length;
  const start = (Math.max(1, Number(page)) - 1) * Number(page_size);
  return { items: items.slice(start, start + Number(page_size)), total, page: Number(page), page_size: Number(page_size) };
}

module.exports = { approve, publish, rollback, listReleases, latestCompletedReport };