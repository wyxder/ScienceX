/**
 * 规则分桶：六类可观测信号映射到前四类可提案根因；
 * 数据质量 / 评测口径两类显式标记为不可提案（转人工）。
 * 规则优先于模型归因，命中即不产生模型调用。
 */
const RULE_VERSION = '2026-12-18.v1';

const PROPOSABLE_CATEGORIES = Object.freeze([
  'prompt_instruction_ambiguous',
  'retrieval_recall_insufficient',
  'tool_param_error',
  'model_capability_limit',
]);

const NON_PROPOSABLE_CATEGORIES = Object.freeze(['data_quality', 'eval_rubric_mismatch']);

const CATEGORIES = Object.freeze([...PROPOSABLE_CATEGORIES, ...NON_PROPOSABLE_CATEGORIES]);

// 信号 → 根因（覆盖 spec 要求的 6 类可观测信号，类别只落在四类可提案根因内）
const SIGNAL_RULES = Object.freeze([
  { signal: 'timeout', rule_id: 'rule_timeout', category: 'tool_param_error', confidence: 0.72 },
  { signal: 'empty_retrieval', rule_id: 'rule_empty_retrieval', category: 'retrieval_recall_insufficient', confidence: 0.8 },
  { signal: 'parse_fail', rule_id: 'rule_parse_fail', category: 'tool_param_error', confidence: 0.75 },
  { signal: 'format_invalid', rule_id: 'rule_format_invalid', category: 'prompt_instruction_ambiguous', confidence: 0.78 },
  { signal: 'overreach', rule_id: 'rule_overreach', category: 'prompt_instruction_ambiguous', confidence: 0.82 },
  { signal: 'citation_missing', rule_id: 'rule_citation_missing', category: 'prompt_instruction_ambiguous', confidence: 0.84 },
]);

// 内容类信号优先判定为不可提案类别：这类失败不应通过策略补丁自动修复
const CONTENT_RULES = Object.freeze([
  { signals: ['content_corrupted', 'duplicate_content'], rule_id: 'rule_data_quality', category: 'data_quality', confidence: 0.9 },
  { signals: ['rubric_conflict'], rule_id: 'rule_rubric_mismatch', category: 'eval_rubric_mismatch', confidence: 0.85 },
]);

function pickEvidence(sample) {
  const text = String(sample?.actual_summary || sample?.question || '').trim();
  if (!text) return [];
  return [{ quote: text.slice(0, 80), located_in: sample?.actual_summary ? 'actual_summary' : 'question', offset: 0 }];
}

/**
 * @param {object} sample 失败样本（含 signals / actual_summary / question）
 * @returns {{rule_id:string, rule_version:string, root_cause_category:string, confidence:number, evidence:Array, proposable:boolean}|null}
 */
function matchRule(sample = {}) {
  const signals = Array.isArray(sample.signals) ? sample.signals.map((s) => String(s).trim()) : [];

  for (const rule of CONTENT_RULES) {
    if (rule.signals.some((signal) => signals.includes(signal))) {
      return {
        rule_id: rule.rule_id,
        rule_version: RULE_VERSION,
        root_cause_category: rule.category,
        confidence: rule.confidence,
        evidence: pickEvidence(sample),
        proposable: false,
      };
    }
  }

  for (const rule of SIGNAL_RULES) {
    if (signals.includes(rule.signal)) {
      return {
        rule_id: rule.rule_id,
        rule_version: RULE_VERSION,
        root_cause_category: rule.category,
        confidence: rule.confidence,
        evidence: pickEvidence(sample),
        proposable: PROPOSABLE_CATEGORIES.includes(rule.category),
      };
    }
  }

  return null;
}

function isProposableCategory(category) {
  return PROPOSABLE_CATEGORIES.includes(category);
}

module.exports = {
  RULE_VERSION,
  CATEGORIES,
  PROPOSABLE_CATEGORIES,
  NON_PROPOSABLE_CATEGORIES,
  SIGNAL_RULES,
  matchRule,
  isProposableCategory,
};