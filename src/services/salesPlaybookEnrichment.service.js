const { buildRecoveryItems } = require('./recovery');

/** Segmento antigo do playbook para cada gatilho do motor de recuperação. */
const SEGMENT_BY_TRIGGER = {
  due_return: 'due_return',
  homecare_refill: 'due_return',
  inactive: 'no_sales',
  one_visit: 'no_sales',
  lost_retry: 'lost',
  stale_lead: 'stale_lead',
  magnet_lead: 'stale_lead',
  form_followup: 'stale_lead',
  proposal_stalled: 'stale_lead',
  followup_due: 'stale_lead',
  simulation_open: 'stale_lead',
  no_show: 'stale_lead',
};

async function loadRecoveryTargets(userId) {
  const items = await buildRecoveryItems(userId);
  return items
    .filter((item) => SEGMENT_BY_TRIGGER[item.trigger])
    .slice(0, 40)
    .map((item) => ({
      clientId: item.clientId,
      name: item.name,
      phone: item.phone,
      segment: SEGMENT_BY_TRIGGER[item.trigger],
      reason: item.detail,
      daysSinceTouch: item.daysSince,
      lastProcedure: item.procedureName || (item.lastProcedures || [])[0] || null,
    }));
}
const {
  inferPatternSignals,
  filterClientFacingProcedures,
} = require('../utils/winningMonthsFacts');

function firstName(name) {
  return String(name || 'Oi').trim().split(/\s+/)[0] || 'Oi';
}

function compactTarget(t) {
  return {
    clientId: String(t.clientId),
    name: t.name || 'Cliente',
    phone: t.phone || '',
    segment: t.segment || '',
    reason: t.reason || '',
    daysSinceTouch: t.daysSinceTouch ?? null,
    lastProcedure: t.lastProcedure || null,
  };
}

function defaultReactivationMessage(target, procedureHint) {
  const name = firstName(target.name);
  const proc = target.lastProcedure || procedureHint || 'o seu tratamento';
  const days = target.daysSinceTouch || 90;
  if (target.segment === 'stale_lead') {
    return `Oi ${name}! Faz um tempo que conversamos e queria retomar: ainda faz sentido falarmos sobre ${proc}? Posso te passar horários desta semana.`;
  }
  if (target.segment === 'lost') {
    return `Oi ${name}! Sei que na época não fechamos, mas montamos opções mais enxutas agora. Quer que eu te mostre em 1 mensagem?`;
  }
  return `Oi ${name}! Notei que faz cerca de ${days} dias desde ${proc}. Se quiser retomar, me responde que eu te encaixo com carinho na agenda.`;
}

function defaultCampaignMessages(procedureHint, mode) {
  const proc = procedureHint || 'os procedimentos que mais têm pedido';
  if (mode === 'reactivate') {
    return [
      {
        id: 'v1',
        label: 'Retorno suave',
        body: `Oi! Sentimos sua falta por aqui. Se quiser retomar ${proc}, me responde que te passo horários sem compromisso.`,
      },
      {
        id: 'v2',
        label: 'Retorno com prova',
        body: `Oi! Muita gente da nossa base está retomando ${proc} este mês. Se fizer sentido pra você, posso te reservar um horário.`,
      },
    ];
  }
  return [
    {
      id: 'v1',
      label: 'Captação direta',
      body: `Oi! Abrimos agenda para avaliação de ${proc}. Quer que eu te explique como funciona em 1 mensagem?`,
    },
    {
      id: 'v2',
      label: 'Captação suave',
      body: `Oi! Se você está pesquisando ${proc}, posso te ajudar a entender o que faz sentido no seu caso — sem pressão.`,
    },
  ];
}

/**
 * Load live clinic targets to make playbook actions immediately usable.
 */
