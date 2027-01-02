import { CARD_TRANSFER_TOLERANCE, undoLinks } from "@/products/erp/server/financeiro/reconciliationLinks";
import { serviceOrderKpiAggregates, serviceOrderKpiClause } from '../core/listKpis'
import { takeKpis } from '../financeiro/financeKpis'
import { validarAcaoOrcamento, validarConversaoOrcamento, situacaoAposAcaoOrcamento } from '../../regras/vendas';
import { proximaSituacaoOS } from '../../regras/ordens-servico';
import { validarEntrega } from '../../regras/vendas';
import { validarRecebimentoCompra } from '../../regras/compras';
import { exigirRegra } from '../core/exigirRegra';
import { ERP_TODAY_SQL } from '@/products/erp/server/core/businessDate'
import { erpToday } from '@/products/erp/server/core/businessDate'
import { nextDocumentNumber } from '@/products/erp/server/core/documentNumbers'
import { runRecoverableErpAutomation } from '../automacoes/automationRunner'
import { isRetiredErpReport } from '@/products/erp/shared/reportCatalog'
import { agingSql, cashFlowSql, commissionSummarySql, marginSql } from '../relatorios/financialReports'
import { dreCategoryRecords } from '../contabilidade/dreReport'
import { processPurchaseRecurrences } from '../financeiro/recurrencesRepository'
import { erpDateSchema } from '@/products/erp/shared/erpTransport'
import { lineTotal, sumMoney } from '@/products/erp/shared/erpMoney'
import { assertCommercialReplay } from '@/products/erp/shared/commercialContracts'
import { faturamentoDaOrdemSql } from './faturamentoDaOrdem'
import { ajustarEstoqueDaOrdem } from '../estoque/estoqueDaOrdem'
import { lockCommercialConversion, releaseSaleOrigin } from '../vendas/saleOrigin'
import { commercialRequest, assertCommercialReplay as assertDeliveryReplay } from '../vendas/commercialIdempotency'
import { runQuery, runErpSystemEffects, withTransaction, type SQLClient } from "@/lib/postgres";
import { processDueSalesContracts } from "@/products/erp/server/core/operationsRepository";
import {
  createSaleRecord,
  createOrUpdatePurchasePayable,
  getErpSaleDetails,
  processErpFinancialRecurrences,
  financialCompositionSql,
} from "@/products/erp/server/core/repository";
import {
  createFinalStockDocument,
  stockLock,
  resolveStockLocation,
} from "@/products/erp/server/estoque/stockRepository";
import { ErpDomainError } from "@/products/erp/shared/erpErrors";
import { assertErpPeriodOpen } from "@/products/erp/server/contabilidade/periodRepository";
import type {
  FiscalPreflightIssue,
  FiscalPreflightResult,
  PartialStockActionInput,
  ServiceOrderCreateInput,
} from "@/products/erp/shared/professionalContracts";

type ActorInput = { tenantId: number; actorId: number };

function date(value: unknown) {
  if(value instanceof Date)return value.toISOString().slice(0,10);
  const normalized = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized)
    ? normalized
    : erpToday();
}

function stringValue(value: unknown) {
  const normalized = String(value ?? "").trim();
  return normalized || null;
}

function json(value: unknown) {
  return JSON.stringify(value ?? {});
}

export async function serviceOrderPage(input:{tenantId:number;query?:string;status?:string;page?:number;pageSize?:number;dataInicio?:string;dataFim?:string;responsavelId?:string;kpi?:string;faturamento?:string}) {
  const page=Math.max(1,Math.min(10000,Math.trunc(input.page||1))),pageSize=Math.max(1,Math.min(100,Math.trunc(input.pageSize||20)));
  const params:unknown[]=[input.tenantId,`%${String(input.query||'').trim()}%`];
  const date=(v?:string)=>/^\d{4}-\d{2}-\d{2}$/.test(String(v||''))?String(v):'';
  const start=date(input.dataInicio),end=date(input.dataFim),responsible=/^\d+$/.test(String(input.responsavelId||''))?String(input.responsavelId):'';
  // Filtros de cima (valem para a tabela e para os cartões).
  const above=[start?` AND ordens.data_inicio>=$${params.push(start)}`:'',end?` AND ordens.data_inicio<=$${params.push(end)}`:'',responsible?` AND ordens.responsavel_id=$${params.push(responsible)}`:''].join('');
  const status=stringValue(input.status);
  // Situação e cartão escolhido valem só para a tabela.
  const rowFilter=(status?` AND status=$${params.push(status)}`:'')+serviceOrderKpiClause(input.kpi)
    +(['a_faturar','em_rascunho','faturada'].includes(String(input.faturamento))?` AND faturamento=$${params.push(input.faturamento)}`:'');
  const base=`WITH base AS (SELECT ordens.id::text,ordens.numero,ordens.status,ordens.data_inicio,ordens.previsao_entrega,
      ordens.equipamento,ordens.marca,ordens.modelo,ordens.total,ordens.versao,ordens.venda_id::text,ordens.orcamento_id::text,ordens.venda_produtos_id::text,ordens.orcamento_produtos_id::text,clientes.nome AS cliente,responsaveis.nome AS responsavel,
      ${faturamentoDaOrdemSql('ordens')} AS faturamento,
      (SELECT count(*)::int FROM erp.ordens_servico_itens i WHERE i.empresa_id=ordens.empresa_id AND i.ordem_servico_id=ordens.id AND i.excluido_em IS NULL) AS itens
    FROM erp.ordens_servico ordens JOIN erp.entidades clientes ON clientes.empresa_id=ordens.empresa_id AND clientes.id=ordens.cliente_id
    LEFT JOIN erp.entidades responsaveis ON responsaveis.empresa_id=ordens.empresa_id AND responsaveis.id=ordens.responsavel_id
    WHERE ordens.empresa_id=$1 AND ordens.excluido_em IS NULL
    AND ($2='%%' OR concat_ws(' ',ordens.numero,clientes.nome,ordens.equipamento,ordens.numero_serie) ILIKE $2)${above})`;
  const [records,summary,[pendentes]]=await Promise.all([
    runQuery<Record<string,unknown>>(`${base} SELECT * FROM base WHERE true${rowFilter} ORDER BY data_inicio DESC,id DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,[...params,pageSize,(page-1)*pageSize]),
    runQuery<Record<string,unknown>>(`${base}, filtradas AS (SELECT * FROM base WHERE true${rowFilter})
      SELECT (SELECT count(*)::int FROM filtradas) AS quantidade,(SELECT coalesce(sum(total),0) FROM filtradas) AS valor_total,
      count(*) FILTER(WHERE status IN ('rascunho','orcamento_pendente'))::int AS pendentes,
      count(*) FILTER(WHERE status='em_execucao')::int AS em_execucao,count(*) FILTER(WHERE status='concluida')::int AS concluidas,
      ${serviceOrderKpiAggregates()} FROM base`,params),
    // OS-13: o aviso da tela conta a empresa toda, fora do mês escolhido: a ordem esquecida costuma ser a do mês passado.
    runQuery<Record<string,unknown>>(`SELECT count(*)::int AS quantidade,coalesce(sum(total),0) AS valor FROM (SELECT ordens.total,${faturamentoDaOrdemSql('ordens')} AS faturamento
      FROM erp.ordens_servico ordens WHERE ordens.empresa_id=$1 AND ordens.status='concluida' AND ordens.excluido_em IS NULL) o WHERE faturamento IN ('a_faturar','em_rascunho')`,[input.tenantId])
  ]);
  const row:Record<string,unknown>={...summary[0],a_faturar:Number(pendentes.quantidade),valor_a_faturar:pendentes.valor};
  const kpis=takeKpis(row);
  const total=Number(row.quantidade);
  return {records,total,page,pageSize,hasMore:page*pageSize<total,summary:row,kpis};
}
export async function listServiceOrders(input:{tenantId:number;query?:string;status?:string}) {
  return (await serviceOrderPage({...input,pageSize:100})).records;
}

export async function getServiceOrder(tenantId: number, orderId: number) {
  const [orders, items, events] = await Promise.all([
    runQuery<Record<string, unknown>>(
      `SELECT ordens.*, ${faturamentoDaOrdemSql('ordens')} AS faturamento, COALESCE(ordens.cliente_snapshot->>'nome',clientes.nome) AS cliente_nome, responsaveis.nome AS responsavel_nome
       FROM erp.ordens_servico ordens
       JOIN erp.entidades clientes ON clientes.empresa_id = ordens.empresa_id AND clientes.id = ordens.cliente_id
       LEFT JOIN erp.entidades responsaveis ON responsaveis.empresa_id = ordens.empresa_id AND responsaveis.id = ordens.responsavel_id
       WHERE ordens.empresa_id = $1 AND ordens.id = $2 AND ordens.excluido_em IS NULL`,
      [tenantId, orderId],
    ),
    runQuery<Record<string, unknown>>(
      `SELECT id::text, produto_id::text, servico_id::text, descricao, quantidade, valor_unitario, desconto, total
       FROM erp.ordens_servico_itens WHERE empresa_id = $1 AND ordem_servico_id = $2 AND excluido_em IS NULL ORDER BY id`,
      [tenantId, orderId],
    ),
    runQuery<Record<string, unknown>>(
      `SELECT evento, status_anterior, status_novo, dados, criado_em FROM erp.ordens_servico_eventos
       WHERE empresa_id = $1 AND ordem_servico_id = $2 ORDER BY criado_em DESC`,
      [tenantId, orderId],
    ),
  ]);
  if (!orders[0])
    throw new ErpDomainError(
      "SERVICE_ORDER_NOT_FOUND",
      "Ordem de serviço não encontrada.",
      404,
    );
  return { order: orders[0], items, events };
}

export async function createServiceOrder(
  input: ActorInput & {
    values: ServiceOrderCreateInput;
    idempotencyKey?: string | null;
    orderId?: number;
    expectedVersion?: number;
  },
) {
  return withTransaction(async (client) => {
    const key = stringValue(input.idempotencyKey);
    let current: Record<string,unknown> | undefined;
    if(input.orderId) {
      current=(await client.query('SELECT * FROM erp.ordens_servico WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL FOR UPDATE',[input.tenantId,input.orderId])).rows[0];
      if(!current || Number(current.versao)!==input.expectedVersion)throw new ErpDomainError('VERSION_CONFLICT','Ordem alterada; recarregue os dados.',409);
      if(current.status!=='rascunho' || current.venda_id || current.orcamento_id)throw new ErpDomainError('INVALID_STATE','Somente ordens em rascunho e sem documento gerado podem ser editadas.',409);
    }
    if (key) {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
        [`erp:os:${input.tenantId}:${key}`],
      );
      const existing = await client.query(
        `SELECT id::text, metadata FROM erp.ordens_servico WHERE empresa_id = $1 AND chave_idempotencia = $2 AND excluido_em IS NULL`,
        [input.tenantId, key],
      );
      if (existing.rows[0]) { assertCommercialReplay((existing.rows[0].metadata as Record<string,unknown>)?.commercialRequest,input.values); return {id:existing.rows[0].id}; }
    }

    const customer = await client.query(
      `SELECT id FROM erp.entidades WHERE empresa_id = $1 AND id = $2 AND eh_cliente AND ativo AND excluido_em IS NULL`,
      [input.tenantId, input.values.cliente_id],
    );
    if (!customer.rows[0])
      throw new ErpDomainError(
        "CUSTOMER_NOT_FOUND",
        "Cliente não encontrado.",
        422,
      );

    const normalizedItems: Array<Record<string, unknown>> = [];
    for (const [index, item] of input.values.itens.entries()) {
      const table = item.tipo === "produto" ? "produtos" : "servicos";
      const catalog = await client.query(
        `SELECT id, nome FROM erp.${table} WHERE empresa_id = $1 AND id = $2 AND ativo AND excluido_em IS NULL`,
        [input.tenantId, item.item_id],
      );
      if (!catalog.rows[0])
        throw new ErpDomainError(
          "ITEM_NOT_FOUND",
          `Item ${index + 1} não encontrado.`,
          422,
        );
      const total = lineTotal(item.quantidade,item.valor_unitario,item.desconto);
      normalizedItems.push({ ...item, total });
    }
    if (input.values.previsao_entrega && input.values.previsao_entrega < input.values.data_inicio)
      throw new ErpDomainError("VALIDATION_ERROR", "A previsão de entrega não pode ser antes do início da ordem.", 422);
    const subtotal = sumMoney(normalizedItems.map(item=>Number(item.total)));
    if (input.values.desconto > subtotal)
      throw new ErpDomainError(
        "INVALID_DISCOUNT",
        "Desconto supera o subtotal.",
        422,
      );
    const total = sumMoney([subtotal,-input.values.desconto]);
    const number = stringValue(input.values.numero) || (current?.numero ? String(current.numero) : await nextDocumentNumber(client, input.tenantId, "ordem_servico"));
    const created = await client.query(
      input.orderId ? `UPDATE erp.ordens_servico SET cliente_id=$2,responsavel_id=$3,numero=$4,status=$5,data_inicio=$6,previsao_entrega=$7,equipamento=$8,marca=$9,modelo=$10,numero_serie=$11,problema_informado=$12,diagnostico=$13,observacoes_publicas=$14,observacoes_internas=$15,subtotal=$16,desconto=$17,total=$18,atualizado_por=$20,versao=versao+1 WHERE empresa_id=$1 AND id=$19 RETURNING id::text,numero,status,versao` :
      `INSERT INTO erp.ordens_servico
         (empresa_id, cliente_id, responsavel_id, numero, status, data_inicio, previsao_entrega,
          equipamento, marca, modelo, numero_serie, problema_informado, diagnostico,
          observacoes_publicas, observacoes_internas, subtotal, desconto, total,
          chave_idempotencia, criado_por, atualizado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$20)
       RETURNING id::text, numero, status, versao`,
      [
        input.tenantId,
        input.values.cliente_id,
        input.values.responsavel_id,
        number,
        current ? String(current.status) : input.values.status,
        input.values.data_inicio,
        input.values.previsao_entrega,
        input.values.equipamento,
        input.values.marca,
        input.values.modelo,
        input.values.numero_serie,
        input.values.problema_informado,
        input.values.diagnostico,
        input.values.observacoes_publicas,
        input.values.observacoes_internas,
        subtotal,
        input.values.desconto,
        total,
        input.orderId || key,
        input.actorId,
      ],
    );
    const order = created.rows[0];
    if (!input.orderId) await client.query("UPDATE erp.ordens_servico SET metadata=metadata || jsonb_build_object('commercialRequest',$3::jsonb) WHERE empresa_id=$1 AND id=$2",[input.tenantId,order.id,json(input.values)]);
    if(input.orderId)await client.query('DELETE FROM erp.ordens_servico_itens WHERE empresa_id=$1 AND ordem_servico_id=$2',[input.tenantId,input.orderId]);
    for (const item of normalizedItems) {
      await client.query(
        `INSERT INTO erp.ordens_servico_itens
           (empresa_id, ordem_servico_id, produto_id, servico_id, descricao, quantidade,
            valor_unitario, desconto, total, criado_por, atualizado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
        [
          input.tenantId,
          order.id,
          item.tipo === "produto" ? item.item_id : null,
          item.tipo === "servico" ? item.item_id : null,
          item.descricao,
          item.quantidade,
          item.valor_unitario,
          item.desconto,
          item.total,
          input.actorId,
        ],
      );
    }
    await client.query(
      `INSERT INTO erp.ordens_servico_eventos (empresa_id, ordem_servico_id, evento, status_novo, dados, criado_por)
       VALUES ($1,$2,$6,$3,$4::jsonb,$5)`,
      [
        input.tenantId,
        order.id,
        input.values.status,
        json({ total }),
        input.actorId,
        input.orderId ? 'atualizada' : 'criada',
      ],
    );
    // A ordem que já nasce aprovada ou em execução reserva as peças na hora (OS-05).
    if (!input.orderId && ['aprovada', 'em_execucao'].includes(input.values.status))
      return { ...order, pecas_em_falta: await ajustarEstoqueDaOrdem(client, { tenantId: input.tenantId, actorId: input.actorId, orderId: Number(order.id) }) };
    return order;
  });
}

