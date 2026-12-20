# RSI 自进化网络流程架构（ScienceX 实现版）

> 代码事实来源：`backend/src/rsi/*`、`backend/src/routes/rsi.js`、`frontend/src/components/quality/evolution/*`
> 上游闭环说明：`backend/RSI-CLOSED-LOOP.md`　｜　口径/测试：`docs/RSI自进化面试讲解.md`

---

## 0. 结论先行

| # | 结论 | 证据锚点 |
|---|---|---|
| 1 | 这里的「自进化」是**策略层受控自进化**，不训练模型、不改业务代码、不动评测集 | `proposal.js` 的 `FORBIDDEN_PATTERNS` 正则拦截 → `POLICY_VIOLATION` |
| 2 | 进化对象是**白名单 8 个目标 / 4 类补丁**（prompt、retrieval、routing、guard） | `strategy-space.js` 的 `TARGETS`、`PATCH_TYPES` |
| 3 | 闭环是**八环节单链路 + 三条回边**：回滚回边、归因失效回边、冒烟异常回边 | `release.js` / `intake.revoke` / `attribution.override` |
| 4 | 每一环都有**机器可判定的硬门槛**，最后一段路由人决定（三门槛 + 双签 + 自审禁止） | `acceptance.js`、`release.approve` |
| 5 | 全链路**只追加审计**，审计不可用时整笔动作中止（宁可不动，也不产生无审计变更） | `audit.appendOrAbort` → `AUDIT_UNAVAILABLE` |
| 6 | 当前边界：影子回归跑的是 **template 离线模拟**（`offline=true`），发布出的策略版本尚未注入真实业务生成链路 | `shadow.executeReport` 中 `mode: 'template'`；`strategy-space` 无外部调用方 |

---

## 1. 实现总览（分层）

| 层 | 代码位置 | 职责 | 对外形态 |
|---|---|---|---|
| 接入层 | `backend/src/routes/rsi.js` | 鉴权、角色收口、限流、统一错误出口 | 29 个接口（R1–R29），前缀 `/api/v1/rsi` |
| 业务层 | `backend/src/rsi/` 7 个组件 | 采集 → 归因 → 策略空间/提案 → 影子回归 → 验收 → 审批发布回滚 → 审计概览 | 纯 CJS 模块，同步/异步函数 |
| 基础件 | `config.js` `errors.js` `roles.js` `index.js` `seed.js` | 门槛集中、原因码、角色解析、进程内索引、演示数据 | 被业务层依赖 |
| 数据层 | `backend/src/lib/store.js` | 7 个 RSI 集合 + JSON 落盘（`.data/store.json`） | `store.persist()` 异步写盘 |
| 前端 | `frontend/src/pages/Quality.tsx` + `components/quality/evolution/*`（14 个组件 + 1 个轮询 Hook） | 质量中心「自进化闭环」页签，1.5s 轮询影子报告 | `/quality?tab=evolution` |

**7 个业务组件对应关系**

| 组件 | 文件 | 一句话职责 |
|---|---|---|
| 失败采集器 | `rsi/intake.js` + `rsi/index.js` | 四来源归一化、关联校验、去重键、容量淘汰 |
| 归因引擎 | `rsi/rules.js` + `rsi/prompts.js` + `rsi/attribution.js` | 规则优先、模型兜底、证据定位、置信度门槛、降级 |
| 策略空间与提案器 | `rsi/strategy-space.js` + `rsi/proposal.js` | 白名单、原值指纹、单变量、风险分级、表驱动状态机 |
| 影子执行器 | `rsi/shadow.js` + `rsi/recover.js` | 基线/候选双跑、逐用例对比、中断恢复、发布冒烟 |
| 增益评估器 | `rsi/acceptance.js` | 三门槛纯函数、阻断原因码 |
| 审批发布回滚器 | `rsi/release.js` | 自审禁止、双签、三段式写回、回滚 |
| 审计与概览 | `rsi/audit.js` + `rsi/overview.js` | 只追加审计、四维查询/导出、KPI 与告警 |

---

## 2. RSI 自进化网络流程架构图（新增）

### 2.1 端到端网络流程图