async function loadPlaybookOpsContext(userId, facts) {
  const combined = filterClientFacingProcedures(facts.topProceduresCombined || []);
  const { signals, highTicketProcedureNames, volumeProcedureNames } = inferPatternSignals(
    facts.diff,
    facts.topMonths || [],
    combined
  );
  const targets = await loadRecoveryTargets(userId).catch(() => []);
  const inactive = targets.filter((t) =>
    ['no_sales', 'due_return'].includes(t.segment)
  );
  const staleLeads = targets.filter((t) =>
    ['stale_lead', 'lost'].includes(t.segment)
  );

  return {
    signals,
    topProcedureNames: highTicketProcedureNames,
    highTicketProcedureNames,
    volumeProcedureNames,
    inactiveClients: inactive.slice(0, 12).map(compactTarget),
    staleLeads: staleLeads.slice(0, 12).map(compactTarget),
    allTargets: targets.slice(0, 20).map(compactTarget),
  };
}

/**
 * Attach concrete targets, messages and how-to steps to each proposed action.
 */
function enrichActionsForExecution(actions, ops) {
  const highTicket = filterClientFacingProcedures(
    ops.highTicketProcedureNames?.length
      ? ops.highTicketProcedureNames.map((n) => ({ procedureName: n }))
      : (ops.topProcedureNames || []).map((n) => ({ procedureName: n }))
  ).map((p) => p.procedureName);
  const procHint = highTicket.slice(0, 2).join(' / ') || 'seu procedimento';

  const enriched = [];

  for (const action of actions || []) {
    const next = {
      ...action,
      howToExecute: Array.isArray(action.howToExecute) ? action.howToExecute : [],
      suggestedMessage: action.suggestedMessage || '',
      targetsPreview: Array.isArray(action.targetsPreview) ? action.targetsPreview : [],
      payload: { ...(action.payload || {}) },
    };

    if (action.type === 'reactivation_focus' || action.type === 'whatsapp_campaign_draft') {
      const preferInactive =
        ops.signals.includes('reactivation')
        || ops.signals.includes('returning_base')
        || action.type === 'reactivation_focus'
        || action.payload?.objective === 'reactivate';
      const list = preferInactive && ops.inactiveClients.length
        ? ops.inactiveClients
        : (ops.allTargets.length ? ops.allTargets : ops.staleLeads);

      next.targetsPreview = list.slice(0, 10);
      next.payload.clientIds = list.map((t) => t.clientId);
      next.payload.clients = list;
      next.payload.objective = preferInactive ? 'reactivate' : (action.payload?.objective || 'increase_sales');
      next.payload.title = action.payload?.title || (preferInactive
        ? 'Reativação da base — playbook'
        : 'Captação alinhada ao playbook');

      const sample = list[0];
      next.suggestedMessage = next.suggestedMessage
        || (sample
          ? defaultReactivationMessage(sample, procHint)
          : defaultCampaignMessages(procHint, preferInactive ? 'reactivate' : 'capture')[0].body);

      next.payload.messageVariants = next.payload.messageVariants?.length
        ? next.payload.messageVariants
        : defaultCampaignMessages(procHint, preferInactive ? 'reactivate' : 'capture').map((v) => ({
          ...v,
          body: v.id === 'v1' && next.suggestedMessage ? next.suggestedMessage : v.body,
        }));

      next.howToExecute = next.howToExecute.length
        ? next.howToExecute
        : [
          '1. Revise a lista de clientes abaixo (já filtrada pela clínica).',
          '2. Ajuste a mensagem sugerida se quiser (tom da clínica).',
          '3. Aprove esta ação para criar o rascunho de WhatsApp com esses contatos.',
          '4. Em WhatsApp Campanhas, revise e dispare quando fizer sentido.',
        ];
      next.hrefHint = '/marketing/whatsapp-campanhas';
      next.title = preferInactive
        ? `Reativar ${list.length} cliente(s) inativo(s) agora`
        : `Disparar contato para ${list.length} lead(s)/cliente(s)`;
      next.rationale = preferInactive
        ? 'O padrão dos meses bons incluiu retorno da base. Estes contatos estão parados e já podem receber a mensagem de reativação.'
        : 'Há contatos prontos para aquecer o funil — a mensagem e a lista já vêm prontas para aprovar.';
    }

    if (action.type === 'journey_batch') {
      const list = (ops.staleLeads.length ? ops.staleLeads : ops.allTargets).slice(0, 10);
      next.targetsPreview = list;
      next.payload.clientIds = list.map((t) => t.clientId);
      next.payload.clients = list;
      next.payload.limit = list.length || 10;
      next.howToExecute = next.howToExecute.length
        ? next.howToExecute
        : [
          '1. Aprove para colocar estes leads na fila da jornada comercial.',
          '2. Abra a Jornada e siga o próximo passo de cada um (ligar / WhatsApp / oferta).',
          '3. Meta da semana: contatar todos da lista abaixo.',
        ];
      next.hrefHint = '/jornada';
      next.title = `Contatar ${list.length || 'os'} lead(s) parados na jornada`;
      next.rationale =
        'Leads parados viram venda quando há cadência. A lista abaixo já está pronta para entrar na fila.';
    }

    if (action.type === 'lead_gen_focus') {
      const leadHook = highTicket.slice(0, 2).join(' / ') || procHint;
      next.howToExecute = [
        `1. Crie um formulário curto com gancho na âncora: ${leadHook} (nome + WhatsApp + interesse).`,
        '2. Ou monte campanha/promoção com a mesma âncora em Marketing.',
        '3. Divulgue o link no Instagram / status / bio esta semana.',
        '4. Meta: leads novos entrando pelo procedimento que elevou os meses bons — não pelo ticket baixo.',
      ];
      next.payload.campaignBrief = {
        goal: 'captar leads novos',
        offerHint: leadHook,
        procedureNames: highTicket.slice(0, 3),
        channel: 'instagram_form',
      };
      next.payload.procedureNames = highTicket.slice(0, 3);
      next.suggestedMessage =
        `Queremos ajudar quem está pesquisando ${leadHook}. Deixe seu WhatsApp no formulário e retornamos com horários de avaliação.`;
      next.hrefHint = '/formularios/novo';
      next.title = highTicket.length
        ? `Criar captura de leads com âncora: ${highTicket.slice(0, 2).join(' / ')}`
        : 'Criar captura de leads (formulário ou campanha) esta semana';
      next.rationale =
        'Âncoras de ticket alto fazem sentido em captura e campanha. Upsell da agenda continua separado e contextual.';
    }

    if (action.type === 'upsell_focus') {
      // Upsell = hábito genérico e contextual — NÃO forçar âncora de ticket alto
      // em cima de atendimento barato (ex.: design R$40 → preenchimento R$800).
      next.payload.procedureNames = [];
      next.payload.upsellMode = 'contextual';
      next.howToExecute = [
        '1. Em todo horário já marcado, ofereça 1 complemento que faça sentido PARA AQUELE atendimento (mesma família / resultado / faixa próxima).',
        '2. Exemplos: design → tintura/acabamento; limpeza → máscara/peeling leve; toxina → área complementar — nunca pular de ticket baixo para âncora cara.',
        '3. Frase: “Dá para completar com X no mesmo horário — quer que eu reserve?”',
        '4. Meta: oferecer upsell em 100% da agenda (aceitou ou não). Âncoras de ticket alto ficam para campanha/lead — não para forçar aqui.',
      ];
      next.suggestedMessage =
        'Além do que você já vai fazer, dá para completar com um complemento rápido no mesmo horário. Quer que eu te mostre a opção?';
      next.hrefHint = '/';
      next.title = 'Oferecer upsell contextual em TODO atendimento da agenda';
      next.rationale =
        'Upsell impulsiona quando é hábito: complementar o que já está marcado com algo coerente. Âncora cara não é upsell de procedimento barato.';
    }

    if (action.type === 'procedure_push') {
      // Âncoras = campanhas, promoções e captura de leads — não upsell de agenda barata
      const procs = highTicket.slice(0, 5);
      next.payload.procedureNames = procs;
      next.payload.useFor = ['campaign', 'promotion', 'lead_capture'];
      next.howToExecute = [
        `1. Âncoras da semana (ticket alto dos meses bons): ${procs.slice(0, 3).join(', ') || 'procedimentos de maior valor'}.`,
        '2. Use em campanha, promoção e formulário de leads novos — não como upsell em cima de design/henna barato.',
        '3. Monte 1 oferta simples (âncora ou âncora + complemento coerente) para novos leads.',
        '4. Meta: leads e campanhas da semana girarem em torno dessas âncoras.',
      ];
      next.hrefHint = '/marketing/whatsapp-campanhas';
      next.title = procs.length
        ? `Usar âncoras em campanha/leads: ${procs.slice(0, 2).join(' + ')}`
        : 'Usar âncoras de ticket alto em campanha e leads';
      next.rationale =
        'Âncoras elevam faturamento quando puxam aquisição e promoção. Não substituem upsell contextual na agenda de ticket baixo.';
      next.suggestedMessage = '';
    }

    if (!next.howToExecute.length) {
      next.howToExecute = [
        '1. Leia o motivo desta ação (padrão dos meses bons).',
        '2. Aprove para materializar no sistema.',
        '3. Execute ainda esta semana e revise o resultado no próximo ciclo.',
      ];
    }

    enriched.push(next);
  }

  // Ensure at least one fully concrete reactivation/WA action when we have targets
  const hasPeopleAction = enriched.some((a) =>
    ['reactivation_focus', 'whatsapp_campaign_draft', 'journey_batch'].includes(a.type)
    && (a.targetsPreview || []).length
  );
  if (!hasPeopleAction && (ops.inactiveClients.length || ops.staleLeads.length)) {
    const list = ops.inactiveClients.length ? ops.inactiveClients : ops.staleLeads;
    enriched.unshift({
      localId: 'ops-reactivate-now',
      type: 'reactivation_focus',
      title: `Reativar ${list.length} cliente(s) inativo(s) agora`,
      rationale:
        'Sem ação na base, o playbook fica teórico. Estes contatos já estão prontos para mensagem.',
      expectedImpact: 'Receita da base ainda neste mês',
      priority: 95,
      hrefHint: '/marketing/whatsapp-campanhas',
      suggestedMessage: defaultReactivationMessage(list[0], procHint),
      howToExecute: [
        '1. Confira a lista.',
        '2. Aprove para gerar o rascunho de campanha WhatsApp.',
        '3. Revise e envie pelos canais da clínica.',
      ],
      targetsPreview: list.slice(0, 10),
      payload: {
        objective: 'reactivate',
        title: 'Reativação da base — playbook',
        clientIds: list.map((t) => t.clientId),
        clients: list,
        messageVariants: defaultCampaignMessages(procHint, 'reactivate'),
      },
      status: 'proposed',
    });
  }

  return dedupeProposedActions(enriched).slice(0, 8);
}

