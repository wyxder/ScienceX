/**
 * 统一响应结构 —— 遵循 TSD §5.2
 * { code, message, data, request_id, timestamp }
 */
let reqCounter = 0;

function genRequestId() {
  reqCounter += 1;
  return `req_${Date.now().toString(36)}_${reqCounter.toString(36)}`;
}

function responseRequestId(res) {
  const existing = res.getHeader?.('X-Request-Id');
  if (existing) return String(existing);
  const id = genRequestId();
  res.setHeader?.('X-Request-Id', id);
  return id;
}

// Express 4 does not forward rejected async handlers to the error middleware.
function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function ok(res, data = {}, message = 'ok') {
  res.json({
    code: 0,
    message,
    data,
    request_id: responseRequestId(res),
    timestamp: new Date().toISOString(),
  });
}

/**
 * 业务失败：HTTP 状态码与业务 code 遵循 TSD §6.1 错误码体系
 * 400xx 客户端 / 401xx 认证 / 403xx 配额 / 500xx 服务端 / 600xx AI / 700xx 外部服务
 */
function fail(res, httpStatus, code, message, details) {
  res.status(httpStatus).json({
    code,
    message,
    data: details ? { details } : {},
    request_id: responseRequestId(res),
    timestamp: new Date().toISOString(),
  });
}

const errors = {
  param: (res, msg = '参数校验失败') => fail(res, 400, 40011, msg),
  notFound: (res, msg = '资源不存在') => fail(res, 404, 40003, msg),
  forbidden: (res, msg = '无权限访问该资源') => fail(res, 403, 40009, msg),
  unauthorized: (res, msg = 'Token 已失效，请重新登录') => fail(res, 401, 40101, msg),
  quota: (res, msg = '配额不足，请升级套餐') => fail(res, 403, 40301, msg),
  modelTimeout: (res, msg = '模型请求超时') => fail(res, 504, 60001, msg),
  // 统一服务端错误出口：调用方只传面向用户的通用文案，内部堆栈由日志记录，避免错误细节外泄。
  server: (res, msg = '服务内部错误，请稍后重试') => fail(res, 500, 50001, msg),
};

module.exports = { ok, fail, errors, genRequestId, asyncHandler };
