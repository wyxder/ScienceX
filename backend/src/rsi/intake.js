/**
 * 失败采集：三类来源（评测用例 / 线上坏例 / 人工补录）归一化为同一失败样本结构。
 * 重复采集返回既有样本（幂等），不新增记录、不重复写审计。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');
const index = require('./index');
const audit = require('./audit');
const { getRsiConfig } = require('./config');
const { rsiError } = require('./errors');
const { getLogger } = require('../lib/logger');

const SCENES = Object.freeze(['workbench', 'document', 'review', 'writing', 'chart']);
const SOURCES = Object.freeze(['eval_case', 'online_badcase', 'user_feedback', 'manual']);

function contentDigest(input) {
  const base = input.content_level === 'full' ? input.content : `${input.question}|${input.actual_summary}`;
  return `sha256:${crypto.createHash('sha256').update(String(base ?? '')).digest('hex')}`;
}

function validateLink(input) {
  if (input.source === 'eval_case') {
    if (!input.run_id || !input.case_id) throw rsiError('LINK_NOT_FOUND', { missing: ['run_id', 'case_id'] });
    const run = store.evalRuns.find((item) => item.id === input.run_id);
    if (!run) throw rsiError('LINK_NOT_FOUND', { run_id: input.run_id });
    const caseRow = (run.case_results || []).find((item) => item.case_id === input.case_id);
    if (!caseRow) throw rsiError('LINK_NOT_FOUND', { case_id: input.case_id });
    return { run, caseRow };
  }
  if (input.source === 'online_badcase' || input.source === 'user_feedback') {
    if (!input.session_id || !input.turn_id) throw rsiError('LINK_NOT_FOUND', { missing: ['session_id', 'turn_id'] });
    return { run: null, caseRow: null };
  }
  return { run: null, caseRow: null };
}

function trimCapacity() {
  const config = getRsiConfig();
  if (store.rsiSamples.length < config.sample_max) return;
  for (let i = store.rsiSamples.length - 1; i >= 0; i -= 1) {
    const sample = store.rsiSamples[i];
    if (sample.status !== 'revoked') continue;
    const hasActiveAttribution = store.rsiAttributions.some(
      (item) => item.sample_id === sample.id && item.status !== 'invalid'
    );
    if (hasActiveAttribution) continue;
    store.rsiSamples.splice(i, 1);
    if (store.rsiSamples.length < config.sample_max) break;
  }
}

/**
 * @param {object} input 采集载荷（source/scene/question/关联标识/内容留存级别/可观测信号）
 * @param {object} actor 当前登录用户
 * @returns {{ sample: object, duplicated: boolean }}
 */
function collect(input = {}, actor = {}) {
  if (!SOURCES.includes(input.source)) throw rsiError('INVALID_SOURCE');
  if (!SCENES.includes(input.scene)) throw rsiError('INVALID_SCENE');

  const question = String(input.question || '').trim();
  if (!question) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'question' });
  const actualSummary = String(input.actual_summary || '').trim().slice(0, 4000);
  const contentLevel = input.content_level === 'full' ? 'full' : 'summary';
  if (contentLevel === 'full' && !String(input.content || '').trim()) throw rsiError('CONTENT_REQUIRED');

  validateLink(input);

  const dedupeKey = index.dedupeKeyOf(input);
  index.ensureIndexes();
  const existingId = index.buckets.sampleByDedupe.get(dedupeKey);
  if (existingId) {
    const existing = store.rsiSamples.find((item) => item.id === existingId);
    if (existing) return { sample: existing, duplicated: true };
  }

  trimCapacity();

  const now = new Date().toISOString();
  const sample = {
    id: store.id('rss'),
    source: input.source,
    scene: input.scene,
    links: {
      run_id: input.run_id || null,
      case_id: input.case_id || null,
      session_id: input.session_id || null,
      turn_id: input.turn_id || null,
    },
    dedupe_key: dedupeKey,
    question,
    actual_summary: actualSummary,
    expected_gap: String(input.expected_gap || '').trim().slice(0, 2000),
    signals: Array.isArray(input.failure_signals) ? [...new Set(input.failure_signals.map((s) => String(s).trim()).filter(Boolean))].slice(0, 10) : [],
    content_level: contentLevel,
    content_digest: contentDigest({ ...input, question, actual_summary: actualSummary, content_level: contentLevel }),
    content: contentLevel === 'full' ? String(input.content).slice(0, 20000) : null,
    content_truncated: String(input.content || '').length > 20000,
    status: 'active',
    created_by: actor.id || null,
    created_at: now,
    revoked_at: null,
    revoke_reason: null,
  };
  store.rsiSamples.unshift(sample);
  index.invalidate();
  audit.appendOrAbort({
    action: 'sample_collect',
    resource_type: 'sample',
    resource_id: sample.id,
    actor_id: actor.id || null,
    actor_role: Array.isArray(actor.roles) ? actor.roles[0] : null,
    next_state: 'active',
    request_id: input.request_id || null,
    detail: { source: sample.source, scene: sample.scene, dedupe_key: sample.dedupe_key },
  });
  try {
    getLogger().info({ event: 'rsi_sample_collected', sample_id: sample.id, source: sample.source, scene: sample.scene });
  } catch {}
  return { sample, duplicated: false };
}

