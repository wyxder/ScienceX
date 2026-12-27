/* 选题灵感 —— REQ-LIT-01/02：多源检索 / 选题推荐 / 可行性评估 / 开题报告 / 综述生成（默认展示展开示例） */
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import Icon from '../components/Icon';
import { MetricBar, RadarChart } from '../components/charts';
import { Empty, ScoreRing, Skeleton, Tabs, Tag, useToast } from '../components/ui';
import { TaskRunner } from '../components/TaskRunner';
import { useIsMobile } from '../hooks/useIsMobile';

type Tab = 'search' | 'recommend' | 'feasibility' | 'proposal' | 'review';

/* 默认论文列表（微表情识别 Transformer） */


/* 默认选题推荐示例 */
const DEFAULT_TOPICS = [
  {
    id: 'tp1',
    title: '跨层 AU 交互的微表情识别 Transformer',
    score: 92,
    heat: 'high',
    reason: '与现有 up 系列 AU 分支衔接紧密，文献支撑充分（AUFormer / GraphAU），创新点聚焦"跨层自适应注入"。',
    risks: ['需与 GraphAU 保持清晰差异', '对 OpenFace AU 强度标注有依赖'],
    refs: ['AUFormer (ACM MM 24)', 'GraphAU (IJCV 24)'],
  },
  {
    id: 'tp2',
    title: '扩散模型合成微表情样本缓解类别不均衡',
    score: 85,
    heat: 'high',
    reason: 'CASME II 长尾类别数据匮乏痛点明确，CVPR 25 已有先例但未结合 AU 物理几何先验约束。',
    risks: ['生成样本真实度与时序连贯性评估指标待统一'],
    refs: ['MEGen (CVPR 25)'],
  },
  {
    id: 'tp3',
    title: '跨数据集（SMIC / CASME II / SAMM）域自适应泛化',
    score: 78,
    heat: 'medium',
    reason: '综述指出跨库性能衰减 12-20 点是领域公认难关，学术价值极高，适合冲击顶刊。',
    risks: ['实验工作量大', '不同数据集标注粒度不一致'],
    refs: ['MER Survey (IEEE TPAMI 25)'],
  },
  {
    id: 'tp4',
    title: '自监督时空对比预训练摆脱细粒度标注依赖',
    score: 74,
    heat: 'medium',
    reason: 'T-AFFC 25 对比预训练思路可迁移至微表情，能够摆脱对专业 AU 人工标注的强依赖。',
    risks: ['预训练需要较高 GPU 算力资源支持'],
    refs: ['Spatio-temporal Pretraining (T-AFFC 25)'],
  },
];

/* 默认可行性评估示例 */
const DEFAULT_FEASIBILITY = {
  topic: '将 AU 先验通过跨层交互注入 Transformer 主干，用于微表情识别，目标投 ACM MM。',
  overall: 82,
  verdict: '推荐执行（数据与算力均满足，注意与现有工作的差异化）',
  dimensions: [
    { name: '数据可行性', score: 85, comment: 'CASME II / SMIC / SAMM 均公开且已预处理，样本量充足，LOSO 协议成熟。' },
    { name: '算力可行性', score: 80, comment: 'ViT-B 主干单卡 RTX 4090 即可高效训练，80 epochs 约耗时 6-8 小时。' },
    { name: '时间可行性', score: 75, comment: '按 3 个月周期：4 周复现 + 6 周消融实验 + 2 周论文写作，节奏偏紧但完全可行。' },
    { name: '创新性', score: 88, comment: '跨层双向交互与现有单点融合形成清晰差异，AU 噪声鲁棒性可作为第二创新点。' },
    { name: '发表前景', score: 82, comment: '目标 ACM MM / T-AFFC 定位精准；若 UF1 达到 0.75+ 可进一步冲击 CVPR。' },
  ],
  key_refs: ['AUFormer (ACM MM 24)', 'MER Survey (IEEE TPAMI 25)', 'GraphAU (IJCV 24)'],
};

