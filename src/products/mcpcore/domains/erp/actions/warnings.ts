// Avisos da prévia: situações permitidas que merecem atenção antes de confirmar (não bloqueiam).
import { readFiscalConfig } from '@/products/erp/server/fiscal/acesso'
import { runQuery } from '@/lib/postgres'
import { accountBalance } from '@/products/erp/server/financeiro/bankRules'
import { avisoTituloParecidoComVenda } from '@/products/erp/regras/contas-receber'
import { avisoSaldoNegativo } from '@/products/erp/regras/contas-bancarias'
import { erpToday } from '@/products/erp/server/core/businessDate'
import type { Proposal } from '../schemas/actionContracts'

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
  if (proposal.tipo === 'venda' || proposal.tipo === 'editar_venda' || proposal.tipo === 'confirmar_venda') {
    // Sem categoria a receita entra na DRE como "Não classificado"; venda com data futura não confirma antes do dia (VD-29).
    const [venda] = dados.registro_id ? await runQuery<{ categoria_id: string | null; data_venda: unknown }>('SELECT categoria_id, data_venda::text AS data_venda FROM erp.vendas WHERE empresa_id=$1 AND id=$2', [tenantId, dados.registro_id]) : []
    // VD-66: a venda nova sem categoria usa a padrão da empresa, se houver.
    const itens = Array.isArray(dados.itens) ? dados.itens as Array<{ tipo?: string }> : []
    const coluna = itens.length && itens.every(item => item.tipo === 'servico') ? 'categoria_venda_servico_id' : 'categoria_venda_produto_id'
    const padrao = proposal.tipo === 'venda' && !dados.categoria_id ? (await runQuery<{ id: string | null }>(`SELECT ${coluna} AS id FROM erp.configuracoes_empresa WHERE empresa_id=$1`, [tenantId]))[0]?.id : null
    if (!(dados.categoria_id ?? venda?.categoria_id ?? padrao)) avisos.push('Venda sem categoria: a receita vai aparecer como "Não classificado" na DRE. Informe categoria_id (categoria de receita) na venda.')
    if (proposal.tipo !== 'confirmar_venda' && String(dados.data_venda ?? venda?.data_venda ?? '') > erpToday()) avisos.push('A data da venda é futura: ela só poderá ser confirmada a partir desse dia.')
  }
  if (proposal.tipo === 'transferencia_financeira') {
    // CB-10: saldo do ERP na conta de origem depois da transferência.
    const origem = Number(dados.conta_origem_id)
    const [conta] = await runQuery<{ nome: string }>('SELECT nome FROM erp.contas_financeiras WHERE empresa_id=$1 AND id=$2', [tenantId, origem])
    const saldo = await accountBalance(tenantId, origem)
    const aviso = saldo == null || !conta ? null : avisoSaldoNegativo({ conta: conta.nome, saldo, valor: Number(dados.valor) })
    if (aviso) avisos.push(aviso)
  }
  if (proposal.tipo.endsWith('nota_servico')) {
    // NFS-e: a nota segue o provedor da empresa (rascunho novo) ou o da própria nota. Real em produção vai à prefeitura.
    const [row] = dados.registro_id
      ? await runQuery<{ provedor: string | null; ambiente: string | null }>('SELECT provedor, ambiente FROM erp.notas_fiscais WHERE empresa_id=$1 AND id=$2', [tenantId, dados.registro_id])
      : await readFiscalConfig<{ provedor: string | null; ambiente: string | null }>(null, 'SELECT provedor, ambiente FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC, id LIMIT 1', [tenantId])
    const real = Boolean(row?.provedor && row.provedor !== 'simulador_local')
    const acao = proposal.tipo === 'simular_nota_servico' ? 'Será enviada à prefeitura pelo provedor.' : proposal.tipo === 'cancelar_nota_servico' ? 'O cancelamento será pedido à prefeitura pelo provedor.' : proposal.tipo === 'consultar_resultado_nota_servico' ? 'Consulta o retorno no provedor; não reenvia a nota.' : 'Ainda não envia nada; a emissão é um passo separado.'
    avisos.push(!real ? 'SIMULAÇÃO - SEM VALIDADE FISCAL.' : row?.ambiente === 'producao' ? `NOTA REAL - COM VALIDADE FISCAL (produção). ${acao}` : `NOTA REAL DE TESTE (homologação do provedor), sem valor fiscal. ${acao}`)
  }
  return avisos
}
