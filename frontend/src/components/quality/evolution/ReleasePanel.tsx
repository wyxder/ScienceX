import { useState } from 'react';
import { Card, Modal, Tag, useToast } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import { useAuth } from '../../../stores/auth';
import type { RsiProposal, RsiProposalDetail } from '../../../types/rsi';

export interface ReleasePanelProps {
  proposal: RsiProposal;
  release: RsiProposalDetail['release'];
  dualSign: RsiProposalDetail['dual_sign'];
  canApprove: boolean;
  onChanged: () => void;
}

type ActionMode = 'publish' | 'rollback' | null;

export function ReleasePanel({ proposal, release, dualSign, canApprove, onChanged }: ReleasePanelProps) {
  const { user } = useAuth();
  const toast = useToast();
  const [mode, setMode] = useState<ActionMode>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roles = user?.roles || [];
  const isApprover = roles.includes('approver') || roles.includes('admin');
  const publishBlocked =
    !isApprover ||
    proposal.status !== 'approved' ||
    !canApprove ||
    (dualSign.required && dualSign.missing > 0) ||
    Boolean(release);

  const canRollback = Boolean(release && ['published', 'abnormal'].includes(release.status));

  const submit = async () => {
    setError(null);
    if (!reason.trim()) {
      setError('必须填写操作理由');
      return;
    }
    if (!mode) return;
    setSubmitting(true);
    try {
      if (mode === 'publish') {
        await rsiApi.proposals.publish(proposal.id, {
          reason: reason.trim(),
          expected_version: proposal.state_version,
        });
        toast('策略已发布并生成新版本', 'ok');
      } else if (release) {
        await rsiApi.releases.rollback(release.id, { reason: reason.trim() });
        toast('已回滚到上一稳定版本', 'ok');
      }
      setMode(null);
      setReason('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card pad>
      <div className="row-between items-center mb-3">
        <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>发布与回滚</h4>
        <Tag color={release ? (release.status === 'published' ? 'green' : release.status === 'abnormal' ? 'red' : 'gray') : 'gray'}>
          {release ? release.status : '未发布'}
        </Tag>
      </div>

      {release?.status === 'abnormal' && (
        <div className="sx-quality-callout danger mb-3">
          <Icon name="alert" size={16} />
          <span>
            发布后冒烟异常（失败用例：{release.smoke?.failed_cases.join('、') || '未知'}），请立即回滚。
          </span>
        </div>
      )}

      {release?.status === 'rollback_failed' && (
        <div className="sx-quality-callout danger mb-3">
          <Icon name="alert" size={16} />
          <span>回滚失败：目标版本快照缺失，需人工介入；后续发布类动作已被拒绝。</span>
        </div>
      )}

      {release && (
        <div className="text-sm text-muted mb-3" style={{ lineHeight: 1.9 }}>
          <div>
            版本：v{release.before_snapshot.version_no ?? '—'} → v{release.after_snapshot.version_no} ·
            指纹 <span className="mono">{release.content_digest.slice(0, 24)}…</span>
          </div>
          <div>确认人：{release.confirmers.join('、') || '—'}</div>
          <div>发布理由：{release.reason}</div>
          <div>
            冒烟：{release.smoke ? (release.smoke.conclusion === 'passed' ? '通过' : `失败（${release.smoke.failed_cases.join('、')}）`) : '未执行'}
          </div>
          {release.rolled_back && (
            <div>
              回滚：v{release.rolled_back.from_version_no} → v{release.rolled_back.to_version_no} · {release.rolled_back.reason}
            </div>
          )}
        </div>
      )}

      {!release && (
        <div className="text-xs text-muted mb-3">
          发布前置：提案已批准、验收三门槛通过{dualSign.required ? `、双签已满（${dualSign.confirmed_by.length}/2）` : ''}。发布失败不会切换生效版本，提案保持已批准。
        </div>
      )}

      <div className="row g-2" style={{ flexWrap: 'wrap' }}>
        <button
          className="btn btn-primary btn-sm"
          onClick={() => { setMode('publish'); setReason(''); setError(null); }}
          disabled={publishBlocked}
          title={publishBlocked ? '需满足「已批准 + 验收通过 + 双签齐备」' : undefined}
        >
          <Icon name="upload" size={14} /> 发布写回
        </button>
        <button
          className="btn btn-danger btn-sm"
          onClick={() => { setMode('rollback'); setReason(''); setError(null); }}
          disabled={!isApprover || !canRollback}
        >
          <Icon name="history" size={14} /> 回滚
        </button>
      </div>

      <Modal
        open={mode !== null}
        onClose={() => setMode(null)}
        title={mode === 'publish' ? '确认发布策略写回？' : '确认回滚到上一稳定版本？'}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, width: '100%' }}>
            <button className="btn btn-ghost" onClick={() => setMode(null)} disabled={submitting}>取消</button>
            <button className={`btn ${mode === 'rollback' ? 'btn-danger' : 'btn-primary'}`} onClick={submit} disabled={submitting}>
              {submitting ? '正在提交…' : mode === 'publish' ? '确认发布' : '确认回滚'}
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {error && (
            <div className="sx-quality-callout danger">
              <Icon name="alert" size={16} />
              <span>{error}</span>
            </div>
          )}
          <div className="text-sm text-muted">
            {mode === 'publish'
              ? '发布会生成新的策略版本快照并切换 active 版本，随后执行发布后冒烟；失败不会产生部分生效。'
              : '回滚只切换版本状态，不修改策略内容；发布记录与提案将标记为已回滚。'}
          </div>
          <div>
            <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>操作理由（必填）</label>
            <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }} />
          </div>
        </div>
      </Modal>
    </Card>
  );
}