# RSI 自进化评测闭环 · 使用说明

> 代码位置：`backend/src/rsi/*`、`backend/src/routes/rsi.js`
> 上游规格：`.codeartsdoer/specs/rsi_eval_loop/{spec,design,tasks}.md`
> 前端入口：质量中心 → 「自进化闭环」页签（`/quality?tab=evolution`）

## 1. 闭环定义

```
失败采集 → 规则优先归因 → 单变量优化提案 → 影子回归（基线 vs 候选）
        → 验收三门槛 → 审批（高风险双签） → 发布写回 → 发布冒烟 →（异常）回滚
```

边界：

- 只改**策略层**（提示词片段 / 检索参数 / 模型路由 / 护栏规则），不训练模型、不改业务代码、不改评测集。
- 影子回归**不写入 `evalRuns`**，不污染既有质量看板与门禁统计。
- 最终发布决定权归人：三门槛 + 审批 + 双签，系统不自动上线。

## 2. 权限矩阵

| 角色 | 获取方式 | 权限 |
|------|---------|------|
| `viewer` | 所有登录用户默认 | 概览、样本/归因/提案/报告/版本/审计只读 |
| `engineer` | `plan ∈ {pro,team,enterprise}` 兜底；演示账号 `u1` | 采集/撤销样本、归因、创建提案、提交评审、发起影子回归 |
| `approver` | 显式 `roles`、演示账号 `u2` | 批准/拒绝、双签确认、发布、回滚 |
| `admin` | 显式 `roles`、演示账号 `u1` | approver 全部权限 + 修改门槛配置 |

显式 `roles: string[]` 优先；也可用环境变量覆盖：

```bash
RSI_ROLE_MAP="u3:engineer|viewer,u4:approver" npm start
```

演示账号：

| 账号 | 邮箱 | 密码 | 角色 |
|------|------|------|------|
| 陈墨 | `demo@sciencex.cn` | `123456` | viewer / engineer / approver / admin |
| 林岚（第二名审批人） | `approver@sciencex.cn` | `123456` | viewer / approver |

> 高风险提案（`routing` / `guard`）强制双签，且提案人不能自审。单人演示普通提案（`prompt` / `retrieval`）即可走通发布。

## 3. 接口速查（R1–R29）

| # | 方法 | 路径 | 角色 | 说明 |
|---|------|------|------|------|
| R1 | POST | `/api/v1/rsi/samples` | engineer | 采集失败样本（自动去重） |
| R2 | GET | `/api/v1/rsi/samples` | viewer | 样本列表 |
| R3 | GET | `/api/v1/rsi/samples/:id` | viewer | 样本详情（含归因） |
| R4 | POST | `/api/v1/rsi/samples/:id/revoke` | engineer | 撤销样本 |
| R5 | POST | `/api/v1/rsi/attributions/run` | engineer | 批量归因 |
| R6 | GET | `/api/v1/rsi/attributions` | viewer | 归因列表 |
| R7 | GET | `/api/v1/rsi/attributions/:id` | viewer | 归因详情 |
| R8 | POST | `/api/v1/rsi/attributions/:id/override` | engineer | 人工改判 |
| R9 | GET | `/api/v1/rsi/strategy-space` | viewer | 策略空间与当前生效值 |
| R10 | POST | `/api/v1/rsi/proposals` | engineer | 创建提案（草稿） |
| R11 | GET | `/api/v1/rsi/proposals` | viewer | 提案列表 |
| R12 | GET | `/api/v1/rsi/proposals/:id` | viewer | 提案全链路详情 |
| R13 | POST | `/api/v1/rsi/proposals/:id/submit` | engineer | 提交评审（幂等） |
| R14 | POST | `/api/v1/rsi/proposals/:id/approvals` | approver | 批准/拒绝（含双签） |
| R15 | POST | `/api/v1/rsi/proposals/:id/shadow-runs` | engineer | 发起影子回归（异步受理） |
| R16 | GET | `/api/v1/rsi/proposals/:id/shadow-reports` | viewer | 提案历史报告 |
| R17 | GET | `/api/v1/rsi/shadow-reports/:id` | viewer | 报告详情（轮询） |
| R18 | GET | `/api/v1/rsi/proposals/:id/acceptance` | viewer | 验收门槛明细 |
| R19 | POST | `/api/v1/rsi/proposals/:id/publish` | approver | 发布写回 |
| R20 | POST | `/api/v1/rsi/releases/:id/rollback` | approver | 回滚 |
| R21 | GET | `/api/v1/rsi/releases` | viewer | 发布记录 |
| R22 | GET | `/api/v1/rsi/policy-versions` | viewer | 策略版本列表 |
| R23 | GET | `/api/v1/rsi/policy-versions/active` | viewer | 当前生效版本 |
| R24 | GET | `/api/v1/rsi/audit` | viewer | 审计查询 |
| R25 | GET | `/api/v1/rsi/audit/export` | viewer | 审计导出（CSV/JSONL，上限 20000） |
| R26 | DELETE | `/api/v1/rsi/audit/:id` | admin | **恒拒绝（403 AUDIT_IMMUTABLE）并留痕** |
| R27 | GET | `/api/v1/rsi/overview` | viewer | 闭环概览 |
| R28 | GET | `/api/v1/rsi/config` | admin | 读取门槛配置 |
| R29 | PATCH | `/api/v1/rsi/config` | admin | 修改门槛（写审计） |

