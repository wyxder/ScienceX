/**
 * 批量归因：规则优先（不触发模型）→ 模型归因（zod 校验 + 证据定位 + 超时重试）
 * → 失败降级规则兜底（degraded=true）→ 模型不可用保持 pending（offline=true）。
 * 低置信度一律 pending_confirm；数据质量/评测口径两类 proposable=false。
 */
const store = require('../lib/store');
const gateway = require('../lib/model-gateway');
const index = require('./index');
const audit = require('./audit');
const rules = require('./rules');
const prompts = require('./prompts');
const { getRsiConfig } = require('./config');
const { rsiError } = require('./errors');
const { getLogger } = require('../lib/logger');

const MAX_SUMMARY = 4000;

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('模型归因超时');
      error.code = 'MODEL_TIMEOUT';
      reject(error);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function decideStatus(category, confidence) {
  const proposable = rules.isProposableCategory(category);
  if (confidence < getRsiConfig().confidence_threshold) return 'pending_confirm';
  return 'concluded';
}

function buildAttribution({ sample, category, confidence, evidence, suggestion, method, detail, degraded, offline }) {
  const status = decideStatus(category, confidence);
  const proposable = ['concluded', 'overridden'].includes(status) && rules.isProposableCategory(category);
  return {
    id: store.id('rsa'),
    sample_id: sample.id,
    root_cause_category: category,
    confidence: Number(confidence.toFixed(2)),
    evidence,
    suggestion: suggestion || '',
    method,
    method_detail: detail,
    status,
    proposable,
    degraded: Boolean(degraded),
    offline: Boolean(offline),
    revisions: [],
    created_at: new Date().toISOString(),
    concluded_at: status === 'concluded' ? new Date().toISOString() : null,
    invalidated_reason: null,
  };
}

async function attributeByModel(sample, actor, config) {
  const messages = prompts.buildAttributionPrompt(sample);
  let lastError = null;
  for (let attempt = 0; attempt <= config.attribution_retry; attempt += 1) {
    try {
      const result = await withTimeout(
        gateway.complete(messages, { userId: actor.id, temperature: 0, scene: 'rsi_attribution' }),
        config.attribution_timeout_ms
      );
      if (!result) return { offline: true };
      const parsed = prompts.parseAttribution(result.text);
      if (!parsed.success) throw new Error(parsed.error || '模型输出结构非法');
      const evidence = parsed.data.evidence || [];
      const located = evidence.every((item) => prompts.locateEvidence(sample, item));
      if (evidence.length && !located) {
        return { status: 'pending', reason_code: 'EVIDENCE_NOT_FOUND' };
      }
      return {
        category: parsed.data.category,
        confidence: parsed.data.confidence,
        evidence,
        suggestion: parsed.data.suggestion,
        method: 'model',
        detail: { rule_id: null, rule_version: rules.RULE_VERSION, prompt_version: prompts.PROMPT_VERSION, model: result.model || null },
        offline: false,
      };
    } catch (error) {
      lastError = error;
      try {
        getLogger().warn({ event: 'rsi_attribution_model_failed', sample_id: sample.id, attempt, error: prompts.redactSecrets(error.message) });
      } catch {}
    }
  }
  return { degraded: true, error: prompts.redactSecrets(lastError?.message || '模型归因失败') };
}

