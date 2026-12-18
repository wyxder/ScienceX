/* RSI 自进化评测闭环前端类型契约：与 backend/shared/api-schemas.js 及 rsi/* 服务一一对应 */

export type RsiSampleSource = 'eval_case' | 'online_badcase' | 'user_feedback' | 'manual';
export type RsiScene = 'workbench' | 'document' | 'review' | 'writing' | 'chart';
export type RootCauseCategory =
  | 'prompt_instruction_ambiguous'
  | 'retrieval_recall_insufficient'
  | 'tool_param_error'
  | 'model_capability_limit'
  | 'data_quality'
  | 'eval_rubric_mismatch';
export type RsiAttributionStatus = 'pending' | 'pending_confirm' | 'concluded' | 'overridden' | 'invalid';
export type RsiAttributionMethod = 'rule' | 'model' | 'manual';
export type RsiPatchType = 'prompt' | 'retrieval' | 'routing' | 'guard';
export type RsiRiskLevel = 'low' | 'medium' | 'high';
export type RsiProposalStatus = 'draft' | 'review' | 'needs_review' | 'approved' | 'rejected' | 'published' | 'rolled_back';
export type RsiReportStatus = 'running' | 'completed' | 'incomplete' | 'interrupted';
export type RsiConclusion = 'passed' | 'failed' | 'undetermined';
export type RsiReleaseStatus = 'published' | 'abnormal' | 'rolled_back' | 'rollback_failed';
export type RsiVersionStatus = 'pending' | 'active' | 'stable' | 'rolled_back' | 'abnormal';
export type RsiDirection = 'up' | 'down' | 'flat';
export type RsiEvidenceField = 'question' | 'actual_summary' | 'expected_gap' | 'content';

export interface RsiEvidence {
  quote: string;
  located_in?: RsiEvidenceField;
  offset?: number;
}

export interface RsiAttributionRevision {
  prev_category: RootCauseCategory;
  prev_evidence: RsiEvidence[];
  prev_confidence: number;
  category: RootCauseCategory;
  evidence: RsiEvidence[];
  confidence: number;
  reason: string;
  actor_id: string | null;
  at: string;
}

export interface RsiSampleLinks {
  run_id: string | null;
  case_id: string | null;
  session_id: string | null;
  turn_id: string | null;
}

export interface RsiSample {
  id: string;
  source: RsiSampleSource;
  scene: RsiScene;
  links: RsiSampleLinks;
  dedupe_key: string;
  question: string;
  actual_summary: string;
  expected_gap: string;
  signals: string[];
  content_level: 'summary' | 'full';
  content_digest: string;
  content: string | null;
  content_truncated: boolean;
  status: 'active' | 'revoked';
  created_by: string | null;
  created_at: string;
  revoked_at: string | null;
  revoke_reason: string | null;
}

export interface RsiAttribution {
  id: string;
  sample_id: string;
  root_cause_category: RootCauseCategory;
  confidence: number;
  evidence: RsiEvidence[];
  suggestion: string;
  method: RsiAttributionMethod;
  method_detail: {
    rule_id?: string | null;
    rule_version?: string;
    prompt_version?: string | null;
    model?: string | null;
    error?: string;
  };
  status: RsiAttributionStatus;
  proposable: boolean;
  degraded: boolean;
  offline: boolean;
  revisions: RsiAttributionRevision[];
  created_at: string;
  concluded_at: string | null;
  invalidated_reason: string | null;
}

export interface RsiStrategyTarget {
  key: string;
  patch_type: RsiPatchType;
  label: string;
  scene: RsiScene;
  value_type: 'string' | 'number' | 'string_array' | 'regex_array';
  current_value: string | number | string[];
  constraints: { min?: number; max?: number; max_length?: number; max_items?: number; pattern?: string };
  risk: RsiRiskLevel;
  target_digest: string;
}

export interface RsiPolicyVersionSummary {
  version_no: number;
  content_digest: string;
  status: RsiVersionStatus;
  created_at: string;
}

export interface RsiStrategySpace {
  policy_version: RsiPolicyVersionSummary | null;
  targets: RsiStrategyTarget[];
}

export interface RsiPolicyVersion extends RsiPolicyVersionSummary {
  id: string;
  content: Record<string, string | number | string[]>;
  patches: Array<{ proposal_id: string | null; patch_type: RsiPatchType; target_key: string }>;
  scope: { scenes: RsiScene[]; target_keys: string[] };
  prev_version_no: number | null;
  effective_from: string | null;
  effective_to: string | null;
  created_by: string | null;
}

export interface RsiDualSign {
  required: boolean;
  confirmed_by: string[];
  missing: number;
}

export interface RsiApproval {
  approver_id: string | null;
  approver_name: string | null;
  decision: 'approve' | 'reject';
  reason: string;
  at: string;
}