```mermaid
flowchart TD
  subgraph S1["① 失败采集 · intake.js"]
    A1["四来源：评测用例 / 线上坏例<br/>用户反馈 / 人工补录"]
    A2["归一化：问题 + 实际结果 + 缺口<br/>关联校验 · 去重幂等 · 容量淘汰"]
    A1 --> A2
  end

  subgraph S2["② 归因 · rules.js + prompts.js + attribution.js"]
    B1["规则分桶：6 条信号规则 + 2 条内容规则"]
    B2["模型归因：zod 严格结构<br/>证据定位 · 20s 超时 · 重试 1 次"]
    B3{"置信度门槛 0.6"}
    B1 --> B3
    B2 --> B3
  end

  subgraph S3["③ 策略空间与提案 · strategy-space.js + proposal.js"]
    C1["白名单 8 目标 / 4 类补丁"]
    C2["单变量 · 原值指纹 · 风险分级 · 违规拦截"]
    C3["状态机：draft → review → approved<br/>幂等 + 乐观锁 state_version"]
    C1 --> C2 --> C3
  end

  subgraph S4["④ 影子回归 · shadow.js"]
    D1["基线策略回放"]
    D2["候选策略回放"]
    D3["逐用例对比 · 5 项受保护指标<br/>方向阈值 · 红线判定"]
    D1 --> D3
    D2 --> D3
  end

  subgraph S5["⑤ 验收 · acceptance.js"]
    E1["增益 ≥ 0.03"]
    E2["受保护指标最差降幅 ≥ -0.02"]
    E3["红线失败数 = 0"]
  end

  subgraph S6["⑥ 审批 · 人"]
    F1["创建人不得自审"]
    F2["高风险双签：routing / guard"]
    F1 --> F2
  end

  subgraph S7["⑦ 发布写回 · release.js"]
    G1["审计前置：写不进去就中止"]
    G2["构建 pending 版本 → await persist → 激活 active"]
    G3["发布冒烟 smokeTest"]
    G1 --> G2 --> G3
  end

  subgraph S8["⑧ 回滚 · release.js"]
    H1["只切版本状态，不改内容"]
    H2["快照缺失 → rollback_failed"]
    H1 --> H2
  end

  V[("策略版本库 rsiPolicyVersions<br/>唯一 active · version_no 单调递增")]
  AU[("审计流水 rsiAuditLogs<br/>只追加 · 删除恒 403")]

  A2 --> B1
  A2 -. 规则未命中 .-> B2
  B3 -->|concluded| C1
  B3 -.->|pending_confirm| A2
  C3 --> D1
  C3 --> F1
  D3 --> E1
  D3 --> E2
  D3 --> E3
  E1 --> F1
  E2 --> F1
  E3 --> F1
  F2 --> G1
  G3 -->|冒烟通过| V
  G3 -. 冒烟异常 .-> H1
  H1 --> V
  V --> C1
  V --> D1
  C3 -. 状态迁移 .-> AU
  G2 -. 发布/冒烟 .-> AU

  classDef human fill:#fff4e5,stroke:#e08a1e,color:#8a4b00
  classDef data fill:#eef4ff,stroke:#4a7fe0,color:#1c3f80
  classDef gate fill:#eaf7ee,stroke:#3a9a58,color:#1d5c33
  class F1,F2 human
  class V,AU data
  class E1,E2,E3,B3 gate
```

### 2.2 提案状态机（唯一迁移入口 `proposal.transition`）

```mermaid
stateDiagram-v2
  [*] --> draft: 创建提案
  draft --> review: submit（重新校验原值与归因）
  draft --> rejected: abandon
  review --> approved: approve（双签齐备）
  review --> rejected: reject（必填理由）
  review --> needs_review: 归因被撤销或改判为不可提案
  needs_review --> review: submit
  needs_review --> rejected: abandon
  approved --> published: publish（三门槛 + 双签）
  published --> rolled_back: rollback
  rejected --> [*]
  rolled_back --> [*]
```

### 2.3 影子回归时序（异步受理 + 轮询）

```mermaid
sequenceDiagram
  autonumber
  participant U as 工程师
  participant API as routes/rsi.js
  participant SH as shadow.js
  participant RC as recover.js
  participant SP as strategy-space
  participant RUN as harness/eval runner
  participant AC as acceptance
  participant AU as audit
  participant DB as store

  U->>API: POST /proposals/:id/shadow-runs
  API->>SH: start(proposal_id, baseline_id)
  SH->>RC: recoverInterrupted() 清理僵死 running
  SH->>DB: 校验 active 基线（suite=core）
  SH->>SP: buildVersion(候选值, status=pending)
  SH->>AU: shadow_started
  SH-->>U: 立即返回 report_id（status=running）
  SH->>RUN: setImmediate 异步回放 baseline + candidate
  RUN-->>SH: 逐用例得分与文本
  SH->>SH: gain / guard / redline / regressions / new_failures
  SH->>AC: evaluate(report) 计算三门槛
  SH->>AU: shadow_completed（gain、conclusion）
  SH->>DB: persist() 落盘
  U->>API: GET /shadow-reports/:id（前端 1.5s 轮询）
  API-->>U: completed + case_results + acceptance.checks
```

### 2.4 发布写回与回滚事务边界