async function attributeOne(sample, actor, config, options) {
  const ruleHit = options.mode === 'rule_only' ? rules.matchRule(sample) : rules.matchRule(sample);

  if (ruleHit) {
    const attribution = buildAttribution({
      sample,
      category: ruleHit.root_cause_category,
      confidence: ruleHit.confidence,
      evidence: ruleHit.evidence,
      suggestion: '',
      method: 'rule',
      detail: { rule_id: ruleHit.rule_id, rule_version: RULE_VERSION_OF(ruleHit), prompt_version: null },
      degraded: false,
      offline: false,
    });
    return { attribution, skipped: null };
  }

  if (options.mode === 'rule_only') {
    return { attribution: null, skipped: { sample_id: sample.id, reason: 'NO_RULE_MATCH_RULE_ONLY' } };
  }

  const model = await attributeByModel(sample, actor, config);
  if (model.offline) {
    return { attribution: null, skipped: { sample_id: sample.id, reason: 'MODEL_UNAVAILABLE' }, offline: true };
  }
  if (model.degraded) {
    // 模型失败降级：保持 pending（不伪造结论），并记录降级事实
    return {
      attribution: buildAttribution({
        sample,
        category: rules.PROPOSABLE_CATEGORIES[0],
        confidence: 0.59,
        evidence: [],
        suggestion: '',
        method: 'rule',
        detail: { rule_id: null, rule_version: rules.RULE_VERSION, prompt_version: prompts.PROMPT_VERSION, error: model.error },
        degraded: true,
        offline: false,
      }),
      skipped: null,
    };
  }
  if (model.status === 'pending') {
    return { attribution: null, skipped: { sample_id: sample.id, reason: model.reason_code } };
  }

  const attribution = buildAttribution({
    sample,
    category: model.category,
    confidence: model.confidence,
    evidence: model.evidence,
    suggestion: model.suggestion,
    method: 'model',
    detail: model.detail,
    degraded: false,
    offline: false,
  });
  return { attribution, skipped: null };
}

function RULE_VERSION_OF(ruleHit) {
  return ruleHit.rule_version || rules.RULE_VERSION;
}

function upsertAttribution(attribution) {
  const existing = index.bySample(attribution.sample_id)[0];
  if (existing && existing.status !== 'invalid') {
    Object.assign(existing, {
      root_cause_category: attribution.root_cause_category,
      confidence: attribution.confidence,
      evidence: attribution.evidence,
      suggestion: attribution.suggestion,
      method: attribution.method,
      method_detail: attribution.method_detail,
      status: attribution.status,
      proposable: attribution.proposable,
      degraded: attribution.degraded,
      offline: attribution.offline,
      concluded_at: attribution.concluded_at,
    });
    index.invalidate();
    return existing;
  }
  store.rsiAttributions.unshift(attribution);
  index.invalidate();
  return attribution;
}

/**
 * @returns {{ batch_id, offline, items, skipped }}
 */
async function runBatch(sampleIds = [], actor = {}, options = {}) {
  const config = getRsiConfig();
  const ids = [...new Set((sampleIds || []).map((id) => String(id)))];
  if (!ids.length) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'sample_ids' });
  if (ids.length > config.attribution_batch_max) {
    throw rsiError('PATCH_SCHEMA_INVALID', { field: 'sample_ids', max: config.attribution_batch_max });
  }

  const samples = ids.map((id) => store.rsiSamples.find((item) => item.id === id)).filter(Boolean);
  const missing = ids.filter((id) => !samples.some((sample) => sample.id === id));

  const items = [];
  const skipped = missing.map((id) => ({ sample_id: id, reason: 'SAMPLE_NOT_FOUND' }));
  let offline = false;
  const startedAt = Date.now();

  const queue = [...samples];
  const workers = Array.from({ length: Math.min(config.attribution_concurrency, queue.length || 1) }, async () => {
    while (queue.length) {
      const sample = queue.shift();
      if (sample.status !== 'active') {
        skipped.push({ sample_id: sample.id, reason: 'SAMPLE_REVOKED' });
        continue;
      }
      const caseStarted = Date.now();
      const result = await attributeOne(sample, actor, config, { mode: options.mode || 'auto' });
      if (result.attribution) {
        const saved = upsertAttribution(result.attribution);
        items.push({
          sample_id: sample.id,
          attribution_id: saved.id,
          method: saved.method,
          category: saved.root_cause_category,
          confidence: saved.confidence,
          status: saved.status,
          degraded: saved.degraded,
          offline: saved.offline,
          latency_ms: Date.now() - caseStarted,
        });
      }
      if (result.skipped) {
        skipped.push(result.skipped);
        if (result.skipped.reason === 'MODEL_UNAVAILABLE') offline = true;
      }
    }
  });
  await Promise.all(workers);

  const batchId = store.id('rsb');
  audit.appendOrAbort({
    action: 'attribution_run',
    resource_type: 'attribution_batch',
    resource_id: batchId,
    actor_id: actor.id || null,
    detail: { batch_id: batchId, requested: ids.length, attributed: items.length, skipped: skipped.length, offline, mode: options.mode || 'auto', duration_ms: Date.now() - startedAt },
  });
  try {
    getLogger().info({ event: 'rsi_attribution_batch', batch_id: batchId, requested: ids.length, attributed: items.length, offline, duration_ms: Date.now() - startedAt });
  } catch {}

  return { batch_id: batchId, offline, items, skipped };
}

