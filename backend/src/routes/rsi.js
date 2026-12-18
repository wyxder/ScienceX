/**
 * RSI 自进化评测闭环路由（R1–R29）。
 * 权限全部在服务端判定；查询类接口只读，写操作按角色收口。
 */
const router = require('../lib/router').createRouter();
const { auth } = require('./account');
const { ok, fail } = require('../lib/respond');
const { rateLimit } = require('../lib/rate-limit');
const store = require('../lib/store');
const { handleRouteError, reject } = require('../rsi/errors');
const { requireRole, resolveRoles } = require('../rsi/roles');
const intake = require('../rsi/intake');
const attribution = require('../rsi/attribution');
const strategySpace = require('../rsi/strategy-space');
const proposal = require('../rsi/proposal');
const shadow = require('../rsi/shadow');
const acceptance = require('../rsi/acceptance');
const release = require('../rsi/release');
const audit = require('../rsi/audit');
const overview = require('../rsi/overview');
const { getRsiConfig, applyConfigPatch } = require('../rsi/config');

/* ---------- R1–R4 失败样本 ---------- */
router.post('/rsi/samples', auth, requireRole('engineer'), (req, res) => {
  try {
    const result = intake.collect({ ...req.body, request_id: req.requestId }, req.user);
    ok(res, result, result.duplicated ? '样本已存在（幂等返回）' : '样本已采集');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/samples', auth, (req, res) => {
  try {
    ok(res, intake.listSamples(req.query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/samples/:id', auth, (req, res) => {
  try {
    ok(res, intake.getSample(req.params.id));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/samples/:id/revoke', auth, requireRole('engineer'), (req, res) => {
  try {
    ok(res, intake.revoke(req.params.id, req.body.reason, req.user), '样本已撤销');
  } catch (error) {
    handleRouteError(res, error);
  }
});

/* ---------- R5–R8 归因 ---------- */
router.post('/rsi/attributions/run', auth, requireRole('engineer'),
  rateLimit({ scope: 'rsi-attribution-run', windowMs: 60000, max: 10 }), async (req, res) => {
    try {
      const result = await attribution.runBatch(req.body.sample_ids, req.user, { mode: req.body.mode });
      ok(res, result, '归因已完成');
    } catch (error) {
      handleRouteError(res, error);
    }
  });

router.get('/rsi/attributions', auth, (req, res) => {
  try {
    ok(res, attribution.listAttributions(req.query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/attributions/:id', auth, (req, res) => {
  try {
    ok(res, attribution.getAttribution(req.params.id));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/attributions/:id/override', auth, requireRole('engineer'), (req, res) => {
  try {
    ok(res, attribution.override(req.params.id, req.body, req.user), '归因已改判');
  } catch (error) {
    handleRouteError(res, error);
  }
});

/* ---------- R9–R14 策略空间与提案 ---------- */
router.get('/rsi/strategy-space', auth, (req, res) => {
  try {
    strategySpace.ensureBaseline(req.user.id);
    ok(res, strategySpace.strategySpaceSnapshot());
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/proposals', auth, requireRole('engineer'), (req, res) => {
  try {
    ok(res, proposal.create(req.body, req.user), '提案已创建');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/proposals', auth, (req, res) => {
  try {
    ok(res, proposal.listProposals(req.query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/proposals/:id', auth, (req, res) => {
  try {
    ok(res, proposal.getProposalDetail(req.params.id));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/proposals/:id/submit', auth, requireRole('engineer'), (req, res) => {
  try {
    ok(res, proposal.submit(req.params.id, req.body, req.user), '已提交评审');
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/proposals/:id/approvals', auth, requireRole('approver'), (req, res) => {
  try {
    ok(res, release.approve(req.params.id, req.body, req.user), '审批已记录');
  } catch (error) {
    handleRouteError(res, error);
  }
});

/* ---------- R15–R17 影子回归 ---------- */
router.post('/rsi/proposals/:id/shadow-runs', auth, requireRole('engineer'),
  rateLimit({ scope: 'rsi-shadow-run', windowMs: 60000, max: 5 }), (req, res) => {
    try {
      ok(res, shadow.start(req.params.id, req.body, req.user), '影子回归已受理');
    } catch (error) {
      handleRouteError(res, error);
    }
  });

router.get('/rsi/proposals/:id/shadow-reports', auth, (req, res) => {
  try {
    proposal.findProposal(req.params.id);
    ok(res, { items: shadow.listReportsOfProposal(req.params.id) });
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/shadow-reports/:id', auth, (req, res) => {
  try {
    ok(res, shadow.getReport(req.params.id));
  } catch (error) {
    handleRouteError(res, error);
  }
});

/* ---------- R18–R23 验收 / 发布 / 回滚 ---------- */
router.get('/rsi/proposals/:id/acceptance', auth, (req, res) => {
  try {
    const detail = proposal.getProposalDetail(req.params.id);
    ok(res, detail.acceptance || acceptance.evaluate(null, getRsiConfig()));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.post('/rsi/proposals/:id/publish', auth, requireRole('approver'),
  rateLimit({ scope: 'rsi-publish', windowMs: 60000, max: 5 }), async (req, res) => {
    try {
      const result = await release.publish(req.params.id, req.body, req.user);
      ok(res, result, '策略已发布');
    } catch (error) {
      handleRouteError(res, error);
    }
  });

router.post('/rsi/releases/:id/rollback', auth, requireRole('approver'),
  rateLimit({ scope: 'rsi-rollback', windowMs: 60000, max: 5 }), async (req, res) => {
    try {
      const result = await release.rollback(req.params.id, req.body, req.user);
      ok(res, result, '已回滚到上一稳定版本');
    } catch (error) {
      handleRouteError(res, error);
    }
  });

router.get('/rsi/releases', auth, (req, res) => {
  try {
    ok(res, release.listReleases(req.query));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/policy-versions', auth, (req, res) => {
  try {
    strategySpace.ensureBaseline(req.user.id);
    ok(res, { items: strategySpace.listVersions() });
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/policy-versions/active', auth, (req, res) => {
  try {
    const active = strategySpace.ensureBaseline(req.user.id);
    ok(res, active);
  } catch (error) {
    handleRouteError(res, error);
  }
});

/* ---------- R24–R26 审计 ---------- */
function scopedAuditFilter(req, query = {}) {
  const filter = {
    proposal_id: query.proposal_id,
    actor_id: query.actor_id,
    action: query.action,
    from: query.from,
    to: query.to,
    page: query.page,
    page_size: query.page_size,
  };
  const roles = resolveRoles(req.user);
  if (!roles.includes('admin')) {
    // 非管理员只允许查询自身操作记录；越权时收敛为自身，返回空集而非 403（避免信息泄露探测）
    if (filter.actor_id && filter.actor_id !== req.user.id) filter.actor_id = req.user.id;
    if (filter.proposal_id) {
      const target = store.rsiProposals.find((item) => item.id === filter.proposal_id);
      if (!target) filter.proposal_id = '__none__';
    }
  }
  return filter;
}

router.get('/rsi/audit', auth, (req, res) => {
  try {
    ok(res, audit.query(scopedAuditFilter(req, req.query)));
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/audit/export', auth, (req, res) => {
  try {
    const filter = scopedAuditFilter(req, req.query);
    const format = req.query.format === 'jsonl' ? 'jsonl' : 'csv';
    const { items, truncated, total } = audit.exportEntries(filter);
    res.setHeader('Content-Disposition', `attachment; filename="rsi-audit-${Date.now()}.${format}"`);
    res.setHeader('X-Rsi-Audit-Total', String(total));
    res.setHeader('X-Rsi-Audit-Truncated', String(truncated));
    if (format === 'jsonl') {
      res.type('application/x-ndjson').send(items.map((item) => JSON.stringify(item)).join('\n'));
      return;
    }
    const columns = ['id', 'at', 'action', 'resource_type', 'resource_id', 'proposal_id', 'actor_id', 'prev_state', 'next_state', 'reason'];
    const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = items.map((item) => columns.map((column) => escape(item[column])).join(','));
    res.type('text/csv').send(`\uFEFF${[columns.join(','), ...rows].join('\n')}`);
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.delete('/rsi/audit/:id', auth, requireRole('admin'), (req, res) => {
  try {
    audit.append({
      action: 'audit_delete_attempt',
      resource_type: 'audit',
      resource_id: req.params.id,
      actor_id: req.user.id,
      reason: '尝试删除审计流水（已拒绝）',
    });
  } catch {}
  reject(res, 'AUDIT_IMMUTABLE');
});

/* ---------- R27–R29 概览与配置 ---------- */
router.get('/rsi/overview', auth, (req, res) => {
  try {
    ok(res, overview.getOverview());
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.get('/rsi/config', auth, requireRole('admin'), (req, res) => {
  try {
    ok(res, getRsiConfig());
  } catch (error) {
    handleRouteError(res, error);
  }
});

router.patch('/rsi/config', auth, requireRole('admin'), (req, res) => {
  try {
    let changes;
    try {
      changes = applyConfigPatch(req.body);
    } catch (error) {
      return fail(res, 400, 40011, error.message, { reason_code: 'PATCH_SCHEMA_INVALID' });
    }
    if (changes.length) {
      audit.appendOrAbort({
        action: 'config_update',
        resource_type: 'config',
        resource_id: 'rsi',
        actor_id: req.user.id,
        prev_state: changes.map((item) => `${item.key}=${item.old_value}`).join(','),
        next_state: changes.map((item) => `${item.key}=${item.new_value}`).join(','),
        reason: '修改 RSI 发布门槛配置',
        detail: { changes },
      });
    }
    ok(res, { config: getRsiConfig(), changes }, changes.length ? '配置已更新' : '配置未变化');
  } catch (error) {
    handleRouteError(res, error);
  }
});

module.exports = { router };