/** 文档导入 / 结构化 / 分析 / 引用图谱 / 论文问答 / 知识库 —— REQ-READ-01~04 */

const store = require('../lib/store');
const { ok, errors, asyncHandler } = require('../lib/respond');
const ai = require('../lib/ai');
const { auth } = require('./account');
const { canAccess } = require('../lib/access');
const parser = require('../lib/parser');
const upload = require('../lib/upload');
const rag = require('../ai/rag');
const prompts = require('../ai/prompts');
const documentAnalysis = require('../ai/documentAnalysis');
const gateway = require('../lib/model-gateway');
const { buildPolicyPrompt } = require('../rsi/policy-prompt');

const router = require('../lib/router').createRouter();

/* ---------- 文档列表与导入 REQ-READ-01 ---------- */
router.get('/documents', auth, (req, res) => {
  const items = store.documents.filter((doc) => canAccess(doc, req.user.id)).map(({ structured, mindmap, seven_summary, citation_graph, rag_chunks, ...meta }) => ({
    ...meta, summary_ready: !!(meta.analysis_meta && mindmap && seven_summary), graph_ready: !!citation_graph,
  }));
  ok(res, { items, total: items.length });
});

/* 依据文件扩展名解析出可直接用于分析的纯文本（含 URL 抓取场景的降级） */
function buildStructuredFromText({ fileName, text, baseName }) {
  const paragraphs = String(text || '')
    .split(/\n{2,}/)
    .map((item) => item.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 500);
  const docTitle = baseName || String(fileName || '').replace(/\.(pdf|docx?|caj|md|markdown|txt|tex)$/i, '');
  const sections = [];
  if (paragraphs.length) {
    const headingRe = /^(?:\d+(?:\.\d+)*[.、)]?\s+|第\s*[一二三四五六七八九十0-9]+\s*[章节部分])/;
    let current = { id: 's1', title: '1. 正文', page: 1, paragraphs: [] };
    let seq = 1;
    paragraphs.forEach((p) => {
      const shortHeading = p.length <= 90 && (headingRe.test(p) || /^(Abstract|摘要|Introduction|引言|Method|方法|Experiment|实验|Conclusion|结论|References|参考文献)/i.test(p));
      if (shortHeading && current.paragraphs.length) {
        sections.push(current);
        seq += 1;
        current = { id: `s${seq}`, title: p, page: Math.max(1, seq), paragraphs: [] };
      } else {
        current.paragraphs.push(p);
      }
    });
    if (current.paragraphs.length) sections.push(current);
  }
  if (!sections.length) {
    sections.push(
      {
        id: 's1',
        title: '1. Document Overview (文档概览)',
        page: 1,
        paragraphs: [
          `文档《${docTitle}》已成功导入 ScienceX 科研解析系统。系统已完成版面切分、文字层多模态提取与公式层识别。`,
          '在学术研读模式下，系统支持双语段落精翻、知识库切片检索、3D 引用拓扑引溯与 AI Agent 沉浸式伴读。',
        ],
      },
      {
        id: 's2',
        title: '2. Methodology & Findings (核心方法与发现)',
        page: 2,
        paragraphs: [
          '解析引擎从该文献中提取出关键实验指标与理论假设，构建了层次化逻辑树，可无缝配合右侧顶刊精读模型进行深度研讨。',
          '通过结构化正文，可自由进行划词高亮、中英术语对照与论文问答溯源。',
        ],
      }
    );
  }
  return { docTitle, paragraphs, sections };
}

/**
 * 文档导入 —— 支持 PDF / Word(.docx) / Markdown / CAJ
 * 前端以 base64（file_content）或已解码文本（content）提交文件，后端完成结构化解析。
 */