```mermaid
flowchart TD
  P0["POST /rsi/proposals/:id/publish"] --> P1{"提案状态 = approved ?"}
  P1 -- 否 --> X1["409 RELEASE_STATE_CONFLICT"]
  P1 -- 是 --> P2{"该提案已发布过 ?"}
  P2 -- 是 --> X1
  P2 -- 否 --> P3{"高风险需双签，已齐 ?"}
  P3 -- 否 --> X2["409 DUAL_SIGN_REQUIRED"]
  P3 -- 是 --> P4{"最近 completed 报告三门槛通过 ?"}
  P4 -- 否 --> X3["409 GAIN / GUARD / REDLINE"]
  P4 -- 是 --> P5["写审计 publish（失败即 503 中止）"]
  P5 --> P6["buildVersion：新版本 status=pending"]
  P6 --> P7["await store.persist()"]
  P7 -- 失败 --> R1["移除 pending 版本<br/>旧版本仍 active · 提案仍 approved<br/>500 PERSIST_FAILED"]
  P7 -- 成功 --> P8["activateVersion：旧 active→stable，新→active"]
  P8 --> P9["写入 rsiReleases 前后快照 + 提案 published"]
  P9 --> P10["冒烟 smokeTest(候选版本)"]
  P10 -- passed --> P11["release.status = published"]
  P10 -- failed --> P12["release.status = abnormal（可回滚）"]
  P12 -. 回滚 .-> P13["切换回 before_snapshot 版本<br/>旧版本→rolled_back · 提案→rolled_back"]
  P11 -. 异常 .-> P13
```

### 2.5 数据关系（7 集合）

```mermaid
erDiagram
  rsiSamples ||--o{ rsiAttributions : "sample_id"
  rsiAttributions }o--o{ rsiProposals : "attribution_ids"
  rsiProposals ||--o{ rsiShadowReports : "proposal_id"
  rsiProposals ||--o| rsiReleases : "proposal_id（一提案只发一次）"
  rsiPolicyVersions ||--o{ rsiReleases : "version_no"
  rsiProposals ||--o{ rsiAuditLogs : "proposal_id"
```

### 2.6 架构图生成提示词（横版 16:9 · 端到端 · 科研教育风格）

> 用途：把 2.1 的逻辑主图转成一张可直接放进文档首页 / 答辩 PPT / 路演大屏的**横版成品图**。
> 用法：整段复制到支持中文的绘图模型（Gemini、GPT-Image、即梦、通义万相等）；Midjourney 用英文版 + `--ar 16:9`。

**中文主提示词（推荐，直接复制）**

