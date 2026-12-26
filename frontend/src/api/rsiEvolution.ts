/* RSI V2 · A→B→C 三层递进 API client：全部复用既有 api<T>() */
import { api } from './client';
import type {
  RsiAdapter,
  RsiFeedbackSignal,
  RsiPersonalizationExperiment,
  RsiPersonalizationPreview,
  RsiPersonalizationVersion,
  RsiPreferencePair,
  RsiRewardModel,
  RsiSkill,
  RsiSkillUsageStats,
  RsiTrajectory,
  RsiUserMemory,
  RsiUserProfile,
  RsiV2Page,
} from '../types/rsi-evolution';

export const rsiEvolutionApi = {
  feedback: {
    signal: (body: {
      user_id?: string;
      task_id?: string;
      scene: string;
      signal_type: string;
      payload?: Record<string, unknown>;
      dedupe_key?: string;
    }) => api<{ signal: RsiFeedbackSignal; duplicated: boolean }>('/rsi/feedback/signals', { method: 'POST', body }),
  },

  users: {
    profile: (userId: string, signal?: AbortSignal) =>
      api<RsiUserProfile>(`/rsi/users/${encodeURIComponent(userId)}/profile`, { signal }),

    patchProfile: (userId: string, body: Partial<Pick<RsiUserProfile, 'domain_tags' | 'language' | 'style_prefs' | 'format_prefs'>>) =>
      api<RsiUserProfile>(`/rsi/users/${encodeURIComponent(userId)}/profile`, { method: 'PATCH', body }),

    memories: (userId: string, query: { memory_type?: string; status?: string; page?: number; page_size?: number } = {}, signal?: AbortSignal) =>
      api<RsiV2Page<RsiUserMemory>>(`/rsi/users/${encodeURIComponent(userId)}/memories`, { params: query, signal }),

    addMemory: (userId: string, body: {
      memory_type: string;
      slot_key?: string;
      content: string;
      summary?: string;
      evidence_level?: string;
    }) => api<{ memory: RsiUserMemory }>(`/rsi/users/${encodeURIComponent(userId)}/memories`, { method: 'POST', body }),

    patchMemory: (memoryId: string, body: { content?: string; summary?: string; confidence?: number; confirm?: boolean }) =>
      api<RsiUserMemory>(`/rsi/memories/${encodeURIComponent(memoryId)}`, { method: 'PATCH', body }),

    deleteMemory: (memoryId: string) =>
      api<{ memory_id: string; status: string; effective_ms: number }>(`/rsi/memories/${encodeURIComponent(memoryId)}`, { method: 'DELETE' }),

    preview: (userId: string, body: { scene?: string; query?: string; max_tokens?: number } = {}) =>
      api<RsiPersonalizationPreview>(`/rsi/users/${encodeURIComponent(userId)}/personalization/preview`, { method: 'POST', body }),

    publishVersion: (userId: string, body: { opt_in: true; approved_by?: string[]; scene?: string; query?: string }) =>
      api<{ version: RsiPersonalizationVersion }>(`/rsi/users/${encodeURIComponent(userId)}/personalization/versions`, { method: 'POST', body }),

    rollbackVersion: (versionId: string, reason: string) =>
      api<{ version: RsiPersonalizationVersion }>(`/rsi/personalization/versions/${encodeURIComponent(versionId)}/rollback`, {
        method: 'POST',
        body: { reason },
      }),
  },

  preferencePairs: {
    list: (query: { user_id?: string; source?: string; status?: string; page?: number; page_size?: number } = {}, signal?: AbortSignal) =>
      api<RsiV2Page<RsiPreferencePair>>('/rsi/preference-pairs', { params: query, signal }),

    create: (body: {
      user_id?: string;
      segment_key?: string;
      scene?: string;
      source: string;
      chosen: string;
      rejected: string;
      label_quality?: number;
    }) => api<{ pair: RsiPreferencePair }>('/rsi/preference-pairs', { method: 'POST', body }),

    withdraw: (pairId: string, reason: string) =>
      api<{ pair: RsiPreferencePair }>(`/rsi/preference-pairs/${encodeURIComponent(pairId)}/withdraw`, {
        method: 'POST',
        body: { reason },
      }),
  },

  rewardModels: {
    train: (body: { segment_key?: string; base_model?: string; sample_size?: number }) =>
      api<{ model: RsiRewardModel }>('/rsi/reward-models/train', { method: 'POST', body }),

    list: (query: { status?: string; segment_key?: string } = {}, signal?: AbortSignal) =>
      api<RsiV2Page<RsiRewardModel>>('/rsi/reward-models', { params: query, signal }),

    get: (id: string, signal?: AbortSignal) =>
      api<RsiRewardModel>(`/rsi/reward-models/${encodeURIComponent(id)}`, { signal }),
  },

  adapters: {
    register: (body: { reward_model_id: string; base_model?: string; scope: { type: 'user' | 'segment'; key: string } }) =>
      api<{ adapter: RsiAdapter }>('/rsi/adapters', { method: 'POST', body }),

    list: (query: { status?: string; scope_type?: string; scope_key?: string } = {}, signal?: AbortSignal) =>
      api<RsiV2Page<RsiAdapter>>('/rsi/adapters', { params: query, signal }),

    gray: (id: string, rolloutRatio: number) =>
      api<{ adapter: RsiAdapter }>(`/rsi/adapters/${encodeURIComponent(id)}/gray`, { method: 'POST', body: { rollout_ratio: rolloutRatio } }),

    rollback: (id: string, reason: string) =>
      api<{ adapter: RsiAdapter }>(`/rsi/adapters/${encodeURIComponent(id)}/rollback`, { method: 'POST', body: { reason } }),
  },

  experiments: {
    create: (body: {
      name: string;
      hypothesis?: string;
      groups: Array<{ name: string; score: number; sample_size: number }>;
      metrics?: Record<string, unknown>;
    }) => api<{ experiment: RsiPersonalizationExperiment }>('/rsi/experiments', { method: 'POST', body }),

    get: (id: string, signal?: AbortSignal) =>
      api<RsiPersonalizationExperiment>(`/rsi/experiments/${encodeURIComponent(id)}`, { signal }),
  },

  trajectories: {
    collect: (body: {
      task_id: string;
      scene: string;
      outcome: string;
      plan?: Record<string, unknown>;
      steps: Array<{ tool: string; params?: Record<string, unknown>; observation?: string; status?: string }>;
      user_feedback?: Record<string, unknown>;
    }) => api<{ trajectory: RsiTrajectory }>('/rsi/trajectories', { method: 'POST', body }),

    list: (query: { user_id?: string; scene?: string; outcome?: string; page?: number; page_size?: number } = {}, signal?: AbortSignal) =>
      api<RsiV2Page<RsiTrajectory>>('/rsi/trajectories', { params: query, signal }),

    get: (id: string, signal?: AbortSignal) =>
      api<RsiTrajectory>(`/rsi/trajectories/${encodeURIComponent(id)}`, { signal }),

    reflect: (id: string) =>
      api<{ reflection: { questions: Array<{ question: string; answer: string }>; suggested_skill: Record<string, unknown> } }>(
        `/rsi/trajectories/${encodeURIComponent(id)}/reflect`,
        { method: 'POST', body: {} }
      ),
  },

  skills: {
    draft: (body: { trajectory_ids: string[]; name?: string; level?: string; description?: string }) =>
      api<{ skill: RsiSkill }>('/rsi/skills/draft', { method: 'POST', body }),

    list: (query: { namespace?: string; level?: string; status?: string; page?: number; page_size?: number } = {}, signal?: AbortSignal) =>
      api<RsiV2Page<RsiSkill>>('/rsi/skills', { params: query, signal }),

    get: (id: string, signal?: AbortSignal) =>
      api<{ skill: RsiSkill; versions: unknown[]; usages: unknown[] }>(`/rsi/skills/${encodeURIComponent(id)}`, { signal }),

    validate: (id: string) =>
      api<{ report: { passed: boolean; score: number; checks: unknown[] } }>(`/rsi/skills/${encodeURIComponent(id)}/validate`, {
        method: 'POST',
        body: {},
      }),

    publish: (id: string, reason: string) =>
      api<{ skill: RsiSkill }>(`/rsi/skills/${encodeURIComponent(id)}/publish`, { method: 'POST', body: { reason } }),

    rollback: (id: string, toVersion?: number, reason?: string) =>
      api<{ skill: RsiSkill }>(`/rsi/skills/${encodeURIComponent(id)}/rollback`, {
        method: 'POST',
        body: { to_version: toVersion, reason },
      }),

    deprecate: (id: string, reason: string) =>
      api<{ skill: RsiSkill }>(`/rsi/skills/${encodeURIComponent(id)}/deprecate`, { method: 'POST', body: { reason } }),

    search: (query: { q?: string; scene?: string; limit?: number }, signal?: AbortSignal) =>
      api<{ plan: Array<{ skill_id: string; name: string; version: number }> }>('/rsi/skills/search', { params: query, signal }),
  },

  skillUsages: {
    record: (body: { skill_id: string; task_id?: string; success: boolean; duration_ms?: number; user_edit_distance?: number }) =>
      api<{ usage: unknown }>('/rsi/skill-usages', { method: 'POST', body }),

    stats: (query: { skill_id?: string } = {}, signal?: AbortSignal) =>
      api<RsiSkillUsageStats>('/rsi/skill-usages/stats', { params: query, signal }),
  },
};