const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const Procedure = require('../models/Procedure');

const DEFAULT_RETURN_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

function normalize(value = '') {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function daysSince(date) {
  if (!date) return null;
  return Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / DAY_MS));
}

function microRegion(name = '') {
  const value = normalize(name);
  if (!value.includes('micro')) return null;
  if (/labial|labio|boca/.test(value)) return 'labial';
  if (/sobrancel|brow/.test(value)) return 'sobrancelha';
  return 'generica';
}

function procedureRegion(name = '') {
  const value = normalize(name);
  if (/labial|labio|boca/.test(value)) return 'labial';
  if (/sobrancel|brow|design|henna/.test(value)) return 'sobrancelha';
  return null;
}

function forbiddenSuggestion(lastProcedure, candidateName) {
  const current = normalize(lastProcedure);
  const candidate = normalize(candidateName);
  if (!current || !candidate || current === candidate) return true;

  const currentRegion = microRegion(current);
  if (!currentRegion) return false;

  const candidateRegion = procedureRegion(candidate);

  // Se a região da micro é desconhecida, não indica outra micro. Quando é
  // conhecida, nunca indica qualquer procedimento na mesma região em
  // cicatrização (inclui design/henna depois de micro de sobrancelha).
  if (currentRegion === 'generica') {
    return Boolean(candidateRegion) || normalize(candidate).includes('micro');
  }
  return candidateRegion === currentRegion;
}

function buildProcedureSignals(sales) {
  const pairs = new Map();
  const popularity = new Map();

  for (const sale of sales) {
    const names = [...new Set(
      (sale.items || []).map((item) => item.procedureName).filter(Boolean)
    )];
    for (const name of names) {
      const key = normalize(name);
      popularity.set(key, (popularity.get(key) || 0) + 1);
    }
    for (const source of names) {
      for (const target of names) {
        if (normalize(source) === normalize(target)) continue;
        const key = `${normalize(source)}::${normalize(target)}`;
        pairs.set(key, (pairs.get(key) || 0) + 1);
      }
    }
  }

  return { pairs, popularity };
}

function buildGroundedSuggestion({
  lastSale,
  procedures,
  signals,
}) {
  if (!lastSale) {
    return {
      suggestion: 'Manter o contato aquecido e descobrir o objetivo antes de ofertar.',
      reason: 'Não há procedimento anterior registrado; indicar algo agora seria um palpite sem base.',
    };
  }

  const lastProcedures = (lastSale.lastItems || [])
    .map((item) => item.procedureName)
    .filter(Boolean);
  const lastProcedure = lastProcedures[0] || '';
  const elapsedDays = daysSince(lastSale.lastSaleAt);
  const currentMicroRegion = microRegion(lastProcedure);

  const compatibleIds = new Set();
  for (const procedure of procedures) {
    if (normalize(procedure.name) !== normalize(lastProcedure)) continue;
    for (const compatible of procedure.compatibleWith || []) {
      compatibleIds.add(normalize(compatible));
    }
  }

  // Após micro, só considera candidatos de OUTRA região (nunca a mesma em
  // cicatrização). Pode ofertar sobrancelha depois de labial, limpeza etc.
  const candidates = procedures
    .filter((procedure) => !forbiddenSuggestion(lastProcedure, procedure.name))
    .map((procedure) => {
      const candidateName = normalize(procedure.name);
      const pairCount = signals.pairs.get(
        `${normalize(lastProcedure)}::${candidateName}`
      ) || 0;
      const compatible = compatibleIds.has(candidateName)
        || compatibleIds.has(procedure._id.toString().toLowerCase());
      const popularity = signals.popularity.get(candidateName) || 0;
      return {
        procedure,
        pairCount,
        compatible,
        score: pairCount * 20 + (compatible ? 60 : 0) + popularity,
      };
    })
    .sort((a, b) => b.score - a.score);

  const best = candidates.find((candidate) =>
    candidate.pairCount > 0 || candidate.compatible
  ) || candidates[0];

  if (!best) {
    return {
      suggestion: 'Manter o contato aquecido para uma próxima oportunidade.',
      reason: currentMicroRegion
        ? `A última compra foi ${lastProcedure}${elapsedDays != null ? ` há ${elapsedDays} dia${elapsedDays === 1 ? '' : 's'}` : ''}; a região ainda cicatriza e não há outro procedimento de região diferente no catálogo para indicar com segurança.`
        : `A última compra foi ${lastProcedure}, mas ainda não há combinação histórica ou compatibilidade cadastrada que sustente uma nova oferta.`,
    };
  }

  const evidence = [];
  if (best.pairCount > 0) {
    evidence.push(
      `${lastProcedure} e ${best.procedure.name} foram vendidos juntos ${best.pairCount} vez${best.pairCount === 1 ? '' : 'es'}`
    );
  }
  if (best.compatible) {
    evidence.push('o procedimento está cadastrado como compatível');
  }
  if (!evidence.length) {
    evidence.push(
      `${best.procedure.name} é uma alternativa de outra região/área em relação a ${lastProcedure}`
    );
  }
  if (currentMicroRegion) {
    evidence.push(
      `a região da micropigmentação recente continua em cicatrização, por isso a oferta é em outra área`
    );
  }

  return {
    suggestion: `Sugerir ${best.procedure.name} em uma abordagem consultiva.`,
    reason: `${evidence.join('; ')}.`,
  };
}

function daysFrom(date, n) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
}

function hrefForClient(clientId) {
  return `/jornada?clientId=${clientId}`;
}