```text
绘制一张横向 16:9 的「RSI 自进化闭环 · 端到端网络流程架构图」，用于科研技术文档首页、答辩 PPT 与教学讲解。
主题气质：科研期刊插图 / 教科书信息图（scholarly figure），克制、严谨、可读性优先；
扁平矢量 + 细线稿，白纸质感，不炫技。

【画幅与留白】3840×2160（16:9），四周 8% 安全留白；版面自左向右阅读，重力稳定，不居中堆叠。

【标题区（顶部，占高约 12%）】
左上：小号图号「图 2-1」；主标题「RSI 自进化闭环：端到端网络流程架构」（衬线体，深墨蓝）；
        副标题一行小字「失败样本 → 规则优先归因 → 单变量策略补丁 → 影子回归 → 三门槛验收 → 双签审批 → 版本写回 → 可回滚」。
右上：三个小图例色块「系统自动 / 门槛判定 / 人工决策」。

【主体：四条横向泳道（自上而下），左端竖排泳道名，用极浅底纹区分】
① 观测层 Observe：线上坏例、评测失败、用户反馈、人工补录进入统一样本。
② 认知层 Understand：规则优先归因 → 策略空间 → 单变量提案。
③ 验证层 Verify：影子回归（基线 vs 候选）→ 三门槛验收。
④ 决策发布层 Decide & Release：双签审批 → 发布写回 → 冒烟 → 回滚。

【主流程 8 个节点（横向贯穿，等宽圆角卡片，白底 + 左侧 4px 色条 + 细描边 + 极淡投影）】
每个节点：圆形编号 ①–⑧ + 主标题（11–13 字）+ 3 行细节小字（小一号，横排不换行）。
① 失败采集｜四来源归一 · 去重幂等 · 关联校验 · 容量淘汰
② 规则优先归因｜6 信号规则 + 2 内容规则 · 模型兜底（zod 强校验 + 证据定位）· 置信度门槛 0.6
③ 策略空间｜8 个白名单目标 · 4 类补丁（prompt / retrieval / routing / guard）· 唯一 active 版本
④ 单变量提案｜sha256 原值指纹 · 单变量校验 · 风险分级 · 状态机 + 乐观锁 · 违规文本拦截
⑤ 影子回归｜基线 vs 候选同套件双跑 · 5 项受保护指标 · 方向阈值 · 不写 evalRuns · offline 标注
⑥ 三门槛验收｜主指标增益 ≥ 0.03 · 受保护指标最差降幅 ≥ -0.02 · 红线失败 = 0
⑦ 双签审批｜创建人不得自审 · 高风险（routing / guard）双签 · 拒绝必填理由
⑧ 发布写回｜审计前置 · persist 成功才激活 active · 版本 vN+1 · 发布冒烟

【闭环回边 4 条（细虚线 + 弧形绕行，颜色区分，互不交叉，箭头指向明确）】
· ⑥ → ④ 未达标退回：标注「增益不足 / 护栏超限」，走主流程带上方。
· ⑧ → ③ active 版本回写：标注「新策略版本 vN+1」，走主流程带下方。
· ⑧ → ③ 冒烟异常回滚：标注「rollback 只切版本状态」，用暖赭色，与上一条错层。
· ② → ① 失效回边：标注「低置信度待确认 / 样本撤销 → 归因失效」，细灰虚线，走最上方。
另加一条更外圈的浅色大弧线：⑧ 发布后的新失败样本重新进入 ①，标注「闭环再入」，形成完整的环。

【人机边界】在 ⑥ 与 ⑦ 之间画一条竖向虚线分隔带（贯穿泳道 ③④），
左侧标「系统自动」，右侧标「人工决策」，⑦⑧ 节点用暖色系区分。

【底部：数据与治理底座（通栏横条，占高约 16%）】
一行 7 个等宽小卡片，用竖线分隔，每卡「中文名 + 字段名」两行：
样本 rsiSamples｜归因 rsiAttributions｜提案 rsiProposals｜影子报告 rsiShadowReports｜
发布 rsiReleases｜策略版本 rsiPolicyVersions（唯一 active）｜审计 rsiAuditLogs（只追加）
底座右侧小字三连：「JSON Store · 异步落盘」「审计不可删（403）」「角色 viewer / engineer / approver / admin」。

【图例（右下角，小而完整）】
实线箭头 = 主流程；虚线箭头 = 反馈 / 回滚；浅灰块 = 数据集合；
三个色块 = 系统自动 / 门槛判定 / 人工决策；一个灰色徽章 = offline 离线模式。

【科研教育配色（低饱和、可印刷、便于投影）】
纸底 #FCFCFA，淡网格 5% 透明；主色学术蓝 #1F4E79，辅助蓝 #2F6DB3，
门槛青绿 #2E8B7A，人工暖赭 #C77D2B，墨色文字 #1F2A37，细线 #CBD5E1。
标题用衬线体（思源宋体 / Source Serif），正文与字段名用无衬线体（思源黑体 / Inter）；
数字与英文指标保持等宽，字号分三级（标题 / 节点主标题 / 细节小字）。

【文字与准确性要求】
中文一律横排、不换行、不重叠、不裁切；英文仅限字段名与指标名（rsiSamples、gain、guard、redline、offline）；
不生成无意义假文字、不写长段英文、不加装饰性 icon 堆叠；图注不超过两行，放在左下角。
【禁止】3D 渲染、玻璃拟态、霓虹赛博感、卡通插画、人物、照片写实、渐变噪点、箭头压字、节点重叠。
【输出】3840×2160 PNG（另附 SVG/PDF 矢量版），视觉层级：标题 > 主流程 > 回边 > 数据底座 > 图例，
保证投影到 1080p 屏幕时，节点标题与三门槛数值仍清晰可读。
```

**英文版（Midjourney / SD 等英文模型用）**

```text
Flat vector infographic, 16:9 horizontal, end-to-end flow architecture of an RSI self-improving loop
for an AI research platform. Left-to-right ribbon of 8 equal rounded-rectangle nodes connected by
uniform solid arrows: (1) failure intake, (2) rule-first attribution, (3) strategy space whitelist,
(4) single-variable proposal, (5) shadow regression baseline vs candidate, (6) three-gate acceptance,
(7) dual-sign approval, (8) publish + smoke test. Three thin dashed feedback arcs: gate back to
proposal, publish back to strategy space (active version), publish back to strategy space (rollback).
A wide bottom band of seven small data cards (samples, attributions, proposals, shadow reports,
policy versions, releases, append-only audit). A vertical dashed human-in-the-loop divider between nodes 6 and 7.
Palette: background #F7F9FC, system nodes #EAF2FF with #3B6FD4 stroke, gate nodes #EAF7EE with
#3A9A58 stroke, human nodes #FFF4E5 with #E08A1E stroke, ink #1F2A37. Clean sans-serif labels,
generous whitespace, no arrows crossing, no fake text, no watermark. --ar 16:9 --style raw
```

**负向提示词（与原提示词一起粘贴）**

```text
3D 渲染, 玻璃拟态, 渐变噪点, 赛博朋克, 霓虹, 照片写实, 人物, 手握设备, 复杂背景,
节点重叠, 箭头交叉, 文字模糊, 文字被裁切, 火星文, 乱码英文, 装饰性假文字, 水印, logo, 签名
```

**使用与迭代建议**

| 场景 | 做法 |
|---|---|
| 尺寸 | 文档内嵌 2560×1440 即可；路演大屏用 3840×2160（4K） |
| 中文渲染错乱 | 追加一句「把所有节点内文字替换为编号 ①–⑧ + 纯图标，文字统一放到图下方的图例区」 |
| 版面过挤 | 追加「减少节点内第二行说明，仅保留 8 个阶段名，回边标注改为图例编号」 |
| 需要与文档一致 | 生成后按 2.1 的节点顺序逐条核对：采集→归因→策略与提案→影子→验收→审批→发布→回滚 |
| 正稿替代 | 图片用于视觉呈现；文字准确性以 2.1 Mermaid 图与 `<svg>` 导出为准，避免模型臆造流程 |

