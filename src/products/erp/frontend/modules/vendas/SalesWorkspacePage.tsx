"use client";

import { createdRangeOptions, valueRangeOptions } from '@/products/erp/shared/listRangeFilters'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation';

import { ErpMutation } from '@/products/erp/frontend/services/erpMutation';
import { Plus, Printer } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import {
    useCallback,
    useDeferredValue,
    useEffect,
    useState
} from "react";

import { ErpDocumentDetailsDialog } from "@/products/erp/frontend/components/ErpDocumentDetailsDialog";
import { ErpKpiCards, ErpWorkspaceHeader } from "@/products/erp/frontend/components/ErpWorkspaceChrome";
import { ErpActionBar, ErpFilterBar, ErpSelectionBar, ErpSelectionAction, ErpTotalsFooter, ErpMonthField, ErpSearchField, appendFilterParams, monthBounds, type ErpFilterValues, type ErpMoreFilter } from "@/products/erp/frontend/components/ErpListControls";
import { erpClientMonthStart } from "@/products/erp/frontend/services/erpTimeZone";
import { saleKpiCards, type SaleDocumentFilter, type SaleKpi, type SaleKpiValues } from "@/products/erp/shared/salesKpis";
import { useErpAccess } from "@/products/erp/frontend/hooks/useErpAccess";

import { SaleEditorDialog } from './SaleEditorDialog';
import { saleRoute, type SaleItemType } from './salesRoutes';
import { PendingUndoNotice, UndoSaleDialog } from './UndoSale';
import { SaleReturnDialog, SaleReturnsDialog } from './SaleReturnDialogs';
import { SaleEmailDialog } from './SaleEmailDialog';
import { SaleFiscalDialog } from './SaleFiscalDialog';
import { SaleProductInvoiceDialog } from './SaleProductInvoiceDialog';
import { SaleFulfillDialog } from './SaleFulfillDialog';
import { SalesTable } from './SalesTable';
import { Catalogs, FulfillItem, SaleRecord, currency, emptyCatalogs, emptySaleExtras, itemDescription, newItem, parseResponse, today } from './salesWorkspaceModel';
import { useSaleForm } from './useSaleForm';

/**
 * A mesma tela serve as abas de vendas e de orçamentos dos menus Produtos e Serviços: cada aba abre a lista de um
 * documento e de um tipo de item só (como no Conta Azul, a venda é de produtos ou de serviços). O endereço antigo
 * ?tipo=orcamento leva para a aba de orçamentos.
 */
type ConfirmResponse = { nota_automatica?: { status: string; mensagem: string; nota_id: string | null } };

