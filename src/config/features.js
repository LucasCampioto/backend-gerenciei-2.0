/**
 * Recursos ocultos (o código continua no projeto). Ligados só com a env = '1'.
 * - FEATURE_WA_DAILY_CAMPAIGNS: campanhas do dia geradas por IA (custo diário de IA).
 * - FEATURE_INACTIVE_AUTO_RETURN: envio automático para clientes inativos.
 * No front, o equivalente fica em src/lib/features.ts.
 */
function flag(name) {
  return process.env[name] === '1';
}

module.exports = {
  dailyCampaignsEnabled: () => flag('FEATURE_WA_DAILY_CAMPAIGNS'),
  inactiveAutoReturnEnabled: () => flag('FEATURE_INACTIVE_AUTO_RETURN'),
};
