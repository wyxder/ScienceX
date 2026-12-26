/**
 * C · ARSE 技能注册表：版本、发布、回滚、淘汰、检索与使用统计。
 */
const crypto = require('node:crypto');
const store = require('../lib/store');
const audit = require('./audit');
const governor = require('./skill-governor');
const { rsiError } = require('./errors');

function findSkill(skillId) {
  const skill = store.rsiSkills.find((item) => item.id === skillId);
  if (!skill) throw rsiError('LINK_NOT_FOUND', { skill_id: skillId });
  return skill;
}

function versionsOf(skillId) {
  return store.rsiSkillVersions
    .filter((item) => item.skill_id === skillId)
    .sort((a, b) => b.version - a.version);
}

function publish(skillId, payload = {}, actor = {}) {
  const skill = findSkill(skillId);
  governor.assertPublishable(skill, actor);
  const versions = versionsOf(skillId);
  const pending = versions.filter((item) => item.status === 'pending').sort((a, b) => b.version - a.version)[0]
    || versions[0];
  if (!pending) throw rsiError('LINK_NOT_FOUND', { skill_id: skillId, reason: 'no_version' });
  const now = new Date().toISOString();
  for (const version of versions) {
    if (version.status === 'active') {
      version.status = 'rolled_back';
      version.effective_to = now;
    }
  }
  pending.status = 'active';
  pending.approved_by = [...new Set([...(pending.approved_by || []), actor.id || 'unknown'])];
  pending.effective_from = now;
  skill.status = 'active';
  skill.active_version = pending.version;
  skill.updated_at = now;
  audit.appendOrAbort({
    action: 'skill_publish',
    resource_type: 'skill',
    resource_id: skill.id,
    actor_id: actor.id || null,
    prev_state: 'validated',
    next_state: 'active',
    reason: String(payload.reason || '').slice(0, 500),
    detail: { version: pending.version, approved_by: pending.approved_by },
  });
  return { skill, version: pending };
}

function rollback(skillId, payload = {}, actor = {}) {
  const skill = findSkill(skillId);
  const versions = versionsOf(skillId);
  const targetVersionNo = Number(payload.to_version) || versions.find((item) => item.status === 'rolled_back')?.version;
  const target = versions.find((item) => item.version === targetVersionNo);
  if (!target) throw rsiError('ROLLBACK_TARGET_MISSING', { skill_id: skillId, to_version: payload.to_version || null });
  const now = new Date().toISOString();
  for (const version of versions) {
    if (version.status === 'active') {
      version.status = 'rolled_back';
      version.effective_to = now;
    }
  }
  target.status = 'active';
  target.effective_from = now;
  target.effective_to = null;
  skill.status = 'active';
  skill.active_version = target.version;
  skill.updated_at = now;
  audit.appendOrAbort({
    action: 'skill_rollback',
    resource_type: 'skill',
    resource_id: skill.id,
    actor_id: actor.id || null,
    prev_state: 'active',
    next_state: `v${target.version}`,
    reason: String(payload.reason || '').slice(0, 500),
    detail: { to_version: target.version, within_minutes: 1 },
  });
  return { skill, version: target };
}

function deprecate(skillId, payload = {}, actor = {}) {
  const skill = findSkill(skillId);
  if (skill.status === 'deprecated') return { skill, duplicated: true };
  const before = skill.status;
  skill.status = 'deprecated';
  skill.updated_at = new Date().toISOString();
  audit.appendOrAbort({
    action: 'skill_deprecate',
    resource_type: 'skill',
    resource_id: skill.id,
    actor_id: actor.id || null,
    prev_state: before,
    next_state: 'deprecated',
    reason: String(payload.reason || '').slice(0, 500),
  });
  return { skill };
}

function list(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 20));
  let items = [...store.rsiSkills];
  if (query.namespace) items = items.filter((item) => item.namespace === query.namespace);
  if (query.level) items = items.filter((item) => item.level === query.level);
  if (query.status) items = items.filter((item) => item.status === query.status);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    page_size: pageSize,
  };
}

function get(skillId) {
  const skill = findSkill(skillId);
  return { skill, versions: versionsOf(skillId), usages: store.rsiSkillUsages.filter((item) => item.skill_id === skillId) };
}

