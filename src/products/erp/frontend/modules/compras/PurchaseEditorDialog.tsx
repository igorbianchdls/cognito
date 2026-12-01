"use client";


import { ErpFormField, ErpFormSection, ErpFullForm } from '@/products/erp/frontend/components/ErpFullForm';
import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ErpAsyncCatalogSelect } from "@/products/erp/frontend/components/ErpAsyncCatalogSelect";

import { FieldInput, FieldSelect } from '@/products/erp/frontend/components/ErpFormFields';
import type { Dispatch, SetStateAction } from 'react';
import { CatalogItem, PurchaseCatalogs, formatCurrency, newItem } from './purchaseWorkspaceModel';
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
  const { tipoCompra, setTipoCompra, tipoMovimento, setTipoMovimento, fornecedorId, setFornecedorId, numero, setNumero, dataCompra, setDataCompra, dataCompetencia, setDataCompetencia, dataEntrega, setDataEntrega, categoriaId, setCategoriaId, centroCustoId, setCentroCustoId, naturezaId, setNaturezaId, geraFinanceiro, setGeraFinanceiro, contaFinanceiraId, setContaFinanceiraId, metodoPagamentoId, setMetodoPagamentoId, items, setItems, desconto, setDesconto, frete, setFrete, seguro, setSeguro, outrasDespesas, setOutrasDespesas, impostosRetidos, setImpostosRetidos, installments, setInstallments, observacoes, setObservacoes, total, changeInstallmentCount, selectItem } = form;
  return (
      <ErpFullForm open={editorOpen} onOpenChange={setEditorOpen} title={editingPurchase ? "Editar cotação" : tipoMovimento === 'cotacao' ? 'Nova cotação de compra' : tipoMovimento.includes('pedido') ? 'Novo pedido de compra' : 'Nova compra'}
        number={numero || null} saving={saving} error={error} onSubmit={() => savePurchase(false)} saveLabel={editingPurchase ? 'Salvar alterações' : 'Salvar'}
        saveMenu={editingPurchase ? [] : [{ label: 'Salvar e criar outra', onSelect: () => void savePurchase(true) }]}
        subtitle={tipoMovimento === "compra" ? "Gera despesa efetiva" : tipoMovimento.includes("pedido") ? "Gera previsão financeira" : "Sem impacto financeiro"}>
            <section className="grid gap-4 rounded-md bg-white px-4 py-4 shadow-[0_0_0_1px_#e6e9ee] md:px-5">
              <h2 className="border-b border-[#e6e9ee] pb-3 text-[17px] font-semibold text-[#1f2328]">Informações da compra</h2>
              <div className="grid gap-4 md:grid-cols-4">
                <div className="grid gap-2">
                  <Label>Tipo de compra</Label>
                  <div className="flex h-10 overflow-hidden rounded-md border">
                    <button
                      className={`flex-1 text-sm ${tipoCompra === "produto" ? "bg-gray-950 text-white" : "bg-white"}`}
                      onClick={() => {
                        setTipoCompra("produto");
                        setItems([newItem()]);
                      }}
                    >
                      Produtos
                    </button>
                    <button
                      className={`flex-1 text-sm ${tipoCompra === "servico" ? "bg-gray-950 text-white" : "bg-white"}`}
                      onClick={() => {
                        setTipoCompra("servico");
                        setItems([{ ...newItem(), kind: "servico" }]);
                      }}
                    >
                      Servicos
                    </button>
                  </div>
                </div>
                <FieldSelect
                  label="Tipo de movimento"
                  value={tipoMovimento}
                  onChange={setTipoMovimento}
                  options={[
                    ["cotacao", "Cotacao de compra"],
                    ["pedido_recorrente", "Pedido recorrente"],
                    ["pedido_compra", "Pedido de compra"],
                    ["compra", "Compra"],
                  ]}
                />
                <ErpAsyncCatalogSelect
                  label="Fornecedor *"
                  creatable
                  type="fornecedor"
                  value={fornecedorId}
                  onChange={(value, record) => {
                    setFornecedorId(value);
                    setCatalogs((current) => ({ ...current, suppliers: [record as CatalogItem, ...current.suppliers.filter((item) => item.id !== record.id)] }));
                  }}
                  selectedLabel={catalogs.suppliers.find((item) => item.id === fornecedorId)?.nome}
                />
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
              </div>
            </section>

            <section className="grid gap-4 rounded-md bg-white px-4 py-4 shadow-[0_0_0_1px_#e6e9ee] md:px-5">
              <div className="flex items-center justify-between">
                <h2 className="border-b border-[#e6e9ee] pb-3 text-[17px] font-semibold text-[#1f2328]">Itens da compra</h2>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setItems((current) => [
                      ...current,
                      { ...newItem(), kind: tipoCompra },
                    ])
                  }
                >
                  <Plus className="size-4" />
                  Adicionar linha
                </Button>
              </div>
              <div className="grid gap-2">
                {items.map((item) => (
                  <div
                    key={item.rowId}
                    className="grid gap-2 rounded-md bg-gray-50 p-3 lg:grid-cols-[2fr_1.2fr_90px_110px_110px_40px]"
                  >
                    <ErpAsyncCatalogSelect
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
                    />
                    <Input
                      value={item.detalhes}
                      placeholder="Detalhes do item"
                      onChange={(event) =>
                        setItems((current) =>
                          current.map((row) =>
                            row.rowId === item.rowId
                              ? { ...row, detalhes: event.target.value }
                              : row,
                          ),
                        )
                      }
                    />
                    <Input
                      value={item.quantidade}
                      type="number"
                      min="0.0001"
                      step="0.0001"
                      title="Quantidade"
                      onChange={(event) =>
                        setItems((current) =>
                          current.map((row) =>
                            row.rowId === item.rowId
                              ? { ...row, quantidade: event.target.value }
                              : row,
                          ),
                        )
                      }
                    />
                    <Input
                      value={item.valorUnitario}
                      type="number"
                      min="0"
                      step="0.01"
                      title="Valor unitário"
                      onChange={(event) =>
                        setItems((current) =>
                          current.map((row) =>
                            row.rowId === item.rowId
                              ? { ...row, valorUnitario: event.target.value }
                              : row,
                          ),
                        )
                      }
                    />
                    <Input
                      value={item.percentualDesconto}
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      title="Desconto percentual"
                      onChange={(event) =>
                        setItems((current) =>
                          current.map((row) =>
                            row.rowId === item.rowId
                              ? {
                                  ...row,
                                  percentualDesconto: event.target.value,
                                }
                              : row,
                          ),
                        )
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      title="Remover linha"
                      disabled={items.length === 1}
                      onClick={() =>
                        setItems((current) =>
                          current.filter((row) => row.rowId !== item.rowId),
                        )
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
              </div>
              <div className="grid gap-3 md:grid-cols-6">
                <FieldInput
                  label="Desconto"
                  value={desconto}
                  onChange={setDesconto}
                  type="number"
                />
                <FieldInput
                  label="Frete"
                  value={frete}
                  onChange={setFrete}
                  type="number"
                />
                <FieldInput
                  label="Seguro"
                  value={seguro}
                  onChange={setSeguro}
                  type="number"
                />
                <FieldInput
                  label="Outras despesas"
                  value={outrasDespesas}
                  onChange={setOutrasDespesas}
                  type="number"
                />
                <FieldInput
                  label="Impostos retidos"
                  value={impostosRetidos}
                  onChange={setImpostosRetidos}
                  type="number"
                />
                <div className="grid content-end">
                  <p className="text-xs text-gray-500">Total da compra</p>
                  <p className="mt-1 text-xl font-semibold">
                    {formatCurrency(total)}
                  </p>
                </div>
              </div>
            </section>

            <section className="grid gap-4 rounded-md bg-white px-4 py-4 shadow-[0_0_0_1px_#e6e9ee] md:px-5">
              <div className="flex items-center justify-between">
                <h2 className="border-b border-[#e6e9ee] pb-3 text-[17px] font-semibold text-[#1f2328]">
                  Informações de pagamento
                </h2>
                <div className="flex items-center gap-2">
                  <Label htmlFor="gera-financeiro">Gerar financeiro</Label>
                  <Switch
                    id="gera-financeiro"
                    checked={geraFinanceiro}
                    onCheckedChange={setGeraFinanceiro}
                  />
                </div>
              </div>
              {geraFinanceiro && total > 0 ? (
                <>
                  <div className="grid gap-4 md:grid-cols-3">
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
                    <div className="grid gap-2">
                      <Label>Quantidade de parcelas</Label>
                      <Input
                        type="number"
                        min="1"
                        max="48"
                        value={installments.length}
                        onChange={(event) =>
                          changeInstallmentCount(Number(event.target.value))
                        }
                      />
                    </div>
                  </div>
                  <div className="grid gap-2">
                    {installments.map((installment, index) => (
                      <div
                        key={installment.numero}
                        className="grid gap-2 md:grid-cols-[90px_180px_180px_1fr]"
                      >
                        <Input
                          value={`${installment.numero}/${installments.length}`}
                          disabled
                        />
                        <Input
                          type="date"
                          value={installment.vencimento}
                          onChange={(event) =>
                            setInstallments((current) =>
                              current.map((row, rowIndex) =>
                                rowIndex === index
                                  ? { ...row, vencimento: event.target.value }
                                  : row,
                              ),
                            )
                          }
                        />
                        <Input
                          type="number"
                          step="0.01"
                          value={installment.valor}
                          onChange={(event) =>
                            setInstallments((current) =>
                              current.map((row, rowIndex) =>
                                rowIndex === index
                                  ? { ...row, valor: event.target.value }
                                  : row,
                              ),
                            )
                          }
                        />
                        <Input
                          value={installment.observacoes}
                          placeholder="Observações da parcela"
                          onChange={(event) =>
                            setInstallments((current) =>
                              current.map((row, rowIndex) =>
                                rowIndex === index
                                  ? { ...row, observacoes: event.target.value }
                                  : row,
                              ),
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-sm text-gray-500">
                  Esta compra não criara lançamento financeiro.
                </p>
              )}
            </section>
            <section className="grid gap-2 rounded-md bg-white px-4 py-4 shadow-[0_0_0_1px_#e6e9ee] md:px-5">
              <Label>Observações complementares</Label>
              <Textarea
                value={observacoes}
                className="min-h-24"
                onChange={(event) => setObservacoes(event.target.value)}
              />
            </section>
        <ErpFormSection title="Anexo" collapsible defaultOpen={false}>
          <ErpFormField label="Arquivo" hint="Imagem ou PDF (nota, pedido, orçamento do fornecedor). Enviado ao salvar."><input type="file" accept="image/*,application/pdf" onChange={event => setAttachment(event.target.files?.[0] ?? null)} />{attachment ? <span className="text-[13px]">{attachment.name}</span> : null}</ErpFormField>
        </ErpFormSection>
      </ErpFullForm>
  );
}