// Transições da OS: regras/ordens-servico.ts → TRANSICOES_OS (OS-03).

/** All entry points lock conversions before locking either source document. */
// A OS aceita peças e serviços, e a venda também (VD-26): a OS gera um documento só, em orcamento_id/venda_id.
// As colunas orcamento_produtos_id/venda_produtos_id ficam para OS antigas que geraram dois documentos.
type OsDocumentGroup = { kind: 'produto' | 'servico'; items: Record<string, unknown>[]; subtotal: number; discount: number; column: string; key: string }
function serviceOrderGroups(order: Record<string, unknown>, items: Record<string, unknown>[], documentType: 'orcamento' | 'venda'): OsDocumentGroup[] {
  if (!items.length) return []
  const totalCents = (value: unknown) => Math.round(Number(value ?? 0) * 100)
  return [{
    kind: items.some(item => item.produto_id != null) ? 'produto' : 'servico', items,
    subtotal: items.reduce((sum, item) => sum + totalCents(item.total), 0) / 100, discount: totalCents(order.desconto) / 100,
    column: documentType === 'orcamento' ? 'orcamento_id' : 'venda_id', key: `os:${String(order.id)}:${documentType}`,
  }]
}

/** O responsável da OS leva a venda (e a comissão) quando é vendedor. Técnico que não vende não vira vendedor da venda. */
async function sellerOfOrder(client:SQLClient,tenantId:number,responsibleId:unknown){
  if(!responsibleId)return null;
  return (await client.query('SELECT id FROM erp.entidades WHERE empresa_id=$1 AND id=$2 AND eh_vendedor AND ativo AND excluido_em IS NULL',[tenantId,responsibleId])).rows[0]?.id??null;
}

async function convertServiceOrder(input: ActorInput & {orderId:number;documentType:'orcamento'|'venda';expectedVersion:number}) {
  return withTransaction(async client => {
    await lockCommercialConversion(client,input.tenantId);
    const readOrder=async()=>(await client.query('SELECT * FROM erp.ordens_servico WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL FOR UPDATE',[input.tenantId,input.orderId])).rows[0];
    let order=await readOrder();
    if(!order)throw new ErpDomainError('SERVICE_ORDER_NOT_FOUND','Ordem não encontrada.',404);
    if(Number(order.versao)!==input.expectedVersion)throw new ErpDomainError('VERSION_CONFLICT','A ordem foi alterada por outra pessoa.',409);
    if(order.status==='cancelada')throw new ErpDomainError('INVALID_STATE','Ordem cancelada não pode ser convertida.',409);
    // VD-65: documento cancelado ou excluído antes desta regra ainda prende a OS; solta aqui.
    const gone=(await client.query("SELECT id FROM erp.vendas WHERE empresa_id=$1 AND id=ANY($2::bigint[]) AND (excluido_em IS NOT NULL OR (tipo_documento='venda' AND status='cancelada')) ORDER BY tipo_documento DESC,id",[input.tenantId,[order.venda_id,order.orcamento_id].filter(Boolean)])).rows;
    for(const document of gone)await releaseSaleOrigin(client,{...input,saleId:Number(document.id)});
    if(gone.length)order=await readOrder();
    const existingId=input.documentType==='orcamento'?order.orcamento_id:order.venda_id;
    const existingSecond=input.documentType==='orcamento'?order.orcamento_produtos_id:order.venda_produtos_id;
    if(existingId)return {id:String(existingId),documentos:[String(existingId),...(existingSecond?[String(existingSecond)]:[])],reused:true};
    if(input.documentType==='orcamento'&&order.venda_id)throw new ErpDomainError('INVALID_STATE','Esta ordem já originou uma venda.',409);
    // A venda de uma OS que já tem proposta sai das propostas: cada orçamento (de serviços e de produtos) vira a sua venda.
    if(input.documentType==='venda'&&order.orcamento_id){
      const ids:string[]=[];let reused=true;
      for(const quoteId of [order.orcamento_id,order.orcamento_produtos_id].filter(Boolean)){
        const quote=(await client.query('SELECT versao FROM erp.vendas WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL',[input.tenantId,quoteId])).rows[0];
        if(!quote)throw new ErpDomainError('INVALID_STATE','Orçamento vinculado indisponível.',409);
        const converted=await convertQuoteWithClient(client,{...input,quoteId:Number(quoteId),expectedVersion:Number(quote.versao)});
        ids.push(String(converted.sale.id));reused=reused&&converted.reused;
      }
      return {id:ids[0],documentos:ids,reused};
    }
    const items=(await client.query('SELECT * FROM erp.ordens_servico_itens WHERE empresa_id=$1 AND ordem_servico_id=$2 AND excluido_em IS NULL ORDER BY id',[input.tenantId,input.orderId])).rows;
    if(!items.length)throw new ErpDomainError('INVALID_STATE','A ordem precisa de pelo menos um item ativo.',409);
    const ids:string[]=[];
    for(const group of serviceOrderGroups(order,items,input.documentType)){
      // O documento anterior desta OS foi cancelado, desfeito ou excluído: o novo precisa de outra identificação.
      if((await client.query("SELECT 1 FROM erp.vendas WHERE empresa_id=$1 AND chave_idempotencia=$2 AND (status='cancelada' OR excluido_em IS NOT NULL)",[input.tenantId,group.key])).rows[0])group.key+=`:v${order.versao}`;
      const total=sumMoney([group.subtotal,-group.discount]);
      const record=await createSaleRecord(client,{tenantId:input.tenantId,actorId:input.actorId,entityId:'pedidos',idempotencyKey:group.key,ordensDeServico:[input.orderId],values:{
        cliente_id:order.cliente_id,vendedor_id:await sellerOfOrder(client,input.tenantId,order.responsavel_id),tipo_documento:input.documentType,tipo_item:group.kind,data_venda:erpToday(),
        // Prazo de entrega e validade comercial são conceitos independentes.
        previsao_entrega:order.previsao_entrega?date(order.previsao_entrega):null,
        observacoes:order.observacoes_publicas,desconto:group.discount,
        itens:group.items.map(item=>({tipo:item.produto_id!=null?'produto':'servico',item_id:item.produto_id||item.servico_id,descricao:item.descricao,quantidade:item.quantidade,valor_unitario:item.valor_unitario,desconto:item.desconto})),
        // VD-63: à vista, na data do faturamento. A previsão de entrega do serviço não é prazo de pagamento; outro prazo se combina nas parcelas do rascunho.
        parcelas:[{numero_parcela:1,data_vencimento:erpToday(),valor:total}]
      }});
      await client.query(`UPDATE erp.ordens_servico SET ${group.column}=$3,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2`,[input.tenantId,input.orderId,Number(record.id),input.actorId]);
      await client.query(`INSERT INTO erp.ordens_servico_eventos (empresa_id,ordem_servico_id,evento,dados,criado_por) VALUES ($1,$2,$3,$4::jsonb,$5)`,[input.tenantId,input.orderId,`gerou_${input.documentType}`,json({documento_id:record.id,tipo_item:group.kind}),input.actorId]);
      ids.push(String(record.id));
    }
    return {id:ids[0],documentos:ids,reused:false};
  });
}

