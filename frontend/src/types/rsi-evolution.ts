/* RSI V2 · A→B→C 三层递进前端类型：与 backend/src/routes/rsi-evolution.js 对齐 */

export type RsiSignalType = 'rating' | 'adopt' | 'edit' | 'reject' | 'retry' | 'abandon' | 'preference_set';
export type RsiMemoryType = 'working' | 'episodic' | 'semantic' | 'procedural';
export type RsiEvidenceLevel = 'E1' | 'E2' | 'E3' | 'E4';
export type RsiMemoryStatus = 'active' | 'pending_confirm' | 'superseded' | 'deleted' | 'dormant';

export interface RsiV2Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface RsiFeedbackSignal {
  id: string;
  user_id: string;
  task_id: string | null;
  scene: string;
  signal_type: RsiSignalType;
  payload: Record<string, unknown>;
  signal_weight: number;
  dedupe_key: string;
  created_at: string;
}

export interface RsiUserMemory {
  id: string;
  user_id: string;
  memory_type: RsiMemoryType;
  slot_key: string;
  content: string;
  summary: string | null;
  confidence: number;
  effective_confidence: number;
  evidence_level: RsiEvidenceLevel;
  status: RsiMemoryStatus;
  is_effective: boolean;
  source_refs: string[];
  decay_half_life_days: number;
  last_confirmed_at: string | null;
  created_at: string;
}

export interface RsiUserProfile {
  id: string | null;
  user_id: string;
  domain_tags: string[];
  language: string | null;
  style_prefs: Record<string, string>;
  format_prefs: Record<string, string>;
  confidence: number;
  version: number;
  status: string;
}

export interface RsiPersonalizationEvaluation {
  conclusion: 'passed' | 'failed';
  blockers: string[];
  offline: boolean;
  checks: Array<{ code: string; label: string; actual: number; threshold: number; pass: boolean; simulated: boolean }>;
}

export interface RsiPersonalizationVersion {
  id: string;
  user_id: string;
  version_no: number;
  status: 'active' | 'stable' | 'rolled_back';
  memory_snapshot_digest: string;
  prompt_patch: { system_suffix: string; memory_ids: string[]; memory_count: number };
  evaluation: RsiPersonalizationEvaluation;
  created_at: string;
}

export interface RsiPersonalizationPreview {
  user_id: string;
  profile_version: number;
  patch: {
    system_suffix: string;
    memory_ids: string[];
    memory_snapshot_digest: string;
    budget: { max_tokens: number; used_tokens: number; truncated: boolean };
    memory_count: number;
  };
  evaluation: RsiPersonalizationEvaluation;
}

export interface RsiPreferencePair {
  id: string;
  user_id: string;
  segment_key: string;
  scene: string;
  chosen: string;
  rejected: string;
  source: string;
  label_quality: number;
  pii_redacted: boolean;
  length_bias: boolean;
  status: 'active' | 'withdrawn' | 'expired';
  created_at: string;
}

export interface RsiRewardModel {
  id: string;
  version: string;
  base_model: string;
  segment_key: string;
  metrics: { pairwise_accuracy: number; ece: number; sample_size: number };
  status: 'training' | 'validated' | 'active' | 'retired';
  model_card: Record<string, unknown>;
}

export interface RsiAdapter {
  id: string;
  adapter_version: string;
  base_model: string;
  reward_model_id: string;
  scope: { type: 'user' | 'segment'; key: string };
  status: 'draft' | 'shadow' | 'gray' | 'active' | 'rolled_back';
  rollout_ratio: number;
}

export interface RsiPersonalizationExperiment {
  id: string;
  name: string;
  conclusion: 'running' | 'win' | 'lose' | 'inconclusive';
  p_value: number;
  sample_size: number;
}

export interface RsiTrajectory {
  id: string;
  task_id: string;
  user_id: string;
  scene: string;
  outcome: 'success' | 'partial' | 'failed';
  steps: Array<{ order: number; tool: string; status: string }>;
  created_at: string;
}

export interface RsiSkill {
  id: string;
  namespace: string;
  name: string;
  level: 'atomic' | 'composite' | 'role';
  description: string;
  applicable_scenes: string[];
  steps_template: Array<{ order: number; tool: string }>;
  status: 'draft' | 'validated' | 'active' | 'deprecated';
  active_version?: number;
  created_at: string;
}

export interface RsiSkillUsageStats {
  total_usages: number;
  used_skills: number;
  reuse_rate: number;
  overall_success_rate: number;
  per_skill: Array<{ skill_id: string; skill_name: string; usages: number; success_rate: number }>;
}

export interface RsiLayerStats {
  memoryTotal: number;
  memoryPending: number;
  profileVersion: number;
  pairTotal: number;
  pairActive: number;
  rewardValidated: number;
  adapterActive: number;
  trajectoryTotal: number;
  skillTotal: number;
  skillActive: number;
}