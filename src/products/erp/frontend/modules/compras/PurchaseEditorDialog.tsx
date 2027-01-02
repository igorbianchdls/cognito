"use client";

import { ErpFormField, ErpFormGrid, ErpFormSection, ErpFormSegmented, ErpFormToggle, ErpFormTotals, ErpFullForm, ErpMoneyInput } from '@/products/erp/frontend/components/ErpFullForm';
import { Plus, Trash2 } from "lucide-react";

import { ErpAsyncCatalogSelect } from "@/products/erp/frontend/components/ErpAsyncCatalogSelect";

import { FieldInput, FieldSelect } from '@/products/erp/frontend/components/ErpFormFields';
import type { Dispatch, SetStateAction } from 'react';
import { CatalogItem, PurchaseCatalogs, formatCurrency, lineAmount, newItem } from './purchaseWorkspaceModel';
import type { PurchaseForm } from './usePurchaseForm';

// Dialog to create or edit a purchase.
export function PurchaseEditorDialog({ catalogs, setCatalogs, editorOpen, setEditorOpen, editingPurchase, saving, savePurchase, itemCatalog, form, error, attachment, setAttachment, reference, setReference }: {
  catalogs: PurchaseCatalogs;
  setCatalogs: Dispatch<SetStateAction<PurchaseCatalogs>>;
  editorOpen: boolean;
  setEditorOpen: Dispatch<SetStateAction<boolean>>;
  editingPurchase: { id: string; version: number; } | null;
  saving: boolean;
  savePurchase: (again?: boolean) => Promise<void>;
  error?: string | null;
  attachment: File | null;
  reference: string;
  setReference: (value: string) => void;
  setAttachment: (file: File | null) => void;
  itemCatalog: CatalogItem[];
  form: PurchaseForm;
}) {
  const { tipoCompra, setTipoCompra, tipoMovimento, setTipoMovimento, fornecedorId, setFornecedorId, numero, setNumero, dataCompra, setDataCompra, dataCompetencia, setDataCompetencia, dataEntrega, setDataEntrega, categoriaId, setCategoriaId, centroCustoId, setCentroCustoId, naturezaId, setNaturezaId, geraFinanceiro, setGeraFinanceiro, contaFinanceiraId, setContaFinanceiraId, metodoPagamentoId, setMetodoPagamentoId, items, setItems, desconto, setDesconto, frete, setFrete, seguro, setSeguro, outrasDespesas, setOutrasDespesas, impostosRetidos, setImpostosRetidos, installments, setInstallments, observacoes, setObservacoes, subtotal, total, changeInstallmentCount, selectItem } = form;
  // A coluna Unidade só aparece quando algum produto escolhido tem conversão cadastrada (caixa, fardo).
  const unitsOf = (itemId: string) => tipoCompra === "produto" ? itemCatalog.find((catalogItem) => catalogItem.id === itemId)?.unidades_compra ?? [] : [];
  const hasUnits = items.some((item) => unitsOf(item.itemId).length > 0);
  return (
      <ErpFullForm open={editorOpen} onOpenChange={setEditorOpen} title={editingPurchase ? (tipoMovimento.includes("pedido") ? "Editar pedido de compra" : "Editar cotação") : tipoMovimento === 'cotacao' ? 'Nova cotação de compra' : tipoMovimento.includes('pedido') ? 'Novo pedido de compra' : 'Nova compra'}
        number={numero || null} saving={saving} error={error} onSubmit={() => savePurchase(false)} saveLabel={editingPurchase ? 'Salvar alterações' : 'Salvar'}
        saveMenu={editingPurchase ? [] : [{ label: 'Salvar e criar outra', onSelect: () => void savePurchase(true) }]}
        subtitle={tipoMovimento === "compra" ? "Gera despesa efetiva" : tipoMovimento.includes("pedido") ? "Gera previsão financeira" : "Sem impacto financeiro"}>
        <ErpFormSection title="Informações da compra">
          <ErpFormGrid>
            <ErpFormField label="Tipo de compra"><ErpFormSegmented ariaLabel="Tipo de compra" value={tipoCompra} options={[['produto', 'Produtos'], ['servico', 'Serviços']]}
              onChange={kind => { setTipoCompra(kind); setItems([{ ...newItem(), kind }]) }} /></ErpFormField>
                <FieldSelect
                  label="Tipo de movimento"
                  value={tipoMovimento}
                  onChange={setTipoMovimento}
                  options={[
                    ["cotacao", "Cotação de compra"],
                    ["pedido_recorrente", "Pedido recorrente"],
                    ["pedido_compra", "Pedido de compra"],
                    ["compra", "Compra"],
                  ].filter(([id]) => !editingPurchase || id === tipoMovimento)}
                />
            <ErpFormField label="Fornecedor" required span={2}>
              <ErpAsyncCatalogSelect
                creatable
                type="fornecedor"
                value={fornecedorId}
                onChange={(value, record) => {
                  setFornecedorId(value);
                  setCatalogs((current) => ({ ...current, suppliers: [record as CatalogItem, ...current.suppliers.filter((item) => item.id !== record.id)] }));
                }}
                selectedLabel={catalogs.suppliers.find((item) => item.id === fornecedorId)?.nome}
              />
            </ErpFormField>
                <FieldInput
                  label="Número do pedido"
                  value={numero}
                  onChange={setNumero}
                  placeholder="Automático"
                />
                <FieldInput
                  label="Código de referência"
                  value={reference}
                  onChange={setReference}
                  placeholder="Nº da nota ou documento do fornecedor"
                />
                <FieldInput
                  label="Data da compra"
                  value={dataCompra}
                  onChange={setDataCompra}
                  type="date"
                />
                <FieldInput
                  label="Competência"
                  value={dataCompetencia}
                  onChange={setDataCompetencia}
                  type="date"
                />
                <FieldInput
                  label="Entrega prevista"
                  value={dataEntrega}
                  onChange={setDataEntrega}
                  type="date"
                />
                <FieldSelect
                  label="Natureza da operação"
                  value={naturezaId}
                  onChange={setNaturezaId}
                  options={catalogs.operationNatures.map((item) => [
                    item.id,
                    item.nome,
                  ])}
                />
                <FieldSelect
                  label="Categoria financeira"
                  value={categoriaId}
                  onChange={setCategoriaId}
                  options={catalogs.categories.map((item) => [
                    item.id,
                    item.nome,
                  ])}
                />
                <FieldSelect
                  label="Centro de custo"
                  value={centroCustoId}
                  onChange={setCentroCustoId}
                  options={catalogs.costCenters.map((item) => [
                    item.id,
                    item.nome,
                  ])}
                />
          </ErpFormGrid>
        </ErpFormSection>

        <ErpFormSection title="Itens da compra">
          <div className="overflow-x-auto"><table className="erp-items-table min-w-[960px]">
            <thead><tr><th>{tipoCompra === "servico" ? "Serviço" : "Produto"} <span className="text-rose-600">*</span></th><th>Detalhes do item</th><th className="w-[110px]">Quantidade <span className="text-rose-600">*</span></th>{hasUnits ? <th className="w-[90px]">Unidade</th> : null}
              <th className="w-[150px]">Valor unitário <span className="text-rose-600">*</span></th><th className="w-[120px]">Desconto (%)</th><th className="w-[130px] text-right">Total</th><th className="w-10" /></tr></thead>
            <tbody>{items.map((item) => {
              const updateRow = (patch: Partial<typeof item>) => setItems((current) => current.map((row) => row.rowId === item.rowId ? { ...row, ...patch } : row));
              return <tr key={item.rowId}>
                <td><ErpAsyncCatalogSelect
                  creatable
                  type={tipoCompra}
                  value={item.itemId}
                  selectedLabel={itemCatalog.find((catalogItem) => catalogItem.id === item.itemId)?.nome}
                  onChange={(value, record) => {
                    setCatalogs((current) => {
                      const key = tipoCompra === "produto" ? "products" : "services";
                      return { ...current, [key]: [record as CatalogItem, ...current[key].filter((catalogItem) => catalogItem.id !== record.id)] };
                    });
                    selectItem(item.rowId, value, record);
                  }}
                /></td>
                <td><input className="erp-field" value={item.detalhes} placeholder="Opcional" onChange={(event) => updateRow({ detalhes: event.target.value })} /></td>
                <td><ErpMoneyInput aria-label="Quantidade" className="erp-field text-right" value={item.quantidade} onValue={(quantidade) => updateRow({ quantidade })} /></td>
                {hasUnits ? <td>{unitsOf(item.itemId).length ? <select aria-label="Unidade" className="erp-field" value={item.unidade} onChange={(event) => updateRow({ unidade: event.target.value })}>
                  {[...new Set([item.unidade, itemCatalog.find((catalogItem) => catalogItem.id === item.itemId)?.unidade || "UN", ...unitsOf(item.itemId)])].map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                </select> : <span className="block pt-2.5 text-sm text-gray-600">{item.itemId ? item.unidade : ""}</span>}</td> : null}
                <td><div className="erp-field-money"><span>R$</span><ErpMoneyInput aria-label="Valor unitário" className="erp-field text-right" value={item.valorUnitario} onValue={(valorUnitario) => updateRow({ valorUnitario })} /></div></td>
                <td><ErpMoneyInput aria-label="Desconto (%)" className="erp-field text-right" value={item.percentualDesconto} onValue={(percentualDesconto) => updateRow({ percentualDesconto })} /></td>
                <td className="pt-4 text-right font-medium tabular-nums">{formatCurrency(lineAmount(item))}</td>
                <td><button type="button" aria-label="Remover linha" title="Remover linha" disabled={items.length === 1} className="mt-2.5 text-[#5f6670] disabled:opacity-30" onClick={() => setItems((current) => current.filter((row) => row.rowId !== item.rowId))}><Trash2 className="size-4" /></button></td>
              </tr>;
            })}</tbody>
          </table></div>
          <button type="button" className="mt-3 inline-flex items-center gap-1 text-[14px] font-medium text-[#1f6feb]" onClick={() => setItems((current) => [...current, { ...newItem(), kind: tipoCompra }])}><Plus className="size-4" />Adicionar item</button>
        </ErpFormSection>

        <ErpFormSection title="Valor">
          <div className="mb-4 grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <FieldInput label="Desconto" value={desconto} onChange={setDesconto} type="money" />
            <FieldInput label="Frete" value={frete} onChange={setFrete} type="money" />
            <FieldInput label="Seguro" value={seguro} onChange={setSeguro} type="money" />
            <FieldInput label="Outras despesas" value={outrasDespesas} onChange={setOutrasDespesas} type="money" />
            <FieldInput label="Impostos retidos" value={impostosRetidos} onChange={setImpostosRetidos} type="money" />
          </div>
          <ErpFormTotals title="Total da compra" items={[
            { label: 'Itens (R$)', value: formatCurrency(subtotal) }, { label: 'Total líquido (R$)', value: formatCurrency(total), tone: 'strong' },
          ]} />
        </ErpFormSection>

        <ErpFormSection title="Informações de pagamento" aside={<ErpFormToggle label="Gerar financeiro" checked={geraFinanceiro} onChange={setGeraFinanceiro} />}>
          {geraFinanceiro && total > 0 ? <>
            <ErpFormGrid cols={3}>
                    <FieldSelect
                      label="Forma de pagamento"
                      value={metodoPagamentoId}
                      onChange={setMetodoPagamentoId}
                      options={catalogs.paymentMethods.map((item) => [
                        item.id,
                        item.nome,
                      ])}
                    />
                    <FieldSelect
                      label="Conta de pagamento"
                      value={contaFinanceiraId}
                      onChange={setContaFinanceiraId}
                      options={catalogs.financialAccounts.map((item) => [
                        item.id,
                        item.nome,
                      ])}
                    />
              <ErpFormField label="Quantidade de parcelas"><input type="number" min="1" max="48" className="erp-field" value={installments.length} onChange={(event) => changeInstallmentCount(Number(event.target.value))} /></ErpFormField>
            </ErpFormGrid>
            <div className="mt-4 overflow-x-auto"><table className="erp-items-table min-w-[640px]">
              <thead><tr><th className="w-20">Parcela</th><th className="w-44">Vencimento</th><th className="w-40">Valor</th><th>Observações da parcela</th></tr></thead>
              <tbody>{installments.map((installment, index) => {
                const updateRow = (patch: Partial<typeof installment>) => setInstallments((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
                return <tr key={installment.numero}>
                  <td className="pt-4">{installment.numero}/{installments.length}</td>
                  <td><input type="date" aria-label={`Vencimento da parcela ${index + 1}`} className="erp-field" value={installment.vencimento} onChange={(event) => updateRow({ vencimento: event.target.value })} /></td>
                  <td><ErpMoneyInput aria-label={`Valor da parcela ${index + 1}`} className="erp-field text-right" value={installment.valor} onValue={(valor) => updateRow({ valor })} /></td>
                  <td><input aria-label={`Observações da parcela ${index + 1}`} className="erp-field" value={installment.observacoes} placeholder="Opcional" onChange={(event) => updateRow({ observacoes: event.target.value })} /></td>
                </tr>;
              })}</tbody>
            </table></div>
          </> : <p className="text-[14px] text-[#5f6670]">{geraFinanceiro ? 'As parcelas aparecem aqui depois que você adicionar os itens com valor.' : 'Esta compra não criará lançamento financeiro.'}</p>}
        </ErpFormSection>
        <ErpFormSection title="Observações">
          <ErpFormField label="Observações complementares"><textarea className="erp-field min-h-24" value={observacoes} onChange={(event) => setObservacoes(event.target.value)} /></ErpFormField>
        </ErpFormSection>
        <ErpFormSection title="Anexo" collapsible defaultOpen={false}>
          <ErpFormField label="Arquivo" hint="Imagem ou PDF (nota, pedido, orçamento do fornecedor). Enviado ao salvar."><input type="file" accept="image/*,application/pdf" onChange={event => setAttachment(event.target.files?.[0] ?? null)} />{attachment ? <span className="text-[13px]">{attachment.name}</span> : null}</ErpFormField>
        </ErpFormSection>
      </ErpFullForm>
  );
}
