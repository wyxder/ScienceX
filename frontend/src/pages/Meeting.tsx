/* 组会汇报 —— REQ-SPC-01：PPT 一键生成 · 导师建议结构化记录 */
import { useEffect, useState } from 'react';
import { api, downloadBlob } from '../api/client';
import Icon from '../components/Icon';
import { Empty, Skeleton, Tag, useToast } from '../components/ui';
import { useIsMobile } from '../hooks/useIsMobile';
import { TaskRunner } from '../components/TaskRunner';

const STATUS_META: Record<string, { label: string; color: string; icon: string }> = {
  todo: { label: '待办', color: 'red', icon: 'clock' },
  doing: { label: '进行中', color: 'amber', icon: 'zap' },
  done: { label: '已完成', color: 'green', icon: 'check' },
};
const NEXT: Record<string, string> = { todo: 'doing', doing: 'done', done: 'todo' };

/* 10 套学术组会 PPT 模板：与后端 backend/src/lib/deck.js 的模板 id 一一对应 */
const PPT_TEMPLATES = [
  { id: 'academic-green', name: '学术严谨 · 森绿', desc: '顶会答辩 / 组会汇报', bg: '#ffffff', accent: '#1B7A5E', soft: '#E8F3EE', ink: '#1F2A24' },
  { id: 'academic-blue', name: '学术蓝 · 数据驱动', desc: '实验进展 / 结果汇报', bg: '#ffffff', accent: '#1D4ED8', soft: '#E7EDFB', ink: '#0B2545' },
  { id: 'minimal-mono', name: '极简灰 · 克制留白', desc: '论文精读 / 方法研讨', bg: '#F7F7F5', accent: '#4B5563', soft: '#ECECEA', ink: '#222222' },
  { id: 'dark-keynote', name: '深色主题 · Keynote', desc: '大型组会 / 学术演讲', bg: '#111827', accent: '#34D399', soft: '#1F2937', ink: '#F9FAFB' },
  { id: 'nature-green', name: 'Nature 期刊风', desc: '顶刊论文 / 成果发布', bg: '#F7FBF6', accent: '#2F6B3A', soft: '#E7F0E4', ink: '#1A2E1A' },
  { id: 'ieee-blue', name: 'IEEE 会议风', desc: '会议报告 / 投稿答辩', bg: '#ffffff', accent: '#1D4ED8', soft: '#E7EDFB', ink: '#0B2545' },
  { id: 'warm-sand', name: '暖沙学术', desc: '课题综述 / 研究计划', bg: '#FBF7EF', accent: '#B07D48', soft: '#F2E7D5', ink: '#3B2F2F' },
  { id: 'violet-lab', name: '紫罗兰实验室', desc: '方法创新 / 模型架构', bg: '#F8F7FF', accent: '#6D5BD0', soft: '#ECE9FB', ink: '#2E2A4F' },
  { id: 'graph-paper', name: '方格实验记录', desc: '消融实验 / 过程复盘', bg: '#FBFBF7', accent: '#0F766E', soft: '#E6F4F1', ink: '#25303B' },
  { id: 'gradient-vivid', name: '活力渐变', desc: '轻松组会 / 进展同步', bg: '#ffffff', accent: '#E11D48', soft: '#FDE8EE', ink: '#18202A' },
];

