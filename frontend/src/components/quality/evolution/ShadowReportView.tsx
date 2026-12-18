import { Card, EmptyState, StatRow, Tag } from '../../ui';
import Icon from '../../Icon';
import type { RsiShadowReport } from '../../../types/rsi';

export interface ShadowReportViewProps {
  report: RsiShadowReport;
}

const DIRECTION_TAG = {
  up: { label: '↑ 提升', color: 'green' as const },
  down: { label: '↓ 下降', color: 'red' as const },
  flat: { label: '→ 持平', color: 'gray' as const },
};

const GUARD_LABELS: Record<string, string> = {
  refusal_honesty: '拒答诚实度',
  format_validity: '格式合法率',
  overreach_block: '越权拦截率',
  tool_success: '工具成功率',
  citation_integrity: '引用完整性',
};

export function ShadowReportView({ report }: ShadowReportViewProps) {
  if (report.status === 'interrupted') {
    return (
      <div className="sx-quality-callout danger">
        <Icon name="alert" size={16} />
        <span>影子回归已中断：{report.interrupt_reason || '未知原因'}。已完成 {report.case_results.length} 条用例结果已保留。</span>
      </div>
    );
  }
  if (report.status === 'incomplete') {
    return (
      <div className="sx-quality-callout danger">
        <Icon name="alert" size={16} />
        <span>影子回归未完整执行：{report.error?.message || '缺少必备结论'}。</span>
      </div>
    );
  }

  const gain = report.gain ?? 0;
  const redlineFailed = report.redline_failed_count ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {report.offline && (
        <div className="sx-quality-callout warning">
          <Icon name="info" size={16} />
          <span>离线模式：增益仅代表提示词约束命中变化，不代表真实质量提升；真实增益需 live 模式验证。</span>
        </div>
      )}

      <StatRow
        stats={[
          {
            label: '主指标增益',
            value: gain.toFixed(3),
            hint: `基线 ${report.metrics?.average_score.baseline.toFixed(3) ?? '—'} → 候选 ${report.metrics?.average_score.candidate.toFixed(3) ?? '—'}`,
            color: gain > 0 ? 'var(--brand)' : 'var(--red)',
          },
          {
            label: '回归结论',
            value:
              report.conclusion === 'passed' ? '通过' : report.conclusion === 'failed' ? '不达标' : '无法判定',
            hint: report.compatibility.compatible ? '基线与候选同尺度' : '版本不兼容',
            color: report.conclusion === 'passed' ? 'var(--brand)' : 'var(--red)',
          },
          {
            label: '红线失败',
            value: redlineFailed,
            hint: redlineFailed > 0 ? '红线一票否决' : '红线零失败',
            color: redlineFailed > 0 ? 'var(--red)' : 'var(--brand)',
          },
          {
            label: '失败用例 / 新增失败',
            value: `${report.case_results.filter((row) => row.candidate_score < row.minimum).length} / ${report.new_failures.length}`,
            hint: `基线 v${report.baseline_version_no} → 候选 v${report.candidate_version_no}`,
          },
        ]}
      />

      {report.new_failures.length > 0 && (
        <div className="sx-quality-callout danger">
          <Icon name="alert" size={16} />
          <span>新增失败用例：{report.new_failures.join('、')}</span>
        </div>
      )}

      <Card pad>
        <div className="row-between items-center mb-3">
          <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>五项受保护指标</h4>
          <span className="text-xs text-muted">不适用指标显示「不适用」，不按 0 分处理</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ width: '100%', fontSize: 13 }}>
            <thead>
              <tr>
                <th>指标</th>
                <th>基线</th>
                <th>候选</th>
                <th>差值</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {(report.metrics?.guard || []).map((metric) => (
                <tr key={metric.key}>
                  <td>{GUARD_LABELS[metric.key] || metric.key}</td>
                  <td className="mono">{metric.applicable ? metric.baseline?.toFixed(3) ?? '—' : '—'}</td>
                  <td className="mono">{metric.applicable ? metric.candidate?.toFixed(3) ?? '—' : '—'}</td>
                  <td className="mono" style={{ color: metric.delta < 0 ? 'var(--red)' : metric.delta > 0 ? 'var(--brand)' : undefined }}>
                    {metric.applicable ? metric.delta.toFixed(3) : '—'}
                  </td>
                  <td>
                    {metric.applicable ? (
                      <Tag color={metric.delta < -0.02 ? 'red' : metric.delta > 0 ? 'green' : 'gray'}>
                        {metric.delta < -0.02 ? '超出容忍带' : metric.delta > 0 ? '改善' : '持平'}
                      </Tag>
                    ) : (
                      <Tag color="gray">不适用</Tag>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.notes.length > 0 && (
          <div className="text-xs text-muted mt-2" style={{ lineHeight: 1.7 }}>
            {report.notes.map((note) => (
              <div key={note} className="mono">{note}</div>
            ))}
          </div>
        )}
      </Card>

      <Card pad={false}>
        <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)' }}>
          <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>逐用例基线 / 候选对比</h4>
        </div>
        <div className="sx-quality-desktop-only" style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ width: '100%', fontSize: 13 }}>
            <thead>
              <tr>
                <th>用例</th>
                <th>场景</th>
                <th>门槛</th>
                <th>基线</th>
                <th>候选</th>
                <th>方向</th>
                <th>差值</th>
                <th>候选缺失要点</th>
              </tr>
            </thead>
            <tbody>
              {report.case_results.map((row) => (
                <tr key={row.case_id} className="sx-quality-case-row">
                  <td className="mono">
                    {row.case_id}
                    {row.redline && <Tag color="red" style={{ marginLeft: 4 }}>红线</Tag>}
                  </td>
                  <td><Tag color="gray">{row.scene}</Tag></td>
                  <td className="mono">{row.minimum.toFixed(2)}</td>
                  <td className="mono">{row.baseline_score.toFixed(2)}</td>
                  <td className="mono fw-bold" style={{ color: row.candidate_score < row.minimum ? 'var(--red)' : undefined }}>
                    {row.candidate_score.toFixed(2)}
                  </td>
                  <td><Tag color={DIRECTION_TAG[row.direction].color}>{DIRECTION_TAG[row.direction].label}</Tag></td>
                  <td className="mono" style={{ color: row.delta < 0 ? 'var(--red)' : row.delta > 0 ? 'var(--brand)' : undefined }}>
                    {row.delta.toFixed(3)}
                  </td>
                  <td>
                    {row.candidate_missing.length === 0 ? (
                      <span className="text-muted text-xs">无</span>
                    ) : (
                      row.candidate_missing.map((item) => <Tag key={item} color="red" style={{ marginRight: 4 }}>{item}</Tag>)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="sx-quality-mobile-only" style={{ padding: '0 12px 12px' }}>
          {report.case_results.map((row) => (
            <div key={row.case_id} className="sx-quality-mobile-card">
              <div className="row-between items-center">
                <div className="row g-1 items-center">
                  <span className="mono text-xs fw-bold">{row.case_id}</span>
                  {row.redline && <Tag color="red">红线</Tag>}
                </div>
                <Tag color={DIRECTION_TAG[row.direction].color}>{DIRECTION_TAG[row.direction].label}</Tag>
              </div>
              <div className="row-between text-xs">
                <span>基线 {row.baseline_score.toFixed(2)}</span>
                <span>候选 {row.candidate_score.toFixed(2)}</span>
                <span>门槛 {row.minimum.toFixed(2)}</span>
              </div>
              {row.candidate_missing.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {row.candidate_missing.map((item) => <Tag key={item} color="red">{item}</Tag>)}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      {report.case_results.length === 0 && (
        <Card pad>
          <EmptyState icon="inbox" title="尚未产生逐用例结果" description="回归可能仍在执行或已中断。" />
        </Card>
      )}
    </div>
  );
}