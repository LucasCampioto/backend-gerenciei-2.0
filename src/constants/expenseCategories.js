/**
 * Classificação dos gastos para o Check-up.
 * Variável = acompanha o volume de atendimentos; fixo = existe mesmo sem vender.
 * Categorias desconhecidas são tratadas como fixas (visão conservadora).
 */
const EXPENSE_COST_TYPE = Object.freeze({
  Material: 'variavel',
  Equipamento: 'fixo',
  'Salário': 'fixo',
  Aluguel: 'fixo',
  Energia: 'fixo',
  'Água': 'fixo',
  Internet: 'fixo',
  Marketing: 'fixo',
  Outros: 'fixo',
});

function expenseCostType(category) {
  return EXPENSE_COST_TYPE[String(category || '').trim()] || 'fixo';
}

module.exports = { EXPENSE_COST_TYPE, expenseCostType };