function override(attributionId, patch = {}, actor = {}) {
  const attribution = store.rsiAttributions.find((item) => item.id === attributionId);
  if (!attribution) throw rsiError('LINK_NOT_FOUND', { attribution_id: attributionId });
  if (!rules.CATEGORIES.includes(patch.category)) throw rsiError('INVALID_ACTION');
  if (!String(patch.reason || '').trim()) throw rsiError('REASON_REQUIRED');

  const sample = store.rsiSamples.find((item) => item.id === attribution.sample_id) || {};
  const evidence = Array.isArray(patch.evidence) ? patch.evidence : [];
  if (evidence.length && !evidence.every((item) => prompts.locateEvidence(sample, item))) {
    throw rsiError('EVIDENCE_NOT_FOUND');
  }
  if (patch.category === 'model_capability_limit' && evidence.length === 0) {
    throw rsiError('EVIDENCE_NOT_FOUND', { hint: '模型能力边界结论必须带可定位证据' });
  }

  const previous = {
    prev_category: attribution.root_cause_category,
    prev_evidence: attribution.evidence,
    prev_confidence: attribution.confidence,
    category: patch.category,
    evidence,
    confidence: Number(patch.confidence),
    reason: String(patch.reason).slice(0, 500),
    actor_id: actor.id || null,
    at: new Date().toISOString(),
  };
  attribution.revisions = [...(attribution.revisions || []), previous];
  attribution.root_cause_category = patch.category;
  attribution.confidence = Number(Number(patch.confidence).toFixed(2));
  attribution.evidence = evidence.length ? evidence : attribution.evidence;
  attribution.method = 'manual';
  attribution.status = 'overridden';
  attribution.proposable = rules.isProposableCategory(patch.category);
  attribution.concluded_at = new Date().toISOString();
  index.invalidate();

  // 改判为不可提案类别 → 关联的待审提案回到 needs_review
  if (!attribution.proposable) {
    for (const proposal of store.rsiProposals) {
      if (proposal.status === 'review' && (proposal.attribution_ids || []).includes(attribution.id)) {
        proposal.status = 'needs_review';
        proposal.state_version += 1;
        proposal.updated_at = new Date().toISOString();
      }
    }
  }

  audit.appendOrAbort({
    action: 'attribution_override',
    resource_type: 'attribution',
    resource_id: attribution.id,
    proposal_id: null,
    actor_id: actor.id || null,
    prev_state: previous.prev_category,
    next_state: patch.category,
    reason: previous.reason,
  });
  return { attribution, revisions_count: attribution.revisions.length };
}

function listAttributions(query = {}) {
  const { status, category, method, sample_id, page = 1, page_size = 20 } = query;
  let items = store.rsiAttributions.filter((item) => {
    if (status && item.status !== status) return false;
    if (category && item.root_cause_category !== category) return false;
    if (method && item.method !== method) return false;
    if (sample_id && item.sample_id !== sample_id) return false;
    return true;
  });
  items = items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const total = items.length;
  const start = (Math.max(1, Number(page)) - 1) * Number(page_size);
  return { items: items.slice(start, start + Number(page_size)), total, page: Number(page), page_size: Number(page_size) };
}

function getAttribution(attributionId) {
  const attribution = store.rsiAttributions.find((item) => item.id === attributionId);
  if (!attribution) throw rsiError('LINK_NOT_FOUND', { attribution_id: attributionId });
  const sample = store.rsiSamples.find((item) => item.id === attribution.sample_id) || null;
  return { attribution, sample, revisions: attribution.revisions || [] };
}

module.exports = {
  runBatch,
  override,
  listAttributions,
  getAttribution,
  attributeOne,
  decideStatus,
};