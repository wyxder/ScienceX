/* RSI 自进化评测闭环 API client：全部走既有 api<T>()，不改动 client.ts */
import { api, getToken } from './client';
import type {
  RsiAcceptanceResult,
  RsiAttribution,
  RsiAttributionOverrideBody,
  RsiAttributionQuery,
  RsiAttributionRunBody,
  RsiAuditQuery,
  RsiAuditRecord,
  RsiApproveBody,
  RsiConfig,
  RsiConfigPatchBody,
  RsiDualSign,
  RsiOverview,
  RsiPage,
  RsiPolicyVersion,
  RsiProposal,
  RsiProposalCreateBody,
  RsiProposalDetail,
  RsiProposalListItem,
  RsiProposalQuery,
  RsiPublishBody,
  RsiRelease,
  RsiRollbackBody,
  RsiSample,
  RsiSampleCreateBody,
  RsiSampleQuery,
  RsiShadowReport,
  RsiShadowStartBody,
  RsiShadowStartResult,
  RsiStrategySpace,
} from '../types/rsi';

const BASE = import.meta.env.VITE_API_BASE || '/api/v1';

interface RsiSampleListResult extends RsiPage<RsiSample> {
  generated_at: string;
}

interface RsiSampleDetail {
  sample: RsiSample;
  attribution: RsiAttribution | null;
  related_run: { id: string; status: string; average_score: number } | null;
}

interface RsiAttributionDetail {
  attribution: RsiAttribution;
  sample: RsiSample | null;
  revisions: RsiAttribution['revisions'];
}

interface RsiProposalCreateResult {
  proposal: RsiProposal;
  risk_effective: RsiProposalCreateBody['risk_reported'];
  risk_reported: RsiProposalCreateBody['risk_reported'];
  conflicts: Array<{ id: string; status: string; created_by: string | null }>;
}

interface RsiTransitionResult {
  proposal_id: string;
  status: string;
  state_version: number;
  dual_sign?: RsiDualSign;
}

interface RsiApprovalResult {
  proposal_id: string;
  status: string;
  approvals: RsiProposal['approvals'];
  dual_sign: RsiDualSign;
}

interface RsiPublishResult {
  release: RsiRelease;
  policy_version: RsiPolicyVersion;
  smoke: RsiRelease['smoke'];
  degraded: boolean;
}

interface RsiRollbackResult {
  release: RsiRelease;
  policy_version: RsiPolicyVersion;
  smoke: RsiRelease['smoke'];
}

interface RsiReportList {
  items: RsiShadowReport[];
}

interface RsiVersionList {
  items: RsiPolicyVersion[];
}

interface RsiAttributionBatchItem {
  sample_id: string;
  attribution_id: string | null;
  method: RsiAttribution['method'];
  category: string;
  confidence: number | null;
  status: string;
  degraded: boolean;
  offline: boolean;
  latency_ms: number;
}

interface RsiAttributionBatch {
  batch_id: string;
  offline: boolean;
  items: RsiAttributionBatchItem[];
  skipped: Array<{ sample_id: string; reason: string }>;
}

interface RsiConfigPatchResult {
  config: RsiConfig;
  changes: Array<{ key: string; old_value: unknown; new_value: unknown }>;
}

