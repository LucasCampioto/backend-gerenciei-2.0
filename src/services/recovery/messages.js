/**
 * Modelos de mensagem por gatilho. Usados quando a IA está desligada,
 * demora ou falha: o painel nunca fica sem mensagem.
 */

function firstName(name = '') {
  return String(name).trim().split(/\s+/)[0] || '';
}

function pick(list, seed) {
  return list[Math.abs(seed) % list.length];
}

function hashSeed(text = '') {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
  return h;
}

const TEMPLATES = {
  due_return: [
    (c) => `Oi ${c.name}! Já está no período de retorno do seu ${c.proc}. Quer que eu veja um horário pra você essa semana?`,
    (c) => `${c.name}, tudo bem? Estava organizando a agenda e lembrei do seu retorno de ${c.proc}. Posso reservar um horário?`,
    (c) => `Oi ${c.name}! Como está o resultado do ${c.proc}? Já é um bom momento para retocar e manter o efeito. Quer marcar?`,
  ],
  homecare_refill: [
    (c) => `Oi ${c.name}! Como está indo com o ${c.proc}? Ele já deve estar acabando. Quer que eu separe outro pra você?`,
    (c) => `${c.name}, tudo bem? Passando para saber se o ${c.proc} está chegando ao fim. Posso deixar a reposição separada?`,
  ],
  simulation_open: [
    (c) => `Oi ${c.name}! Lembrei da sua simulação de ${c.proc}. Ficou alguma dúvida que eu possa te ajudar a resolver?`,
    (c) => `${c.name}, tudo bem? Aquele resultado da simulação de ${c.proc} ficou lindo. Quer que eu veja um horário pra gente começar?`,
  ],
  proposal_stalled: [
    (c) => `Oi ${c.name}! Queria saber se ficou alguma dúvida sobre a proposta que conversamos. Posso te ajudar em algo?`,
    (c) => `${c.name}, tudo bem? Fiquei pensando na nossa conversa. O que está pesando mais para decidir: valor, momento ou alguma dúvida?`,
  ],
  followup_due: [
    (c) => `Oi ${c.name}! Combinamos de voltar a conversar por agora. Como você está? Ainda faz sentido seguirmos?`,
    (c) => `${c.name}, tudo bem? Passando como combinamos. Conseguiu pensar sobre o que conversamos?`,
  ],
  no_show: [
    (c) => `Oi ${c.name}! Sentimos sua falta no horário marcado. Aconteceu alguma coisa? Posso te encaixar em outro dia?`,
    (c) => `${c.name}, tudo bem com você? Vi que não conseguiu vir. Quer que eu veja um novo horário?`,
  ],
  form_followup: [
    (c) => `Oi ${c.name}! Vi suas respostas no formulário e queria te ajudar. Posso te explicar o que faria mais sentido pra você?`,
    (c) => `${c.name}, obrigada por responder o formulário! Separei umas ideias pro seu caso. Quer que eu te conte?`,
  ],
  magnet_lead: [
    (c) => `Oi ${c.name}! Vi que você acessou nosso material. Ficou alguma dúvida? Posso te ajudar a entender o que faz sentido pra você.`,
    (c) => `${c.name}, tudo bem? Que bom que você se interessou pelo nosso conteúdo! Quer marcar uma avaliação sem compromisso?`,
  ],
  stale_lead: [
    (c) => `Oi ${c.name}! Ainda tem interesse em ${c.proc}? Posso te ajudar com qualquer dúvida.`,
    (c) => `${c.name}, tudo bem? Ficou alguma dúvida da nossa conversa que eu possa esclarecer?`,
  ],
  lost_retry: [
    (c) => `Oi ${c.name}! Muita coisa mudou por aqui desde a nossa última conversa. Ainda faz sentido falarmos sobre ${c.proc}?`,
    (c) => `${c.name}, lembrei de você! Se quiser retomar a conversa, estou por aqui, sem compromisso. Topa?`,
  ],
  one_visit: [
    (c) => `Oi ${c.name}! Como ficou o resultado do ${c.proc}? Adoraria te ver de novo por aqui.`,
    (c) => `${c.name}, tudo bem? Queria saber como você está depois do ${c.proc}. Quer que eu te mostre o que combina como próximo passo?`,
  ],
  inactive: [
    (c) => `Oi ${c.name}! Lembrei de você esses dias. Temos novidades por aqui e horários essa semana. Quer que eu te conte?`,
    (c) => `${c.name}, tudo bem? Como está o resultado do ${c.proc}? Seria ótimo te ver de novo. Bora marcar?`,
  ],
  next_procedure: [
    (c) => `Oi ${c.name}! Como está o resultado? Pensando no que você fez, ${c.proc} combina muito para potencializar. Quer saber mais?`,
    (c) => `${c.name}, tudo bem? Tenho uma sugestão que complementa seu último procedimento: ${c.proc}. Posso te explicar?`,
  ],
  ask_referral: [
    (c) => `Oi ${c.name}! Como está o resultado do ${c.proc}? Se você gostou, tem alguma amiga que também ia amar? Indicando, as duas ganham um mimo.`,
    (c) => `${c.name}, que bom ter você aqui! Se ficou feliz com o resultado, me indica uma amiga? Ela vai ser muito bem cuidada.`,
  ],
  birthday: [
    (c) => `Parabéns, ${c.name}! Que seu novo ano seja lindo. Preparamos um mimo especial pra você no mês do seu aniversário.`,
    (c) => `Feliz aniversário, ${c.name}! Pra comemorar, separei uma condição especial pra você esse mês. Quer saber?`,
  ],
};

function templateMessage(target, { variant = 0 } = {}) {
  const list = TEMPLATES[target.trigger] || TEMPLATES.stale_lead;
  const ctx = {
    name: firstName(target.name) || 'tudo bem',
    proc: target.procedureName || (target.lastProcedures || [])[0] || 'o que conversamos',
  };
  const fn = pick(list, hashSeed(`${target.clientId}:${target.trigger}`) + variant);
  return fn(ctx);
}

module.exports = {
  templateMessage,
  firstName,
};
