// 浏览器与服务端可复用的 Zod 契约；运行时校验和 OpenAPI 使用同一份定义。
const { z } = require('zod');
const text = z.string().max(100000);
const short = z.string().trim().min(1).max(200);
const id = z.string().min(1).max(128).regex(/^[\w-]+$/);
const email = z.string().trim().email('邮箱格式不正确，请填写完整的学术邮箱，例如 you@university.edu.cn').max(254, '邮箱长度不能超过 254 个字符');
const tags = z.array(short).max(50);
// 认证表单专用契约：带中文提示，前端可直接展示 message 指导用户改正。
// 密码下限 6 位与演示账号（123456）保持一致，避免答辩/评审现场注册被拦。
const loginPassword = z.string().min(1, '请输入登录密码').max(128, '密码长度不能超过 128 位');
const registerPassword = z.string().min(6, '密码长度至少 6 位，请重新设置').max(128, '密码长度不能超过 128 位');
const scholarName = z.string().trim().min(1, '请填写学者姓名或称谓').max(200, '昵称长度不能超过 200 个字符');
const obj = (shape = {}) => z.object(shape); // 自动剔除未声明字段，防止批量赋值。
const optionalId = id.nullish();
const fields = { project_id: optionalId, model: short.optional() };
const messages = z.array(obj({
  role: z.enum(['system', 'user', 'assistant', 'tool']), content: text,
  name: short.optional(), tool_call_id: short.optional()
})).min(1).max(200);
const years = z.tuple([z.number().int().min(1800).max(2200), z.number().int().min(1800).max(2200)])
  .refine(([from, to]) => from <= to, '年份范围必须从早到晚');
const direction = z.enum(['en2zh', 'zh2en']).optional();
const requiredText = text.refine((s) => s.trim().length > 0, '内容不能为空');
const record = z.record(z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()]));
const contracts = {};
function body(method, path, schema) { contracts[method + ' ' + path] = { body: schema }; }
function query(path, schema) { contracts['get ' + path] = { query: schema }; }

body('post', '/auth/login', obj({ email, password: loginPassword }));
body('post', '/auth/register', obj({ email, password: registerPassword, name: scholarName }));
body('post', '/auth/refresh', obj({ refresh_token: z.string().min(1).max(4096) }));
body('put', '/user/profile', obj({ name: short.optional(), title: text.optional(), avatar: z.string().max(500000).optional(), research_tags: tags.optional(), lang: z.enum(['zh', 'en']).optional() }));
body('post', '/models', obj({ name: short.optional(), base_url: z.string().url().max(2048), model_name: short, provider: z.enum(['openai', 'deepseek', 'custom', 'anthropic', 'gemini', 'ollama', 'huaweicloud']).optional(), api_key: z.string().max(4096).optional(), priority: z.number().int().min(1).max(100).optional() }));
body('post', '/orders', obj({ plan_id: z.enum(['free', 'pro', 'team']) }));
body('post', '/pay/callback', obj({ order_no: short }));
body('post', '/account/2fa', obj({ enabled: z.boolean() }));
body('delete', '/account', obj({ confirm: z.literal('DELETE') }));
query('/usage', obj({ range: z.coerce.number().int().min(1).max(365).optional() }));

body('post', '/chat/completions', obj({ ...fields, messages, stream: z.boolean().optional(), skills: tags.optional(), agent_mode: short.optional(), conversation_id: optionalId }));
body('post', '/conversations', obj({ ...fields, title: short.optional() }));
body('patch', '/conversations/:id', obj({ title: short }));
query('/conversations', obj({ keyword: text.optional(), page: z.coerce.number().int().min(1).optional(), page_size: z.coerce.number().int().min(1).max(100).optional() }));
query('/dashboard/summary', obj({ project_id: id.optional() }));
body('post', '/mcp/:id/call', obj({ name: z.literal('search_papers').optional(), arguments: obj({ query: z.string().trim().min(1).max(500), limit: z.number().int().min(1).max(20).optional() }) }));
query('/mcp/recommend', obj({ intent: text.optional() }));
body('post', '/skills/:id/invoke', obj({ input: text.optional(), prompt: text.optional(), query: text.optional(), model: short.optional() }));
body('post', '/prompt/enhance', obj({ prompt: requiredText }));
body('post', '/chat/memories', obj({ project_id: id.optional(), category: short.optional(), key: short, content: requiredText, tags: tags.optional() }));
body('patch', '/chat/memories/settings', obj({ facts_enabled: z.boolean() }));
body('patch', '/chat/memories/:id', obj({ active: z.boolean().optional(), content: requiredText.optional(), key: short.optional() }));
body('post', '/chat/memories/extract', obj({ project_id: id.optional(), conversation_id: id.optional(), messages: messages.optional() }));
query('/chat/memories', obj({ project_id: id.optional(), conversation_id: id.optional() }));
query('/chat/arxiv/search', obj({ q: text.optional() }));
body('post', '/chat/codeact/run', obj({ query: text.optional() }));