function revoke(sampleId, reason, actor = {}) {
  const sample = store.rsiSamples.find((item) => item.id === sampleId);
  if (!sample) throw rsiError('LINK_NOT_FOUND', { sample_id: sampleId });
  if (sample.status === 'revoked') {
    return { sample_id: sample.id, status: 'revoked', invalidated_attributions: [] };
  }
  if (!String(reason || '').trim()) throw rsiError('REASON_REQUIRED');

  const now = new Date().toISOString();
  sample.status = 'revoked';
  sample.revoked_at = now;
  sample.revoke_reason = String(reason).slice(0, 500);

  const invalidated = [];
  for (const attribution of store.rsiAttributions) {
    if (attribution.sample_id === sample.id && attribution.status !== 'invalid') {
      attribution.status = 'invalid';
      attribution.invalidated_reason = '关联样本已撤销';
      invalidated.push(attribution.id);
    }
  }
  for (const proposal of store.rsiProposals) {
    if (proposal.status !== 'review') continue;
    if ((proposal.attribution_ids || []).some((id) => invalidated.includes(id))) {
      proposal.status = 'needs_review';
      proposal.state_version += 1;
      proposal.updated_at = now;
    }
  }
  index.invalidate();
  audit.appendOrAbort({
    action: 'sample_revoke',
    resource_type: 'sample',
    resource_id: sample.id,
    actor_id: actor.id || null,
    prev_state: 'active',
    next_state: 'revoked',
    reason: sample.revoke_reason,
  });
  return { sample_id: sample.id, status: 'revoked', invalidated_attributions: invalidated };
}

function listSamples(query = {}) {
  const { source, scene, status, attribution_status, page = 1, page_size = 20 } = query;
  index.ensureIndexes();
  let items = store.rsiSamples.filter((sample) => {
    if (source && sample.source !== source) return false;
    if (scene && sample.scene !== scene) return false;
    if (status && sample.status !== status) return false;
    if (attribution_status) {
      const attribution = index.bySample(sample.id)[0];
      const current = attribution ? attribution.status : 'unattributed';
      if (current !== attribution_status) return false;
    }
    return true;
  });
  items = items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const total = items.length;
  const start = (Math.max(1, Number(page)) - 1) * Number(page_size);
  return {
    items: items.slice(start, start + Number(page_size)),
    total,
    page: Number(page),
    page_size: Number(page_size),
    generated_at: new Date().toISOString(),
  };
}

function getSample(sampleId) {
  const sample = store.rsiSamples.find((item) => item.id === sampleId);
  if (!sample) throw rsiError('LINK_NOT_FOUND', { sample_id: sampleId });
  const attribution = index.bySample(sample.id)[0] || null;
  const run = sample.links?.run_id ? store.evalRuns.find((item) => item.id === sample.links.run_id) : null;
  return {
    sample,
    attribution,
    related_run: run
      ? { id: run.id, status: run.status, average_score: run.average_score }
      : null,
  };
}

module.exports = { SCENES, SOURCES, collect, revoke, listSamples, getSample };