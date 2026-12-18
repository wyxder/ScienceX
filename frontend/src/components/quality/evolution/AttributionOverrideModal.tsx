import { useEffect, useState } from 'react';
import { Modal, Tag, useToast } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import { ROOT_CAUSE_LABELS } from '../../../types/rsi';
import type { RsiAttribution, RsiAttributionOverrideBody, RootCauseCategory } from '../../../types/rsi';

export interface AttributionOverrideModalProps {
  open: boolean;
  attribution: RsiAttribution | null;
  onClose: () => void;
  onSaved: () => void;
}

const CATEGORIES = Object.keys(ROOT_CAUSE_LABELS) as RootCauseCategory[];

export function AttributionOverrideModal({ open, attribution, onClose, onSaved }: AttributionOverrideModalProps) {
  const toast = useToast();
  const [category, setCategory] = useState<RootCauseCategory>('prompt_instruction_ambiguous');
  const [confidence, setConfidence] = useState('0.9');
  const [quote, setQuote] = useState('');
  const [reason, setReason] = useState('');
  const [sampleText, setSampleText] = useState<string>('');
  const [loadingSample, setLoadingSample] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !attribution) return;
    setCategory(attribution.root_cause_category);
    setConfidence(String(attribution.confidence));
    setQuote(attribution.evidence?.[0]?.quote || '');
    setReason('');
    setError(null);
    setSampleText('');
    setLoadingSample(true);
    const controller = new AbortController();
    rsiApi.samples
      .get(attribution.sample_id, controller.signal)
      .then((detail) => setSampleText(detail.sample.actual_summary || ''))
      .catch(() => setSampleText(''))
      .finally(() => setLoadingSample(false));
    return () => controller.abort();
  }, [open, attribution]);

  const submit = async () => {
    if (!attribution) return;
    setError(null);
    const parsedConfidence = Number(confidence);
    if (!Number.isFinite(parsedConfidence) || parsedConfidence < 0 || parsedConfidence > 1) {
      setError('置信度必须在 0 ~ 1 之间');
      return;
    }
    if (!reason.trim()) {
      setError('改判理由必填');
      return;
    }
    if (category === 'model_capability_limit' && !quote.trim()) {
      setError('「模型能力边界」结论必须填写可定位的证据原文');
      return;
    }
    const body: RsiAttributionOverrideBody = {
      category,
      confidence: parsedConfidence,
      reason: reason.trim(),
      evidence: quote.trim() ? [{ quote: quote.trim(), located_in: 'actual_summary' }] : [],
    };
    setSubmitting(true);
    try {
      await rsiApi.attributions.override(attribution.id, body);
      toast('归因已改判，原结论已保留到历史记录', 'ok');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '改判失败');
    } finally {
      setSubmitting(false);
    }
  };

  const previous = attribution
    ? { category: attribution.root_cause_category, confidence: attribution.confidence, method: attribution.method }
    : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="人工改判归因"
      width="lg"
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, width: '100%' }}>
          <button className="btn btn-ghost" onClick={onClose} disabled={submitting}>取消</button>
          <button className="btn btn-primary" onClick={submit} disabled={submitting}>
            {submitting ? '正在提交…' : '确认改判'}
          </button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {error && (
          <div className="sx-quality-callout danger">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        )}

        {previous && (
          <div className="sx-quality-callout info" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
            <div className="fw-bold">原结论（改判后保留历史）</div>
            <div className="row g-2" style={{ flexWrap: 'wrap' }}>
              <Tag color="gray">{ROOT_CAUSE_LABELS[previous.category]}</Tag>
              <Tag color="gray">置信度 {previous.confidence.toFixed(2)}</Tag>
              <Tag color={previous.method === 'rule' ? 'gray' : 'blue'}>
                {previous.method === 'rule' ? '规则' : previous.method === 'model' ? '模型' : '人工'}
              </Tag>
            </div>
          </div>
        )}

        {!loadingSample && sampleText && (
          <div>
            <div className="text-xs fw-bold mb-1">样本实际结果（证据必须逐字出现在此）</div>
            <pre className="sx-quality-pre" style={{ maxHeight: 120 }}>{sampleText}</pre>
          </div>
        )}

        <div>
          <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>新根因类别</label>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value as RootCauseCategory)} style={{ width: '100%' }}>
            {CATEGORIES.map((item) => (
              <option key={item} value={item}>{ROOT_CAUSE_LABELS[item]}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>置信度（0 ~ 1）</label>
          <input className="input" value={confidence} onChange={(e) => setConfidence(e.target.value)} style={{ width: '100%' }} />
          <div className="text-xs text-muted mt-1">低于门槛的置信度将标记为「待人工确认」，不可用于提案。</div>
        </div>

        <div>
          <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>证据原文（可选，模型能力边界必填）</label>
          <textarea className="input" rows={2} value={quote} onChange={(e) => setQuote(e.target.value)} style={{ width: '100%' }} />
        </div>

        <div>
          <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>改判理由（必填）</label>
          <textarea className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }} />
        </div>
      </div>
    </Modal>
  );
}