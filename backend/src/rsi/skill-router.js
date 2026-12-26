/**
 * C · ARSE 运行时技能路由：检索 Top-K 技能，按依赖图拓扑排序后输出编排计划。
 */
const store = require('../lib/store');
const registry = require('./skill-registry');
const { rsiError } = require('./errors');

function resolveDependencies(skill, visited, stack, plan) {
  if (stack.has(skill.id)) {
    throw rsiError('SKILL_DEPENDENCY_CYCLE', { skill_id: skill.id });
  }
  if (visited.has(skill.id)) return;
  stack.add(skill.id);
  for (const dependencyId of skill.dependencies || []) {
    const dependency = store.rsiSkills.find((item) => item.id === dependencyId);
    if (dependency && dependency.status === 'active') {
      resolveDependencies(dependency, visited, stack, plan);
    }
  }
  stack.delete(skill.id);
  visited.add(skill.id);
  plan.push(skill);
}

function route(input = {}) {
  const search = registry.search({ query: input.task || input.query, scene: input.scene, limit: input.limit || 3 });
  const visited = new Set();
  const planSkills = [];
  for (const item of search.items) {
    resolveDependencies(item.skill, visited, new Set(), planSkills);
  }
  return {
    scene: input.scene || null,
    matched: search.items.length,
    plan: planSkills.map((skill, index) => ({
      order: index + 1,
      skill_id: skill.id,
      name: skill.name,
      version: skill.active_version || 1,
      steps: skill.steps_template,
    })),
    has_cycle: false,
  };
}

module.exports = { route };