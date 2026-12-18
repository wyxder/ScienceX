import { useEffect, useState } from 'react';
import { Card, EmptyState, ErrorState, LoadingBlock, StatRow, Tag } from '../../ui';
import { LineChart } from '../../charts';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import type { RsiOverview } from '../../../types/rsi';

export interface EvolutionOverviewProps {
  refreshKey: number;
  onOpenProposal: (id: string) => void;
}

const ALERT_LABELS: Record<RsiOverview['alerts'][number]['code'], string> = {
  DUAL_SIGN_PENDING: '待双签',
  SMOKE_ABNORMAL: '发布后冒烟异常',
  SHADOW_INTERRUPTED: '影子回归中断',
  NO_BASELINE: '缺少可用基线',
};

export function EvolutionOverview({ refreshKey, onOpenProposal }: EvolutionOverviewProps) {
  const [data, setData] = useState<RsiOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    rsiApi
      .overview(controller.signal)
      .then((res) => setData(res))
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message || '加载闭环概览失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  };

  useEffect(() => load(), [refreshKey]);

  if (loading && !data) return <LoadingBlock text="正在加载自进化闭环概览…" />;
  if (error && !data) return <ErrorState title="闭环概览加载失败" message={error} onRetry={load} />;
  if (!data) return null;

  const { kpi, alerts, trend, data_freshness, config } = data;
  const gainText = kpi.last_gain ? kpi.last_gain.gain.toFixed(3) : '—';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <StatRow
        stats={[
          {
            label: '待处理归因',
            value: kpi.pending_attributions,
            hint: '待归因或待人工确认',
            color: kpi.pending_attributions > 0 ? 'var(--accent)' : undefined,
          },
          {
            label: '开放提案',
            value: kpi.open_proposals,
            hint: '草稿 / 待审 / 已批准',
          },
          {
            label: '最近影子增益',
            value: gainText,
            hint: kpi.last_gain
              ? `样本 ${kpi.last_gain.sample_size} 条 · ${kpi.last_gain.conclusion}`
              : '尚无完成的影子回归',
            color: kpi.last_gain && kpi.last_gain.gain >= config.gain_threshold ? 'var(--brand)' : undefined,
          },
          {
            label: '7 天发布 / 回滚',
            value: `${kpi.releases_7d} / ${kpi.rollbacks_7d}`,
            hint: `红线阻断 ${kpi.redline_blocks_7d} 次`,
          },
        ]}
      />

      <div className="sx-quality-callout info">
        <Icon name="shield" size={16} />
        <span>
          发布门槛：增益 ≥ {config.gain_threshold}、受保护指标降幅 ≤ {config.guard_tolerance}、红线零失败；
          高风险提案{config.dual_sign_enabled ? '强制双签' : '未开启双签'}。离线模板模式的增益仅用于验证闭环链路。
        </span>
      </div>

      {alerts.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {alerts.map((alert) => (
            <div key={alert.code} className="sx-quality-callout warning" style={{ alignItems: 'center' }}>
              <Icon name="alert" size={16} />
              <span style={{ flex: 1 }}>
                {ALERT_LABELS[alert.code]} · {alert.count} 项
              </span>
              <div className="row g-2">
                {alert.proposal_ids.slice(0, 3).map((id) => (
                  <button key={id} className="btn btn-ghost btn-sm" onClick={() => onOpenProposal(id)}>
                    查看 {id}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="sx-quality-grid-2-1">
        <Card pad>
          <div className="row-between items-center mb-3">
            <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>影子回归增益趋势</h4>
            <Tag color={data_freshness.sample_size_hint === 'ok' ? 'green' : 'gray'}>
              {data_freshness.sample_size_hint === 'ok' ? '样本充足' : '样本不足'}
            </Tag>
          </div>
          {data_freshness.sample_size_hint === 'insufficient' || trend.gain.length < 2 ? (
            <EmptyState
              icon="chart"
              title="样本不足，暂不生成趋势结论"
              description="至少需要 2 次完成的影子回归才能展示增益趋势，避免单点数据误导。"
            />
          ) : (
            <LineChart
              height={200}
              series={[{ name: '增益', data: trend.gain.map((item) => item.gain), color: 'var(--brand)' }]}
              labels={trend.gain.map((item) => {
                const d = new Date(item.at);
                return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
              })}
              yFormat={(value) => value.toFixed(3)}
            />
          )}
        </Card>

        <Card pad>
          <div className="row-between items-center mb-3">
            <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>数据新鲜度</h4>
            <span className="text-xs text-muted">
              {new Date(data_freshness.generated_at).toLocaleString()}
            </span>
          </div>
          <div className="text-sm text-muted" style={{ lineHeight: 1.8 }}>
            <div>已完成影子回归：{trend.gain.length} 次</div>
            <div>红线阻断（7 天）：{kpi.redline_blocks_7d} 次</div>
            <div>最近增益：{gainText}</div>
            <div>样本量提示：{data_freshness.sample_size_hint === 'ok' ? '可解读趋势' : '样本不足，禁止据此下结论'}</div>
          </div>
        </Card>
      </div>
    </div>
  );
}