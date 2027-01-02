import { validarAcaoContrato, validarAtivacaoContrato, validarCicloContrato, validarEfetivacaoVersao, validarVigenciaRetomada, situacaoAposAcaoContrato } from '../../regras/contratos';
import { exigirRegra } from '../core/exigirRegra';
import { categoriaDaVendaDoContrato, exigirCategoriaDeReceita } from '../core/companySettings';
import { tipoDaVenda } from '../../regras/vendas';
import { erpToday } from '@/products/erp/server/core/businessDate'
import { nextDocumentNumber } from '@/products/erp/server/core/documentNumbers'
import { runQuery, withTransaction, type SQLClient } from "@/lib/postgres";
import { assertErpPeriodOpen } from '../contabilidade/periodRepository';
import {
  contractSchema,
  assertCommercialReplay,
  nextCommercialCycle,
  previousCommercialDay,
  contractDueDate,
} from "@/products/erp/shared/commercialContracts";
import { lineTotal, sumMoney } from "@/products/erp/shared/erpMoney";
import { ErpDomainError } from "@/products/erp/shared/erpErrors";
import {
  erpDateSchema,
  erpIdempotencyKeySchema,
} from "@/products/erp/shared/erpTransport";

type Actor = { tenantId: number; actorId: number };
export async function changeSalesContractState(input: Actor & { id: number; expectedVersion: number; action: 'suspender' | 'retomar' | 'encerrar'; motivo: string }) {
  const motivo = String(input.motivo ?? '').trim();
  if (motivo.length < 3 || motivo.length > 1000 || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)
    throw new ErpDomainError('VALIDATION_ERROR', 'Informe a versão atual e um motivo de 3 a 1000 caracteres.', 422);
  return withTransaction(async client => {
    const row = (await client.query('SELECT * FROM erp.contratos_vendas WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL FOR UPDATE', [input.tenantId, input.id])).rows[0];
    const allowed = (await client.query('SELECT shared.has_erp_capability($1::bigint, $2::text) AS ok', [input.tenantId, 'erp.vendas.gerenciar'])).rows[0]?.ok;
    if (!allowed) throw new ErpDomainError('ACCESS_DENIED', 'Seu perfil não permite alterar contratos.', 403);
    if (!row) throw new ErpDomainError('NOT_FOUND', 'Contrato não encontrado.', 404);
    if (Number(row.versao) !== input.expectedVersion) throw new ErpDomainError('VERSION_CONFLICT', 'O contrato mudou. Atualize antes de continuar.', 409);
    // CT-02 (regras/contratos.ts → validarAcaoContrato)
    exigirRegra(validarAcaoContrato({ acao: input.action, situacao: String(row.status) }));
    let next = row.proxima_geracao_em ? day(row.proxima_geracao_em) : null;
    let skipped = 0;
    if (input.action === 'retomar') {
      if (!next) throw new ErpDomainError('INVALID_STATE', 'O contrato não tem próximo ciclo para retomar.', 409);
      const today = erpToday();
      // Preserve the original cadence; suspended, overdue cycles are not billed on resumption.
      while (next < today) {
        const version = (await client.query("SELECT periodicidade,vigencia_inicio FROM erp.contratos_vendas_versoes WHERE empresa_id=$1 AND contrato_id=$2 AND status='efetivada' AND vigencia_inicio<=$3::date AND (vigencia_fim IS NULL OR vigencia_fim>=$3::date) ORDER BY numero DESC LIMIT 1", [input.tenantId, input.id, next])).rows[0];
        if (!version || ++skipped > 10000) throw new ErpDomainError('INVALID_STATE', 'Confira a vigência do contrato antes de retomar.', 409);
        next = nextCommercialCycle(next, String(version.periodicidade), cycleAnchor(row));
      }
      exigirRegra(validarVigenciaRetomada({ proximaGeracao: next, fim: row.data_fim ? day(row.data_fim) : null })); // CT-06
    }
    const status = situacaoAposAcaoContrato(input.action);
    const event = { acao: input.action, motivo, usuario_id: input.actorId, registrado_em: new Date().toISOString(), ciclos_ignorados: skipped, proxima_geracao_anterior: row.proxima_geracao_em };
    const metadata = (row.metadata || {}) as Record<string, unknown>;
    const history = Array.isArray(metadata.alteracoes_situacao) ? metadata.alteracoes_situacao : [];
    const updated = (await client.query("UPDATE erp.contratos_vendas SET status=$3,proxima_geracao_em=$4,metadata=metadata || jsonb_build_object('alteracoes_situacao',$5::jsonb),versao=versao+1,atualizado_por=$6 WHERE empresa_id=$1 AND id=$2 RETURNING id::text,status,versao,proxima_geracao_em", [input.tenantId, input.id, status, status === 'encerrado' ? null : next, JSON.stringify([...history, event]), input.actorId])).rows[0];
    return { ...updated, ciclos_ignorados: skipped };
  });
}
const day = (value: unknown) =>
  value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value).slice(0, 10);
