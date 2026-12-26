/**
 * RSI V2 · A → B → C 三层递进路由（A1–A10 / B1–B12 / C1–C14，共 36 个接口）。
 * 全部复用既有 auth / requireRole / rateLimit 与统一响应信封。
 */
const router = require('../lib/router').createRouter();
const { auth } = require('./account');
const { ok } = require('../lib/respond');
const { rateLimit } = require('../lib/rate-limit');
const { handleRouteError } = require('../rsi/errors');
const { requireRole, resolveRoles } = require('../rsi/roles');
const { assertSelfOrAdmin } = require('../rsi/access');
const feedback = require('../rsi/feedback-collector');
const memoryStore = require('../rsi/memory-store');
const profileBuilder = require('../rsi/profile-builder');
const composer = require('../rsi/personalization-composer');
const personalEval = require('../rsi/personal-eval');
const preferenceBuilder = require('../rsi/preference-builder');
const preferenceGovernor = require('../rsi/preference-governor');
const rewardTrainer = require('../rsi/reward-trainer');
const adapterRegistry = require('../rsi/adapter-registry');
const experimentRouter = require('../rsi/experiment-router');
const trajectoryCollector = require('../rsi/trajectory-collector');
const reflectionEngine = require('../rsi/reflection-engine');
const skillExtractor = require('../rsi/skill-extractor');
const skillValidator = require('../rsi/skill-validator');
const skillRegistry = require('../rsi/skill-registry');
const skillRouter = require('../rsi/skill-router');
const skillGovernor = require('../rsi/skill-governor');

/* ===================== A · MAPL ===================== */

router.post('/rsi/feedback/signals', auth,
  rateLimit({ scope: 'rsi-feedback', windowMs: 60000, max: 60 }), (req, res) => {
    try {
      const result = feedback.collect(req.body, req.user);
      ok(res, result, result.duplicated ? '反馈已存在（幂等返回）' : '反馈已采集');
    } catch (error) {
      handleRouteError(res, error);
    }
  });

