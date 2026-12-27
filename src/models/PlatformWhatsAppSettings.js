const mongoose = require('mongoose');

const DEFAULT_MORNING_TEMPLATE_DIA_CHEIO = `Bom dia, {{nome}}! ☀️
Resumo do seu dia {{data}}:

📅 Agenda: {{agenda_resumo}}
{{confirmacoes_resumo}}
🎯 Ações na fila: {{acoes}}
🔄 Retornos/reativações: {{reativacoes}}

💡 Foco de hoje: {{foco}}

Bom trabalho!
— Gerenciei`;

const DEFAULT_MORNING_TEMPLATE_DIA_VAZIO = `Bom dia, {{nome}}! ☀️
Hoje não tem horário de atendimento na agenda ({{agenda_resumo}}).

É um ótimo dia para crescer a clínica — olha o que está no radar:
🧊 Leads parados: {{leads_parados}}
🔄 Retornos: {{reativacoes}}
🎯 Fila: {{acoes}}

💡 Foco do dia: {{foco}}

Bom trabalho!
— Gerenciei`;

const DEFAULT_EVENING_TEMPLATE_DIA_CHEIO = `Oi, {{nome}}! Fechando o dia {{data}}:

💰 Vendas: {{vendas}}
📊 Faturamento líquido: {{faturamento}}
🔄 Retornos/reativações: {{reativacoes}}
🎯 Ações ainda na fila: {{acoes}}

💡 Para amanhã: {{foco}}

Até amanhã!
— Gerenciei`;

const DEFAULT_EVENING_TEMPLATE_DIA_VAZIO = `Oi, {{nome}}! Fechando o dia {{data}}:

Hoje foi um dia sem atendimentos na agenda — e tudo bem.

📊 Como ficou o radar comercial:
🧊 Leads parados: {{leads_parados}}
🔄 Retornos: {{reativacoes}}
🎯 Fila: {{acoes}}
💰 Vendas do dia: {{vendas}} ({{faturamento}})

💡 Se sobrou energia: {{foco}}

Boa noite!
— Gerenciei`;

/** @deprecated use DEFAULT_MORNING_TEMPLATES.dia_cheio */
const DEFAULT_MORNING_TEMPLATE = DEFAULT_MORNING_TEMPLATE_DIA_CHEIO;
/** @deprecated use DEFAULT_EVENING_TEMPLATES.dia_cheio */
const DEFAULT_EVENING_TEMPLATE = DEFAULT_EVENING_TEMPLATE_DIA_CHEIO;

const DEFAULT_MORNING_TEMPLATES = {
  dia_cheio: DEFAULT_MORNING_TEMPLATE_DIA_CHEIO,
  dia_vazio: DEFAULT_MORNING_TEMPLATE_DIA_VAZIO,
};

const DEFAULT_EVENING_TEMPLATES = {
  dia_cheio: DEFAULT_EVENING_TEMPLATE_DIA_CHEIO,
  dia_vazio: DEFAULT_EVENING_TEMPLATE_DIA_VAZIO,
};

const DEFAULT_WEEKLY_TEMPLATE = `Oi, {{nome}}! Resumo da semana {{semana}}:

💰 Faturamento: {{faturamento_semana}}
🧾 Ticket médio: {{ticket_medio}}
📈 Vendas: {{vendas_semana}}
🆕 Leads novos: {{leads_novos}}
✅ Convertidos: {{convertidos}}
📊 Vs semana anterior: {{vs_semana_anterior}}
🔄 Retornos: {{reativacoes}}
🎯 Fila: {{acoes}}

💡 Para a próxima semana: {{dica}}

Bom domingo!
— Gerenciei`;

/** Singleton: WhatsApp da plataforma Gerenciei (ops → clínicas). */
const platformWhatsAppSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'default',
      unique: true,
    },
    status: {
      type: String,
      enum: ['disconnected', 'qr', 'connected', 'failed'],
      default: 'disconnected',
    },
    connectedPhone: {
      type: String,
      trim: true,
      default: '',
    },
    lastQr: {
      type: String,
      default: '',
    },
    lastTestSentAt: {
      type: Date,
      default: null,
    },
    morningDigestEnabled: {
      type: Boolean,
      default: false,
    },
    morningDigestTemplate: {
      type: String,
      default: DEFAULT_MORNING_TEMPLATE,
    },
    morningDigestTemplates: {
      type: {
        dia_cheio: { type: String, default: DEFAULT_MORNING_TEMPLATE_DIA_CHEIO },
        dia_vazio: { type: String, default: DEFAULT_MORNING_TEMPLATE_DIA_VAZIO },
      },
      default: () => ({ ...DEFAULT_MORNING_TEMPLATES }),
    },
    lastMorningDigestDateKey: {
      type: String,
      default: '',
    },
    eveningDigestEnabled: {
      type: Boolean,
      default: false,
    },
    eveningDigestTemplate: {
      type: String,
      default: DEFAULT_EVENING_TEMPLATE,
    },
    eveningDigestTemplates: {
      type: {
        dia_cheio: { type: String, default: DEFAULT_EVENING_TEMPLATE_DIA_CHEIO },
        dia_vazio: { type: String, default: DEFAULT_EVENING_TEMPLATE_DIA_VAZIO },
      },
      default: () => ({ ...DEFAULT_EVENING_TEMPLATES }),
    },
    lastEveningDigestDateKey: {
      type: String,
      default: '',
    },
    weeklyDigestEnabled: {
      type: Boolean,
      default: false,
    },
    weeklyDigestTemplate: {
      type: String,
      default: DEFAULT_WEEKLY_TEMPLATE,
    },
    lastWeeklyDigestWeekKey: {
      type: String,
      default: '',
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model('PlatformWhatsAppSettings', platformWhatsAppSettingsSchema);
module.exports.DEFAULT_MORNING_TEMPLATE = DEFAULT_MORNING_TEMPLATE;
module.exports.DEFAULT_EVENING_TEMPLATE = DEFAULT_EVENING_TEMPLATE;
module.exports.DEFAULT_WEEKLY_TEMPLATE = DEFAULT_WEEKLY_TEMPLATE;
module.exports.DEFAULT_MORNING_TEMPLATES = DEFAULT_MORNING_TEMPLATES;
module.exports.DEFAULT_EVENING_TEMPLATES = DEFAULT_EVENING_TEMPLATES;
