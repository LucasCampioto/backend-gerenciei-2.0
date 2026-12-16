/**
 * Repertório de táticas práticas do Check-up, por alavanca.
 * A IA escolhe e adapta daqui (com os números do período); o resumo por regras
 * usa direto. Cada tática é um passo que o dono consegue executar.
 */
const CHECKUP_PLAYBOOK = Object.freeze({
  materiais: [
    'Peça cotação a 2 ou 3 fornecedores dos 5 insumos mais caros e use a melhor proposta para negociar com o atual.',
    'Negocie desconto por volume ou contrato trimestral com o fornecedor principal (ex.: 5% a 10% fechando pedido maior).',
    'Defina a quantidade padrão de produto por procedimento e confira o consumo real no fim do mês.',
    'Controle validade e estoque mínimo no Estoque para não comprar repetido nem perder produto vencido.',
    'Agrupe compras em um dia fixo do mês para reduzir frete e compras por impulso.',
  ],
  descontos: [
    'Troque desconto em procedimento avulso por desconto em pacote (ex.: 3 sessões), que traz o cliente de volta.',
    'Defina um teto de desconto por venda e quem pode aprovar acima dele.',
    'Use cupom só em campanha com prazo e meça quantos clientes novos ele trouxe.',
    'Ofereça brinde de baixo custo (ex.: máscara pós-procedimento) no lugar de desconto em dinheiro.',
  ],
  comissoes: [
    'Revise a tabela de comissão por procedimento: comissão menor nos de margem apertada, maior nos de alto valor.',
    'Adote comissão escalonada por meta (ex.: % sobe só depois de bater a meta do mês).',
    'Calcule a comissão sobre o valor já sem taxa de cartão e sem desconto.',
  ],
  taxas: [
    'Ofereça um pequeno desconto ou brinde para pagamento no Pix e cadastre isso no atendimento.',
    'Renegocie as taxas da maquininha com o banco ou compare com outra operadora usando o seu volume mensal.',
    'Repasse o custo do parcelamento longo (acima de 3x) ou limite o número de parcelas sem juros.',
    'Evite link de pagamento quando o cliente está presente: ele costuma ter a taxa mais alta.',
  ],
  fixos: [
    'Liste os gastos fixos e marque o que pode ser cortado, renegociado ou trocado (internet, softwares, assinaturas).',
    'Renegocie o aluguel ou o contrato de serviços com base em proposta de concorrente.',
    'Aproveite horários ociosos da agenda com campanhas para diluir o custo fixo em mais atendimentos.',
  ],
  receita: [
    'Monte um pacote com o procedimento mais vendido + um complemento e ofereça a todos os clientes da semana.',
    'Reative clientes que não voltam há mais de 60 dias com uma mensagem pronta no WhatsApp.',
    'Peça indicação após cada atendimento com um benefício para quem indica e para o indicado.',
    'Revise preços dos procedimentos que estão abaixo do mercado usando o Simulador de preços.',
  ],
  recorrencia: [
    'Agende o retorno do cliente antes dele sair da clínica.',
    'Envie lembrete automático de retorno pelo WhatsApp no prazo de cada procedimento.',
    'Crie um plano de manutenção mensal com preço fechado para os procedimentos recorrentes.',
  ],
});

/** Alavanca de cada alerta das regras → táticas do repertório. */
const SIGNAL_LEVER = Object.freeze({
  prejuizo: 'fixos',
  receita_caiu: 'receita',
  margem_caiu: 'comissoes',
  taxas_altas: 'taxas',
  descontos_altos: 'descontos',
  fixos_pesados: 'fixos',
  baixa_recorrencia: 'recorrencia',
});

/** Título de ação por alavanca (usado no resumo por regras). */
const LEVER_ACTION_TITLE = Object.freeze({
  materiais: 'Baixar o custo com material',
  descontos: 'Controlar os descontos',
  comissoes: 'Rever a tabela de comissões',
  taxas: 'Pagar menos taxa de pagamento',
  fixos: 'Enxugar os gastos fixos',
  receita: 'Recuperar o faturamento',
  recorrencia: 'Fazer o cliente voltar',
});

function leverForSignal(signal) {
  if (!signal?.id) return null;
  if (signal.id.startsWith('anomalia_')) {
    return signal.id === 'anomalia_Material' ? 'materiais' : 'fixos';
  }
  return SIGNAL_LEVER[signal.id] || null;
}

function stepsForSignal(signal, max = 3) {
  const lever = leverForSignal(signal);
  return lever ? CHECKUP_PLAYBOOK[lever].slice(0, max) : [];
}

function actionTitleForSignal(signal) {
  const lever = leverForSignal(signal);
  return (lever && LEVER_ACTION_TITLE[lever]) || signal?.title || '';
}

module.exports = { CHECKUP_PLAYBOOK, LEVER_ACTION_TITLE, leverForSignal, stepsForSignal, actionTitleForSignal };
