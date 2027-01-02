"use client";
import { ErpDocumentDetailsDialog } from '../../components/ErpDocumentDetailsDialog';
import { ErpFormField, ErpFormGrid, ErpFormSection, ErpFormTotals, ErpFullForm, ErpMoneyInput } from '@/products/erp/frontend/components/ErpFullForm';
import { ErpCommercialDocumentButtons } from '../../components/ErpCommercialDocumentButtons';
import { ErpPagination } from '../../components/ErpPagination';
import { ErpHistoryPanel } from '@/products/erp/frontend/components/ErpHistoryPanel';

import { FATURAMENTO_OS, type FaturamentoOS, type PecaEmFalta } from '@/products/erp/regras/ordens-servico';
import { lineTotal, sumMoney } from '@/products/erp/shared/erpMoney';
import { useErpPrompt } from '@/products/erp/frontend/components/ErpConfirmation';
import { ErpMutation } from '@/products/erp/frontend/services/erpMutation';
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/products/erp/frontend/components/FormDialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useErpAccess } from "@/products/erp/frontend/hooks/useErpAccess";
import { ErpStatusBadge, ErpWorkspaceHeader } from "@/products/erp/frontend/components/ErpWorkspaceChrome";
import { ErpActionBar, ErpEmptyState, ErpRowActions, ErpFilterBar, ErpMonthField, ErpSearchField, monthBounds, type ErpFilterValues, type ErpMoreFilter } from "@/products/erp/frontend/components/ErpListControls";
import { ErpAsyncCatalogSelect, type ErpCatalogRecord } from "@/products/erp/frontend/components/ErpAsyncCatalogSelect";
import {
  parseErpResponse,
  formatErpCurrency,
  formatErpValue,
} from "@/products/erp/frontend/services/erpProfessionalClient";
import { erpClientMonthStart, erpClientToday } from '@/products/erp/frontend/services/erpTimeZone'

type Option = {
  id: string;
  nome: string;
  codigo?: string;
  valor_padrao?: number;
};
type Catalogs = {
  customers: Option[];
  responsibles: Option[];
  products: Option[];
  services: Option[];
};
type ServiceOrder = {
  id: string;
  numero: string;
  status: string;
  data_inicio: string;
  previsao_entrega?: string;
  cliente: string;
  responsavel?: string;
  equipamento?: string;
  marca?: string;
  modelo?: string;
  total: number;
  itens: number;
  versao: number;
  faturamento?: FaturamentoOS | null;
  venda_id?: string | null;
  orcamento_id?: string | null;
  venda_produtos_id?: string | null;
  orcamento_produtos_id?: string | null;
};
type OrderItem = {
  rowId: string;
  tipo: "produto" | "servico";
  itemId: string;
  descricao: string;
  quantidade: string;
  valor: string;
  desconto: string;
};

const today = () => erpClientToday();
const emptyCatalogs: Catalogs = {
  customers: [],
  responsibles: [],
  products: [],
  services: [],
};
const newItem = (): OrderItem => ({
  rowId: crypto.randomUUID(),
  tipo: "servico",
  itemId: "",
  descricao: "",
  quantidade: "1",
  valor: "0",
  desconto: "0",
});

