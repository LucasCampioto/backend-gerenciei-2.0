/**
 * Templates Meta (utility / NAMED) para o Resumo da manhã da plataforma.
 * Copy Meta-safe: variáveis cercadas de texto; sem linha só-variável.
 */

const TMPL_RESUMO_MANHA_AGENDA = 'resumo_manha_agenda';
const TMPL_RESUMO_MANHA_LIVRE = 'resumo_manha_livre';
const TEMPLATE_LANGUAGE = 'pt_BR';

const BODY_AGENDA = [
  'Bom dia, {{nome}}! Resumo do dia {{data}}.',
  'Agenda: {{agenda}}.',
  'Confirmacoes: {{confirmacoes}}.',
  'Fila: {{acoes}} acoes; retornos: {{reativacoes}}.',
  'Foco: {{foco}}.',
  'Bom trabalho! — Gerenciei',
].join('\n');

const BODY_LIVRE = [
  'Bom dia, {{nome}}! Hoje sem horarios na agenda ({{data}}).',
  'Leads parados: {{leads_parados}}; retornos: {{reativacoes}}; fila: {{acoes}}.',
  'Foco: {{foco}}.',
  'Bom trabalho! — Gerenciei',
].join('\n');

const MAX_LEN = {
  nome: 40,
  data: 40,
  agenda: 160,
  confirmacoes: 140,
  acoes: 40,
  reativacoes: 40,
  leads_parados: 40,
  foco: 160,
};

function truncateVar(value, max) {
  const raw = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '—';
  if (raw.length <= max) return raw;
  return `${raw.slice(0, Math.max(1, max - 1))}…`;
}

function firstName(fullName = '') {
  const parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  return parts[0] || fullName || 'cliente';
}

function morningTemplateName(scenario) {
  const agendaName =
    process.env.TYXTER_TMPL_RESUMO_MANHA_AGENDA?.trim() || TMPL_RESUMO_MANHA_AGENDA;
  const livreName =
    process.env.TYXTER_TMPL_RESUMO_MANHA_LIVRE?.trim() || TMPL_RESUMO_MANHA_LIVRE;
  return scenario === 'dia_vazio' ? livreName : agendaName;
}

function countOrText(preferredCount, fallbackText, max) {
  if (preferredCount != null && preferredCount !== '' && !Number.isNaN(Number(preferredCount))) {
    return truncateVar(String(preferredCount), max);
  }
  return truncateVar(fallbackText, max);
}

/**
 * Mapeia facts do digest → variables NAMED do template Meta.
 * Contagens curtas para encaixar no body Meta (ex. "Fila: {{acoes}} acoes").
 * @param {object} facts
 * @param {'dia_cheio'|'dia_vazio'|string|null} scenario
 */
function mapMorningTemplateVariables(facts = {}, scenario = 'dia_cheio') {
  const base = {
    nome: truncateVar(firstName(facts.nome || facts.name), MAX_LEN.nome),
    data: truncateVar(facts.data, MAX_LEN.data),
    acoes: countOrText(facts.actionCount, facts.acoes, MAX_LEN.acoes),
    reativacoes: countOrText(facts.dueReturns, facts.reativacoes, MAX_LEN.reativacoes),
    foco: truncateVar(facts.foco || facts.dica, MAX_LEN.foco),
  };

  if (scenario === 'dia_vazio') {
    return {
      ...base,
      leads_parados: countOrText(
        facts.staleLeadsCount,
        facts.leads_parados,
        MAX_LEN.leads_parados
      ),
    };
  }

  return {
    ...base,
    agenda: truncateVar(facts.agenda_resumo, MAX_LEN.agenda),
    confirmacoes: truncateVar(facts.confirmacoes_resumo, MAX_LEN.confirmacoes),
  };
}

function buildMorningTemplateCreatePayloads() {
  return [
    {
      name: TMPL_RESUMO_MANHA_AGENDA,
      language: TEMPLATE_LANGUAGE,
      category: 'utility',
      parameter_format: 'NAMED',
      components: [
        {
          type: 'BODY',
          text: BODY_AGENDA,
          example: {
            body_text_named_params: [
              { param_name: 'nome', example: 'Maria' },
              { param_name: 'data', example: '22/11' },
              { param_name: 'agenda', example: '3 horarios: 10h Ana; 14h Paula' },
              {
                param_name: 'confirmacoes',
                example: 'enviadas 2; pendentes 1',
              },
              { param_name: 'acoes', example: '4' },
              { param_name: 'reativacoes', example: '2' },
              {
                param_name: 'foco',
                example: 'Priorize leads quentes da fila',
              },
            ],
          },
        },
      ],
    },
    {
      name: TMPL_RESUMO_MANHA_LIVRE,
      language: TEMPLATE_LANGUAGE,
      category: 'utility',
      parameter_format: 'NAMED',
      components: [
        {
          type: 'BODY',
          text: BODY_LIVRE,
          example: {
            body_text_named_params: [
              { param_name: 'nome', example: 'Maria' },
              { param_name: 'data', example: '22/11' },
              { param_name: 'leads_parados', example: '7' },
              { param_name: 'reativacoes', example: '2' },
              { param_name: 'acoes', example: '4' },
              {
                param_name: 'foco',
                example: 'Reative leads parados e avance a fila',
              },
            ],
          },
        },
      ],
    },
  ];
}

/**
 * Payload para o admin exibir o template Meta registrado (por cenário).
 */
function getMorningMetaTemplatesUi() {
  return {
    channel: 'tyxter',
    language: TEMPLATE_LANGUAGE,
    category: 'utility',
    parameterFormat: 'NAMED',
    byScenario: {
      dia_cheio: {
        name: morningTemplateName('dia_cheio'),
        body: BODY_AGENDA,
        variables: [
          'nome',
          'data',
          'agenda',
          'confirmacoes',
          'acoes',
          'reativacoes',
          'foco',
        ],
      },
      dia_vazio: {
        name: morningTemplateName('dia_vazio'),
        body: BODY_LIVRE,
        variables: [
          'nome',
          'data',
          'leads_parados',
          'reativacoes',
          'acoes',
          'foco',
        ],
      },
    },
  };
}

module.exports = {
  TMPL_RESUMO_MANHA_AGENDA,
  TMPL_RESUMO_MANHA_LIVRE,
  TEMPLATE_LANGUAGE,
  BODY_AGENDA,
  BODY_LIVRE,
  MAX_LEN,
  truncateVar,
  morningTemplateName,
  mapMorningTemplateVariables,
  buildMorningTemplateCreatePayloads,
  getMorningMetaTemplatesUi,
};
