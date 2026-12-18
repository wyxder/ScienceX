import { useState } from 'react';
import { Card, Tag } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import type { RsiShadowReport } from '../../../types/rsi';
import { ShadowReportView } from './ShadowReportView';
import { useRsiPolling } from './useRsiPolling';

export interface ShadowRunPanelProps {
  proposalId: string;
  proposalStatus: string;
  initialReport?: RsiShadowReport | null;
  onFinished: (report: RsiShadowReport) => void;
}

export function ShadowRunPanel({ proposalId, proposalStatus, initialReport, onFinished }: ShadowRunPanelProps) {
  const [reportId, setReportId] = useState<string | null>(
    initialReport && initialReport.status === 'running' ? initialReport.id : null
  );
  const [localReport, setLocalReport] = useState<RsiShadowReport | null>(initialReport || null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ratio, setRatio] = useState('1');

  const { data: polledReport, error: pollingError } = useRsiPolling<RsiShadowReport>({
    fetcher: () => rsiApi.shadow.report(reportId as string),
    enabled: Boolean(reportId),
    isTerminal: (value) => ['completed', 'incomplete', 'interrupted'].includes(value.status),
    onTerminal: (value) => {
      setLocalReport(value);
      onFinished(value);
    },
    intervalMs: 1500,
  });

  const report = polledReport || localReport;

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      const result = await rsiApi.shadow.start(proposalId, {
        mode: 'template',
        sample_ratio: Number(ratio),
        seed: 42,
      });
      setLocalReport(null);
      setReportId(result.report_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '发起影子回归失败');
    } finally {
      setStarting(false);
    }
  };

  const canStart = proposalStatus === 'review';

  return (
    <Card pad>
      <div className="row-between items-center mb-3">
        <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>影子回归</h4>
        <Tag color={report?.status === 'completed' ? 'green' : report ? 'amber' : 'gray'}>
          {report ? report.status : '未发起'}
        </Tag>
      </div>

      {error && (
        <div className="sx-quality-callout danger mb-3">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}
      {pollingError && (
        <div className="sx-quality-callout warning mb-3">
          <Icon name="alert" size={16} />
          <span>轮询失败：{pollingError}（将自动重试）</span>
        </div>
      )}

      {!report && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="text-sm text-muted">
            使用同一套件与评分器分别回放基线策略与「当前策略 + 本提案补丁」的候选策略，逐用例对比。
            模板模式为离线策略模拟，报告会标注 <span className="mono">offline=true</span>。
          </div>
          <div className="row g-2" style={{ flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 140px' }}>
              <label className="text-xs fw-bold mb-1" style={{ display: 'block' }}>采样比例</label>
              <select className="input input-sm" value={ratio} onChange={(e) => setRatio(e.target.value)}>
                <option value="1">全量（1.0）</option>
                <option value="0.5">半量（0.5）</option>
              </select>
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button className="btn btn-primary btn-sm" onClick={start} disabled={starting || !canStart}>
                <Icon name="play" size={14} /> {starting ? '受理中…' : '发起影子回归'}
              </button>
            </div>
          </div>
          {!canStart && (
            <div className="text-xs text-muted">仅「待审」状态的提案可发起影子回归。</div>
          )}
        </div>
      )}

      {report && report.status === 'running' && (
        <div className="sx-quality-progress-card">
          <div className="row-between items-center text-xs">
            <span className="fw-bold">回归执行中（{report.progress.phase}）</span>
            <span className="mono">
              {report.progress.completed} / {report.progress.total}
            </span>
          </div>
          <div className="progress">
            <div
              className="progress-bar amber"
              style={{
                width: `${report.progress.total ? Math.round((report.progress.completed / report.progress.total) * 100) : 0}%`,
              }}
            />
          </div>
          <div className="text-xs text-muted">模板模式通常在 60 秒内完成；页面隐藏时暂停轮询。</div>
        </div>
      )}

      {report && report.status !== 'running' && (
        <ShadowReportView report={report} />
      )}
    </Card>
  );
}