失败响应统一在 `data.details.reason_code` 携带业务原因码：

- `409/40901`：`PROPOSAL_STATE_CONFLICT`、`RELEASE_STATE_CONFLICT`
- `409/40902`：`DUAL_SIGN_REQUIRED`、`GAIN_BELOW_THRESHOLD`、`GUARD_EXCEEDED`、`REDLINE_FAILED`、`BASELINE_MISSING`、`ROLLBACK_TARGET_MISSING`
- `400/40011`：`MULTI_VARIABLE`、`TARGET_VALUE_STALE`、`TARGET_NOT_IN_SPACE`、`EVIDENCE_NOT_FOUND`、`ATTRIBUTION_LOW_CONFIDENCE`、`LINK_NOT_FOUND`
- `403/40009`：`ROLE_FORBIDDEN`、`SELF_APPROVAL_FORBIDDEN`、`AUDIT_IMMUTABLE`
- `503/50002`：`AUDIT_UNAVAILABLE`

## 4. 门槛与配置项

| 环境变量 | 默认值 | 说明 |
|---------|--------|------|
| `RSI_GAIN_THRESHOLD` | `0.03` | 发布所需主指标最小增益 |
| `RSI_GUARD_TOLERANCE` | `0.02` | 受保护指标允许的最大降幅 |
| `RSI_CONFIDENCE_THRESHOLD` | `0.6` | 归因置信度门槛（低于则待人工确认） |
| `RSI_DIRECTION_THRESHOLD` | `0.01` | 逐用例方向判定阈值 |
| `RSI_ATTRIBUTION_BATCH_MAX` | `200` | 单批归因上限 |
| `RSI_ATTRIBUTION_TIMEOUT_MS` | `20000` | 单条模型归因超时 |
| `RSI_ATTRIBUTION_CONCURRENCY` | `3` | 模型归因并发 |
| `RSI_ATTRIBUTION_RETRY` | `1` | 非法结构重试次数 |
| `RSI_SHADOW_STALE_MS` | `300000` | running 报告判中断阈值 |
| `RSI_SHADOW_MAX_CONCURRENCY` | `1` | 影子回归并发上限 |
| `RSI_SHADOW_BUDGET_MS` | `60000` | 单次回归预算 |
| `RSI_DUAL_SIGN_ENABLED` | `true` | 高风险双签开关（不可绕过审批语义） |
| `RSI_SAMPLE_MAX` / `RSI_ATTRIBUTION_MAX` / `RSI_PROPOSAL_MAX` / `RSI_REPORT_MAX` | `2000/2000/500/500` | 容量上限 |
| `RSI_AUDIT_EXPORT_MAX` | `20000` | 审计导出上限 |
| `RSI_ROLE_MAP` | 空 | 显式角色映射，如 `u3:engineer\|viewer` |

