/**
 * 文献知识解析：基于结构化正文生成思维导图与七段式速览。
 *
 * 优先调用真实模型（默认 DeepSeek V4.1 Flash）；无模型或调用失败时，
 * 使用正文原句生成可核对的启发式摘要，绝不回退固定演示文案。
 */
const gateway = require('../lib/model-gateway');

const SEVEN_KEYS = [
  '一、研究背景 (Background)',
  '二、核心痛点 (Problem)',
  '三、创新方法 (Method)',
  '四、实验验证 (Experiment)',
  '五、论文结论 (Conclusion)',
  '六、优缺评析 (Pros & Cons)',
  '七、科研启发 (Takeaways)',
];

const DEFAULT_MODEL = 'DeepSeek V4.1 Flash';
const MAX_CONTEXT_CHARS = 18000;

function paragraphText(paragraph) {
  if (typeof paragraph === 'string') return paragraph.trim();
  return String(paragraph?.text || '').trim();
}

/** 将文档结构化正文压成带章节标题的上下文，供模型与启发式规则共用 */
function buildDocumentContext(doc, maxChars = MAX_CONTEXT_CHARS) {
  if (doc?.parse_meta?.engine === 'placeholder') return '';
  const sections = Array.isArray(doc?.structured?.sections) ? doc.structured.sections : [];
  const parts = [];
  for (const section of sections) {
    const paragraphs = (section.paragraphs || []).map(paragraphText).filter(Boolean);
    if (!paragraphs.length) continue;
    parts.push(`## ${section.title || '正文'}\n${paragraphs.join('\n')}`);
  }
  const body = parts.length ? parts.join('\n\n') : String(doc?.text || '').trim();
  const head = [
    doc?.title ? `标题：${doc.title}` : '',
    doc?.authors ? `作者：${doc.authors}` : '',
    doc?.abstract ? `摘要：${doc.abstract}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const text = [head, body].filter(Boolean).join('\n\n');
  return text.slice(0, maxChars);
}

function clip(text, max = 180) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function firstSentence(text, max = 180) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  const match = value.match(/^.{20,}?[。.!?！？](?:\s|$)/);
  return clip(match ? match[0] : value, max);
}

function sectionParagraphs(doc, pattern) {
  const sections = Array.isArray(doc?.structured?.sections) ? doc.structured.sections : [];
  const section = sections.find((item) => pattern.test(String(item.title || '')));
  if (!section) return '';
  return (section.paragraphs || []).map(paragraphText).filter(Boolean).join(' ');
}

function pickExcerpt(doc, patterns, fallback = '') {
  for (const pattern of patterns) {
    const text = sectionParagraphs(doc, pattern);
    if (text) return firstSentence(text, 200);
  }
  return fallback;
}

/** 基于原文的思维导图（无模型时使用，节点标题均来自章节与段落首句） */
function heuristicMindmap(doc) {
  if (doc?.parse_meta?.engine === 'placeholder') {
    return { title: clip(doc?.title || '暂无可读正文', 40), children: [{ title: '未提取到可读文本层', children: [] }] };
  }
  const sections = Array.isArray(doc?.structured?.sections) ? doc.structured.sections : [];
  const children = sections
    .filter((section) => (section.paragraphs || []).length)
    .slice(0, 6)
    .map((section) => {
      const points = (section.paragraphs || [])
        .map(paragraphText)
        .filter(Boolean)
        .slice(0, 3)
        .map((paragraph) => ({ title: clip(firstSentence(paragraph, 44), 44) }));
      return { title: clip(section.title || '正文', 36), children: points };
    });
  if (!children.length) {
    children.push({ title: '原文摘要', children: [{ title: clip(doc?.abstract || '暂无可读正文', 44) }] });
  }
  return { title: clip(doc?.title || '论文核心架构', 40), children };
}

/** 基于原文的七段速览（无模型时使用，文案取自原文，缺失维度明确说明） */
function heuristicSeven(doc) {
  if (doc?.parse_meta?.engine === 'placeholder') {
    return SEVEN_KEYS.map((key) => ({ key, text: '当前文件未提取到可读文本层，无法生成该维度内容。' }));
  }
  const sections = Array.isArray(doc?.structured?.sections) ? doc.structured.sections : [];
  const firstParagraph = sections
    .flatMap((section) => (section.paragraphs || []).map(paragraphText))
    .find(Boolean) || '';
  const abstract = clip(doc?.abstract, 220);
  const background = pickExcerpt(
    doc,
    [/背景|introduction|引言|概述/i],
    firstSentence(firstParagraph || abstract, 200)
  );
  const problem = pickExcerpt(doc, [/问题|挑战|痛点|related\s+work|相关工作/i], clip(abstract, 200));
  const method = pickExcerpt(
    doc,
    [/方法|method|approach|模型|架构|model/i],
    '原文未单独给出方法章节，请结合正文段落阅读。'
  );
  const experiment = pickExcerpt(
    doc,
    [/实验|experiment|result|结果|evaluation|评测/i],
    '原文未单独给出实验章节，请核对正文中的实验描述。'
  );
  const conclusion = pickExcerpt(
    doc,
    [/结论|conclusion|讨论|discussion/i],
    '原文未单独给出结论章节，请结合摘要与正文末段阅读。'
  );
  return SEVEN_KEYS.map((key, index) => {
    const texts = [
      background || '原文未提供足够背景信息。',
      problem || '原文未显式描述核心痛点。',
      method,
      experiment,
      conclusion,
      '原文未显式总结优缺点；请结合方法章节与实验章节的证据自行评价，'
        + '避免脱离原文推断。',
      '原文未显式给出科研启发；可结合结论章节与自身课题方向进一步研判。',
    ];
    return { key, text: clip(texts[index], 260) };
  });
}

function parseJsonObject(text) {
  if (!text) return null;
  const fenced = String(text).match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1] : String(text);
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(source.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeMindmap(raw, doc) {
  const title = clip(raw?.title || doc?.title || '论文核心架构', 40);
  const children = Array.isArray(raw?.children)
    ? raw.children
        .map((child) => ({
          title: clip(child?.title, 40),
          children: Array.isArray(child?.children)
            ? child.children.map((leaf) => ({ title: clip(leaf?.title, 48) })).filter((leaf) => leaf.title)
            : [],
        }))
        .filter((child) => child.title)
    : [];
  if (!children.length) return heuristicMindmap(doc);
  return { title, children };
}

function normalizeSeven(raw, doc) {
  const items = Array.isArray(raw?.seven_summary) ? raw.seven_summary : Array.isArray(raw) ? raw : [];
  const byKey = new Map(items.map((item) => [String(item?.key || '').trim(), String(item?.text || '').trim()]));
  const normalized = SEVEN_KEYS.map((key, index) => {
    const matched = byKey.get(key)
      || items[index]?.text
      || '';
    return { key, text: clip(matched, 320) };
  });
  if (normalized.some((item) => !item.text)) return heuristicSeven(doc);
  return normalized;
}

/**
 * 生成论文知识解析结果。
 * @returns {{mindmap:object, seven_summary:Array, source:'live'|'heuristic', model:string|null, warning:string|null}}
 */
async function generateDocumentInsights(doc, { userId, model = DEFAULT_MODEL, maxChars = MAX_CONTEXT_CHARS } = {}) {
  const context = buildDocumentContext(doc, maxChars);
  if (!context.trim()) {
    return {
      mindmap: heuristicMindmap(doc),
      seven_summary: heuristicSeven(doc),
      source: 'heuristic',
      model: null,
      warning: 'EMPTY_DOCUMENT_TEXT',
    };
  }

  if (!gateway.enabled(model, userId)) {
    return {
      mindmap: heuristicMindmap(doc),
      seven_summary: heuristicSeven(doc),
      source: 'heuristic',
      model: null,
      warning: 'MODEL_NOT_CONFIGURED',
    };
  }

  const schema = JSON.stringify({
    mindmap: {
      title: '论文标题（不超过40字）',
      children: [{ title: '一级主题', children: [{ title: '二级要点' }] }],
    },
    seven_summary: SEVEN_KEYS.map((key) => ({ key, text: '60-160字，严格基于正文' })),
  });
  try {
    const result = await gateway.complete(
      [
        {
          role: 'system',
          content:
            '你是严谨的学术论文精读分析引擎。只输出一个合法 JSON 对象，禁止 Markdown 围栏与任何解释文字。'
            + '必须严格依据用户提供的论文正文，不得编造正文中不存在的数值、结论、数据集或引用；'
            + '正文未提及的内容写“原文未提及”。'
            + `JSON 结构必须为：${schema}。seven_summary 必须包含且仅包含给定的 7 个 key。`,
        },
        { role: 'user', content: `请为下列论文生成结构化知识解析：\n\n${context}` },
      ],
      { model, userId, temperature: 0.2, max_tokens: 3600 }
    );
    const parsed = parseJsonObject(result.text);
    if (!parsed) throw new Error('模型未返回合法 JSON');
    return {
      mindmap: normalizeMindmap(parsed.mindmap, doc),
      seven_summary: normalizeSeven(parsed, doc),
      source: 'live',
      model: result.model || model,
      warning: null,
    };
  } catch (error) {
    console.warn('[documentAnalysis] 模型解析失败，使用原文启发式摘要:', error.message);
    return {
      mindmap: heuristicMindmap(doc),
      seven_summary: heuristicSeven(doc),
      source: 'heuristic',
      model: model || null,
      warning: error.code || 'MODEL_ANALYSIS_FAILED',
    };
  }
}

module.exports = {
  SEVEN_KEYS,
  DEFAULT_MODEL,
  buildDocumentContext,
  heuristicMindmap,
  heuristicSeven,
  generateDocumentInsights,
  _internal: { parseJsonObject, normalizeMindmap, normalizeSeven, firstSentence, clip },
};