function search(query = {}) {
  const limit = Math.min(20, Math.max(1, Number(query.limit) || 5));
  const text = String(query.query || query.q || '').toLowerCase();
  const scene = query.scene;
  const items = store.rsiSkills
    .filter((item) => item.status === 'active')
    .filter((item) => !scene || (item.applicable_scenes || []).includes(scene))
    .map((item) => {
      const haystack = `${item.name} ${item.description}`.toLowerCase();
      const relevance = !text ? 1 : text.split(/\s+/).filter(Boolean).filter((token) => haystack.includes(token)).length / text.split(/\s+/).filter(Boolean).length;
      const usages = store.rsiSkillUsages.filter((usage) => usage.skill_id === item.id);
      const successRate = usages.length ? usages.filter((usage) => usage.success).length / usages.length : 0.85;
      return { skill: item, relevance, success_rate: Number(successRate.toFixed(3)), score: Number((relevance * 0.7 + successRate * 0.3).toFixed(3)) };
    })
    .filter((item) => item.relevance > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return { items, total: items.length };
}

function recordUsage(input = {}, actor = {}) {
  const skill = findSkill(String(input.skill_id || ''));
  governor.assertInvokable(skill);
  const usage = {
    id: store.id('rsku'),
    skill_id: skill.id,
    skill_version: Number(input.skill_version) || skill.active_version || 1,
    task_id: String(input.task_id || '').trim() || null,
    user_id: String(input.user_id || actor.id || '').trim() || null,
    success: Boolean(input.success),
    duration_ms: Number.isFinite(input.duration_ms) ? Math.max(0, Number(input.duration_ms)) : null,
    user_edit_distance: Number.isFinite(input.user_edit_distance) ? Math.max(0, Number(input.user_edit_distance)) : null,
    feedback: input.feedback && typeof input.feedback === 'object' ? input.feedback : {},
    created_at: new Date().toISOString(),
  };
  store.rsiSkillUsages.unshift(usage);
  skill.last_used_at = usage.created_at;
  audit.appendOrAbort({
    action: 'skill_invoke',
    resource_type: 'skill',
    resource_id: skill.id,
    actor_id: actor.id || null,
    next_state: usage.success ? 'success' : 'failed',
    detail: { task_id: usage.task_id, version: usage.skill_version, duration_ms: usage.duration_ms },
  });
  return { usage };
}

function usageStats(query = {}) {
  const usages = query.skill_id
    ? store.rsiSkillUsages.filter((item) => item.skill_id === query.skill_id)
    : [...store.rsiSkillUsages];
  const bySkill = new Map();
  for (const usage of usages) {
    if (!bySkill.has(usage.skill_id)) bySkill.set(usage.skill_id, []);
    bySkill.get(usage.skill_id).push(usage);
  }
  const perSkill = [...bySkill.entries()].map(([skillId, rows]) => ({
    skill_id: skillId,
    skill_name: store.rsiSkills.find((item) => item.id === skillId)?.name || null,
    usages: rows.length,
    success_rate: Number((rows.filter((row) => row.success).length / rows.length).toFixed(3)),
    avg_duration_ms: Math.round(rows.filter((row) => row.duration_ms !== null).reduce((sum, row) => sum + row.duration_ms, 0) / Math.max(1, rows.filter((row) => row.duration_ms !== null).length)),
    avg_edit_distance: Number((rows.filter((row) => row.user_edit_distance !== null).reduce((sum, row) => sum + row.user_edit_distance, 0) / Math.max(1, rows.filter((row) => row.user_edit_distance !== null).length)).toFixed(2)),
    task_count: new Set(rows.map((row) => row.task_id).filter(Boolean)).size,
  }));
  const usedSkills = perSkill.length;
  const reusedSkills = perSkill.filter((item) => item.task_count >= 2).length;
  return {
    total_usages: usages.length,
    used_skills: usedSkills,
    reuse_rate: usedSkills ? Number((reusedSkills / usedSkills).toFixed(3)) : 0,
    overall_success_rate: usages.length ? Number((usages.filter((row) => row.success).length / usages.length).toFixed(3)) : 0,
    per_skill: perSkill,
  };
}

function digestOfContent(content) {
  return `sha256:${crypto.createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 32)}`;
}

module.exports = {
  publish, rollback, deprecate, list, get, search, recordUsage, usageStats, versionsOf, digestOfContent,
};