import { useEffect, useState } from 'react';
import { Card, EmptyState, ErrorState, LoadingBlock, StatRow, Tag } from '../../ui';
import { rsiEvolutionApi } from '../../../api/rsiEvolution';
import { useAuth } from '../../../stores/auth';
import type {
  RsiLayerStats,
  RsiSkill,
  RsiSkillUsageStats,
  RsiUserMemory,
  RsiUserProfile,
} from '../../../types/rsi-evolution';

export interface EvolutionV2PanelProps {
  refreshKey: number;
}

const EMPTY_STATS: RsiLayerStats = {
  memoryTotal: 0,
  memoryPending: 0,
  profileVersion: 0,
  pairTotal: 0,
  pairActive: 0,
  rewardValidated: 0,
  adapterActive: 0,
  trajectoryTotal: 0,
  skillTotal: 0,
  skillActive: 0,
};

const EVIDENCE_TAG: Record<string, 'green' | 'amber' | 'gray'> = {
  E1: 'green',
  E2: 'green',
  E3: 'amber',
  E4: 'gray',
};

const MEMORY_TYPE_LABEL: Record<string, string> = {
  working: '工作记忆',
  episodic: '情景记忆',
  semantic: '语义记忆',
  procedural: '程序记忆',
};

export function EvolutionV2Panel({ refreshKey }: EvolutionV2PanelProps) {
  const { user } = useAuth();
  const [stats, setStats] = useState<RsiLayerStats>(EMPTY_STATS);
  const [memories, setMemories] = useState<RsiUserMemory[]>([]);
  const [profile, setProfile] = useState<RsiUserProfile | null>(null);
  const [skills, setSkills] = useState<RsiSkill[]>([]);
  const [usage, setUsage] = useState<RsiSkillUsageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      rsiEvolutionApi.users.memories(user.id, { page_size: 6 }, controller.signal),
      rsiEvolutionApi.users.profile(user.id, controller.signal),
      rsiEvolutionApi.preferencePairs.list({ user_id: user.id, page_size: 1 }, controller.signal),
      rsiEvolutionApi.rewardModels.list({}, controller.signal),
      rsiEvolutionApi.adapters.list({}, controller.signal),
      rsiEvolutionApi.trajectories.list({ user_id: user.id, page_size: 1 }, controller.signal),
      rsiEvolutionApi.skills.list({ page_size: 6 }, controller.signal),
      rsiEvolutionApi.skillUsages.stats({}, controller.signal),
    ])
      .then(([memoryPage, profileData, pairPage, rewardPage, adapterPage, trajectoryPage, skillPage, usageStats]) => {
        setMemories(memoryPage.items);
        setProfile(profileData);
        setSkills(skillPage.items);
        setUsage(usageStats);
        setStats({
          memoryTotal: memoryPage.total,
          memoryPending: memoryPage.items.filter((item) => item.status === 'pending_confirm').length,
          profileVersion: profileData.version,
          pairTotal: pairPage.total,
          pairActive: pairPage.items.filter((item) => item.status === 'active').length,
          rewardValidated: rewardPage.items.filter((item) => ['validated', 'active'].includes(item.status)).length,
          adapterActive: adapterPage.items.filter((item) => ['gray', 'active'].includes(item.status)).length,
          trajectoryTotal: trajectoryPage.total,
          skillTotal: skillPage.total,
          skillActive: skillPage.items.filter((item) => item.status === 'active').length,
        });
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message || '加载三层进化数据失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [user?.id, refreshKey, reload]);

  if (!user) return null;
  if (loading && stats.memoryTotal === 0 && skills.length === 0) {
    return <LoadingBlock text="正在加载 A→B→C 三层进化数据…" />;
  }
  if (error) {
    return <ErrorState title="三层进化看板加载失败" message={error} onRetry={() => setReload((value) => value + 1)} />;
  }

  const preferenceCount = profile
    ? Object.keys(profile.style_prefs || {}).length + Object.keys(profile.format_prefs || {}).length
    : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="row-between items-center">
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>越用越懂你 · A → B → C 三层进化</h3>
          <div className="text-xs text-muted" style={{ marginTop: 4 }}>
            A 记住偏好 · B 学会品味 · C 沉淀工作方式；所有版本均可审批、可回滚、可审计
          </div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => setReload((value) => value + 1)}>刷新</button>
      </div>

      <StatRow
        stats={[
          { label: '生效记忆', value: stats.memoryTotal, hint: `待确认 ${stats.memoryPending} 条 · 画像 v${stats.profileVersion}` },
          { label: '偏好对', value: stats.pairTotal, hint: `奖励模型 ${stats.rewardValidated} 个 · Adapter ${stats.adapterActive} 个` },
          { label: '任务轨迹', value: stats.trajectoryTotal, hint: `技能 ${stats.skillTotal} 个 · 生效 ${stats.skillActive} 个` },
          { label: '技能复用率', value: usage ? `${Math.round(usage.reuse_rate * 100)}%` : '—', hint: usage ? `成功率 ${Math.round(usage.overall_success_rate * 100)}%` : '暂无使用记录' },
        ]}
      />

      <div className="sx-quality-grid-1-1">
        <Card pad>
          <div className="row-between items-center mb-3">
            <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>A · 我记住的你</h4>
            <Tag color="green">MAPL</Tag>
          </div>
          {preferenceCount > 0 && (
            <div className="row g-2 mb-3" style={{ flexWrap: 'wrap' }}>
              {[...Object.entries(profile?.style_prefs || {}), ...Object.entries(profile?.format_prefs || {})].slice(0, 5).map(([key, value]) => (
                <Tag key={key} color="blue">{key}: {String(value)}</Tag>
              ))}
            </div>
          )}
          {memories.length === 0 ? (
            <EmptyState title="还没有记忆" description="完成一次任务并采纳或修改结果后，系统会自动抽取四层记忆。" icon="spark" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {memories.slice(0, 5).map((memory) => (
                <div key={memory.id} style={{ padding: '10px 12px', background: 'var(--bg-deep)', borderRadius: 8 }}>
                  <div className="row-between items-center mb-1">
                    <span className="text-xs text-muted">{MEMORY_TYPE_LABEL[memory.memory_type] || memory.memory_type} · {memory.slot_key}</span>
                    <div className="row g-1">
                      <Tag color={EVIDENCE_TAG[memory.evidence_level] || 'gray'}>{memory.evidence_level}</Tag>
                      <Tag color={memory.status === 'active' ? 'green' : 'amber'}>{memory.status === 'active' ? '生效' : memory.status}</Tag>
                    </div>
                  </div>
                  <div className="text-sm">{memory.summary || memory.content}</div>
                  <div className="text-xs text-muted" style={{ marginTop: 4 }}>
                    置信度 {memory.effective_confidence.toFixed(2)} · 半衰期 {memory.decay_half_life_days} 天
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card pad>
          <div className="row-between items-center mb-3">
            <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>B · 我学到的品味</h4>
            <Tag color="gold">PLRM</Tag>
          </div>
          <div className="text-sm text-muted" style={{ lineHeight: 2 }}>
            <div>偏好对：{stats.pairTotal} 条（生效 {stats.pairActive} 条）</div>
            <div>已验证奖励模型：{stats.rewardValidated} 个</div>
            <div>灰度 / 生效 Adapter：{stats.adapterActive} 个</div>
            <div>训练数据脱敏率：100%</div>
            <div>在线实验门槛：每组 ≥ 200 样本、p &lt; 0.05</div>
          </div>
          <div className="sx-quality-callout info" style={{ marginTop: 12 }}>
            <span className="text-xs">当前奖励模型为离线确定性模拟，真实收益需 live 回归与在线 A/B 验证。</span>
          </div>
        </Card>

        <Card pad>
          <div className="row-between items-center mb-3">
            <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>C · 我学会的工作方式</h4>
            <Tag color="blue">ARSE</Tag>
          </div>
          {skills.length === 0 ? (
            <EmptyState title="技能库为空" description="上传两条以上成功任务轨迹后，可自动抽取技能草案。" icon="zap" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {skills.slice(0, 5).map((skill) => (
                <div key={skill.id} style={{ padding: '10px 12px', background: 'var(--bg-deep)', borderRadius: 8 }}>
                  <div className="row-between items-center mb-1">
                    <span className="text-sm fw-bold">{skill.name}</span>
                    <Tag color={skill.status === 'active' ? 'green' : skill.status === 'validated' ? 'blue' : 'gray'}>
                      {skill.status}
                    </Tag>
                  </div>
                  <div className="text-xs text-muted">
                    {skill.level} · {skill.steps_template.length} 步 · {skill.applicable_scenes.join(' / ')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card pad>
          <div className="row-between items-center mb-3">
            <h4 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>技能使用效果</h4>
            <Tag color={usage && usage.reuse_rate >= 0.3 ? 'green' : 'gray'}>
              {usage && usage.reuse_rate >= 0.3 ? '复用达标' : '数据积累中'}
            </Tag>
          </div>
          {!usage || usage.total_usages === 0 ? (
            <EmptyState title="暂无技能调用记录" description="技能发布后，每次运行都会记录成功率、耗时与用户修改距离。" icon="gauge" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="text-sm text-muted">
                总调用 {usage.total_usages} 次 · 覆盖 {usage.used_skills} 个技能 · 复用率 {Math.round(usage.reuse_rate * 100)}%
              </div>
              {usage.per_skill.slice(0, 5).map((item) => (
                <div key={item.skill_id} className="row-between items-center">
                  <span className="text-sm">{item.skill_name || item.skill_id}</span>
                  <span className="text-xs text-muted">
                    {item.usages} 次 · 成功率 {Math.round(item.success_rate * 100)}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}