/**
 * Evita ações repetidas (ex.: Reativação + WhatsApp com o mesmo título/lista).
 */
function dedupeProposedActions(actions) {
  const list = Array.isArray(actions) ? [...actions] : [];
  const kept = [];
  const seenKeys = new Set();

  const clientFingerprint = (a) => {
    const ids = (a.payload?.clientIds || a.targetsPreview?.map((t) => t.clientId) || [])
      .map(String)
      .sort();
    return ids.slice(0, 12).join(',');
  };

  const normalizeTitle = (t) => String(t || '')
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim();

  // Preferência: reactivation_focus > whatsapp_campaign_draft quando ambos reativam a mesma base
  const rank = (a) => {
    if (a.type === 'reactivation_focus') return 3;
    if (a.type === 'journey_batch') return 2;
    if (a.type === 'whatsapp_campaign_draft') return 1;
    return 0;
  };

  list.sort((a, b) => (b.priority || 0) - (a.priority || 0) || rank(b) - rank(a));

  for (const action of list) {
    const titleKey = `title:${normalizeTitle(action.title)}`;
    const isReactivatePeople = (
      action.type === 'reactivation_focus'
      || (action.type === 'whatsapp_campaign_draft' && action.payload?.objective === 'reactivate')
    );
    const peopleKey = isReactivatePeople
      ? `reactivate:${clientFingerprint(action) || 'empty'}`
      : '';
    const typeKey = `${action.type}:${normalizeTitle(action.title)}`;

    if (seenKeys.has(titleKey) || (peopleKey && seenKeys.has(peopleKey)) || seenKeys.has(typeKey)) {
      continue;
    }

    // Se já temos reativação, não criar WhatsApp com o mesmo objetivo/lista
    if (
      action.type === 'whatsapp_campaign_draft'
      && action.payload?.objective === 'reactivate'
      && kept.some((k) => k.type === 'reactivation_focus')
    ) {
      continue;
    }

    seenKeys.add(titleKey);
    if (peopleKey) seenKeys.add(peopleKey);
    seenKeys.add(typeKey);
    kept.push(action);
  }

  return kept;
}

