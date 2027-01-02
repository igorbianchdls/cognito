// Regras de ordens de serviço (catálogo: ordens-servico.md). Funções puras.
import { ok, recusa, type Recusa, type Resultado } from './resultado'

export type AcaoOS = 'aprovar' | 'iniciar' | 'concluir' | 'cancelar'

/** OS-03: de qual situação cada ação parte e para qual vai. Concluída e cancelada não mudam mais. */
export const TRANSICOES_OS: Record<AcaoOS, Record<string, string>> = {
  aprovar: { rascunho: 'aprovada', orcamento_pendente: 'aprovada' },
  iniciar: { aprovada: 'em_execucao' },
  concluir: { em_execucao: 'concluida' },
  cancelar: { rascunho: 'cancelada', orcamento_pendente: 'cancelada', aprovada: 'cancelada', em_execucao: 'cancelada' },
}

/** OS-03: a próxima situação da OS, ou a recusa quando a ação não vale para a situação atual. */
export function proximaSituacaoOS(acao: string, situacao: string): { ok: true; proxima: string } | Recusa {
  const proxima = TRANSICOES_OS[acao as AcaoOS]?.[situacao]
  return proxima ? { ok: true, proxima } : recusa('OS-03', 'Ação indisponível para a situação atual.', { codigo: 'INVALID_STATE', status: 409 })
}

export type PecaEmFalta = { produto_id: number; produto: string; quantidade: number; falta: number }

/**
 * OS-05: onde as peças da OS precisam estar em cada situação. Aprovada ou em execução: reservadas. Concluída: fora do estoque.
 * Com a venda da OS confirmada é a venda que reserva e baixa, e a OS não segura mais nada.
 */
export function estoqueEsperadoDaOS(dados: { situacao: string; vendaConfirmada: boolean }): 'nada' | 'reservado' | 'baixado' {
  if (dados.vendaConfirmada) return 'nada'
  if (dados.situacao === 'concluida') return 'baixado'
  return dados.situacao === 'aprovada' || dados.situacao === 'em_execucao' ? 'reservado' : 'nada'
}

/** OS-11: a OS só conclui com todas as peças disponíveis, porque elas saem do estoque nessa hora. `motivo` diz a peça e o saldo. */
export function recusaPecasDaConclusao(motivo: string): Recusa {
  return recusa('OS-11', `As peças saem do estoque quando a ordem é concluída. ${motivo} Registre a entrada da peça e conclua de novo.`, { codigo: 'STOCK_OPERATION_INVALID', status: 409 })
}

/** OS-12: peças já usadas na OS concluída não ficam "para entregar depois" na venda. */
export function validarEntregaDaVendaDeOS(dados: { entregarDepois: boolean; pecasJaUsadas: boolean }): Resultado {
  return dados.entregarDepois && dados.pecasJaUsadas
    ? recusa('OS-12', 'As peças desta venda já saíram do estoque na conclusão da ordem de serviço. Confirme sem "Entregar depois".', { codigo: 'INVALID_STATE', status: 409 }) : ok()
}

export type FaturamentoOS = 'a_faturar' | 'em_rascunho' | 'faturada'
/** OS-13: a OS concluída só está faturada com a venda confirmada; venda em rascunho ainda não gerou nada a receber. */
export const FATURAMENTO_OS: Record<FaturamentoOS, string> = { a_faturar: 'Falta gerar a venda', em_rascunho: 'Falta confirmar a venda', faturada: 'Faturada' }