export async function runServiceOrderAction(
  input: ActorInput & {
    orderId: number;
    action: string;
    expectedVersion: number;
    motivo?: string;
  },
) {
  if (input.action === "gerar_orcamento" || input.action === "gerar_venda") {
    return convertServiceOrder({
      ...input,
      documentType: input.action === "gerar_orcamento" ? "orcamento" : "venda",
    });
  }
  return withTransaction(async (client) => {
    // Mesma ordem de travas do cancelamento da venda da OS: conversão, ordem e só então o estoque.
    await lockCommercialConversion(client, input.tenantId);
    const current = await client.query(
      `SELECT id, status, versao FROM erp.ordens_servico WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE`,
      [input.tenantId, input.orderId],
    );
    const order = current.rows[0];
    if (!order)
      throw new ErpDomainError(
        "SERVICE_ORDER_NOT_FOUND",
        "Ordem de serviço não encontrada.",
        404,
      );
    if (Number(order.versao) !== input.expectedVersion)
      throw new ErpDomainError(
        "VERSION_CONFLICT",
        "A ordem foi alterada por outra pessoa.",
        409,
      );
    // OS-03 (regras/ordens-servico.ts → proximaSituacaoOS)
    const transition = proximaSituacaoOS(input.action, String(order.status));
    if (!transition.ok) exigirRegra(transition);
    // OS-04: o cancelamento fica registrado com o motivo.
    if (input.action === "cancelar" && (input.motivo?.trim().length ?? 0) < 3)
      throw new ErpDomainError("VALIDATION_ERROR", "Informe o motivo do cancelamento da ordem.", 422);
    const next = transition.ok ? transition.proxima : '';
    const updated = await client.query(
      `UPDATE erp.ordens_servico SET status = $3,
         concluida_em = CASE WHEN $3 = 'concluida' THEN now() ELSE concluida_em END,
         versao = versao + 1, atualizado_por = $4
       WHERE empresa_id = $1 AND id = $2 RETURNING id::text, status, versao`,
      [input.tenantId, input.orderId, next, input.actorId],
    );
    // OS-05: aprovar e iniciar reservam as peças, concluir dá a baixa e cancelar solta a reserva.
    const pecasEmFalta = await ajustarEstoqueDaOrdem(client, { tenantId: input.tenantId, actorId: input.actorId, orderId: input.orderId });
    await client.query(
      `INSERT INTO erp.ordens_servico_eventos
         (empresa_id, ordem_servico_id, evento, status_anterior, status_novo, dados, criado_por)
       VALUES ($1,$2,$3,$4,$5,$7::jsonb,$6)`,
      [
        input.tenantId,
        input.orderId,
        input.action,
        order.status,
        next,
        input.actorId,
        json({motivo: stringValue(input.motivo), ...(pecasEmFalta.length ? { pecas_em_falta: pecasEmFalta } : {})}),
      ],
    );
    return { ...(updated.rows[0] as { id: string; status: string; versao: number; documentos?: string[]; reused?: boolean }), pecas_em_falta: pecasEmFalta };
  });
}

async function convertQuoteWithClient(client:SQLClient,input:ActorInput&{quoteId:number;expectedVersion:number}) {
  // Lock OS before quote, also when conversion starts from the quote/API.
  const orders=(await client.query('SELECT * FROM erp.ordens_servico WHERE empresa_id=$1 AND (orcamento_id=$2 OR orcamento_produtos_id=$2) AND excluido_em IS NULL ORDER BY id FOR UPDATE',[input.tenantId,input.quoteId])).rows;
  const readQuote=async()=>(await client.query('SELECT * FROM erp.vendas WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL FOR UPDATE',[input.tenantId,input.quoteId])).rows[0];
  let quote=await readQuote();
  if(!quote||quote.tipo_documento!=='orcamento')throw new ErpDomainError('QUOTE_NOT_FOUND','Orçamento não encontrado.',404);
  if(Number(quote.versao)!==input.expectedVersion)throw new ErpDomainError('VERSION_CONFLICT','O orçamento foi alterado por outra pessoa.',409);
  const existing=(await client.query("SELECT id::text FROM erp.vendas WHERE empresa_id=$1 AND venda_origem_id=$2 AND tipo_documento='venda' AND status<>'cancelada' AND excluido_em IS NULL",[input.tenantId,input.quoteId])).rows[0];
  if(existing){await linkOrdersToSale(client,input,orders,String(existing.id));return {sale:existing,reused:true};}
  // VD-65: a venda que saiu daqui foi cancelada ou excluída antes desta regra; solta aqui.
  const gone=(await client.query("SELECT id FROM erp.vendas WHERE empresa_id=$1 AND venda_origem_id=$2 AND tipo_documento='venda' AND (status='cancelada' OR excluido_em IS NOT NULL) ORDER BY id",[input.tenantId,input.quoteId])).rows;
  if(gone.length){
    for(const sale of gone)await releaseSaleOrigin(client,{tenantId:input.tenantId,actorId:input.actorId,saleId:Number(sale.id)});
    quote=await readQuote();
    for(const order of orders)if(gone.some(sale=>String(sale.id)===String(order.venda_id)))order.venda_id=null;
  }
  const baseKey=`orcamento:${input.quoteId}:venda`;
  const used=(await client.query('SELECT 1 FROM erp.vendas WHERE empresa_id=$1 AND chave_idempotencia=$2',[input.tenantId,baseKey])).rows[0];
  exigirRegra(validarConversaoOrcamento({situacao:quote.situacao,cancelado:quote.status==='cancelada',validade:quote.validade_em?date(quote.validade_em):null,hoje:erpToday()}));
  if(orders.some(order=>order.status==='cancelada'))throw new ErpDomainError('INVALID_STATE','A ordem de serviço de origem está cancelada.',409);
  const items=(await client.query('SELECT * FROM erp.vendas_itens WHERE empresa_id=$1 AND venda_id=$2 AND excluido_em IS NULL ORDER BY id',[input.tenantId,input.quoteId])).rows;
  const installments=(await client.query('SELECT * FROM erp.vendas_recebimentos_previstos WHERE empresa_id=$1 AND venda_id=$2 AND excluido_em IS NULL ORDER BY numero_parcela',[input.tenantId,input.quoteId])).rows;
  if(!items.length)throw new ErpDomainError('INVALID_STATE','O orçamento precisa de pelo menos um item ativo.',409);
  const record=await createSaleRecord(client,{tenantId:input.tenantId,actorId:input.actorId,entityId:'pedidos',ordensDeServico:orders.map(order=>Number(order.id)),idempotencyKey:used?`${baseKey}:v${quote.versao}`:baseKey,values:{
    ...quote,tipo_documento:'venda',venda_origem_id:input.quoteId,numero:undefined,chave_idempotencia:undefined,
    data_venda:erpToday(),data_competencia:erpToday(),previsao_entrega:quote.previsao_entrega?date(quote.previsao_entrega):null,
    itens:items.map(item=>({tipo:item.produto_id?'produto':'servico',item_id:item.produto_id||item.servico_id,descricao:item.descricao,quantidade:item.quantidade,valor_unitario:item.valor_unitario,desconto:item.desconto})),
    // VD-63: a venda nasce com a data de hoje; a parcela do orçamento que já venceu passa a vencer hoje.
    parcelas:installments.map(row=>({numero_parcela:row.numero_parcela,descricao:row.descricao,data_vencimento:[date(row.data_vencimento),erpToday()].sort()[1],valor:row.valor,conta_financeira_id:row.conta_financeira_id,metodo_pagamento_id:row.metodo_pagamento_id}))
  }});
  await client.query("UPDATE erp.vendas SET situacao='convertido',aprovada_em=coalesce(aprovada_em,now()),aprovada_por=coalesce(aprovada_por,$3),versao=versao+1,atualizado_por=$3 WHERE empresa_id=$1 AND id=$2",[input.tenantId,input.quoteId,input.actorId]);
  await client.query(`INSERT INTO erp.vendas_eventos (empresa_id,venda_id,evento,status_anterior,status_novo,versao,dados,criado_por) VALUES ($1,$2,'convertido_em_venda',$3,'convertido',$4,$5::jsonb,$6)`,[input.tenantId,input.quoteId,quote.situacao,Number(quote.versao)+1,json({venda_id:record.id}),input.actorId]);
  await linkOrdersToSale(client,input,orders,String(record.id));
  return {sale:{id:String(record.id)},reused:false};
}
async function linkOrdersToSale(client:SQLClient,input:ActorInput&{quoteId?:number},orders:Record<string,unknown>[],saleId:string){
  for(const order of orders){
    // O orçamento de produtos da OS mista vira a venda de produtos dela.
    const column=input.quoteId!=null&&String(order.orcamento_produtos_id)===String(input.quoteId)?'venda_produtos_id':'venda_id';
    if(order[column]&&String(order[column])!==saleId)throw new ErpDomainError('INVALID_STATE','A ordem já está vinculada a outra venda.',409);
    if(order[column])continue;
    await client.query(`UPDATE erp.ordens_servico SET ${column}=$3,versao=versao+1,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2`,[input.tenantId,order.id,Number(saleId),input.actorId]);
    await client.query(`INSERT INTO erp.ordens_servico_eventos (empresa_id,ordem_servico_id,evento,dados,criado_por) VALUES ($1,$2,'gerou_venda',$3::jsonb,$4)`,[input.tenantId,order.id,json({documento_id:saleId,orcamento_id:input.quoteId??order.orcamento_id}),input.actorId]);
  }
}
export async function convertQuoteToSale(input:ActorInput&{quoteId:number;expectedVersion:number}){
  return withTransaction(async client=>{await lockCommercialConversion(client,input.tenantId);return convertQuoteWithClient(client,input);});
}

