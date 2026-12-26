/**
 * RSI V2 数据访问边界：用户级数据默认只有本人与管理员可见。
 * 角色判定集中在 roles.js，路由层与服务层共用同一口径。
 */
const { resolveRoles } = require('./roles');
const { rsiError } = require('./errors');

function isAdmin(actor) {
  return Boolean(actor && resolveRoles(actor).includes('admin'));
}

function assertSelfOrAdmin(actor, userId) {
  const target = String(userId || '').trim();
  if (!target) throw rsiError('PATCH_SCHEMA_INVALID', { field: 'user_id' });
  if (actor && actor.id === target) return;
  if (isAdmin(actor)) return;
  throw rsiError('ROLE_FORBIDDEN', { user_id: target });
}

function assertActor(actor) {
  if (!actor || !actor.id) throw rsiError('ROLE_FORBIDDEN');
  return actor.id;
}

module.exports = { isAdmin, assertSelfOrAdmin, assertActor };