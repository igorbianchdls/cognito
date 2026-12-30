"use client";

// Venda e orçamento (padrão de mercado): tipo da venda no topo (Orçamento | Venda avulsa | Venda recorrente), situação
// da negociação, itens com detalhes e tabela de preços, valor (desconto e frete), pagamento, observações de pagamento,
// transporte e observações da nota. Tela cheia com Salvar ▾.
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { Plus, Tag, Trash2 } from "lucide-react";

import { lineTotal } from '@/products/erp/shared/erpMoney';
import { adjustedPrice, type PriceAdjustRule } from '@/products/erp/shared/priceAdjust';
import { ErpAsyncCatalogSelect } from "@/products/erp/frontend/components/ErpAsyncCatalogSelect";
import { ErpFormField, ErpFormGrid, ErpFormSection, ErpFormSegmented, ErpFormTotals, ErpFullForm, ErpMoneyInput as DecimalInput } from "@/products/erp/frontend/components/ErpFullForm";
import { parseErpResponse } from "@/products/erp/frontend/services/erpProfessionalClient";
import { Catalogs, Option, SaleItem, currency, money, newItem } from './salesWorkspaceModel';
import type { SaleForm } from './useSaleForm';
import { CustomerCreditHint } from './CustomerCreditHint';


type PriceTableRule = PriceAdjustRule & { id: string; nome: string; tipo_itens: string; metodo_ajuste: string; todos_itens: boolean };
type PriceTableRow = { tipo: string; item_id: string; preco: string | number; quantidade_minima: string | number };
type PriceTable = { record: PriceTableRule; items: PriceTableRow[] };

const FREIGHT_MODES: Array<[string, string]> = [['', 'Não informado'], ['emitente', 'Por conta do emitente (CIF)'], ['destinatario', 'Por conta do destinatário (FOB)'], ['terceiros', 'Por conta de terceiros'], ['proprio_remetente', 'Transporte próprio do remetente'], ['proprio_destinatario', 'Transporte próprio do destinatário'], ['sem_frete', 'Sem frete']];

/** Preço da tabela para o item (faixa de quantidade; tabela automática aplica a regra ao preço do cadastro). */
function tablePriceFor(item: SaleItem, table: PriceTable): number | null {
  const rule = table.record;
  const accepts = rule.tipo_itens === 'ambos' || rule.tipo_itens === (item.tipo === 'servico' ? 'servicos' : 'produtos');
  if (!accepts || !item.itemId) return null;
  const quantity = money(item.quantidade) || 1;
  const row = table.items.filter(r => r.tipo === item.tipo && String(r.item_id) === item.itemId && Number(r.quantidade_minima) <= quantity)
    .sort((a, b) => Number(b.quantidade_minima) - Number(a.quantidade_minima))[0];
  if (rule.metodo_ajuste === 'automatico' && (row || rule.todos_itens)) {
    const base = item.precoCadastro ?? money(item.valorUnitario);
    return adjustedPrice(base, { ...rule, ajuste_valor: Number(rule.ajuste_valor) });
  }
  return row ? Number(row.preco) : null;
}