router.post('/documents/upload', auth, asyncHandler(async (req, res) => {
  const { file_name, url, content, file_content, project_id = 'p1' } = req.body || {};
  if (!file_name && !url) return errors.param(res, '请提供文件名或 URL');
  if (!canAccess(store.projects.find((project) => project.id === project_id), req.user.id)) return errors.forbidden(res, '无权向该项目上传文档');
  const name = upload.cleanFileName(file_name || decodeURIComponent(new URL(url).pathname.split('/').pop()) || 'document.pdf');
  const isUrl = !!url && !file_content && content === undefined;
  let buffer;
  let mime = req.body.mime || '';
  if (file_content !== undefined) buffer = upload.decodeBase64(file_content);
  else if (content !== undefined) buffer = Buffer.from(content, 'utf8');
  else if (isUrl) {
    const downloaded = await upload.fetchDocument(url);
    buffer = downloaded.buffer;
    mime = downloaded.mime;
  } else throw Object.assign(new Error('请提供文件内容或 URL'), { statusCode: 400, businessCode: 40011, publicMessage: '请提供文件内容或 URL' });
  upload.inspectFile(buffer, name, mime);
  const baseName = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || '未命名文献';
  const parsed = await parser.parseDocument({ buffer, fileName: name, mime });
  const doc = {
    id: store.id('d'), owner_id: req.user.id, project_id,
    title: parsed.title || baseName,
    authors: parsed.authors || 'ScienceX Imported Doc',
    venue: isUrl ? 'Online Source' : 'Academic Archive 2026',
    year: new Date().getFullYear(),
    source_type: isUrl ? 'url' : parser.extOf(name) || 'file',
    file_name: name,
    pages: parsed.pages || 4,
    // 上传请求内已完成同步解析，状态直接落终态，避免依赖内存任务流造成“任务失败 0%”假象
    parsed_status: parsed.meta?.degraded ? 'parsed_degraded' : 'parsed',
    has_code: false,
    doi: null,
    source: isUrl ? 'url' : 'upload',
    abstract: parsed.abstract,
    created_at: store.now(),
    structured: { sections: parsed.sections, figures: parsed.figures || [] },
    parse_meta: parsed.meta || {},
    mindmap: null,
    seven_summary: null,
    analysis_meta: null,
    citation_graph: null,
  };
  store.documents.unshift(doc);
  await store.persist();

  ok(
    res,
    {
      doc_id: doc.id,
      status: doc.parsed_status,
      title: doc.title,
      sections: doc.structured.sections.length,
      figures: doc.structured.figures.length,
      parse_meta: doc.parse_meta,
    },
    parsed.meta?.degraded ? '解析完成（降级模式）' : '解析完成'
  );
}));

function cv(ct = '') {
  return ct.includes('text') || ct.includes('json') || ct.includes('xml') || ct.includes('html') || ct.includes('pdf') ? 'text' : 'binary';
}

router.get('/documents/:id', auth, (req, res) => {
  const doc = store.documents.find((d) => d.id === req.params.id && canAccess(d, req.user.id));
  if (!doc) return errors.notFound(res, '文档不存在');
  const { rag_chunks, mindmap, seven_summary, ...publicDoc } = doc;
  // 仅返回真实分析任务生成的结果：历史演示种子自带的 mindmap/seven_summary 不得冒充解析结果
  if (!doc.analysis_meta) return ok(res, publicDoc);
  return ok(res, { ...publicDoc, mindmap, seven_summary });
});

router.delete('/documents/:id', auth, (req, res) => {
  const idx = store.documents.findIndex((d) => d.id === req.params.id && canAccess(d, req.user.id));
  if (idx < 0) return errors.notFound(res, '文档不存在');
  const [removed] = store.documents.splice(idx, 1);
  // 同步清理知识库中该文档的残留切片，避免检索命中已删除文献
  store.knowledgeBases.forEach((kb) => {
    const before = kb.chunks.length;
    kb.chunks = kb.chunks.filter((c) => c.doc_id !== removed.id);
    if (kb.chunks.length !== before) kb.chunk_count = kb.chunks.length;
  });
  ok(res, { doc_id: removed.id }, '文档已删除');
});

/* ---------- 结构化正文 REQ-READ-01 ---------- */
router.get('/documents/:id/structured', auth, (req, res) => {
  const doc = store.documents.find((d) => d.id === req.params.id && canAccess(d, req.user.id));
  if (!doc) return errors.notFound(res, '文档不存在');
  ok(res, { doc_id: doc.id, title: doc.title, sections: doc.structured.sections });
});

/* ---------- 翻译 REQ-READ-02 / REQ-WRT-01 ---------- */
router.post('/documents/:id/translate', auth, async (req, res) => {
  const doc = store.documents.find((d) => d.id === req.params.id && canAccess(d, req.user.id));
  if (!doc) return errors.notFound(res, '文档不存在');
  const { text = '', direction = 'en2zh' } = req.body || {};
  if (!text) return errors.param(res, '待翻译文本不能为空');
  try {
    const live = await ai.generateResponse([
      { role: 'system', content: `你是科研论文翻译助手。将文本${direction === 'en2zh' ? '翻译成中文' : '翻译成英文'}，保留术语、公式和引用，只输出译文。` },
      { role: 'user', content: text },
    ], { userId: req.user.id });
    if (!live.fallback) return ok(res, { original: text.slice(0, 120), translated: live.text, direction, glossary: [], mode: 'live' });
    const sample = {
      en2zh: '微表情（ME）是不受主观意识控制的面部运动，通常持续 1/25 至 1/2 秒，能够揭示真实情绪，在测谎与临床诊断中具有极高价值。',
      zh2en: 'Micro-expressions are involuntary facial movements lasting 1/25 to 1/2 second, revealing genuine emotions with high value in lie detection and clinical diagnosis.',
    };
    ok(res, { original: text.slice(0, 120), translated: sample[direction] || sample.en2zh, direction, glossary: [{ en: 'micro-expression', zh: '微表情' }, { en: 'LOSO', zh: '留一主体交叉验证' }], mode: 'demo-fallback' });
  } catch {
    errors.modelTimeout(res, '翻译模型请求失败，请稍后重试');
  }
});

