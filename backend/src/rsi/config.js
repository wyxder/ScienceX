/**
 * RSI 闭环集中配置：发布门槛、容忍带、采样、并发与容量上限。
 * 门槛数值只允许出现在本文件，业务模块必须从 getRsiConfig() 读取。
 */
const { getLogger } = require('../lib/logger');

const DEFAULTS = Object.freeze({
  // 发布三门槛
  gain_threshold: 0.03,
  guard_tolerance: 0.02,
  // 归因与影子回归
  confidence_threshold: 0.6,
  direction_threshold: 0.01,
  attribution_batch_max: 200,
  attribution_timeout_ms: 20000,
  attribution_concurrency: 3,
  attribution_retry: 1,
  shadow_stale_ms: 300000,
  shadow_max_concurrency: 1,
  shadow_budget_ms: 60000,
  // 双签与容量
  dual_sign_enabled: true,
  sample_max: 2000,
  attribution_max: 2000,
  proposal_max: 500,
  report_max: 500,
  audit_export_max: 20000,
  audit_page_max: 200,
});

const NUMERIC_KEYS = Object.freeze({
  gain_threshold: { env: 'RSI_GAIN_THRESHOLD', min: 0, max: 1 },
  guard_tolerance: { env: 'RSI_GUARD_TOLERANCE', min: 0, max: 1 },
  confidence_threshold: { env: 'RSI_CONFIDENCE_THRESHOLD', min: 0, max: 1 },
  direction_threshold: { env: 'RSI_DIRECTION_THRESHOLD', min: 0, max: 1 },
  attribution_batch_max: { env: 'RSI_ATTRIBUTION_BATCH_MAX', min: 1, max: 2000 },
  attribution_timeout_ms: { env: 'RSI_ATTRIBUTION_TIMEOUT_MS', min: 1000, max: 300000 },
  attribution_concurrency: { env: 'RSI_ATTRIBUTION_CONCURRENCY', min: 1, max: 8 },
  attribution_retry: { env: 'RSI_ATTRIBUTION_RETRY', min: 0, max: 3 },
  shadow_stale_ms: { env: 'RSI_SHADOW_STALE_MS', min: 1000, max: 86400000 },
  shadow_max_concurrency: { env: 'RSI_SHADOW_MAX_CONCURRENCY', min: 1, max: 4 },
  shadow_budget_ms: { env: 'RSI_SHADOW_BUDGET_MS', min: 1000, max: 600000 },
  sample_max: { env: 'RSI_SAMPLE_MAX', min: 10, max: 20000 },
  attribution_max: { env: 'RSI_ATTRIBUTION_MAX', min: 10, max: 20000 },
  proposal_max: { env: 'RSI_PROPOSAL_MAX', min: 10, max: 5000 },
  report_max: { env: 'RSI_REPORT_MAX', min: 10, max: 5000 },
  audit_export_max: { env: 'RSI_AUDIT_EXPORT_MAX', min: 100, max: 100000 },
  audit_page_max: { env: 'RSI_AUDIT_PAGE_MAX', min: 10, max: 1000 },
});

const RUNTIME_PATCHABLE = new Set(['gain_threshold', 'guard_tolerance', 'direction_threshold', 'dual_sign_enabled']);

// PATCH /rsi/config 的运行时覆盖层（进程内，重启后回到环境变量/默认值）
const runtimeOverrides = {};

function warnInvalid(key, value, reason) {
  try {
    getLogger().warn({ event: 'rsi_config_invalid', key, value, reason }, 'RSI 配置非法，回退默认值');
  } catch {}
}

function parseNumber(envName, fallback, min, max) {
  const raw = process.env[envName];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseFloat(String(raw).trim());
  if (Number.isFinite(parsed) && parsed >= min && parsed <= max) return parsed;
  warnInvalid(envName, raw, `要求 ${min} ~ ${max} 之间的数值`);
  return fallback;
}

function parseBool(envName, fallback) {
  const raw = process.env[envName];
  if (raw === undefined || raw === '') return fallback;
  const str = String(raw).trim().toLowerCase();
  if (str === 'true' || str === '1') return true;
  if (str === 'false' || str === '0') return false;
  warnInvalid(envName, raw, '要求布尔值');
  return fallback;
}

function getRsiConfig() {
  const config = { ...DEFAULTS };
  for (const [key, spec] of Object.entries(NUMERIC_KEYS)) {
    config[key] = parseNumber(spec.env, DEFAULTS[key], spec.min, spec.max);
  }
  config.dual_sign_enabled = parseBool('RSI_DUAL_SIGN_ENABLED', DEFAULTS.dual_sign_enabled);
  return Object.freeze({ ...config, ...runtimeOverrides });
}

/**
 * 运行时修改可调门槛（仅 admin 可调用，由路由层保证）。
 * 返回 [{ key, old_value, new_value }]，由调用方写入审计。
 */
function applyConfigPatch(patch = {}) {
  const before = getRsiConfig();
  const changes = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (!RUNTIME_PATCHABLE.has(key)) {
      warnInvalid(key, value, '该配置项不支持运行时修改');
      continue;
    }
    let normalized = value;
    if (key === 'dual_sign_enabled') {
      if (typeof value !== 'boolean') throw new Error(`配置 ${key} 必须为布尔值`);
    } else {
      normalized = Number(value);
      const spec = NUMERIC_KEYS[key];
      if (!Number.isFinite(normalized) || normalized < spec.min || normalized > spec.max) {
        throw new Error(`配置 ${key} 必须在 ${spec.min} ~ ${spec.max} 之间`);
      }
    }
    if (before[key] === normalized) continue;
    runtimeOverrides[key] = normalized;
    changes.push({ key, old_value: before[key], new_value: normalized });
  }
  return changes;
}

function resetRuntimeOverrides() {
  for (const key of Object.keys(runtimeOverrides)) delete runtimeOverrides[key];
}

module.exports = {
  DEFAULTS,
  getRsiConfig,
  applyConfigPatch,
  resetRuntimeOverrides,
};