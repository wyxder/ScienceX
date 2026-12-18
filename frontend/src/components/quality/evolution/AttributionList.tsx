import { useEffect, useState } from 'react';
import { Card, EmptyState, ErrorState, LoadingBlock, Tag, useToast } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import { ROOT_CAUSE_LABELS } from '../../../types/rsi';
import type { RsiAttribution, RsiAttributionStatus } from '../../../types/rsi';
import { AttributionOverrideModal } from './AttributionOverrideModal';

export interface AttributionListProps {
  refreshKey: number;
  onChanged: () => void;
}

const STATUS_TAG: Record<RsiAttributionStatus, { label: string; color: 'green' | 'amber' | 'red' | 'gray' }> = {
  pending: { label: '待归因', color: 'gray' },
  pending_confirm: { label: '待人工确认', color: 'amber' },
  concluded: { label: '已定论', color: 'green' },
  overridden: { label: '已改判', color: 'green' },
  invalid: { label: '已失效', color: 'red' },
};

export function AttributionList({ refreshKey, onChanged }: AttributionListProps) {
  const toast = useToast();
  const [items, setItems] = useState<RsiAttribution[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | RsiAttributionStatus>('all');
  const [running, setRunning] = useState(false);
  const [editing, setEditing] = useState<RsiAttribution | null>(null);

  const load = () => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    rsiApi.attributions
      .list({ status: statusFilter === 'all' ? undefined : statusFilter, page_size: 50 }, controller.signal)
      .then((res) => setItems(res.items))
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message || '加载归因列表失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  };

  useEffect(() => load(), [refreshKey, statusFilter]);

  const runPending = async () => {
    setRunning(true);
    try {
      const pending = await rsiApi.samples.list({ status: 'active', attribution_status: 'unattributed', page_size: 50 });
      const ids = pending.items.map((sample) => sample.id);
      if (!ids.length) {
        toast('没有待归因样本', 'info');
        return;
      }
      const result = await rsiApi.attributions.run({ sample_ids: ids, mode: 'auto' });
      toast(`已归因 ${result.items.length} 条${result.offline ? '（离线规则模式）' : ''}`, 'ok');
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : '批量归因失败', 'err');
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card pad>
      <div className="row-between items-center mb-3">
        <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>失败归因</h4>
        <div className="row g-2">
          <select className="input input-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | RsiAttributionStatus)}>
            <option value="all">全部状态</option>
            <option value="pending">待归因</option>
            <option value="pending_confirm">待人工确认</option>
            <option value="concluded">已定论</option>
            <option value="overridden">已改判</option>
            <option value="invalid">已失效</option>
          </select>
          <button className="btn btn-outline btn-sm" onClick={runPending} disabled={running}>
            <Icon name="zap" size={14} /> {running ? '归因中…' : '归因未处理样本'}
          </button>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <LoadingBlock text="正在加载归因记录…" />
      ) : error && items.length === 0 ? (
        <ErrorState title="归因列表加载失败" message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState icon="inbox" title="暂无归因记录" description="先采集失败样本，再点击「归因未处理样本」。" />
      ) : (
        <div className="sx-quality-desktop-only" style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ width: '100%', fontSize: 13 }}>
            <thead>
              <tr>
                <th>归因 ID</th>
                <th>根因类别</th>
                <th>置信度</th>
                <th>方式</th>
                <th>状态</th>
                <th style={{ textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="mono text-xs">{item.id}</td>
                  <td>
                    <div>{ROOT_CAUSE_LABELS[item.root_cause_category]}</div>
                    <div className="text-xs text-muted mono">{item.root_cause_category}</div>
                  </td>
                  <td className="mono">{item.confidence.toFixed(2)}</td>
                  <td>
                    <div className="row g-1" style={{ flexWrap: 'wrap' }}>
                      <Tag color={item.method === 'rule' ? 'gray' : item.method === 'model' ? 'blue' : 'green'}>
                        {item.method === 'rule' ? '规则' : item.method === 'model' ? '模型' : '人工'}
                      </Tag>
                      {item.degraded && <Tag color="amber">规则兜底</Tag>}
                      {item.offline && <Tag color="gray">离线</Tag>}
                    </div>
                  </td>
                  <td>
                    <Tag color={STATUS_TAG[item.status].color}>{STATUS_TAG[item.status].label}</Tag>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditing(item)}>
                      改判
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="sx-quality-mobile-only">
        {items.map((item) => (
          <div key={item.id} className="sx-quality-mobile-card">
            <div className="row-between items-center">
              <span className="mono text-xs">{item.id}</span>
              <Tag color={STATUS_TAG[item.status].color}>{STATUS_TAG[item.status].label}</Tag>
            </div>
            <div className="text-sm">{ROOT_CAUSE_LABELS[item.root_cause_category]}</div>
            <div className="row-between items-center text-xs text-muted">
              <span>置信度 {item.confidence.toFixed(2)}</span>
              <button className="btn btn-outline btn-sm" onClick={() => setEditing(item)}>改判</button>
            </div>
          </div>
        ))}
      </div>

      <AttributionOverrideModal
        open={Boolean(editing)}
        attribution={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          onChanged();
        }}
      />
    </Card>
  );
}