async function getLastSaleByClient(userObjectId, sales = null) {
  if (sales) {
    const map = new Map();
    for (const sale of sales) {
      const clientId = sale.clientId?.toString();
      if (!clientId || map.has(clientId)) continue;
      map.set(clientId, {
        lastSaleAt: sale.createdAt,
        lastItems: sale.items || [],
      });
    }
    return map;
  }

  const rows = await Sale.aggregate([
    {
      $match: {
        userId: userObjectId,
        clientId: { $exists: true, $ne: null },
      },
    },
    {
      $sort: { createdAt: -1 },
    },
    {
      $group: {
        _id: '$clientId',
        lastSaleAt: { $first: '$createdAt' },
        lastItems: { $first: '$items' },
      },
    },
  ]);

  return new Map(
    rows.map((row) => [
      row._id.toString(),
      {
        lastSaleAt: row.lastSaleAt,
        lastItems: row.lastItems || [],
      },
    ])
  );
}

async function getDueReturns(
  userId,
  { withinDays = 14, sales = null, procedures = null } = {}
) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const procedureRows = procedures || await Procedure.find({ userId: userObjectId })
    .select('_id name returnAfterDays compatibleWith category value')
    .lean();

  const procedureMap = new Map(
    procedureRows.map((p) => [
      p._id.toString(),
      {
        name: p.name,
        returnAfterDays: p.returnAfterDays && p.returnAfterDays > 0
          ? p.returnAfterDays
          : DEFAULT_RETURN_DAYS,
      },
    ])
  );

  const saleRows = sales || await Sale.find({
    userId: userObjectId,
    clientId: { $exists: true, $ne: null },
  })
    .select('clientId clientName clientPhone items createdAt')
    .sort({ createdAt: -1 })
    .lean();

  const latestByClientProcedure = new Map();

  for (const sale of saleRows) {
    const clientId = sale.clientId?.toString();
    if (!clientId) continue;

    for (const item of sale.items || []) {
      const procedureId = item.procedureId?.toString();
      if (!procedureId) continue;
      const key = `${clientId}:${procedureId}`;
      if (latestByClientProcedure.has(key)) continue;

      const meta = procedureMap.get(procedureId) || {
        name: item.procedureName,
        returnAfterDays: DEFAULT_RETURN_DAYS,
      };

      const dueDate = daysFrom(sale.createdAt, meta.returnAfterDays);
      latestByClientProcedure.set(key, {
        clientId,
        clientName: sale.clientName || 'Cliente',
        phone: sale.clientPhone || '',
        procedureId,
        procedureName: meta.name || item.procedureName,
        lastSaleAt: sale.createdAt,
        returnAfterDays: meta.returnAfterDays,
        dueDate,
      });
    }
  }

  const now = new Date();
  const horizon = daysFrom(now, withinDays);

  return Array.from(latestByClientProcedure.values())
    .filter((item) => item.dueDate <= horizon)
    .sort((a, b) => a.dueDate - b.dueDate)
    .map((item) => ({
      ...item,
      overdue: item.dueDate < now,
      dueDate: item.dueDate.toISOString(),
      lastSaleAt: item.lastSaleAt instanceof Date
        ? item.lastSaleAt.toISOString()
        : item.lastSaleAt,
    }));
}

/**
 * Fila do "Hoje fechar": as pessoas do motor único de recuperação
 * (services/recovery), no formato que home, digest e sincronização já usam.
 */
async function buildActionQueue(userId) {
  const { buildRecoverySnapshot } = require('./recovery');
  const { triggerMeta } = require('./recovery/catalog');
  const { items, data } = await buildRecoverySnapshot(userId);

  const lastSaleMap = await getLastSaleByClient(null, data.sales);
  const procedureSignals = buildProcedureSignals(data.sales);

  const queue = items.slice(0, 50).map((item) => {
    const salesAdvice = buildGroundedSuggestion({
      lastSale: lastSaleMap.get(item.clientId),
      procedures: data.procedures,
      signals: procedureSignals,
    });
    return {
      clientId: item.clientId,
      clientName: item.name,
      phone: item.phone,
      reason: item.detail,
      priority: item.priority,
      suggestedAction: triggerMeta(item.trigger)?.actionLabel || 'Entrar em contato',
      href: hrefForClient(item.clientId),
      type: item.trigger,
      dueDate: item.dueDate || null,
      expectedValue: item.expectedValue || 0,
      expectedValueReason: item.expectedValueReason || '',
      lastVisitAt: item.lastVisitAt || null,
      lastProcedures: item.lastProcedures || [],
      salesSuggestion: salesAdvice.suggestion,
      salesSuggestionReason: salesAdvice.reason,
    };
  });

  const dueReturns = items
    .filter((item) => item.trigger === 'due_return')
    .map((item) => ({
      clientId: item.clientId,
      clientName: item.name,
      phone: item.phone,
      procedureName: item.procedureName,
      dueDate: item.dueDate,
      overdue: item.status === 'overdue',
    }));

  return {
    items: queue,
    totalCount: items.length,
    totalExpectedValue: items.reduce((sum, item) => sum + (item.expectedValue || 0), 0),
    dueReturnsCount: dueReturns.length,
    dueReturns: dueReturns.slice(0, 30),
  };
}

module.exports = {
  buildActionQueue,
  getDueReturns,
  DEFAULT_RETURN_DAYS,
  forbiddenSuggestion,
  buildGroundedSuggestion,
};