门槛可在页面通过 `PATCH /rsi/config`（admin）在线调整，每次修改写入审计（含旧值与新值）。

## 5. 离线模式说明

- **无模型密钥**时：规则命中的样本正常归因；未命中样本保持 `pending`，批次响应 `offline=true`。
- **模板模式影子回归**：`offline=true`，增益来自「策略叠加模拟」的确定性文本变化，仅用于验证闭环链路可走通；**不代表真实质量提升**。
- 五项受保护指标中 `tool_success` 在模板模式记 `applicable=false`（不按 0 分处理），报告 `notes` 携带 `TOOL_METRIC_DEGRADED`。
- 前端在报告与概览处显示「离线模式」标注，样本不足时不渲染趋势结论。

## 6. 演示步骤（干净环境可复现）

```bash
# 1) 启动后端（演示账号 demo@sciencex.cn / 123456）
cd backend && npm start

# 2) 登录并取令牌
export TOKEN=$(curl -s -X POST http://localhost:8787/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"demo@sciencex.cn","password":"123456"}' \
  | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).data.token))")

# 3) 健康检查与概览
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8787/api/v1/rsi/overview | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).data.kpi))"

# 4) 一键生成演示链路（样本 → 归因 → 提案 → 回归 → 发布）
cd backend && npm run rsi:seed

# 5) 打开前端质量中心「自进化闭环」页签
#    http://localhost:5173/quality?tab=evolution
```

完整手工演示顺序：

1. **质量中心 → 运行记录**：运行一次模板评测并「设为基线」（影子回归的前置）。
2. **自进化闭环 → 失败样本采集**：来源选「评测用例」，填运行 ID、用例 ID（如 `citation`）、问题与实际结果，勾选 `citation_missing`。
3. **失败归因 → 归因未处理样本**：规则命中后显示根因与置信度；可点「改判」验证原结论保留。
4. **优化提案 → 创建提案**：选择归因与目标 `prompt.document.citation_rule`，填写新值 → 详情页「提交评审」。
5. **影子回归**：发起后 1.5s 轮询，完成后展示逐用例对比、五项受保护指标、离线标注与结论。
6. **验收门槛**：增益 / 受保护指标 / 红线三项通过才允许审批。
7. **审批**：换 `approver@sciencex.cn` 登录批准（创建人自审会被 403 拒绝）。
8. **发布写回**：生成新策略版本 v2 与前后快照，执行发布冒烟；异常可回滚。
9. **审计流水**：按动作筛选或导出 CSV；尝试删除审计将恒返回 403 并留痕。

## 7. 测试与门禁

```bash
cd backend && npm test          # 既有 6 个测试文件 + RSI 6 个测试文件
cd backend && npm run coverage  # 覆盖率门槛
cd frontend && npm run typecheck && npm run build
```

RSI 测试文件：

- `rsi.contract.test.js`：29 个接口契约注册、入参不被清空、审计拒删
- `rsi.attribution.test.js`：规则优先、无模型降级、证据定位、低置信度、不可提案类别
- `rsi.proposal.test.js`：单变量、白名单、原值过期、风险覆盖、冲突、非法迁移、幂等、违规对象
- `rsi.shadow.test.js`：方向阈值、同尺度、红线一票否决、中断恢复、增益精度、不写 `evalRuns`
- `rsi.release.test.js`：三门槛、双签、自审禁止、写回失败、回滚快照缺失、审计阻断
- `rsi.audit.test.js`：只追加、4 维过滤、导出上限、结构化字段