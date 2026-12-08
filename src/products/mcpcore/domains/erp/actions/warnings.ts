// Avisos da prévia: situações permitidas que merecem atenção antes de confirmar (não bloqueiam).
import { runQuery } from '@/lib/postgres'
import { accountBalance } from '@/products/erp/server/financeiro/bankRules'
import { avisoTituloParecidoComVenda } from '@/products/erp/regras/contas-receber'
import { avisoSaldoNegativo } from '@/products/erp/regras/contas-bancarias'
import type { Proposal } from '../schemas/actionContracts'

type FiscalMode = { modo: 'real' | 'simulacao'; provedor: string; ambiente: 'homologacao' | 'producao' }
const PROVEDORES: Record<string, string> = { notaas: 'Notaas' }

/** Nota real ou simulada: a da nota (pelo registro) ou, para criar, a da configuração fiscal da empresa. */
export async function fiscalModeFor(tenantId: number, proposal: Proposal): Promise<FiscalMode | null> {
  if (!/nota_servico$/.test(proposal.tipo)) return null
  const dados = proposal.dados as Record<string, unknown>
  const [row] = 'registro_id' in dados
    ? await runQuery<{ provedor: string | null; ambiente: string | null }>(`SELECT provedor, ambiente FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2`, [tenantId, dados.registro_id])
    : await runQuery<{ provedor: string | null; ambiente: string | null }>(`SELECT provedor, ambiente FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC, id LIMIT 1`, [tenantId])
  const provedor = row?.provedor || 'simulador_local'
  return { modo: provedor === 'simulador_local' ? 'simulacao' : 'real', provedor, ambiente: row?.ambiente === 'producao' ? 'producao' : 'homologacao' }
}

/** Avisos de nota real: deixam claro, antes de confirmar, o que vai (ou não) à prefeitura. */
export function fiscalWarnings(proposal: Proposal, fiscal: FiscalMode | null): string[] {
  if (!fiscal || fiscal.modo !== 'real') return []
  const onde = `${PROVEDORES[fiscal.provedor] || fiscal.provedor}, ambiente de ${fiscal.ambiente === 'producao' ? 'produção (com validade fiscal)' : 'homologação (teste, sem validade fiscal)'}`
  if (proposal.tipo === 'nota_servico' || proposal.tipo === 'editar_nota_servico')
    return [`NOTA REAL: esta empresa emite pela ${onde}. O rascunho fica só no ERP; nada vai à prefeitura até a emissão.`]
  if (proposal.tipo === 'simular_nota_servico')
    return [`NOTA REAL: ao confirmar, a nota é enviada à prefeitura pela ${onde}. A Notaas já conferiu os dados nesta prévia, sem emitir.`]
  if (proposal.tipo === 'cancelar_nota_servico')
    return [`NOTA REAL: o pedido de cancelamento vai à prefeitura pela ${onde}. Ela pode demorar ou recusar; a nota segue emitida até a confirmação.`]
  if (proposal.tipo === 'consultar_resultado_nota_servico') return [`NOTA REAL: consulta a situação na ${onde}.`]
  return []
}

export async function proposalWarnings(tenantId: number, proposal: Proposal): Promise<string[]> {
  const avisos: string[] = []
  const dados = proposal.dados as Record<string, unknown>
  if (proposal.tipo === 'conta_receber' && dados.cliente_id && dados.valor_total) {
    // CR-03: venda confirmada do mesmo cliente, mesmo total, a até 60 dias da competência do título.
    const vendas = await runQuery<{ numero: string; total: string }>(
      `SELECT numero, total FROM erp.vendas WHERE empresa_id=$1 AND cliente_id=$2 AND tipo_documento='venda' AND status='confirmada'
         AND excluido_em IS NULL AND total=$3::numeric AND abs(data_venda - coalesce($4::date, CURRENT_DATE)) <= 60
       ORDER BY data_venda DESC LIMIT 3`,
      [tenantId, dados.cliente_id, dados.valor_total, dados.data_competencia || null])
    const aviso = avisoTituloParecidoComVenda({ vendas: vendas.map(venda => ({ numero: venda.numero, total: Number(venda.total) })) })
    if (aviso) avisos.push(aviso)
  }
  if (proposal.tipo === 'transferencia_financeira') {
    // CB-10: saldo do ERP na conta de origem depois da transferência.
    const origem = Number(dados.conta_origem_id)
    const [conta] = await runQuery<{ nome: string }>('SELECT nome FROM erp.contas_financeiras WHERE empresa_id=$1 AND id=$2', [tenantId, origem])
    const saldo = await accountBalance(tenantId, origem)
    const aviso = saldo == null || !conta ? null : avisoSaldoNegativo({ conta: conta.nome, saldo, valor: Number(dados.valor) })
    if (aviso) avisos.push(aviso)
  }
  return avisos
}
