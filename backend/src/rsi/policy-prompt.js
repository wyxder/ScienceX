/**
 * RSI 策略回流：把已生效的全局策略与用户级个性化补丁组装为系统提示词附加段。
 * 只有与基线默认值不同的补丁才会注入，避免基线默认值影响线上行为；
 * 无激活策略或读取失败时返回空字符串，绝不阻断主链路。
 */
const strategySpace = require('./strategy-space');
const personalization = require('./personalization-composer');

const MAX_RULE_LENGTH = 500;

function buildPolicyPrompt(userId, scene = 'workbench') {
  const lines = [];
  try {
    if (strategySpace.getActiveVersion()) {
      for (const target of strategySpace.TARGETS) {
        if (target.patch_type !== 'prompt' || target.scene !== scene) continue;
        const value = strategySpace.currentValue(target.key);
        if (value === undefined || value === null) continue;
        const text = String(value).trim();
        // 基线默认值不注入，只有 RSI 发布过的新策略才影响线上提示词
        if (!text || text === String(target.default_value)) continue;
        lines.push(`- ${target.label}：${text.slice(0, MAX_RULE_LENGTH)}`);
      }
    }
  } catch { /* 策略读取失败不影响对话 */ }

  try {
    const version = personalization.activeVersion(userId);
    const suffix = version?.prompt_patch?.system_suffix;
    const scenes = version?.scope?.scenes || [];
    if (suffix && (!scenes.length || scenes.includes(scene))) {
      lines.push(`【用户级个性化策略】\n${String(suffix).slice(0, 8000)}`);
    }
  } catch { /* 个性化读取失败不影响对话 */ }

  if (!lines.length) return '';
  return `【RSI 已生效策略（请严格遵守）】\n${lines.join('\n')}`;
}

module.exports = { buildPolicyPrompt };