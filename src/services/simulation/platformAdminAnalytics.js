const mongoose = require('mongoose');
const User = require('../../models/User');
const Client = require('../../models/Client');
const Sale = require('../../models/Sale');
const { getUsageSummary, getUsageByUserDetail } = require('./aiUsageAnalytics');

function monthToDateRangeSp() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const from = `${y}-${m}-01`;
  const to = parts.find((p) => p.type === 'day')
    ? `${y}-${m}-${parts.find((p) => p.type === 'day').value}`
    : from;
  return { from, to };
}

function tenantPublic(user) {
  if (!user) return null;
  return {
    id: String(user._id),
    name: user.name || '',
    email: user.email || '',
    clinic: user.clinic || '',
    phone: user.phone || '',
    accountType: user.accountType || 'official',
    subscriptionStatus: user.subscriptionStatus || '',
    planTier: user.planTier || '',
    stripeCustomerId: user.stripeCustomerId || null,
    stripeSubscriptionId: user.stripeSubscriptionId || null,
    trialEndsAt: user.trialEndsAt || null,
    currentPeriodEnd: user.currentPeriodEnd || null,
    cancelAtPeriodEnd: Boolean(user.cancelAtPeriodEnd),
    simulationCreditsRemaining: user.simulationCreditsRemaining ?? 0,
    previewCreditsRemaining: user.previewCreditsRemaining ?? 0,
    simulationMonthlyQuota: user.simulationMonthlyQuota ?? 0,
    previewMonthlyQuota: user.previewMonthlyQuota ?? 0,
    partnerTestExpiresAt: user.partnerTestExpiresAt || null,
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
  };
}

async function getOverview({ from, to } = {}) {
  const range =
    from && to
      ? { from: String(from), to: String(to) }
      : monthToDateRangeSp();

  const [
    totalUsers,
    officialUsers,
    partnerUsers,
    byStatus,
    byPlan,
    aiPeriod,
  ] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({ accountType: 'official' }),
    User.countDocuments({ accountType: 'partner_test' }),
    User.aggregate([
      {
        $group: {
          _id: {
            $cond: [
              { $or: [{ $eq: ['$subscriptionStatus', ''] }, { $eq: ['$subscriptionStatus', null] }] },
              'none',
              '$subscriptionStatus',
            ],
          },
          count: { $sum: 1 },
        },
      },
    ]),
    User.aggregate([
      {
        $group: {
          _id: {
            $cond: [
              { $or: [{ $eq: ['$planTier', ''] }, { $eq: ['$planTier', null] }] },
              'none',
              '$planTier',
            ],
          },
          count: { $sum: 1 },
        },
      },
    ]),
    getUsageSummary({ from: range.from, to: range.to }),
  ]);

  const statusMap = Object.fromEntries(byStatus.map((r) => [r._id, r.count]));
  const planMap = Object.fromEntries(byPlan.map((r) => [r._id, r.count]));

  const active =
    (statusMap.active || 0) + (statusMap.trialing || 0);

  return {
    users: {
      total: totalUsers,
      official: officialUsers,
      partnerTest: partnerUsers,
      bySubscriptionStatus: statusMap,
      byPlanTier: planMap,
      payingLike: active,
      pastDue: statusMap.past_due || 0,
      canceled: (statusMap.canceled || 0) + (statusMap.cancelled || 0),
      unpaid: statusMap.unpaid || 0,
    },
    aiUsage: {
      period: { from: range.from, to: range.to },
      totalCostUsd: aiPeriod.totals?.totalCostUsd ?? 0,
      totalCostBrl: aiPeriod.totals?.totalCostBrl ?? 0,
      imageCostUsd: aiPeriod.totals?.imageCostUsd ?? 0,
      imageCostBrl: aiPeriod.totals?.imageCostBrl ?? 0,
      textCostUsd: aiPeriod.totals?.textCostUsd ?? 0,
      textCostBrl: aiPeriod.totals?.textCostBrl ?? 0,
      generations: aiPeriod.totals?.generations ?? 0,
      textGenerations: aiPeriod.totals?.textGenerations ?? 0,
      promptTokens: aiPeriod.totals?.promptTokens ?? 0,
      outputTokens: aiPeriod.totals?.outputTokens ?? 0,
      textPromptTokens: aiPeriod.totals?.textPromptTokens ?? 0,
      textOutputTokens: aiPeriod.totals?.textOutputTokens ?? 0,
      activeUsers: aiPeriod.activeUsers ?? 0,
    },
    // compat
    aiUsageMtd: {
      period: { from: range.from, to: range.to },
      totalCostUsd: aiPeriod.totals?.totalCostUsd ?? 0,
      totalCostBrl: aiPeriod.totals?.totalCostBrl ?? 0,
      generations: aiPeriod.totals?.generations ?? 0,
      activeUsers: aiPeriod.activeUsers ?? 0,
    },
  };
}

