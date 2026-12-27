const mongoose = require('mongoose');
const Sale = require('../../models/Sale');

function formatBRL(value) {
  return Number(value || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

// Estima o valor potencial de uma ação com base fundamentada (não é chute):
// prioriza o ticket médio histórico do próprio cliente e, na ausência dele,
// usa o ticket médio da clínica. Sempre devolve o "porquê" do número.
function estimateExpectedValue({ clientTicket, clinicAvg }) {
  if (clientTicket && clientTicket.count > 0 && clientTicket.avg > 0) {
    const compras = `${clientTicket.count} compra${clientTicket.count === 1 ? '' : 's'}`;
    let reason = `Baseado no ticket médio deste cliente (R$ ${formatBRL(clientTicket.avg)} em ${compras}).`;

    if (clientTicket.lastValue > 0) {
      const itemsText = (clientTicket.lastItems || []).slice(0, 2).join(' + ');
      const dateText = clientTicket.lastSaleAt
        ? new Date(clientTicket.lastSaleAt).toLocaleDateString('pt-BR')
        : '';
      reason += ` Última compra: ${itemsText ? `${itemsText} · ` : ''}R$ ${formatBRL(clientTicket.lastValue)}${dateText ? ` em ${dateText}` : ''}.`;
    }

    return { value: Math.round(clientTicket.avg), reason };
  }
  if (clinicAvg > 0) {
    return {
      value: Math.round(clinicAvg),
      reason: `Baseado no ticket médio da clínica (R$ ${formatBRL(clinicAvg)}).`,
    };
  }
  return {
    value: 0,
    reason: 'Sem histórico de vendas suficiente para estimar o valor.',
  };
}

async function loadTicketSignals(userObjectId, clientIds) {
  const [perClientRows, clinicRows] = await Promise.all([
    clientIds.length
      ? Sale.aggregate([
          {
            $match: {
              userId: userObjectId,
              clientId: { $in: clientIds.map((id) => new mongoose.Types.ObjectId(id)) },
            },
          },
          { $sort: { createdAt: -1 } },
          {
            $group: {
              _id: '$clientId',
              avg: { $avg: '$netValue' },
              count: { $sum: 1 },
              lastValue: { $first: '$netValue' },
              lastSaleAt: { $first: '$createdAt' },
              lastItems: { $first: '$items' },
            },
          },
        ])
      : Promise.resolve([]),
    Sale.aggregate([
      { $match: { userId: userObjectId } },
      { $group: { _id: null, avg: { $avg: '$netValue' } } },
    ]),
  ]);

  const clientTicketMap = new Map(
    perClientRows.map((row) => [
      row._id.toString(),
      {
        avg: row.avg || 0,
        count: row.count || 0,
        lastValue: row.lastValue || 0,
        lastSaleAt: row.lastSaleAt || null,
        lastItems: (row.lastItems || [])
          .map((item) => item?.procedureName)
          .filter(Boolean),
      },
    ])
  );
  const clinicAvg = clinicRows[0]?.avg || 0;
  return { clientTicketMap, clinicAvg };
}

module.exports = {
  formatBRL,
  estimateExpectedValue,
  loadTicketSignals,
};
