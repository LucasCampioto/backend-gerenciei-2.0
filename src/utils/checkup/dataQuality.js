const { MONTH_LABELS } = require('../checkupPeriod');

function monthName(month) {
  const [year, m] = month.split('-').map(Number);
  return `${MONTH_LABELS[m - 1].toLowerCase()}/${year}`;
}

/**
 * Avisos de dados incompletos que podem distorcer a análise.
 * @param {object} p
 * @param {boolean} p.partial
 * @param {{ month: string, receita: number, gastos: number }[]} p.series  meses já iniciados do período
 * @param {object} p.dre
 * @param {number|null} p.vendasSemClientePct
 * @returns {{ id: string, level: 'info'|'aviso', message: string }[]}
 */
function buildDataQuality({ partial, series, dre, vendasSemClientePct }) {
  const out = [];

  if (partial) {
    out.push({
      id: 'periodo_parcial',
      level: 'info',
      message: 'Período em andamento: as comparações usam o mesmo número de dias dos períodos anteriores.',
    });
  }

  if (!dre?.vendas) {
    out.push({ id: 'sem_vendas', level: 'aviso', message: 'Nenhuma venda registrada neste período.' });
    return out;
  }

  if (!dre.gastos) {
    out.push({
      id: 'sem_gastos',
      level: 'aviso',
      message: 'Nenhum gasto registrado no período: o lucro e a margem estão superestimados. Cadastre aluguel, salários e insumos em Gastos.',
    });
  } else {
    const semGastos = (series || []).filter((m) => m.receita > 0 && !m.gastos).map((m) => monthName(m.month));
    if (semGastos.length) {
      out.push({
        id: 'meses_sem_gastos',
        level: 'aviso',
        message: `Sem gastos registrados em ${semGastos.join(', ')}: o lucro desses meses pode estar otimista.`,
      });
    }
  }

  if (vendasSemClientePct != null && vendasSemClientePct >= 50) {
    out.push({
      id: 'vendas_sem_cliente',
      level: 'info',
      message: `${vendasSemClientePct}% das vendas não têm cliente vinculado; os números de recorrência ficam imprecisos.`,
    });
  }

  return out;
}

module.exports = { buildDataQuality };