---

## 3. 闭环八环节实现拆解

| # | 环节 | 入口（接口） | 核心实现逻辑 | 硬约束 / 拒绝条件 | 产出 |
|---|---|---|---|---|---|
| 1 | 失败采集 | `POST /rsi/samples` | 四来源（eval_case / online_badcase / user_feedback / manual）归一；五场景（workbench / document / review / writing / chart）；`dedupeKeyOf` 生成去重键；`trimCapacity` 淘汰已撤销样本 | 未知来源/场景、缺 question、full 级别无 content、关联 run/case 或 session/turn 不存在 → `INVALID_SOURCE` / `INVALID_SCENE` / `LINK_NOT_FOUND` / `CONTENT_REQUIRED` | `rsiSamples`（status=active）+ `sample_collect` 审计 |
| 2 | 样本撤销 | `POST /rsi/samples/:id/revoke` | 置 revoked；级联把关联归因置 `invalid`；`review` 中提案回退 `needs_review` | 必填理由 → `REASON_REQUIRED` | 归因失效 + 提案回退 + 审计 |
| 3 | 批量归因 | `POST /rsi/attributions/run` | 规则优先（命中即不调模型）→ 未命中走模型（zod strict 校验、证据必须可定位、20s 超时、重试 1、并发 3）→ 模型失败降级为规则兜底（confidence 0.59）→ 无模型则保持 pending 并标 `offline=true` | 置信度 < 0.6 → `pending_confirm`；证据定位失败 → `EVIDENCE_NOT_FOUND`；`data_quality` / `eval_rubric_mismatch` 恒 `proposable=false` | `rsiAttributions` + `attribution_run` 审计（含耗时、跳过原因） |
| 4 | 人工改判 | `POST /rsi/attributions/:id/override` | 保留 `revisions` 历史（前一类别/证据/置信度/理由/操作人）；改判为不可提案类别时回退在审提案 | 证据必须可定位；`model_capability_limit` 必须带证据；必填理由 | 改判记录 + `attribution_override` 审计 |
| 5 | 策略空间 | `GET /rsi/strategy-space` | 读 active 版本并计算 8 个目标的当前值与 `target_digest`；无版本时惰性创建 v1 空补丁基线 | 目标必须命中白名单 | 策略空间快照（含版本号与内容摘要） |
| 6 | 优化提案 | `POST /rsi/proposals`、`POST /:id/submit` | 校验归因可提案 → 单变量 → 白名单 → 补丁类型与目标一致 → `target_digest` 与 `diff.before` 均等于当前生效值 → 值域约束 → `expected_impact` / `rollback_plan` 齐全 → 违规文本拦截；提交前重新校验原值 | `MULTI_VARIABLE`、`TARGET_NOT_IN_SPACE`、`TARGET_VALUE_STALE`、`PATCH_SCHEMA_INVALID`、`ATTRIBUTION_LOW_CONFIDENCE`、`POLICY_VIOLATION` | `rsiProposals`（draft→review）+ 冲突提示 `conflicts_with` |
| 7 | 影子回归 | `POST /rsi/proposals/:id/shadow-runs` | 仅 `review` 可发起；校验 active 基线；构造候选 pending 版本；异步双跑同一套件同一评分器；计算 gain / 5 项受保护指标 / 红线 / 回归用例 / 新增失败 | 无基线 → `BASELINE_MISSING`；并发已满 → `SHADOW_BUSY`（429）；套件版本或评分器不一致 → 结论强制 `undetermined` | `rsiShadowReports`（`offline=true`、不写 `evalRuns`）+ 前置 `acceptance` 结果 |
| 8 | 验收门槛 | `GET /rsi/proposals/:id/acceptance` | 三门槛纯函数：增益 / 受保护指标最差降幅 / 红线失败数；可控告警与阻断原因 | 任一不通过 → `GAIN_BELOW_THRESHOLD` / `GUARD_EXCEEDED` / `REDLINE_FAILED`；报告未完成 → `REPORT_NOT_COMPLETED` | `checks[]` + `can_approve` + `blockers[]` |
| 9 | 审批双签 | `POST /rsi/proposals/:id/approvals` | 同一审批人重复确认不计数；高风险（routing / guard）需 2 名不同审批人；拒绝必填理由 | 自审 → `SELF_APPROVAL_FORBIDDEN`（403）；非 `review` → `PROPOSAL_STATE_CONFLICT` | 审批记录 + `proposal_approve` / `proposal_reject` 审计 |
| 10 | 发布写回 | `POST /rsi/proposals/:id/publish` | 审计前置 → 构建 pending 版本 → 落盘 → 激活 active → 发布记录（前后快照 + 确认人）→ 冒烟 | 单提案只发布一次；落盘失败回滚内存版本（`PERSIST_FAILED`） | `rsiPolicyVersions` 新版本 + `rsiReleases` + `publish` / `smoke` 审计 |
| 11 | 回滚 | `POST /rsi/releases/:id/rollback` | 只切版本状态（published→rolled_back，目标→active），不修改内容；回滚后再跑一次冒烟 | 目标快照缺失 → `ROLLBACK_TARGET_MISSING` 并置 `rollback_failed`；必填理由 | 回滚记录 + 回滚冒烟 + `rollback` 审计 |
| 12 | 审计与概览 | `GET /rsi/audit`、`/audit/export`、`DELETE /rsi/audit/:id`、`GET /rsi/overview` | 四维过滤（提案 / 操作人 / 动作 / 时间）；CSV/JSONL 导出上限 20000；删除恒拒绝并留痕；概览给 KPI、告警、趋势、数据新鲜度 | 审计不可写 → 整笔中止（503）；删除 → `AUDIT_IMMUTABLE`（403） | 审计流水 + KPI 面板 |