/**
 * Monta os movimentos do playbook na ordem do padrão detectado.
 * Nada é travado: upsell só entra se o sinal existir; ordem muda por caso.
 */
function buildPrioritizedPlaybookMoves({
  signals = [],
  highTicketProcedureNames = [],
  ops = {},
  actions = [],
} = {}) {
  const anchors = filterClientFacingProcedures(
    (highTicketProcedureNames || []).map((n) => ({ procedureName: n }))
  )
    .map((p) => p.procedureName)
    .filter(Boolean)
    .slice(0, 3);
  const a1 = anchors[0] || 'procedimento de ticket alto';
  const a2 = anchors[1] || null;
  const anchorList = anchors.length ? anchors.join(' + ') : 'âncoras de ticket alto';

  const inactiveCount = (ops.inactiveClients || []).length;
  const staleCount = (ops.staleLeads || []).length;
  const sampleName = firstName(
    (ops.inactiveClients || [])[0]?.name || (ops.allTargets || [])[0]?.name || 'cliente'
  );

  const sig = new Set(signals || []);
  const actionTypes = new Set((actions || []).map((a) => a.type));

  const wantUpsell = sig.has('upsell') || actionTypes.has('upsell_focus');
  const wantReact = sig.has('reactivation') || sig.has('returning_base')
    || actionTypes.has('reactivation_focus')
    || actionTypes.has('whatsapp_campaign_draft')
    || inactiveCount >= 3;
  const wantLeads = sig.has('new_clients') || actionTypes.has('lead_gen_focus');
  const wantJourney = sig.has('high_volume') || actionTypes.has('journey_batch') || staleCount >= 3;
  const wantAnchors = (sig.has('high_ticket') || anchors.length > 0)
    && (wantLeads || actionTypes.has('procedure_push') || !wantUpsell);

  /** @type {Array<{ key: string, weight: number, focus: string, stepText: string, title: string, action: string, checklist: string[], result: string, when: string }>} */
  const pool = [];

  if (wantLeads) {
    pool.push({
      key: 'leads',
      weight: 95 + (sig.has('new_clients') ? 5 : 0),
      focus: 'leads',
      cadence: 'Quando montar captura / campanha',
      stepText: `Criar campanhas/formulários de captura com gancho nas âncoras (${anchorList}).`,
      title: `Criar campanhas de captura com gancho em ${a1}${a2 ? ` (ou ${a2})` : ''}`,
      action: 'Use a âncora de ticket alto como herói da captura. Repita esse processo ao longo dos meses — não é “tarefa de uma terça”.',
      checklist: [
        `Gancho da captura = ${a1}`,
        'CTA com WhatsApp ou formulário',
        'Divulgar e renovar a campanha quando esfriar',
      ],
      result: 'Funil de leads novos alimentado pela âncora dos meses vencedores.',
    });
  }

  if (wantReact) {
    pool.push({
      key: 'reactivation',
      weight: 90 + (sig.has('reactivation') || sig.has('returning_base') ? 5 : 0) + Math.min(inactiveCount, 10),
      focus: 'reativação',
      cadence: 'Ritmo semanal / quinzenal',
      stepText: 'Reativar inativos com mensagem pronta em ritmo contínuo — a base puxou os meses bons.',
      title: 'Reativar a base inativa com mensagem pronta (ritmo contínuo)',
      action: `Liste inativos, envie retorno (ex.: ${sampleName}) e remarque. Âncora só se o perfil combinar — sem forçar.`,
      checklist: [
        'Manter lista de inativos atualizada',
        'Mensagem de retorno pronta',
        'Agendar quem responder',
      ],
      result: 'Base voltando a agenda em ritmo constante.',
    });
  }

  if (wantUpsell) {
    pool.push({
      key: 'upsell',
      weight: 88 + (sig.has('upsell') ? 8 : 0),
      focus: 'upsell',
      cadence: 'Hábito diário — todo atendimento na agenda',
      stepText: 'Em TODO procedimento da agenda, oferecer 1 upsell contextual (complemento coerente) — hábito contínuo, não dia fixo.',
      title: 'Em todo atendimento da agenda, oferecer upsell contextual',
      action: 'Sempre que houver agendamento: 1 complemento que combine com o marcado. Ex.: design → acabamento. Nunca âncora cara em cima de ticket baixo.',
      checklist: [
        'Vale para qualquer dia com agenda',
        'Complemento coerente com o procedimento marcado',
        'Registrar ofereceu / aceitou / recusou',
      ],
      result: 'Upsell vira rotina da clínica, não “passo da terça”.',
    });
  }

  if (wantJourney && !wantReact) {
    pool.push({
      key: 'journey',
      weight: 82 + (sig.has('high_volume') ? 5 : 0) + Math.min(staleCount, 8),
      focus: 'jornada',
      cadence: 'Ritmo semanal',
      stepText: 'Manter cadência na jornada: leads parados com próximo passo claro.',
      title: 'Manter cadência na jornada com leads parados',
      action: 'Avance o interesse atual em ritmo semanal. Âncoras entram só se o lead pediu ticket alto.',
      checklist: [
        'Revisar fila da jornada com frequência',
        'Definir próximo passo de cada lead',
        'Agendar quem responder',
      ],
      result: 'Fila da jornada sem acumulado parado.',
    });
  }

  // Âncoras em campanha: só se ticket alto importa e ainda não cobrimos via leads
  if (wantAnchors && !wantLeads) {
    pool.push({
      key: 'anchor_campaign',
      weight: 78 + (sig.has('high_ticket') ? 10 : 0),
      focus: 'âncoras',
      cadence: 'Quando montar promoção / campanha',
      stepText: `Usar âncoras de TICKET ALTO (${anchorList}) em campanha/promoção ao longo dos meses.`,
      title: `Montar campanhas/promoções com âncora ${a1}`,
      action: 'Âncoras elevam aquisição e promoção. Não são upsell de design/henna barato.',
      checklist: [
        `Oferta da campanha = ${a1}${a2 ? ` ou ${a2}` : ''}`,
        'Canal: WhatsApp / Instagram / status',
        'Renovar quando a campanha esfriar',
      ],
      result: 'Campanhas recorrentes com a âncora dos meses bons.',
    });
  } else if (wantAnchors && wantLeads) {
    // Leads já usa âncora; só um alinhamento curto se high_ticket for dominante
    if (sig.has('high_ticket') && pool.length < 2) {
      pool.push({
        key: 'anchor_align',
        weight: 70,
        focus: 'âncoras',
        cadence: 'Alinhamento inicial do ciclo',
        stepText: `Definir âncoras (${anchorList}) para campanha e leads — papel separado do upsell.`,
        title: `Definir âncoras do ciclo: ${anchorList}`,
        action: 'Combinar com o time: âncora = campanha/lead; upsell = complemento do atendimento marcado.',
        checklist: [
          `Listar âncoras: ${anchorList}`,
          'Combinar papéis com a equipe',
          'Usar nas próximas capturas/campanhas',
        ],
        result: 'Time alinhado no papel certo de cada procedimento.',
      });
    }
  }

  // Se quase nada disparou, monta 2 movimentos seguros (sem forçar upsell)
  if (!pool.length) {
    if (inactiveCount || staleCount) {
      pool.push({
        key: inactiveCount ? 'reactivation' : 'journey',
        weight: 80,
        focus: inactiveCount ? 'reativação' : 'jornada',
        cadence: 'Ritmo semanal',
        stepText: inactiveCount
          ? 'Reativar a base com mensagem pronta em ritmo contínuo.'
          : 'Manter cadência na jornada com leads parados.',
        title: inactiveCount
          ? 'Reativar a base inativa (ritmo contínuo)'
          : 'Manter cadência na jornada',
        action: 'Foque no motor que a clínica já tem parado: base ou fila.',
        checklist: ['Manter lista atualizada', 'Mensagem/próximo passo', 'Agendar respostas'],
        result: 'Contatos avançando de forma constante.',
      });
    }
    if (anchors.length) {
      pool.push({
        key: 'anchor_campaign',
        weight: 75,
        focus: 'âncoras',
        cadence: 'Quando montar campanha',
        stepText: `Usar âncoras (${anchorList}) em campanha ou formulário ao longo dos meses.`,
        title: `Campanhas com âncora ${a1}`,
        action: 'Herói de ticket alto para aquisição — não para upsell de ticket baixo.',
        checklist: [`Gancho = ${a1}`, 'Publicar', 'Renovar quando esfriar'],
        result: 'Oferta de âncora recorrente no ar.',
      });
    }
  }

  pool.sort((a, b) => b.weight - a.weight);
  const selected = pool.slice(0, 4);

  selected.push({
    key: 'review',
    weight: 0,
    focus: 'revisão',
    cadence: 'A cada ciclo (semanal / mensal)',
    stepText: 'Revisar se os mecanismos priorizados se repetiram — não só o total do caixa.',
    title: 'Revisar se os mecanismos se repetiram',
    action: `Cheque só o que entrou neste playbook (${selected.map((m) => m.focus).join(', ')}). Ajuste o próximo ciclo pelo que faltou.`,
    checklist: selected.map((m) => `Como está o ritmo de ${m.focus}?`),
    result: 'Próximo ciclo ajustado pelo mecanismo que faltou — sem dia da semana travado.',
  });

  return { anchors, anchorList, moves: selected };
}