export function SalesWorkspacePage({
  initialDocumentType,
  itemType = "produto",
}: {
  initialDocumentType?: SaleDocumentFilter;
  itemType?: SaleItemType;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tipo = searchParams.get("tipo");
  const documentFilter: "venda" | "orcamento" = initialDocumentType === "orcamento" ? "orcamento" : "venda";
  const isQuotesTab = documentFilter === "orcamento";
  useEffect(() => {
    if (!initialDocumentType && tipo === "orcamento") router.replace(saleRoute(itemType, "orcamento"));
  }, [initialDocumentType, tipo, router, itemType]);
  const confirmAction = useErpConfirmation()

  // Tipo do documento aberto no editor (nova venda, novo orçamento ou o que está sendo editado).
  // ?novo=venda|orcamento (vindo do formulário de contrato) abre o formulário já no tipo escolhido.
  const novo = searchParams.get("novo");
  const [editorType, setEditorType] = useState<"venda" | "orcamento">(novo === "orcamento" ? "orcamento" : "venda");
  // Tipo do formulário ("Nova venda de produto/serviço"): só o padrão dos itens; a venda pode misturar os dois.
  const [editorKind, setEditorKind] = useState<SaleItemType>(itemType);
  const isQuote = editorType === "orcamento";
  const [detailsType, setDetailsType] = useState<"venda" | "orcamento">("venda");
  const [period, setPeriod] = useState(() => erpClientMonthStart());
  // Como no Conta Azul: a lista é uma só, com o filtro "Tipo de item" já aplicado (e removível).
  // ?devolucao=com (endereço antigo da aba Devoluções) abre a lista já com o filtro.
  const [moreFilters, setMoreFilters] = useState<ErpFilterValues>({ tipo_item: [itemType], ...(searchParams.get("devolucao") === "com" ? { devolucao: ["com"] } : {}) });
  // Devolução pela venda (não há aba própria): registrar uma nova ou ver as da venda.
  const [returnsSale, setReturnsSale] = useState<{ id: string; numero: string; register: boolean } | null>(null);
  const [undoing, setUndoing] = useState<SaleRecord | null>(null);
  const [emailSaleId, setEmailSaleId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [kpi, setKpi] = useState<SaleKpi>("todos");
  const [kpis, setKpis] = useState<SaleKpiValues | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const canManage = useErpAccess().can("erp.vendas.gerenciar");
  const [records, setRecords] = useState<SaleRecord[]>([]);
  const [page, setPage] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);
  const [catalogs, setCatalogs] = useState<Catalogs>(emptyCatalogs);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(novo === "venda" || novo === "orcamento");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [fiscalOpen, setFiscalOpen] = useState(false);
  const [productInvoiceSale, setProductInvoiceSale] = useState<{ id: string; numero: string } | null>(null);
  const [fiscalLoading, setFiscalLoading] = useState(false);
  const [fiscalResult, setFiscalResult] = useState<{ ready: boolean; issues: Array<{ code: string; field: string; message: string; severity: 'error' | 'warning' }> } | null>(null);
  const [fulfillOpen, setFulfillOpen] = useState(false);
  const [fulfillSale, setFulfillSale] = useState<SaleRecord | null>(null);
  const [fulfillItems, setFulfillItems] = useState<FulfillItem[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [details, setDetails] = useState<{
    sale: Record<string, unknown>;
    items: Record<string, unknown>[];
    installments: Record<string, unknown>[];
    events: Record<string, unknown>[];
  } | null>(null);
  const [editingSale, setEditingSale] = useState<{
    id: string;
    version: number;
  } | null>(null);

  const form = useSaleForm({ catalogs, setCatalogs });
  const { customerId, setCustomerId, sellerId, setSellerId, number, setNumber, saleDate, setSaleDate, competence, setCompetence, validity, setValidity, deliveryForecast, setDeliveryForecast, categoryId, setCategoryId, costCenterId, setCostCenterId, items, setItems, discountType, setDiscountType, discount, setDiscount, freight, setFreight, installments, setInstallments, billingEmails, setBillingEmails, billingWhatsapp, setBillingWhatsapp, notes, setNotes, discountError } = form;
  // Aberto direto pelo endereço (?novo=venda|orcamento): o primeiro item já é do tipo da aba.
  useEffect(() => {
    if (novo && itemType === "servico") setItems([{ ...newItem(), tipo: "servico" }]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", "50");
      if (deferredQuery.trim()) params.set("query", deferredQuery.trim());
      if (documentFilter) params.set("filter.tipo_documento", documentFilter);
      const range = monthBounds(period);
      params.set("filter.data_inicio", range.start);
      params.set("filter.data_fim", range.end);
      appendFilterParams(params, moreFilters);
      if (kpi !== "todos") params.set("filter.kpi", kpi);
      const [salesResponse, catalogsResponse] = await Promise.all([
        fetch(`/api/erp/vendas${params.size ? `?${params}` : ""}`, {
          cache: "no-store",
        }),
        fetch("/api/erp/vendas/catalogos", { cache: "no-store" }),
      ]);
      const salesPage = await parseResponse<{
        records: SaleRecord[];
        total: number;
        kpis?: SaleKpiValues;
      }>(salesResponse);
      setRecords(salesPage.records);
      setTotalRecords(salesPage.total);
      setKpis(salesPage.kpis ?? null);
      setSelectedIds(new Set());
      setCatalogs(await parseResponse<Catalogs>(catalogsResponse));
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Não foi possível carregar as vendas e orçamentos.",
      );
    } finally {
      setLoading(false);
    }
  }, [deferredQuery, documentFilter, kpi, moreFilters, page, period]);

  useEffect(() => {
    void loadData();
  }, [loadData]);


  function resetForm(kind: SaleItemType = itemType) {
    const date = today();
    setCustomerId("");
    setSellerId("");
    setNumber("");
    setSaleDate(date);
    setCompetence(date);
    setValidity("");
    setDeliveryForecast("");
    setCategoryId("");
    setCostCenterId("");
    setItems([{ ...newItem(), tipo: kind }]);
    setDiscount("0");
    setDiscountType("valor");
    setFreight("0");
    setBillingEmails("");
    setBillingWhatsapp("");
    setNotes("");
    form.setExtras(emptySaleExtras());
    setInstallments([
      {
        numero: 1,
        vencimento: date,
        valor: "0",
        contaFinanceiraId:
          catalogs.financialAccounts.find((item) => item.padrao)?.id || "",
        metodoPagamentoId: "",
      },
    ]);
    setError(null);
    setEditingSale(null);
  }


  const [createOperation] = useState(()=>new ErpMutation(undefined,true));
  // Desconto acima do limite do vendedor: em vez de só recusar, oferece salvar em andamento pedindo a liberação.
  const [releaseAvailable, setReleaseAvailable] = useState(false);
  async function saveSale(again = false, requestRelease = false) {
    if (saving) return;
    setReleaseAvailable(false);
    if (discountError) {setError(discountError);return;}
    setSaving(true);
    setError(null);
    try {
      const payload = {values: {
                cliente_id: customerId,
                vendedor_id: sellerId || null,
                numero: number,
                data_venda: saleDate,
                data_competencia: competence,
                tipo_documento: editorType,
                validade_em: validity || null,
                previsao_entrega: deliveryForecast || null,
                categoria_id: categoryId,
                centro_custo_id: costCenterId,
                desconto: discount,
                tipo_desconto: discountType,
                frete: freight,
                itens: items.map((item) => ({
                  tipo: item.tipo,
                  item_id: item.itemId,
                  descricao: itemDescription(item),
                  quantidade: item.quantidade,
                  valor_unitario: item.valorUnitario,
                  desconto: item.desconto,
                })),
                parcelas: installments.map((row) => ({
                  numero_parcela: row.numero,
                  data_vencimento: row.vencimento,
                  valor: row.valor,
                  conta_financeira_id: row.contaFinanceiraId,
                  metodo_pagamento_id: row.metodoPagamentoId,
                })),
                cobranca_emails: billingEmails
                  .split(",")
                  .map((email) => email.trim())
                  .filter(Boolean),
                cobranca_whatsapp: billingWhatsapp,
                observacoes: notes,
                observacoes_pagamento: isQuote ? undefined : form.extras.observacoesPagamento,
                tabela_preco_id: form.extras.tabelaPrecoId || null,
                ...(!isQuote && items.some(item => item.tipo === 'produto') ? {
                  transportadora_id: form.extras.transportadoraId || null, modalidade_frete: form.extras.modalidadeFrete || null,
                  volumes: form.extras.volumes || null, peso_bruto: form.extras.pesoBruto || null,
                } : {}),
                ...(requestRelease ? { solicitar_liberacao_desconto: true } : {}),

      }};
      if (editingSale) await parseResponse(await fetch(`/api/erp/vendas/${editingSale.id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,expectedVersion:editingSale.version})}));
      else {
        const created = await createOperation.submit<{ record?: { id?: string; versao?: number }; id?: string; versao?: number }>('/api/erp/vendas',payload);
        // "Aprovado": confirma ao salvar (gera contas a receber e reserva estoque).
        const createdId = String(created?.record?.id ?? created?.id ?? '');
        if (!isQuote && !requestRelease && form.extras.situacao === 'aprovado' && createdId) {
          try {
            autoInvoiceNotice(await parseResponse<ConfirmResponse>(await fetch(`/api/erp/vendas/${createdId}/confirmar`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
              body: JSON.stringify({ values: { expectedVersion: Number(created?.record?.versao ?? created?.versao ?? 1) } }) })));
          } catch (confirmError) {
            setEditorOpen(false); await loadData();
            setError(`Venda salva em andamento, mas não confirmada: ${confirmError instanceof Error ? confirmError.message : 'confirme pela lista.'}`);
            return;
          }
        }
      }
      await loadData();
      if (again && !editingSale) { const type = editorType; resetForm(editorKind); setEditorType(type); return; }
      setEditorOpen(false);
    } catch (saveError) {
      const canRelease = !requestRelease && saveError instanceof Error && ((saveError as { code?: string }).code === 'DISCOUNT_LIMIT_EXCEEDED' || /acima do máximo permitido para você/.test(saveError.message));
      setReleaseAvailable(canRelease);
      if (canRelease) { setError(`${(saveError as Error).message} Para seguir, use "Salvar e pedir liberação do desconto" no menu ao lado de Salvar: a venda fica em andamento até um gestor aprovar.`); return; }
      setError(
        saveError instanceof Error
          ? saveError.message
          : `Não foi possível salvar ${isQuote ? "o orçamento" : "a venda"}.`,
      );
    } finally {
      setSaving(false);
    }
  }

  // NF-e automática (opção nos dados fiscais): só a falha vira aviso; a venda já está confirmada.
  function autoInvoiceNotice(response: ConfirmResponse | null | undefined) {
    const note = response?.nota_automatica;
    if (note?.status === 'falha') setError(`Venda confirmada, mas a NF-e automática não saiu: ${note.mensagem} Emita pela tela de notas.`);
  }

  async function runAction(
    record: SaleRecord,
    action: "confirmar" | "cancelar",
  ) {
    const actionLabel =
      action === "confirmar"
        ? "Confirmar"
        : "Cancelar";
    if (!(await confirmAction({
      title: actionLabel + ' venda',
      description: action === 'confirmar'
        ? 'A confirmação gera as parcelas a receber e reserva os produtos de estoque. A entrega é registrada no atendimento da venda.'
        : 'O cancelamento encerra os valores a receber e libera as reservas ainda não entregues. Vendas com entregas ou devoluções registradas não podem ser canceladas diretamente. Recebimentos precisam ser estornados antes.',
      details: [record.numero, record.cliente, currency(record.total)].join(' · '),
      confirmLabel: actionLabel + ' venda', destructive: action === 'cancelar',
    }))) return;
    setLoading(true);
    setError(null);
    try {
      const response = await parseResponse<ConfirmResponse>(
        await fetch(`/api/erp/vendas/${record.id}/${action}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({ values: {expectedVersion:record.versao} }),
        }),
      );
      await loadData();
      autoInvoiceNotice(response);
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Não foi possível atualizar a venda.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function runQuoteAction(
    record: SaleRecord,
    action: "enviar" | "aprovar" | "recusar" | "cancelar" | "converter",
  ) {
    setLoading(true);
    setError(null);
    try {
      const endpoint =
        action === "converter"
          ? `/api/erp/orcamentos/${record.id}/converter`
          : `/api/erp/orcamentos/${record.id}/acao`;
      await parseResponse(
        await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            action === "converter"
              ? { expectedVersion: record.versao }
              : { action, expectedVersion: record.versao },
          ),
        }),
      );
      await loadData();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Não foi possível atualizar o orçamento.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function openDetails(record: Pick<SaleRecord, "id" | "tipo_documento">) {
    setDetailsType(record.tipo_documento === "orcamento" ? "orcamento" : "venda");
    setDetailsOpen(true);
    setDetailsLoading(true);
    setDetails(null);
    setError(null);
    try {
      setDetails(
        await parseResponse(
          await fetch(`/api/erp/vendas/${record.id}`, { cache: "no-store" }),
        ),
      );
    } catch (detailError) {
      setError(
        detailError instanceof Error
          ? detailError.message
          : "Não foi possível carregar a venda.",
      );
      setDetailsOpen(false);
    } finally {
      setDetailsLoading(false);
    }
  }

  // ?venda=<id> (vindo dos pedidos das lojas) abre os detalhes dela, mesmo fora do período da lista.
  const vendaDoEndereco = searchParams.get("venda");
  useEffect(() => {
    if (vendaDoEndereco && /^\d+$/.test(vendaDoEndereco)) void openDetails({ id: vendaDoEndereco, tipo_documento: "venda" });
  }, [vendaDoEndereco]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openFiscalPreflight(record: SaleRecord) {
    setFiscalOpen(true); setFiscalLoading(true); setFiscalResult(null); setError(null);
    try {
      setFiscalResult(await parseResponse(await fetch(`/api/erp/vendas/${record.id}/pre-validacao-fiscal`, { cache: 'no-store' })));
    } catch (preflightError) { setError(preflightError instanceof Error ? preflightError.message : 'Não foi possível validar os dados fiscais.'); setFiscalOpen(false); }
    finally { setFiscalLoading(false); }
  }

  async function openFulfill(record: SaleRecord) {
    setLoading(true);
    setError(null);
    try {
      const body = await parseResponse<{ items: Record<string, unknown>[] }>(
        await fetch(`/api/erp/vendas/${record.id}`, { cache: "no-store" }),
      );
      const pending = body.items
        .filter((item) => item.tipo === "produto")
        .map((item) => {
          const balance = Math.max(
            0,
            Number(item.quantidade || 0) -
              Number(item.quantidade_atendida || 0),
          );
          return {
            id: String(item.id),
            descricao: String(item.descricao || ""),
            pendente: balance,
            quantidade: String(balance),
          };
        })
        .filter((item) => item.pendente > 0);
      if (!pending.length) {
        await parseResponse(
          await fetch(`/api/erp/vendas/${record.id}/atender`, {
            method: "POST",
          }),
        );
        await loadData();
        return;
      }
      setFulfillSale(record);
      setFulfillItems(pending);
      setFulfillOpen(true);
    } catch (fulfillError) {
      setError(
        fulfillError instanceof Error
          ? fulfillError.message
          : "Não foi possível preparar o atendimento.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function fulfill() {
    if (!fulfillSale) return;
    setSaving(true);
    setError(null);
    try {
      await parseResponse(
        await fetch(`/api/erp/vendas/${fulfillSale.id}/atender-parcial`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            data: today(),
            items: fulfillItems
              .filter((item) => Number(item.quantidade) > 0)
              .map((item) => ({
                item_id: item.id,
                quantidade: item.quantidade,
              })),
          }),
        }),
      );
      setFulfillOpen(false);
      await loadData();
    } catch (fulfillError) {
      setError(
        fulfillError instanceof Error
          ? fulfillError.message
          : "Não foi possível atender os produtos.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function openEdit(record: SaleRecord) {
    setLoading(true);
    setError(null);
    try {
      const body = await parseResponse<{
        sale: Record<string, unknown>;
        items: Record<string, unknown>[];
        installments: Record<string, unknown>[];
      }>(await fetch(`/api/erp/vendas/${record.id}`, { cache: "no-store" }));
      const sale = body.sale;
      setEditingSale({ id: record.id, version: Number(sale.versao || 1) });
      setEditorType(record.tipo_documento === "orcamento" ? "orcamento" : "venda");
      setCustomerId(String(sale.cliente_id || ""));
      setNumber(String(sale.numero || ""));
      setSellerId(String(sale.vendedor_id || ""));
      setSaleDate(String(sale.data_venda || "").slice(0, 10));
      setCompetence(
        String(sale.data_competencia || sale.data_venda || "").slice(0, 10),
      );
      setValidity(String(sale.validade_em || "").slice(0, 10));
      setDeliveryForecast(String(sale.previsao_entrega || "").slice(0, 10));
      setCategoryId(String(sale.categoria_id || ""));
      setCostCenterId(String(sale.centro_custo_id || ""));
      setDiscount(String(sale.desconto || 0));
      setDiscountType(sale.tipo_desconto === "percentual" ? "percentual" : "valor");
      setFreight(String(sale.frete || 0));
      setNotes(String(sale.observacoes || ""));
      form.setExtras({ ...emptySaleExtras(), situacao: 'em_andamento', tabelaPrecoId: String(sale.tabela_preco_id || ''), tabelaPrecoNome: '',
        observacoesPagamento: String(sale.observacoes_pagamento || ''), transportadoraId: String(sale.transportadora_id || ''),
        modalidadeFrete: String(sale.modalidade_frete || ''), volumes: sale.volumes == null ? '' : String(sale.volumes), pesoBruto: sale.peso_bruto == null ? '' : String(sale.peso_bruto), pesoLiquido: '' });
      setBillingEmails(
        Array.isArray(sale.cobranca_emails)
          ? sale.cobranca_emails.join(", ")
          : "",
      );
      setBillingWhatsapp(String(sale.cobranca_whatsapp || ""));
      setItems(
        body.items.map((item) => ({
          rowId: crypto.randomUUID(),
          tipo: item.tipo === "servico" ? "servico" : "produto",
          itemId: String(item.item_id || ""),
          descricao: String(item.descricao || ""),
          nome: String(item.descricao || ""),
          unidade: "UN",
          quantidade: String(item.quantidade || 1),
          valorUnitario: String(item.valor_unitario || 0),
          desconto: String(item.desconto || 0),
        })),
      );
      setInstallments(
        body.installments.map((row) => ({
          numero: Number(row.numero_parcela || 1),
          vencimento: String(row.data_vencimento || "").slice(0, 10),
          valor: String(row.valor || 0),
          contaFinanceiraId: String(row.conta_financeira_id || ""),
          metodoPagamentoId: String(row.metodo_pagamento_id || ""),
        })),
      );
      setEditorKind(body.items.some((item) => item.tipo !== "servico") ? "produto" : "servico");
      setEditorOpen(true);
    } catch (editError) {
      setError(
        editError instanceof Error
          ? editError.message
          : `Não foi possível editar ${isQuote ? "o orçamento" : "a venda"}.`,
      );
    } finally {
      setLoading(false);
    }
  }

  function openCreate(type: "venda" | "orcamento", kind: SaleItemType = itemType) {
    resetForm(kind);
    setEditorKind(kind);
    setEditorType(type);
    setEditorOpen(true);
  }

  const saleFilters: ErpMoreFilter[] = [
    { id: "tipo_item", label: "Tipo de item", options: [["produto", "Produto"], ["servico", "Serviço"]] },
    { id: "devolucao", label: "Devolução", options: [["com", "Com devolução"]] },
    { id: "tipo_venda", label: "Tipo de venda", multiple: true, options: [["avulsa", "Venda avulsa"], ["recorrente", "Venda recorrente"]] },
    ...(catalogs.responsibles.length ? [{ id: "vendedor_id", label: "Vendedor", options: catalogs.responsibles.map(option => [option.id, option.nome] as [string, string]) }] : []),
    ...(catalogs.customers.length ? [{ id: "cliente_id", label: "Cliente", multiple: true, options: catalogs.customers.map(option => [option.id, option.nome] as [string, string]) }] : []),
    ...(catalogs.categories.length ? [{ id: "categoria_id", label: "Categoria financeira", multiple: true, options: catalogs.categories.map(option => [option.id, option.nome] as [string, string]) }] : []),
    ...(catalogs.costCenters.length ? [{ id: "centro_custo_id", label: "Centro de custo", multiple: true, options: catalogs.costCenters.map(option => [option.id, option.nome] as [string, string]) }] : []),
    { id: "faixa_valor", label: "Valor", multiple: true, options: valueRangeOptions() },
    { id: "data_cadastro", label: "Data de cadastro", options: createdRangeOptions() },
  ];

  return (
    <div className="flex min-h-full min-w-0 flex-col bg-white">
      <ErpWorkspaceHeader section={itemType === "servico" ? "Serviços" : "Produtos"} title={isQuotesTab ? "Orçamentos" : itemType === "servico" ? "Vendas de serviços" : "Vendas de produtos"} menuItems={[{ label: "Atualizar dados", onSelect: () => void loadData() }, { label: "Cadastro de clientes", onSelect: () => router.push("/erp/cadastros/clientes") }, { label: itemType === "servico" ? "Cadastro de serviços" : "Cadastro de produtos", onSelect: () => router.push(itemType === "servico" ? "/erp/cadastros/servicos" : "/erp/cadastros/produtos") }, { label: "Modelo de e-mail", onSelect: () => router.push("/configuracoes?secao=vendas") }, { label: "Configurar estoque na venda", onSelect: () => router.push("/configuracoes?secao=estoque") }]} />
      <ErpActionBar actions={[
        ...(canManage ? isQuotesTab ? [
          { label: "Novo orçamento", primary: true, icon: <Plus className="size-4" />, onClick: () => openCreate("orcamento") },
          { label: "Nova venda de produto", icon: <Plus className="size-4" />, onClick: () => openCreate("venda", "produto") },
          { label: "Nova venda de serviço", icon: <Plus className="size-4" />, onClick: () => openCreate("venda", "servico") },
        ] : [
          { label: "Nova venda de produto", primary: itemType === "produto", icon: <Plus className="size-4" />, onClick: () => openCreate("venda", "produto") },
          { label: "Nova venda de serviço", primary: itemType === "servico", icon: <Plus className="size-4" />, onClick: () => openCreate("venda", "servico") },
          { label: "Novo orçamento", icon: <Plus className="size-4" />, onClick: () => openCreate("orcamento") },
        ] : []),
        { label: "Imprimir", icon: <Printer className="size-4" />, onClick: () => window.print() },
      ]} />
      <ErpFilterBar more={{ filters: saleFilters, values: moreFilters, onChange: values => { setMoreFilters(values); setPage(1); } }}>
        <ErpMonthField month={period} onChange={month => { setPeriod(month); setPage(1); }} />
        <ErpSearchField value={query} onChange={value => { setQuery(value); setPage(1); }} />
      </ErpFilterBar>
      <ErpKpiCards loading={!kpis} activeId={kpi} noun={["documento", "documentos"]} onSelect={id => { setKpi(id as SaleKpi); setPage(1); }}
        cards={saleKpiCards(kpis, documentFilter).map(card => ({ ...card, value: currency(card.amount) }))} />
      <ErpSelectionBar count={selectedIds.size}>
        <ErpSelectionAction disabled={selectedIds.size === 0} onClick={() => window.print()}>Imprimir</ErpSelectionAction>
        <ErpSelectionAction disabled={selectedIds.size === 0} onClick={() => setSelectedIds(new Set())}>Limpar seleção</ErpSelectionAction>
        <span className="ml-auto">{totalRecords ? (page - 1) * 50 + 1 : 0}–{Math.min(page * 50, totalRecords)} de {totalRecords}</span>
      </ErpSelectionBar>
      {!isQuotesTab ? <PendingUndoNotice key={`pendencias-${records.length}-${notice ?? ''}`} onChanged={() => void loadData()} /> : null}
      {notice ? (
        <div role="status" className="mx-5 mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 md:mx-8 lg:mx-10">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 md:mx-8 lg:mx-10">
          {error}
        </div>
      ) : null}
      <SalesTable records={records} loading={loading} selectedIds={selectedIds} setSelectedIds={setSelectedIds} showSaleColumns={documentFilter !== "orcamento"} canManage={canManage} page={page} totalRecords={totalRecords} setPage={setPage} openDetails={openDetails} openFiscalPreflight={openFiscalPreflight} openProductInvoice={record => setProductInvoiceSale({ id: record.id, numero: String(record.numero ?? record.id) })} openEdit={openEdit} openReturns={(record, register) => setReturnsSale({ id: record.id, numero: String(record.numero ?? record.id), register })} openEmail={record => { setNotice(null); setEmailSaleId(record.id); }} runQuoteAction={runQuoteAction} undoSale={record => { setNotice(null); setUndoing(record); }} runAction={runAction} openFulfill={openFulfill} />
      {kpis ? <ErpTotalsFooter title={documentFilter === "orcamento" ? "Total dos orçamentos" : "Total das vendas"} items={[{ label: "Total (R$)", value: currency(kpis.todos.valor) }]} /> : null}

      <SaleEditorDialog editorOpen={editorOpen} setEditorOpen={setEditorOpen} isQuote={isQuote} editingSale={editingSale} catalogs={catalogs} setCatalogs={setCatalogs} saving={saving} saveSale={saveSale} releaseAvailable={releaseAvailable} form={form} error={editorOpen ? error : null}
        onChangeType={type => { if (type === 'recorrente') { setEditorOpen(false); router.push(`${saleRoute(editorKind, 'contrato')}?novo=1`); return; } setEditorType(type); }} itemType={editorKind} />
      <SaleFulfillDialog fulfillOpen={fulfillOpen} setFulfillOpen={setFulfillOpen} fulfillSale={fulfillSale} fulfillItems={fulfillItems} setFulfillItems={setFulfillItems} saving={saving} fulfill={fulfill} />
      {undoing ? <UndoSaleDialog sale={{ id: undoing.id, numero: undoing.numero, cliente: undoing.cliente, total: undoing.total, versao: undoing.versao }} onClose={() => setUndoing(null)} onDone={message => { setUndoing(null); setNotice(message); void loadData(); }} /> : null}
      {emailSaleId ? <SaleEmailDialog saleId={emailSaleId} onClose={() => setEmailSaleId(null)} onSent={to => { setEmailSaleId(null); setNotice(`E-mail enviado para ${to}.`); }} /> : null}
      {returnsSale?.register ? <SaleReturnDialog initialSaleId={returnsSale.id} onClose={() => setReturnsSale(null)} onSaved={() => { setReturnsSale({ ...returnsSale, register: false }); void loadData(); }} /> : null}
      {returnsSale && !returnsSale.register ? <SaleReturnsDialog sale={returnsSale} canManage={canManage} onClose={() => setReturnsSale(null)} onChanged={() => void loadData()} onRegister={() => setReturnsSale({ ...returnsSale, register: true })} /> : null}
      <SaleProductInvoiceDialog sale={productInvoiceSale} canManage={canManage} onClose={() => setProductInvoiceSale(null)} onChanged={() => void loadData()} />
      <SaleFiscalDialog fiscalOpen={fiscalOpen} setFiscalOpen={setFiscalOpen} fiscalLoading={fiscalLoading} fiscalResult={fiscalResult} />
      <ErpDocumentDetailsDialog
        documentKind="vendas"
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        title={`Detalhes ${detailsType === "orcamento" ? "do orçamento" : "da venda"}`}
        loading={detailsLoading}
        document={details?.sale}
        items={details?.items}
        installments={details?.installments}
        events={details?.events}
      />
    </div>
  );
}
