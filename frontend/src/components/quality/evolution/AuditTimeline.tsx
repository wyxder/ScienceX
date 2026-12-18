import { useEffect, useState } from 'react';
import { Card, EmptyState, ErrorState, LoadingBlock, Tag, useToast } from '../../ui';
import Icon from '../../Icon';
import { rsiApi, exportRsiAudit } from '../../../api/rsi';
import type { RsiAuditRecord } from '../../../types/rsi';

export interface AuditTimelineProps {
  proposalId?: string;
  refreshKey: number;
}

const ACTION_LABELS: Record<string, string> = {
  sample_collect: '采集样本',
  sample_revoke: '撤销样本',
  attribution_run: '批量归因',
  attribution_override: '人工改判',
  proposal_create: '创建提案',
  proposal_submit: '提交评审',
  proposal_approve: '审批通过',
  proposal_reject: '审批拒绝',
  shadow_started: '发起回归',
  shadow_completed: '回归完成',
  publish: '发布写回',
  smoke: '发布冒烟',
  rollback: '回滚',
  policy_violation_attempt: '违规尝试',
  audit_delete_attempt: '删除审计尝试',
  config_update: '修改门槛',
};

const ACTION_COLOR: Record<string, 'green' | 'amber' | 'red' | 'gray'> = {
  publish: 'green',
  smoke: 'green',
  proposal_approve: 'green',
  rollback: 'amber',
  proposal_reject: 'red',
  policy_violation_attempt: 'red',
  audit_delete_attempt: 'red',
};

export function AuditTimeline({ proposalId, refreshKey }: AuditTimelineProps) {
  const toast = useToast();
  const [items, setItems] = useState<RsiAuditRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [action, setAction] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = () => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    rsiApi.audit
      .list({ proposal_id: proposalId, action: action === 'all' ? undefined : action, page_size: 50 }, controller.signal)
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message || '加载审计流水失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  };

  useEffect(() => load(), [proposalId, action, refreshKey]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await exportRsiAudit({
        proposal_id: proposalId,
        action: action === 'all' ? undefined : action,
        format: 'csv',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `rsi-audit-${Date.now()}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast('审计流水已导出（上限 20000 条）', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : '导出失败', 'err');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Card pad>
      <div className="row-between items-center mb-3">
        <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>审计流水</h4>
        <div className="row g-2">
          <select className="input input-sm" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="all">全部动作</option>
            {Object.entries(ACTION_LABELS).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
          <button className="btn btn-outline btn-sm" onClick={handleExport} disabled={exporting}>
            <Icon name="download" size={14} /> {exporting ? '导出中…' : '导出 CSV'}
          </button>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <LoadingBlock text="正在加载审计流水…" />
      ) : error && items.length === 0 ? (
        <ErrorState title="审计流水加载失败" message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState icon="history" title="暂无审计记录" description="采样、归因、审批、发布与回滚都会留下只追加的审计记录。" />
      ) : (
        <div className="sx-quality-evo-audit">
          {items.map((item) => (
            <div key={item.id} className="sx-quality-evo-audit-row">
              <div className="sx-quality-evo-audit-time">
                {new Date(item.at).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
              </div>
              <div style={{ flex: 1 }}>
                <div className="row g-2 items-center" style={{ flexWrap: 'wrap' }}>
                  <Tag color={ACTION_COLOR[item.action] || 'gray'}>{ACTION_LABELS[item.action] || item.action}</Tag>
                  <span className="mono text-xs">{item.actor_id || 'system'}</span>
                  {item.prev_state || item.next_state ? (
                    <span className="text-xs text-muted">
                      {item.prev_state || '∅'} → {item.next_state || '∅'}
                    </span>
                  ) : null}
                </div>
                {item.reason && <div className="text-xs text-muted mt-1">{item.reason}</div>}
                {item.resource_id && <div className="mono text-xs text-muted">{item.resource_id}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {total > items.length && (
        <div className="text-xs text-muted mt-2">共 {total} 条，当前展示最近 {items.length} 条；导出可获取完整流水。</div>
      )}
    </Card>
  );
}