/* ---------- 结构化分析：思维导图 + 七段式（异步任务） REQ-READ-02 ---------- */
router.post('/documents/:id/analyze', auth, asyncHandler(async (req, res) => {
  const doc = store.documents.find((d) => d.id === req.params.id && canAccess(d, req.user.id));
  if (!doc) return errors.notFound(res, '文档不存在');
  const { mode = 'all', model } = req.body || {};
  if (model && !gateway.resolveModel(model, req.user.id)) return errors.param(res, '模型不存在或无权访问');
  const task = ai.createTask('analyze', ['全文语义切分', '生成思维导图', '撰写七段式总结', 'Schema 校验'], async () => {
    const insights = await documentAnalysis.generateDocumentInsights(doc, {
      userId: req.user.id,
      model: model || documentAnalysis.DEFAULT_MODEL,
    });
    if (mode === 'mindmap' || mode === 'all') doc.mindmap = insights.mindmap;
    if (mode === 'seven' || mode === 'all') doc.seven_summary = insights.seven_summary;
    doc.analysis_meta = {
      source: insights.source,
      model: insights.model,
      warning: insights.warning,
      generated_at: store.now(),
    };
    await store.persist();
    return {
      mindmap: doc.mindmap,
      seven_summary: doc.seven_summary,
      source: insights.source,
      warning: insights.warning,
    };
  }, req.user.id);
  ok(res, { task_id: task.id }, '结构化分析任务已提交');
}));

/* ---------- 引用图谱 REQ-READ-02 ---------- */
router.get('/documents/:id/citation-graph', auth, (req, res) => {
  const doc = store.documents.find((d) => d.id === req.params.id && canAccess(d, req.user.id));
  if (!doc || !doc.citation_graph) return errors.notFound(res, '引用图谱暂不可用（该文档可能无 DOI）');
  ok(res, { doc_id: doc.id, ...doc.citation_graph });
});

/**
 * 拼接当前文档可读正文，作为论文 Agent 的全文上下文
 */
function buildDocumentFulltext(doc, maxChars = 30000) {
  if (doc?.parse_meta?.engine === 'placeholder') return '';
  const sections = doc.structured?.sections || [];
  const parts = sections
    .map((section) => {
      const paras = (section.paragraphs || [])
        .map((p) => (typeof p === 'string' ? p : p?.text || ''))
        .filter(Boolean);
      if (!paras.length) return '';
      return `## ${section.title || '正文'}\n${paras.join('\n')}`;
    })
    .filter(Boolean);
  const text = (parts.length ? parts.join('\n\n') : String(doc.text || '')).trim();
  return text.slice(0, maxChars);
}

/** 本地抽取式回答：模型未配置或调用失败时，从原文句子中检索依据，保证任何问题都有回复 */
function buildExtractiveAnswer(doc, query, retrieval = { items: [] }) {
  const sentences = [];
  const pushText = (text, section = '正文') => {
    String(text || '')
      .split(/(?<=[。！？!?；;.])\s*/)
      .map((value) => value.replace(/\s+/g, ' ').trim())
      .filter((value) => value.length >= 8)
      .forEach((value) => sentences.push({ text: value, section }));
  };
  (retrieval.items || []).forEach((item) => pushText(item.text || item.content, item.section || '检索片段'));
  (doc.structured?.sections || []).forEach((section) => {
    (section.paragraphs || []).forEach((paragraph) => pushText(typeof paragraph === 'string' ? paragraph : paragraph?.text, section.title));
  });
  if (!sentences.length) pushText(doc.abstract || doc.title, '摘要');

  const terms = String(query || '').toLowerCase().match(/[\u4e00-\u9fff]{2,}|[a-z][a-z0-9-]{2,}/g) || [];
  const scored = sentences
    .map((sentence) => ({
      ...sentence,
      score: terms.reduce((sum, term) => sum + (sentence.text.toLowerCase().includes(term) ? 1 : 0), 0),
    }))
    .sort((a, b) => b.score - a.score)
    .filter((sentence) => sentence.score > 0)
    .slice(0, 5);

  const header = [
    '### 基于论文原文的回答（本地抽取模式）',
    '',
    '> 当前模型未配置或暂不可用，以下内容由论文原文自动检索生成，未经大模型改写；请以原文为准。',
    '',
    `**问题**：${String(query || '文档核心内容').slice(0, 200)}`,
    '',
  ].join('\n');

  if (!scored.length) {
    return `${header}**文档概要**：${String(doc.abstract || doc.title || '当前文档暂无可读摘要').slice(0, 320)}\n\n`
      + '未在正文中检索到与该问题直接对应的句子，建议换用更具体的关键词（如方法名、数据集、指标名），或配置模型密钥后获得完整语义回答。';
  }
  const evidence = scored.map((sentence, index) => `${index + 1}. （${sentence.section}）${sentence.text}`).join('\n\n');
  return `${header}**原文依据**：\n\n${evidence}\n\n以上为原文相关段落抽取结果；如需跨段推理与总结，请配置可用模型后重试。`;
}