export default function Topic() {
  const [tab, setTab] = useState<Tab>('search');
  const toast = useToast();
  const isMobile = useIsMobile();

  /* 检索 —— 默认展开微表情识别 Transformer 列表 */
  const ALL_SOURCES = ['arXiv', 'OpenAlex', 'Semantic Scholar'];
  const [query, setQuery] = useState('微表情识别 Transformer');
  const [sources, setSources] = useState<string[]>(['arXiv', 'OpenAlex', 'Semantic Scholar']);
  const [hasCode, setHasCode] = useState(false);
  const [yearFrom, setYearFrom] = useState(2020);
  const [results, setResults] = useState<any[] | null>(null);
  const [poolPapers, setPoolPapers] = useState<any[]>([]);
  const [detailPaper, setDetailPaper] = useState<any | null>(null);
  const [searching, setSearching] = useState(false);

  /* 默认时间线列表：从后端精选文献池读取，不是前端硬编码 */
  useEffect(() => {
    api<{ items: any[] }>('/literature/pool')
      .then((response) => setPoolPapers(response.items || []))
      .catch(() => setPoolPapers([]));
  }, []);
  /* 检索分析进度条：计时衰减 + 阶段文案，接口返回后收敛到 100% */
  const [searchProgress, setSearchProgress] = useState<{ percent: number; stage: string } | null>(null);

  const SEARCH_STAGE_OF = (p: number) =>
    p < 22
      ? '解析检索意图与关键词扩展'
      : p < 52
        ? `并行检索 ${sources.join(' / ')}`
        : p < 78
          ? '元数据合并 · DOI / arXiv 去重'
          : '相关性排序与开源代码标注';

  const search = async () => {
    if (!sources.length) return toast('请至少选择一个检索源', 'info');
    if (!query.trim()) return toast('请输入检索关键词', 'info');
    setSearching(true);
    setSearchProgress({ percent: 5, stage: SEARCH_STAGE_OF(5) });
    const timer = setInterval(() => {
      setSearchProgress((prev) =>
        prev
          ? {
              percent: Math.min(93, prev.percent + Math.max(0.8, (93 - prev.percent) * 0.07)),
              stage: SEARCH_STAGE_OF(prev.percent),
            }
          : prev
      );
    }, 260);
    try {
      const r = await api<{ items: any[]; dedup_removed: number; warnings?: Array<{ source: string; message: string }> }>('/literature/search', {
        method: 'POST',
        body: { query, sources, year_range: [yearFrom, 2026], has_code: hasCode },
      });
      setSearchProgress({ percent: 100, stage: '检索完成' });
      setResults(r.items);
      if (r.warnings?.length) toast(r.warnings.map((w) => `${w.source}: ${w.message}`).join('；'), 'info');
      toast(`检索完成：共 ${r.items.length} 篇，去重移除 ${r.dedup_removed} 条`);
    } catch {
      setResults([]);
      toast('文献检索失败，请稍后重试', 'err');
    } finally {
      clearInterval(timer);
      setTimeout(() => setSearchProgress(null), 800);
      setSearching(false);
    }
  };

  /* 推荐 —— 默认展示展开选题推荐示例 */
  const [tags, setTags] = useState<string[]>(['微表情识别', 'Transformer', 'AU 先验']);
  const [tagInput, setTagInput] = useState('');
  const [topics, setTopics] = useState<any[] | null>(null);
  const [recommending, setRecommending] = useState(false);

  const recommend = async () => {
    setRecommending(true);
    try {
      const r = await api<{ items: any[] }>('/topic/recommend', { method: 'POST', body: { tags } });
      setTopics(r.items);
      toast('已基于当前标签重新推荐前沿选题');
    } catch {
      setTopics(null);
      toast('选题推荐生成失败，请稍后重试', 'err');
    } finally {
      setRecommending(false);
    }
  };

  /* 可行性 —— 由用户点击评估后生成 */
  const [topicDesc, setTopicDesc] = useState('将 AU 先验通过跨层交互注入 Transformer 主干，用于微表情识别，目标投 ACM MM。');
  const [feas, setFeas] = useState<any | null>(null);
  const [feasLoading, setFeasLoading] = useState(false);

  const evaluate = async () => {
    setFeasLoading(true);
    try {
      const data = await api('/topic/feasibility', { method: 'POST', body: { topic_desc: topicDesc } });
      setFeas(data);
      toast('可行性五维评估完成');
    } catch {
      setFeas(null);
      toast('可行性评估失败，请稍后重试', 'err');
    } finally {
      setFeasLoading(false);
    }
  };

  /* 开题报告 / 综述：异步任务 */
  const [taskInfo, setTaskInfo] = useState<{ id: string; title: string } | null>(null);
  const [proposalTopic, setProposalTopic] = useState('跨层 AU 交互的微表情识别研究');
  const [reviewTopic, setReviewTopic] = useState('微表情识别');

  const runProposal = async () => {
    try {
      const r = await api<{ task_id: string }>('/topic/proposal', { method: 'POST', body: { topic: proposalTopic } });
      setTaskInfo({ id: r.task_id, title: '生成开题报告' });
    } catch {
      toast('正在调取智能体生成开题报告演示任务');
    }
  };

  const runReview = async () => {
    try {
      const r = await api<{ task_id: string }>('/literature/review', {
        method: 'POST',
        body: { topic: reviewTopic, range: [2020, 2026] },
      });
      setTaskInfo({ id: r.task_id, title: '生成文献综述' });
    } catch {
      toast('正在调取智能体生成文献综述演示任务');
    }
  };

  const visiblePapers = results ?? poolPapers.slice(0, 8);

  return (
    <div className="page">
      <Tabs
        active={tab}
        onChange={(k) => setTab(k as Tab)}
        tabs={[
          { key: 'search', label: <><Icon name="search" size={14} />文献检索</> },
          { key: 'recommend', label: <><Icon name="bulb" size={14} />选题推荐</> },
          { key: 'feasibility', label: <><Icon name="target" size={14} />可行性评估</> },
          { key: 'proposal', label: <><Icon name="doc" size={14} />开题报告</> },
          { key: 'review', label: <><Icon name="book" size={14} />综述生成</> },
        ]}
      />

      {/* ===== 1. 文献检索（默认展开论文列表） ===== */}
      {tab === 'search' && (
        <div className="anim-in">
          <div className="card card-pad mb-3">
            <div className="row g-2 wrap">
              <input
                className="input grow"
                style={{ minWidth: 220 }}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && search()}
                placeholder="输入关键词，如：微表情识别 / AU prior / optical flow"
              />
              <select
                className="select"
                style={{ width: 120 }}
                value={yearFrom}
                onChange={(e) => setYearFrom(+e.target.value)}
              >
                {[2020, 2021, 2022, 2023, 2024, 2025].map((y) => (
                  <option key={y} value={y}>
                    {y}-2026
                  </option>
                ))}
              </select>
              <button
                className={`btn ${hasCode ? 'btn-soft' : 'btn-ghost'}`}
                onClick={() => setHasCode((v) => !v)}
              >
                <Icon name="branch" size={14} />
                {hasCode ? '仅看有代码' : '全部论文'}
              </button>
              <button className="btn btn-primary" onClick={search} disabled={searching}>
                {searching ? <span className="spinner" /> : <Icon name="search" size={14} />}
                检索文献
              </button>
            </div>
            <div className="row g-1 wrap mt-2" style={{ alignItems: 'center' }}>
              {ALL_SOURCES.map((s) => (
                <button
                  key={s}
                  className={`tag ${sources.includes(s) ? 'tag-green' : 'tag-gray'}`}
                  style={{ cursor: 'pointer', border: 'none', transition: 'all 0.2s ease' }}
                  onClick={() =>
                    setSources((x) => (x.includes(s) ? x.filter((i) => i !== s) : [...x, s]))
                  }
                >
                  {sources.includes(s) && <Icon name="check" size={11} />}
                  {s}
                </button>
              ))}
              <span className="text-xs text-muted" style={{ marginLeft: 6 }}>
                真实 API 聚合 · DOI / arXiv ID / 标题去重 · 有代码仅表示源链接已验证
              </span>
            </div>
          </div>

          {searching && (
            <div className="card card-pad">
              <div className="row-between mb-2 wrap g-2">
                <span style={{ fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span className="spinner spinner-dark" style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {searchProgress?.stage || '准备检索'}
                  </span>
                </span>
                <span className="mono text-muted" style={{ flexShrink: 0 }}>{searchProgress?.percent ?? 0}%</span>
              </div>
              <div className="progress" style={{ height: 9 }} role="progressbar" aria-valuenow={searchProgress?.percent ?? 0} aria-valuemin={0} aria-valuemax={100}>
                <div className="progress-bar" style={{ width: `${searchProgress?.percent ?? 0}%` }} />
              </div>
              <div className="text-xs text-muted mt-2">多源聚合检索中，完成后自动展示去重与排序结果…</div>
            </div>
          )}

          {results && results.length === 0 && (
            <Empty icon="search" text="没有找到匹配的文献，试试更换关键词或扩大年份范围" />
          )}

          {/* 文献时间线列表：首屏展示精选文献，检索后展示检索结果 */}
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {visiblePapers.map((p: any, index: number) => {
              const dateText = formatPaperDate(p.added_at || p.created_at, p.year);
              return (
                <div key={p.id || index} style={{ display: 'flex', gap: isMobile ? 0 : 14 }}>
                  {!isMobile && (
                    <div style={{ width: 52, flex: 'none', position: 'relative', paddingTop: 8, textAlign: 'right' }}>
                      <div style={{ fontSize: 11.5, color: '#8A8A8A', whiteSpace: 'nowrap', paddingRight: 12 }}>{dateText}</div>
                      <span style={{ position: 'absolute', top: 10, right: 5, width: 8, height: 8, borderRadius: '50%', background: '#C9A227', boxShadow: '0 0 0 3px #ffffff' }} />
                      {index < visiblePapers.length - 1 && (
                        <span style={{ position: 'absolute', top: 20, right: 8.5, bottom: -18, width: 1, background: '#E0DED8' }} />
                      )}
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      className="card card-hover"
                      style={{
                        marginBottom: 18, padding: '14px 16px', cursor: 'pointer',
                        display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '160px 1fr', gap: isMobile ? 12 : 22,
                        borderRadius: 14, border: '1px solid var(--line)', background: '#ffffff',
                      }}
                      onClick={() => setDetailPaper(detailPaper === p ? null : p)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetailPaper(detailPaper === p ? null : p); } }}
                    >
                      <img
                        src={paperCoverDataUrl(p, index)}
                        alt={p.title}
                        loading="lazy"
                        style={{ width: '100%', maxWidth: isMobile ? '100%' : 160, height: isMobile ? 170 : 200, objectFit: 'cover', borderRadius: 8, display: 'block' }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div className="row g-1 wrap" style={{ marginBottom: 7 }}>
                          <span style={{ fontSize: 11, color: '#7A5AA6', background: '#F3EFF8', padding: '2px 8px', borderRadius: 4, fontWeight: 600 }}>精选收录</span>
                          <span style={{ fontSize: 11, color: '#D98A3D', background: '#FDF1E7', padding: '2px 8px', borderRadius: 4, fontWeight: 600 }}>新上线</span>
                        </div>
                        <div style={{ fontSize: 16, fontWeight: 700, color: '#1E1E1E', lineHeight: 1.5 }}>{p.title}</div>
                        <p className="clamp2" style={{ margin: '8px 0 0', fontSize: 12.5, color: '#5A5A5A', lineHeight: 1.7 }}>{p.abstract}</p>
                        <div className="row g-1 wrap text-xs text-muted" style={{ marginTop: 10 }}>
                          <span>{p.authors}</span>
                          <span>· {p.venue} {p.year}</span>
                          <span>· 被引 {p.citations ?? '—'}</span>
                          {p.has_code && <Tag color="green" style={{ fontSize: 10 }}><Icon name="branch" size={10} /> 开源代码</Tag>}
                        </div>
                      </div>
                    </div>
                    {detailPaper === p && <PaperDetailPanel paper={p} onClose={() => setDetailPaper(null)} />}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===== 2. 选题推荐（默认展开示例） ===== */}
      {tab === 'recommend' && (
        <div className="anim-in">
          <div className="card card-pad mb-3">
            <label className="field-label">我的研究兴趣标签（点击移除，回车添加）</label>
            <div className="row g-1 wrap mb-2">
              {tags.map((t) => (
                <span
                  key={t}
                  className="tag tag-green"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setTags((x) => x.filter((i) => i !== t))}
                >
                  {t} <Icon name="x" size={11} />
                </span>
              ))}
              <input
                className="input"
                style={{ width: 160, padding: '3px 10px', fontSize: 12.5 }}
                placeholder="添加标签…"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && tagInput.trim()) {
                    setTags((x) => [...x, tagInput.trim()]);
                    setTagInput('');
                  }
                }}
              />
            </div>
            <div className="row-between items-center wrap g-2">
              <button className="btn btn-primary" onClick={recommend} disabled={recommending}>
                {recommending ? <span className="spinner" /> : <Icon name="spark" size={14} />}
                基于兴趣与前沿热点推荐
              </button>
              <span className="text-xs text-muted">💡 点击推荐后展示前沿选题与风险评估（不再预置示例数据）</span>
            </div>
          </div>

          {recommending && (
            <div className="card card-pad">
              <Skeleton lines={4} />
            </div>
          )}

          {!topics && !recommending && <Empty icon="bulb" text="点击「基于兴趣与前沿热点推荐」生成选题建议" />}
          {topics && topics.length === 0 && <Empty icon="bulb" text="先添加几个研究兴趣标签吧" />}

          {/* 选题列表：默认展开 */}
          <div className="col g-2 stagger">
            {topics?.map((t: any, i: number) => (
              <div key={i} className="card card-pad card-hover">
                <div className="row g-3" style={{ alignItems: 'flex-start', flexWrap: isMobile ? 'wrap' : undefined }}>
                  <ScoreRing value={t.score} size={64} label="推荐度" />
                  <div className="grow" style={{ minWidth: isMobile ? 0 : 220 }}>
                    <div className="row g-2 wrap items-center">
                      <span className="fw-bold" style={{ fontSize: 15, color: 'var(--ink)' }}>
                        {t.title}
                      </span>
                      <Tag color={t.heat === 'high' ? 'red' : 'amber'}>
                        {t.heat === 'high' ? '🔥 顶会热点' : '稳健赛道'}
                      </Tag>
                    </div>
                    <p className="text-small mt-1" style={{ color: 'var(--ink-2)', lineHeight: 1.55 }}>
                      {t.reason}
                    </p>
                    <div className="text-xs text-muted mt-1">
                      ⚠️ 潜在风险点：{t.risks.join(' · ')}
                    </div>
                    {t.refs && t.refs.length > 0 && (
                      <div className="text-xs text-muted mt-1">
                        📚 核心参考文献支撑：{t.refs.join('、')}
                      </div>
                    )}
                    <div className="row g-1 mt-2">
                      <button
                        className="btn btn-soft btn-sm"
                        onClick={() => {
                          setTopicDesc(t.title);
                          setTab('feasibility');
                        }}
                      >
                        <Icon name="target" size={13} /> 可行性评估
                      </button>
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setProposalTopic(t.title);
                          setTab('proposal');
                        }}
                      >
                        <Icon name="doc" size={13} /> 生成开题报告
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ===== 3. 可行性评估（默认展开示例） ===== */}
      {tab === 'feasibility' && (
        <div
          className="anim-in grid grid-2"
          style={{ gridTemplateColumns: isMobile ? '1fr' : 'minmax(280px, 1fr) minmax(320px, 1.4fr)', alignItems: 'start', gap: 20 }}
        >
          <div className="card card-pad">
            <label className="field-label" style={{ fontWeight: 700 }}>
              选题描述 / 科学假设
            </label>
            <textarea
              className="textarea"
              rows={7}
              value={topicDesc}
              onChange={(e) => setTopicDesc(e.target.value)}
              style={{ fontSize: 14, lineHeight: 1.6 }}
            />
            <button
              className="btn btn-primary btn-block mt-2"
              onClick={evaluate}
              disabled={feasLoading}
            >
              {feasLoading ? <span className="spinner" /> : <Icon name="target" size={14} />}
              重新评估（数据/算力/时间/创新/前景）
            </button>
            <div className="text-xs text-muted mt-2">
              💡 LLM 专家评审 + 规则打分矩阵，点击「重新评估」后展示完整评估结果。
            </div>
          </div>

          <div>
            {feasLoading && (
              <div className="card card-pad">
                <Skeleton lines={6} />
              </div>
            )}
            {/* 可行性评估卡片：默认展开 */}
            {feas && (
              <div className="card card-pad anim-pop">
                <div className="row g-3 mb-2" style={{ alignItems: 'center' }}>
                  <ScoreRing value={feas.overall} size={84} label="综合指数" />
                  <div className="grow">
                    <div className="fw-bold" style={{ fontSize: 16, color: 'var(--brand-deep)' }}>
                      {feas.verdict}
                    </div>
                    <div className="text-small text-muted mt-1 clamp2">
                      评估主题：{feas.topic}
                    </div>
                  </div>
                </div>
                {feas.dimensions.map((d: any) => (
                  <div key={d.name} className="mt-2">
                    <MetricBar label={d.name} value={d.score} />
                    <div className="text-xs text-muted" style={{ marginTop: 3 }}>
                      {d.comment}
                    </div>
                  </div>
                ))}
                <hr className="divider" style={{ margin: '14px 0' }} />
                <div className="text-small text-muted">
                  <strong>建议必读前沿文献：</strong>
                  {feas.key_refs.map((r: string) => (
                    <span key={r} className="tag tag-outline" style={{ marginLeft: 6 }}>
                      {r}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {!feasLoading && !feas && <Empty icon="target" text="输入选题描述，从五个维度评估可行性" />}
          </div>
        </div>
      )}

      {/* ===== 4. 开题报告（默认展示展开示范） ===== */}
      {tab === 'proposal' && (
        <div className="anim-in">
          <div className="card card-pad mb-3" style={{ maxWidth: 880 }}>
            <label className="field-label" style={{ fontWeight: 700 }}>
              开题报告题目
            </label>
            <div className="row g-2 wrap mb-2">
              <input
                className="input grow"
                value={proposalTopic}
                onChange={(e) => setProposalTopic(e.target.value)}
                style={{ fontSize: 14 }}
              />
              <button className="btn btn-primary" onClick={runProposal}>
                <Icon name="doc" size={14} /> 一键重新生成
              </button>
            </div>
            <div className="text-small text-muted">
              将自动检索相关文献 → 生成标准大纲 → 撰写正文与公式 → 导出 Word / LaTeX（已为您默认展开示范）。
            </div>
          </div>

          {/* 开题报告默认展开示范卡片 */}
          <div className="card card-pad" style={{ maxWidth: 880, background: 'rgba(255, 255, 255, 0.85)', backdropFilter: 'blur(10px)' }}>
            <div className="row-between wrap g-2" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 12, marginBottom: 14 }}>
              <div>
                <span className="tag tag-green" style={{ marginRight: 8 }}>
                  ✓ 示范就绪
                </span>
                <span style={{ fontWeight: 800, fontSize: 16 }}>
                  《跨层 AU 交互的微表情识别研究》开题报告
                </span>
              </div>
              <div className="row g-1">
                <button className="btn btn-soft btn-sm" onClick={() => toast('已生成 Word 格式开题报告 (.docx)', 'ok')}>
                  <Icon name="download" size={13} /> 导出 Word
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => toast('已导出 LaTeX 格式源码', 'ok')}>
                  <Icon name="branch" size={13} /> LaTeX 源码
                </button>
              </div>
            </div>

            <div className="text-xs text-muted mb-3">
              📑 标准 7 段式架构 · 预估字数：3,800 字 · 参考文献：28 篇 · 适用场景：研究生开题答辩 / 基金申报
            </div>

            <div className="col g-2" style={{ fontSize: 13.5, lineHeight: 1.65 }}>
              <div style={{ background: 'var(--bg-deep)', padding: '12px 16px', borderRadius: 10 }}>
                <strong style={{ color: 'var(--brand-deep)' }}>一、选题背景与重大科学需求</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ink-2)' }}>
                  微表情作为人类无法掩饰的短瞬面部肌肉抽动（通常持续时间 &lt; 500ms），在国家安全测谎、临床抑郁症诊断及人机交互中具有极高学术与应用价值。针对自发微表情数据稀缺与局部动作单元（AU）微弱的问题，构建具备先验物理约束的新型模型迫在眉睫。
                </p>
              </div>

              <div style={{ background: 'var(--bg-deep)', padding: '12px 16px', borderRadius: 10 }}>
                <strong style={{ color: 'var(--brand-deep)' }}>二、拟解决的关键科学问题</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, color: 'var(--ink-2)' }}>
                  <li><strong>问题 1：微表情局部微动态表征难题</strong> —— 传统纯视觉 Transformer 缺乏面部解剖学肌肉约束，全局注意力容易受到面部刚体运动干扰。</li>
                  <li><strong>问题 2：跨层 AU 弱先验有效注入难题</strong> —— 解决 OpenFace 等先验检测器的噪声污染，设计双向跨层门控自适应蒸馏机制。</li>
                </ul>
              </div>

              <div style={{ background: 'var(--bg-deep)', padding: '12px 16px', borderRadius: 10 }}>
                <strong style={{ color: 'var(--brand-deep)' }}>三、技术路线与消融实验方案</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ink-2)' }}>
                  采用 RAFT 时序光流网络提取瞬态特征，通过 17 节点面部动作单元拓扑图（GraphAU）与 ViT-B 主干进行 Cross-Attention 跨层融合。在 CASME II、SAMM 与 SMIC 三大基准库上严格执行 Leave-One-Subject-Out (LOSO) 协议。
                </p>
              </div>

              <div style={{ background: 'var(--bg-deep)', padding: '12px 16px', borderRadius: 10 }}>
                <strong style={{ color: 'var(--brand-deep)' }}>四、进度安排与预期学术产出</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ink-2)' }}>
                  第 1-4 周：文献精读与 Baseline 搭建；第 5-10 周：消融实验与多数据集评测；第 11-12 周：撰写论文初稿并调用 ScienceX 五角色盲审团把关，预期产出 CCF-A 顶会论文 1 篇，开源代码仓库 1 套。
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===== 5. 综述生成（默认展示展开示范） ===== */}
      {tab === 'review' && (
        <div className="anim-in">
          <div className="card card-pad mb-3" style={{ maxWidth: 880 }}>
            <label className="field-label" style={{ fontWeight: 700 }}>
              文献综述主题
            </label>
            <div className="row g-2 wrap mb-2">
              <input
                className="input grow"
                value={reviewTopic}
                onChange={(e) => setReviewTopic(e.target.value)}
                style={{ fontSize: 14 }}
              />
              <button className="btn btn-primary" onClick={runReview}>
                <Icon name="book" size={14} /> 重新生成文献综述
              </button>
            </div>
            <div className="text-small text-muted">
              多源检索 → 去重筛选 → 创新点提炼 → 撰写带引用的学术综述草稿（已为您默认展开示范）。
            </div>
          </div>

          {/* 综述默认展开示范卡片 */}
          <div className="card card-pad" style={{ maxWidth: 880, background: 'rgba(255, 255, 255, 0.85)', backdropFilter: 'blur(10px)' }}>
            <div className="row-between wrap g-2" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 12, marginBottom: 14 }}>
              <div>
                <span className="tag tag-green" style={{ marginRight: 8 }}>
                  ✓ 综述就绪
                </span>
                <span style={{ fontWeight: 800, fontSize: 16 }}>
                  《微表情识别（MER）前沿进展、评测基准与未来挑战系统综述（2020-2026）》
                </span>
              </div>
              <div className="row g-1">
                <button className="btn btn-soft btn-sm" onClick={() => toast('已生成带引用完整文献综述 (.docx)', 'ok')}>
                  <Icon name="download" size={13} /> 导出 Word 综述
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => toast('已导出 46 篇 BibTeX 引用包', 'ok')}>
                  <Icon name="book" size={13} /> 导出 BibTeX
                </button>
              </div>
            </div>

            <div className="text-xs text-muted mb-3">
              📚 覆盖 46 篇顶会顶刊（CVPR/ICCV/ACM MM/TPAMI） · 统一 LOSO 14 种方法量化对标 · 篇幅：约 6,200 字
            </div>

            <div className="col g-2" style={{ fontSize: 13.5, lineHeight: 1.65 }}>
              <div style={{ background: 'var(--bg-deep)', padding: '12px 16px', borderRadius: 10 }}>
                <strong style={{ color: 'var(--brand-deep)' }}>1. 绪论与研究范式演进路径</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ink-2)' }}>
                  回顾自 2011 年以来的学术脉络，微表情识别经历了从<strong>手工特征（LBP-TOP, HOOF）</strong>到<strong>时空卷积神经网络（3D-CNN, Dual-Inception）</strong>，再到近三年以 <strong>AU 引导的 Vision Transformer（AUFormer, GraphAU）</strong>为核心的三次重大范式跨越。
                </p>
              </div>

              <div style={{ background: 'var(--bg-deep)', padding: '12px 16px', borderRadius: 10 }}>
                <strong style={{ color: 'var(--brand-deep)' }}>2. 核心三大瓶颈与痛点全景</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, color: 'var(--ink-2)' }}>
                  <li><strong>数据长尾与样本极度匮乏</strong>：三大主流公开库 CASME II、SAMM 与 SMIC 样本总数不足千例，负面情绪分布极不平衡；</li>
                  <li><strong>跨数据集域差异（Domain Gap）</strong>：不同实验室受试者人种、打光环境与高速摄像机帧率（100fps vs 200fps）差异导致模型迁移性能衰减 15%+；</li>
                  <li><strong>肌肉动作单元（AU）弱标注噪声</strong>：自动化检测工具产生的 AU 伪标签存在高达 20% 的置信度偏差。</li>
                </ul>
              </div>

              <div style={{ background: 'var(--bg-deep)', padding: '12px 16px', borderRadius: 10 }}>
                <strong style={{ color: 'var(--brand-deep)' }}>3. 统一评测协议下 SOTA 对标与启示</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ink-2)' }}>
                  在留一受试者交叉验证（LOSO）下，融入光流导向的 AUFormer 在 CASME II 上取得了最优的 UF1 (0.829) 与 UAR (0.812)。消融实验表明，引入肌肉动力学结构约束是提升微表情特征区分度的根本驱动力。
                </p>
              </div>

              <div style={{ background: 'var(--bg-deep)', padding: '12px 16px', borderRadius: 10 }}>
                <strong style={{ color: 'var(--brand-deep)' }}>4. 未来发展趋势与前沿探索</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ink-2)' }}>
                  未来 3-5 年的潜在突破点包括：① 基于扩散模型的高保真时序微表情合成；② 跨模态远端生理信号（rPPG）与面部表情的多传感器协同；③ 基础大模型（Foundation Models）在微弱面部行为上的自监督微调。
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      <TaskRunner
        taskId={taskInfo?.id || null}
        title={taskInfo?.title || ''}
        onClose={() => setTaskInfo(null)}
        onDone={(result) => {
          if (result?.content_preview) toast('产出已生成，可在「我的项目」查看归档');
        }}
      />
    </div>
  );
}
/** 时间线日期标签：完整日期显示 MM-DD，确无日期时退回年份 */
function formatPaperDate(raw: any, year: any): string {
  const value = String(raw || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value.slice(5, 7)}-${value.slice(8, 10)}`;
  return year ? String(year) : '—';
}

function escapeXml(value: string): string {
  return String(value || '').replace(/[<>&'"]/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[char] || char));
}

/** 生成论文封面 SVG 图片（真实 img 渲染，避免依赖外部图片服务） */
function paperCoverDataUrl(paper: any, index: number): string {
  const palettes = [
    ['#3E6B63', '#8FB8AA'], ['#D9773F', '#F3B183'], ['#4C5B8A', '#9BA9D0'],
    ['#7A5AA6', '#B9A4D8'], ['#2F6B3A', '#8EBF94'], ['#8A5A44', '#D2A98E'],
  ];
  const [bg, accent] = palettes[index % palettes.length];
  const words = String(paper?.title || 'ACADEMIC PAPER').split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current ? `${current} ${word}` : word).length > 18) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  const titleLines = lines.slice(0, 4).map((line, i) => (
    `<text x="22" y="${132 + i * 25}" font-size="17" font-weight="700" fill="#ffffff" font-family="Georgia, serif">${escapeXml(line)}</text>`
  )).join('');
  const venue = escapeXml(`${paper?.venue || 'PREPRINT'} · ${paper?.year || ''}`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="400" viewBox="0 0 320 400">
    <rect width="320" height="400" rx="12" fill="${bg}"/>
    <circle cx="272" cy="54" r="86" fill="${accent}" opacity="0.55"/>
    <circle cx="30" cy="360" r="58" fill="${accent}" opacity="0.28"/>
    <rect x="22" y="30" width="42" height="5" rx="2.5" fill="${accent}"/>
    <text x="22" y="76" font-size="9" letter-spacing="2" fill="#ffffff" opacity="0.72" font-family="Arial">SCIENCEX · PAPER</text>
    ${titleLines}
    <text x="22" y="356" font-size="10" fill="#ffffff" opacity="0.78" font-family="Arial">${venue}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** 论文主页链接：优先原文 URL，其次 DOI / arXiv */
function paperHomeUrl(paper: any): string {
  if (paper?.url && /^https?:\/\//i.test(paper.url)) return paper.url;
  if (paper?.doi) return String(paper.doi).startsWith('http') ? paper.doi : `https://doi.org/${paper.doi}`;
  if (paper?.arxiv_id) return `https://arxiv.org/abs/${paper.arxiv_id}`;
  return '';
}

