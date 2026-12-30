"use client";

import { FileCheck2, Loader2 } from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErpPagination } from "@/products/erp/frontend/components/ErpPagination";
import { ErpRecordIdentity } from '@/products/erp/frontend/components/ErpRecordIdentity';
import { ErpEmptyState, ErpRowActions } from "@/products/erp/frontend/components/ErpListControls";
import { ErpStatusBadge } from "@/products/erp/frontend/components/ErpWorkspaceChrome";
import { formatErpValue } from "@/products/erp/frontend/services/erpProfessionalClient";
import { contractLabel, type SaleNote } from '@/products/erp/shared/saleNotes';

import { SaleNoteCell } from './SaleNoteCell';
import { isQuote, pendingDelivery, saleActions, type SaleHandlers } from './saleActions';
import { SaleRecord, currency } from './salesWorkspaceModel';

/** Situação da venda numa etiqueta só; a gerada por contrato mostra a parcela dele ("Contrato 2 de 12"). */
export function SaleStatus({ record }: { record: SaleRecord }) {
  if (isQuote(record)) return <ErpStatusBadge pill status={record.status === 'cancelada' ? record.status : record.situacao} />;
  if (record.contrato && record.status !== 'cancelada') return <ErpStatusBadge pill status={record.status} tone="warning" label={contractLabel(record.contrato)} />;
  return <ErpStatusBadge pill status={record.status} />;
}

const origin = (record: SaleRecord) => record.origem === 'pdv' ? 'Frente de caixa' : record.origem === 'ecommerce' ? 'Loja virtual' : null;

// Vendas e orçamentos na mesma tabela; as ações de cada linha ("Ações ▾") ficam em saleActions.ts.
export function SalesTable({ records, loading, showSaleColumns, canManage, page, totalRecords, setPage, selectedIds, setSelectedIds, handlers, onEmailNote }: {
  records: SaleRecord[]; loading: boolean; showSaleColumns: boolean; canManage: boolean; page: number; totalRecords: number;
  setPage: (page: number) => void;
  selectedIds: Set<string>; setSelectedIds: (ids: Set<string>) => void;
  handlers: SaleHandlers;
  onEmailNote: (record: SaleRecord, note: SaleNote) => void;
}) {
  const columns = showSaleColumns ? 9 : 8;
  const allSelected = records.length > 0 && records.every(record => selectedIds.has(record.id));
  return (
    <div className="min-h-[300px] min-w-0 flex-1 overflow-x-auto">
      <Table className="erp-workspace-table erp-sales-table min-w-[1040px] border-b border-[#e7e7e4]">
        <TableHeader>
          <TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
            <TableHead className="w-12 px-4"><Checkbox checked={allSelected} onCheckedChange={checked => setSelectedIds(checked ? new Set(records.map(record => record.id)) : new Set())} aria-label="Selecionar todos desta página" /></TableHead>
            <TableHead>{showSaleColumns ? "Data da venda" : "Data"}</TableHead>
            <TableHead>Número</TableHead>
            <TableHead className="erp-table-identity-heading erp-col-text w-[24%]">Descrição</TableHead>
            <TableHead className="erp-col-text w-[16%]">Cliente</TableHead>
            <TableHead className="text-right">Valor (R$)</TableHead>
            <TableHead className="w-40">Situação</TableHead>
            {showSaleColumns ? <TableHead className="w-36">Nota fiscal</TableHead> : null}
            <TableHead className="erp-col-actions w-32" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow><TableCell colSpan={columns} className="h-32 text-center text-gray-500"><Loader2 className="mx-auto mb-2 size-5 animate-spin" />Carregando</TableCell></TableRow>
          ) : records.length === 0 ? (
            <TableRow><TableCell colSpan={columns}><ErpEmptyState /></TableCell></TableRow>
          ) : records.map((record) => {
            const checked = selectedIds.has(record.id), from = origin(record);
            return (
              <TableRow key={record.id} data-state={checked ? 'selected' : undefined}>
                <TableCell className="px-4"><Checkbox checked={checked} onCheckedChange={next => { const copy = new Set(selectedIds); if (next) copy.add(record.id); else copy.delete(record.id); setSelectedIds(copy) }} aria-label={`Selecionar ${record.numero}`} /></TableCell>
                <TableCell className="whitespace-nowrap">{formatErpValue(record.data)}{isQuote(record) && record.validade ? <p className="mt-0.5 text-[12px] text-[#7a7a7a]">Válido até {formatErpValue(record.validade)}</p> : null}</TableCell>
                <TableCell className="whitespace-nowrap">
                  <button type="button" className="erp-linkbtn" onClick={() => handlers.openDetails(record)}>{record.numero}</button>
                  {from ? <p className="mt-0.5"><span className="erp-doc-type">{from}</span></p> : null}
                </TableCell>
                <TableCell className="erp-col-text"><ErpRecordIdentity name={record.descricao} category={record.categoria} identityKey={'venda:' + record.id} icon={<FileCheck2 className="size-5" />} /></TableCell>
                <TableCell className="erp-col-text" title={record.cliente}><span className="line-clamp-2 whitespace-normal">{record.cliente}</span></TableCell>
                <TableCell className="text-right font-medium tabular-nums">{currency(record.total)}</TableCell>
                <TableCell><SaleStatus record={record} />{pendingDelivery(record) ? <p className="mt-1 text-center text-[12px] text-[#8a6418]">{record.atendimento_status === 'parcial' ? 'Entrega parcial' : 'Entrega pendente'}</p> : null}</TableCell>
                {showSaleColumns ? <TableCell><SaleNoteCell record={record} canManage={canManage} onOpen={() => handlers.openDetails(record)} onEmail={note => onEmailNote(record, note)} /></TableCell> : null}
                <TableCell className="erp-col-actions text-right"><ErpRowActions items={saleActions(record, handlers, canManage)} /></TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={50} total={totalRecords} onPageChange={setPage} /></div>
    </div>
  );
}
