/**
 * RSI 进程内索引：延迟构建，重启后由集合重建，不写入持久化快照。
 * 写操作完成后调用 invalidate()，下次读取时整体重建（集合规模 ≤ 数千，毫秒级）。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');

const buckets = {
  sampleByDedupe: new Map(),
  sampleById: new Map(),
  attributionById: new Map(),
  attributionBySample: new Map(),
  attributionByStatus: new Map(),
  proposalById: new Map(),
  proposalByStatus: new Map(),
  proposalByTarget: new Map(),
  reportById: new Map(),
  reportsByProposal: new Map(),
  releaseById: new Map(),
  releasesByProposal: new Map(),
  versionByNo: new Map(),
  versionByStatus: new Map(),
  auditByProposal: new Map(),
  auditByActor: new Map(),
  auditByAction: new Map(),
};

let built = false;

function push(map, key, value) {
  if (!key) return;
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function rebuild() {
  for (const map of Object.values(buckets)) map.clear();

  for (const sample of store.rsiSamples) {
    buckets.sampleById.set(sample.id, sample);
    if (sample.dedupe_key) buckets.sampleByDedupe.set(sample.dedupe_key, sample.id);
  }
  for (const attribution of store.rsiAttributions) {
    buckets.attributionById.set(attribution.id, attribution);
    push(buckets.attributionBySample, attribution.sample_id, attribution.id);
    push(buckets.attributionByStatus, attribution.status, attribution.id);
  }
  for (const proposal of store.rsiProposals) {
    buckets.proposalById.set(proposal.id, proposal);
    push(buckets.proposalByStatus, proposal.status, proposal.id);
    push(buckets.proposalByTarget, proposal.target_key, proposal.id);
  }
  for (const report of store.rsiShadowReports) {
    buckets.reportById.set(report.id, report);
    push(buckets.reportsByProposal, report.proposal_id, report.id);
  }
  for (const release of store.rsiReleases) {
    buckets.releaseById.set(release.id, release);
    push(buckets.releasesByProposal, release.proposal_id, release.id);
  }
  for (const version of store.rsiPolicyVersions) {
    buckets.versionByNo.set(version.version_no, version);
    push(buckets.versionByStatus, version.status, version.version_no);
  }
  for (const entry of store.rsiAuditLogs) {
    push(buckets.auditByProposal, entry.proposal_id, entry.id);
    push(buckets.auditByActor, entry.actor_id, entry.id);
    push(buckets.auditByAction, entry.action, entry.id);
  }
  built = true;
}

function ensureIndexes() {
  if (!built) rebuild();
  return buckets;
}

function invalidate() {
  built = false;
}

function fingerprint(value, length = 12) {
  return crypto.createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, length);
}

/** 去重键：评测来源用 run+case；线上来源用 session+turn；人工来源用场景+问题指纹。 */
function dedupeKeyOf(input = {}) {
  const source = String(input.source || '');
  if (source === 'eval_case') return `eval_case|${input.run_id || ''}|${input.case_id || ''}`;
  if (source === 'online_badcase' || source === 'user_feedback') {
    return `${source}|${input.session_id || ''}|${input.turn_id || ''}`;
  }
  return `manual|${input.scene || ''}|${fingerprint(input.question)}`;
}

function bySample(sampleId) {
  ensureIndexes();
  const ids = buckets.attributionBySample.get(sampleId) || [];
  return ids.map((id) => buckets.attributionById.get(id)).filter(Boolean);
}

function reportsOf(proposalId) {
  ensureIndexes();
  const ids = buckets.reportsByProposal.get(proposalId) || [];
  return ids.map((id) => buckets.reportById.get(id)).filter(Boolean);
}

function proposalsOfTarget(targetKey) {
  ensureIndexes();
  const ids = buckets.proposalByTarget.get(targetKey) || [];
  return ids.map((id) => buckets.proposalById.get(id)).filter(Boolean);
}

module.exports = {
  ensureIndexes,
  invalidate,
  fingerprint,
  dedupeKeyOf,
  bySample,
  reportsOf,
  proposalsOfTarget,
  buckets,
};