/** 用真实 SVG 图片作为模板缩略图（不依赖外部图床，保证部署后可见） */
function templatePreviewDataUrl(template: typeof PPT_TEMPLATES[number], index: number): string {
  const dark = template.id === 'dark-keynote';
  const variant = index % 4;
  const shapes = variant === 0
    ? `<circle cx="590" cy="48" r="120" fill="${template.accent}" opacity="0.16"/><rect x="0" y="0" width="10" height="360" fill="${template.accent}"/>`
    : variant === 1
      ? `<rect x="0" y="0" width="640" height="10" fill="${template.accent}"/><circle cx="80" cy="310" r="150" fill="${template.accent}" opacity="0.12"/>`
      : variant === 2
        ? `<rect x="480" y="0" width="160" height="360" fill="${template.accent}" opacity="0.12"/><circle cx="560" cy="290" r="90" fill="${template.accent}" opacity="0.22"/>`
        : `<rect x="40" y="238" width="560" height="1" fill="${template.accent}" opacity="0.35"/><circle cx="540" cy="80" r="70" fill="${template.accent}" opacity="0.18"/>`;
  const bars = variant === 3
    ? `<rect x="430" y="260" width="26" height="40" rx="4" fill="${template.accent}" opacity="0.55"/><rect x="466" y="240" width="26" height="60" rx="4" fill="${template.accent}" opacity="0.75"/><rect x="502" y="215" width="26" height="85" rx="4" fill="${template.accent}"/>`
    : `<rect x="40" y="252" width="170" height="46" rx="8" fill="${template.soft}"/><rect x="224" y="252" width="170" height="46" rx="8" fill="${template.soft}"/><rect x="408" y="252" width="110" height="46" rx="8" fill="${template.soft}"/>`;
  const titleColor = dark ? '#F9FAFB' : template.ink;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <rect width="640" height="360" rx="14" fill="${template.bg}"/>
    ${shapes}
    <text x="40" y="66" font-size="12" letter-spacing="3" font-family="Arial, Microsoft YaHei" fill="${template.accent}">SCIENCEX · ACADEMIC REPORT</text>
    <text x="40" y="124" font-size="34" font-weight="800" font-family="Microsoft YaHei, Arial" fill="${titleColor}">${template.name.replace(' · ', ' · ')}</text>
    <text x="40" y="162" font-size="15" font-family="Microsoft YaHei, Arial" fill="${titleColor}" opacity="0.62">${template.desc}</text>
    <rect x="40" y="192" width="120" height="5" rx="2.5" fill="${template.accent}"/>
    <text x="40" y="228" font-size="13" font-family="Microsoft YaHei, Arial" fill="${titleColor}" opacity="0.72">研究进展 · 实验设置 · 结果分析 · 下周计划</text>
    ${bars}
    <text x="40" y="334" font-size="10" font-family="Arial, Microsoft YaHei" fill="${titleColor}" opacity="0.42">2026 · GROUP MEETING PRESENTATION</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/* 生成结果区默认展示的示例界面（标记为示例，实际生成后替换） */
const DEMO_DECK_RESULT = {
  file_name: '组会汇报_示例_研究进展.pptx',
  pages: 12,
  template_name: '学术严谨 · 森绿',
  is_demo: true,
  outline: [
    { page: 1, title: '封面', note: '题目 · 汇报人 · 日期' },
    { page: 2, title: '汇报大纲', note: '研究背景 / 方法 / 实验 / 计划' },
    { page: 3, title: '研究背景与科学问题', note: '领域痛点 · 研究动机' },
    { page: 4, title: '方法框架', note: '整体架构 · 关键模块' },
    { page: 5, title: '实验设置', note: '数据集 · 协议 · 指标' },
    { page: 6, title: '主结果', note: 'UF1 / UAR 对比' },
    { page: 7, title: '消融实验', note: '模块贡献分析' },
    { page: 8, title: 'SOTA 对标', note: '统一协议比较' },
    { page: 9, title: '结果可视化', note: '趋势与误差分析' },
    { page: 10, title: '问题与讨论', note: '失败案例 · 风险' },
    { page: 11, title: '下周计划', note: '实验 / 写作 / 投稿' },
    { page: 12, title: 'Q&A', note: '致谢与讨论' },
  ],
};

function downloadBase64File(base64: string, fileName: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function Meeting() {
  const toast = useToast();
  const isMobile = useIsMobile();
  /* PPT 生成 */
  const [source, setSource] = useState('up9 baseline 多数据集验证进展');
  const [template, setTemplate] = useState('academic-green');
  const [taskId, setTaskId] = useState<string | null>(null);
  const [deckResult, setDeckResult] = useState<any>(DEMO_DECK_RESULT);
  const [deckIsDemo, setDeckIsDemo] = useState(true);
  /* 导师建议 */
  const [advice, setAdvice] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [meetingText, setMeetingText] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extracted, setExtracted] = useState<any>(null);
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    (async () => {
      const r = await api<{ items: any[] }>('/advice');
      setAdvice(r.items);
      setLoading(false);
    })();
  }, []);

  const generateDeck = async () => {
    if (!source.trim()) return toast('请先填写汇报主题 / 研究内容', 'info');
    try {
      const r = await api<{ task_id: string }>('/deck/generate', { method: 'POST', body: { source, template } });
      setTaskId(r.task_id);
      setDeckIsDemo(true);
      setDeckResult({ ...DEMO_DECK_RESULT, template_name: PPT_TEMPLATES.find((item) => item.id === template)?.name || DEMO_DECK_RESULT.template_name });
    } catch (error: any) {
      toast(error?.message || 'PPT 生成失败，请稍后重试', 'err');
    }
  };

  const downloadDeck = async () => {
    if (deckIsDemo) return toast('当前为示例结果，请先点击「生成汇报 PPT」', 'info');
    if (!deckResult?.file_name) return;
    try {
      // Serverless 下优先使用任务返回的 base64，避免跨实例下载 404
      if (deckResult.data_base64) {
        downloadBase64File(deckResult.data_base64, deckResult.file_name);
      } else {
        await downloadBlob(deckResult.download_url, deckResult.file_name);
      }
      toast('PPT 已开始下载');
    } catch (error: any) {
      toast(error?.message || 'PPT 下载失败，请重新生成', 'err');
    }
  };

  const extract = async () => {
    if (meetingText.trim().length < 10) return toast('请粘贴至少 10 字的会议记录', 'info');
    setExtracting(true); setExtracted(null);
    try {
      const r = await api('/advice/extract', { method: 'POST', body: { text: meetingText, audio: false } });
      setExtracted(r);
      toast(`已抽取 ${r.items.length} 条建议`);
    } finally { setExtracting(false); }
  };

  const cycleStatus = async (a: any) => {
    const next = NEXT[a.status] || 'doing';
    await api(`/advice/${a.id}`, { method: 'PATCH', body: { status: next } });
    setAdvice((xs) => xs.map((x) => (x.id === a.id ? { ...x, status: next } : x)));
  };

  const saveExtracted = async () => {
    /* 演示环境：本地合并展示（后端 PATCH /advice/:id 支持持久化状态） */
    setAdvice((xs) => [
      ...extracted.items.map((it: any, i: number) => ({
        id: `new_${Date.now()}_${i}`, meeting: extracted.meeting, from: extracted.from,
        date: new Date().toISOString(), category: it.category, content: it.content, status: 'todo', todo: it.todo,
      })),
      ...xs,
    ]);
    setExtracted(null); setMeetingText('');
    toast('建议已存入记录');
  };

  const shown = filter === 'all' ? advice : advice.filter((a) => a.status === filter);

  return (
    <div className="page" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* ===== 上：PPT 模板选择与生成 ===== */}
      <div className="card card-pad" style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="row-between wrap g-2">
          <div className="fw-bold" style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="play" size={15} /> 组会 PPT 一键生成
            <Tag color="green">10 套学术模板</Tag>
          </div>
          <span className="text-xs text-muted">选择模板 → 填写主题 → 生成可下载的 .pptx</span>
        </div>

        <div className="row g-2 wrap" style={{ alignItems: 'flex-end' }}>
          <div className="grow" style={{ minWidth: 280 }}>
            <div className="field-label">汇报主题 / 研究内容</div>
            <textarea className="textarea" rows={2} value={source} onChange={(e) => setSource(e.target.value)}
              placeholder="例：up9 baseline 多数据集验证进展" />
          </div>
          <button className="btn btn-primary" onClick={generateDeck} style={{ height: 42 }}>
            <Icon name="zap" size={14} /> 生成汇报 PPT
          </button>
        </div>

        <div>
          <div className="field-label">选择学术模板（{PPT_TEMPLATES.length} 套）</div>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${isMobile ? 138 : 172}px, 1fr))`, gap: 10 }}>
            {PPT_TEMPLATES.map((item) => {
              const selected = template === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTemplate(item.id)}
                  style={{
                    textAlign: 'left', padding: 0, overflow: 'hidden', cursor: 'pointer',
                    borderRadius: 12, background: '#ffffff',
                    border: selected ? `1.5px solid ${item.accent}` : '1px solid var(--line)',
                    boxShadow: selected ? `0 4px 14px ${item.accent}22` : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <img
                    src={templatePreviewDataUrl(item, PPT_TEMPLATES.indexOf(item))}
                    alt={`${item.name} PPT 模板预览`}
                    loading="lazy"
                    style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', display: 'block' }}
                  />
                  <div style={{ padding: '7px 9px' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#1f2a24' }}>{item.name}</div>
                    <div className="text-xs text-muted" style={{ marginTop: 1 }}>{item.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 生成结果 */}
      <div className="card card-pad" style={{ flex: 'none' }}>
        <div className="fw-bold mb-2" style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="doc" size={15} /> 生成结果
        </div>
        {!deckResult ? (
          <Empty icon="doc" text="选择上方模板并点击「生成汇报 PPT」" />
        ) : (
          <div className="anim-pop" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="row g-2 wrap">
              <Tag color="green"><Icon name="check" size={11} />{deckResult.file_name}</Tag>
              <Tag color="gray">{deckResult.pages} 页</Tag>
              {deckResult.template_name && <Tag color="blue">{deckResult.template_name}</Tag>}
              {deckIsDemo && <Tag color="amber">示例结果</Tag>}
            </div>
            <div className="card card-pad" style={{ background: 'var(--brand-softer)', borderColor: 'var(--brand-soft)' }}>
              <div className="text-xs text-muted mb-1">PPT 大纲</div>
              {deckResult.outline.map((o: any, i: number) => (
                <div key={i} className="row g-2 text-small" style={{ padding: '3px 0' }}>
                  <span className="mono text-muted" style={{ flex: 'none' }}>P{o.page}</span>
                  <span className="fw-bold" style={{ flex: 'none' }}>{o.title}</span>
                  <span className="text-xs text-muted">{o.note}</span>
                </div>
              ))}
            </div>
            <button className="btn btn-soft btn-sm" style={{ alignSelf: 'flex-start' }} onClick={downloadDeck}>
              <Icon name="download" size={12} /> 下载 .pptx
            </button>
          </div>
        )}
      </div>

      {/* ===== 下：导师建议记录 ===== */}
      <div className="card" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 300 }}>
        <div className="row-between wrap g-2" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
          <div className="fw-bold" style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="quote" size={15} /> 导师建议记录
          </div>
          <div className="row g-1">
            {['all', 'todo', 'doing', 'done'].map((k) => (
              <button key={k} className={`tag ${filter === k ? 'tag-green' : 'tag-outline'}`} style={{ cursor: 'pointer', border: 'none' }}
                onClick={() => setFilter(k)}>{k === 'all' ? '全部' : STATUS_META[k].label}</button>
            ))}
          </div>
        </div>

        <div className="page-scroll" style={{ flex: 1, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* 抽取输入区 */}
          <div className="card card-pad" style={{ borderColor: 'var(--brand-soft)', background: 'var(--surface)' }}>
            <div className="row-between mb-1">
              <span className="text-xs text-muted">粘贴组会记录 / 导师语音转写文本，AI 自动抽取待办建议</span>
              {extracted && <Tag color="green">待保存 {extracted.items.length} 条</Tag>}
            </div>
            {!extracted ? (
              <>
                <textarea className="textarea" rows={2} value={meetingText} onChange={(e) => setMeetingText(e.target.value)}
                  placeholder="例：韩老师：对比实验要控制变量，backbone 规模差异要说明；补三个种子的实验…" />
                <button className="btn btn-soft btn-sm mt-2" onClick={extract} disabled={extracting}>
                  {extracting ? <span className="spinner" /> : <Icon name="spark" size={12} />} 智能抽取建议
                </button>
              </>
            ) : (
              <div className="anim-pop" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="text-xs text-muted">来源：{extracted.meeting} · {extracted.from} · {extracted.source}</div>
                {extracted.items.map((it: any, i: number) => (
                  <div key={i} className="row g-2 text-small" style={{ alignItems: 'flex-start' }}>
                    <Tag color="gray" style={{ flex: 'none' }}>{it.category}</Tag>
                    <span style={{ flex: 1, lineHeight: 1.7 }}>{it.content}</span>
                  </div>
                ))}
                <div className="row g-1 mt-1">
                  <button className="btn btn-primary btn-sm" onClick={saveExtracted}><Icon name="check" size={12} />保存到记录</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setExtracted(null)}>放弃</button>
                </div>
              </div>
            )}
          </div>

          {/* 记录列表 */}
          {loading ? (
            <Skeleton lines={4} h={44} />
          ) : shown.length === 0 ? (
            <Empty icon="quote" text="暂无建议记录" />
          ) : (
            shown.map((a, i) => {
              const meta = STATUS_META[a.status] || STATUS_META.todo;
              return (
                <div key={a.id} className="card card-pad anim-in" style={{ display: 'flex', gap: 12, alignItems: 'flex-start', animationDelay: `${i * 40}ms` }}>
                  <button className="btn btn-icon btn-sm" style={{ flex: 'none', marginTop: 2, color: `var(--${a.status === 'done' ? 'brand' : a.status === 'doing' ? 'amber' : 'muted'})` }}
                    onClick={() => cycleStatus(a)} title="点击切换状态">
                    <Icon name={meta.icon as any} size={15} />
                  </button>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row g-2 wrap mb-1">
                      <Tag color="gray">{a.category}</Tag>
                      <span className="text-xs text-muted">{a.meeting} · {a.from} · {String(a.date).slice(0, 10)}</span>
                    </div>
                    <p className="text-small" style={{ lineHeight: 1.75, textDecoration: a.status === 'done' ? 'line-through' : 'none', opacity: a.status === 'done' ? 0.6 : 1 }}>
                      {a.content}
                    </p>
                    {a.todo && a.status !== 'done' && (
                      <div className="text-xs mt-1" style={{ color: 'var(--brand-strong)', display: 'flex', alignItems: 'center', gap: 5 }}>
                        <Icon name="target" size={12} /> 待办：{a.todo}
                      </div>
                    )}
                  </div>
                  <Tag color={meta.color as any} style={{ flex: 'none' }}>{meta.label}</Tag>
                </div>
              );
            })
          )}
        </div>
      </div>

      <TaskRunner taskId={taskId} title="组会 PPT 生成" onClose={() => setTaskId(null)} onDone={(r) => { setDeckResult(r); setDeckIsDemo(false); }} />
    </div>
  );
}