body('post', '/literature/search', obj({ query: requiredText, sources: tags.optional(), year_range: years.optional(), has_code: z.boolean().optional() }));
body('post', '/topic/recommend', obj({ tags: tags.optional(), history: text.optional() }));
body('post', '/topic/feasibility', obj({ topic_desc: requiredText }));
body('post', '/topic/proposal', obj({ topic: text.optional(), refs: tags.optional() }));
body('post', '/literature/review', obj({ topic: requiredText, range: years.optional() }));
query('/tasks/:id/stream', obj({ token: z.string().max(4096).optional(), last_event_id: z.coerce.number().int().min(0).optional() }));

body('post', '/documents/upload', obj({
  file_name: z.string().min(1).max(255).optional(), url: z.string().url().max(2048).optional(),
  content: z.string().max(50 * 1024 * 1024).optional(), file_content: z.string().max(69905068).optional(),
  mime: z.string().max(200).optional(), project_id: id.optional()
})
  .refine((v) => !!v.file_name || !!v.url, '请提供文件名或 URL')
  .refine((v) => !(v.content !== undefined && v.file_content !== undefined), 'content 与 file_content 不能同时提供'));
body('post', '/documents/:id/translate', obj({ text: requiredText, direction }));
body('post', '/documents/:id/analyze', obj({ mode: z.enum(['all', 'mindmap', 'seven']).optional() }));
body('post', '/documents/:id/chat', obj({ messages: messages.optional(), model: short.optional() }));
body('post', '/knowledge-bases', obj({ name: short, scope: z.enum(['personal', 'team', 'project']).optional() }));
body('post', '/knowledge-bases/:id/query', obj({ q: requiredText, top_k: z.number().int().min(1).max(20).optional() }));
body('post', '/knowledge-bases/:id/ingest', obj({ document_id: id }));

body('post', '/experiments', obj({ project_id: id.optional(), name: short, goal: text.optional(), params: record.optional() }));
body('post', '/experiments/:id/runs', obj({ name: short.optional(), params: record.optional() }));
body('post', '/experiments/plan', obj({ goal: requiredText, method: text.optional() }));
body('post', '/charts/generate', obj({
  prompt: text.optional(), data: z.array(z.record(z.union([z.string(), z.number(), z.array(z.number())]))).max(10000).nullish(),
  style: short.optional(), template_id: optionalId, project_id: id.optional()
}).refine((v) => v.prompt || v.data || v.template_id, '请提供提示词、数据或模板'));
body('post', '/writing/polish', obj({ text: requiredText, style: short.optional(), target: text.optional() }));
body('post', '/writing/translate', obj({ text: requiredText, direction }));
body('post', '/writing/plagiarism', obj({ text: requiredText }));
body('post', '/writing/paraphrase', obj({ text: requiredText, ratio: z.enum(['low', 'light', 'medium', 'high', 'deep']).optional() }));
body('put', '/manuscripts/:id', obj({ content: text }));

query('/journals', obj({ ccf: z.enum(['A', 'B', 'C']).optional(), field: text.optional(), keyword: text.optional() }));
body('post', '/journals/match', obj({ abstract: requiredText }));
body('post', '/submission-tracks', obj({ journal_id: id }));
body('patch', '/submission-tracks/:id', obj({ status: z.enum(['watching', 'open', 'submitted', 'reviewing', 'revision', 'accepted', 'rejected']).optional(), note: text.optional() }));
body('post', '/deck/generate', obj({ source: text.optional(), template: short.optional() }));
body('post', '/advice/extract', obj({ text: text.optional(), audio: z.boolean().optional() }).refine((v) => v.text || v.audio, '请提供会议记录文本或音频'));
body('patch', '/advice/:id', obj({ status: z.enum(['todo', 'doing', 'done']).optional(), todo: text.optional(), content: text.optional() }));
body('post', '/review/council', obj({ manuscript_id: id, roles: z.array(z.enum(['theory', 'method', 'experiment', 'writing', 'ethics'])).min(1).max(5).optional() }));
body('post', '/projects', obj({ name: short, type: short.optional(), description: text.optional() }));
body('post', '/teams/:id/members', obj({ email, role: z.enum(['member', 'admin']).optional() }));

