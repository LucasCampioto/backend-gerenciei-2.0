/**
 * Catálogo de categorias e gatilhos de recuperação de vendas.
 *
 * Um gatilho = uma regra que decide por que alguém deve ser chamado agora.
 * A ordem das categorias é a ordem de exibição na página "Recuperar vendas".
 * `priority` decide qual motivo vence quando a mesma pessoa cai em vários
 * gatilhos (uma pessoa aparece uma vez só, no motivo mais forte).
 */

const CATEGORIES = [
  {
    key: 'returns',
    label: 'Procedimentos para retornar',
    description: 'Clientes no prazo de refazer ou retocar um procedimento.',
  },
  {
    key: 'quotes',
    label: 'Orçamentos que não fecharam',
    description: 'Já demonstraram interesse concreto e pararam no meio do caminho.',
  },
  {
    key: 'no_shows',
    label: 'Faltaram e não remarcaram',
    description: 'Tinham horário marcado e não vieram.',
  },
  {
    key: 'leads',
    label: 'Leads sem resposta',
    description: 'Pessoas que chegaram até a clínica e ainda não viraram clientes.',
  },
  {
    key: 'lapsed',
    label: 'Clientes que sumiram',
    description: 'Já compraram e não voltaram mais.',
  },
  {
    key: 'grow',
    label: 'Vender mais para quem é ativa',
    description: 'Clientes recentes: momento de oferecer o próximo passo ou pedir indicação.',
  },
  {
    key: 'products',
    label: 'Produtos acabando',
    description: 'Home care comprado que já deve estar no fim.',
  },
  {
    key: 'birthdays',
    label: 'Aniversariantes',
    description: 'Aniversário nos próximos dias: contato com motivo e sem cara de venda.',
  },
];

const TRIGGERS = {
  due_return: {
    category: 'returns',
    label: 'Retorno do procedimento',
    actionLabel: 'Agendar retorno',
    priority: 95,
    howTo:
      'Lembre que o prazo chegou e ofereça dois horários concretos na semana. Quem retoca no prazo mantém o resultado: use isso como argumento, não desconto.',
  },
  followup_due: {
    category: 'quotes',
    label: 'Retorno combinado vencido',
    actionLabel: 'Fazer o retorno combinado',
    priority: 92,
    howTo:
      'Você combinou de voltar a falar nessa data. Retome exatamente de onde pararam e pergunte se ficou alguma dúvida para decidir.',
  },
  simulation_open: {
    category: 'quotes',
    label: 'Simulação sem venda',
    actionLabel: 'Retomar a simulação',
    priority: 90,
    howTo:
      'A pessoa já viu o resultado simulado. Reenvie a imagem ou lembre do resultado e pergunte o que falta para agendar; ofereça condição de pagamento se o valor pesou.',
  },
  no_show: {
    category: 'no_shows',
    label: 'Faltou à consulta',
    actionLabel: 'Remarcar',
    priority: 88,
    howTo:
      'Sem cobrança nem culpa: diga que sentiu falta e ofereça um novo horário. Quanto mais rápido o contato depois da falta, maior a chance de remarcar.',
  },
  form_followup: {
    category: 'leads',
    label: 'Formulário sem retorno',
    actionLabel: 'Responder o formulário',
    priority: 86,
    howTo:
      'Cite algo que a pessoa respondeu no formulário. Resposta rápida e personalizada é o que mais converte lead novo.',
  },
  proposal_stalled: {
    category: 'quotes',
    label: 'Proposta parada',
    actionLabel: 'Destravar a proposta',
    priority: 85,
    howTo:
      'Pergunte de forma direta e leve o que está pesando (valor, momento, insegurança). Descobrir a objeção vale mais do que insistir.',
  },
  magnet_lead: {
    category: 'leads',
    label: 'Veio de uma isca e não foi atendida',
    actionLabel: 'Fazer o primeiro contato',
    priority: 80,
    howTo:
      'A pessoa baixou o material ou fez o quiz. Comente o resultado dela e convide para uma avaliação, sem empurrar procedimento.',
  },
  birthday: {
    category: 'birthdays',
    label: 'Aniversário',
    actionLabel: 'Mandar parabéns',
    priority: 78,
    howTo:
      'Parabéns primeiro, venda depois. Um mimo ou condição especial no mês do aniversário costuma trazer a cliente de volta.',
  },
  homecare_refill: {
    category: 'products',
    label: 'Produto acabando',
    actionLabel: 'Oferecer reposição',
    priority: 75,
    howTo:
      'Pergunte como está o uso do produto e ofereça a reposição antes de acabar. Aproveite para perguntar do resultado na pele.',
  },
  next_procedure: {
    category: 'grow',
    label: 'Próximo procedimento',
    actionLabel: 'Sugerir o próximo passo',
    priority: 65,
    howTo:
      'Ligue o novo procedimento ao resultado que ela já teve ("para potencializar o que você fez…"). Sugestão consultiva, não pacote.',
  },
  one_visit: {
    category: 'lapsed',
    label: 'Veio uma vez e não voltou',
    actionLabel: 'Trazer de volta',
    priority: 62,
    howTo:
      'Pergunte como ficou o resultado da primeira visita. Quem gostou volta quando é lembrada; quem não gostou te dá a chance de corrigir.',
  },
  stale_lead: {
    category: 'leads',
    label: 'Lead parado',
    actionLabel: 'Retomar a conversa',
    priority: 60,
    howTo:
      'Retome com uma pergunta simples sobre o interesse inicial. Se ela ainda estiver pesquisando, ofereça tirar dúvidas ou uma avaliação.',
  },
  inactive: {
    category: 'lapsed',
    label: 'Cliente inativa',
    actionLabel: 'Reativar',
    priority: 55,
    howTo:
      'Mostre que lembrou dela: cite o último procedimento e traga uma novidade ou horário disponível. Evite "faz tempo que você não vem".',
  },
  lost_retry: {
    category: 'quotes',
    label: 'Perdida: tentar de novo',
    actionLabel: 'Tentar novamente',
    priority: 45,
    howTo:
      'Já passou tempo suficiente para o motivo da perda ter mudado. Reabra a conversa sem cobrar a decisão antiga e leve em conta o motivo registrado.',
  },
  ask_referral: {
    category: 'grow',
    label: 'Pedir indicação',
    actionLabel: 'Pedir indicação',
    priority: 40,
    howTo:
      'Pergunte como está o resultado; se ela estiver feliz, peça para indicar uma amiga. Um benefício para as duas ajuda muito.',
  },
};

const TRIGGER_KEYS = Object.keys(TRIGGERS);

/** Tipos antigos de CommercialAction gerados por regra (antes do motor único). */
const LEGACY_RULE_TYPES = ['stale_lead', 'group_d', 'cliente_inativa', 'form_followup', 'no_sales', 'due_return'];

/** Todos os tipos de ação gerados por regra: os do motor + os legados (para limpeza). */
const RULE_ACTION_TYPES = [...new Set([...TRIGGER_KEYS, ...LEGACY_RULE_TYPES])];

function triggerMeta(key) {
  return TRIGGERS[key] || null;
}

module.exports = {
  CATEGORIES,
  TRIGGERS,
  TRIGGER_KEYS,
  LEGACY_RULE_TYPES,
  RULE_ACTION_TYPES,
  triggerMeta,
};
