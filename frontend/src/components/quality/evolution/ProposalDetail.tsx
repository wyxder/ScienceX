import { useEffect, useState } from 'react';
import { Card, ErrorState, LoadingBlock, Tag, useToast } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import { PATCH_TYPE_LABELS, PROPOSAL_STATUS_LABELS, ROOT_CAUSE_LABELS } from '../../../types/rsi';
import type { RsiProposalDetail } from '../../../types/rsi';
import { AcceptancePanel } from './AcceptancePanel';
import { ApprovalPanel } from './ApprovalPanel';
import { AuditTimeline } from './AuditTimeline';
import { ReleasePanel } from './ReleasePanel';
import { ShadowRunPanel } from './ShadowRunPanel';

export interface ProposalDetailProps {
  proposalId: string;
  refreshKey: number;
  onBack: () => void;
  onChanged: () => void;
}

export function ProposalDetail({ proposalId, refreshKey, onBack, onChanged }: ProposalDetailProps) {
  const toast = useToast();
  const [detail, setDetail] = useState<RsiProposalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    rsiApi.proposals
      .get(proposalId, controller.signal)
      .then((res) => setDetail(res))
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message || '加载提案详情失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  };

  useEffect(() => load(), [proposalId, refreshKey]);

  const submitReview = async () => {
    if (!detail) return;
    setSubmitting(true);
    try {
      await rsiApi.proposals.submit(detail.proposal.id, detail.proposal.state_version);
      toast('已提交评审，可发起影子回归', 'ok');
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : '提交评审失败', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !detail) return <LoadingBlock text="正在加载提案全链路详情…" />;
  if (error && !detail) return <ErrorState title="提案详情加载失败" message={error} onRetry={load} />;
  if (!detail) return null;

  const { proposal, attributions, current_report, acceptance, dual_sign, release } = detail;
  const canSubmit = ['draft', 'needs_review'].includes(proposal.status);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="sx-quality-detail-top">
        <div className="sx-quality-detail-title">
          <button className="btn btn-ghost btn-sm" onClick={onBack}>
            <Icon name="arrowRight" size={16} style={{ transform: 'rotate(180deg)' }} /> 返回
          </button>
          <span className="mono fw-bold text-sm">{proposal.id}</span>
          <Tag color={proposal.status === 'approved' || proposal.status === 'published' ? 'green' : proposal.status === 'rejected' ? 'red' : 'amber'}>
            {PROPOSAL_STATUS_LABELS[proposal.status]}
          </Tag>
          <Tag color={proposal.risk_effective === 'high' ? 'red' : proposal.risk_effective === 'medium' ? 'amber' : 'green'}>
            风险 {proposal.risk_effective}
          </Tag>
        </div>
        <div className="sx-quality-actions">
          {canSubmit && (
            <button className="btn btn-primary btn-sm" onClick={submitReview} disabled={submitting}>
              <Icon name="send" size={14} /> {submitting ? '提交中…' : '提交评审'}
            </button>
          )}
          <button className="btn btn-outline btn-sm" onClick={load} title="刷新详情">
            <Icon name="refresh" size={14} />
          </button>
        </div>
      </div>

      <Card pad>
        <div className="row-between items-center mb-2">
          <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>提案概要</h4>
          <span className="text-xs text-muted">状态版本 v{proposal.state_version}</span>
        </div>
        <div className="text-sm" style={{ lineHeight: 1.9 }}>
          <div>补丁类型：{PATCH_TYPE_LABELS[proposal.patch_type]}</div>
          <div>目标对象：<span className="mono">{proposal.target_key}</span></div>
          <div>创建人：{proposal.created_by || '—'}</div>
          <div>
            双签：{dual_sign.required ? `${dual_sign.confirmed_by.length}/2（缺 ${dual_sign.missing}）` : '不需要'}
          </div>
        </div>
        {proposal.conflicts_with.length > 0 && (
          <div className="sx-quality-callout warning mt-2">
            <Icon name="alert" size={16} />
            <span>同目标冲突提案：{proposal.conflicts_with.join('、')}</span>
          </div>
        )}
        <div className="sx-quality-evo-diff mt-3">
          <div>
            <div className="text-xs text-muted mb-1">原值（before）</div>
            <pre className="sx-quality-pre">{proposal.diff.before}</pre>
          </div>
          <div>
            <div className="text-xs text-muted mb-1">新值（after）</div>
            <pre className="sx-quality-pre">{proposal.diff.after}</pre>
          </div>
        </div>
      </Card>

      <Card pad>
        <div className="row-between items-center mb-2">
          <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>依据归因</h4>
          <span className="text-xs text-muted">{attributions.length} 条</span>
        </div>
        {attributions.length === 0 ? (
          <div className="text-sm text-muted">无关联归因。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {attributions.map((item) => (
              <div key={item.id} className="sx-quality-mobile-card" style={{ marginBottom: 0 }}>
                <div className="row-between items-center">
                  <span className="mono text-xs">{item.id}</span>
                  <Tag color="gray">{ROOT_CAUSE_LABELS[item.root_cause_category]}</Tag>
                </div>
                <div className="text-xs text-muted">置信度 {item.confidence.toFixed(2)} · {item.method}</div>
                {item.evidence?.length > 0 && (
                  <div className="text-xs">证据：{item.evidence.map((evidence) => `「${evidence.quote}」`).join(' ')}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <ShadowRunPanel
        proposalId={proposal.id}
        proposalStatus={proposal.status}
        initialReport={current_report}
        onFinished={() => onChanged()}
      />

      <AcceptancePanel acceptance={acceptance} />

      <ApprovalPanel proposal={proposal} dualSign={dual_sign} onChanged={onChanged} />

      <ReleasePanel
        proposal={proposal}
        release={release}
        dualSign={dual_sign}
        canApprove={Boolean(acceptance?.can_approve)}
        onChanged={onChanged}
      />

      <AuditTimeline proposalId={proposal.id} refreshKey={refreshKey} />
    </div>
  );
}