const statusLabels: Record<string, string> = {
  rascunho: "Rascunho",
  orcamento_pendente: "Orçamento pendente",
  aprovada: "Aprovada",
  em_execucao: "Em execução",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

export function ServiceOrdersWorkspacePage() {
  const canManage = useErpAccess().can("erp.vendas.gerenciar");
  const promptAction = useErpPrompt();
  const [page,setPage]=useState(1);
  const [recordCount,setRecordCount]=useState(0);
  const [period,setPeriod]=useState(()=>erpClientMonthStart());
  const [moreFilters,setMoreFilters]=useState<ErpFilterValues>({});
  const [records, setRecords] = useState<ServiceOrder[]>([]);
  const [catalogs, setCatalogs] = useState<Catalogs>(emptyCatalogs);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [unbilled, setUnbilled] = useState({ quantidade: 0, valor: 0 });
  // O aviso de faturamento mostra a empresa toda: a ordem esquecida costuma ser de um mês anterior.
  const [showUnbilled, setShowUnbilled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing,setEditing] = useState<{id:string;version:number}|null>(null);
  const [generalDiscount,setGeneralDiscount] = useState('0');
  const [editorOpen, setEditorOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [details, setDetails] = useState<{
    order: Record<string, unknown>;
    items: Record<string, unknown>[];
    events: Record<string, unknown>[];
  } | null>(null);

  const [linkedOpen, setLinkedOpen] = useState(false);
  const [linkedLoading, setLinkedLoading] = useState(false);
  const [linkedDetails, setLinkedDetails] = useState<{ sale: Record<string, unknown>; items: Record<string, unknown>[]; installments: Record<string, unknown>[]; events: Record<string, unknown>[] } | null>(null);
  async function openLinkedDocument(id: string) {
    setDetailOpen(false); setLinkedOpen(true); setLinkedLoading(true); setLinkedDetails(null); setError(null);
    try { setLinkedDetails(await parseErpResponse(await fetch(`/api/erp/vendas/${id}`, { cache: 'no-store' }))); }
    catch (e) { setLinkedOpen(false); setError(e instanceof Error ? e.message : 'Não foi possível abrir o documento vinculado.'); }
    finally { setLinkedLoading(false); }
  }

  const [clienteId, setClienteId] = useState("");
  const [responsavelId, setResponsavelId] = useState("");
  const [dataInicio, setDataInicio] = useState(today());
  const [previsao, setPrevisao] = useState("");
  const [equipamento, setEquipamento] = useState("");
  const [marca, setMarca] = useState("");
  const [modelo, setModelo] = useState("");
  const [serie, setSerie] = useState("");
  const [problema, setProblema] = useState("");
  const [diagnostico, setDiagnostico] = useState("");
  const [observacoesPublicas, setObservacoesPublicas] = useState("");
  const [observacoesInternas, setObservacoesInternas] = useState("");
  const [items, setItems] = useState<OrderItem[]>([newItem()]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({pagina:String(page),por_pagina:'50'});
      if (query.trim()) params.set("query", query.trim());
      const range = monthBounds(period);
      if (showUnbilled) params.set("kpi", "a_faturar");
      else {
        params.set("data_inicio", range.start); params.set("data_fim", range.end);
        if (moreFilters.status?.[0]) params.set("status", moreFilters.status[0]);
        if (moreFilters.faturamento?.[0]) params.set("faturamento", moreFilters.faturamento[0]);
      }
      if (moreFilters.responsavel_id?.[0]) params.set("responsavel_id", moreFilters.responsavel_id[0]);
      const [ordersResponse, catalogsResponse] = await Promise.all([
        fetch(`/api/erp/ordens-servico?${params}`, { cache: "no-store" }),
        fetch("/api/erp/vendas/catalogos", { cache: "no-store" }),
      ]);
      const payload=await parseErpResponse<{records:ServiceOrder[];total:number;summary?:{a_faturar?:number;valor_a_faturar?:number|string}}>(ordersResponse);
      setUnbilled({quantidade:Number(payload.summary?.a_faturar||0),valor:Number(payload.summary?.valor_a_faturar||0)});
      setRecords(payload.records);setRecordCount(payload.total);
      setCatalogs(await parseErpResponse<Catalogs>(catalogsResponse));
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Não foi possível carregar as ordens.",
      );
    } finally {
      setLoading(false);
    }
  }, [query, page, period, moreFilters, showUnbilled]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  const total = useMemo(()=>{
    try { return Math.max(0,sumMoney([...items.map(i=>Number(i.quantidade)>0?lineTotal(i.quantidade,i.valor,i.desconto||0):0),-Number(generalDiscount||0)])); } catch {return 0;}
  },[items,generalDiscount]);

  function reset() {
    setEditing(null);setGeneralDiscount("0");
    setClienteId("");
    setResponsavelId("");
    setDataInicio(today());
    setPrevisao("");
    setEquipamento("");
    setMarca("");
    setModelo("");
    setSerie("");
    setProblema("");
    setDiagnostico("");
    setObservacoesPublicas("");
    setObservacoesInternas("");
    setItems([newItem()]);
    setError(null);
  }

  function selectItem(rowId: string, itemId: string, record?: ErpCatalogRecord) {
    setItems((current) =>
      current.map((row) => {
        if (row.rowId !== rowId) return row;
        const catalog =
          row.tipo === "produto" ? catalogs.products : catalogs.services;
        const selected = (record as Option | undefined) || catalog.find((option) => option.id === itemId);
        return {
          ...row,
          itemId,
          descricao: selected?.nome || "",
          valor: String(selected?.valor_padrao || 0),
        };
      }),
    );
  }

  const [createOperation] = useState(()=>new ErpMutation(undefined,true));
  async function save() {
    if (saving || !canManage) return;
    setSaving(true);
    setError(null);
    try {
      const payload = {
            cliente_id: clienteId,
            responsavel_id: responsavelId || null,
            data_inicio: dataInicio,
            previsao_entrega: previsao || null,
            equipamento: equipamento || null,
            marca: marca || null,
            modelo: modelo || null,
            numero_serie: serie || null,
            problema_informado: problema || null,
            diagnostico: diagnostico || null,
            observacoes_publicas: observacoesPublicas || null,
            observacoes_internas: observacoesInternas || null,
            desconto: generalDiscount,
            itens: items.map((item) => ({
              tipo: item.tipo,
              item_id: item.itemId,
              descricao: item.descricao,
              quantidade: item.quantidade,
              valor_unitario: item.valor,
              desconto: item.desconto,
            })),
      };
      if(editing)await parseErpResponse(await fetch(`/api/erp/ordens-servico/${editing.id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({values:payload,expectedVersion:editing.version})}));
      else await createOperation.submit("/api/erp/ordens-servico",payload);
      setEditorOpen(false);
      await load();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Não foi possível salvar a ordem.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function editOrder(record: ServiceOrder) {
    try {
      const d=await parseErpResponse<{order:Record<string,unknown>;items:Record<string,unknown>[]}>(await fetch(`/api/erp/ordens-servico/${record.id}`));
      const o=d.order, str=(key:string)=>String(o[key]||'');
      setEditing({id:String(record.id),version:Number(o.versao)});setClienteId(str('cliente_id'));setResponsavelId(str('responsavel_id'));setDataInicio(str('data_inicio').slice(0,10));setPrevisao(str('previsao_entrega').slice(0,10));
      setEquipamento(str('equipamento'));setMarca(str('marca'));setModelo(str('modelo'));setSerie(str('numero_serie'));setProblema(str('problema_informado'));setDiagnostico(str('diagnostico'));setObservacoesPublicas(str('observacoes_publicas'));setObservacoesInternas(str('observacoes_internas'));setGeneralDiscount(str('desconto')||'0');
      setItems(d.items.map(i=>({rowId:crypto.randomUUID(),tipo:i.produto_id?'produto':'servico',itemId:String(i.produto_id||i.servico_id),descricao:String(i.descricao),quantidade:String(i.quantidade),valor:String(i.valor_unitario),desconto:String(i.desconto||0)})));setError(null);setEditorOpen(true);
    }catch(e){setError(e instanceof Error?e.message:'Não foi possível abrir a ordem.')}
  }
  async function openDetails(record: ServiceOrder) {
    setDetailOpen(true);
    setDetails(null);
    try {
      setDetails(
        await parseErpResponse(
          await fetch(`/api/erp/ordens-servico/${record.id}`, {
            cache: "no-store",
          }),
        ),
      );
    } catch (detailError) {
      setError(
        detailError instanceof Error
          ? detailError.message
          : "Não foi possível carregar a ordem.",
      );
      setDetailOpen(false);
    }
  }

  async function runAction(
    record: ServiceOrder,
    action:
      | "aprovar"
      | "iniciar"
      | "concluir"
      | "cancelar"
      | "gerar_orcamento"
      | "gerar_venda",
  ) {
    let motivo: string | undefined;
    if (action === "cancelar") {
      const resposta = await promptAction({
        title: "Cancelar ordem de serviço",
        description: `A ordem ${record.numero} será cancelada. Uma ordem cancelada não pode ser reaberta.`,
        inputLabel: "Motivo do cancelamento", defaultValue: "", type: "text", minimumLength: 3, maximum: 1000,
        confirmLabel: "Cancelar ordem", destructive: true,
      });
      if (resposta === null) return;
      motivo = resposta.trim();
    }
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const { result } = await parseErpResponse<{ result: { pecas_em_falta?: PecaEmFalta[] } }>(
        await fetch(`/api/erp/ordens-servico/${record.id}/acao`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, expectedVersion: record.versao, ...(motivo ? { motivo } : {}) }),
        }),
      );
      if (result?.pecas_em_falta?.length) setNotice(`Ordem ${record.numero}: faltam peças no estoque para reservar. ${result.pecas_em_falta.map(peca => `${peca.produto}: falta ${formatErpValue(peca.falta)}`).join('; ')}. A ordem só pode ser concluída com todas disponíveis.`);
      else if (action === 'concluir' && Number(record.total) > 0 && record.faturamento !== 'faturada') setNotice(`Ordem ${record.numero} concluída. Para cobrar o cliente, gere a venda e confirme.`);
      else if (action === 'gerar_venda') setNotice(`Venda da ordem ${record.numero} criada em rascunho, com vencimento hoje. Abra a venda, ajuste as parcelas se precisar e confirme para gerar a conta a receber.`);
      await load();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Não foi possível executar a ação.",
      );
    } finally {
      setLoading(false);
    }
  }

  const orderFilters: ErpMoreFilter[] = [
    { id: "status", label: "Situação", options: Object.entries(statusLabels) },
    { id: "faturamento", label: "Faturamento", options: Object.entries(FATURAMENTO_OS) },
    ...(catalogs.responsibles.length ? [{ id: "responsavel_id", label: "Responsável", options: catalogs.responsibles.map(option => [option.id, option.nome] as [string, string]) }] : []),
  ];

  return (
    <div className="flex min-h-full min-w-0 flex-col bg-white">
      <ErpWorkspaceHeader section="Vendas" title="Ordens de serviço" menuItems={[{ label: "Atualizar dados", onSelect: () => void load() }]} />
      <ErpActionBar actions={[
        ...(canManage ? [{ label: "Nova ordem de serviço", primary: true, icon: <Plus className="size-4" />, onClick: () => { reset(); setEditorOpen(true); } }] : []),
        { label: "Imprimir", onClick: () => window.print() },
      ]} />
      <ErpFilterBar more={{ filters: orderFilters, values: moreFilters, onChange: values => { setMoreFilters(values); setShowUnbilled(false); setPage(1); } }}>
        <ErpMonthField label="Período (início)" month={period} onChange={month => { setPeriod(month); setShowUnbilled(false); setPage(1); }} />
        <ErpSearchField value={query} onChange={value => { setQuery(value); setPage(1); }} placeholder="Número, cliente ou equipamento" />
      </ErpFilterBar>
      <div className="erp-tablebar"><span>{recordCount ? (page - 1) * 50 + 1 : 0}–{Math.min(page * 50, recordCount)} de {recordCount}</span></div>
      {error && !editorOpen ? (
        <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 md:mx-8 lg:mx-10">
          {error}
        </div>
      ) : null}
      {unbilled.quantidade || showUnbilled ? (
        <div role="status" className="mx-5 my-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 md:mx-8 lg:mx-10">
          <span>{unbilled.quantidade
            ? `${unbilled.quantidade === 1 ? '1 ordem concluída ainda não foi faturada' : `${unbilled.quantidade} ordens concluídas ainda não foram faturadas`} (${formatErpCurrency(unbilled.valor)}). Sem a venda confirmada, o valor não entra no contas a receber.`
            : 'Nenhuma ordem concluída está sem faturamento.'}</span>
          <button type="button" className="font-medium underline" onClick={() => { setShowUnbilled(!showUnbilled); setPage(1); }}>{showUnbilled ? 'Voltar ao mês' : 'Ver ordens a faturar'}</button>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="mx-5 my-4 flex items-start justify-between gap-3 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 md:mx-8 lg:mx-10">
          <span>{notice}</span><button type="button" className="font-medium underline" onClick={() => setNotice(null)}>Fechar</button>
        </div>
      ) : null}
      <div className="min-h-[300px] min-w-0 flex-1 overflow-x-auto">
        <Table className="erp-workspace-table min-w-[1050px] border-b border-[#e7e7e4]">
          <TableHeader>
            <TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
              <TableHead>Data de início</TableHead>
              <TableHead>Previsão de entrega</TableHead>
              <TableHead>Número</TableHead>
              <TableHead className="erp-table-identity-heading">Cliente</TableHead>
              <TableHead>Responsável</TableHead>
              <TableHead>Situação</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="w-64" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="h-32 text-center text-gray-500"
                >
                  <Loader2 className="mx-auto mb-2 size-5 animate-spin" />
                  Carregando
                </TableCell>
              </TableRow>
            ) : records.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="h-32 text-center text-gray-500"
                >
                  <ErpEmptyState />
                </TableCell>
              </TableRow>
            ) : (
              records.map((record) => (
                <TableRow key={record.id}>
                  <TableCell className="whitespace-nowrap">{formatErpValue(record.data_inicio)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatErpValue(record.previsao_entrega)}</TableCell>
                  <TableCell><button type="button" className="font-medium text-[#245ea6] hover:underline" onClick={() => void openDetails(record)}>{record.numero}</button></TableCell>
                  <TableCell>{record.cliente}<p className="mt-0.5 text-[12px] text-[#7a7a7a]">{[record.equipamento, record.marca, record.modelo].filter(Boolean).join(" / ")}</p></TableCell>
                  <TableCell>{record.responsavel || "—"}</TableCell>
                  <TableCell>
                    <ErpStatusBadge status={record.status} label={statusLabels[record.status]} />
                    {record.faturamento ? <p className={`mt-0.5 text-[12px] ${record.faturamento === 'faturada' ? 'text-[#7a7a7a]' : 'font-medium text-amber-700'}`}>{FATURAMENTO_OS[record.faturamento]}</p> : null}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatErpCurrency(record.total)}
                  </TableCell>
                  <TableCell className="text-right">
                    <ErpRowActions items={[
                      { label: "Ver detalhes", onClick: () => void openDetails(record) },
                      canManage && record.status === 'rascunho' && { label: "Editar", onClick: () => void editOrder(record) },
                      canManage && ["rascunho", "orcamento_pendente"].includes(record.status) && { label: "Aprovar", onClick: () => void runAction(record, "aprovar") },
                      canManage && record.status === "aprovada" && { label: "Iniciar execução", onClick: () => void runAction(record, "iniciar") },
                      canManage && record.status === "em_execucao" && { label: "Concluir", onClick: () => void runAction(record, "concluir") },
                      canManage && (record.orcamento_id ? { label: "Abrir orçamento", onClick: () => void openLinkedDocument(record.orcamento_id!) } : record.status !== "cancelada" && !record.venda_id && { label: "Gerar orçamento", onClick: () => void runAction(record, "gerar_orcamento") }),
                      canManage && (record.venda_id ? { label: "Abrir venda", onClick: () => void openLinkedDocument(record.venda_id!) } : record.status === "concluida" && { label: "Gerar venda", onClick: () => void runAction(record, "gerar_venda") }),
                      canManage && !["concluida", "cancelada"].includes(record.status) && { label: "Cancelar", destructive: true, onClick: () => void runAction(record, "cancelar") },
                    ]} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={50} total={recordCount} onPageChange={setPage}/></div>

      <ErpFullForm open={editorOpen} onOpenChange={setEditorOpen} title={editing ? "Editar ordem de serviço" : "Nova ordem de serviço"}
        saving={saving} saveDisabled={!canManage} error={error} enterSaves={false} onSubmit={save} saveLabel="Salvar ordem">
        <ErpFormSection title="Atendimento">
          <ErpFormGrid>
            <ErpFormField label="Cliente" required span={2}>
              <ErpAsyncCatalogSelect
                type="cliente"
                value={clienteId}
                onChange={(value, record) => {
                  setClienteId(value);
                  setCatalogs((current) => ({ ...current, customers: [record as Option, ...current.customers.filter((item) => item.id !== record.id)] }));
                }}
                selectedLabel={catalogs.customers.find((item) => item.id === clienteId)?.nome}
              />
            </ErpFormField>
            <ErpFormField label="Responsável" span={2}><select className="erp-field" value={responsavelId} onChange={(event) => setResponsavelId(event.target.value)}>
              <option value="">Selecione</option>{catalogs.responsibles.map((option) => <option key={option.id} value={option.id}>{option.nome}</option>)}</select></ErpFormField>
            <ErpFormField label="Início"><input type="date" className="erp-field" value={dataInicio} onChange={(event) => setDataInicio(event.target.value)} /></ErpFormField>
            <ErpFormField label="Previsão"><input type="date" className="erp-field" value={previsao} onChange={(event) => setPrevisao(event.target.value)} /></ErpFormField>
          </ErpFormGrid>
        </ErpFormSection>

        <ErpFormSection title="Equipamento">
          <ErpFormGrid>
            <ErpFormField label="Equipamento"><input className="erp-field" value={equipamento} onChange={(event) => setEquipamento(event.target.value)} /></ErpFormField>
            <ErpFormField label="Marca"><input className="erp-field" value={marca} onChange={(event) => setMarca(event.target.value)} /></ErpFormField>
            <ErpFormField label="Modelo"><input className="erp-field" value={modelo} onChange={(event) => setModelo(event.target.value)} /></ErpFormField>
            <ErpFormField label="Número de série"><input className="erp-field" value={serie} onChange={(event) => setSerie(event.target.value)} /></ErpFormField>
            <ErpFormField label="Problema informado" span={2}><textarea className="erp-field min-h-24" value={problema} onChange={(event) => setProblema(event.target.value)} /></ErpFormField>
            <ErpFormField label="Diagnóstico" span={2}><textarea className="erp-field min-h-24" value={diagnostico} onChange={(event) => setDiagnostico(event.target.value)} /></ErpFormField>
          </ErpFormGrid>
        </ErpFormSection>

        <ErpFormSection title="Produtos e serviços">
          <div className="overflow-x-auto"><table className="erp-items-table min-w-[860px]">
            <thead><tr><th className="w-[130px]">Tipo</th><th>Produtos/Serviços <span className="text-rose-600">*</span></th><th className="w-[110px]">Quantidade <span className="text-rose-600">*</span></th>
              <th className="w-[150px]">Valor unitário <span className="text-rose-600">*</span></th><th className="w-[120px]">Desconto (R$)</th><th className="w-[130px] text-right">Total</th><th className="w-10" /></tr></thead>
            <tbody>{items.map((item) => {
              const options = item.tipo === "produto" ? catalogs.products : catalogs.services;
              const updateRow = (patch: Partial<OrderItem>) => setItems((current) => current.map((row) => row.rowId === item.rowId ? { ...row, ...patch } : row));
              return <tr key={item.rowId}>
                <td><select aria-label="Tipo do item" className="erp-field" value={item.tipo} onChange={(event) => updateRow({ ...newItem(), rowId: item.rowId, tipo: event.target.value as "produto" | "servico" })}>
                  <option value="servico">Serviço</option><option value="produto">Produto</option></select></td>
                <td><ErpAsyncCatalogSelect
                  type={item.tipo}
                  value={item.itemId}
                  selectedLabel={options.find((option) => option.id === item.itemId)?.nome}
                  onChange={(value, record) => {
                    setCatalogs((current) => {
                      const key = item.tipo === "produto" ? "products" : "services";
                      return { ...current, [key]: [record as Option, ...current[key].filter((option) => option.id !== record.id)] };
                    });
                    selectItem(item.rowId, value, record);
                  }}
                /></td>
                <td><ErpMoneyInput aria-label="Quantidade" className="erp-field text-right" value={item.quantidade} onValue={(quantidade) => updateRow({ quantidade })} /></td>
                <td><div className="erp-field-money"><span>R$</span><ErpMoneyInput aria-label="Valor unitário" className="erp-field text-right" value={item.valor} onValue={(valor) => updateRow({ valor })} /></div></td>
                <td><ErpMoneyInput aria-label="Desconto" className="erp-field text-right" value={item.desconto} onValue={(desconto) => updateRow({ desconto })} /></td>
                <td className="pt-4 text-right font-medium tabular-nums">{formatErpCurrency(itemTotal(item))}</td>
                <td><button type="button" aria-label="Remover item" title="Remover" disabled={items.length === 1} className="mt-2.5 text-[#5f6670] disabled:opacity-30" onClick={() => setItems((current) => current.filter((row) => row.rowId !== item.rowId))}><Trash2 className="size-4" /></button></td>
              </tr>;
            })}</tbody>
          </table></div>
          <button type="button" className="mt-3 inline-flex items-center gap-1 text-[14px] font-medium text-[#1f6feb]" onClick={() => setItems((current) => [...current, newItem()])}><Plus className="size-4" />Adicionar item</button>
        </ErpFormSection>

        <ErpFormSection title="Valor">
          <ErpFormField label="Desconto geral" className="mb-4 w-48"><div className="erp-field-money"><span>R$</span><ErpMoneyInput aria-label="Desconto geral" className="erp-field text-right" value={generalDiscount} onValue={setGeneralDiscount} /></div></ErpFormField>
          <ErpFormTotals title="Total previsto" items={[
            { label: "Itens (R$)", value: formatErpCurrency(sumMoney(items.map(itemTotal))) },
            { label: "Desconto (R$)", value: formatErpCurrency(Number(generalDiscount) || 0), tone: "danger" },
            { label: "Total líquido (R$)", value: formatErpCurrency(total), tone: "strong" },
          ]} />
        </ErpFormSection>

        <ErpFormSection title="Observações">
          <ErpFormGrid cols={2}>
            <ErpFormField label="Observações para o cliente"><textarea className="erp-field min-h-24" value={observacoesPublicas} onChange={(event) => setObservacoesPublicas(event.target.value)} /></ErpFormField>
            <ErpFormField label="Observações internas"><textarea className="erp-field min-h-24" value={observacoesInternas} onChange={(event) => setObservacoesInternas(event.target.value)} /></ErpFormField>
          </ErpFormGrid>
        </ErpFormSection>
      </ErpFullForm>

      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="max-w-[min(900px,96vw)]">
          <DialogHeader>
            <DialogTitle>Detalhes da ordem</DialogTitle>
            {details?<ErpCommercialDocumentButtons key={String(details.order.id)} kind="ordem_servico" id={String(details.order.id)} version={Number(details.order.versao)} canArchive={canManage}/>:null}
          </DialogHeader>
          {details ? (
            <div className="grid max-h-[75vh] gap-5 overflow-y-auto">
              <dl className="grid gap-3 bg-gray-50 p-4 md:grid-cols-4">
                {[
                  "numero",
                  "status",
                  "cliente_nome",
                  "responsavel_nome",
                  "equipamento",
                  "marca",
                  "modelo",
                  "numero_serie",
                  "problema_informado",
                  "diagnostico",
                  "subtotal",
                  "desconto",
                  "total",
                ].map((key) =>
                  details.order[key] ? (
                    <div key={key}>
                      <dt className="text-xs text-gray-500">
                        {key.replaceAll("_", " ")}
                      </dt>
                      <dd className="mt-1 text-sm font-medium">
                        {['subtotal', 'desconto', 'total'].includes(key) ? formatErpCurrency(Number(details.order[key])) : key === 'status' ? statusLabels[String(details.order[key])] || formatErpValue(details.order[key]) : formatErpValue(details.order[key])}
                      </dd>
                    </div>
                  ) : null,
                )}
              </dl>
              {details.order.venda_id || details.order.orcamento_id ? <div className="flex flex-wrap gap-2">
                {details.order.venda_id ? <Button variant="outline" onClick={() => void openLinkedDocument(String(details.order.venda_id))}>{details.order.venda_produtos_id ? 'Abrir venda de serviços' : 'Abrir venda vinculada'}</Button> : null}
                {details.order.orcamento_id ? <Button variant="outline" onClick={() => void openLinkedDocument(String(details.order.orcamento_id))}>{details.order.orcamento_produtos_id ? 'Abrir orçamento de serviços' : 'Abrir orçamento vinculado'}</Button> : null}
                {details.order.venda_produtos_id ? <Button variant="outline" onClick={() => void openLinkedDocument(String(details.order.venda_produtos_id))}>Abrir venda de produtos</Button> : null}
                {details.order.orcamento_produtos_id ? <Button variant="outline" onClick={() => void openLinkedDocument(String(details.order.orcamento_produtos_id))}>Abrir orçamento de produtos</Button> : null}
              </div> : null}
              <SimpleTable title="Itens" rows={details.items} />
              <ErpHistoryPanel kind="ordens-servico" id={String(details.order.id)}/>
            </div>
          ) : (
            <div className="py-16 text-center text-sm text-gray-500">
              Carregando...
            </div>
          )}
        </DialogContent>
      </Dialog>
      <ErpDocumentDetailsDialog documentKind="vendas" open={linkedOpen} onOpenChange={setLinkedOpen}
        title={linkedDetails?.sale.tipo_documento === 'orcamento' ? 'Orçamento vinculado' : 'Venda vinculada'} loading={linkedLoading}
        document={linkedDetails?.sale} items={linkedDetails?.items} installments={linkedDetails?.installments} events={linkedDetails?.events} />
    </div>
  );
}

// Total da linha; enquanto a pessoa digita um valor incompleto, mostra zero (a conferência é ao salvar).
function itemTotal(item: OrderItem) {
  try { return Number(item.quantidade) > 0 ? lineTotal(item.quantidade, item.valor, item.desconto || 0) : 0; } catch { return 0; }
}
const DETAIL_COLUMNS: Record<string, string> = { descricao: 'Descrição', quantidade: 'Quantidade', valor_unitario: 'Valor unitário', desconto: 'Desconto', total: 'Total' };
function SimpleTable({
  title,
  rows,
}: {
  title: string;
  rows: Record<string, unknown>[];
}) {
  const columns=Object.keys(DETAIL_COLUMNS).filter(key=>rows.some(row=>row[key]!==undefined));
  return rows.length ? (
    <section>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead key={column}>
                  {DETAIL_COLUMNS[column]}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, index) => (
              <TableRow key={String(row.id || index)}>
                {columns.map((column) => (
                  <TableCell key={column}>
                    {formatErpValue(row[column])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  ) : null;
}
