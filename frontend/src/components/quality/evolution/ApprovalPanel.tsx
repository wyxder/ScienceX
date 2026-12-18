import { useState } from 'react';
import { Card, Tag, useToast } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import { useAuth } from '../../../stores/auth';
import type { RsiDualSign, RsiProposal } from '../../../types/rsi';

export interface ApprovalPanelProps {
  proposal: RsiProposal;
  dualSign: RsiDualSign;
  onChanged: () => void;
}

export function ApprovalPanel({ proposal, dualSign, onChanged }: ApprovalPanelProps) {
  const { user } = useAuth();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | null>(null);

  const roles = user?.roles || [];
  const isApprover = roles.includes('approver') || roles.includes('admin');
  const isCreator = Boolean(user && proposal.created_by === user.id);
  const isReview = proposal.status === 'review';
  const canAct = isApprover && !isCreator && isReview;

  const decide = async (decision: 'approve' | 'reject') => {
    if (decision === 'reject' && !reason.trim()) {
      toast('拒绝必须填写理由', 'err');
      return;
    }
    setSubmitting(decision);
    try {
      await rsiApi.proposals.approval(proposal.id, {
        decision,
        reason: reason.trim() || undefined,
        expected_version: proposal.state_version,
      });
      toast(decision === 'approve' ? '审批已记录' : '提案已拒绝', 'ok');
      setReason('');
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : '审批失败', 'err');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <Card pad>
      <div className="row-between items-center mb-3">
        <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>审批与双签</h4>
        <div className="row g-2">
          <Tag color={proposal.risk_effective === 'high' ? 'red' : proposal.risk_effective === 'medium' ? 'amber' : 'green'}>
            风险 {proposal.risk_effective}
          </Tag>
          <Tag color={dualSign.required ? (dualSign.missing > 0 ? 'amber' : 'green') : 'gray'}>
            {dualSign.required ? `双签 ${dualSign.confirmed_by.length}/2` : '单签'}
          </Tag>
        </div>
      </div>

      {dualSign.required && dualSign.missing > 0 && (
        <div className="sx-quality-callout warning mb-3">
          <Icon name="users" size={16} />
          <span>
            高风险提案还需 {dualSign.missing} 名不同审批人确认（已确认：
            {dualSign.confirmed_by.length ? dualSign.confirmed_by.join('、') : '无'}）
          </span>
        </div>
      )}

      {isCreator && isReview && (
        <div className="sx-quality-callout warning mb-3">
          <Icon name="alert" size={16} />
          <span>你是本提案创建人，不能审批自己的提案。</span>
        </div>
      )}

      <div className="text-sm text-muted mb-2">
        已记录决策：{proposal.approvals.length} 条
        {proposal.approvals.length > 0 && (
          <span>
            （{proposal.approvals.map((item) => `${item.approver_name || item.approver_id}:${item.decision}`).join('，')}）
          </span>
        )}
      </div>

      <textarea
        className="input mb-2"
        rows={2}
        placeholder="审批意见（拒绝时必填）"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        disabled={!canAct || submitting !== null}
      />

      <div className="row g-2" style={{ flexWrap: 'wrap' }}>
        <button
          className="btn btn-primary btn-sm"
          onClick={() => decide('approve')}
          disabled={!canAct || submitting !== null}
          title={!isReview ? '仅待审提案可审批' : !isApprover ? '需要审批人角色' : isCreator ? '不能审批自己创建的提案' : undefined}
        >
          <Icon name="check" size={14} /> {submitting === 'approve' ? '提交中…' : '批准'}
        </button>
        <button
          className="btn btn-danger btn-sm"
          onClick={() => decide('reject')}
          disabled={!canAct || submitting !== null}
        >
          <Icon name="x" size={14} /> {submitting === 'reject' ? '提交中…' : '拒绝'}
        </button>
      </div>
    </Card>
  );
}