---

## 4. 关键机制（设计取舍表）

| 机制 | 实现要点 | 代码位置 | 为什么这样设计 |
|---|---|---|---|
| 规则优先归因 | 6 条信号规则 + 2 条内容规则命中即返回，不产生模型调用 | `rules.js` | 绝大多数可观测失败信号是确定性的，先用零成本路径收敛，模型只处理规则覆盖不到的样本 |
| 模型输出强约束 | `zod` strict schema + 证据必须在样本字段中逐字定位 + 超时/重试 | `prompts.js`、`attribution.js` | 防止模型编造根因与证据；定位失败直接判 `EVIDENCE_NOT_FOUND`，不落结论 |
| 置信度分档 | 低于 0.6 → `pending_confirm`，不可直接提案 | `attribution.decideStatus` | 把不确定性显式暴露给人，而不是让低置信结论进入自动链路 |
| 降级不伪造 | 模型异常时给 `degraded=true` + 0.59 的规则兜底结论；无密钥时保持 pending 并标 `offline` | `attribution.attributeOne` | 宁可停在待确认，也不生成看似确定的错误结论 |
| 单变量提案 | 多目标直接 `MULTI_VARIABLE` | `proposal.create` | 保证归因效果可归因，避免「一改多变量」后无法判断增益来源 |
| 原值指纹 | `target_digest = sha256({key, value})`，创建与提交两次校验 | `strategy-space.targetDigest`、`proposal.submit` | 防止基于过期策略值建提案，多人并行时静默覆盖 |
| 违规对象拦截 | 正则拦截 eval_case / scorer / rubric / redline / 模型权重 / 业务代码路径 | `proposal.FORBIDDEN_PATTERNS` | 守住「只改策略层」的边界，越界尝试直接审计留痕 |
| 表驱动状态机 | `PROPOSAL_TRANSITIONS` + `state_version` 乐观锁 + 幂等返回 | `proposal.transition` | 迁移路径可穷举、可测试；重复请求不产生重复审计 |
| 影子隔离 | 结果只写 `rsiShadowReports`，不写 `evalRuns` | `shadow.executeReport` | 不污染既有质量看板与基线门禁统计 |
| 三门槛 | 增益、受保护指标最差降幅、红线零失败；纯函数便于单测 | `acceptance.buildChecks` | 只放行「主指标涨 + 护栏不塌 + 红线不破」的变更 |
| 双签与自审禁止 | 高风险需 2 名不同审批人；创建人不得审批 | `release.approve`、`proposal.computeDualSign` | 高风险改动（模型路由、护栏开关）必须双人确认 |
| 三段式写回 | 审计前置 → 构建 pending → 落盘成功后才激活 active | `release.publish` | 任一步失败都不会出现「部分生效」的中间态 |
| 只追加审计 | 模块不导出 update/remove；删除请求恒 403 且留痕 | `audit.js`、`routes/rsi.js` | 审计是事后追责的唯一事实源，必须不可变 |
| 中断恢复 | `running` 超过 300s 或 `completed` 缺结论 → `interrupted` | `recover.js` | 杜绝「运行结束但无结论」的僵尸报告（Serverless 重启场景） |
| 进程内索引 | 17 个索引桶，写操作后 `invalidate()`，读时惰性重建 | `rsi/index.js` | 集合规模 ≤ 数千，重建毫秒级；不把派生索引写进持久化快照 |

---

## 5. 数据模型（7 集合）