export const rsiApi = {
  overview: (signal?: AbortSignal) => api<RsiOverview>('/rsi/overview', { signal }),

  config: (signal?: AbortSignal) => api<RsiConfig>('/rsi/config', { signal }),

  patchConfig: (body: RsiConfigPatchBody) =>
    api<RsiConfigPatchResult>('/rsi/config', { method: 'PATCH', body }),

  strategySpace: (signal?: AbortSignal) => api<RsiStrategySpace>('/rsi/strategy-space', { signal }),

  samples: {
    list: (query: RsiSampleQuery = {}, signal?: AbortSignal) =>
      api<RsiSampleListResult>('/rsi/samples', { params: { ...query }, signal }),

    get: (id: string, signal?: AbortSignal) =>
      api<RsiSampleDetail>(`/rsi/samples/${encodeURIComponent(id)}`, { signal }),

    create: (body: RsiSampleCreateBody) =>
      api<{ sample: RsiSample; duplicated: boolean }>('/rsi/samples', { method: 'POST', body }),

    revoke: (id: string, reason: string) =>
      api<{ sample_id: string; status: string; invalidated_attributions: string[] }>(
        `/rsi/samples/${encodeURIComponent(id)}/revoke`,
        { method: 'POST', body: { reason } }
      ),
  },

  attributions: {
    run: (body: RsiAttributionRunBody) =>
      api<RsiAttributionBatch>('/rsi/attributions/run', { method: 'POST', body }),

    list: (query: RsiAttributionQuery = {}, signal?: AbortSignal) =>
      api<RsiPage<RsiAttribution>>('/rsi/attributions', { params: { ...query }, signal }),

    get: (id: string, signal?: AbortSignal) =>
      api<RsiAttributionDetail>(`/rsi/attributions/${encodeURIComponent(id)}`, { signal }),

    override: (id: string, body: RsiAttributionOverrideBody) =>
      api<{ attribution: RsiAttribution; revisions_count: number }>(
        `/rsi/attributions/${encodeURIComponent(id)}/override`,
        { method: 'POST', body }
      ),
  },

  proposals: {
    list: (query: RsiProposalQuery = {}, signal?: AbortSignal) =>
      api<RsiPage<RsiProposalListItem>>('/rsi/proposals', { params: { ...query }, signal }),

    get: (id: string, signal?: AbortSignal) =>
      api<RsiProposalDetail>(`/rsi/proposals/${encodeURIComponent(id)}`, { signal }),

    create: (body: RsiProposalCreateBody) =>
      api<RsiProposalCreateResult>('/rsi/proposals', { method: 'POST', body }),

    submit: (id: string, expectedVersion?: number) =>
      api<RsiTransitionResult>(`/rsi/proposals/${encodeURIComponent(id)}/submit`, {
        method: 'POST',
        body: { expected_version: expectedVersion },
      }),

    approval: (id: string, body: RsiApproveBody) =>
      api<RsiApprovalResult>(`/rsi/proposals/${encodeURIComponent(id)}/approvals`, {
        method: 'POST',
        body,
      }),

    shadowReports: (id: string, signal?: AbortSignal) =>
      api<RsiReportList>(`/rsi/proposals/${encodeURIComponent(id)}/shadow-reports`, { signal }),

    acceptance: (id: string, signal?: AbortSignal) =>
      api<RsiAcceptanceResult>(`/rsi/proposals/${encodeURIComponent(id)}/acceptance`, { signal }),

    publish: (id: string, body: RsiPublishBody) =>
      api<RsiPublishResult>(`/rsi/proposals/${encodeURIComponent(id)}/publish`, {
        method: 'POST',
        body,
      }),
  },

  shadow: {
    start: (proposalId: string, body: RsiShadowStartBody) =>
      api<RsiShadowStartResult>(`/rsi/proposals/${encodeURIComponent(proposalId)}/shadow-runs`, {
        method: 'POST',
        body,
      }),

    report: (reportId: string, signal?: AbortSignal) =>
      api<RsiShadowReport>(`/rsi/shadow-reports/${encodeURIComponent(reportId)}`, { signal }),
  },

  releases: {
    list: (query: { proposal_id?: string; status?: string; page?: number; page_size?: number } = {}, signal?: AbortSignal) =>
      api<RsiPage<RsiRelease>>('/rsi/releases', { params: { ...query }, signal }),

    rollback: (releaseId: string, body: RsiRollbackBody) =>
      api<RsiRollbackResult>(`/rsi/releases/${encodeURIComponent(releaseId)}/rollback`, {
        method: 'POST',
        body,
      }),
  },

  policyVersions: {
    list: (signal?: AbortSignal) => api<RsiVersionList>('/rsi/policy-versions', { signal }),

    active: (signal?: AbortSignal) =>
      api<RsiPolicyVersion>('/rsi/policy-versions/active', { signal }),
  },

  audit: {
    list: (query: RsiAuditQuery = {}, signal?: AbortSignal) =>
      api<RsiPage<RsiAuditRecord>>('/rsi/audit', { params: { ...query }, signal }),
  },
};

/**
 * 审计导出走文件流：不能用 api<T>()（它会按 JSON 解析）。
 * 401 时刷新一次令牌后重试。
 */
export async function exportRsiAudit(query: RsiAuditQuery & { format?: 'csv' | 'jsonl' } = {}): Promise<Blob> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  params.set('format', query.format || 'csv');
  const url = `${BASE}/rsi/audit/export?${params.toString()}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!response.ok) {
    throw new Error(`审计导出失败（HTTP ${response.status}）`);
  }
  return response.blob();
}