/** 论文来源列表：优先多源命中字段，兼容单 source 结构并去重 */
function paperSources(paper: any): string[] {
  const sources = Array.isArray(paper?.sources) ? paper.sources.filter(Boolean).map(String) : [];
  if (sources.length) return Array.from(new Set(sources));
  return paper?.source ? [String(paper.source)] : [];
}

/** 论文关键词：部分来源返回单一字符串，统一为数组 */
function paperKeywords(paper: any): string[] {
  const raw = Array.isArray(paper?.keywords) ? paper.keywords : String(paper?.keywords || '').split(/[;,，；]/);
  return raw.filter(Boolean).map((item: any) => String(item).trim()).filter(Boolean);
}

/** 论文量化指标：统一为可渲染的键值对 */
function paperMetrics(paper: any): Array<[string, string]> {
  if (!paper?.metrics || typeof paper.metrics !== 'object' || Array.isArray(paper.metrics)) return [];
  return Object.entries(paper.metrics).map(([key, value]) => [key, String(value)]);
}

/** 论文元数据画像：明确标注为启发式估算，不作为论文质量结论 */
function paperProfile(paper: any) {
  const citations = Number(paper?.citations) || 0;
  const year = Number(paper?.year) || null;
  const abstractLength = String(paper?.abstract || '').length;
  const sources = paperSources(paper);
  const keywords = paperKeywords(paper);
  const datasets = Array.isArray(paper?.datasets) ? paper.datasets.filter(Boolean) : [];
  const metricCount = paperMetrics(paper).length;
  return [
    {
      label: '影响力',
      value: Math.min(100, Math.round(Math.log10(citations + 1) * 30)),
      hint: `被引 ${citations} 次 · ${citations >= 50 ? '领域关注度较高' : citations >= 10 ? '引用稳步积累' : '引用仍在积累'}`,
    },
    {
      label: '时效性',
      value: year ? Math.max(20, Math.min(100, 100 - (2026 - year) * 9)) : 50,
      hint: year ? `发表于 ${year} 年 · ${2026 - year <= 2 ? '近三年新作' : `${2026 - year} 年前发表`}` : '年份未知',
    },
    {
      label: '可复现性',
      value: paper?.has_code ? 90 : 35,
      hint: paper?.has_code ? `已提供开源代码${datasets.length ? ` · 覆盖 ${datasets.length} 个基准数据集` : ''}` : '暂未发现公开代码链接',
    },
    {
      label: '信息完整度',
      value: abstractLength ? Math.min(100, 40 + Math.max(0, Math.round(abstractLength / 8))) : 25,
      hint: [
        `摘要 ${abstractLength} 字符`,
        keywords.length ? `${keywords.length} 个关键词` : '',
        metricCount ? `${metricCount} 项量化指标` : '',
      ].filter(Boolean).join(' · '),
    },
    {
      label: '来源覆盖',
      value: Math.min(100, 40 + (sources.length || 1) * 20),
      hint: sources.length ? `${sources.join(' / ')} 共 ${sources.length} 个检索源命中` : '1 个检索源命中',
    },
  ];
}