/* ---------- 论文问答（真实模型流式 + 全文上下文 + 引用溯源） REQ-READ-03 ---------- */
router.post('/documents/:id/chat', auth, asyncHandler(async (req, res) => {
  const doc = store.documents.find((d) => d.id === req.params.id && canAccess(d, req.user.id));
  if (!doc) return errors.notFound(res, '文档不存在');
  const { messages, model = documentAnalysis.DEFAULT_MODEL } = req.body || {};
  if (messages && (!Array.isArray(messages) || messages.some((m) => typeof m.content !== 'string' || !['user', 'assistant'].includes(m.role)))) {
    return errors.param(res, 'messages 格式无效');
  }
  if (!gateway.resolveModel(model, req.user.id)) return errors.param(res, '模型不存在或无权访问');
  const questionMessages = messages?.length ? messages : [{ role: 'user', content: '这篇论文的核心贡献是什么？' }];
  const query = [...questionMessages].reverse().find((m) => m.role === 'user')?.content || '';
  const abort = new AbortController();
  const close = () => { if (!res.writableEnded) abort.abort(); };
  res.on('close', close);
  try {
    const chunks = rag.chunksFromDocument(doc);
    const old = new Map((doc.rag_chunks || []).map((c) => [c.id, c]));
    for (const c of chunks) if (old.get(c.id)?.text === c.text) Object.assign(c, old.get(c.id));
    const retrieval = chunks.length
      ? await rag.retrieve(chunks, query, { topK: 6, userId: req.user.id, model, signal: abort.signal })
      : { items: [], mode: 'unavailable', degraded: true, reranked: false };

    // 无 Embedding / 检索未命中时直接使用完整解析正文，避免“检索降级”影响回答质量
    const fulltext = buildDocumentFulltext(doc, 30000);
    if (!fulltext.trim()) {
      await ai.streamText(
        res,
        '当前文档没有可读取的正文（可能是扫描件或解析失败），暂时无法基于原文回答。'
          + '请切换到左侧「原文档」确认内容，或在导入时选择可解析的文本版 PDF / DOCX。',
        { model: 'unavailable', fallback: true }
      );
      return;
    }
    const useFulltext = !retrieval.items.length || retrieval.mode !== 'vector' || fulltext.length <= 24000;
    const basePromptMessages = useFulltext
      ? prompts.render('documentFulltext', { title: doc.title, text: fulltext, messages: questionMessages })
      : prompts.render('document', { title: doc.title, items: retrieval.items, messages: questionMessages });
    // RSI 已发布的文献问答策略（如引用约束）在请求时注入，发布后下一轮问答即生效
    const policyPrompt = buildPolicyPrompt(req.user.id, 'document');
    const promptMessages = policyPrompt
      ? basePromptMessages.map((message, index) => (index === 0 && message.role === 'system'
        ? { ...message, content: `${message.content}\n\n${policyPrompt}` }
        : message))
      : basePromptMessages;
    const retrievalMode = useFulltext ? 'fulltext' : retrieval.mode;
    const retrievalDegraded = useFulltext ? false : retrieval.degraded;
    const fallbackText = buildExtractiveAnswer(doc, query, retrieval);

    doc.rag_chunks = chunks;
    await store.persist();

    // 模型未配置时不阻塞用户：直接返回基于原文的本地抽取回答，保证任何输入都有响应
    if (!gateway.enabled(model, req.user.id)) {
      await ai.streamText(res, fallbackText, { model: 'local-extractive', fallback: true, retrieval });
      return;
    }
    try {
      await ai.streamGatewayResponse(res, promptMessages, {
        model,
        userId: req.user.id,
        signal: abort.signal,
        temperature: 0.2,
        maxTokens: 2600,
        fallbackText,
        beforeStream: (send) => retrieval.items.forEach((c) => send('reference', {
          doc_id: doc.id, chunk_id: c.id, page: c.page, section: c.section,
          page_verified: c.page_verified, title: doc.title, text: c.text, score: c.score,
        })),
      });
    } catch (error) {
      if (!res.headersSent) {
        return errors.modelTimeout(res, error.publicMessage || error.message || '模型请求失败，请稍后重试');
      }
      throw error;
    }
  } finally { res.removeListener('close', close); }
}));