export interface RsiProposal {
  id: string;
  attribution_ids: string[];
  patch_type: RsiPatchType;
  target_key: string;
  target_version_no_at_creation: number;
  target_digest: string;
  diff: { before: string; after: string };
  expected_impact: { metric: string; delta_target: number; guard_risks: string[] };
  risk_effective: RsiRiskLevel;
  risk_reported: RsiRiskLevel;
  rollback_plan: { target_version_no: number; method: 'switch_version' };
  status: RsiProposalStatus;
  state_version: number;
  visible_dataset: 'attribution_set' | 'holdout_partial';
  conflicts_with: string[];
  parallel_of: string | null;
  note: string;
  approvals: RsiApproval[];
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface RsiProposalListItem {
  id: string;
  patch_type: RsiPatchType;
  target_key: string;
  risk_effective: RsiRiskLevel;
  status: RsiProposalStatus;
  state_version: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  dual_sign: RsiDualSign;
}

export interface RsiShadowCaseResult {
  case_id: string;
  scene: RsiScene;
  minimum: number;
  redline: boolean;
  baseline_score: number;
  candidate_score: number;
  delta: number;
  direction: RsiDirection;
  baseline_missing: string[];
  candidate_missing: string[];
  error: string | null;
  baseline_text: string;
  candidate_text: string;
}

export interface RsiGuardMetric {
  key: string;
  baseline: number | null;
  candidate: number | null;
  delta: number;
  applicable: boolean;
}

export interface RsiShadowMetrics {
  average_score: { baseline: number; candidate: number; delta: number };
  guard: RsiGuardMetric[];
}

export interface RsiShadowReport {
  id: string;
  proposal_id: string;
  suite_id: string;
  suite_version: string;
  scorer: string;
  mode: 'template' | 'live';
  offline: boolean;
  model: string | null;
  temperature: number;
  seed: number;
  baseline_version_no: number;
  candidate_version_no: number;
  baseline_id: string;
  baseline_label?: string;
  compatibility: { compatible: boolean; mismatches: Array<{ field: string; baseline: string; candidate: string }> };
  case_results: RsiShadowCaseResult[];
  metrics: RsiShadowMetrics | null;
  gain: number | null;
  regressions: string[];
  new_failures: string[];
  redline_failed_count: number | null;
  sampling: { total_cases: number; executed_cases: number; ratio: number };
  modified_targets: string[];
  conclusion: RsiConclusion | null;
  status: RsiReportStatus;
  interrupt_reason: string | null;
  notes: string[];
  progress: { completed: number; total: number; phase: string };
  created_by: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  created_at: string;
  error: { code: string; message: string } | null;
}

export interface RsiAcceptanceCheck {
  code: 'gain' | 'guard' | 'redline';
  label: string;
  pass: boolean;
  actual: number | null;
  threshold: number;
  detail: string;
  offending_cases?: string[];
}

export interface RsiAcceptanceResult {
  report_id: string | null;
  conclusion: RsiConclusion;
  checks: RsiAcceptanceCheck[];
  can_approve: boolean;
  blockers: string[];
}

export interface RsiSmokeResult {
  report_id: string | null;
  conclusion: 'passed' | 'failed';
  failed_cases: string[];
  at: string;
  error?: string;
}

export interface RsiRelease {
  id: string;
  proposal_id: string;
  report_id: string;
  version_no: number;
  content_digest: string;
  before_snapshot: { version_no: number | null; content: Record<string, string | number | string[]> };
  after_snapshot: { version_no: number; content: Record<string, string | number | string[]> };
  confirmers: string[];
  reason: string;
  status: RsiReleaseStatus;
  smoke: RsiSmokeResult | null;
  rolled_back: {
    at: string;
    operator_id: string | null;
    reason: string;
    failure?: string;
    from_version_no?: number;
    to_version_no?: number;
  } | null;
  rollback_smoke?: RsiSmokeResult | null;
  operator_id: string | null;
  created_at: string;
}

export interface RsiAuditRecord {
  id: string;
  proposal_id: string | null;
  resource_type: string;
  resource_id: string | null;
  action: string;
  actor_id: string | null;
  actor_role: string | null;
  prev_state: string | null;
  next_state: string | null;
  reason: string;
  request_id: string | null;
  duration_ms: number | null;
  detail: Record<string, unknown> | null;
  at: string;
}

export interface RsiProposalDetail {
  proposal: RsiProposal;
  attributions: RsiAttribution[];
  current_report: RsiShadowReport | null;
  report_history: Array<{
    report_id: string;
    created_at: string;
    status: RsiReportStatus;
    conclusion: RsiConclusion | null;
    gain: number | null;
  }>;
  acceptance: RsiAcceptanceResult | null;
  approvals: RsiApproval[];
  dual_sign: RsiDualSign;
  release: RsiRelease | null;
  audit_preview: RsiAuditRecord[];
  visible_dataset: 'attribution_set' | 'holdout_partial';
  holdout_hidden: boolean;
}

export interface RsiOverview {
  kpi: {
    pending_attributions: number;
    open_proposals: number;
    last_gain: { report_id: string; gain: number; sample_size: number; conclusion: RsiConclusion } | null;
    releases_7d: number;
    rollbacks_7d: number;
    redline_blocks_7d: number;
  };
  alerts: Array<{ code: 'DUAL_SIGN_PENDING' | 'SMOKE_ABNORMAL' | 'SHADOW_INTERRUPTED' | 'NO_BASELINE'; count: number; proposal_ids: string[] }>;
  trend: {
    gain: Array<{ at: string; gain: number }>;
    gate_pass_rate: Array<{ at: string; rate: number }>;
  };
  data_freshness: { generated_at: string; sample_size_hint: 'insufficient' | 'ok' };
  config: { gain_threshold: number; guard_tolerance: number; dual_sign_enabled: boolean };
}

export interface RsiConfig {
  gain_threshold: number;
  guard_tolerance: number;
  confidence_threshold: number;
  direction_threshold: number;
  attribution_batch_max: number;
  attribution_timeout_ms: number;
  attribution_concurrency: number;
  attribution_retry: number;
  shadow_stale_ms: number;
  shadow_max_concurrency: number;
  shadow_budget_ms: number;
  dual_sign_enabled: boolean;
  sample_max: number;
  attribution_max: number;
  proposal_max: number;
  report_max: number;
  audit_export_max: number;
  audit_page_max: number;
}

export interface RsiPage<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

/* ---------- 请求体类型（与响应类型分开命名） ---------- */
export interface RsiSampleCreateBody {
  source: RsiSampleSource;
  scene: RsiScene;
  run_id?: string;
  case_id?: string;
  session_id?: string;
  turn_id?: string;
  question: string;
  actual_summary?: string;
  expected_gap?: string;
  content_level?: 'summary' | 'full';
  content?: string;
  failure_signals?: string[];
}

export interface RsiSampleQuery {
  source?: RsiSampleSource;
  scene?: RsiScene;
  status?: 'active' | 'revoked';
  attribution_status?: RsiAttributionStatus | 'unattributed';
  page?: number;
  page_size?: number;
}

export interface RsiAttributionRunBody {
  sample_ids: string[];
  mode?: 'auto' | 'rule_only';
}

export interface RsiAttributionOverrideBody {
  category: RootCauseCategory;
  evidence?: RsiEvidence[];
  confidence: number;
  reason: string;
}

export interface RsiAttributionQuery {
  status?: RsiAttributionStatus;
  category?: RootCauseCategory;
  method?: RsiAttributionMethod;
  sample_id?: string;
  page?: number;
  page_size?: number;
}

export interface RsiProposalCreateBody {
  attribution_ids: string[];
  patch_type: RsiPatchType;
  target_key: string;
  target_keys?: string[];
  target_digest: string;
  diff: { before: string | number; after: string | number };
  expected_impact: { metric: string; delta_target: number; guard_risks?: string[] };
  rollback_plan: { target_version_no: number; method: 'switch_version' };
  risk_reported?: RsiRiskLevel;
  parallel_of?: string;
  note?: string;
}

export interface RsiProposalQuery {
  status?: RsiProposalStatus;
  risk?: RsiRiskLevel;
  patch_type?: RsiPatchType;
  target_key?: string;
  created_by?: string;
  page?: number;
  page_size?: number;
}

export interface RsiShadowStartBody {
  mode?: 'template' | 'live';
  suite_id?: string;
  baseline_id?: string;
  sample_ratio?: number;
  model?: string;
  seed?: number;
}

export interface RsiShadowStartResult {
  report_id: string;
  proposal_id: string;
  status: 'running';
  execution: {
    suite_id: string;
    suite_version: string;
    scorer: string;
    mode: 'template' | 'live';
    model: string | null;
    baseline_version_no: number;
    candidate_version_no: number;
    total_cases: number;
    planned_cases: number;
    sample_ratio: number;
  };
}

export interface RsiApproveBody {
  decision: 'approve' | 'reject';
  reason?: string;
  expected_version?: number;
}

export interface RsiPublishBody {
  reason: string;
  expected_version?: number;
  confirmed_by?: string[];
}

export interface RsiRollbackBody {
  reason: string;
  expected_version?: number;
}

export interface RsiAuditQuery {
  proposal_id?: string;
  actor_id?: string;
  action?: string;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

export interface RsiConfigPatchBody {
  gain_threshold?: number;
  guard_tolerance?: number;
  direction_threshold?: number;
  dual_sign_enabled?: boolean;
}

export const ROOT_CAUSE_LABELS: Record<RootCauseCategory, string> = {
  prompt_instruction_ambiguous: '提示词指令缺失或歧义',
  retrieval_recall_insufficient: '检索召回不足',
  tool_param_error: '工具参数错误',
  model_capability_limit: '模型能力边界',
  data_quality: '数据质量（转人工）',
  eval_rubric_mismatch: '评测口径（转人工）',
};

export const PATCH_TYPE_LABELS: Record<RsiPatchType, string> = {
  prompt: '提示词片段',
  retrieval: '检索参数',
  routing: '模型路由',
  guard: '护栏规则',
};

export const PROPOSAL_STATUS_LABELS: Record<RsiProposalStatus, string> = {
  draft: '草稿',
  review: '待审',
  needs_review: '需复核',
  approved: '已批准',
  rejected: '已拒绝',
  published: '已发布',
  rolled_back: '已回滚',
};