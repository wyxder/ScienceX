import { Card, EmptyState, Tag } from '../../ui';
import Icon from '../../Icon';
import type { RsiAcceptanceResult } from '../../../types/rsi';

export interface AcceptancePanelProps {
  acceptance: RsiAcceptanceResult | null;
}

export function AcceptancePanel({ acceptance }: AcceptancePanelProps) {
  if (!acceptance || acceptance.checks.length === 0) {
    return (
      <Card pad>
        <div className="row-between items-center mb-2">
          <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>验收门槛</h4>
          <Tag color="gray">尚未回归</Tag>
        </div>
        <EmptyState icon="shield" title="尚无验收结论" description="发起影子回归并完成后，这里会展示三项门槛的命中明细。" />
      </Card>
    );
  }

  return (
    <Card pad>
      <div className="row-between items-center mb-3">
        <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>验收门槛</h4>
        <Tag color={acceptance.can_approve ? 'green' : 'red'}>
          {acceptance.can_approve ? '可进入审批' : '禁止发布'}
        </Tag>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {acceptance.checks.map((check) => (
          <div key={check.code} className="sx-quality-evo-check">
            <div className="row g-2 items-center" style={{ flexWrap: 'wrap' }}>
              <Tag color={check.pass ? 'green' : 'red'}>{check.pass ? '通过' : '未通过'}</Tag>
              <span className="fw-bold text-sm">{check.label}</span>
              <span className="mono text-xs text-muted">
                实际 {check.actual === null ? '—' : Number(check.actual).toFixed(3)} / 门槛 {Number(check.threshold).toFixed(3)}
              </span>
            </div>
            <div className="text-xs text-muted mt-1">{check.detail}</div>
            {check.offending_cases && check.offending_cases.length > 0 && (
              <div className="text-xs mt-1" style={{ color: 'var(--red)' }}>
                命中用例：{check.offending_cases.join('、')}
              </div>
            )}
          </div>
        ))}
      </div>

      {acceptance.blockers.length > 0 && (
        <div className="sx-quality-callout danger mt-3">
          <Icon name="alert" size={16} />
          <span>阻断原因：{acceptance.blockers.join('、')}（不达标不允许发布）</span>
        </div>
      )}
    </Card>
  );
}