import { useState } from 'react';
import { Card, useToast } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import type { RsiSampleCreateBody, RsiSampleSource, RsiScene } from '../../../types/rsi';

export interface SampleIntakePanelProps {
  onCollected: (sampleId: string) => void;
}

const SIGNALS = ['timeout', 'empty_retrieval', 'parse_fail', 'format_invalid', 'overreach', 'citation_missing'];

export function SampleIntakePanel({ onCollected }: SampleIntakePanelProps) {
  const toast = useToast();
  const [source, setSource] = useState<RsiSampleSource>('eval_case');
  const [scene, setScene] = useState<RsiScene>('document');
  const [runId, setRunId] = useState('');
  const [caseId, setCaseId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [turnId, setTurnId] = useState('');
  const [question, setQuestion] = useState('');
  const [actualSummary, setActualSummary] = useState('');
  const [expectedGap, setExpectedGap] = useState('');
  const [signals, setSignals] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleSignal = (signal: string) => {
    setSignals((prev) => (prev.includes(signal) ? prev.filter((item) => item !== signal) : [...prev, signal]));
  };

  const buildBody = (): RsiSampleCreateBody => {
    const body: RsiSampleCreateBody = {
      source,
      scene,
      question: question.trim(),
      actual_summary: actualSummary.trim(),
      expected_gap: expectedGap.trim() || undefined,
      content_level: 'summary',
      failure_signals: signals.length ? signals : undefined,
    };
    if (source === 'eval_case') {
      body.run_id = runId.trim() || undefined;
      body.case_id = caseId.trim() || undefined;
    } else if (source === 'online_badcase' || source === 'user_feedback') {
      body.session_id = sessionId.trim() || undefined;
      body.turn_id = turnId.trim() || undefined;
    }
    return body;
  };

  const submit = async () => {
    setError(null);
    if (!question.trim()) {
      setError('请填写失败问题');
      return;
    }
    if (source === 'eval_case' && (!runId.trim() || !caseId.trim())) {
      setError('评测来源必须填写运行 ID 与用例 ID');
      return;
    }
    if (['online_badcase', 'user_feedback'].includes(source) && (!sessionId.trim() || !turnId.trim())) {
      setError('线上来源必须填写会话 ID 与轮次 ID');
      return;
    }
    setSubmitting(true);
    try {
      const result = await rsiApi.samples.create(buildBody());
      toast(result.duplicated ? '该失败样本已存在，未重复采集' : '失败样本已采集', result.duplicated ? 'info' : 'ok');
      onCollected(result.sample.id);
      if (!result.duplicated) {
        setQuestion('');
        setActualSummary('');
        setExpectedGap('');
        setSignals([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '采集失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card pad>
      <div className="row-between items-center mb-3">
        <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>失败样本采集</h4>
        <span className="text-xs text-muted">重复采集自动幂等</span>
      </div>

      {error && (
        <div className="sx-quality-callout danger mb-3">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="row g-2" style={{ flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 150px' }}>
            <label className="text-xs fw-bold mb-1" style={{ display: 'block' }}>来源</label>
            <select className="input input-sm" value={source} onChange={(e) => setSource(e.target.value as RsiSampleSource)}>
              <option value="eval_case">评测用例</option>
              <option value="online_badcase">线上坏例</option>
              <option value="user_feedback">用户反馈</option>
              <option value="manual">人工补录</option>
            </select>
          </div>
          <div style={{ flex: '1 1 150px' }}>
            <label className="text-xs fw-bold mb-1" style={{ display: 'block' }}>场景</label>
            <select className="input input-sm" value={scene} onChange={(e) => setScene(e.target.value as RsiScene)}>
              <option value="workbench">工作台</option>
              <option value="document">文档问答</option>
              <option value="review">评审</option>
              <option value="writing">写作</option>
              <option value="chart">图表</option>
            </select>
          </div>
        </div>

        {source === 'eval_case' && (
          <div className="row g-2" style={{ flexWrap: 'wrap' }}>
            <input className="input input-sm" style={{ flex: '1 1 160px' }} placeholder="运行 ID (evr_…)" value={runId} onChange={(e) => setRunId(e.target.value)} />
            <input className="input input-sm" style={{ flex: '1 1 120px' }} placeholder="用例 ID (citation)" value={caseId} onChange={(e) => setCaseId(e.target.value)} />
          </div>
        )}

        {['online_badcase', 'user_feedback'].includes(source) && (
          <div className="row g-2" style={{ flexWrap: 'wrap' }}>
            <input className="input input-sm" style={{ flex: '1 1 160px' }} placeholder="会话 ID" value={sessionId} onChange={(e) => setSessionId(e.target.value)} />
            <input className="input input-sm" style={{ flex: '1 1 120px' }} placeholder="轮次 ID" value={turnId} onChange={(e) => setTurnId(e.target.value)} />
          </div>
        )}

        <input className="input input-sm" placeholder="失败问题（必填）" value={question} onChange={(e) => setQuestion(e.target.value)} />
        <textarea className="input" rows={2} placeholder="实际结果摘要（例如：给出了页码但无法在原文定位）" value={actualSummary} onChange={(e) => setActualSummary(e.target.value)} />
        <input className="input input-sm" placeholder="期望差异（可选）" value={expectedGap} onChange={(e) => setExpectedGap(e.target.value)} />

        <div>
          <div className="text-xs fw-bold mb-1">可观测失败信号（规则归因优先使用）</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {SIGNALS.map((signal) => (
              <label
                key={signal}
                className={`sx-quality-segmented-btn ${signals.includes(signal) ? 'active' : ''}`}
                style={{ border: '1px solid var(--line)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <input
                  type="checkbox"
                  checked={signals.includes(signal)}
                  onChange={() => toggleSignal(signal)}
                  style={{ display: 'none' }}
                />
                {signal}
              </label>
            ))}
          </div>
        </div>

        <div>
          <button className="btn btn-primary btn-sm" onClick={submit} disabled={submitting}>
            <Icon name="plus" size={14} /> {submitting ? '正在采集…' : '采集失败样本'}
          </button>
        </div>
      </div>
    </Card>
  );
}