export async function runQuoteAction(
  input: ActorInput & {
    quoteId: number;
    action: "enviar" | "aprovar" | "recusar" | "cancelar";
    expectedVersion: number;
    motivo?: string;
  },
) {
  return withTransaction(async (client) => {
    const current = await client.query(
      `SELECT id, status, situacao, versao, validade_em FROM erp.vendas
       WHERE empresa_id = $1 AND id = $2 AND tipo_documento = 'orcamento' AND excluido_em IS NULL FOR UPDATE`,
      [input.tenantId, input.quoteId],
    );
    const quote = current.rows[0];
    if (!quote)
      throw new ErpDomainError(
        "QUOTE_NOT_FOUND",
        "Orçamento não encontrado.",
        404,
      );
    if (Number(quote.versao) !== input.expectedVersion)
      throw new ErpDomainError(
        "VERSION_CONFLICT",
        "O orçamento foi alterado por outra pessoa.",
        409,
      );
    // VD-01, VD-02, VD-03 (regras/vendas.ts → validarAcaoOrcamento)
    exigirRegra(validarAcaoOrcamento({ acao: input.action, situacao: quote.situacao, cancelado: quote.status === "cancelada",
      validade: quote.validade_em ? date(quote.validade_em) : null, hoje: erpToday() }));
    const nextSituation = situacaoAposAcaoOrcamento(input.action);
    const nextStatus = input.action === "cancelar" ? "cancelada" : quote.status;
    const updated = await client.query(
      `UPDATE erp.vendas SET status = $3, situacao = $4,
         enviada_em = CASE WHEN $5 = 'enviar' THEN now() ELSE enviada_em END,
         recusada_em = CASE WHEN $5 = 'recusar' THEN now() ELSE recusada_em END,
         recusada_por = CASE WHEN $5 = 'recusar' THEN $6 ELSE recusada_por END,
         motivo_recusa = CASE WHEN $5 = 'recusar' THEN $7 ELSE motivo_recusa END,
         aprovada_em = CASE WHEN $5 = 'aprovar' THEN now() ELSE aprovada_em END,
         aprovada_por = CASE WHEN $5 = 'aprovar' THEN $6 ELSE aprovada_por END,
         cancelada_em = CASE WHEN $5 = 'cancelar' THEN now() ELSE cancelada_em END,
         versao = versao + 1, atualizado_por = $6
       WHERE empresa_id = $1 AND id = $2
       RETURNING id::text, status, situacao, versao, enviada_em, recusada_em`,
      [
        input.tenantId,
        input.quoteId,
        nextStatus,
        nextSituation,
        input.action,
        input.actorId,
        stringValue(input.motivo),
      ],
    );
    await client.query(
      `INSERT INTO erp.vendas_eventos
         (empresa_id, venda_id, evento, status_anterior, status_novo, versao, dados, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
      [
        input.tenantId,
        input.quoteId,
        `orcamento_${input.action}`,
        quote.situacao,
        nextSituation,
        input.expectedVersion + 1,
        json({ status: nextStatus, motivo: stringValue(input.motivo) }),
        input.actorId,
      ],
    );
    return updated.rows[0];
  });
}

export async function receivePurchaseItems(
  input: ActorInput & {
    purchaseId: number;
    values: PartialStockActionInput;
    idempotencyKey: string;
  },
) {
  return withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
      [`erp:recebimento:${input.tenantId}:${input.idempotencyKey}`],
    );
    const requestHash = await commercialRequest(client, input.tenantId, 'recebimento', input.idempotencyKey, { purchaseId: String(input.purchaseId), values: input.values });
    // Um documento por local, com a chave "<operação>:local:<local>:<ordem>". A comparação é exata: "rec-1" não é "rec-10".
    const previous = (await client.query(
      `SELECT id::int FROM erp.documentos_estoque WHERE empresa_id = $1 AND compra_id IS NOT NULL
         AND (chave_idempotencia = $2 OR starts_with(chave_idempotencia, $2 || ':local:')
           AND substr(chave_idempotencia, length($2) + 8) ~ '^[0-9]+:[0-9]+$') ORDER BY id`,
      [input.tenantId, input.idempotencyKey],
    )).rows;
    if (previous.length) {
      // ES-07: a mesma chave com outro conteúdo é outra operação. Recebimentos antigos não guardam o conteúdo.
      const event = (await client.query(
        `SELECT evento, dados->>'recebimento_hash' AS hash FROM erp.compras_eventos WHERE empresa_id = $1 AND dados->>'recebimento_chave' = $2 LIMIT 1`,
        [input.tenantId, input.idempotencyKey])).rows[0];
      if (event && event.hash !== requestHash)
        throw new ErpDomainError('IDEMPOTENCY_CONFLICT', 'Esta identificação já foi usada com outro conteúdo.', 409);
      return { documents: previous, ...(event ? { status: event.evento === 'recebida' ? 'recebida' : 'parcialmente_recebida' } : {}), reused: true };
    }
    const purchaseResult = await client.query(
      `SELECT * FROM erp.compras WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE`,
      [input.tenantId, input.purchaseId],
    );
    const purchase = purchaseResult.rows[0];
    if (!purchase)
      throw new ErpDomainError(
        "PURCHASE_NOT_FOUND",
        "Compra não encontrada.",
        404,
      );
    exigirRegra(validarRecebimentoCompra({ situacao: String(purchase.status) })); // CP-20

    const groups = new Map<
      number,
      Array<{
        produtoId: number;
        quantidade: number;
        custoUnitario: number;
        compraItemId: number;
        lote?: string | null;
        validade?: string | null;
        series?: string[] | null;
      }>
    >();
    for (const requested of input.values.items) {
      const itemResult = await client.query(
        `SELECT itens.*, produtos.controla_estoque
         FROM erp.compras_itens itens
         LEFT JOIN erp.produtos produtos ON produtos.empresa_id = itens.empresa_id AND produtos.id = itens.produto_id
         WHERE itens.empresa_id = $1 AND itens.compra_id = $2 AND itens.id = $3 AND itens.excluido_em IS NULL FOR UPDATE OF itens`,
        [input.tenantId, input.purchaseId, requested.item_id],
      );
      const item = itemResult.rows[0];
      if (!item || !item.produto_id || !item.controla_estoque)
        throw new ErpDomainError(
          "INVALID_STOCK_ITEM",
          "Item não controla estoque.",
          422,
        );
      const pending =
        Number(item.quantidade) - Number(item.quantidade_recebida || 0);
      if (requested.quantidade > pending + 0.00001)
        throw new ErpDomainError(
          "QUANTITY_EXCEEDS_PENDING",
          `Quantidade excede o saldo pendente de ${String(item.descricao)}.`,
          422,
        );
      const locationId = await resolveStockLocation(client, {
        tenantId: input.tenantId,
        actorId: input.actorId,
        use: 'compra',
        localEstoqueId:
          // Requested location, then the item's, then the purchase's; the default location only when none is set.
          Number(requested.local_estoque_id || item.local_estoque_id || purchase.local_estoque_id || 0) ||
          null,
      });
      const group = groups.get(locationId) || [];
      group.push({
        produtoId: Number(item.produto_id),
        quantidade: requested.quantidade,
        custoUnitario: Number(item.total || 0) / Number(item.quantidade) *
          (Number(purchase.subtotal) > 0
            ? (Number(purchase.subtotal) - Number(purchase.desconto_calculado ?? purchase.desconto ?? 0)
              + Number(purchase.frete || 0) + Number(purchase.seguro || 0)
              + Number(purchase.outras_despesas || 0) + Number(purchase.impostos_adicionais || 0)) / Number(purchase.subtotal)
            : 1),
        compraItemId: Number(item.id),
        lote: requested.lote || null, validade: requested.validade || null, series: requested.series?.length ? requested.series : null,
      });
      groups.set(locationId, group);
      await client.query(
        `UPDATE erp.compras_itens SET quantidade_recebida = quantidade_recebida + $4,
           local_estoque_id = $5, atualizado_por = $6
         WHERE empresa_id = $1 AND compra_id = $2 AND id = $3`,
        [
          input.tenantId,
          input.purchaseId,
          item.id,
          requested.quantidade,
          locationId,
          input.actorId,
        ],
      );
    }

    const documents: Record<string, unknown>[] = [];
    let groupIndex = 0;
    for (const [locationId, items] of groups) {
      documents.push(
        await createFinalStockDocument(client, {
          tenantId: input.tenantId,
          actorId: input.actorId,
          tipo: "entrada",
          localEstoqueId: locationId,
          entidadeId: Number(purchase.fornecedor_id),
          compraId: input.purchaseId,
          motivo: input.values.observacoes || "Recebimento parcial de compra",
          chaveIdempotencia: `${input.idempotencyKey}:local:${locationId}:${groupIndex++}`,
          items,
          historical: true,
          movementType: "entrada",
          originType: "compra",
        }),
      );
    }
    const pendingResult = await client.query(
      `SELECT count(*) FILTER (WHERE itens.produto_id IS NOT NULL AND produtos.controla_estoque AND itens.quantidade_recebida < itens.quantidade)::int AS pendentes
       FROM erp.compras_itens itens
       LEFT JOIN erp.produtos produtos ON produtos.empresa_id = itens.empresa_id AND produtos.id = itens.produto_id
       WHERE itens.empresa_id = $1 AND itens.compra_id = $2 AND itens.excluido_em IS NULL`,
      [input.tenantId, input.purchaseId],
    );
    const complete = Number(pendingResult.rows[0]?.pendentes || 0) === 0;
    const nextStatus = complete ? "recebida" : "parcialmente_recebida";
    const nextMovement = complete ? "compra" : purchase.tipo_movimento;
    const updatedPurchase = await client.query(
      `UPDATE erp.compras SET status = $3, tipo_movimento = $4,
         recebida_em = CASE WHEN $3 = 'recebida' THEN now() ELSE recebida_em END,
         versao = versao + 1, atualizado_por = $5
       WHERE empresa_id = $1 AND id = $2 RETURNING *`,
      [
        input.tenantId,
        input.purchaseId,
        nextStatus,
        nextMovement,
        input.actorId,
      ],
    );
    if (complete && purchase.gera_financeiro) {
      // Confirmation already creates the obligation; receiving must preserve its installments and payments.
      await runErpSystemEffects(client, 'erp.compras.gerenciar', async () => {
        const existingPayable = await client.query(
          `SELECT id FROM erp.contas_pagar WHERE empresa_id=$1 AND compra_id=$2
           AND tipo_lancamento='efetivo' AND excluido_em IS NULL LIMIT 1`,
          [input.tenantId, input.purchaseId],
        );
        if (!existingPayable.rows.length) {
          await createOrUpdatePurchasePayable(
            client,
            updatedPurchase.rows[0] as never,
            input.actorId,
            "efetivo",
          );
        }
      });
    }
    await client.query(
      `INSERT INTO erp.compras_eventos (empresa_id, compra_id, evento, dados, criado_por)
       VALUES ($1,$2,$3,$4::jsonb,$5)`,
      [
        input.tenantId,
        input.purchaseId,
        complete ? "recebida" : "recebimento_parcial",
        json({ documents, recebimento_chave: input.idempotencyKey, recebimento_hash: requestHash }),
        input.actorId,
      ],
    );
    return { documents, status: nextStatus, reused: false };
  });
}

export async function attendSaleItems(
  input: ActorInput & {
    saleId: number;
    values: PartialStockActionInput;
    idempotencyKey: string;
  },
) {
  return withTransaction(async (client) => {
    const requestHash = await commercialRequest(client, input.tenantId, 'atendimento_venda', input.idempotencyKey, { saleId: input.saleId, values: input.values });
    // O evento guarda o resultado na mesma transação que itens, reservas e documentos.
    const previous = (await client.query(
      `SELECT dados FROM erp.vendas_eventos WHERE empresa_id=$1
       AND evento IN ('atendimento_parcial','atendimento_concluido') AND dados->>'atendimento_chave'=$2
       ORDER BY id DESC LIMIT 1`, [input.tenantId, input.idempotencyKey])).rows[0];
    if (previous) {
      const stored = previous.dados as Record<string, unknown>;
      assertDeliveryReplay(stored.atendimento_hash, requestHash);
      return { ...(stored.atendimento_resultado as { documents: Record<string, unknown>[]; status: string; atendimento_status: string }), reused: true };
    }
    const legacy = await client.query(
      `SELECT id FROM erp.documentos_estoque WHERE empresa_id=$1
       AND strpos(chave_idempotencia, $2 || ':local:')=1 LIMIT 1`, [input.tenantId, input.idempotencyKey]);
    if (legacy.rows.length) throw new ErpDomainError('IDEMPOTENCY_CONFLICT', 'Esta entrega já possui documento de estoque anterior. Confira o atendimento antes de iniciar outra operação.', 409, undefined, 'verify');
    if (new Set(input.values.items.map(item => item.item_id)).size !== input.values.items.length)
      throw new ErpDomainError('VALIDATION_ERROR', 'Informe cada item apenas uma vez no atendimento.', 422);
    const saleResult = await client.query(
      `SELECT * FROM erp.vendas WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE`,
      [input.tenantId, input.saleId],
    );
    const sale = saleResult.rows[0];
    if (!sale)
      throw new ErpDomainError("SALE_NOT_FOUND", "Venda não encontrada.", 404);
    // VD-30 (regras/vendas.ts): mesma regra e mensagem da entrega total do chat.
    exigirRegra(validarEntrega({ situacao: String(sale.status), entrega: String(sale.atendimento_status) }));
    return runErpSystemEffects(client, 'erp.vendas.gerenciar', () => deliverLockedSaleItems(client, input, sale, requestHash));
  });
}
/** Entrega dos itens informados da venda já carregada e travada: baixa reserva e saldo e gera o documento de saída. */
async function deliverLockedSaleItems(
  client: SQLClient,
  input: ActorInput & { saleId: number; values: PartialStockActionInput; idempotencyKey: string },
  sale: Record<string, unknown>,
  requestHash: string,
) {
  await stockLock(client, input.tenantId);
  const groups = new Map<
    number,
    Array<{
      produtoId: number;
      quantidade: number;
      custoUnitario: number;
      vendaItemId: number;
      lote?: string | null;
      series?: string[] | null;
    }>
  >();
  for (const requested of input.values.items) {
    const itemResult = await client.query(
      `SELECT * FROM erp.vendas_itens WHERE empresa_id = $1 AND venda_id = $2 AND id = $3 AND excluido_em IS NULL FOR UPDATE`,
      [input.tenantId, input.saleId, requested.item_id],
    );
    const item = itemResult.rows[0];
    if (!item)
      throw new ErpDomainError(
        "SALE_ITEM_NOT_FOUND",
        "Item da venda não encontrado.",
        404,
      );
    const pending =
      Number(item.quantidade) - Number(item.quantidade_atendida || 0);
    if (requested.quantidade > pending + 0.00001)
      throw new ErpDomainError(
        "QUANTITY_EXCEEDS_PENDING",
        `Quantidade excede o saldo pendente de ${String(item.descricao)}.`,
        422,
      );
    const reservations = await client.query(
      `SELECT * FROM erp.reservas_estoque WHERE empresa_id = $1 AND venda_id = $2 AND venda_item_id = $3 AND status = 'ativa' FOR UPDATE`,
      [input.tenantId, input.saleId, item.id],
    );
    if (requested.local_estoque_id && reservations.rows.some(reservation => Number(reservation.local_estoque_id) !== Number(requested.local_estoque_id))) {
      throw new ErpDomainError('SALE_STOCK_LOCATION_MISMATCH', 'O local informado é diferente do local reservado nesta venda. Utilize o local da reserva para registrar a entrega.', 409);
    }
    for (const reservation of reservations.rows) {
      // O arredondamento de cada parte nunca passa do reservado, e a última entrega leva o que restou.
      const remaining = Number((Number(reservation.quantidade) - Number(reservation.quantidade_atendida || 0)).toFixed(4));
      const movementQuantity = requested.quantidade >= pending - 0.00001 ? remaining : Math.min(remaining, Number(
        (
          (requested.quantidade / Number(item.quantidade)) *
          Number(reservation.quantidade)
        ).toFixed(4),
      ));
      if (movementQuantity <= 0) continue;
      const locationId = Number(reservation.local_estoque_id);
      const group = groups.get(locationId) || [];
      group.push({
        produtoId: Number(reservation.produto_id),
        quantidade: movementQuantity,
        custoUnitario: Number(item.custo_unitario || 0),
        vendaItemId: Number(item.id),
        // Lote preferido e números de série valem para o próprio produto (não para os componentes de kit).
        ...(Number(reservation.produto_id) === Number(item.produto_id) ? { lote: requested.lote || null, series: requested.series?.length ? requested.series : null } : {}),
      });
      groups.set(locationId, group);
      await client.query(
        `UPDATE erp.saldos_estoque SET quantidade_reservada = greatest(0, quantidade_reservada - $4), versao = versao + 1
         WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3`,
        [
          input.tenantId,
          reservation.produto_id,
          locationId,
          movementQuantity,
        ],
      );
      const attended =
        Number(reservation.quantidade_atendida || 0) + movementQuantity;
      await client.query(
        `UPDATE erp.reservas_estoque SET quantidade_atendida = $3,
           status = CASE WHEN $3 >= quantidade THEN 'atendida' ELSE status END,
           encerrada_em = CASE WHEN $3 >= quantidade THEN now() ELSE encerrada_em END,
           atualizado_por = $4 WHERE empresa_id = $1 AND id = $2`,
        [input.tenantId, reservation.id, attended, input.actorId],
      );
    }
    await client.query(
      `UPDATE erp.vendas_itens SET quantidade_atendida = quantidade_atendida + $4, atualizado_por = $5
       WHERE empresa_id = $1 AND venda_id = $2 AND id = $3`,
      [
        input.tenantId,
        input.saleId,
        item.id,
        requested.quantidade,
        input.actorId,
      ],
    );
  }
  const documents: Record<string, unknown>[] = [];
  let groupIndex = 0;
  for (const [locationId, items] of groups) {
    documents.push(
      await createFinalStockDocument(client, {
        tenantId: input.tenantId,
        actorId: input.actorId,
        tipo: "saida",
        localEstoqueId: locationId,
        entidadeId: Number(sale.cliente_id),
        vendaId: input.saleId,
        motivo: input.values.observacoes || "Atendimento parcial de venda",
        chaveIdempotencia: `${input.idempotencyKey}:local:${locationId}:${groupIndex++}`,
        items,
        historical: true,
        movementType: "saida",
        originType: "venda",
      }),
    );
  }
  const pendingResult = await client.query(
    `SELECT count(*) FILTER (WHERE produto_id IS NOT NULL AND quantidade_atendida < quantidade)::int AS pendentes
     FROM erp.vendas_itens WHERE empresa_id = $1 AND venda_id = $2 AND excluido_em IS NULL`,
    [input.tenantId, input.saleId],
  );
  const complete = Number(pendingResult.rows[0]?.pendentes || 0) === 0;
  const nextAttendanceStatus = complete ? "atendido" : "parcial";
  await client.query(
    `UPDATE erp.vendas SET atendimento_status = $3,
       atendida_em = CASE WHEN $3 = 'atendido' THEN now() ELSE atendida_em END,
       versao = versao + 1, atualizado_por = $4 WHERE empresa_id = $1 AND id = $2`,
    [input.tenantId, input.saleId, nextAttendanceStatus, input.actorId],
  );
  const result = { documents, status: "confirmada", atendimento_status: nextAttendanceStatus };
  await client.query(
    `INSERT INTO erp.vendas_eventos (empresa_id, venda_id, evento, status_anterior, status_novo, versao, dados, criado_por)
     SELECT $1,$2,$3,$4,$5,versao,$6::jsonb,$7 FROM erp.vendas WHERE empresa_id = $1 AND id = $2`,
    [
      input.tenantId,
      input.saleId,
      complete ? "atendimento_concluido" : "atendimento_parcial",
      sale.status,
      sale.status,
      json({ documents, atendimento_status: nextAttendanceStatus, atendimento_chave: input.idempotencyKey, atendimento_hash: requestHash, atendimento_resultado: result }),
      input.actorId,
    ],
  );
  return result;
}

export async function preflightSaleFiscal(
  tenantId: number,
  saleId: number,
  ambiente: 'homologacao' | 'producao' = 'producao',
): Promise<FiscalPreflightResult> {
  const details = await getErpSaleDetails(tenantId, saleId);
  const sale = details.sale;
  const rows = await runQuery<Record<string, unknown>>(
    `SELECT entidades.*, configs.id AS configuracao_id, configs.cnpj AS emitente_cnpj,
       configs.inscricao_estadual AS emitente_ie, configs.endereco_codigo_municipio AS emitente_codigo_municipio
     FROM erp.entidades
     LEFT JOIN erp.fiscal_issuer_for_operations($1,$3) configs(empresa_id,id,cnpj,inscricao_estadual,endereco_codigo_municipio) ON configs.empresa_id = entidades.empresa_id
     WHERE entidades.empresa_id = $1 AND entidades.id = $2`,
    [tenantId, sale.cliente_id, ambiente],
  );
  const customer = rows[0] || {};
  const issues: FiscalPreflightIssue[] = [];
  const required = (
    condition: unknown,
    code: string,
    field: string,
    message: string,
  ) => {
    if (!condition) issues.push({ code, field, message, severity: "error" });
  };
  required(
    customer.configuracao_id,
    "FISCAL_CONFIG_MISSING",
    "configuracao_fiscal",
    "Configure os dados fiscais da empresa.",
  );
  required(
    customer.emitente_cnpj,
    "ISSUER_DOCUMENT_MISSING",
    "configuracao_fiscal.cnpj",
    "Informe o CNPJ do emitente.",
  );
  required(
    customer.emitente_codigo_municipio,
    "ISSUER_CITY_CODE_MISSING",
    "configuracao_fiscal.endereco_codigo_municipio",
    "Informe o código IBGE do municipio do emitente.",
  );
  required(
    customer.documento,
    "CUSTOMER_DOCUMENT_MISSING",
    "cliente.documento",
    "Informe o CPF ou CNPJ do cliente.",
  );
  required(
    customer.cep &&
      customer.logradouro &&
      customer.numero &&
      customer.cidade &&
      customer.uf,
    "CUSTOMER_ADDRESS_INCOMPLETE",
    "cliente.endereco",
    "Complete o endereço fiscal do cliente.",
  );
  required(
    Number(sale.total) > 0,
    "SALE_TOTAL_INVALID",
    "venda.total",
    "A venda precisa ter total maior que zero.",
  );
  for (const item of details.items) {
    if (item.tipo === "produto") {
      const products = await runQuery<Record<string, unknown>>(
        `SELECT ncm, origem, unidade_medida FROM erp.produtos WHERE empresa_id = $1 AND id = $2`,
        [tenantId, item.item_id],
      );
      required(
        products[0]?.ncm,
        "PRODUCT_NCM_MISSING",
        `itens.${item.id}.ncm`,
        `Informe o NCM de ${String(item.descricao)}.`,
      );
      required(
        products[0]?.origem,
        "PRODUCT_ORIGIN_MISSING",
        `itens.${item.id}.origem`,
        `Informe a origem de ${String(item.descricao)}.`,
      );
      required(
        products[0]?.unidade_medida,
        "PRODUCT_UNIT_MISSING",
        `itens.${item.id}.unidade`,
        `Informe a unidade de ${String(item.descricao)}.`,
      );
    } else {
      const services = await runQuery<Record<string, unknown>>(
        `SELECT codigo_servico_municipal FROM erp.servicos WHERE empresa_id = $1 AND id = $2`,
        [tenantId, item.item_id],
      );
      if (!services[0]?.codigo_servico_municipal) {
        issues.push({
          code: "SERVICE_CODE_MISSING",
          field: `itens.${item.id}.codigo_servico_municipal`,
          message: `Informe o código municipal de ${String(item.descricao)}.`,
          severity: "warning",
        });
      }
    }
  }
  return { ready: !issues.some((issue) => issue.severity === "error"), issues };
}

export async function listReconciliationRules(tenantId: number) {
  return runQuery(
    `SELECT regras.id::text, regras.nome, regras.conta_financeira_id::text, contas.nome AS conta,
       regras.correspondencia_exata, regras.correspondencia_aproximada,
       regras.tolerancia_dias, regras.tolerancia_valor, regras.ativo
     FROM erp.regras_conciliacao_bancaria regras
     LEFT JOIN erp.contas_financeiras contas ON contas.empresa_id = regras.empresa_id AND contas.id = regras.conta_financeira_id
     WHERE regras.empresa_id = $1 AND regras.excluido_em IS NULL ORDER BY regras.nome`,
    [tenantId],
  );
}

export async function saveReconciliationRule(
  input: ActorInput & { values: Record<string, unknown> },
) {
  const result = await runQuery(
    `INSERT INTO erp.regras_conciliacao_bancaria
       (empresa_id, conta_financeira_id, nome, correspondencia_exata, correspondencia_aproximada,
        tolerancia_dias, tolerancia_valor, criado_por, atualizado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)
     ON CONFLICT (empresa_id, (COALESCE(conta_financeira_id, 0))) WHERE excluido_em IS NULL AND ativo = true
     DO UPDATE SET nome = EXCLUDED.nome, correspondencia_exata = EXCLUDED.correspondencia_exata,
       correspondencia_aproximada = EXCLUDED.correspondencia_aproximada,
       tolerancia_dias = EXCLUDED.tolerancia_dias, tolerancia_valor = EXCLUDED.tolerancia_valor,
       atualizado_por = EXCLUDED.atualizado_por
     RETURNING id::text`,
    [
      input.tenantId,
      input.values.conta_financeira_id || null,
      input.values.nome,
      input.values.correspondencia_exata,
      input.values.correspondencia_aproximada,
      input.values.tolerancia_dias,
      input.values.tolerancia_valor,
      input.actorId,
    ],
  );
  return result[0];
}

type ReconciliationCandidate = {
  transacao_id: string; pagamento_id: string | null; adiantamento_id: string | null; transferencia_id: string | null
  data: unknown; descricao: string; valor: unknown; data_pagamento: unknown; valor_liquido: unknown
  diferenca_valor: unknown; diferenca_dias: number; repasse: boolean; sentido: string
}

/**
 * CB-31: cada linha pendente do extrato com o movimento mais parecido da mesma conta e do mesmo sentido: recebimento,
 * pagamento, adiantamento, transferência ou repasse previsto do cartão. Um movimento é sugerido para uma linha só, e a
 * sugestão é segura quando não há outro par igualmente bom, nem para a linha nem para o movimento.
 */
export async function suggestBankReconciliations(tenantId: number) {
  const candidates = await runQuery<ReconciliationCandidate>(
    `WITH linhas AS (
       SELECT t.id, t.conta_financeira_id, t.tipo, t.data_transacao, t.descricao, t.valor,
         t.valor - coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = t.empresa_id AND i.transacao_bancaria_id = t.id AND i.desfeito_em IS NULL), 0) AS falta,
         coalesce(regra.tolerancia_valor, 0) AS tolerancia_valor, coalesce(regra.tolerancia_dias, 5) AS tolerancia_dias
       FROM erp.transacoes_bancarias t
       -- Uma regra só por linha: a da conta vale antes da geral.
       LEFT JOIN LATERAL (SELECT r.tolerancia_valor, r.tolerancia_dias FROM erp.regras_conciliacao_bancaria r
         WHERE r.empresa_id = t.empresa_id AND (r.conta_financeira_id = t.conta_financeira_id OR r.conta_financeira_id IS NULL) AND r.ativo AND r.excluido_em IS NULL
         ORDER BY r.conta_financeira_id NULLS LAST, r.id DESC LIMIT 1) regra ON true
       WHERE t.empresa_id = $1 AND t.status = 'pendente' AND t.excluido_em IS NULL
     ),
     movimentos AS (
       SELECT p.id AS pagamento_id, NULL::bigint AS adiantamento_id, NULL::bigint AS transferencia_id, p.conta_financeira_id,
         CASE WHEN p.tipo = 'receber' THEN 'credito' ELSE 'debito' END AS tipo, p.data_pagamento AS data, p.valor_liquido AS valor, false AS repasse
       FROM erp.pagamentos p WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND p.estornado_em IS NULL AND p.estorno_de_pagamento_id IS NULL AND NOT p.conciliado AND p.valor_liquido > 0
         AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = p.empresa_id AND i.pagamento_id = p.id AND i.desfeito_em IS NULL)
       UNION ALL
       SELECT NULL, a.id, NULL, a.conta_financeira_id, CASE WHEN (a.lado = 'receber') = (a.tipo = 'constituicao') THEN 'credito' ELSE 'debito' END, a.data_movimento, a.valor, false
       FROM erp.adiantamentos a WHERE a.empresa_id = $1 AND a.tipo <> 'reversao'
         AND NOT EXISTS (SELECT 1 FROM erp.adiantamentos r WHERE r.empresa_id = a.empresa_id AND r.reversao_de_id = a.id)
         AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = a.empresa_id AND i.adiantamento_id = a.id AND i.desfeito_em IS NULL)
       UNION ALL
       -- A transferência aparece nos dois extratos: saída na origem e entrada no destino.
       SELECT NULL, NULL, f.id, ponta.conta, ponta.tipo, f.data_transferencia, f.valor, false
       FROM erp.transferencias_financeiras f CROSS JOIN LATERAL (VALUES (f.conta_origem_id, 'debito'), (f.conta_destino_id, 'credito')) AS ponta(conta, tipo)
       WHERE f.empresa_id = $1 AND f.status = 'concluida' AND f.pagamento_origem_id IS NULL AND f.excluido_em IS NULL
         AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens i JOIN erp.transacoes_bancarias o ON o.empresa_id = i.empresa_id AND o.id = i.transacao_bancaria_id
           WHERE i.empresa_id = f.empresa_id AND i.transferencia_financeira_id = f.id AND i.desfeito_em IS NULL AND o.conta_financeira_id = ponta.conta)
       UNION ALL
       -- Repasses previstos da maquininha (cartão): crédito no banco de destino perto da data e do valor previstos.
       SELECT NULL, NULL, f.id, f.conta_destino_id, 'credito', f.data_transferencia, f.valor, true
       FROM erp.transferencias_financeiras f WHERE f.empresa_id = $1 AND f.status = 'pendente' AND f.pagamento_origem_id IS NOT NULL AND f.excluido_em IS NULL
     ),
     pares AS (
       SELECT l.id AS transacao_id, m.*, l.data_transacao, l.descricao, l.valor AS valor_extrato,
         abs(l.falta - m.valor) AS diferenca_valor, abs(l.data_transacao - m.data) AS diferenca_dias,
         row_number() OVER (PARTITION BY l.id ORDER BY abs(l.falta - m.valor), abs(l.data_transacao - m.data), m.repasse, coalesce(m.pagamento_id, m.adiantamento_id, m.transferencia_id)) AS posicao
       FROM linhas l JOIN movimentos m ON m.conta_financeira_id = l.conta_financeira_id AND m.tipo = l.tipo
         AND abs(l.falta - m.valor) <= CASE WHEN m.repasse THEN m.valor * $2::numeric ELSE l.tolerancia_valor END
         AND abs(l.data_transacao - m.data) <= CASE WHEN m.repasse THEN 5 ELSE l.tolerancia_dias END
         AND (NOT m.repasse OR l.falta = l.valor)
     )
     SELECT transacao_id::text, pagamento_id::text, adiantamento_id::text, transferencia_id::text, data_transacao AS data, descricao, valor_extrato AS valor,
       data AS data_pagamento, valor AS valor_liquido, diferenca_valor, diferenca_dias::int, repasse, tipo AS sentido
     FROM pares WHERE posicao <= 50
     ORDER BY diferenca_valor, diferenca_dias, repasse, transacao_id, posicao`,
    [tenantId, CARD_TRANSFER_TOLERANCE],
  );
  const movementKey = (row: ReconciliationCandidate) => row.pagamento_id ? `p${row.pagamento_id}` : row.adiantamento_id ? `a${row.adiantamento_id}`
    // Na transferência, cada ponta casa com o extrato da sua conta: o sentido da linha separa as duas.
    : `t${row.transferencia_id}:${row.sentido}`;
  const quality = (row: ReconciliationCandidate) => `${Number(row.diferenca_valor)}|${row.diferenca_dias}`;
  const ties = new Map<string, number>();
  for (const row of candidates) for (const key of [`l${row.transacao_id}|${quality(row)}`, `${movementKey(row)}|${quality(row)}`]) ties.set(key, (ties.get(key) || 0) + 1);
  const usedLines = new Set<string>(), usedMovements = new Set<string>();
  const suggestions: Array<Record<string, unknown>> = [];
  for (const row of candidates) {
    const movement = movementKey(row);
    if (usedLines.has(row.transacao_id) || usedMovements.has(movement)) continue;
    usedLines.add(row.transacao_id); usedMovements.add(movement);
    const exactValue = Number(row.diferenca_valor) === 0;
    const unique = ties.get(`l${row.transacao_id}|${quality(row)}`) === 1 && ties.get(`${movement}|${quality(row)}`) === 1;
    const { repasse, sentido: _sentido, ...fields } = row;
    suggestions.push({ ...fields,
      tipo: repasse ? (exactValue ? "repasse" : "repasse_divergente") : exactValue && row.diferenca_dias === 0 ? "exata" : "aproximada",
      segura: unique && (!repasse || exactValue) });
  }
  return suggestions.sort((a, b) => Number(a.transacao_id) - Number(b.transacao_id));
}

export async function setBankTransactionIgnored(
  input: ActorInput & { transactionId: number; ignored: boolean },
) {
  const rows = await runQuery(
    `UPDATE erp.transacoes_bancarias SET status = $3,
       metadata = metadata || jsonb_build_object('ignorada_por', $4::bigint, 'ignorada_em', now()), atualizado_por = $4
     WHERE empresa_id = $1 AND id = $2 AND status IN ('pendente', 'ignorada') AND excluido_em IS NULL
     RETURNING id::text, status`,
    [
      input.tenantId,
      input.transactionId,
      input.ignored ? "ignorada" : "pendente",
      input.actorId,
    ],
  );
  if (!rows[0])
    throw new ErpDomainError(
      "BANK_TRANSACTION_NOT_FOUND",
      "Transação bancária não encontrada.",
      404,
    );
  return rows[0];
}

export async function listCompletedBankReconciliations(tenantId: number) {
  return runQuery<Record<string, unknown>>(
    `SELECT itens.transacao_bancaria_id::text, itens.pagamento_id::text, itens.adiantamento_id::text, itens.transferencia_financeira_id::text AS transferencia_id, itens.origem_conciliacao,
       itens.valor_conciliado, itens.criado_em AS conciliado_em,
       transacoes.data_transacao AS data, transacoes.descricao
     FROM erp.conciliacoes_bancarias_itens itens
     JOIN erp.transacoes_bancarias transacoes ON transacoes.empresa_id = itens.empresa_id AND transacoes.id = itens.transacao_bancaria_id
     WHERE itens.empresa_id = $1 AND itens.desfeito_em IS NULL
     ORDER BY itens.criado_em DESC LIMIT 100`,
    [tenantId],
  );
}

export async function undoBankReconciliation(
  input: ActorInput & { transactionId: number },
) {
  return withTransaction(async (client) => {
    const current = await client.query(
      `SELECT itens.id, itens.conciliacao_id, itens.transferencia_financeira_id, transacoes.data_transacao
       FROM erp.conciliacoes_bancarias_itens itens
       JOIN erp.transacoes_bancarias transacoes ON transacoes.empresa_id = itens.empresa_id AND transacoes.id = itens.transacao_bancaria_id
       WHERE itens.empresa_id = $1 AND itens.transacao_bancaria_id = $2 AND itens.desfeito_em IS NULL FOR UPDATE`,
      [input.tenantId, input.transactionId],
    );
    const items = current.rows;
    if (!items.length)
      throw new ErpDomainError(
        "RECONCILIATION_NOT_FOUND",
        "Conciliação ativa não encontrada.",
        404,
      );
    const transactionDate = items[0].data_transacao instanceof Date
      ? items[0].data_transacao.toISOString().slice(0, 10)
      : String(items[0].data_transacao).slice(0, 10)
    await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date: transactionDate })
    await undoLinks(client, { ...input, items: items as Array<{ id: unknown; conciliacao_id: unknown }> });
    // Repasse do cartão conciliado volta a ser previsto, com a data e o valor originais.
    const transfers = items.map((item) => item.transferencia_financeira_id).filter(Boolean).map(Number)
    if (transfers.length) await client.query(
      `UPDATE erp.transferencias_financeiras SET status = 'pendente', atualizado_por = $3,
         valor = coalesce((metadata ->> 'valor_previsto')::numeric, valor), data_transferencia = coalesce((metadata ->> 'data_prevista')::date, data_transferencia)
       WHERE empresa_id = $1 AND id = ANY($2::bigint[]) AND status = 'concluida' AND pagamento_origem_id IS NOT NULL`,
      [input.tenantId, transfers, input.actorId],
    );
    return { ids: items.map((item) => String(item.id)), status: "desfeita" };
  });
}

export async function runErpAutomation(input: ActorInput & { tipo: string; competencia?: string }) {
  const competence=date(input.competencia);
  return runRecoverableErpAutomation({...input,competencia:competence},async()=>{
    let result: unknown = { total: 0 };
    if (input.tipo === "contratos")
      result = await processDueSalesContracts({ ...input, until: competence });
    else if (input.tipo === "recorrencias_financeiras") {
      const financial = await processErpFinancialRecurrences({
        ...input,
        throughDate: competence,
      });
      const purchases = await processPurchaseRecurrences({...input,throughDate:competence});
      result = {financial,purchases};
    }
    else if (input.tipo === "titulos_vencidos") {
      // Vencido é estado calculado (data < hoje e saldo > 0): a rotina só conta, sem gravar status, para não
      // apagar o "parcial" nem deixar o valor gravado desatualizado entre execuções.
      const rows = await runQuery(`SELECT
           (SELECT count(*) FROM erp.contas_receber_parcelas parcelas ${financialCompositionSql('receber')}
             WHERE parcelas.empresa_id=$1 AND parcelas.excluido_em IS NULL AND parcelas.status IN ('aberto','parcial','vencido') AND parcelas.data_vencimento<$2 AND composicao.saldo>0)::int AS receber,
           (SELECT count(*) FROM erp.contas_pagar_parcelas parcelas ${financialCompositionSql('pagar')}
             WHERE parcelas.empresa_id=$1 AND parcelas.excluido_em IS NULL AND parcelas.status IN ('aberto','parcial','vencido') AND parcelas.data_vencimento<$2 AND composicao.saldo>0)::int AS pagar`,
        [input.tenantId, competence]);
      result = { total: Number(rows[0].receber) + Number(rows[0].pagar), receber: Number(rows[0].receber), pagar: Number(rows[0].pagar) };
    } else if (input.tipo === "estoque_minimo") {
      const rows = await runQuery(
        `SELECT count(*)::int AS total FROM erp.vw_posicao_estoque WHERE empresa_id = $1 AND situacao = 'repor'`,
        [input.tenantId],
      );
      result = rows[0];
    } else if (input.tipo === 'indicadores') {
      result = await getProfessionalOverview(input.tenantId);
    } else {
      throw new ErpDomainError('VALIDATION_ERROR', 'Rotina desconhecida.', 422);
    }
    return result;
  });
}

export async function getProfessionalOverview(tenantId: number) {
  const rows = await runQuery<Record<string, unknown>>(
    `SELECT
       COALESCE((SELECT sum(composicao.saldo) FROM erp.contas_receber_parcelas parcelas JOIN erp.contas_receber contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_receber_id ${financialCompositionSql('receber')} WHERE parcelas.empresa_id = $1 AND contas.tipo_lancamento='efetivo' AND parcelas.status IN ('aberto','parcial','vencido') AND parcelas.excluido_em IS NULL),0) AS saldo_receber,
       COALESCE((SELECT sum(composicao.saldo) FROM erp.contas_pagar_parcelas parcelas JOIN erp.contas_pagar contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_pagar_id ${financialCompositionSql('pagar')} WHERE parcelas.empresa_id = $1 AND contas.tipo_lancamento='efetivo' AND parcelas.status IN ('aberto','parcial','vencido') AND parcelas.excluido_em IS NULL),0) AS saldo_pagar,
       COALESCE((SELECT sum(composicao.saldo) FROM erp.contas_receber_parcelas parcelas JOIN erp.contas_receber contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_receber_id ${financialCompositionSql('receber')} WHERE parcelas.empresa_id = $1 AND contas.tipo_lancamento='efetivo' AND parcelas.status IN ('aberto','parcial','vencido') AND parcelas.data_vencimento < ${ERP_TODAY_SQL} AND parcelas.excluido_em IS NULL),0) AS receber_vencido,
       COALESCE((SELECT sum(composicao.saldo) FROM erp.contas_pagar_parcelas parcelas JOIN erp.contas_pagar contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_pagar_id ${financialCompositionSql('pagar')} WHERE parcelas.empresa_id = $1 AND contas.tipo_lancamento='efetivo' AND parcelas.data_vencimento BETWEEN ${ERP_TODAY_SQL} AND ${ERP_TODAY_SQL} + 7 AND parcelas.status IN ('aberto','parcial','vencido') AND parcelas.excluido_em IS NULL),0) AS pagar_proximos_7_dias,
       COALESCE((SELECT sum(composicao.saldo) FROM erp.contas_receber_parcelas parcelas JOIN erp.contas_receber contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_receber_id ${financialCompositionSql('receber')} WHERE parcelas.empresa_id = $1 AND contas.tipo_lancamento='previsao' AND parcelas.status IN ('aberto','parcial','vencido') AND parcelas.excluido_em IS NULL),0) AS previsao_receber,
       COALESCE((SELECT sum(composicao.saldo) FROM erp.contas_pagar_parcelas parcelas JOIN erp.contas_pagar contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_pagar_id ${financialCompositionSql('pagar')} WHERE parcelas.empresa_id = $1 AND contas.tipo_lancamento='previsao' AND parcelas.status IN ('aberto','parcial','vencido') AND parcelas.excluido_em IS NULL),0) AS previsao_pagar,
       COALESCE((SELECT sum(total) FROM erp.vendas WHERE empresa_id = $1 AND data_venda >= date_trunc('month', ${ERP_TODAY_SQL}) AND data_venda < date_trunc('month', ${ERP_TODAY_SQL}) + interval '1 month' AND status IN ('confirmada','faturada') AND tipo_documento = 'venda' AND excluido_em IS NULL),0) AS vendas_mes,
       COALESCE((SELECT sum(total) FROM erp.compras WHERE empresa_id = $1 AND data_compra >= date_trunc('month', ${ERP_TODAY_SQL}) AND data_compra < date_trunc('month', ${ERP_TODAY_SQL}) + interval '1 month' AND status IN ('confirmada','parcialmente_recebida','recebida') AND tipo_movimento='compra' AND excluido_em IS NULL),0) AS compras_mes,
       COALESCE((SELECT sum(total) FROM erp.vendas WHERE empresa_id = $1 AND data_venda >= date_trunc('month', ${ERP_TODAY_SQL}) - interval '1 month' AND data_venda < date_trunc('month', ${ERP_TODAY_SQL}) AND status IN ('confirmada','faturada') AND tipo_documento = 'venda' AND excluido_em IS NULL),0) AS vendas_mes_anterior,
       COALESCE((SELECT sum(total) FROM erp.compras WHERE empresa_id = $1 AND data_compra >= date_trunc('month', ${ERP_TODAY_SQL}) - interval '1 month' AND data_compra < date_trunc('month', ${ERP_TODAY_SQL}) AND status IN ('confirmada','parcialmente_recebida','recebida') AND tipo_movimento='compra' AND excluido_em IS NULL),0) AS compras_mes_anterior,
       (COALESCE((SELECT sum(saldo_inicial) FROM erp.contas_financeiras WHERE empresa_id = $1 AND excluido_em IS NULL),0)
         + COALESCE((SELECT sum(CASE WHEN estorno_de_pagamento_id IS NULL THEN valor_liquido ELSE -valor_liquido END) FROM erp.pagamentos WHERE empresa_id = $1 AND tipo = 'receber' AND data_pagamento <= ${ERP_TODAY_SQL} AND excluido_em IS NULL),0)
         - COALESCE((SELECT sum(CASE WHEN estorno_de_pagamento_id IS NULL THEN valor_liquido ELSE -valor_liquido END) FROM erp.pagamentos WHERE empresa_id = $1 AND tipo = 'pagar' AND data_pagamento <= ${ERP_TODAY_SQL} AND excluido_em IS NULL),0)
         + COALESCE((SELECT sum(CASE
             WHEN a.tipo='reversao' THEN CASE WHEN (original.lado='receber')=(original.tipo='constituicao') THEN -a.valor ELSE a.valor END
             WHEN (a.lado='receber')=(a.tipo='constituicao') THEN a.valor ELSE -a.valor END)
           FROM erp.adiantamentos a LEFT JOIN erp.adiantamentos original ON original.empresa_id=a.empresa_id AND original.id=a.reversao_de_id
           WHERE a.empresa_id=$1 AND a.data_movimento<=${ERP_TODAY_SQL}),0)) AS saldo_atual,
       NULL::numeric AS margem_bruta_mes,
       (SELECT count(*) FROM erp.vw_posicao_estoque WHERE empresa_id = $1 AND situacao = 'repor')::int AS produtos_repor,
       (SELECT count(*) FROM erp.transacoes_bancarias WHERE empresa_id = $1 AND status IN ('pendente','parcial') AND excluido_em IS NULL)::int AS conciliacoes_pendentes,
       (SELECT count(*) FROM erp.ordens_servico WHERE empresa_id = $1 AND status IN ('aprovada','em_execucao') AND excluido_em IS NULL)::int AS ordens_abertas`,
    [tenantId],
  );
  return rows[0] || {};
}

// Vendas menos devoluções, na data da venda, como na margem e na curva ABC.
const RETURNED_BY_SALE = 'LEFT JOIN (SELECT venda_id, sum(valor_total) AS valor FROM erp.devolucoes WHERE empresa_id = $1 GROUP BY venda_id) devolvido ON devolvido.venda_id = vendas.id'
export async function listProfessionalReport(input: {
  tenantId: number;
  report: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}) {
  if (isRetiredErpReport(input.report)) {
    throw new ErpDomainError("REPORT_RETIRED", "Este relatório foi descontinuado.", 410);
  }
  const from =
    input.from ||
    erpToday().slice(0, 4) + '-01-01';
  const to = input.to || erpToday();
  if (!erpDateSchema.safeParse(from).success || !erpDateSchema.safeParse(to).success || from > to) throw new ErpDomainError('VALIDATION_ERROR','Informe um período válido para o relatório.',422);
  if (input.report === 'dre-caixa' || input.report === 'dre-competencia') return dreCategoryRecords(input.tenantId,{
    inicio:from,fim:to,visao:input.report === 'dre-caixa' ? 'caixa' : 'competencia',page:input.page,pageSize:input.pageSize,
  })
  const reports: Record<string, string> = {
    "fluxo-de-caixa": cashFlowSql(),
    "aging-receber": agingSql("receber"),
    "aging-pagar": agingSql("pagar"),
    comissoes: commissionSummarySql(),
    "margem-vendas": marginSql('venda'),
    "margem-itens": marginSql('item'),
    "margem-clientes": marginSql('cliente'),
    "posicao-financeira": `SELECT tipo, status, count(*)::int AS parcelas, sum(saldo)::numeric(18,2) AS saldo FROM (
      SELECT 'receber'::text AS tipo, CASE WHEN contas.tipo_lancamento='previsao' THEN 'previsao' ELSE parcelas.status END AS status, composicao.saldo FROM erp.contas_receber_parcelas parcelas JOIN erp.contas_receber contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_receber_id ${financialCompositionSql('receber')} WHERE parcelas.empresa_id = $1 AND contas.status<>'cancelado' AND contas.excluido_em IS NULL AND parcelas.status<>'cancelado' AND parcelas.data_vencimento BETWEEN $2 AND $3 AND parcelas.excluido_em IS NULL
      UNION ALL SELECT 'pagar'::text, CASE WHEN contas.tipo_lancamento='previsao' THEN 'previsao' ELSE parcelas.status END, composicao.saldo FROM erp.contas_pagar_parcelas parcelas JOIN erp.contas_pagar contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_pagar_id ${financialCompositionSql('pagar')} WHERE parcelas.empresa_id = $1 AND contas.status<>'cancelado' AND contas.excluido_em IS NULL AND parcelas.status<>'cancelado' AND parcelas.data_vencimento BETWEEN $2 AND $3 AND parcelas.excluido_em IS NULL
      ) posicao GROUP BY tipo, status ORDER BY tipo, status`,
    "vendas-clientes": `SELECT entidades.nome AS cliente, count(*)::int AS vendas, sum(coalesce(devolvido.valor, 0))::numeric(18,2) AS devolvido, sum(vendas.total - coalesce(devolvido.valor, 0))::numeric(18,2) AS total FROM erp.vendas ${RETURNED_BY_SALE} JOIN erp.entidades ON entidades.empresa_id = vendas.empresa_id AND entidades.id = vendas.cliente_id WHERE vendas.empresa_id = $1 AND vendas.data_venda BETWEEN $2 AND $3 AND vendas.status IN ('confirmada','faturada') AND vendas.tipo_documento = 'venda' AND vendas.excluido_em IS NULL GROUP BY entidades.id,entidades.nome ORDER BY total DESC`,
    "vendas-vendedores": `SELECT COALESCE(vendedores.nome, 'Sem vendedor') AS vendedor, count(*)::int AS vendas, sum(coalesce(devolvido.valor, 0))::numeric(18,2) AS devolvido, sum(vendas.total - coalesce(devolvido.valor, 0))::numeric(18,2) AS total FROM erp.vendas ${RETURNED_BY_SALE} LEFT JOIN erp.entidades vendedores ON vendedores.empresa_id = vendas.empresa_id AND vendedores.id = vendas.vendedor_id WHERE vendas.empresa_id = $1 AND vendas.data_venda BETWEEN $2 AND $3 AND vendas.status IN ('confirmada','faturada') AND vendas.tipo_documento = 'venda' AND vendas.excluido_em IS NULL GROUP BY vendedores.id,vendedores.nome ORDER BY total DESC`,
    "vendas-produtos": `SELECT itens.descricao AS produto, sum(itens.quantidade - coalesce(devolvido.quantidade, 0))::numeric(18,4) AS quantidade, sum(coalesce(devolvido.valor, 0))::numeric(18,2) AS devolvido, sum(coalesce(itens.total * vendas.total / NULLIF(vendas.subtotal,0), 0) - coalesce(devolvido.valor, 0))::numeric(18,2) AS total FROM erp.vendas_itens itens LEFT JOIN (SELECT venda_item_id, sum(valor) AS valor, sum(quantidade) AS quantidade FROM erp.devolucoes_itens WHERE empresa_id = $1 GROUP BY venda_item_id) devolvido ON devolvido.venda_item_id = itens.id JOIN erp.vendas vendas ON vendas.empresa_id = itens.empresa_id AND vendas.id = itens.venda_id WHERE itens.empresa_id = $1 AND vendas.data_venda BETWEEN $2 AND $3 AND vendas.status IN ('confirmada','faturada') AND vendas.tipo_documento = 'venda' AND vendas.excluido_em IS NULL AND itens.excluido_em IS NULL GROUP BY itens.produto_id,itens.servico_id,itens.descricao ORDER BY total DESC`,
    "compras-fornecedores": `SELECT entidades.nome AS fornecedor, count(*)::int AS compras, sum(compras.total)::numeric(18,2) AS total FROM erp.compras JOIN erp.entidades ON entidades.empresa_id = compras.empresa_id AND entidades.id = compras.fornecedor_id WHERE compras.empresa_id = $1 AND compras.data_compra BETWEEN $2 AND $3 AND compras.status IN ('confirmada','parcialmente_recebida','recebida') AND compras.tipo_movimento='compra' AND compras.excluido_em IS NULL GROUP BY entidades.id,entidades.nome ORDER BY total DESC`,
    "compras-categorias": `SELECT COALESCE(categorias.nome, 'Sem categoria') AS categoria, count(*)::int AS compras, sum(compras.total)::numeric(18,2) AS total FROM erp.compras LEFT JOIN erp.categorias ON categorias.empresa_id = compras.empresa_id AND categorias.id = compras.categoria_id WHERE compras.empresa_id = $1 AND compras.data_compra BETWEEN $2 AND $3 AND compras.status IN ('confirmada','parcialmente_recebida','recebida') AND compras.tipo_movimento='compra' AND compras.excluido_em IS NULL GROUP BY categorias.id,categorias.nome ORDER BY total DESC`,
    "valor-estoque": `SELECT produto, sku, local_estoque AS local, quantidade_fisica, custo_medio, valor_estoque FROM erp.vw_posicao_estoque WHERE empresa_id = $1 ORDER BY valor_estoque DESC`,
  };
  const sql = reports[input.report];
  if (!sql)
    throw new ErpDomainError("UNKNOWN_REPORT", "Relatório desconhecido.", 404);
  const parameters =
    input.report === "valor-estoque"
      ? [input.tenantId]
      : [input.tenantId, from, to];
  if (input.page !== undefined || input.pageSize !== undefined) {
    const page = Math.max(1, Math.floor(input.page || 1));
    const size = Math.min(50, Math.max(10, Math.floor(input.pageSize || 20)));
    return runQuery<Record<string, unknown>>(`${sql} LIMIT $${parameters.length + 1} OFFSET $${parameters.length + 2}`, [...parameters, size + 1, (page - 1) * size]);
  }
  return runQuery<Record<string, unknown>>(sql, parameters);
}
