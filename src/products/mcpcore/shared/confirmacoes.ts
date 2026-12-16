/**
 * Quando a IA mostra uma prévia antes de gravar no ERP. Cada pessoa escolhe um nível (e, se quiser, um nível por
 * área) em Configurações › IA e chat; dono ou administrador pode exigir prévia em áreas, para todos da empresa.
 *
 * Cada gravação tem um peso:
 * - rascunho: cria ou edita algo que ainda pode ser revisto (cadastro, venda em rascunho, nota não emitida);
 * - efeito: muda o estado do negócio, mas sem sair da empresa nem ser irreversível (confirmar venda, lançar conta);
 * - sensivel: dinheiro, documento fiscal, mensagem para fora, exclusão, cancelamento, estorno ou período contábil.
 *
 * Níveis: cuidadoso mostra prévia sempre; equilibrado só grava direto o que é rascunho; direto só pede prévia no que
 * é sensível. O mínimo da empresa sempre vence a escolha da pessoa. Pelo chat só se aperta (somente_previa).
 */
export const NIVEIS_CONFIRMACAO = ['cuidadoso','equilibrado','direto'] as const
export type NivelConfirmacao = typeof NIVEIS_CONFIRMACAO[number]
export const NIVEL_PADRAO: NivelConfirmacao = 'equilibrado'

export const AREAS_CONFIRMACAO = ['cadastros','comercial','estoque','financeiro','fiscal','exclusoes'] as const
export type AreaConfirmacao = typeof AREAS_CONFIRMACAO[number]
export type PesoGravacao = 'rascunho' | 'efeito' | 'sensivel'

export const NOMES_NIVEIS: Record<NivelConfirmacao,{titulo:string;resumo:string}> = {
  cuidadoso: { titulo: 'Cuidadoso', resumo: 'A IA mostra uma prévia e espera seu “confirmar” em tudo que grava.' },
  equilibrado: { titulo: 'Equilibrado', resumo: 'Rascunhos e cadastros vão direto. Prévia no que muda o negócio: confirmar venda, lançar conta, mexer no estoque.' },
  direto: { titulo: 'Direto', resumo: 'A IA faz o que você pediu. Prévia só no que é sensível: emitir ou cancelar nota, pagar, receber, excluir, enviar e-mail.' },
}
export const NOMES_AREAS: Record<AreaConfirmacao,{titulo:string;exemplos:string}> = {
  cadastros: { titulo: 'Cadastros', exemplos: 'clientes, produtos, contas, tabelas de preço' },
  comercial: { titulo: 'Vendas e compras', exemplos: 'pedidos, orçamentos, contratos, ordens de serviço' },
  estoque: { titulo: 'Estoque', exemplos: 'movimentação, transferência, inventário, recebimento' },
  financeiro: { titulo: 'Financeiro', exemplos: 'contas a pagar e receber, baixas, transferências, fechamento' },
  fiscal: { titulo: 'Notas fiscais', exemplos: 'criar, emitir, cancelar e enviar notas' },
  exclusoes: { titulo: 'Exclusões e cancelamentos', exemplos: 'excluir, cancelar, estornar, devolver' },
}

type Classe = { area: AreaConfirmacao; peso: PesoGravacao }
const c = (area: AreaConfirmacao, peso: PesoGravacao): Classe => ({ area, peso })
const SAIDA = c('exclusoes','sensivel')