| 集合 | 对应阶段 | 关键字段 | 生命周期 |
|---|---|---|---|
| `rsiSamples` | 采集 | `source` `scene` `links` `dedupe_key` `signals` `content_level` `status` | active → revoked（可物理淘汰，上限 2000） |
| `rsiAttributions` | 归因 | `root_cause_category` `confidence` `evidence` `method` `status` `proposable` `degraded` `offline` `revisions` | pending / pending_confirm → concluded / overridden → invalid |
| `rsiProposals` | 提案 | `patch_type` `target_key` `target_digest` `diff` `expected_impact` `risk_effective` `rollback_plan` `status` `state_version` `approvals` | draft → review → approved → published / rolled_back（上限 500） |
| `rsiShadowReports` | 验证 | `baseline_snapshot` `candidate_snapshot` `case_results` `gain` `metrics.guard` `redline_failed_count` `conclusion` `status` `offline` | running → completed / incomplete / interrupted（上限 500） |
| `rsiReleases` | 发布 | `version_no` `content_digest` `before_snapshot` `after_snapshot` `confirmers` `smoke` `status` `rolled_back` | published → abnormal → rolled_back / rollback_failed |
| `rsiPolicyVersions` | 策略版本 | `version_no` `content` `content_digest` `patches` `scope` `status` `prev_version_no` `effective_from/to` | pending → active → stable / rolled_back（全局唯一 active） |
| `rsiAuditLogs` | 审计 | `action` `resource_type` `resource_id` `proposal_id` `actor_id` `prev_state` `next_state` `reason` `duration_ms` `detail` | 只追加，不修改、不删除 |

> 为什么 4 张业务表拆成 7 个集合：`rsiPolicyVersions` 保证「唯一 active + 版本号单调」，`rsiReleases` 状态可变，`rsiAuditLogs` 必须只追加——「可变状态」与「不可变」不能同表。

---

## 6. 接口与权限矩阵（R1–R29）

| 分组 | 接口 | 所需角色 | 说明 |
|---|---|---|---|
| 样本（R1–R4） | `POST /rsi/samples`、`POST /:id/revoke` | engineer | 写操作 |
| | `GET /rsi/samples`、`GET /rsi/samples/:id` | viewer（登录即可） | 只读 |
| 归因（R5–R8） | `POST /rsi/attributions/run`（10 次/分钟）、`POST /:id/override` | engineer | 写操作 |
| | `GET /rsi/attributions`、`GET /:id` | viewer | 只读 |
| 策略与提案（R9–R14） | `POST /rsi/proposals`、`POST /:id/submit` | engineer | 写操作 |
| | `POST /rsi/proposals/:id/approvals` | approver | 审批 / 双签 |
| | `GET /rsi/strategy-space`、`GET /rsi/proposals`、`GET /:id` | viewer | 只读 |
| 影子回归（R15–R17） | `POST /:id/shadow-runs`（5 次/分钟） | engineer | 异步受理 |
| | `GET /:id/shadow-reports`、`GET /rsi/shadow-reports/:id` | viewer | 轮询只读 |
| 验收发布（R18–R23） | `POST /:id/publish`（5 次/分钟）、`POST /rsi/releases/:id/rollback`（5 次/分钟） | approver | 人决策动作 |
| | `GET /:id/acceptance`、`GET /rsi/releases`、`GET /rsi/policy-versions`、`GET /active` | viewer | 只读 |
| 审计（R24–R26） | `GET /rsi/audit`、`GET /rsi/audit/export` | viewer（非 admin 仅收敛为自身记录） | 只读 |
| | `DELETE /rsi/audit/:id` | admin | 恒 403 `AUDIT_IMMUTABLE` 并留痕 |
| 概览与配置（R27–R29） | `GET /rsi/overview` | viewer | 只读 |
| | `GET /rsi/config`、`PATCH /rsi/config` | admin | 改门槛写审计（旧值→新值） |

**角色解析优先级**：显式 `roles[]` → 演示账号预置（`u1` 全角色、`u2` viewer+approver）→ `RSI_ROLE_MAP` 环境变量 → `plan ∈ {pro,team,enterprise}` 兜底 engineer，其余仅 viewer。`admin` 继承 approver 全部权限。

---

## 7. 门槛与配额（`config.js` 集中，业务模块只读）

| 配置项 | 默认值 | 作用 | 可否运行时改 |
|---|---|---|---|
| `gain_threshold` | 0.03 | 发布所需主指标最小增益 | 可（admin PATCH） |
| `guard_tolerance` | 0.02 | 受保护指标允许最大降幅 | 可 |
| `direction_threshold` | 0.01 | 逐用例涨/跌/flat 判定 | 可 |
| `dual_sign_enabled` | true | 高风险双签开关（不可绕过审批语义） | 可 |
| `confidence_threshold` | 0.6 | 归因置信度门槛 | 仅环境变量 |
| `attribution_batch_max` / `_timeout_ms` / `_concurrency` / `_retry` | 200 / 20000 / 3 / 1 | 归因批处理与模型调用容错 | 仅环境变量 |
| `shadow_stale_ms` / `shadow_max_concurrency` / `shadow_budget_ms` | 300000 / 1 / 60000 | 中断判定阈值、并发闸门、单次预算 | 仅环境变量 |
| `sample_max` / `attribution_max` / `proposal_max` / `report_max` | 2000 / 2000 / 500 / 500 | 容量上限与淘汰 | 仅环境变量 |
| `audit_export_max` / `audit_page_max` | 20000 / 200 | 审计导出与分页上限 | 仅环境变量 |

