/**
 * RSI 角色解析：显式 roles 优先 → 演示账号预置 → RSI_ROLE_MAP → plan 兜底。
 * 不修改既有 plan 语义，也不把角色判定交给前端。
 */
const { reject } = require('./errors');

const ROLE_WHITELIST = Object.freeze(['viewer', 'engineer', 'approver', 'admin']);

// 演示账号预置：u1 供全链路演示；u2 作为高风险双签所需的第二名审批人。
const PRESET_ROLES = Object.freeze({
  u1: Object.freeze(['viewer', 'engineer', 'approver', 'admin']),
  u2: Object.freeze(['viewer', 'approver']),
});

function parseRoleMap(raw) {
  const map = {};
  if (!raw) return map;
  for (const pair of String(raw).split(',')) {
    const [userId, roles] = pair.split(':');
    if (!userId || !roles) continue;
    const list = roles.split('|').map((role) => role.trim()).filter((role) => ROLE_WHITELIST.includes(role));
    if (list.length) map[userId.trim()] = list;
  }
  return map;
}

function resolveRoles(user) {
  if (!user) return [];
  const explicit = Array.isArray(user.roles)
    ? user.roles.filter((role) => ROLE_WHITELIST.includes(role))
    : [];
  if (explicit.length) return [...new Set(explicit)];

  const preset = PRESET_ROLES[user.id];
  if (preset) return [...preset];

  const mapped = parseRoleMap(process.env.RSI_ROLE_MAP)[user.id];
  if (mapped) return [...new Set(mapped)];

  const roles = ['viewer'];
  if (['pro', 'team', 'enterprise'].includes(user.plan)) roles.push('engineer');
  return roles;
}

function hasRole(user, role) {
  if (role === 'viewer') return Boolean(user);
  const roles = resolveRoles(user);
  if (roles.includes('admin')) return true; // admin 继承 approver 全部权限
  return roles.includes(role);
}

/** 服务端强制权限：前端只做入口显隐。 */
function requireRole(...allowed) {
  return (req, res, next) => {
    const pass = allowed.some((role) => hasRole(req.user, role));
    if (!pass) return reject(res, 'ROLE_FORBIDDEN');
    next();
  };
}

module.exports = { ROLE_WHITELIST, PRESET_ROLES, resolveRoles, hasRole, requireRole };