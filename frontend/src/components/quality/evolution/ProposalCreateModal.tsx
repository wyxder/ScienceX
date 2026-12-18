import { useEffect, useState } from 'react';
import { Modal, Tag, useToast } from '../../ui';
import Icon from '../../Icon';
import { rsiApi } from '../../../api/rsi';
import { PATCH_TYPE_LABELS, ROOT_CAUSE_LABELS } from '../../../types/rsi';
import type {
  RsiAttribution,
  RsiProposalCreateBody,
  RsiStrategyTarget,
  RsiStrategySpace,
} from '../../../types/rsi';

export interface ProposalCreateModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (proposalId: string) => void;
}

export function ProposalCreateModal({ open, onClose, onCreated }: ProposalCreateModalProps) {
  const toast = useToast();
  const [space, setSpace] = useState<RsiStrategySpace | null>(null);
  const [attributions, setAttributions] = useState<RsiAttribution[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [targetKey, setTargetKey] = useState('');
  const [after, setAfter] = useState('');
  const [deltaTarget, setDeltaTarget] = useState('0.05');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Array<{ id: string; status: string }>>([]);
  const [riskDiff, setRiskDiff] = useState<{ effective: string; reported: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    setConflicts([]);
    setRiskDiff(null);
    setSelected([]);
    setAfter('');
    const controller = new AbortController();
    Promise.all([
      rsiApi.strategySpace(controller.signal),
      rsiApi.attributions.list({ status: 'concluded', page_size: 50 }, controller.signal),
      rsiApi.attributions.list({ status: 'overridden', page_size: 50 }, controller.signal),
    ])
      .then(([spaceRes, concluded, overridden]) => {
        setSpace(spaceRes);
        const proposable = [...concluded.items, ...overridden.items].filter((item) => item.proposable);
        setAttributions(proposable);
        setTargetKey(spaceRes.targets[0]?.key || '');
        setSelected(proposable.slice(0, 1).map((item) => item.id));
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message || '加载提案上下文失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [open]);

  const target: RsiStrategyTarget | undefined = space?.targets.find((item) => item.key === targetKey);

  useEffect(() => {
    if (target) {
      setAfter(String(target.current_value));
    }
  }, [targetKey, space]);

  const toggleAttribution = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const submit = async () => {
    setError(null);
    if (!target || !space?.policy_version) {
      setError('策略空间尚未就绪');
      return;
    }
    if (!selected.length) {
      setError('至少选择一条可提案归因');
      return;
    }
    if (!after.trim() || after === String(target.current_value)) {
      setError('补丁新值必须非空且与原值不同');
      return;
    }
    const delta = Number(deltaTarget);
    if (!Number.isFinite(delta) || delta < -1 || delta > 1) {
      setError('预期增益必须在 -1 ~ 1 之间');
      return;
    }
    const body: RsiProposalCreateBody = {
      attribution_ids: selected,
      patch_type: target.patch_type,
      target_key: target.key,
      target_digest: target.target_digest,
      diff: {
        before: Array.isArray(target.current_value) ? target.current_value.join(',') : target.current_value,
        after: target.value_type === 'number' ? Number(after) : after.trim(),
      },
      expected_impact: {
        metric: 'average_score',
        delta_target: delta,
        guard_risks: ['refusal_honesty', 'citation_integrity'],
      },
      rollback_plan: { target_version_no: space.policy_version.version_no, method: 'switch_version' },
      note: note.trim() || undefined,
    };
    setSubmitting(true);
    try {
      const result = await rsiApi.proposals.create(body);
      setConflicts(result.conflicts.map((item) => ({ id: item.id, status: item.status })));
      setRiskDiff({ effective: result.risk_effective || '', reported: result.risk_reported || '' });
      toast('提案已创建（草稿）', 'ok');
      onCreated(result.proposal.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建提案失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="创建单变量优化提案"
      width="lg"
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, width: '100%' }}>
          <button className="btn btn-ghost" onClick={onClose} disabled={submitting}>取消</button>
          <button className="btn btn-primary" onClick={submit} disabled={submitting || loading}>
            {submitting ? '正在创建…' : '创建提案'}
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

        {(conflicts.length > 0 || riskDiff) && (
          <div className="sx-quality-callout warning" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
            {riskDiff && riskDiff.effective !== riskDiff.reported && (
              <div>风险等级：人工申报 {riskDiff.reported}，服务端判定 {riskDiff.effective}（以服务端为准）</div>
            )}
            {conflicts.length > 0 && (
              <div>
                同目标冲突：{conflicts.map((item) => item.id).join('、')}（已创建，可显式作为并列候选）
              </div>
            )}
          </div>
        )}

        {loading ? (
          <div className="text-sm text-muted">正在加载策略空间与可提案归因…</div>
        ) : (
          <>
            <div>
              <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>
                可提案归因（{attributions.length} 条，多选）
              </label>
              {attributions.length === 0 ? (
                <div className="text-sm text-muted">暂无可提案归因（需已定论或已改判，且类别在前四类内）。</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
                  {attributions.map((item) => (
                    <label
                      key={item.id}
                      className="sx-quality-mobile-card"
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 0 }}
                    >
                      <input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggleAttribution(item.id)} />
                      <span className="mono text-xs">{item.id}</span>
                      <Tag color="gray">{ROOT_CAUSE_LABELS[item.root_cause_category]}</Tag>
                      <span className="text-xs text-muted">置信度 {item.confidence.toFixed(2)}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>目标对象（单变量）</label>
              <select className="input" value={targetKey} onChange={(e) => setTargetKey(e.target.value)} style={{ width: '100%' }}>
                {(space?.targets || []).map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label} · {PATCH_TYPE_LABELS[item.patch_type]} · {item.key}
                  </option>
                ))}
              </select>
              {target && (
                <div className="text-xs text-muted mt-1">
                  当前值：{String(target.current_value)} · 风险 {target.risk} · 指纹 {target.target_digest.slice(0, 18)}…
                </div>
              )}
            </div>

            <div>
              <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>新值（after）</label>
              <textarea className="input" rows={3} value={after} onChange={(e) => setAfter(e.target.value)} style={{ width: '100%' }} />
              <div className="text-xs text-muted mt-1">
                原值：{target ? String(target.current_value) : '—'}（创建时校验原值必须与生效值一致）
              </div>
            </div>

            <div className="row g-2" style={{ flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 160px' }}>
                <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>预期增益</label>
                <input className="input" value={deltaTarget} onChange={(e) => setDeltaTarget(e.target.value)} />
              </div>
              <div style={{ flex: '1 1 160px' }}>
                <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>回滚目标版本</label>
                <input className="input" value={String(space?.policy_version?.version_no || 1)} readOnly />
              </div>
            </div>

            <div>
              <label className="text-sm fw-bold mb-1" style={{ display: 'block' }}>备注（可选）</label>
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：citation 红线用例连续失败" />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}