---

## 8. 失败原因码（前端提示与契约测试共用）

| HTTP | 业务码 | 原因码 | 触发点 |
|---|---|---|---|
| 409 | 40901 | `PROPOSAL_STATE_CONFLICT` / `RELEASE_STATE_CONFLICT` | 非法迁移、乐观锁版本不符、重复发布 |
| 409 | 40902 | `DUAL_SIGN_REQUIRED`、`GAIN_BELOW_THRESHOLD`、`GUARD_EXCEEDED`、`REDLINE_FAILED`、`BASELINE_MISSING`、`ROLLBACK_TARGET_MISSING` | 发布前置条件不满足 |
| 400 | 40011 | `MULTI_VARIABLE`、`TARGET_VALUE_STALE`、`TARGET_NOT_IN_SPACE`、`PATCH_SCHEMA_INVALID`、`EVIDENCE_NOT_FOUND`、`ATTRIBUTION_LOW_CONFIDENCE`、`ATTRIBUTION_NOT_PROPOSABLE`、`LINK_NOT_FOUND`、`POLICY_VIOLATION` | 入参与业务校验 |
| 403 | 40009 | `ROLE_FORBIDDEN`、`SELF_APPROVAL_FORBIDDEN`、`AUDIT_IMMUTABLE` | 权限与不可变约束 |
| 429 | 42901 | `SHADOW_BUSY` | 影子回归并发已满 |
| 500 | 50001 | `PERSIST_FAILED` | 落盘失败，生效版本未变更 |
| 503 | 50002 | `AUDIT_UNAVAILABLE` | 审计不可写，动作中止 |

---

## 9. 降级与离线行为

| 场景 | 系统行为 | 前端呈现 |
|---|---|---|
| 无模型密钥 | 规则命中样本正常归因；未命中样本保持 `pending`；批次返回 `offline=true` | 归因批次提示离线 |
| 模型调用超时 / 结构非法 | 重试后降级为规则兜底，`degraded=true`、置信度 0.59 → `pending_confirm` | 标注「已降级」 |
| 模板模式影子回归 | 确定性策略叠加模拟，`offline=true`，报告 `notes` 携带 `TOOL_METRIC_DEGRADED` / `TEMPLATE_POLICY_SIMULATION` | 报告与概览显示「离线模式」 |
| `tool_success` 指标 | 记 `applicable=false`（不按 0 分处理） | 不参与最差降幅计算 |
| 样本不足 | 概览 `sample_size_hint=insufficient` | 不渲染趋势结论 |
| 审计写入失败 | 整笔动作中止（503） | 明确提示需重试 |
| 服务重启导致报告卡 running | `recoverInterrupted` 置 `interrupted` 并保留已完成逐用例结果 | 概览告警 `SHADOW_INTERRUPTED` |

---

## 10. 现状边界与演进路径

| 维度 | 当前实现 | 边界 / 风险 | 演进方向 |
|---|---|---|---|
| 策略生效面 | 发布产出 `rsiPolicyVersions`（唯一 active），影子回归与冒烟按版本快照回放 | 真实业务生成链路尚未读取 active 策略值，属于「闭环已通、注入待接」 | 在 `ai` / `literature` / `rag` 生成入口读取策略值，按 scene 注入提示词片段、top_k、模型路由与护栏开关 |
| 影子回归模式 | 仅 `template` 离线模拟，增益来自策略叠加的确定性文本变化 | 增益不代表真实质量提升 | 接 `live` 通道（模型真实调用）+ 留出集（`holdout_hidden` 已预留字段） |
| 样本来源 | 四来源统一结构，关联既有 `evalRuns` / 会话轮次 | 线上坏例依赖业务侧主动上报 | 加自动采样策略（失败信号自动落样本） |
| 存储 | JSON 文件 Store，异步落盘 | 演示级持久化，不适合多实例并发写 | 迁移 Postgres（`数据库.md` 已规划 account/usage 等表），RSI 7 集合按同构建模 |
| 并发 | 影子回归并发 1，超限直接 `SHADOW_BUSY` | 团队规模下会排队 | 引入任务队列 + 抢占式调度 |
| 归因 | 规则 + 单模型归因 | 复杂失败（多因耦合）能力有限 | 多模型交叉归因 + 人工改判样本回训规则库 |

---

## 附录：复现与验证

```bash
# 一键生成完整闭环演示链路（样本 → 归因 → 提案 → 回归 → 审批 → 发布）
cd backend && npm run rsi:seed

# RSI 6 个测试文件
cd backend && npm test

# 前端类型检查与构建
cd frontend && npm run typecheck && npm run build
```

前端入口：`http://localhost:5173/quality?tab=evolution`（`tab=evolution` + `proposal=<id>` 支持深链）。