const dpPayload = obj({
  title: text.optional(), method: text.optional(), data: text.optional(), pages: z.coerce.number().int().min(1).max(100).optional(),
  topic: text.optional(), content: text.optional(), style: text.optional(), language: short.optional(), aspect_ratio: short.optional(),
  chart_type: short.optional(), notes: text.optional(), audience: text.optional(), prompt: text.optional(),
  template_ids: tags.optional(), layout_fidelity: short.optional(), style_strength: short.optional(),
  custom: text.optional(), material: text.optional(), master_desc: text.optional()
});
body('post', '/dreampaper/jobs', obj({ mode: z.enum(['paper_figure', 'ppt_slide', 'plot_chart']), payload: dpPayload.default({}) })
  .refine((v) => v.mode === 'ppt_slide' ? !!v.payload.pages : v.mode === 'paper_figure' ? !!(v.payload.title?.trim() || v.payload.method?.trim()) : !!(v.payload.title?.trim() || v.payload.data?.trim()), '请填写该模式所需的标题、方法、数据或页数'));
body('post', '/dreampaper/jobs/:id/rate', obj({ rating: z.enum(['good', 'fair', 'poor']).nullable() }));

body('post', '/harness/eval/runs', obj({
  suite_id: short.optional(),
  mode: z.enum(['template', 'live']).optional(),
  model: short.optional(),
  note: z.string().trim().max(500).optional(),
}));