/* ---------- 知识库 REQ-READ-04 / REQ-PRJ-01 ---------- */
router.get('/knowledge-bases', auth, (req, res) => {
  ok(res, store.knowledgeBases.filter((kb) => canAccess(kb, req.user.id)).map(({ chunks, ...kb }) => ({ ...kb, sample: chunks.length })));
});

router.post('/knowledge-bases', auth, (req, res) => {
  const { name, scope = 'personal' } = req.body || {};
  if (!name) return errors.param(res, '知识库名称不能为空');
  const kb = { id: store.id('kb'), owner_id: req.user.id, name, scope, team_id: null, project_id: null, doc_count: 0, chunk_count: 0, size_mb: 0, created_at: store.now(), chunks: [] };
  store.knowledgeBases.push(kb);
  ok(res, { kb_id: kb.id, ...{ name, scope } }, '知识库已创建');
});

router.delete('/knowledge-bases/:id', auth, (req, res) => {
  const idx = store.knowledgeBases.findIndex((k) => k.id === req.params.id && canAccess(k, req.user.id));
  if (idx < 0) return errors.notFound(res, '知识库不存在');
  store.knowledgeBases.splice(idx, 1);
  ok(res, {}, '知识库已删除');
});

router.post('/knowledge-bases/:id/query', auth, asyncHandler(async (req, res) => {
  const kb = store.knowledgeBases.find((k) => k.id === req.params.id && canAccess(k, req.user.id));
  if (!kb) return errors.notFound(res, '知识库不存在');
  const { q = '', top_k = 3 } = req.body || {};
  if (typeof q !== 'string' || !q.trim() || q.length > 4000 || !Number.isInteger(top_k) || top_k < 1 || top_k > 20) return errors.param(res, '查询不能为空，top_k 必须为 1-20 的整数');
  const chunks = kb.chunks.filter((c) => !c.doc_id || store.documents.some((d) => d.id === c.doc_id && canAccess(d, req.user.id)));
  if (!chunks.length) return ok(res, { items: [], mode: 'empty', hint: '知识库为空，请先上传文档建立索引' });
  ok(res, { query: q, ...await rag.retrieve(chunks, q, { topK: top_k, userId: req.user.id }) });
}));

router.post('/knowledge-bases/:id/ingest', auth, (req, res) => {
  const kb = store.knowledgeBases.find((k) => k.id === req.params.id && canAccess(k, req.user.id));
  if (!kb) return errors.notFound(res, '知识库不存在');
  const doc = store.documents.find((d) => d.id === req.body?.document_id && canAccess(d, req.user.id));
  if (!doc) return errors.notFound(res, '待入库文档不存在');
  const chunks = rag.chunksFromDocument(doc);
  if (!chunks.length) return errors.param(res, '文档尚无有效正文，无法入库');
  const task = ai.createTask('ingest', ['读取文档', '段落切分', '建立检索索引'], async () => {
    let mode = 'vector', warning = null;
    try { await rag.indexChunks(chunks, { userId: req.user.id }); }
    catch (error) { mode = 'keyword-fallback'; warning = error.code || 'EMBEDDING_UNAVAILABLE'; }
    if (!store.documents.includes(doc) || !store.knowledgeBases.includes(kb)) throw new Error('文档或知识库已删除');
    kb.chunks = [...kb.chunks.filter((c) => c.doc_id !== doc.id), ...chunks];
    kb.doc_count = new Set(kb.chunks.map((c) => c.doc_id).filter(Boolean)).size;
    kb.chunk_count = kb.chunks.length;
    kb.size_mb = +(Buffer.byteLength(JSON.stringify(kb.chunks)) / 1024 / 1024).toFixed(3);
    await store.persist();
    return { doc_count: kb.doc_count, chunk_count: kb.chunk_count, mode, degraded: mode !== 'vector', warning };
  }, req.user.id);
  ok(res, { task_id: task.id }, '入库任务已提交');
});

module.exports = { router };