router.get('/rsi/users/:id/profile', auth, (req, res) => {
  try {
    ok(res, profileBuilder.get(req.params.id, req.user));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.patch('/rsi/users/:id/profile', auth, (req, res) => {
  try {
    ok(res, profileBuilder.patch(req.params.id, req.body, req.user), '画像已更新');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/users/:id/memories', auth, (req, res) => {
  try {
    assertSelfOrAdmin(req.user, req.params.id);
    ok(res, memoryStore.list({ ...req.query, user_id: req.params.id }));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/users/:id/memories', auth, (req, res) => {
  try {
    const result = memoryStore.add({ ...req.body, user_id: req.params.id }, req.user);
    ok(res, result, result.conflict ? '记忆已写入（存在冲突，已按权重裁决）' : '记忆已写入');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.patch('/rsi/memories/:id', auth, (req, res) => {
  try {
    ok(res, memoryStore.update(req.params.id, req.body, req.user), '记忆已更新');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.delete('/rsi/memories/:id', auth, (req, res) => {
  try {
    ok(res, memoryStore.remove(req.params.id, req.user), '记忆已删除（软删）');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/users/:id/personalization/preview', auth, (req, res) => {
  try {
    ok(res, composer.preview(req.params.id, req.body, req.user));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/users/:id/personalization/versions', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, composer.publishVersion(req.params.id, req.body, req.user), '个性化版本已发布');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/personalization/versions/:id/rollback', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, composer.rollbackVersion(req.params.id, req.body, req.user), '个性化版本已回滚');
  } catch (error) {
    handleRouteError(res, error);
  }
});

/* ===================== B · PLRM ===================== */

router.post('/rsi/preference-pairs', auth, (req, res) => {
  try {
    const result = req.body.signal_id
      ? preferenceBuilder.createFromFeedback(req.body.signal_id, req.user)
      : preferenceBuilder.create(req.body, req.user);
    ok(res, result, '偏好对已创建');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/preference-pairs', auth, (req, res) => {
  try {
    const query = { ...req.query };
    if (!resolveRoles(req.user).includes('admin')) query.user_id = req.user.id;
    ok(res, preferenceBuilder.list(query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/preference-pairs/:id/withdraw', auth, (req, res) => {
  try {
    ok(res, preferenceBuilder.withdraw(req.params.id, req.body.reason, req.user), '偏好对已撤回');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/reward-models/train', auth, requireRole('admin'),
  rateLimit({ scope: 'rsi-reward-train', windowMs: 60000, max: 3 }), (req, res) => {
    try {
      ok(res, rewardTrainer.train(req.body, req.user), '奖励模型训练完成（离线模拟）');
    } catch (error) {
      handleRouteError(res, error);
    }
  });

router.get('/rsi/reward-models', auth, (req, res) => {
  try {
    ok(res, rewardTrainer.list(req.query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/reward-models/:id', auth, (req, res) => {
  try {
    ok(res, rewardTrainer.get(req.params.id));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/adapters', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, adapterRegistry.register(req.body, req.user), 'Adapter 已注册');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/adapters', auth, (req, res) => {
  try {
    ok(res, adapterRegistry.list(req.query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/adapters/:id/gray', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, adapterRegistry.gray(req.params.id, req.body.rollout_ratio, req.user), 'Adapter 灰度比例已更新');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/adapters/:id/rollback', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, adapterRegistry.rollback(req.params.id, req.body, req.user), 'Adapter 已回滚');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/experiments', auth, requireRole('engineer'), (req, res) => {
  try {
    ok(res, experimentRouter.create(req.body, req.user), '个性化实验已创建并完成显著性判定');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/experiments/:id', auth, (req, res) => {
  try {
    ok(res, experimentRouter.get(req.params.id));
  } catch (error) {
    handleRouteError(res, error);
  }
});

/* ===================== C · ARSE ===================== */

router.post('/rsi/trajectories', auth, (req, res) => {
  try {
    ok(res, trajectoryCollector.collect(req.body, req.user), '任务轨迹已采集');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/trajectories', auth, (req, res) => {
  try {
    const query = { ...req.query };
    if (!resolveRoles(req.user).includes('admin')) query.user_id = req.user.id;
    ok(res, trajectoryCollector.list(query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/trajectories/:id', auth, (req, res) => {
  try {
    const trajectory = trajectoryCollector.get(req.params.id);
    if (!resolveRoles(req.user).includes('admin') && trajectory.user_id !== req.user.id) {
      return require('../rsi/errors').reject(res, 'ROLE_FORBIDDEN');
    }
    ok(res, trajectory);
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/trajectories/:id/reflect', auth, requireRole('engineer'), (req, res) => {
  try {
    ok(res, reflectionEngine.reflect(req.params.id, req.user), '轨迹反思已完成');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/skills/draft', auth, requireRole('engineer'), (req, res) => {
  try {
    ok(res, skillExtractor.draft(req.body, req.user), '技能草案已生成');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/skills', auth, (req, res) => {
  try {
    ok(res, skillRegistry.list(req.query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/skills/search', auth, (req, res) => {
  try {
    ok(res, skillRouter.route({ task: req.query.q || req.query.query, scene: req.query.scene, limit: req.query.limit }));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/skills/:id', auth, (req, res) => {
  try {
    ok(res, skillRegistry.get(req.params.id));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/skills/:id/validate', auth, requireRole('engineer'), (req, res) => {
  try {
    const result = skillValidator.validate(req.params.id, req.user);
    ok(res, result, result.report.passed ? '技能验证通过' : '技能验证未通过');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/skills/:id/publish', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, skillRegistry.publish(req.params.id, req.body, req.user), '技能已发布');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/skills/:id/rollback', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, skillRegistry.rollback(req.params.id, req.body, req.user), '技能已回滚');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/skills/:id/deprecate', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, skillRegistry.deprecate(req.params.id, req.body, req.user), '技能已淘汰');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/skill-usages', auth, (req, res) => {
  try {
    ok(res, skillRegistry.recordUsage(req.body, req.user), '技能使用记录已上报');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/skill-usages/stats', auth, (req, res) => {
  try {
    ok(res, skillRegistry.usageStats(req.query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

module.exports = { router };