// Ferramenta → área e peso. Quando o tipo muda o peso (ex.: cancelar um orçamento), vale a entrada por tipo.
const POR_FERRAMENTA: Record<string, Classe> = {
  // Cadastros
  criar_cadastro: c('cadastros','rascunho'), editar_cadastro: c('cadastros','rascunho'), criar_conta_contabil: c('cadastros','rascunho'),
  criar_local_estoque: c('cadastros','rascunho'), criar_conversao_unidade: c('cadastros','rascunho'), criar_kit: c('cadastros','rascunho'),
  criar_tabela_preco: c('cadastros','rascunho'), alterar_tabela_preco: c('cadastros','rascunho'), criar_regra_comissao: c('cadastros','rascunho'),
  salvar_forma_pagamento: c('cadastros','rascunho'), anexar_arquivo: c('cadastros','rascunho'), importar_cadastros: c('cadastros','efeito'),
  // Vendas e compras
  criar_venda: c('comercial','rascunho'), editar_venda: c('comercial','rascunho'), criar_compra: c('comercial','rascunho'),
  editar_compra: c('comercial','rascunho'), criar_ordem_servico: c('comercial','rascunho'), editar_ordem_servico: c('comercial','rascunho'),
  converter_ordem_servico: c('comercial','rascunho'), converter_orcamento: c('comercial','rascunho'),
  arquivar_documento_comercial: c('comercial','rascunho'), definir_meta_venda: c('comercial','rascunho'), gerar_cotacoes_sugestao: c('comercial','rascunho'),
  confirmar_venda: c('comercial','efeito'), confirmar_compra: c('comercial','efeito'), atender_venda: c('comercial','efeito'),
  criar_contrato: c('comercial','efeito'), alterar_contrato: c('comercial','efeito'), alterar_orcamento: c('comercial','efeito'),
  alterar_ordem_servico: c('comercial','efeito'), alterar_recorrencia: c('comercial','efeito'), usar_credito_devolucao: c('comercial','efeito'),
  atualizar_entregas: c('comercial','efeito'),
  // Estoque
  movimentar_estoque: c('estoque','efeito'), transferir_estoque: c('estoque','efeito'), registrar_inventario: c('estoque','efeito'),
  receber_compra: c('estoque','efeito'),
  // Financeiro
  criar_titulo: c('financeiro','efeito'), editar_titulo: c('financeiro','efeito'), efetivar_previsao: c('financeiro','efeito'),
  renegociar_parcelas: c('financeiro','efeito'), lancar_cartao_corporativo: c('financeiro','efeito'), criar_emprestimo: c('financeiro','efeito'),
  fechar_fatura_cartao: c('financeiro','efeito'), salvar_orcamento_anual: c('financeiro','rascunho'),
  salvar_cartao_corporativo: c('financeiro','rascunho'), configurar_lembretes_cobranca: c('financeiro','rascunho'),
  registrar_baixa: c('financeiro','sensivel'), transferir_entre_contas: c('financeiro','sensivel'), pagar_comissoes: c('financeiro','sensivel'),
  fechar_periodo: c('financeiro','sensivel'), reabrir_periodo: c('financeiro','sensivel'), enviar_lembrete_cobranca: c('financeiro','sensivel'),
  decidir_aprovacao: c('financeiro','sensivel'), configurar_aprovacoes: c('financeiro','sensivel'),
  // Fiscal
  criar_nota_servico: c('fiscal','rascunho'), editar_nota_servico: c('fiscal','rascunho'), consultar_nota_servico: c('fiscal','efeito'),
  importar_nota_compra: c('fiscal','efeito'), emitir_nota_servico: c('fiscal','sensivel'), cancelar_nota_servico: c('fiscal','sensivel'),
  enviar_nota_email: c('fiscal','sensivel'),
  // Exclusões, cancelamentos e devoluções
  excluir_cadastro: SAIDA, excluir_venda: SAIDA, excluir_compra: SAIDA, excluir_titulo: SAIDA, excluir_nota_servico: SAIDA,
  cancelar_venda: SAIDA, cancelar_compra: SAIDA, estornar_pagamento: SAIDA, registrar_devolucao: SAIDA, devolver_compra: SAIDA,
}
const POR_TIPO: Record<string, Classe> = {
  encerrar_contrato: SAIDA, cancelar_orcamento: SAIDA, recusar_orcamento: SAIDA, cancelar_ordem_servico: SAIDA,
  enviar_orcamento: c('comercial','sensivel'),
}

/** Área e peso de uma gravação; null para ferramentas fora da política (fluxos em lote e outros produtos). */
export function classificarGravacao(ferramenta: string, tipo?: string | null): Classe | null {
  return (tipo ? POR_TIPO[tipo] : undefined) ?? POR_FERRAMENTA[ferramenta] ?? null
}
export const ferramentasClassificadas = () => Object.keys(POR_FERRAMENTA)

export type PreferenciaPessoa = { nivel: NivelConfirmacao; areas: Partial<Record<AreaConfirmacao, NivelConfirmacao>> }
export type PisoEmpresa = Partial<Record<AreaConfirmacao, boolean>>

/** O nível que vale para a pessoa numa área, já com o mínimo da empresa. */
export function nivelEfetivo(area: AreaConfirmacao, pessoa: PreferenciaPessoa | null, piso: PisoEmpresa | null): NivelConfirmacao {
  if (piso?.[area]) return 'cuidadoso'
  return pessoa?.areas?.[area] ?? pessoa?.nivel ?? NIVEL_PADRAO
}

/** Se a gravação precisa de prévia. Ferramentas fora da política sempre pedem. */
export function precisaPrevia(classe: Classe | null, pessoa: PreferenciaPessoa | null, piso: PisoEmpresa | null): boolean {
  if (!classe) return true
  const nivel = nivelEfetivo(classe.area, pessoa, piso)
  if (nivel === 'cuidadoso') return true
  if (nivel === 'equilibrado') return classe.peso !== 'rascunho'
  return classe.peso === 'sensivel'
}

function nivelValido(valor: unknown): valor is NivelConfirmacao {
  return typeof valor === 'string' && (NIVEIS_CONFIRMACAO as readonly string[]).includes(valor)
}
/** Lê preferência salva (ou enviada pela tela), descartando o que não for nível ou área conhecidos. */
export function normalizarPreferencia(valor: { nivel?: unknown; areas?: unknown } | null | undefined): PreferenciaPessoa {
  const areas: PreferenciaPessoa['areas'] = {}
  const bruto = valor?.areas && typeof valor.areas === 'object' ? valor.areas as Record<string, unknown> : {}
  for (const area of AREAS_CONFIRMACAO) if (nivelValido(bruto[area])) areas[area] = bruto[area] as NivelConfirmacao
  return { nivel: nivelValido(valor?.nivel) ? valor!.nivel as NivelConfirmacao : NIVEL_PADRAO, areas }
}
export function normalizarPiso(valor: unknown): PisoEmpresa {
  const bruto = valor && typeof valor === 'object' ? valor as Record<string, unknown> : {}
  const piso: PisoEmpresa = {}
  for (const area of AREAS_CONFIRMACAO) if (bruto[area] === true) piso[area] = true
  return piso
}
