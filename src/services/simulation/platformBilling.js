const { getStripe, isStripeConfigured } = require('./stripeClient');

function moneyFromStripe(amount, currency) {
  const cur = String(currency || 'brl').toLowerCase();
  const zeroDecimal = ['jpy', 'krw', 'clp'].includes(cur);
  const value = zeroDecimal ? Number(amount || 0) : Number(amount || 0) / 100;
  return { amount: Math.round(value * 100) / 100, currency: cur };
}

/** Converte unit_amount + interval em MRR (mensal). */
function toMrr(unitAmount, currency, interval, intervalCount = 1) {
  const { amount } = moneyFromStripe(unitAmount, currency);
  const count = Math.max(Number(intervalCount) || 1, 1);
  if (interval === 'year') return amount / (12 * count);
  if (interval === 'week') return (amount * 52) / (12 * count);
  if (interval === 'day') return (amount * 30) / count;
  // month (default)
  return amount / count;
}

async function getBillingSummary() {
  if (!isStripeConfigured()) {
    return {
      available: false,
      error: 'STRIPE_SECRET_KEY não configurada',
      mrr: 0,
      currency: 'brl',
      activeSubscriptions: 0,
      trialingSubscriptions: 0,
      pastDueSubscriptions: 0,
      recentInvoices: [],
    };
  }

  try {
    const stripe = getStripe();
    let mrr = 0;
    let currency = 'brl';
    let activeSubscriptions = 0;
    let trialingSubscriptions = 0;
    let pastDueSubscriptions = 0;

    for (const status of ['active', 'trialing', 'past_due']) {
      let startingAfter;
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const page = await stripe.subscriptions.list({
          status,
          limit: 100,
          starting_after: startingAfter,
          expand: ['data.items.data.price'],
        });

        for (const sub of page.data) {
          if (status === 'active') activeSubscriptions += 1;
          if (status === 'trialing') trialingSubscriptions += 1;
          if (status === 'past_due') pastDueSubscriptions += 1;

          if (status === 'active' || status === 'trialing') {
            for (const item of sub.items?.data || []) {
              const price = item.price;
              if (!price) continue;
              const interval = price.recurring?.interval || 'month';
              const intervalCount = price.recurring?.interval_count || 1;
              const unit = price.unit_amount ?? 0;
              currency = String(price.currency || currency).toLowerCase();
              mrr += toMrr(unit, currency, interval, intervalCount) * (item.quantity || 1);
            }
          }
        }

        if (!page.has_more) break;
        startingAfter = page.data[page.data.length - 1]?.id;
        if (!startingAfter) break;
      }
    }

    const invoices = await stripe.invoices.list({
      limit: 10,
      status: 'paid',
    });

    const recentInvoices = (invoices.data || []).map((inv) => {
      const money = moneyFromStripe(inv.amount_paid, inv.currency);
      return {
        id: inv.id,
        customerEmail: inv.customer_email || null,
        amount: money.amount,
        currency: money.currency,
        status: inv.status,
        paidAt: inv.status_transitions?.paid_at
          ? new Date(inv.status_transitions.paid_at * 1000).toISOString()
          : null,
        createdAt: inv.created
          ? new Date(inv.created * 1000).toISOString()
          : null,
      };
    });

    return {
      available: true,
      error: null,
      mrr: Math.round(mrr * 100) / 100,
      currency,
      activeSubscriptions,
      trialingSubscriptions,
      pastDueSubscriptions,
      recentInvoices,
    };
  } catch (e) {
    console.error('[platform-billing]', e);
    return {
      available: false,
      error: e.message || 'Erro ao consultar Stripe',
      mrr: 0,
      currency: 'brl',
      activeSubscriptions: 0,
      trialingSubscriptions: 0,
      pastDueSubscriptions: 0,
      recentInvoices: [],
    };
  }
}

module.exports = { getBillingSummary, toMrr, moneyFromStripe };
