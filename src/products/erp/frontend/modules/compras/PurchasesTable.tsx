"use client";

import { Loader2 } from "lucide-react";

import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { ErpPagination } from "@/products/erp/frontend/components/ErpPagination";
import { ErpEmptyState, ErpRowActions } from "@/products/erp/frontend/components/ErpListControls";
import { ErpStatusBadge } from "@/products/erp/frontend/components/ErpWorkspaceChrome";
import { formatErpValue } from "@/products/erp/frontend/services/erpProfessionalClient";

import type { Dispatch, SetStateAction } from 'react';
import { PurchaseRecord, formatCurrency, movementLabel } from './purchaseWorkspaceModel';

// Tabela de compras: Nº do pedido, data, previsão, nota, fornecedor, tipo, valor, movimento e "Ações" por linha.
export function PurchasesTable({ canManage, canReturn, records, page, setPage, totalRecords, loading, returnPurchase, runAction, openDetails, openReceive, openEdit, openReturnInvoice }: {
  canManage: boolean;
  canReturn: boolean;
  records: PurchaseRecord[];
  page: number;
  setPage: Dispatch<SetStateAction<number>>;
  totalRecords: number;
  loading: boolean;
  returnPurchase: (record: PurchaseRecord) => Promise<void>;
  runAction: (record: PurchaseRecord, action: "confirmar" | "cancelar", somenteRestante?: boolean) => Promise<void>;
  openDetails: (record: PurchaseRecord) => Promise<void>;
  openReceive: (record: PurchaseRecord) => Promise<void>;
  openEdit: (record: PurchaseRecord) => Promise<void>;
  openReturnInvoice?: (record: PurchaseRecord, parcial?: number) => void;
}) {
  return (
      <div className="min-h-[300px] min-w-0 flex-1 overflow-x-auto">
        <Table className="erp-workspace-table min-w-[1180px] border-b border-[#e7e7e4]">
          <TableHeader>
            <TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
              <TableHead>Nº do pedido</TableHead>
              <TableHead>Compra</TableHead>
              <TableHead>Previsão</TableHead>
              <TableHead>Nº da NF</TableHead>
              <TableHead className="erp-table-identity-heading">Fornecedor</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead className="text-right">Valor (R$)</TableHead>
              <TableHead>Tipo de movimento</TableHead>
              <TableHead>Financeiro</TableHead>
              <TableHead className="w-28" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={10} className="h-32 text-center text-gray-500"><Loader2 className="mx-auto mb-2 size-5 animate-spin" />Carregando</TableCell></TableRow>
            ) : records.length === 0 ? (
              <TableRow><TableCell colSpan={10}><ErpEmptyState /></TableCell></TableRow>
            ) : (
              records.map((record) => (
                <TableRow key={record.id}>
                  <TableCell><button type="button" className="font-medium text-[#245ea6] hover:underline" onClick={() => void openDetails(record)}>{record.numero}</button></TableCell>
                  <TableCell className="whitespace-nowrap">{formatErpValue(record.data)}</TableCell>
                  <TableCell className="whitespace-nowrap">{record.entrega ? formatErpValue(record.entrega) : "—"}</TableCell>
                  <TableCell>{record.nota_fiscal || "—"}</TableCell>
                  <TableCell><p className="font-medium text-[#252525]">{record.fornecedor}</p><p className="mt-0.5 text-[12px] text-[#7a7a7a]">{record.descricao}{record.categoria ? ` · ${record.categoria}` : ''}</p></TableCell>
                  <TableCell>{record.tipo_compra === 'servico' ? 'Serviço' : 'Produto'}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatCurrency(record.total)}</TableCell>
                  <TableCell><ErpStatusBadge status={record.tipo_movimento} label={record.devolvida ? 'Devolvida ao fornecedor' : record.devolucoes_parciais ? 'Devolvida em parte' : movementLabel(record.tipo_movimento)} /></TableCell>
                  <TableCell>{record.financeiro}</TableCell>
                  <TableCell className="text-right">
                    <ErpRowActions items={[
                      { label: "Ver detalhes", onClick: () => void openDetails(record) },
                      canManage && (record.tipo_movimento === "cotacao" || ["pedido_compra", "pedido_recorrente"].includes(record.tipo_movimento) && record.status === "confirmada") && { label: "Editar", onClick: () => void openEdit(record) },
                      canManage && !["compra", "cancelada"].includes(record.tipo_movimento) && { label: "Confirmar compra", onClick: () => void runAction(record, "confirmar") },
                      canManage && record.tipo_movimento === "compra" && ["confirmada", "parcialmente_recebida"].includes(record.status) && { label: "Registrar recebimento", onClick: () => void openReceive(record) },
                      canManage && canReturn && record.tipo_movimento === 'compra' && ['recebida', 'parcialmente_recebida'].includes(record.status) && record.tipo_compra === 'produto' && { label: "Devolver ao fornecedor", onClick: () => void returnPurchase(record) },
                      record.devolvida && openReturnInvoice && { label: "NF-e de devolução", onClick: () => openReturnInvoice(record) },
                      ...Array.from({ length: openReturnInvoice ? record.devolucoes_parciais : 0 }, (_, i) => ({ label: `NF-e da ${i + 1}ª devolução parcial`, onClick: () => openReturnInvoice?.(record, i + 1) })),
                      canManage && record.status === 'parcialmente_recebida' && { label: "Cancelar o que falta receber", destructive: true, onClick: () => void runAction(record, "cancelar", true) },
                      canManage && record.tipo_movimento !== "cancelada" && record.status !== 'parcialmente_recebida' && { label: "Cancelar", destructive: true, onClick: () => void runAction(record, "cancelar") },
                    ]} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={50} total={totalRecords} onPageChange={setPage} /></div>
      </div>
  );
}