async function listTenants({
  q,
  page = 1,
  limit = 25,
  accountType,
  subscriptionStatus,
  planTier,
} = {}) {
  const filter = {};
  if (accountType === 'official' || accountType === 'partner_test') {
    filter.accountType = accountType;
  }
  if (subscriptionStatus) {
    if (subscriptionStatus === 'none') {
      filter.$or = [{ subscriptionStatus: '' }, { subscriptionStatus: null }];
    } else {
      filter.subscriptionStatus = String(subscriptionStatus);
    }
  }
  if (planTier) {
    if (planTier === 'none') {
      filter.$or = [...(filter.$or || []), { planTier: '' }, { planTier: null }];
    } else {
      filter.planTier = String(planTier);
    }
  }
  const search = String(q || '').trim();
  if (search) {
    const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$and = [
      ...(filter.$and || []),
      {
        $or: [{ clinic: re }, { email: re }, { name: re }, { phone: re }],
      },
    ];
  }

  const pg = Math.max(Number(page) || 1, 1);
  const lim = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const skip = (pg - 1) * lim;

  const [items, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(lim)
      .select(
        'name email clinic phone accountType subscriptionStatus planTier stripeCustomerId stripeSubscriptionId trialEndsAt currentPeriodEnd cancelAtPeriodEnd simulationCreditsRemaining previewCreditsRemaining simulationMonthlyQuota previewMonthlyQuota partnerTestExpiresAt createdAt updatedAt',
      )
      .lean(),
    User.countDocuments(filter),
  ]);

  return {
    page: pg,
    limit: lim,
    total,
    items: items.map(tenantPublic),
  };
}

async function getTenantDetail(userId) {
  if (!mongoose.isValidObjectId(userId)) {
    return { error: 'userId inválido', status: 400 };
  }

  const user = await User.findById(userId)
    .select(
      'name email clinic phone accountType subscriptionStatus planTier stripeCustomerId stripeSubscriptionId trialEndsAt currentPeriodEnd cancelAtPeriodEnd simulationCreditsRemaining previewCreditsRemaining simulationMonthlyQuota previewMonthlyQuota partnerTestExpiresAt createdAt updatedAt',
    )
    .lean();

  if (!user) {
    return { error: 'Tenant não encontrado', status: 404 };
  }

  const uid = user._id;
  const [clientCount, salesAgg, aiDetail] = await Promise.all([
    Client.countDocuments({ userId: uid }),
    Sale.aggregate([
      { $match: { userId: uid } },
      {
        $group: {
          _id: null,
          salesCount: { $sum: 1 },
          totalValue: { $sum: '$totalValue' },
          netValue: { $sum: '$netValue' },
        },
      },
    ]),
    getUsageByUserDetail(String(uid), { limit: 10 }),
  ]);

  const sales = salesAgg[0] || { salesCount: 0, totalValue: 0, netValue: 0 };

  return {
    tenant: tenantPublic(user),
    metrics: {
      clientCount,
      salesCount: sales.salesCount,
      salesTotalValue: Math.round(Number(sales.totalValue || 0) * 100) / 100,
      salesNetValue: Math.round(Number(sales.netValue || 0) * 100) / 100,
    },
    aiUsage: aiDetail.error
      ? null
      : {
          summary: aiDetail.summary,
          recentGenerations: aiDetail.recentGenerations,
        },
  };
}

module.exports = {
  getOverview,
  listTenants,
  getTenantDetail,
  tenantPublic,
  monthToDateRangeSp,
};