/** CT-14: os ciclos contam a partir da primeira venda do contrato; sem ela, do início. Vale também para as versões seguintes. */
const cycleAnchor = (contract: Record<string, unknown>) =>
  day(((contract.metadata as Record<string, unknown> | null)?.commercialRequest as Record<string, unknown> | undefined)?.data_primeira_venda || contract.data_inicio);
export async function createSalesContract(
  client: SQLClient,
  input: Actor & { values: Record<string, unknown>; idempotencyKey: string },
) {
  const parsed = contractSchema.safeParse(input.values);
  if (!parsed.success)
    throw new ErpDomainError(
      "VALIDATION_ERROR",
      parsed.error.issues[0].message,
      422,
    );
  const v = parsed.data,
    key = erpIdempotencyKeySchema.parse(input.idempotencyKey);
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    `erp:contract:${input.tenantId}:${key}`,
  ]);
  const existing = await client.query(
    "SELECT id::text,status,metadata FROM erp.contratos_vendas WHERE empresa_id=$1 AND chave_idempotencia=$2",
    [input.tenantId, key],
  );
  if (existing.rows[0]) {
    assertCommercialReplay(
      (existing.rows[0].metadata as Record<string, unknown>)?.commercialRequest,
      v,
    );
    return { id: existing.rows[0].id, status: existing.rows[0].status };
  }
  const customer = await client.query(
    "SELECT nome,documento,email,logradouro,numero,cidade,uf FROM erp.entidades WHERE empresa_id=$1 AND id=$2 AND eh_cliente AND ativo AND excluido_em IS NULL",
    [input.tenantId, v.cliente_id],
  );
  if (!customer.rows[0])
    throw new ErpDomainError(
      "INVALID_REFERENCE",
      "Cliente ativo não encontrado.",
    );
  // Itens: lista nova (`itens`) ou o item único do formato antigo.
  const lines = (v.itens?.length ? v.itens : [{ produto_id: v.produto_id, servico_id: v.servico_id, descricao: v.item_descricao || v.descricao, quantidade: Number(v.quantidade), valor_unitario: v.valor_unitario!, desconto: 0 }])
  const items: Array<{ produto_id: number | null; servico_id: number | null; descricao: string; quantidade: number; valor_unitario: number; desconto: number; total: number }> = []
  for (const [index, line] of lines.entries()) {
    const found = await client.query(
      `SELECT id, nome FROM erp.${line.servico_id ? "servicos" : "produtos"} WHERE empresa_id=$1 AND id=$2 AND ativo AND excluido_em IS NULL`,
      [input.tenantId, line.servico_id || line.produto_id],
    );
    if (!found.rows[0]) throw new ErpDomainError("INVALID_REFERENCE", `Item ${index + 1}: produto ou serviço ativo não encontrado.`);
    const desconto = Number(line.desconto || 0)
    const total = lineTotal(line.quantidade, line.valor_unitario, desconto);
    if (total <= 0) throw new ErpDomainError("INVALID_AMOUNT", `Item ${index + 1}: o valor precisa ser positivo.`);
    items.push({ produto_id: line.produto_id ? Number(line.produto_id) : null, servico_id: line.servico_id ? Number(line.servico_id) : null,
      descricao: (line.descricao || String(found.rows[0].nome)).slice(0, 500), quantidade: Number(line.quantidade), valor_unitario: Number(line.valor_unitario), desconto, total });
  }
  // VD-26: o contrato aceita produtos e serviços; o tipo gravado só resume os itens.
  const contractKind = tipoDaVenda({ itens: items.map(item => item.servico_id ? 'servico' : 'produto'), informado: (v as { tipo_item?: unknown }).tipo_item })
  exigirRegra(contractKind)
  // Classificação e cobrança: só referências ativas desta empresa.
  for (const [field, table, label] of [['categoria_id', 'categorias', 'Categoria'], ['centro_custo_id', 'centros_custo', 'Centro de custo'], ['conta_financeira_id', 'contas_financeiras', 'Conta'], ['metodo_pagamento_id', 'metodos_pagamento', 'Forma de pagamento']] as const) {
    if (!v[field]) continue
    const ref = await client.query(`SELECT 1 FROM erp.${table} WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL`, [input.tenantId, v[field]]);
    if (!ref.rows[0]) throw new ErpDomainError("INVALID_REFERENCE", `${label} não encontrada nesta empresa.`);
  }
  if (v.categoria_id) await exigirCategoriaDeReceita(client, input.tenantId, Number(v.categoria_id)); // CT-15
  if (v.vendedor_id) {
    const seller = await client.query("SELECT 1 FROM erp.entidades WHERE empresa_id=$1 AND id=$2 AND eh_vendedor AND excluido_em IS NULL", [input.tenantId, v.vendedor_id]);
    if (!seller.rows[0]) throw new ErpDomainError("INVALID_REFERENCE", "Vendedor não encontrado nesta empresa.");
  }
  const ref = (value: unknown) => value ? Number(value) : null
  const result = await client.query(
    `INSERT INTO erp.contratos_vendas (empresa_id,cliente_id,numero,descricao,data_inicio,data_fim,periodicidade,dia_vencimento,proxima_geracao_em,status,chave_idempotencia,metadata,criado_por,atualizado_por,
       categoria_id,centro_custo_id,conta_financeira_id,metodo_pagamento_id,observacoes,vendedor_id,tipo_item)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,coalesce($12::date,$5),'rascunho',$9,$10::jsonb,$11,$11,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
    [
      input.tenantId,
      v.cliente_id,
      v.numero || await nextDocumentNumber(client, input.tenantId, "contrato", v.data_inicio),
      v.descricao,
      v.data_inicio,
      v.data_fim || null,
      v.periodicidade,
      v.dia_vencimento,
      key,
      JSON.stringify({ commercialRequest: v }),
      input.actorId,
      v.data_primeira_venda || null,
      ref(v.categoria_id), ref(v.centro_custo_id), ref(v.conta_financeira_id), ref(v.metodo_pagamento_id), v.observacoes || null, ref(v.vendedor_id),
      contractKind.ok ? contractKind.tipo : 'servico',
    ],
  );
  const id = result.rows[0].id;
  const version = await client.query(
    `INSERT INTO erp.contratos_vendas_versoes(empresa_id,contrato_id,numero,vigencia_inicio,vigencia_fim,periodicidade,dia_vencimento,motivo,cliente_snapshot,criado_por,
       categoria_id,centro_custo_id,conta_financeira_id,metodo_pagamento_id)
    VALUES($1,$2,1,$3,$4,$5,$6,'Criação do contrato',$7::jsonb,$8,$9,$10,$11,$12) RETURNING id`,
    [
      input.tenantId,
      id,
      v.data_inicio,
      v.data_fim || null,
      v.periodicidade,
      v.dia_vencimento,
      JSON.stringify(customer.rows[0]),
      input.actorId,
      ref(v.categoria_id), ref(v.centro_custo_id), ref(v.conta_financeira_id), ref(v.metodo_pagamento_id),
    ],
  );
  for (const [index, item] of items.entries())
    await client.query(
      `INSERT INTO erp.contratos_vendas_itens(empresa_id,contrato_id,contrato_versao_id,item_logico,produto_id,servico_id,descricao,quantidade,valor_unitario,desconto,total,criado_por,atualizado_por)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)`,
      [input.tenantId, id, version.rows[0].id, String(index + 1), item.produto_id, item.servico_id, item.descricao, item.quantidade, item.valor_unitario, item.desconto, item.total, input.actorId],
    );
  // CT-10 e CT-11 (antes no banco, BD-40): a versão vale com item e dentro do contrato; o contrato só ativa com versão valendo.
  const firstVersionItems = Number((await client.query(
    "SELECT count(*)::int AS n FROM erp.contratos_vendas_itens WHERE empresa_id=$1 AND contrato_versao_id=$2",
    [input.tenantId, version.rows[0].id])).rows[0].n);
  exigirRegra(validarEfetivacaoVersao({ quantidadeItens: firstVersionItems,
    versao: { inicio: v.data_inicio, fim: v.data_fim || null }, contrato: { inicio: v.data_inicio, fim: v.data_fim || null } }));
  await client.query(
    "UPDATE erp.contratos_vendas_versoes SET status='efetivada',efetivada_em=now() WHERE empresa_id=$1 AND id=$2",
    [input.tenantId, version.rows[0].id],
  );
  exigirRegra(validarAtivacaoContrato({ temVersaoEfetivada: true }));
  await client.query(
    "UPDATE erp.contratos_vendas SET status='ativo',atualizado_por=$3 WHERE empresa_id=$1 AND id=$2",
    [input.tenantId, id, input.actorId],
  );
  return { id: String(id), status: "ativo" };
}

export async function getSalesContract(tenantId: number, id: number) {
  const records = await runQuery(
    "SELECT id::text,numero,descricao,status,data_fim,(data_fim<erp.hoje() AND status IN ('ativo','pausado')) AS vencido,versao,proxima_geracao_em,cliente_snapshot,metadata->'alteracoes_situacao' AS alteracoes_situacao FROM erp.contratos_vendas WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL",
    [tenantId, id],
  );
  if (!records[0])
    throw new ErpDomainError("NOT_FOUND", "Contrato não encontrado.", 404);
  const versions = await runQuery(
    `SELECT v.*, (SELECT coalesce(jsonb_agg(i ORDER BY i.id),'[]') FROM erp.contratos_vendas_itens i WHERE i.empresa_id=v.empresa_id AND i.contrato_versao_id=v.id) AS itens FROM erp.contratos_vendas_versoes v WHERE empresa_id=$1 AND contrato_id=$2 ORDER BY numero DESC`,
    [tenantId, id],
  );
  const cycles = await runQuery(
    "SELECT id::text,contrato_versao_id::text,periodo_inicio,periodo_fim,status,venda_id::text FROM erp.contratos_vendas_geracoes WHERE empresa_id=$1 AND contrato_id=$2 ORDER BY periodo_inicio DESC LIMIT 100",
    [tenantId, id],
  );
  return { record: records[0], versions, cycles };
}

export async function reviseSalesContract(
  input: Actor & {
    id: number;
    expectedVersion: number;
    inicio: string;
    motivo: string;
    itens: Array<{ id: string; quantidade: number; valor_unitario: number }>;
  },
) {
  return withTransaction(async (client) => {
    const header = (
      await client.query(
        "SELECT * FROM erp.contratos_vendas WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL FOR UPDATE",
        [input.tenantId, input.id],
      )
    ).rows[0];
    if (!header || Number(header.versao) !== input.expectedVersion)
      throw new ErpDomainError(
        "VERSION_CONFLICT",
        "Contrato alterado; atualize antes de salvar.",
        409,
        undefined,
        "refresh",
      );
    if (header.status !== "ativo")
      throw new ErpDomainError(
        "INVALID_STATE",
        "Somente contratos ativos podem receber novas condições.",
      );
    const old = (
      await client.query(
        "SELECT * FROM erp.contratos_vendas_versoes WHERE empresa_id=$1 AND contrato_id=$2 AND status='efetivada' ORDER BY numero DESC LIMIT 1 FOR UPDATE",
        [input.tenantId, input.id],
      )
    ).rows[0];
    if (
      !old ||
      input.inicio <= day(old.vigencia_inicio) ||
      input.inicio !== day(header.proxima_geracao_em)
    )
      throw new ErpDomainError(
        "INVALID_PERIOD",
        "Inicie a nova versão na próxima geração, depois do início da versão atual.",
      );
    const items = (
      await client.query(
        "SELECT * FROM erp.contratos_vendas_itens WHERE empresa_id=$1 AND contrato_versao_id=$2 ORDER BY id",
        [input.tenantId, old.id],
      )
    ).rows;
    if (
      input.itens.length !== items.length ||
      new Set(input.itens.map((i) => i.id)).size !== items.length ||
      input.itens.some(
        (i) => !items.some((oldItem) => String(oldItem.id) === i.id),
      )
    )
      throw new ErpDomainError(
        "INVALID_REFERENCE",
        "Recarregue os itens da versão atual.",
      );
    await client.query(
      "UPDATE erp.contratos_vendas_versoes SET vigencia_fim=$3 WHERE empresa_id=$1 AND id=$2",
      [input.tenantId, old.id, previousCommercialDay(input.inicio)],
    );
    const version = (
      await client.query(
        `INSERT INTO erp.contratos_vendas_versoes(empresa_id,contrato_id,numero,vigencia_inicio,vigencia_fim,periodicidade,dia_vencimento,regra_vencimento,dias_apos_periodo,fim_mes,categoria_id,centro_custo_id,conta_financeira_id,metodo_pagamento_id,motivo,cliente_snapshot,criado_por)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17) RETURNING id`,
        [
          input.tenantId,
          input.id,
          Number(old.numero) + 1,
          input.inicio,
          old.vigencia_fim,
          old.periodicidade,
          old.dia_vencimento,
          old.regra_vencimento,
          old.dias_apos_periodo,
          old.fim_mes,
          old.categoria_id,
          old.centro_custo_id,
          old.conta_financeira_id,
          old.metodo_pagamento_id,
          input.motivo,
          JSON.stringify(old.cliente_snapshot),
          input.actorId,
        ],
      )
    ).rows[0];
    for (const item of items) {
      const change = input.itens.find((i) => i.id === String(item.id))!;
      const total = lineTotal(
        change.quantidade,
        change.valor_unitario,
        String(item.desconto),
      );
      await client.query(
        `INSERT INTO erp.contratos_vendas_itens(empresa_id,contrato_id,contrato_versao_id,item_logico,produto_id,servico_id,descricao,quantidade,valor_unitario,desconto,total,criado_por,atualizado_por) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)`,
        [
          input.tenantId,
          input.id,
          version.id,
          item.item_logico,
          item.produto_id,
          item.servico_id,
          item.descricao,
          change.quantidade,
          change.valor_unitario,
          item.desconto,
          total,
          input.actorId,
        ],
      );
    }
    if (
      sumMoney(
        input.itens.map((i) =>
          lineTotal(
            i.quantidade,
            i.valor_unitario,
            String(
              items.find((oldItem) => String(oldItem.id) === i.id)!.desconto,
            ),
          ),
        ),
      ) <= 0
    )
      throw new ErpDomainError(
        "INVALID_AMOUNT",
        "O contrato precisa ter valor positivo.",
      );
    // CT-10 (antes no banco, BD-40)
    exigirRegra(validarEfetivacaoVersao({ quantidadeItens: items.length,
      versao: { inicio: input.inicio, fim: old.vigencia_fim ? day(old.vigencia_fim) : null },
      contrato: { inicio: day(header.data_inicio), fim: header.data_fim ? day(header.data_fim) : null } }));
    await client.query(
      "UPDATE erp.contratos_vendas_versoes SET status='efetivada',efetivada_em=now() WHERE empresa_id=$1 AND id=$2",
      [input.tenantId, version.id],
    );
    await client.query(
      "UPDATE erp.contratos_vendas SET versao=versao+1,atualizado_por=$3 WHERE empresa_id=$1 AND id=$2",
      [input.tenantId, input.id, input.actorId],
    );
    return { id: String(input.id), versionId: String(version.id) };
  });
}

/** CT-17: o número da venda mostra o número do contrato que a pessoa conhece. Se alguém já usou esse número, entra o identificador interno. */
async function contractSaleNumber(client: SQLClient, tenantId: number, contract: Record<string, unknown>, start: string) {
  const suffix = start.replaceAll("-", ""), number = `${contract.numero}-${suffix}`;
  const used = (await client.query("SELECT 1 FROM erp.vendas WHERE empresa_id=$1 AND numero=$2 AND excluido_em IS NULL", [tenantId, number])).rows[0];
  return used ? `${number}-${contract.id}` : number;
}

export async function generateContractSales(input: Actor & { until?: string }) {
  const parsedUntil = erpDateSchema.safeParse(
    input.until || erpToday(),
  );
  if (!parsedUntil.success)
    throw new ErpDomainError("VALIDATION_ERROR", "Data limite inválida.");
  const until = parsedUntil.data;
  return withTransaction(async (client) => {
    const contracts = await client.query(
      `SELECT * FROM erp.contratos_vendas WHERE empresa_id=$1 AND status='ativo' AND excluido_em IS NULL AND proxima_geracao_em<=$2::date AND (data_fim IS NULL OR proxima_geracao_em<=data_fim) ORDER BY proxima_geracao_em,id LIMIT 100 FOR UPDATE SKIP LOCKED`,
      [input.tenantId, until],
    );
    const generated: Array<{ contractId: string; saleId: string }> = [];
    const skipped: Array<{ contractId: string; reason: string }> = [];
    for (const c of contracts.rows) {
      for (let cycleIndex=0; cycleIndex<24 && generated.length<200; cycleIndex++) {
      if (day(c.proxima_geracao_em)>until || (c.data_fim && day(c.proxima_geracao_em)>day(c.data_fim))) break;
      await client.query('SAVEPOINT contract_cycle');
      try {
      const start = day(c.proxima_geracao_em);
      const versions = await client.query(
        "SELECT * FROM erp.contratos_vendas_versoes WHERE empresa_id=$1 AND contrato_id=$2 AND status='efetivada' AND vigencia_inicio<=$3::date AND (vigencia_fim IS NULL OR vigencia_fim>=$3::date) ORDER BY numero DESC LIMIT 1",
        [input.tenantId, c.id, start],
      );
      const v = versions.rows[0];
      if (!v) {
        skipped.push({
          contractId: String(c.id),
          reason: "Sem versão efetivada para o período.",
        });
        await client.query('RELEASE SAVEPOINT contract_cycle');
        break;
      }
      const next = nextCommercialCycle(start, String(v.periodicidade), cycleAnchor(c)),
        end = previousCommercialDay(next);
      if ((v.vigencia_fim && end > day(v.vigencia_fim)) || (c.data_fim && end > day(c.data_fim))) {
        skipped.push({
          contractId: String(c.id),
          reason: "O ciclo completo ultrapassa a vigência; revise o contrato.",
        });
        await client.query('RELEASE SAVEPOINT contract_cycle');
        break;
      }
      // CT-12 (antes no banco, BD-40): contrato ativo, ciclo dentro da versão e com a duração da periodicidade.
      exigirRegra(validarCicloContrato({ contratoAtivo: c.status === 'ativo', versaoEfetivada: v.status === 'efetivada',
        periodo: { inicio: start, fim: end }, vigencia: { inicio: day(v.vigencia_inicio), fim: v.vigencia_fim ? day(v.vigencia_fim) : null },
        fimEsperado: previousCommercialDay(nextCommercialCycle(start, String(v.periodicidade), cycleAnchor(c))),
        clienteDaVenda: String(c.cliente_id), clienteDoContrato: String(c.cliente_id) }));
      const key = `contrato:${c.id}:${start}`;
      const existing = await client.query(
        "SELECT venda_id FROM erp.contratos_vendas_geracoes WHERE empresa_id=$1 AND contrato_id=$2 AND periodo_inicio=$3",
        [input.tenantId, c.id, start],
      );
      if (existing.rows[0]) {
        await client.query('UPDATE erp.contratos_vendas SET proxima_geracao_em=$3,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2',[input.tenantId,c.id,next,input.actorId]);
        c.proxima_geracao_em=next;
        await client.query('RELEASE SAVEPOINT contract_cycle');
        continue;
      }
      const items = await client.query(
        "SELECT * FROM erp.contratos_vendas_itens WHERE empresa_id=$1 AND contrato_versao_id=$2 ORDER BY id",
        [input.tenantId, v.id],
      );
      const total = sumMoney(items.rows.map((i) => String(i.total)));
      const due = contractDueDate(start, end, v);
      await assertErpPeriodOpen(client,{tenantId:input.tenantId,module:'vendas',date:start});
      const sale = await client.query(
        `INSERT INTO erp.vendas(empresa_id,cliente_id,numero,data_venda,data_competencia,status,situacao,origem,categoria_id,centro_custo_id,conta_financeira_id,metodo_pagamento_id,subtotal,total,condicao_pagamento,chave_idempotencia,criado_por,atualizado_por,vendedor_id,tipo_item)
        VALUES($1,$2,$3,$4,$4,'rascunho','em_aberto','contrato',$5,$6,$7,$8,$9,$9,$10::jsonb,$11,$12,$12,$13,$14) RETURNING id`,
        [
          input.tenantId,
          c.cliente_id,
          await contractSaleNumber(client, input.tenantId, c, start),
          start,
          await categoriaDaVendaDoContrato(client, input.tenantId, v.categoria_id, String(c.tipo_item)),
          v.centro_custo_id,
          v.conta_financeira_id,
          v.metodo_pagamento_id,
          total,
          JSON.stringify({
            parcelas: [
              { numero_parcela: 1, data_vencimento: due, valor: total },
            ],
          }),
          key,
          input.actorId,
          c.vendedor_id ?? null,
          c.tipo_item === 'produto' ? 'produto' : 'servico',
        ],
      );
      const saleId = sale.rows[0].id;
      for (const i of items.rows)
        await client.query(
          `INSERT INTO erp.vendas_itens(empresa_id,venda_id,produto_id,servico_id,descricao,quantidade,valor_unitario,desconto,total,criado_por,atualizado_por,custo_unitario)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,coalesce((SELECT custo FROM erp.produtos WHERE empresa_id=$1 AND id=$3::bigint),(SELECT custo FROM erp.servicos WHERE empresa_id=$1 AND id=$4::bigint),0))`,
          [
            input.tenantId,
            saleId,
            i.produto_id,
            i.servico_id,
            i.descricao,
            i.quantidade,
            i.valor_unitario,
            i.desconto,
            i.total,
            input.actorId,
          ],
        );
      await client.query(
        `INSERT INTO erp.vendas_recebimentos_previstos(empresa_id,venda_id,numero_parcela,data_vencimento,valor,conta_financeira_id,metodo_pagamento_id,criado_por,atualizado_por) VALUES($1,$2,1,$3,$4,$5,$6,$7,$7)`,
        [
          input.tenantId,
          saleId,
          due,
          total,
          v.conta_financeira_id,
          v.metodo_pagamento_id,
          input.actorId,
        ],
      );
      const cycle = await client.query(
        `INSERT INTO erp.contratos_vendas_geracoes(empresa_id,contrato_id,contrato_versao_id,competencia,periodo_inicio,periodo_fim,venda_id,status,chave_idempotencia,processado_em,criado_por) VALUES($1,$2,$3,$4,$4,$5,$6,'concluida',$7,now(),$8) RETURNING id`,
        [input.tenantId, c.id, v.id, start, end, saleId, key, input.actorId],
      );
      await client.query(
        `INSERT INTO erp.contratos_vendas_geracoes_tentativas(empresa_id,geracao_id,numero,status,fim,execucao_id) VALUES($1,$2,1,'sucesso',now(),$3)`,
        [input.tenantId, cycle.rows[0].id, key],
      );
      await client.query(
        "UPDATE erp.contratos_vendas SET proxima_geracao_em=$3,atualizado_por=$4 WHERE empresa_id=$1 AND id=$2",
        [input.tenantId, c.id, next, input.actorId],
      );
      generated.push({ contractId: String(c.id), saleId: String(saleId) });
      c.proxima_geracao_em=next;
      await client.query('RELEASE SAVEPOINT contract_cycle');
      } catch(error) {
        await client.query('ROLLBACK TO SAVEPOINT contract_cycle');
        await client.query('RELEASE SAVEPOINT contract_cycle');
        skipped.push({contractId:String(c.id),reason:error instanceof Error ? error.message : 'Falha ao gerar o ciclo.'});
        break;
      }
      }
    }
    const remaining = await client.query(`SELECT count(*)::int AS total FROM erp.contratos_vendas WHERE empresa_id=$1 AND status='ativo' AND excluido_em IS NULL AND proxima_geracao_em<=$2::date AND (data_fim IS NULL OR proxima_geracao_em<=data_fim)`, [input.tenantId, until]);
    return { generated, total: generated.length, skipped, remaining: Number(remaining.rows[0].total) };
  });
}
