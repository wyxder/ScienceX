/**
 * 学术组会 PPT 生成器：10 套模板，真实输出可下载的 .pptx。
 * 演示环境内容基于项目内置科研数据；页面中已标注「演示数据，请替换为真实结果」。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
// 与服务端持久化共用可写目录：本地 .data；Vercel/Lambda 只读文件系统自动回退到 /tmp
const { dataDir } = require('./store');
const DECKS_DIR = path.join(dataDir, 'decks');

const TEMPLATES = [
  { id: 'academic-green', name: '学术严谨 · 森绿', desc: '顶会答辩 / 组会汇报', bg: 'FFFFFF', ink: '1F2A24', accent: '1B7A5E', soft: 'E8F3EE', second: 'C2762B' },
  { id: 'academic-blue', name: '学术蓝 · 数据驱动', desc: '实验进展 / 结果汇报', bg: 'FFFFFF', ink: '0B2545', accent: '1D4ED8', soft: 'E7EDFB', second: '0F766E' },
  { id: 'minimal-mono', name: '极简灰 · 克制留白', desc: '论文精读 / 方法研讨', bg: 'F7F7F5', ink: '222222', accent: '4B5563', soft: 'ECECEA', second: 'B45309' },
  { id: 'dark-keynote', name: '深色主题 · Keynote', desc: '大型组会 / 学术演讲', bg: '111827', ink: 'F9FAFB', accent: '34D399', soft: '1F2937', second: 'FBBF24' },
  { id: 'nature-green', name: 'Nature 期刊风', desc: '顶刊论文 / 成果发布', bg: 'F7FBF6', ink: '1A2E1A', accent: '2F6B3A', soft: 'E7F0E4', second: 'B07D48' },
  { id: 'ieee-blue', name: 'IEEE 会议风', desc: '会议报告 / 投稿答辩', bg: 'FFFFFF', ink: '0B2545', accent: '1D4ED8', soft: 'E7EDFB', second: 'DC2626' },
  { id: 'warm-sand', name: '暖沙学术', desc: '课题综述 / 研究计划', bg: 'FBF7EF', ink: '3B2F2F', accent: 'B07D48', soft: 'F2E7D5', second: '2F6B3A' },
  { id: 'violet-lab', name: '紫罗兰实验室', desc: '方法创新 / 模型架构', bg: 'F8F7FF', ink: '2E2A4F', accent: '6D5BD0', soft: 'ECE9FB', second: 'C026D3' },
  { id: 'graph-paper', name: '方格实验记录', desc: '消融实验 / 过程复盘', bg: 'FBFBF7', ink: '25303B', accent: '0F766E', soft: 'E6F4F1', second: 'C2762B' },
  { id: 'gradient-vivid', name: '活力渐变', desc: '轻松组会 / 进展同步', bg: 'FFFFFF', ink: '18202A', accent: 'E11D48', soft: 'FDE8EE', second: '2563EB' },
];

const TEMPLATE_MAP = new Map(TEMPLATES.map((item) => [item.id, item]));
const FONT = 'Microsoft YaHei';

function ensureDir() {
  fs.mkdirSync(DECKS_DIR, { recursive: true });
}

function header(pptx, slide, tpl, title, page, subtitle = '') {
  slide.background = { color: tpl.bg };
  slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.09, fill: { color: tpl.accent } });
  slide.addText(title, { x: 0.62, y: 0.35, w: 10.4, h: 0.62, fontSize: 24, bold: true, color: tpl.ink, fontFace: FONT });
  if (subtitle) {
    slide.addText(subtitle, { x: 0.64, y: 0.98, w: 10.8, h: 0.35, fontSize: 11, color: tpl.ink, transparency: 35, fontFace: FONT });
  }
  slide.addText(String(page).padStart(2, '0'), { x: 12.1, y: 0.38, w: 0.65, h: 0.45, fontSize: 14, bold: true, color: tpl.accent, align: 'right', fontFace: FONT });
  slide.addShape(pptx.ShapeType.rect, { x: 0.62, y: 7.02, w: 12.1, h: 0.02, fill: { color: tpl.soft } });
}

function bullets(slide, tpl, items, opts = {}) {
  const rows = items.map((item) => ({ text: item, options: { bullet: { code: '25CF' }, color: tpl.ink, fontSize: opts.fontSize || 16, breakLine: true, paraSpaceAfterPt: 10 } }));
  slide.addText(rows, { x: opts.x || 0.75, y: opts.y || 1.55, w: opts.w || 11.7, h: opts.h || 4.9, fontFace: FONT, valign: 'top', color: tpl.ink });
}

function card(slide, pptx, tpl, { x, y, w, h, title, body }) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: tpl.soft }, line: { color: tpl.soft, width: 1 } });
  slide.addText(title, { x: x + 0.22, y: y + 0.16, w: w - 0.44, h: 0.35, fontSize: 15, bold: true, color: tpl.accent, fontFace: FONT });
  slide.addText(body, { x: x + 0.22, y: y + 0.58, w: w - 0.44, h: h - 0.7, fontSize: 11.5, color: tpl.ink, fontFace: FONT, valign: 'top' });
}

function buildOutline(source) {
  return [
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
  ];
}

async function buildDeck({ source = '', template = 'academic-green', userId = null } = {}) {
  const PptxGenJS = require('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'ScienceX';
  pptx.subject = '学术组会汇报';
  pptx.title = `${source || '科研进展'} · 组会汇报`;
  const tpl = TEMPLATE_MAP.get(template) || TEMPLATES[0];
  const topic = String(source || 'up9 baseline 多数据集验证进展').slice(0, 80);
  const outline = buildOutline(topic);

  // 1 封面
  const cover = pptx.addSlide();
  cover.background = { color: tpl.bg };
  cover.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.22, h: 7.5, fill: { color: tpl.accent } });
  cover.addText('ScienceX · 学术组会汇报', { x: 0.9, y: 1.0, w: 8, h: 0.4, fontSize: 14, bold: true, color: tpl.accent, fontFace: FONT, charSpacing: 1.5 });
  cover.addText(topic, { x: 0.9, y: 1.6, w: 11.2, h: 1.6, fontSize: 34, bold: true, color: tpl.ink, fontFace: FONT, valign: 'mid' });
  cover.addShape(pptx.ShapeType.rect, { x: 0.92, y: 3.35, w: 1.8, h: 0.08, fill: { color: tpl.second } });
  cover.addText('阶段性研究进展与下一步计划', { x: 0.9, y: 3.65, w: 9, h: 0.4, fontSize: 16, color: tpl.ink, transparency: 25, fontFace: FONT });
  cover.addText(`${new Date().toLocaleDateString('zh-CN')} · ${tpl.name}`, { x: 0.9, y: 5.9, w: 8, h: 0.4, fontSize: 12, color: tpl.ink, transparency: 45, fontFace: FONT });
  cover.addText('汇报人：陈墨', { x: 9.6, y: 5.9, w: 3, h: 0.4, fontSize: 12, color: tpl.ink, transparency: 35, align: 'right', fontFace: FONT });

  // 2 目录
  const agenda = pptx.addSlide();
  header(pptx, agenda, tpl, '汇报大纲', 2, 'Agenda · 本次汇报结构');
  outline.slice(1, 11).forEach((item, index) => {
    const row = Math.floor(index / 3);
    const col = index % 3;
    card(agenda, pptx, tpl, {
      x: 0.7 + col * 4.05, y: 1.45 + row * 1.68, w: 3.7, h: 1.35,
      title: `${String(item.page).padStart(2, '0')} · ${item.title}`, body: item.note,
    });
  });

  // 3 背景
  const background = pptx.addSlide();
  header(pptx, background, tpl, '研究背景与科学问题', 3, 'Background & Problem Formulation');
  bullets(background, tpl, [
    '微表情持续时间仅 1/25–1/2 秒，动作幅度微弱，现有视觉模型易受刚体运动干扰。',
    '公开数据集规模有限（CASME II / SAMM / SMIC 均不足千例），类别分布长尾明显。',
    '跨数据集域差异导致性能衰减 12–20 个百分点，LOSO 协议下的泛化仍是核心挑战。',
    '本研究问题：如何将面部动作单元（AU）结构化先验稳定注入 Transformer 主干，并控制噪声传播。',
  ], { fontSize: 15 });

  // 4 方法
  const method = pptx.addSlide();
  header(pptx, method, tpl, '方法框架', 4, 'Method · 整体架构与关键模块');
  card(method, pptx, tpl, { x: 0.7, y: 1.5, w: 3.8, h: 2.2, title: '① AU 图编码', body: '构建 17 节点动作单元拓扑，学习 AU 间关系权重，输出结构化先验 token。' });
  card(method, pptx, tpl, { x: 4.75, y: 1.5, w: 3.8, h: 2.2, title: '② 跨层交互', body: 'ViT 主干与 AU 图分支双向门控融合，抑制 OpenFace 伪标签噪声。' });
  card(method, pptx, tpl, { x: 8.8, y: 1.5, w: 3.8, h: 2.2, title: '③ 时序聚合', body: 'RAFT 光流引导时序注意力，捕捉瞬态肌肉运动，输出分类与 AU 辅助头。' });
  bullets(method, tpl, [
    '训练目标：分类交叉熵 + AU 辅助监督 + 跨层一致性正则。',
    '推理阶段仅保留视觉主干与轻量 AU 适配器，满足实时性要求。',
  ], { y: 4.15, fontSize: 14 });

  // 5 实验设置
  const setup = pptx.addSlide();
  header(pptx, setup, tpl, '实验设置', 5, 'Experimental Setup');
  setup.addTable([
    [{ text: '数据集', options: { bold: true, color: tpl.bg, fill: { color: tpl.accent } } }, { text: '样本数', options: { bold: true, color: tpl.bg, fill: { color: tpl.accent } } }, { text: '协议', options: { bold: true, color: tpl.bg, fill: { color: tpl.accent } } }, { text: '评价指标', options: { bold: true, color: tpl.bg, fill: { color: tpl.accent } } }],
    ['CASME II', '247', 'LOSO', 'UF1 / UAR'],
    ['SAMM', '159', 'LOSO', 'UF1 / UAR'],
    ['SMIC', '157', 'LOSO', 'UF1 / UAR'],
  ], { x: 0.8, y: 1.6, w: 11.6, h: 2.6, fontSize: 14, color: tpl.ink, border: { color: tpl.soft, pt: 1 }, fontFace: FONT, rowH: 0.55 });
  bullets(setup, tpl, [
    '所有对比方法统一采用 Leave-One-Subject-Out 协议，避免主体泄露。',
    '每个配置运行 3 个随机种子（7 / 13 / 42），报告均值与标准差。',
    '硬件环境：单卡 RTX 4090，80 epochs，AdamW，学习率 3e-4。',
  ], { y: 4.55, fontSize: 13.5 });

  // 6 主结果（柱状图）
  const result = pptx.addSlide();
  header(pptx, result, tpl, '主结果 · CASME II', 6, 'Main Results · UF1 Comparison（演示数据，请替换为真实结果）');
  result.addChart(pptx.ChartType.bar, [
    { name: 'UF1', labels: ['up9 Baseline', 'GraphAU', 'AUFormer', 'Ours'], values: [0.6464, 0.672, 0.708, 0.7145] },
  ], {
    x: 0.8, y: 1.45, w: 8.3, h: 5.1, barDir: 'col',
    chartColors: [tpl.accent], showLegend: false, showValue: true, dataLabelFontSize: 11,
    catAxisLabelColor: tpl.ink, valAxisLabelColor: tpl.ink, catAxisLabelFontFace: FONT, valAxisLabelFontFace: FONT,
    valGridLine: { color: tpl.soft, style: 'dash' }, valAxisMaxVal: 0.8,
  });
  card(result, pptx, tpl, { x: 9.35, y: 1.5, w: 3.3, h: 1.55, title: '关键结论', body: '跨层 AU 交互带来 +6.8 UF1 点提升，优于 GraphAU 与 AUFormer。' });
  card(result, pptx, tpl, { x: 9.35, y: 3.25, w: 3.3, h: 1.55, title: '稳定性', body: '3 个随机种子标准差 0.0031，结果稳定。' });
  card(result, pptx, tpl, { x: 9.35, y: 5.0, w: 3.3, h: 1.55, title: '待确认', body: 'SAMM / SMIC 交叉验证结果待下周补齐。' });

  // 7 消融
  const ablation = pptx.addSlide();
  header(pptx, ablation, tpl, '消融实验', 7, 'Ablation Study · 模块贡献');
  ablation.addTable([
    [{ text: '配置', options: { bold: true, color: tpl.bg, fill: { color: tpl.accent } } }, { text: 'UF1', options: { bold: true, color: tpl.bg, fill: { color: tpl.accent } } }, { text: 'UAR', options: { bold: true, color: tpl.bg, fill: { color: tpl.accent } } }, { text: 'Δ', options: { bold: true, color: tpl.bg, fill: { color: tpl.accent } } }],
    ['Baseline', '0.6464', '0.6414', '—'],
    ['+ AU 图分支', '0.6892', '0.6810', '+4.3'],
    ['+ 跨层交互', '0.7080', '0.7015', '+1.9'],
    ['+ 光流引导', '0.7145', '0.7092', '+0.7'],
  ], { x: 0.8, y: 1.55, w: 11.5, h: 2.7, fontSize: 14, color: tpl.ink, border: { color: tpl.soft, pt: 1 }, fontFace: FONT, rowH: 0.55 });
  bullets(ablation, tpl, [
    'AU 图分支贡献最大；跨层交互提升稳定；光流引导对小样本类别收益更明显。',
    '移除 AU 辅助损失后 UF1 下降 2.1 点，说明多任务监督有效。',
  ], { y: 4.7, fontSize: 13.5 });

  // 8 SOTA
  const sota = pptx.addSlide();
  header(pptx, sota, tpl, 'SOTA 对标', 8, 'Comparison under LOSO Protocol（演示数据）');
  sota.addChart(pptx.ChartType.bar, [
    { name: 'UF1', labels: ['LBP-TOP', 'CNN-RNN', 'GraphAU', 'AUFormer', 'Ours'], values: [0.45, 0.65, 0.672, 0.708, 0.7145] },
  ], {
    x: 0.8, y: 1.45, w: 11.5, h: 4.9, barDir: 'bar',
    chartColors: [tpl.second], showLegend: false, showValue: true, dataLabelFontSize: 11,
    catAxisLabelColor: tpl.ink, valAxisLabelColor: tpl.ink, catAxisLabelFontFace: FONT, valAxisLabelFontFace: FONT,
    valGridLine: { color: tpl.soft, style: 'dash' }, valAxisMaxVal: 0.8,
  });

  // 9 可视化分析
  const chartSlide = pptx.addSlide();
  header(pptx, chartSlide, tpl, '结果可视化 · 趋势分析', 9, 'Visualization · 多数据集趋势（演示数据）');
  chartSlide.addChart(pptx.ChartType.line, [
    { name: 'CASME II', labels: ['Seed 7', 'Seed 13', 'Seed 42'], values: [0.714, 0.713, 0.716] },
    { name: 'SAMM', labels: ['Seed 7', 'Seed 13', 'Seed 42'], values: [0.682, 0.679, 0.684] },
    { name: 'SMIC', labels: ['Seed 7', 'Seed 13', 'Seed 42'], values: [0.651, 0.648, 0.653] },
  ], {
    x: 0.8, y: 1.45, w: 11.5, h: 4.9,
    chartColors: [tpl.accent, tpl.second, tpl.ink], showLegend: true, legendPos: 'b', showValue: false,
    catAxisLabelColor: tpl.ink, valAxisLabelColor: tpl.ink, catAxisLabelFontFace: FONT, valAxisLabelFontFace: FONT,
    valGridLine: { color: tpl.soft, style: 'dash' },
  });

  // 10 问题与讨论
  const discussion = pptx.addSlide();
  header(pptx, discussion, tpl, '问题与讨论', 10, 'Discussion · 风险与改进方向');
  card(discussion, pptx, tpl, { x: 0.7, y: 1.55, w: 5.7, h: 1.9, title: '现象', body: 'SAMM 上跨数据集性能下降明显，AU 伪标签噪声在小样本类别上被放大。' });
  card(discussion, pptx, tpl, { x: 6.7, y: 1.55, w: 5.9, h: 1.9, title: '可能原因', body: '训练集与测试集的摄像机帧率、光照和受试者人群分布存在差异。' });
  card(discussion, pptx, tpl, { x: 0.7, y: 3.7, w: 5.7, h: 1.9, title: '改进方向', body: '引入域自适应与 AU 噪声鲁棒训练；补充跨库联合训练实验。' });
  card(discussion, pptx, tpl, { x: 6.7, y: 3.7, w: 5.9, h: 1.9, title: '需要导师建议', body: '是否将 SAMM 作为主评测集；消融实验是否需要增加 5 个种子。' });

  // 11 下周计划
  const plan = pptx.addSlide();
  header(pptx, plan, tpl, '下周计划', 11, 'Next Week · 任务拆解');
  const plans = [
    ['周一–周二', '补齐 SAMM / SMIC 三个种子实验，汇总均值±方差'],
    ['周三–周四', '完成域自适应模块实现与首轮消融'],
    ['周五', '更新论文实验章节，生成图表并内部评审'],
    ['周末', '整理代码与实验记录，准备组会复盘'],
  ];
  plans.forEach((item, index) => {
    card(plan, pptx, tpl, { x: 0.7, y: 1.5 + index * 1.27, w: 11.9, h: 1.05, title: item[0], body: item[1] });
  });

  // 12 Q&A
  const qa = pptx.addSlide();
  qa.background = { color: tpl.bg };
  qa.addShape(pptx.ShapeType.rect, { x: 0, y: 3.1, w: 13.33, h: 0.08, fill: { color: tpl.accent } });
  qa.addText('Q & A', { x: 0.8, y: 2.1, w: 11.7, h: 0.9, fontSize: 44, bold: true, color: tpl.ink, align: 'center', fontFace: FONT });
  qa.addText('感谢聆听 · 欢迎批评指正', { x: 0.8, y: 3.45, w: 11.7, h: 0.5, fontSize: 18, color: tpl.ink, transparency: 30, align: 'center', fontFace: FONT });
  qa.addText('ScienceX 科研工作台 · 组会汇报', { x: 0.8, y: 6.4, w: 11.7, h: 0.35, fontSize: 11, color: tpl.accent, align: 'center', fontFace: FONT });

  ensureDir();
  const id = crypto.randomUUID();
  const filePath = path.join(DECKS_DIR, `${id}.pptx`);
  await pptx.writeFile({ fileName: filePath });
  const buffer = fs.readFileSync(filePath);
  return {
    id,
    file_name: `组会汇报_${topic.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 24) || '科研进展'}.pptx`,
    pages: 12,
    outline,
    template: tpl.id,
    template_name: tpl.name,
    download_url: `/api/v1/decks/${id}/download`,
    // Serverless 多实例时下载请求可能落到另一实例，前端可用 base64 直接触发本地下载
    data_base64: buffer.toString('base64'),
    file_size: buffer.length,
    generated_at: new Date().toISOString(),
  };
}

function resolveDeckFile(id) {
  if (!/^[\w-]{8,64}$/.test(String(id || ''))) return null;
  const file = path.join(DECKS_DIR, `${id}.pptx`);
  return fs.existsSync(file) ? file : null;
}

module.exports = { TEMPLATES, buildDeck, resolveDeckFile, DECKS_DIR };