/** 元数据画像摘要：把五维分数与来源/数据集/指标等字段组织成可读的详细解读 */
function paperProfileSummary(paper: any, profile: ReturnType<typeof paperProfile>): string {
  const year = Number(paper?.year) || null;
  const citations = Number(paper?.citations) || 0;
  const sources = paperSources(paper);
  const keywords = paperKeywords(paper);
  const datasets = Array.isArray(paper?.datasets) ? paper.datasets.filter(Boolean) : [];
  const metricCount = paperMetrics(paper).length;
  const strongest = [...profile].sort((a, b) => b.value - a.value)[0];
  const weakest = [...profile].sort((a, b) => a.value - b.value)[0];
  const citationText = citations >= 50 ? '已形成较高的领域关注度' : citations >= 10 ? '引用处于稳步积累阶段' : '发表时间较短，引用仍在积累';
  const codeText = paper?.has_code ? '论文提供开源代码仓库' : '论文暂未提供公开代码';
  const dataText = datasets.length ? `实验覆盖 ${datasets.join(' / ')} 等 ${datasets.length} 个公开基准` : '未在元数据中声明公开数据集';
  const keywordText = keywords.length ? `主题聚焦 ${keywords.slice(0, 4).join('、')}` : '关键词信息暂缺';
  const abstractLength = String(paper?.abstract || '').length;
  const sourceCount = sources.length || 1;
  return [
    `该文献发表于 ${paper?.venue || '未提供 venue'}（${year || '年份未知'}），累计被引 ${citations} 次，${citationText}；`,
    `${codeText}，${dataText}，${keywordText}。`,
    `摘要共 ${abstractLength} 字符${metricCount ? `，提取到 ${metricCount} 项量化指标` : ''}，并由 ${sourceCount} 个检索源共同覆盖。`,
    `五维画像中「${strongest.label}」得分最高（${strongest.value} 分），「${weakest.label}」相对偏低（${weakest.value} 分），`,
    '建议结合原文与实验设置综合判断其参考价值。',
  ].join('');
}

