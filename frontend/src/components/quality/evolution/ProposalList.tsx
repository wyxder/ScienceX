import { useEffect, useState } from 'react';
import { Card, EmptyState, ErrorState, LoadingBlock, Tag, Toolbar } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import { PATCH_TYPE_LABELS, PROPOSAL_STATUS_LABELS, ROOT_CAUSE_LABELS } from '../../../types/rsi';
import type { RsiPatchType, RsiProposalListItem, RsiProposalStatus, RsiRiskLevel } from '../../../types/rsi';
import { ProposalCreateModal } from './ProposalCreateModal';

export interface ProposalListProps {
  refreshKey: number;
  onOpenProposal: (id: string) => void;
  onChanged: () => void;
}

const STATUS_COLOR: Record<RsiProposalStatus, 'green' | 'amber' | 'red' | 'gray'> = {
  draft: 'gray',
  review: 'amber',
  needs_review: 'amber',
  approved: 'green',
  rejected: 'red',
  published: 'green',
  rolled_back: 'gray',
};

const RISK_COLOR: Record<RsiRiskLevel, 'green' | 'amber' | 'red'> = {
  low: 'green',
  medium: 'amber',
  high: 'red',
};

export function ProposalList({ refreshKey, onOpenProposal, onChanged }: ProposalListProps) {
  const [items, setItems] = useState<RsiProposalListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | RsiProposalStatus>('all');
  const [riskFilter, setRiskFilter] = useState<'all' | RsiRiskLevel>('all');
  const [patchFilter, setPatchFilter] = useState<'all' | RsiPatchType>('all');
  const [createOpen, setCreateOpen] = useState(false);

  const load = () => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    rsiApi.proposals
      .list({
        status: statusFilter === 'all' ? undefined : statusFilter,
        risk: riskFilter === 'all' ? undefined : riskFilter,
        patch_type: patchFilter === 'all' ? undefined : patchFilter,
        page_size: 50,
      }, controller.signal)
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message || '加载提案列表失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  };

  useEffect(() => load(), [refreshKey, statusFilter, riskFilter, patchFilter]);

  return (
    <Card pad>
      <div className="row-between items-center mb-3">
        <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>优化提案</h4>
        <button className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
          <Icon name="plus" size={14} /> 创建提案
        </button>
      </div>

      <Toolbar
        left={
          <>
            <select className="input input-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | RsiProposalStatus)}>
              <option value="all">全部状态</option>
              {Object.entries(PROPOSAL_STATUS_LABELS).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
            <select className="input input-sm" value={riskFilter} onChange={(e) => setRiskFilter(e.target.value as 'all' | RsiRiskLevel)}>
              <option value="all">全部风险</option>
              <option value="low">低风险</option>
              <option value="medium">中风险</option>
              <option value="high">高风险</option>
            </select>
            <select className="input input-sm" value={patchFilter} onChange={(e) => setPatchFilter(e.target.value as 'all' | RsiPatchType)}>
              <option value="all">全部补丁类型</option>
              {Object.entries(PATCH_TYPE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </>
        }
        right={<span className="text-xs text-muted">共 {total} 条</span>}
      />

      {loading && items.length === 0 ? (
        <LoadingBlock text="正在加载提案…" />
      ) : error && items.length === 0 ? (
        <ErrorState title="提案列表加载失败" message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="branch"
          title="暂无优化提案"
          description="先从失败归因创建单变量提案，再提交评审与影子回归。"
          action={<button className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>创建第一个提案</button>}
        />
      ) : (
        <>
          <div className="sx-quality-desktop-only" style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ width: '100%', fontSize: 13 }}>
              <thead>
                <tr>
                  <th>提案 ID</th>
                  <th>补丁类型</th>
                  <th>目标对象</th>
                  <th>风险</th>
                  <th>状态</th>
                  <th>双签缺口</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="sx-quality-case-row" onClick={() => onOpenProposal(item.id)} style={{ cursor: 'pointer' }}>
                    <td className="mono text-xs">{item.id}</td>
                    <td><Tag color="gray">{PATCH_TYPE_LABELS[item.patch_type]}</Tag></td>
                    <td className="mono text-xs">{item.target_key}</td>
                    <td><Tag color={RISK_COLOR[item.risk_effective]}>{item.risk_effective}</Tag></td>
                    <td><Tag color={STATUS_COLOR[item.status]}>{PROPOSAL_STATUS_LABELS[item.status]}</Tag></td>
                    <td className="mono text-xs">{item.dual_sign.required ? item.dual_sign.missing : '—'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); onOpenProposal(item.id); }}>
                        详情
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="sx-quality-mobile-only">
            {items.map((item) => (
              <div key={item.id} className="sx-quality-mobile-card" onClick={() => onOpenProposal(item.id)}>
                <div className="row-between items-center">
                  <span className="mono text-xs">{item.id}</span>
                  <Tag color={STATUS_COLOR[item.status]}>{PROPOSAL_STATUS_LABELS[item.status]}</Tag>
                </div>
                <div className="text-sm">{ROOT_CAUSE_LABELS.prompt_instruction_ambiguous === '' ? '' : item.target_key}</div>
                <div className="row-between items-center text-xs text-muted">
                  <span>{PATCH_TYPE_LABELS[item.patch_type]}</span>
                  <Tag color={RISK_COLOR[item.risk_effective]}>{item.risk_effective}</Tag>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <ProposalCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          setCreateOpen(false);
          onChanged();
          onOpenProposal(id);
        }}
      />
    </Card>
  );
}