/**
 * C · ARSE 技能治理：发布双签、越权拦截、过期预警的统一判定。
 */
const { rsiError } = require('./errors');

function assertPublishable(skill, actor = {}) {
  if (!skill) throw rsiError('LINK_NOT_FOUND', {});
  if (skill.status !== 'validated') throw rsiError('SKILL_VALIDATION_FAILED', { status: skill.status });
  if (!skill.validation_report?.passed) throw rsiError('SKILL_VALIDATION_FAILED', { reason: 'no_passed_report' });
  if (skill.created_by && skill.created_by === actor.id) throw rsiError('SELF_APPROVAL_FORBIDDEN');
  return true;
}

function assertInvokable(skill) {
  if (!skill) throw rsiError('LINK_NOT_FOUND', {});
  if (skill.status !== 'active') throw rsiError('SKILL_VALIDATION_FAILED', { status: skill.status });
  return true;
}

function summary() {
  const skills = require('../lib/store').rsiSkills;
  return {
    total: skills.length,
    draft: skills.filter((item) => item.status === 'draft').length,
    validated: skills.filter((item) => item.status === 'validated').length,
    active: skills.filter((item) => item.status === 'active').length,
    deprecated: skills.filter((item) => item.status === 'deprecated').length,
    missing_validation: skills.filter((item) => item.status === 'validated' && !item.validation_report?.passed).length,
  };
}

module.exports = { assertPublishable, assertInvokable, summary };