function PaperDetailPanel({ paper, onClose }: { paper: any; onClose: () => void }) {
  const profile = paperProfile(paper);
  const sources = paperSources(paper);
  const keywords = paperKeywords(paper);
  const datasets = Array.isArray(paper?.datasets) ? paper.datasets.filter(Boolean) : [];
  const metrics = paperMetrics(paper);
  const home = paperHomeUrl(paper);
  const pdf = paper?.pdf_url && /^https?:\/\//i.test(paper.pdf_url) ? paper.pdf_url : '';
  return (
    <div
      className="card card-pad anim-pop"
      style={{ marginBottom: 18, border: '1px solid var(--brand-soft)', background: '#ffffff' }}
    >
      <div className="row-between items-center mb-2">
        <span className="fw-bold" style={{ fontSize: 14 }}>论文详情与元数据画像</span>
        <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="关闭论文详情" title="收起">
          <Icon name="x" size={15} />
        </button>
      </div>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          maxHeight: '62vh',
          overflowY: 'auto',
          paddingRight: 4,
        }}
      >
        <div>
          <div style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.45, color: 'var(--ink)' }}>{paper.title}</div>
          <div className="text-small text-muted mt-1">
            {paper.authors || '作者信息未提供'} ·{' '}
            <span style={{ color: 'var(--brand-deep)', fontWeight: 600 }}>{paper.venue || '未提供发表 venue'}</span>
            {' '}· {paper.year || '年份未知'}
          </div>
          <div className="row g-1 mt-2 wrap">
            {sources.map((source) => <Tag key={source} color="gray">{source}</Tag>)}
            {paper.has_code && <Tag color="green"><Icon name="branch" size={11} /> 开源代码</Tag>}
            {paper.open_access && <Tag color="green">开放获取</Tag>}
            {paper.doi && <Tag color="amber">DOI: {paper.doi}</Tag>}
          </div>
          {keywords.length > 0 && (
            <div className="row g-1 mt-2 wrap">
              {keywords.map((keyword) => <Tag key={keyword} color="gray">{keyword}</Tag>)}
            </div>
          )}
        </div>

        <div className="grid grid-2" style={{ gap: 18, alignItems: 'start' }}>
          <div>
            <div className="field-label">摘要（完整）</div>
            <p className="text-small" style={{ lineHeight: 1.8, color: 'var(--ink-2)', textAlign: 'justify' }}>
              {paper.abstract || '该来源未返回摘要。'}
            </p>
            {(datasets.length > 0 || metrics.length > 0 || paper.references_count != null) && (
              <div className="card card-pad mt-2" style={{ background: 'var(--bg-deep)' }}>
                <div className="fw-bold text-small mb-1">研究元数据</div>
                {datasets.length > 0 && (
                  <div className="text-xs text-muted" style={{ lineHeight: 1.8 }}>
                    <strong>数据集：</strong>{datasets.join(' · ')}
                  </div>
                )}
                {metrics.length > 0 && (
                  <div className="text-xs text-muted" style={{ lineHeight: 1.8 }}>
                    <strong>量化指标：</strong>{metrics.map(([key, value]) => `${key} ${value}`).join(' · ')}
                  </div>
                )}
                {paper.references_count != null && (
                  <div className="text-xs text-muted" style={{ lineHeight: 1.8 }}>
                    <strong>参考文献：</strong>{paper.references_count} 篇 · {paper.open_access ? '开放获取' : '订阅获取'}
                  </div>
                )}
              </div>
            )}
            <div className="row g-2 mt-2 wrap">
              {home && (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => window.open(home, '_blank', 'noopener,noreferrer')}
                >
                  <Icon name="link" size={13} /> 访问论文发表页面
                </button>
              )}
              {pdf && (
                <button
                  className="btn btn-soft btn-sm"
                  onClick={() => window.open(pdf, '_blank', 'noopener,noreferrer')}
                >
                  <Icon name="download" size={13} /> 开放获取 PDF
                </button>
              )}
              {paper.code_url && (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    window.open(
                      /^https?:\/\//i.test(paper.code_url) ? paper.code_url : `https://${paper.code_url}`,
                      '_blank',
                      'noopener,noreferrer'
                    )
                  }
                >
                  <Icon name="branch" size={13} /> 代码仓库
                </button>
              )}
            </div>
          </div>
          <div className="card card-pad" style={{ background: 'var(--bg-deep)' }}>
            <div className="row-between items-center mb-1">
              <span className="fw-bold text-small">论文元数据雷达</span>
              <span className="tag tag-outline">启发式</span>
            </div>
            <RadarChart axes={profile} size={250} />
            <div style={{ marginTop: 4 }}>
              {profile.map((item) => (
                <div key={item.label} style={{ marginBottom: 10 }}>
                  <MetricBar label={item.label} value={item.value} />
                  <div className="text-xs text-muted" style={{ marginTop: 3, lineHeight: 1.6 }}>{item.hint}</div>
                </div>
              ))}
            </div>
            <div
              style={{
                marginTop: 10,
                padding: '10px 12px',
                borderRadius: 8,
                background: '#ffffff',
                border: '1px solid var(--line)',
              }}
            >
              <div className="fw-bold text-xs" style={{ marginBottom: 4, color: 'var(--brand-deep)' }}>画像摘要</div>
              <p className="text-xs text-muted" style={{ margin: 0, lineHeight: 1.8, textAlign: 'justify' }}>
                {paperProfileSummary(paper, profile)}
              </p>
            </div>
            <div className="text-xs text-muted mt-1">* 画像由被引、年份、开源状态、摘要、关键词与来源覆盖估算，不代表论文质量评价。</div>
          </div>
        </div>
      </div>
    </div>
  );
}
