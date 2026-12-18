/**
 * 归因提示词版本化与脱敏：模型输出必须能被 zod 结构校验，
 * 且证据必须能在样本原文/摘要中定位，否则不得落结论。
 */
const { z } = require('zod');
const { CATEGORIES } = require('./rules');

const PROMPT_VERSION = '2026-12-18.v1';

const attributionSchema = z.object({
  category: z.enum(CATEGORIES),
  confidence: z.number().min(0).max(1),
  evidence: z.array(z.object({
    quote: z.string().trim().min(1).max(500),
    located_in: z.enum(['question', 'actual_summary', 'expected_gap', 'content']).optional(),
    offset: z.number().int().min(0).optional(),
  })).max(5).default([]),
  suggestion: z.string().trim().max(1000).default(''),
}).strict();

const SYSTEM_PROMPT = [
  '你是科研 AI 质量归因专家。请只根据给定的失败样本判断根因类别，不得臆造证据。',
  '根因类别必须是以下六类之一：',
  '- prompt_instruction_ambiguous：提示词指令缺失或歧义',
  '- retrieval_recall_insufficient：检索召回不足',
  '- tool_param_error：工具参数错误',
  '- model_capability_limit：模型能力边界',
  '- data_quality：数据质量问题（不可自动提案）',
  '- eval_rubric_mismatch：评测口径不一致（不可自动提案）',
  '证据必须逐字引用样本字段中的原文片段。若证据不足，confidence 必须低于 0.6。',
  '只输出 JSON：{"category":"...","confidence":0.0,"evidence":[{"quote":"...","located_in":"actual_summary"}],"suggestion":"..."}',
].join('\n');

function redactSecrets(text) {
  return String(text ?? '')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/(api[_-]?key|authorization|token)\s*[:=]\s*\S+/gi, '$1=[REDACTED]');
}

/** 构造归因模型调用消息；提示词版本随调用方记录，便于追溯。 */
function buildAttributionPrompt(sample = {}) {
  const payload = {
    question: redactSecrets(sample.question || '').slice(0, 2000),
    actual_summary: redactSecrets(sample.actual_summary || '').slice(0, 4000),
    expected_gap: redactSecrets(sample.expected_gap || '').slice(0, 1000),
    signals: Array.isArray(sample.signals) ? sample.signals.slice(0, 10) : [],
    scene: sample.scene || null,
    source: sample.source || null,
  };
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `失败样本：\n${JSON.stringify(payload, null, 2)}\n\n提示词版本：${PROMPT_VERSION}` },
  ];
}

function extractJson(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function parseAttribution(raw) {
  const json = extractJson(raw);
  if (!json) return { success: false, error: '模型输出不是合法 JSON' };
  const parsed = attributionSchema.safeParse(json);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ') };
  }
  return { success: true, data: parsed.data };
}

const EVIDENCE_FIELDS = ['actual_summary', 'question', 'expected_gap', 'content'];

function locateEvidence(sample, evidence) {
  const quote = String(evidence?.quote || '').trim();
  if (!quote) return false;
  const preferred = evidence.located_in && EVIDENCE_FIELDS.includes(evidence.located_in) ? [evidence.located_in] : EVIDENCE_FIELDS;
  return preferred.some((field) => String(sample?.[field] || '').includes(quote));
}

function sampleToPlain(sample) {
  return sample || {};
}

module.exports = {
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  attributionSchema,
  buildAttributionPrompt,
  parseAttribution,
  locateEvidence,
  redactSecrets,
  sampleToPlain,
};