"use client";

import { uploadErpAttachment } from '@/products/erp/frontend/components/ErpAttachments';
import { createdRangeOptions, valueRangeOptions } from '@/products/erp/shared/listRangeFilters'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation';

import {
    Plus
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { ErpDocumentDetailsDialog } from "@/products/erp/frontend/components/ErpDocumentDetailsDialog";
import { ErpKpiCards, ErpWorkspaceHeader } from "@/products/erp/frontend/components/ErpWorkspaceChrome";
import { ErpActionBar, ErpFilterBar, ErpMonthField, ErpSearchField, appendFilterParams, monthBounds, type ErpFilterValues, type ErpMoreFilter } from "@/products/erp/frontend/components/ErpListControls";
import { listKpiCards, type KpiValues } from "@/products/erp/shared/listKpis";
import { erpClientMonthStart } from "@/products/erp/frontend/services/erpTimeZone";
import { useRouter, useSearchParams } from "next/navigation";
import { useErpAccess } from "@/products/erp/frontend/hooks/useErpAccess";

import { PurchaseEditorDialog } from './PurchaseEditorDialog';
import { PurchaseReceiveDialog } from './PurchaseReceiveDialog';
import { PurchaseReturnDialog, type PurchaseReturning } from './PurchaseReturnDialog';
import { PurchasesTable } from './PurchasesTable';
import { PurchaseCatalogs, PurchaseRecord, ReceiveItem, emptyCatalogs, formatCurrency, money, newItem, parseResponse, savedDiscount, serialList, today } from './purchaseWorkspaceModel';
import { useOperationKey } from './useOperationKey';
import { usePurchaseForm } from './usePurchaseForm';
import { SaleProductInvoiceDialog, type ReturnInvoiceSource } from '../vendas/SaleProductInvoiceDialog';

export function PurchaseWorkspacePage() {
  const confirmAction = useErpConfirmation()

  const canManage = useErpAccess().can("erp.compras.gerenciar");
  const access = useErpAccess()
  const canReturn = canManage && access.can('erp.financeiro.gerenciar') && access.can('erp.estoque.movimentar')
  const [records, setRecords] = useState<PurchaseRecord[]>([]);
  const [returnInvoice, setReturnInvoice] = useState<ReturnInvoiceSource | null>(null);
  const [returning, setReturning] = useState<PurchaseReturning | null>(null);
  const [page, setPage] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);
  const [catalogs, setCatalogs] = useState<PurchaseCatalogs>(emptyCatalogs);
  const [query, setQuery] = useState("");
  const router = useRouter();
  // Tipo de negociação (todas, compras ou cotações), período, "Mais filtros" e cartões.
  const [period, setPeriod] = useState(() => erpClientMonthStart());
  const [moreFilters, setMoreFilters] = useState<ErpFilterValues>({});
  const [kpi, setKpi] = useState("todos");
  const [kpis, setKpis] = useState<KpiValues | null>(null);
  // ?novo=1 (botão "Novo" do menu) abre a nova compra.
  const askedNew = useSearchParams().has("novo");
  const [editorOpen, setEditorOpen] = useState(askedNew);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receivePurchase, setReceivePurchase] = useState<PurchaseRecord | null>(
    null,
  );
  const [receiveItems, setReceiveItems] = useState<ReceiveItem[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [details, setDetails] = useState<{
    purchase: Record<string, unknown>;
    items: Record<string, unknown>[];
    installments: Record<string, unknown>[];
    events: Record<string, unknown>[];
    invoices: Record<string, unknown>[];
  } | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form = usePurchaseForm({ catalogs });
  const { tipoCompra, setTipoCompra, tipoMovimento, setTipoMovimento, fornecedorId, setFornecedorId, numero, setNumero, dataCompra, setDataCompra, dataCompetencia, setDataCompetencia, dataEntrega, setDataEntrega, categoriaId, setCategoriaId, centroCustoId, setCentroCustoId, naturezaId, setNaturezaId, geraFinanceiro, setGeraFinanceiro, contaFinanceiraId, setContaFinanceiraId, metodoPagamentoId, setMetodoPagamentoId, items, setItems, desconto, setDesconto, frete, setFrete, seguro, setSeguro, outrasDespesas, setOutrasDespesas, impostosRetidos, setImpostosRetidos, installments, setInstallments, loadInstallments, observacoes, setObservacoes, total } = form;
  const purchaseKey = useOperationKey();
  const receiptKey = useOperationKey();

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", "50");
      if (query.trim()) params.set("query", query.trim());
      const range = monthBounds(period);
      params.set("filter.data_inicio", range.start);
      params.set("filter.data_fim", range.end);
      appendFilterParams(params, moreFilters);
      if (kpi !== "todos") params.set("filter.kpi", kpi);
      const [recordsResponse, catalogsResponse] = await Promise.all([
        fetch(`/api/erp/compras${params.size ? `?${params}` : ""}`, {
          cache: "no-store",
        }),
        fetch("/api/erp/compras/catalogos", { cache: "no-store" }),
      ]);
      const recordBody = await parseResponse<{
        records: PurchaseRecord[];
        total: number;
        kpis?: KpiValues;
      }>(recordsResponse);
      setRecords(recordBody.records);
      setTotalRecords(recordBody.total);
      setKpis(recordBody.kpis ?? null);
      setCatalogs(await parseResponse<PurchaseCatalogs>(catalogsResponse));
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Não foi possível carregar compras.",
      );
    } finally {
      setLoading(false);
    }
  }, [kpi, moreFilters, page, period, query]);

  useEffect(() => {
    void loadData();
  }, [loadData]);


  const [reference, setReference] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);
  function resetForm() {
    const date = today();
    setReference("");
    setAttachment(null);
    setTipoCompra("produto");
    setTipoMovimento("cotacao");
    setFornecedorId("");
    setNumero("");
    setDataCompra(date);
    setDataCompetencia(date);
    setDataEntrega("");
    setCategoriaId("");
    setCentroCustoId("");
    setNaturezaId("");
    setGeraFinanceiro(true);
    setContaFinanceiraId("");
    setMetodoPagamentoId("");
    setItems([newItem()]);
    setDesconto("0");
    setFrete("0");
    setSeguro("0");
    setOutrasDespesas("0");
    setImpostosRetidos("0");
    setInstallments([
      { numero: 1, vencimento: date, valor: "0", observacoes: "" },
    ]);
    setObservacoes("");
    setError(null);
    setEditingPurchase(null);
    purchaseKey.reset();
  }

  function openEditor() {
    resetForm();
    setEditorOpen(true);
  }


  async function savePurchase(again = false) {
    setSaving(true);
    setError(null);
    try {
      const payload = JSON.stringify({
            expectedVersion: editingPurchase?.version,
            values: {
              tipo_compra: tipoCompra,
              tipo_movimento: tipoMovimento,
              fornecedor_id: fornecedorId,
              numero,
              data_compra: dataCompra,
              data_competencia: dataCompetencia,
              data_prevista_entrega: dataEntrega,
              categoria_id: categoriaId,
              centro_custo_id: centroCustoId,
              natureza_operacao_id: naturezaId,
              gera_financeiro: geraFinanceiro,
              conta_financeira_id: contaFinanceiraId,
              metodo_pagamento_id: metodoPagamentoId,
              desconto,
              frete,
              seguro,
              outras_despesas: outrasDespesas,
              impostos_retidos: impostosRetidos,
              observacoes,
              codigo_referencia: reference,
              itens: items.map((item) => ({
                produto_id: item.kind === "produto" ? item.itemId : null,
                servico_id: item.kind === "servico" ? item.itemId : null,
                descricao: item.descricao,
                detalhes: item.detalhes,
                unidade: item.unidade,
                quantidade: item.quantidade,
                valor_unitario: item.valorUnitario,
                ...(savedDiscount(item) === null ? { percentual_desconto: item.percentualDesconto } : { valor_desconto: savedDiscount(item) }),
              })),
              parcelas:
                total > 0
                  ? installments.map((installment) => ({
                      numero_parcela: installment.numero,
                      data_vencimento: installment.vencimento,
                      valor: installment.valor,
                      observacoes: installment.observacoes,
                      conta_financeira_id: contaFinanceiraId,
                      metodo_pagamento_id: metodoPagamentoId,
                    }))
                  : [],
            },
          });
      const response = await fetch(
        editingPurchase
          ? `/api/erp/compras/${editingPurchase.id}`
          : "/api/erp/compras",
        {
          method: editingPurchase ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": purchaseKey.keyFor(payload),
          },
          body: payload,
        },
      );
      const saved = await parseResponse<{ record?: { id?: string | number }; id?: string | number }>(response);
      const savedId = String(saved?.record?.id ?? saved?.id ?? editingPurchase?.id ?? '');
      if (attachment && savedId) {
        try { await uploadErpAttachment('compra', savedId, attachment) }
        catch (uploadError) { await loadData(); setError(`Compra salva, mas o anexo não foi enviado: ${uploadError instanceof Error ? uploadError.message : 'envie pelo detalhe da compra.'}`); return }
      }
      await loadData();
      if (again && !editingPurchase) { resetForm(); return; }
      setEditorOpen(false);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Não foi possível salvar a compra.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function openReturn(record: PurchaseRecord) {
    setLoading(true); setError(null)
    try {
      const body = await parseResponse<{ items: Record<string, unknown>[] }>(await fetch(`/api/erp/compras/${record.id}`, { cache: 'no-store' }))
      setReturning({ record, items: body.items.filter(item => item.tipo === 'produto' && item.controla_estoque && Number(item.quantidade_recebida) > 0)
        .map(item => ({ id: Number(item.id), descricao: String(item.descricao || ''), recebida: Number(item.quantidade_recebida) })) })
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível preparar a devolução.') }
    finally { setLoading(false) }
  }

  async function runAction(
    record: PurchaseRecord,
    action: "confirmar" | "cancelar",
    somenteRestante = false,
  ) {
    const verb = action === "confirmar" ? "efetivar" : "cancelar";
    if (
      !(await confirmAction({
        title: somenteRestante ? 'Cancelar o que falta receber' : action === 'confirmar' ? 'Efetivar compra' : 'Cancelar compra',
        description: somenteRestante ? 'O que já chegou continua no estoque e na compra. O restante sai da compra e o valor a pagar diminui. Não dá para reabrir depois.' : action === 'confirmar'
          ? 'A compra será efetivada e as parcelas a pagar serão geradas, se o financeiro estiver habilitado. Produtos de estoque precisam ter o recebimento registrado separadamente.'
          : 'A compra será cancelada e seus efeitos financeiros e de estoque serão revertidos. Pagamentos existentes precisam ser estornados antes.',
        details: [record.numero || record.id, record.fornecedor, formatCurrency(record.total)].join(' · '),
        confirmLabel: somenteRestante ? 'Cancelar o que falta' : action === 'confirmar' ? 'Efetivar compra' : 'Cancelar compra',
        destructive: action === 'cancelar',
      }))
    )
      return;
    setLoading(true);
    setError(null);
    try {
      await parseResponse(
        await fetch(`/api/erp/compras/${record.id}/${action}`, {
          method: "POST",
          ...(somenteRestante ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values: { somenteRestante } }) } : {}),
        }),
      );
      await loadData();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : `Não foi possível ${verb} a compra.`,
      );
      setLoading(false);
    }
  }

  async function openDetails(record: PurchaseRecord) {
    setDetailsOpen(true);
    setDetailsLoading(true);
    setDetails(null);
    setError(null);
    try {
      setDetails(
        await parseResponse(
          await fetch(`/api/erp/compras/${record.id}`, { cache: "no-store" }),
        ),
      );
    } catch (detailError) {
      setError(
        detailError instanceof Error
          ? detailError.message
          : "Não foi possível carregar a compra.",
      );
      setDetailsOpen(false);
    } finally {
      setDetailsLoading(false);
    }
  }

  async function openReceive(record: PurchaseRecord) {
    setLoading(true);
    setError(null);
    try {
      const body = await parseResponse<{ items: Record<string, unknown>[] }>(
        await fetch(`/api/erp/compras/${record.id}`, { cache: "no-store" }),
      );
      const defaultLocation = catalogs.locations[0]?.id || "";
      const pending = body.items
        .filter((item) => item.tipo === "produto" && item.controla_estoque)
        .map((item) => {
          const balance = Math.max(
            0,
            Number(item.quantidade || 0) -
              Number(item.quantidade_recebida || 0),
          );
          return {
            id: String(item.id),
            descricao: String(item.descricao || ""),
            pendente: balance,
            quantidade: String(balance),
            localEstoqueId: String(item.local_estoque_id || defaultLocation),
            controlaLote: Boolean(item.controla_lote),
            controlaSerie: Boolean(item.controla_serie),
            lote: "",
            validade: "",
            series: "",
          };
        })
        .filter((item) => item.pendente > 0);
      if (!pending.length)
        throw new Error(
          "Esta compra não possui produtos pendentes de recebimento.",
        );
      receiptKey.reset();
      setReceivePurchase(record);
      setReceiveItems(pending);
      setReceiveOpen(true);
    } catch (receiveError) {
      setError(
        receiveError instanceof Error
          ? receiveError.message
          : "Não foi possível preparar o recebimento.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function receive() {
    if (!receivePurchase) return;
    setSaving(true);
    setError(null);
    try {
      const payload = JSON.stringify({
        data: today(),
        items: receiveItems
          .filter((item) => Number(item.quantidade) > 0)
          .map((item) => ({
            item_id: item.id,
            quantidade: item.quantidade,
            local_estoque_id: item.localEstoqueId,
            ...(item.controlaLote ? { lote: item.lote, validade: item.validade || null } : {}),
            ...(item.controlaSerie ? { series: serialList(item.series) } : {}),
          })),
      });
      await parseResponse(
        await fetch(`/api/erp/compras/${receivePurchase.id}/receber`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": receiptKey.keyFor(payload),
          },
          body: payload,
        }),
      );
      setReceiveOpen(false);
      await loadData();
    } catch (receiveError) {
      setError(
        receiveError instanceof Error
          ? receiveError.message
          : "Não foi possível registrar o recebimento.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function openEdit(record: PurchaseRecord) {
    setLoading(true);
    setError(null);
    try {
      const body = await parseResponse<{
        purchase: Record<string, unknown>;
        items: Record<string, unknown>[];
        installments: Record<string, unknown>[];
      }>(await fetch(`/api/erp/compras/${record.id}`, { cache: "no-store" }));
      const purchase = body.purchase;
      setEditingPurchase({
        id: record.id,
        version: Number(purchase.versao || 1),
      });
      setTipoCompra(purchase.tipo_compra === "servico" ? "servico" : "produto");
      setTipoMovimento(String(purchase.tipo_movimento || "cotacao"));
      setFornecedorId(String(purchase.fornecedor_id || ""));
      setNumero(String(purchase.numero || ""));
      setReference(String(purchase.codigo_referencia || ""));
      setDataCompra(String(purchase.data_compra || "").slice(0, 10));
      setDataCompetencia(
        String(purchase.data_competencia || purchase.data_compra || "").slice(
          0,
          10,
        ),
      );
      setDataEntrega(String(purchase.data_prevista_entrega || "").slice(0, 10));
      setCategoriaId(String(purchase.categoria_id || ""));
      setCentroCustoId(String(purchase.centro_custo_id || ""));
      setNaturezaId(String(purchase.natureza_operacao_id || ""));
      setGeraFinanceiro(Boolean(purchase.gera_financeiro));
      setContaFinanceiraId(String(purchase.conta_financeira_id || ""));
      setMetodoPagamentoId(String(purchase.metodo_pagamento_id || ""));
      // Desconto em percentual (vindo do chat ou da API) aparece em reais: é o que o campo da tela grava.
      setDesconto(String(purchase.desconto_calculado ?? purchase.desconto ?? 0));
      setFrete(String(purchase.frete || 0));
      setSeguro(String(purchase.seguro || 0));
      setOutrasDespesas(String(purchase.outras_despesas || 0));
      setImpostosRetidos(String(purchase.impostos_retidos || 0));
      setObservacoes(String(purchase.observacoes || ""));
      setItems(
        body.items.map((item) => {
          const gross =
            money(item.quantidade as number) *
            money(item.valor_unitario as number);
          const percent =
            gross > 0
              ? (money(item.valor_desconto as number) / gross) * 100
              : 0;
          const saved = {
            quantidade: String(item.quantidade || 1),
            valorUnitario: String(item.valor_unitario || 0),
            percentualDesconto: percent.toFixed(4),
          };
          return {
            rowId: crypto.randomUUID(),
            kind: item.tipo === "servico" ? "servico" : "produto",
            itemId: String(item.item_id || ""),
            descricao: String(item.descricao || ""),
            detalhes: String(item.detalhes || ""),
            unidade: String(item.unidade || "UN"),
            ...saved,
            descontoGravado: { ...saved, valor: String(item.valor_desconto || 0) },
          };
        }),
      );
      loadInstallments(
        body.installments.map((row) => ({
          numero: Number(row.numero_parcela || 1),
          vencimento: String(row.data_vencimento || "").slice(0, 10),
          valor: String(row.valor || 0),
          observacoes: String(row.observacoes || ""),
        })),
      );
      setEditorOpen(true);
    } catch (editError) {
      setError(
        editError instanceof Error
          ? editError.message
          : "Não foi possível editar a compra.",
      );
    } finally {
      setLoading(false);
    }
  }

  const itemCatalog =
    tipoCompra === "produto" ? catalogs.products : catalogs.services;

  return (
    <div className="flex min-h-full min-w-0 flex-col bg-white">
      <ErpWorkspaceHeader section="Compras" title="Compras" menuItems={[{ label: 'Atualizar dados', onSelect: () => void loadData() }, { label: 'Cadastro de fornecedores', onSelect: () => router.push('/erp/cadastros/fornecedores') }, { label: 'Imprimir', onSelect: () => window.print() }]} />
      <ErpActionBar actions={[
        ...(canManage ? [
          { label: "Nova compra", primary: true, icon: <Plus className="size-4" />, onClick: () => { openEditor(); setTipoMovimento("compra"); } },
          { label: "Nova cotação", onClick: () => { openEditor(); setTipoMovimento("cotacao"); } },
        ] : []),
        // Sem abas: as notas e a sugestão de compra abrem por aqui (os cartões abaixo filtram a lista).
        { label: "Importar XML", onClick: () => router.push("/erp/compras/notas-compra") },
        { label: "Notas recebidas", onClick: () => router.push("/erp/compras/notas-recebidas") },
        { label: "Sugestão de compra", onClick: () => router.push("/erp/compras/sugestao-compra") },
      ]} />
      <ErpFilterBar more={{ filters: PURCHASE_FILTERS, values: moreFilters, onChange: values => { setMoreFilters(values); setPage(1); } }}>
        <ErpMonthField month={period} onChange={month => { setPeriod(month); setPage(1); }} />
        <ErpSearchField value={query} onChange={value => { setQuery(value); setPage(1); }} placeholder="Número, fornecedor ou item" />
      </ErpFilterBar>
      <ErpKpiCards countOnly loading={!kpis} activeId={kpi} onSelect={id => { setKpi(id); setPage(1); }}
        cards={listKpiCards("compras", kpis).map(card => ({ ...card, value: formatCurrency(card.amount) }))} />
      <div className="erp-tablebar"><span>{totalRecords ? (page - 1) * 50 + 1 : 0}–{Math.min(page * 50, totalRecords)} de {totalRecords}</span></div>
      {error ? (
        <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 md:mx-8 lg:mx-10">
          {error}
        </div>
      ) : null}
      <PurchasesTable canManage={canManage} canReturn={canReturn} records={records} page={page} setPage={setPage} totalRecords={totalRecords} loading={loading} returnPurchase={openReturn} runAction={runAction} openDetails={openDetails} openReceive={openReceive} openEdit={openEdit}
        openReturnInvoice={(record, parcial) => setReturnInvoice({ tipo: 'devolucao_compra', id: String(record.id), numero: String(record.numero || record.id), parcial })} />
      <PurchaseReturnDialog returning={returning} onClose={() => setReturning(null)} onSaved={() => { setReturning(null); void loadData() }} />
      <SaleProductInvoiceDialog sale={null} devolucao={returnInvoice} canManage={canManage} onClose={() => setReturnInvoice(null)} onChanged={() => undefined} />

      <PurchaseEditorDialog catalogs={catalogs} setCatalogs={setCatalogs} editorOpen={editorOpen} setEditorOpen={setEditorOpen} editingPurchase={editingPurchase} saving={saving} savePurchase={savePurchase} itemCatalog={itemCatalog} form={form} error={editorOpen ? error : null} attachment={attachment} setAttachment={setAttachment} reference={reference} setReference={setReference} />
      <PurchaseReceiveDialog catalogs={catalogs} receiveOpen={receiveOpen} setReceiveOpen={setReceiveOpen} receivePurchase={receivePurchase} receiveItems={receiveItems} setReceiveItems={setReceiveItems} saving={saving} receive={receive} error={receiveOpen ? error : null} />
      <ErpDocumentDetailsDialog
        documentKind="compras"
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        title="Detalhes da compra"
        loading={detailsLoading}
        document={details?.purchase}
        items={details?.items}
        installments={details?.installments}
        events={details?.events}
        invoices={details?.invoices}
      />
    </div>
  );
}

const PURCHASE_FILTERS: ErpMoreFilter[] = [
  { id: "tipo_compra", label: "Tipo de compra", options: [["produto", "Produto"], ["servico", "Serviço"]] },
  { id: "status", label: "Recebimento", options: [["rascunho", "Rascunho"], ["confirmada", "Confirmada"], ["parcialmente_recebida", "Recebida em parte"], ["recebida", "Recebida"], ["cancelada", "Cancelada"]] },
  { id: "faixa_valor", label: "Valor", multiple: true, options: valueRangeOptions() },
  { id: "data_cadastro", label: "Data de cadastro", options: createdRangeOptions() },
];