function buildUniversalReplicableMethod(signals, topProcedureNames, ops = {}, actions = []) {
  const { moves } = buildPrioritizedPlaybookMoves({
    signals,
    highTicketProcedureNames: topProcedureNames,
    ops,
    actions,
  });
  return moves.filter((m) => m.key !== 'review').map((m) => m.stepText);
}

/**
 * Processo exemplo = passos contínuos do padrão (não calendário seg–sex).
 */
function buildExampleWeekStrategy({
  signals = [],
  highTicketProcedureNames = [],
  ops = {},
  actions = [],
} = {}) {
  const { anchors, moves } = buildPrioritizedPlaybookMoves({
    signals,
    highTicketProcedureNames,
    ops,
    actions,
  });

  const steps = moves.map((m, idx) => ({
    step: idx + 1,
    cadence: m.cadence || 'Processo contínuo',
    focus: m.focus,
    title: m.title,
    action: m.action,
    checklist: m.checklist,
    result: m.result,
    // legado UI (dias da semana)
    day: `Passo ${idx + 1}`,
    when: m.cadence || 'Processo contínuo',
    doThis: m.action,
  }));

  const focusList = moves.filter((m) => m.key !== 'review').map((m) => m.focus);
  const goalFocus = focusList.length
    ? focusList.join(' + ')
    : 'os mecanismos dos meses bons';

  return {
    title: 'Como aplicar: processo contínuo',
    subtitle: 'Passos para seguir ao longo dos meses — hábitos e ritmos, não um dia fixo da semana.',
    anchors,
    goal: `Repetir o que puxou os meses bons neste caso: ${goalFocus}.`,
    steps,
    days: steps,
  };
}

module.exports = {
  loadPlaybookOpsContext,
  enrichActionsForExecution,
  dedupeProposedActions,
  buildPrioritizedPlaybookMoves,
  buildUniversalReplicableMethod,
  buildExampleWeekStrategy,
  defaultReactivationMessage,
  defaultCampaignMessages,
};
