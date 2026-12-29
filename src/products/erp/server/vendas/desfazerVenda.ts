// Desfazer uma venda já entregue, paga e com nota (VD-60 a VD-62): cancela as notas, estorna os recebimentos, devolve o
// estoque e cancela a venda. Vale para produtos, serviços e venda mista, com ou sem PDV.
//
// As notas são canceladas na SEFAZ ou na prefeitura, fora de transação. Por isso há três passos, e a venda guarda em
// `desfazer_etapa` onde parou: repetir a operação continua dali, sem estornar nem devolver duas vezes.
import { isErpDelegated, runErpSystemEffects, runWithErpTransactionClient, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import { conferirVersao } from '../../regras/geral'
import { validarCancelamentoVenda, validarNotasCanceladas, validarNotasCancelaveis } from '../../regras/vendas'
import { exigirRegra } from '../core/exigirRegra'
import { createFinalStockDocument } from '../estoque/stockRepository'
import { reverseErpPayment } from '../financeiro/receivablesPayablesRepository'
import { actOnProductInvoice, refreshProductInvoice } from '../fiscal/nfe/productInvoiceRepository'
import { actOnServiceInvoice, refreshProviderNote } from '../fiscal/nfse/serviceInvoiceRepository'
import { cancelLockedSale } from './salesRepository'
import { marcarEstornoExterno } from './estornoExterno'

type Row = Record<string, unknown>
export type PagamentoDesfeito = { pagamento_id: number; estorno_id: number; valor: number; conta_id: number; metodo_id: number | null; externo: boolean }
export type EntradaDesfazer = {
  empresa: number; pessoa: number; venda: number; motivo: string; versao?: number
  /** Roda quando a venda é marcada como "desfazendo", na mesma transação: o PDV gasta a autorização e devolve quem autorizou. */
  aoIniciar?: (client: SQLClient) => Promise<number>
  /** Roda na transação final, depois dos estornos: o PDV registra a saída do dinheiro no turno. Também roda no ensaio. */
  aoConcluir?: (client: SQLClient, pagamentos: PagamentoDesfeito[]) => Promise<void>
}
export type ResultadoDesfazer = { id: string; situacao: 'concluido' | 'aguardando_nota'; mensagem: string; estornos_pendentes: number }

class Ensaio extends Error {}

const NOTAS_ATIVAS = `SELECT id, tipo, numero, status, versao, coalesce(autorizada_em, emitida_em) AS autorizada_em, (resposta_provedor #>> '{cancelamento,pendente}') = 'true' AS pendente
  FROM erp.notas_fiscais WHERE empresa_id = $1 AND venda_id = $2 AND excluido_em IS NULL AND status NOT IN ('cancelada', 'falha', 'rascunho')
  ORDER BY (tipo NOT IN ('nfe', 'nfce')) DESC, id` // A NFS-e vai primeiro: a resposta da prefeitura é a menos previsível.
const notasAtivas = async (client: Pick<SQLClient, 'query'>, empresa: number, venda: number) => (await client.query(NOTAS_ATIVAS, [empresa, venda])).rows

const RECEBIMENTOS = `SELECT p.id, p.valor_liquido::float AS valor, p.conta_financeira_id, p.metodo_pagamento_id FROM erp.pagamentos p
  JOIN erp.contas_receber_parcelas x ON x.empresa_id = p.empresa_id AND x.id = p.conta_receber_parcela_id
  JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
  WHERE p.empresa_id = $1 AND c.venda_id = $2 AND p.excluido_em IS NULL AND p.estornado_em IS NULL AND p.estorno_de_pagamento_id IS NULL ORDER BY p.id`

async function travarVenda(client: SQLClient, empresa: number, venda: number) {
  const row = (await client.query(`SELECT id, numero, cliente_id, status, tipo_documento, versao, desfazer_etapa, desfazer_motivo FROM erp.vendas
    WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE`, [empresa, venda])).rows[0]
  if (!row) throw new ErpDomainError('NOT_FOUND', 'Venda não encontrada.', 404)
  if (row.status !== 'cancelada' && (row.tipo_documento !== 'venda' || row.status !== 'confirmada'))
    throw new ErpDomainError('INVALID_STATE', 'Só dá para desfazer uma venda confirmada.', 409)
  return row
}

/** Estorna, devolve o estoque e cancela a venda, na transação de quem chama. */
async function reverter(client: SQLClient, entrada: EntradaDesfazer, venda: Row, ensaio: boolean) {
  const { empresa, pessoa } = entrada, id = Number(venda.id), motivo = entrada.motivo, desfeitos: PagamentoDesfeito[] = []
  const autor = { tenantId: empresa, actorId: pessoa }
  const recebimentos = (await client.query(RECEBIMENTOS, [empresa, id])).rows
  for (const p of recebimentos) {
    const { reversal } = await reverseErpPayment({ ...autor, id: Number(p.id), idempotencyKey: `desfazer:${id}:pagamento:${p.id}`, reason: motivo })
    const estorno = Number((reversal as Row).id)
    desfeitos.push({ pagamento_id: Number(p.id), estorno_id: estorno, valor: Number(p.valor), conta_id: Number(p.conta_financeira_id),
      metodo_id: p.metodo_pagamento_id ? Number(p.metodo_pagamento_id) : null, externo: await marcarEstornoExterno(client, empresa, estorno) })
  }
  // O que saiu do estoque volta para o mesmo local, pelo custo da saída.
  const entregues = (await client.query(
    `SELECT produto_id, local_estoque_id, sum(-quantidade)::float AS quantidade, (sum(-quantidade * custo_unitario) / nullif(sum(-quantidade), 0))::float AS custo
     FROM erp.movimentacoes_estoque WHERE empresa_id = $1 AND origem_tipo = 'venda' AND origem_id = $2 GROUP BY 1, 2 HAVING sum(-quantidade) > 0.00001 ORDER BY 2, 1`, [empresa, id])).rows
  for (const local of new Set(entregues.map(e => Number(e.local_estoque_id))))
    await createFinalStockDocument(client, { ...autor, tipo: 'devolucao_cliente', localEstoqueId: local, entidadeId: Number(venda.cliente_id), vendaId: id,
      motivo: `Venda ${venda.numero} desfeita: ${motivo}`.slice(0, 1000), chaveIdempotencia: `desfazer:${id}:local:${local}`,
      items: entregues.filter(e => Number(e.local_estoque_id) === local).map(e => ({ produtoId: Number(e.produto_id), quantidade: Number(e.quantidade), custoUnitario: Number(e.custo) })) })
  await entrada.aoConcluir?.(client, desfeitos)
  await cancelLockedSale(client, { ...autor, id, reason: motivo, desfazendo: true, ensaio }, { id, status: String(venda.status) })
  // OS sem proposta: volta a poder gerar a venda. A que veio de uma proposta segue ligada a ela (a proposta já foi usada).
  await client.query(`UPDATE erp.ordens_servico SET venda_id = NULL, versao = versao + 1, atualizado_por = $3
    WHERE empresa_id = $1 AND venda_id = $2 AND orcamento_id IS NULL AND excluido_em IS NULL`, [empresa, id, pessoa])
  await client.query(`UPDATE erp.vendas SET desfazer_etapa = 'concluido' WHERE empresa_id = $1 AND id = $2`, [empresa, id])
  return desfeitos
}
/** Tudo com o papel do servidor: as permissões foram conferidas no início (comoServidor) e a empresa segue em toda consulta. */
const comoServidor = <T>(client: SQLClient, fn: () => Promise<T>) => runErpSystemEffects(client, 'erp.vendas.gerenciar', () => runWithErpTransactionClient(client, fn))

async function exigirPermissaoDeEstorno(client: SQLClient, empresa: number, venda: number) {
  if (isErpDelegated() || !(await client.query(RECEBIMENTOS, [empresa, venda])).rows.length) return
  const { rows } = await client.query('SELECT shared.has_erp_capability($1::bigint, $2::text) AS ok', [empresa, 'erp.financeiro.estornar'])
  if (rows[0]?.ok !== true) throw new ErpDomainError('ACCESS_DENIED', 'Esta venda tem recebimentos. Para desfazê-la, seu perfil precisa poder estornar pagamentos.', 403)
}

export async function desfazerVenda(entrada: EntradaDesfazer): Promise<ResultadoDesfazer> {
  const { empresa, pessoa, venda: id } = entrada, motivo = entrada.motivo.trim()
  if (motivo.length < 15) throw new ErpDomainError('VALIDATION_ERROR', 'Explique o motivo com ao menos 15 caracteres: ele vai no cancelamento da nota.')
  const dados = { ...entrada, motivo }

  // 1. Tudo pode ser desfeito? O passo final roda inteiro e é descartado: período fechado, repasse de cartão conciliado ou
  //    falta de dinheiro no caixa aparecem antes de cancelar qualquer nota.
  const inicio = await withTransaction(async client => {
    // Com o acesso da pessoa: quem só vê as próprias vendas não desfaz a de outro vendedor.
    const venda = await travarVenda(client, empresa, id)
    return comoServidor(client, async () => {
    if (venda.status === 'cancelada') return { pronta: true, etapa: venda.desfazer_etapa }
    if (entrada.versao !== undefined && !venda.desfazer_etapa) exigirRegra(conferirVersao({ atual: Number(venda.versao), esperada: entrada.versao, documento: 'Esta venda' }))
    await exigirPermissaoDeEstorno(client, empresa, id)
    const { rows: devolucoes } = await client.query('SELECT id FROM erp.devolucoes WHERE empresa_id = $1 AND venda_id = $2 LIMIT 1', [empresa, id])
    exigirRegra(validarCancelamentoVenda({ temDevolucao: devolucoes.length > 0 }))
    const notas = await notasAtivas(client, empresa, id)
    exigirRegra(validarNotasCancelaveis(notas.map(n => ({ tipo: String(n.tipo), numero: n.numero as string | null, situacao: String(n.status), cancelamentoPendente: n.pendente === true,
      horas: n.autorizada_em ? (Date.now() - new Date(String(n.autorizada_em)).getTime()) / 3_600_000 : null }))))
    return { pronta: false, etapa: venda.desfazer_etapa }
    })
  })
  if (inicio.pronta) return { id: String(id), situacao: 'concluido', mensagem: 'Esta venda já está cancelada.', estornos_pendentes: await pendentes(empresa, id) }
  try {
    await withTransaction(client => comoServidor(client, async () => {
      await reverter(client, dados, await travarVenda(client, empresa, id), true)
      // As conferências adiadas do banco também precisam passar.
      await client.query('SET CONSTRAINTS ALL IMMEDIATE')
      throw new Ensaio()
    }))
  } catch (error) { if (!(error instanceof Ensaio)) throw error }
  await withTransaction(client => comoServidor(client, async () => {
    const venda = await travarVenda(client, empresa, id)
    if (venda.status === 'cancelada' || venda.desfazer_etapa) return
    const autorizou = await entrada.aoIniciar?.(client) ?? pessoa
    await client.query(`UPDATE erp.vendas SET desfazer_etapa = 'iniciado', desfazer_motivo = $3, desfazer_autorizado_por = $4 WHERE empresa_id = $1 AND id = $2`, [empresa, id, motivo, autorizou])
    await client.query(`INSERT INTO erp.vendas_eventos (empresa_id, venda_id, evento, status_anterior, status_novo, versao, dados, criado_por)
      VALUES ($1, $2, 'desfazer_iniciado', $3, $3, $4, $5::jsonb, $6)`, [empresa, id, venda.status, Number(venda.versao), JSON.stringify({ motivo, autorizado_por: autorizou }), pessoa])
  }))

  // 2. Notas, fora de transação.
  const falha = await cancelarNotas(empresa, pessoa, id, motivo)
  if (falha) throw falha

  // 3. O resto, de uma vez.
  const restantes = await withTransaction(client => comoServidor(client, () => notasAtivas(client, empresa, id)))
  if (restantes.length) return { id: String(id), situacao: 'aguardando_nota', mensagem: 'O cancelamento da nota foi pedido e aguarda resposta. Continue daqui a pouco para concluir.', estornos_pendentes: 0 }
  await withTransaction(client => comoServidor(client, async () => {
    const venda = await travarVenda(client, empresa, id)
    if (venda.status === 'cancelada') return
    exigirRegra(validarNotasCanceladas({ faltam: (await notasAtivas(client, empresa, id)).length }))
    await client.query(`UPDATE erp.vendas SET desfazer_etapa = 'notas_canceladas' WHERE empresa_id = $1 AND id = $2`, [empresa, id])
    await reverter(client, dados, venda, false)
  }))
  const estornos = await pendentes(empresa, id)
  return { id: String(id), situacao: 'concluido', estornos_pendentes: estornos,
    mensagem: estornos ? 'Venda desfeita. Falta devolver o dinheiro na maquininha ou no banco e confirmar o estorno.' : 'Venda desfeita.' }
}

/** Pede o cancelamento de cada nota. Se a primeira é recusada, a venda volta ao normal; se outra já foi cancelada, fica para resolver. */
async function cancelarNotas(empresa: number, pessoa: number, venda: number, motivo: string): Promise<unknown> {
  const ler = () => withTransaction(client => comoServidor(client, () => notasAtivas(client, empresa, venda)))
  // Pedido anterior sem resposta: pergunta o resultado antes. Se não chegou lá, a nota volta a aceitar o cancelamento.
  for (const nota of (await ler()).filter(n => n.pendente === true))
    await (['nfe', 'nfce'].includes(String(nota.tipo)) ? refreshProductInvoice : refreshProviderNote)(empresa, pessoa, Number(nota.id)).catch(() => null)
  const notas = (await ler()).filter(n => n.pendente !== true)
  for (const nota of notas) {
    const chave = `desfazer:${venda}:nota:${nota.id}:v${nota.versao}`, texto = motivo.slice(0, 255)
    try {
      if (['nfe', 'nfce'].includes(String(nota.tipo))) await actOnProductInvoice(empresa, pessoa, Number(nota.id), { acao: 'cancelar', chave_operacao: chave, versao: Number(nota.versao), motivo: texto })
      else await actOnServiceInvoice(empresa, pessoa, Number(nota.id), { acao: 'cancelar', chave_operacao: chave, versao: Number(nota.versao), motivo: texto, codigo_motivo: '9' })
    } catch (error) {
      await withTransaction(client => comoServidor(client, async () => {
        const { rows } = await client.query(`SELECT 1 FROM erp.notas_fiscais n JOIN erp.vendas v ON v.empresa_id = n.empresa_id AND v.id = n.venda_id
          WHERE n.empresa_id = $1 AND n.venda_id = $2 AND n.excluido_em IS NULL AND ((n.status = 'cancelada' AND n.cancelada_em >= (SELECT max(e.criado_em) FROM erp.vendas_eventos e WHERE e.empresa_id = $1 AND e.venda_id = $2 AND e.evento = 'desfazer_iniciado'))
            OR (n.status = 'emitida' AND (n.resposta_provedor #>> '{cancelamento,pendente}') = 'true')) LIMIT 1`, [empresa, venda])
        if (!rows[0]) await client.query(`UPDATE erp.vendas SET desfazer_etapa = NULL WHERE empresa_id = $1 AND id = $2 AND desfazer_etapa = 'iniciado'`, [empresa, venda])
      }))
      return error
    }
  }
  return null
}

async function pendentes(empresa: number, venda: number) {
  return withTransaction(client => comoServidor(client, async () => Number((await client.query(
    `SELECT count(*) AS total FROM erp.pagamentos p JOIN erp.contas_receber_parcelas x ON x.empresa_id = p.empresa_id AND x.id = p.conta_receber_parcela_id
     JOIN erp.contas_receber c ON c.empresa_id = x.empresa_id AND c.id = x.conta_receber_id
     WHERE p.empresa_id = $1 AND c.venda_id = $2 AND p.estorno_externo = 'pendente'`, [empresa, venda])).rows[0].total)))
}

/** Vendas com o desfazer pela metade, para a pessoa continuar. */
export async function listarDesfazerAbertos(empresa: number) {
  return withTransaction(async client => ({ registros: (await client.query(
    `SELECT v.id::text, v.numero, v.total::float AS total, v.desfazer_etapa, v.desfazer_motivo, e.nome AS cliente FROM erp.vendas v LEFT JOIN erp.entidades e ON e.empresa_id = v.empresa_id AND e.id = v.cliente_id
     WHERE v.empresa_id = $1 AND v.desfazer_etapa IN ('iniciado', 'notas_canceladas') AND v.excluido_em IS NULL ORDER BY v.id DESC LIMIT 200`, [empresa])).rows }))
}
