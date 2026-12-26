/**
 * RSI 业务原因码与统一失败出口。
 * 响应统一把原因码放在 data.details.reason_code，便于前端提示与契约测试断言。
 */
const { fail } = require('../lib/respond');

const REASONS = Object.freeze({
  // 409 / 40901：乐观锁与非法状态迁移
  PROPOSAL_STATE_CONFLICT: { http: 409, code: 40901, message: '提案状态已变更，请刷新后重试' },
  RELEASE_STATE_CONFLICT: { http: 409, code: 40901, message: '发布状态冲突：该提案已完成发布或回滚' },

  // 409 / 40902：业务前置条件不满足
  DUAL_SIGN_REQUIRED: { http: 409, code: 40902, message: '高风险提案需要两名不同审批人确认后才能发布' },
  GAIN_BELOW_THRESHOLD: { http: 409, code: 40902, message: '影子回归增益未达到发布门槛' },
  GUARD_EXCEEDED: { http: 409, code: 40902, message: '受保护指标降幅超过容忍带' },
  REDLINE_FAILED: { http: 409, code: 40902, message: '红线用例存在失败，禁止发布' },
  BASELINE_MISSING: { http: 409, code: 40902, message: '缺少可用基线，无法发起影子回归' },
  BASELINE_INCOMPATIBLE: { http: 409, code: 40902, message: '基线与候选不在同一尺度，结论强制为无法判定' },
  ROLLBACK_TARGET_MISSING: { http: 409, code: 40902, message: '回滚目标快照缺失，需人工介入' },

  // 400 / 40011：请求与业务校验
  EVIDENCE_NOT_FOUND: { http: 400, code: 40011, message: '证据片段无法在样本原文中定位' },
  ATTRIBUTION_LOW_CONFIDENCE: { http: 400, code: 40011, message: '归因置信度低于门槛，需人工确认后才能提案' },
  ATTRIBUTION_NOT_PROPOSABLE: { http: 400, code: 40011, message: '该归因类别不支持自动提案，请转人工处理' },
  TARGET_NOT_IN_SPACE: { http: 400, code: 40011, message: '目标对象不在策略空间白名单内' },
  TARGET_VALUE_STALE: { http: 400, code: 40011, message: '目标当前值已变更，请刷新策略空间后重建提案' },
  MULTI_VARIABLE: { http: 400, code: 40011, message: '单个提案只允许修改一个目标变量' },
  PATCH_SCHEMA_INVALID: { http: 400, code: 40011, message: '补丁内容与目标值类型不匹配' },
  LINK_NOT_FOUND: { http: 400, code: 40011, message: '关联记录不存在，请检查来源标识' },
  INVALID_SCENE: { http: 400, code: 40011, message: '未知场景，已拒绝入库' },
  INVALID_SOURCE: { http: 400, code: 40011, message: '未知失败来源' },
  CONTENT_REQUIRED: { http: 400, code: 40011, message: 'content_level=full 时必须提供 content' },
  REASON_REQUIRED: { http: 400, code: 40011, message: '该操作必须填写理由' },
  INVALID_ACTION: { http: 400, code: 40011, message: '非法的状态迁移动作' },
  POLICY_VIOLATION: { http: 400, code: 40011, message: '提案不得修改评测用例、评分器、红线或模型权重' },
  // V2 三层新增
  TRAINING_DATA_INSUFFICIENT: { http: 409, code: 40902, message: '偏好对数量不足，暂不满足训练门槛' },
  SKILL_VALIDATION_FAILED: { http: 409, code: 40902, message: '技能未通过静态校验或历史回放，禁止发布' },
  SKILL_DEPENDENCY_CYCLE: { http: 400, code: 40011, message: '技能依赖图存在环，无法编排' },
  EXPERIMENT_SAMPLE_TOO_SMALL: { http: 400, code: 40011, message: '在线实验每组样本量必须不少于 200' },
  PERSONALIZATION_NOT_READY: { http: 409, code: 40902, message: '个性化版本尚未通过个人评估，禁止发布' },
  OPT_IN_REQUIRED: { http: 400, code: 40011, message: '发布用户级个性化策略需要用户显式 opt-in' },

  // 403 / 40009：权限与不可变约束
  ROLE_FORBIDDEN: { http: 403, code: 40009, message: '当前角色无权执行该操作' },
  SELF_APPROVAL_FORBIDDEN: { http: 403, code: 40009, message: '不能审批自己创建的提案' },
  AUDIT_IMMUTABLE: { http: 403, code: 40009, message: '审计流水不可删除' },

  // 500/503：可用性
  AUDIT_UNAVAILABLE: { http: 503, code: 50002, message: '审计不可用，操作已中止' },
  PERSIST_DEGRADED: { http: 503, code: 50002, message: '持久化降级，数据可能未落盘' },
  PERSIST_FAILED: { http: 500, code: 50001, message: '写回失败，当前生效版本未变更' },
  SHADOW_BUSY: { http: 429, code: 42901, message: '已有影子回归运行中，请稍后重试' },
});

const REASON_CODES = Object.freeze(Object.keys(REASONS));

function reason(code) {
  const spec = REASONS[code];
  if (!spec) throw new Error(`未知 RSI 原因码: ${code}`);
  return { http: spec.http, code: spec.code, reason_code: code, message: spec.message };
}

/** 直接写统一失败响应。extra 会并入 details。 */
function reject(res, code, extra) {
  const item = reason(code);
  fail(res, item.http, item.code, item.message, { reason_code: code, ...(extra || {}) });
}

/** 构造可被路由层统一处理的业务异常。 */
function rsiError(code, extra) {
  const item = reason(code);
  const error = new Error(item.message);
  error.reasonCode = code;
  error.statusCode = item.http;
  error.businessCode = item.code;
  error.details = { reason_code: code, ...(extra || {}) };
  return error;
}

/** 路由层统一出口：已知 RSI 异常按原因码返回，其余交给全局异常处理。 */
function handleRouteError(res, error) {
  if (error && error.reasonCode) {
    return fail(res, error.statusCode || 500, error.businessCode || 50001, error.message, error.details);
  }
  return fail(res, error?.statusCode || 500, error?.businessCode || 50001, error?.message || '服务内部错误');
}

module.exports = { REASONS, REASON_CODES, reason, reject, rsiError, handleRouteError };