query('/harness/eval/runs', obj({
  suite_id: short.optional(),
  status: z.enum(['queued', 'running', 'passed', 'failed', 'cancelled', 'error']).optional(),
  mode: z.enum(['template', 'live']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  page_size: z.coerce.number().int().min(1).max(50).optional(),
}));

query('/harness/eval/runs/:id/stream', obj({
  token: z.string().max(4096).optional(),
  last_event_id: z.coerce.number().int().min(0).optional(),
}));

body('post', '/harness/eval/runs/:id/cancel', obj({}));

body('post', '/harness/eval/runs/:id/baseline', obj({
  label: z.string().trim().min(1).max(80).optional(),
  rebuild: z.boolean().optional(),
}));

query('/harness/eval/gates', obj({ suite_id: short.optional() }));
query('/harness/eval/overview', obj({ suite_id: short.optional() }));

/* ---------- RSI 自进化评测闭环契约（R1–R29）：未注册的 GET query / POST body 会被 validate 清空 ---------- */
const rsiScene = z.enum(['workbench', 'document', 'review', 'writing', 'chart']);
const rsiSource = z.enum(['eval_case', 'online_badcase', 'user_feedback', 'manual']);
const rsiPatchType = z.enum(['prompt', 'retrieval', 'routing', 'guard']);
const rsiRisk = z.enum(['low', 'medium', 'high']);
const rsiEvidence = z.array(obj({
  quote: z.string().trim().min(1).max(500),
  located_in: z.enum(['question', 'actual_summary', 'expected_gap', 'content']).optional(),
  offset: z.number().int().min(0).optional(),
})).max(5);
const rsiQuestion = z.string().trim().min(1).max(2000);

body('post', '/rsi/samples', obj({
  source: rsiSource,
  scene: rsiScene,
  run_id: id.optional(),
  case_id: short.optional(),
  session_id: id.optional(),
  turn_id: short.optional(),
  question: rsiQuestion,
  actual_summary: z.string().trim().max(4000).default(''),
  expected_gap: z.string().trim().max(2000).optional(),
  content_level: z.enum(['summary', 'full']).optional(),
  content: z.string().max(20000).optional(),
  failure_signals: tags.optional(),
}));
query('/rsi/samples', obj({
  source: rsiSource.optional(),
  scene: rsiScene.optional(),
  status: z.enum(['active', 'revoked']).optional(),
  attribution_status: z.enum(['pending', 'pending_confirm', 'concluded', 'overridden', 'unattributed']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  page_size: z.coerce.number().int().min(1).max(50).optional(),
}));
body('post', '/rsi/samples/:id/revoke', obj({ reason: z.string().trim().min(1).max(500) }));

body('post', '/rsi/attributions/run', obj({
  sample_ids: z.array(id).min(1).max(200),
  mode: z.enum(['auto', 'rule_only']).optional(),
}));
query('/rsi/attributions', obj({
  status: z.enum(['pending', 'pending_confirm', 'concluded', 'overridden', 'invalid']).optional(),
  category: z.enum(['prompt_instruction_ambiguous', 'retrieval_recall_insufficient', 'tool_param_error', 'model_capability_limit', 'data_quality', 'eval_rubric_mismatch']).optional(),
  method: z.enum(['rule', 'model', 'manual']).optional(),
  sample_id: id.optional(),
  page: z.coerce.number().int().min(1).optional(),
  page_size: z.coerce.number().int().min(1).max(50).optional(),
}));
body('post', '/rsi/attributions/:id/override', obj({
  category: z.enum(['prompt_instruction_ambiguous', 'retrieval_recall_insufficient', 'tool_param_error', 'model_capability_limit', 'data_quality', 'eval_rubric_mismatch']),
  evidence: rsiEvidence.optional(),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().min(1).max(500),
}));

query('/rsi/strategy-space', obj({}));

body('post', '/rsi/proposals', obj({
  attribution_ids: z.array(id).min(1).max(20),
  patch_type: rsiPatchType,
  target_key: short,
  target_keys: z.array(short).max(10).optional(),
  target_digest: z.string().min(1).max(200),
  diff: obj({
    before: z.union([z.string().max(2000), z.number()]),
    after: z.union([z.string().max(2000), z.number()]),
  }),
  expected_impact: obj({
    metric: short,
    delta_target: z.number().min(-1).max(1),
    guard_risks: tags.optional(),
  }),
  rollback_plan: obj({
    target_version_no: z.number().int().min(1),
    method: z.literal('switch_version'),
  }),
  risk_reported: rsiRisk.optional(),
  parallel_of: id.optional(),
  note: z.string().trim().max(500).optional(),
}));
query('/rsi/proposals', obj({
  status: z.enum(['draft', 'review', 'needs_review', 'approved', 'rejected', 'published', 'rolled_back']).optional(),
  risk: rsiRisk.optional(),
  patch_type: rsiPatchType.optional(),
  target_key: short.optional(),
  created_by: id.optional(),
  page: z.coerce.number().int().min(1).optional(),
  page_size: z.coerce.number().int().min(1).max(50).optional(),
}));
body('post', '/rsi/proposals/:id/submit', obj({ expected_version: z.number().int().min(1).optional() }));
body('post', '/rsi/proposals/:id/approvals', obj({
  decision: z.enum(['approve', 'reject']),
  reason: z.string().trim().max(500).optional(),
  expected_version: z.number().int().min(1).optional(),
}));

body('post', '/rsi/proposals/:id/shadow-runs', obj({
  mode: z.enum(['template', 'live']).optional(),
  suite_id: short.optional(),
  baseline_id: id.optional(),
  sample_ratio: z.number().min(0.1).max(1).optional(),
  model: short.optional(),
  seed: z.number().int().min(0).max(999999).optional(),
}));

body('post', '/rsi/proposals/:id/publish', obj({
  reason: z.string().trim().min(1).max(500),
  expected_version: z.number().int().min(1).optional(),
  confirmed_by: z.array(id).max(10).optional(),
}));
body('post', '/rsi/releases/:id/rollback', obj({
  reason: z.string().trim().min(1).max(500),
  expected_version: z.number().int().min(0).optional(),
}));
query('/rsi/releases', obj({
  proposal_id: id.optional(),
  status: z.enum(['published', 'abnormal', 'rolled_back', 'rollback_failed']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  page_size: z.coerce.number().int().min(1).max(50).optional(),
}));
query('/rsi/policy-versions', obj({}));

query('/rsi/audit', obj({
  proposal_id: id.optional(),
  actor_id: id.optional(),
  action: short.optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).optional(),
  page_size: z.coerce.number().int().min(1).max(200).optional(),
}));
query('/rsi/audit/export', obj({
  format: z.enum(['csv', 'jsonl']).optional(),
  proposal_id: id.optional(),
  actor_id: id.optional(),
  action: short.optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
}));
body('delete', '/rsi/audit/:id', obj({}));

query('/rsi/overview', obj({}));
query('/rsi/config', obj({}));
body('patch', '/rsi/config', obj({
  gain_threshold: z.number().min(0).max(1).optional(),
  guard_tolerance: z.number().min(0).max(1).optional(),
  direction_threshold: z.number().min(0).max(1).optional(),
  dual_sign_enabled: z.boolean().optional(),
}));


function getContract(method, path) {
  const schemas = { ...(contracts[method + ' ' + path] || {}) };
  const keys = [...path.matchAll(/:([\w]+)/g)].map((m) => m[1]);
  if (keys.length) schemas.params = obj(Object.fromEntries(keys.map((key) => [key, id])));
  if (['post', 'put', 'patch', 'delete'].includes(method) && !schemas.body) schemas.body = obj();
  if (!schemas.query) schemas.query = obj();
  return schemas;
}
module.exports = { contracts, getContract, messages };