export function SaleEditorDialog({ editorOpen, setEditorOpen, isQuote, editingSale, catalogs, setCatalogs, saving, saveSale, releaseAvailable, form, onChangeType, error, itemType = 'produto' }: {
  editorOpen: boolean; setEditorOpen: Dispatch<SetStateAction<boolean>>; isQuote: boolean; editingSale: { id: string; version: number } | null;
  catalogs: Catalogs; setCatalogs: Dispatch<SetStateAction<Catalogs>>; saving: boolean; saveSale: (again?: boolean, requestRelease?: boolean) => Promise<void>; releaseAvailable?: boolean; form: SaleForm;
  /** Troca entre orçamento e venda avulsa; "recorrente" leva ao cadastro de contrato. */
  onChangeType: (type: 'orcamento' | 'venda' | 'recorrente') => void; error?: string | null;
  /** Tipo padrão dos itens novos; cada linha pode ser produto ou serviço. */
  itemType?: 'produto' | 'servico';
}) {
  const { extras, setExtras, customerId, sellerId, setSellerId, number, setNumber, saleDate, setSaleDate, competence, setCompetence, validity, setValidity, deliveryForecast, setDeliveryForecast, categoryId, setCategoryId, costCenterId, setCostCenterId, items, setItems, discountType, setDiscountType, discount, setDiscount, freight, setFreight, installments, setInstallments, billingEmails, setBillingEmails, billingWhatsapp, setBillingWhatsapp, notes, setNotes, subtotal, appliedDiscount, discountError, total, selectCustomer, selectCatalogItem, changeInstallmentCount } = form;
  const [tables, setTables] = useState<Array<{ id: string; nome: string }>>([]);
  const [table, setTable] = useState<PriceTable | null>(null);
  const [pickingTable, setPickingTable] = useState(false);
  const [carriers, setCarriers] = useState<Array<{ id: string; nome: string }>>([]);
  const [showInstallments, setShowInstallments] = useState(false);
  const [tableError, setTableError] = useState('');
  const hasProducts = items.some(item => item.tipo === 'produto');
  const setExtra = <K extends keyof typeof extras>(key: K, value: (typeof extras)[K]) => setExtras(current => ({ ...current, [key]: value }));

  useEffect(() => {
    if (!editorOpen) return;
    const controller = new AbortController();
    void fetch('/api/erp/tabelas-preco?pageSize=100', { cache: 'no-store', signal: controller.signal }).then(r => r.ok ? r.json() : null)
      .then((body: { records?: Array<{ id: string; nome: string; ativo: boolean }> } | null) => setTables((body?.records || []).filter(item => item.ativo))).catch(() => {});
    void fetch('/api/erp/transportadoras?pageSize=100&filter.status=ativo', { cache: 'no-store', signal: controller.signal }).then(r => r.ok ? r.json() : null)
      .then((body: { records?: Array<{ id: string; nome: string }> } | null) => setCarriers(body?.records || [])).catch(() => {});
    return () => controller.abort();
  }, [editorOpen]);

  // Venda aberta para edição com tabela: carrega a regra para marcar e recalcular os itens novos.
  useEffect(() => {
    if (!editorOpen || !extras.tabelaPrecoId || table?.record.id === extras.tabelaPrecoId) return;
    void fetch(`/api/erp/tabelas-preco/${extras.tabelaPrecoId}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then((body: PriceTable | null) => { if (body?.record) setTable(body) }).catch(() => {});
  }, [editorOpen, extras.tabelaPrecoId, table?.record.id]);

  async function applyTable(id: string) {
    setTableError(''); setPickingTable(false);
    if (!id) { setTable(null); setExtras(current => ({ ...current, tabelaPrecoId: '', tabelaPrecoNome: '' })); setItems(current => current.map(item => ({ ...item, precoTabela: false }))); return; }
    try {
      const detail = await parseErpResponse<PriceTable>(await fetch(`/api/erp/tabelas-preco/${id}`, { cache: 'no-store' }));
      setTable(detail);
      setExtras(current => ({ ...current, tabelaPrecoId: id, tabelaPrecoNome: detail.record.nome }));
      setItems(current => current.map(item => { const price = tablePriceFor(item, detail); return price == null ? { ...item, precoTabela: false } : { ...item, valorUnitario: price.toFixed(2), precoTabela: true }; }));
    } catch (cause) { setTableError(cause instanceof Error ? cause.message : 'Não foi possível aplicar a tabela.'); }
  }

  const updateItem = (rowId: string, patch: Partial<SaleItem>) => setItems(current => current.map(row => row.rowId === rowId ? { ...row, ...patch } : row));
  const typeValue = isQuote ? 'orcamento' : 'venda';
  const title = `${editingSale ? (isQuote ? 'Editar orçamento' : 'Editar venda') : (isQuote ? 'Novo orçamento' : 'Nova venda')}`;
  const situations: Array<[string, string]> = isQuote ? [['em_andamento', 'Em andamento']] : [['aprovado', 'Aprovado'], ['em_andamento', 'Em andamento']];

  return <ErpFullForm open={editorOpen} onOpenChange={setEditorOpen} title={title} number={number || (editingSale ? '' : null)} saving={saving}
    error={error || discountError || tableError || null}
    subtitle={isQuote ? 'Orçamentos não movimentam financeiro nem estoque' : extras.situacao === 'aprovado' && !editingSale ? `Ao salvar, a venda é confirmada, gera as contas a receber${hasProducts ? extras.entregarDepois ? ' e reserva o estoque' : ' e dá baixa no estoque' : ''}` : 'A confirmação gera as contas a receber'}
    onSubmit={() => saveSale(false)} saveLabel={editingSale ? 'Salvar alterações' : 'Salvar'}
    saveMenu={[...(releaseAvailable ? [{ label: 'Salvar e pedir liberação do desconto', onSelect: () => void saveSale(false, true) }] : []),
      ...(editingSale ? [] : [{ label: isQuote ? 'Salvar e criar outro' : 'Salvar e criar outra', onSelect: () => void saveSale(true) }])]}>
    <ErpFormSection title="Informações">
      <div className="mb-4 flex flex-wrap items-end gap-6">
        <ErpFormField label="Tipo da venda"><ErpFormSegmented ariaLabel="Tipo da venda" value={typeValue} disabled={Boolean(editingSale)}
          options={[['orcamento', 'Orçamento'], ['venda', 'Venda avulsa'], ['recorrente', 'Venda recorrente (contrato)']]} onChange={value => onChangeType(value as 'orcamento' | 'venda' | 'recorrente')} /></ErpFormField>
        <ErpFormField label="Situação da negociação" required help={isQuote ? 'Orçamentos começam em andamento; aprove ou recuse pela lista.' : '"Aprovado" confirma a venda ao salvar (gera contas a receber e dá baixa no estoque). "Em andamento" salva sem confirmar.'}>
          <select className="erp-field w-48" value={isQuote ? 'em_andamento' : extras.situacao} disabled={isQuote || Boolean(editingSale)} onChange={event => setExtra('situacao', event.target.value as typeof extras.situacao)}>
            {situations.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        </ErpFormField>
        {hasProducts && !isQuote && !editingSale && extras.situacao === 'aprovado' ? <label className="flex items-center gap-2 pb-2.5 text-[14px] text-[#1f2328]">
          <input type="checkbox" className="size-4" checked={extras.entregarDepois} onChange={event => setExtra('entregarDepois', event.target.checked)} />
          Entregar depois<span className="text-[13px] text-[#5f6670]">(reserva agora; a baixa no estoque é na entrega)</span></label> : null}
      </div>
      <ErpFormGrid cols={4}>
        <ErpFormField label={isQuote ? 'Número do orçamento' : 'Número da venda'} help="Deixe em branco para numerar automaticamente.">
          <input className="erp-field" placeholder="Automático" value={number} onChange={event => setNumber(event.target.value)} />
        </ErpFormField>
        <ErpFormField label="Cliente" required span={2}>
          <ErpAsyncCatalogSelect type="cliente" creatable value={customerId} onChange={selectCustomer} selectedLabel={catalogs.customers.find((item) => item.id === customerId)?.nome} />
          <CustomerCreditHint customerId={customerId} />
        </ErpFormField>
        <ErpFormField label={isQuote ? 'Data do orçamento' : 'Data de venda'} required><input type="date" className="erp-field" value={saleDate} onChange={event => setSaleDate(event.target.value)} /></ErpFormField>
        {isQuote ? <>
          <ErpFormField label="Validade do orçamento"><input type="date" className="erp-field" value={validity} onChange={event => setValidity(event.target.value)} /></ErpFormField>
          <ErpFormField label="Previsão de entrega" help="Do produto ou serviço, informada ao cliente."><input type="date" className="erp-field" value={deliveryForecast} onChange={event => setDeliveryForecast(event.target.value)} /></ErpFormField>
        </> : <ErpFormField label="Competência" help="Mês em que a receita entra no resultado (DRE)."><input type="date" className="erp-field" value={competence} onChange={event => setCompetence(event.target.value)} /></ErpFormField>}
        <ErpFormField label="Categoria financeira" help="Classifica a receita da venda no resultado (DRE).">
          <select className="erp-field" value={categoryId} onChange={event => setCategoryId(event.target.value)}><option value="">Selecione</option>{catalogs.categories.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}</select>
        </ErpFormField>
        <ErpFormField label="Centro de custo"><select className="erp-field" value={costCenterId} onChange={event => setCostCenterId(event.target.value)}><option value="">Nenhum</option>{catalogs.costCenters.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></ErpFormField>
        <ErpFormField label="Vendedor responsável"><select className="erp-field" value={sellerId} onChange={event => setSellerId(event.target.value)}><option value="">Nenhum</option>{catalogs.responsibles.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></ErpFormField>
      </ErpFormGrid>
    </ErpFormSection>

    <ErpFormSection title="Itens" aside={<div className="flex items-center gap-3 text-[13px]">
      <span className="text-[#5f6670]">{extras.tabelaPrecoId ? <>Tabela aplicada: <strong>{extras.tabelaPrecoNome}</strong></> : 'Nenhuma tabela de preço aplicada à venda.'}</span>
      {pickingTable
        ? <select autoFocus className="erp-field h-9 w-56" value={extras.tabelaPrecoId} onChange={event => void applyTable(event.target.value)} onBlur={() => setPickingTable(false)}>
            <option value="">Sem tabela (preço do cadastro)</option>{tables.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}</select>
        : <button type="button" className="inline-flex items-center gap-1.5 rounded-md bg-[#1f6feb] px-3 py-1.5 font-medium text-white" onClick={() => setPickingTable(true)}><Tag className="size-4" />{extras.tabelaPrecoId ? 'Trocar tabela de preços' : 'Aplicar tabela de preços à venda'}</button>}
    </div>}>
      <div className="overflow-x-auto"><table className="erp-items-table min-w-[960px]">
        <thead><tr><th className="w-[130px]">Tipo</th><th>Produtos/Serviços <span className="text-rose-600">*</span></th><th>Detalhes do item</th><th className="w-[110px]">Quantidade <span className="text-rose-600">*</span></th>
          <th className="w-[150px]">Valor unitário <span className="text-rose-600">*</span></th><th className="w-[120px]">Desconto</th><th className="w-[130px] text-right">Total</th><th className="w-10" /></tr></thead>
        <tbody>{items.map(item => {
          const catalog = item.tipo === 'produto' ? catalogs.products : catalogs.services;
          let itemTotal = 0;
          try { if (money(item.quantidade) > 0) itemTotal = lineTotal(item.quantidade, item.valorUnitario, item.desconto || 0) } catch { /* validado ao salvar */ }
          return <tr key={item.rowId}>
            <td><select className="erp-field" value={item.tipo} onChange={event => updateItem(item.rowId, { ...newItem(), rowId: item.rowId, tipo: event.target.value as 'produto' | 'servico' })}><option value="produto">Produto</option><option value="servico">Serviço</option></select></td>
            <td><ErpAsyncCatalogSelect type={item.tipo} creatable value={item.itemId} placeholder="Selecione ou crie um novo item" selectedLabel={item.nome || catalog.find(option => option.id === item.itemId)?.nome || item.descricao}
              onChange={(value, record) => {
                setCatalogs(current => { const key = item.tipo === 'produto' ? 'products' : 'services'; return { ...current, [key]: [record as Option, ...current[key].filter(option => option.id !== record.id)] } });
                selectCatalogItem(item.rowId, value, record);
                if (table) setItems(current => current.map(row => { if (row.rowId !== item.rowId) return row; const price = tablePriceFor(row, table); return price == null ? row : { ...row, valorUnitario: price.toFixed(2), precoTabela: true } }));
              }} /></td>
            <td><input className="erp-field" maxLength={300} placeholder="Opcional" value={item.detalhes || ''} onChange={event => updateItem(item.rowId, { detalhes: event.target.value })} /></td>
            <td><DecimalInput aria-label="Quantidade" className="erp-field text-right" value={item.quantidade} onValue={quantidade => {
              const next = { ...item, quantidade }; const price = table ? tablePriceFor(next, table) : null;
              updateItem(item.rowId, price == null ? { quantidade } : { quantidade, valorUnitario: price.toFixed(2), precoTabela: true });
            }} /></td>
            <td><div className="erp-field-money"><span title={item.precoTabela ? 'Preço da tabela aplicada' : undefined}>{item.precoTabela ? <Tag className="size-3.5 text-[#1f6feb]" /> : 'R$'}</span>
              <DecimalInput aria-label="Valor unitário" className="erp-field text-right" value={item.valorUnitario} onValue={value => updateItem(item.rowId, { valorUnitario: value, precoTabela: false })} /></div></td>
            <td><DecimalInput aria-label="Desconto do item" className="erp-field text-right" value={item.desconto} onValue={value => updateItem(item.rowId, { desconto: value })} /></td>
            <td className="pt-4 text-right font-medium tabular-nums">{currency(itemTotal)}</td>
            <td><button type="button" aria-label="Remover item" disabled={items.length === 1} className="mt-2.5 text-[#5f6670] disabled:opacity-30" onClick={() => setItems(current => current.filter(row => row.rowId !== item.rowId))}><Trash2 className="size-4" /></button></td>
          </tr>
        })}</tbody>
      </table></div>
      <button type="button" className="mt-3 inline-flex items-center gap-1 text-[14px] font-medium text-[#1f6feb]" onClick={() => setItems(current => [...current, { ...newItem(), tipo: current[current.length - 1]?.tipo || itemType }])}><Plus className="size-4" />Adicionar item</button>
    </ErpFormSection>

    <ErpFormSection title="Valor">
      <div className="mb-4 flex flex-wrap items-end gap-6">
        <ErpFormField label="Desconto"><div className="flex gap-2"><ErpFormSegmented ariaLabel="Tipo de desconto" value={discountType} options={[['valor', 'R$'], ['percentual', '%']]} onChange={setDiscountType} />
          <DecimalInput aria-label="Desconto da venda" className="erp-field w-36 text-right" value={discount} onValue={setDiscount} /></div></ErpFormField>
        {hasProducts || money(freight) ? <ErpFormField label="Frete"><div className="erp-field-money w-40"><span>R$</span><DecimalInput aria-label="Frete" className="erp-field text-right" value={freight} onValue={setFreight} /></div></ErpFormField> : null}
      </div>
      <ErpFormTotals title={isQuote ? 'Total do orçamento' : 'Total da venda'} items={[
        { label: 'Itens (R$)', value: currency(subtotal) }, ...(money(freight) ? [{ label: 'Frete (R$)', value: currency(money(freight)) }] : []),
        { label: 'Desconto (R$)', value: currency(appliedDiscount), tone: 'danger' as const }, { label: 'Total líquido (R$)', value: currency(total), tone: 'strong' as const },
      ]} />
    </ErpFormSection>

    {!isQuote ? <ErpFormSection title="Informações de pagamento">
      <div className="grid gap-4 md:grid-cols-[1fr_140px_180px_1fr_auto] md:items-end">
        <ErpFormField label="Forma de pagamento"><select className="erp-field" value={installments[0]?.metodoPagamentoId || ''} onChange={event => setInstallments(current => current.map(row => ({ ...row, metodoPagamentoId: event.target.value })))}>
          <option value="">Selecione</option>{catalogs.paymentMethods.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></ErpFormField>
        <ErpFormField label="Condição de pagamento" required><select className="erp-field" value={installments.length} onChange={event => changeInstallmentCount(Number(event.target.value))}>
          {Array.from({ length: 48 }, (_, i) => <option key={i + 1} value={i + 1}>{i === 0 ? 'À vista' : `${i + 1}x`}</option>)}</select></ErpFormField>
        <ErpFormField label={installments.length > 1 ? '1º vencimento' : 'Vencimento'} required help="As demais parcelas vencem no mesmo dia dos meses seguintes; ajuste em Editar parcelas.">
          <input type="date" className="erp-field" value={installments[0]?.vencimento || ''} onChange={event => {
            const first = event.target.value;
            setInstallments(current => current.map((row, index) => { if (!first) return row; const [y, m, d] = first.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + index, 1, 12)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0, 12)).getUTCDate(); t.setUTCDate(Math.min(d, last)); return { ...row, vencimento: t.toISOString().slice(0, 10) } }));
          }} /></ErpFormField>
        <ErpFormField label="Conta de recebimento"><select className="erp-field" value={installments[0]?.contaFinanceiraId || ''} onChange={event => setInstallments(current => current.map(row => ({ ...row, contaFinanceiraId: event.target.value })))}>
          <option value="">Selecione</option>{catalogs.financialAccounts.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></ErpFormField>
        <button type="button" className="erp-fullform-cancel mb-0" onClick={() => setShowInstallments(value => !value)}>{showInstallments ? 'Ocultar parcelas' : 'Editar parcelas'}</button>
      </div>
      {showInstallments ? <div className="mt-4 overflow-x-auto"><table className="erp-items-table min-w-[760px]">
        <thead><tr><th className="w-20">Parcela</th><th className="w-44">Vencimento</th><th className="w-40">Valor</th><th>Forma de pagamento</th><th>Conta</th></tr></thead>
        <tbody>{installments.map((row, index) => <tr key={row.numero}>
          <td className="pt-4">{row.numero}/{installments.length}</td>
          <td><input type="date" className="erp-field" value={row.vencimento} onChange={event => setInstallments(current => current.map((item, i) => i === index ? { ...item, vencimento: event.target.value } : item))} /></td>
          <td><DecimalInput aria-label={`Valor da parcela ${index + 1}`} className="erp-field text-right" value={row.valor} onValue={value => setInstallments(current => current.map((item, i) => i === index ? { ...item, valor: value } : item))} /></td>
          <td><select className="erp-field" value={row.metodoPagamentoId} onChange={event => setInstallments(current => current.map((item, i) => i === index ? { ...item, metodoPagamentoId: event.target.value } : item))}><option value="">Selecione</option>{catalogs.paymentMethods.map(option => <option key={option.id} value={option.id}>{option.nome}</option>)}</select></td>
          <td><select className="erp-field" value={row.contaFinanceiraId} onChange={event => setInstallments(current => current.map((item, i) => i === index ? { ...item, contaFinanceiraId: event.target.value } : item))}><option value="">Selecione</option>{catalogs.financialAccounts.map(option => <option key={option.id} value={option.id}>{option.nome}</option>)}</select></td>
        </tr>)}</tbody>
      </table><p className="mt-2 text-[12px] text-[#6f757c]">Cada parcela pode ter sua forma de pagamento (ex.: entrada no Pix e o restante no boleto).</p></div> : null}
      <ErpFormGrid cols={2} className="mt-4">
        <ErpFormField label="E-mails de cobrança" hint="Separe vários e-mails por vírgula. Vem do cadastro do cliente."><input className="erp-field" value={billingEmails} onChange={event => setBillingEmails(event.target.value)} placeholder="financeiro@cliente.com" /></ErpFormField>
        <ErpFormField label="WhatsApp de cobrança"><input className="erp-field" value={billingWhatsapp} onChange={event => setBillingWhatsapp(event.target.value)} /></ErpFormField>
      </ErpFormGrid>
    </ErpFormSection> : null}

    {!isQuote ? <ErpFormSection title="Observações de pagamento" collapsible defaultOpen={Boolean(extras.observacoesPagamento)}>
      <ErpFormField label="Observações" hint="Informações sobre o pagamento relevantes para você e o cliente."><textarea className="erp-field" maxLength={2000} value={extras.observacoesPagamento} onChange={event => setExtra('observacoesPagamento', event.target.value)} /></ErpFormField>
    </ErpFormSection> : null}

    {hasProducts && !isQuote ? <ErpFormSection title="Transporte" collapsible defaultOpen={Boolean(extras.transportadoraId || extras.modalidadeFrete)}>
      <ErpFormGrid cols={4}>
        <ErpFormField label="Transportadora"><select className="erp-field" value={extras.transportadoraId} onChange={event => setExtra('transportadoraId', event.target.value)}><option value="">Nenhuma</option>{carriers.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></ErpFormField>
        <ErpFormField label="Modalidade do frete"><select className="erp-field" value={extras.modalidadeFrete} onChange={event => setExtra('modalidadeFrete', event.target.value)}>{FREIGHT_MODES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></ErpFormField>
        <ErpFormField label="Volumes"><input type="number" min="0" step="1" className="erp-field" value={extras.volumes} onChange={event => setExtra('volumes', event.target.value)} /></ErpFormField>
        <ErpFormField label="Peso bruto (kg)"><DecimalInput className="erp-field" value={extras.pesoBruto} onValue={value => setExtra('pesoBruto', value)} /></ErpFormField>
      </ErpFormGrid>
    </ErpFormSection> : null}

    <ErpFormSection title={isQuote ? 'Descrição do orçamento' : 'Observações complementares da nota fiscal'} collapsible defaultOpen={Boolean(notes)}>
      <ErpFormField label={isQuote ? 'Descrição' : 'Observações'} hint={isQuote ? 'Apresentação da empresa e da proposta. Aparece no orçamento enviado ao cliente.' : 'Aparecem na nota fiscal (descrição do serviço ou informações complementares).'}>
        <textarea className="erp-field" maxLength={2000} value={notes} onChange={event => setNotes(event.target.value)} />
      </ErpFormField>
    </ErpFormSection>
  </ErpFullForm>;
}
