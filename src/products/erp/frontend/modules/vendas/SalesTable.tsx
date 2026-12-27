"use client";

import { FileCheck2, Loader2 } from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErpPagination } from "@/products/erp/frontend/components/ErpPagination";
import { ErpRecordIdentity } from '@/products/erp/frontend/components/ErpRecordIdentity';
import { ErpEmptyState, ErpRowActions } from "@/products/erp/frontend/components/ErpListControls";
import { ErpStatusBadge } from "@/products/erp/frontend/components/ErpWorkspaceChrome";
import { formatErpValue } from "@/products/erp/frontend/services/erpProfessionalClient";

import { SALE_TYPE_LABEL } from './saleTypeFilter';
import { SaleRecord, currency } from './salesWorkspaceModel';

const NOTE_STATUS: Record<string, string> = { nao_emitida: 'Não emitida', pronta_emissao: 'Pronta para emitir', processando: 'Emitindo', emitida: 'Emitida', falha: 'Com falha', cancelada: 'Cancelada' };

// Vendas e orçamentos na mesma tabela; as ações de cada linha ("Ações ▾") dependem do tipo do documento.
export function SalesTable({ showItemType = false, records, loading, showSaleColumns, canManage, page, totalRecords, setPage, selectedIds, setSelectedIds, openDetails, openFiscalPreflight, openProductInvoice, openEdit, openReturns, openEmail, runQuoteAction, runAction, openFulfill }: {
  /** Coluna Tipo (produto, serviço ou os dois), no menu Vendas. */
  showItemType?: boolean;
  records: SaleRecord[]; loading: boolean; showSaleColumns: boolean; canManage: boolean; page: number; totalRecords: number;
  setPage: (page: number) => void;
  selectedIds: Set<string>; setSelectedIds: (ids: Set<string>) => void;
  openDetails: (record: SaleRecord) => Promise<void>; openFiscalPreflight: (record: SaleRecord) => Promise<void>;
  openProductInvoice: (record: SaleRecord) => void;
  openReturns: (record: SaleRecord, register: boolean) => void;
  openEmail: (record: SaleRecord) => void;
  openEdit: (record: SaleRecord) => Promise<void>; openFulfill: (record: SaleRecord) => Promise<void>;
  runQuoteAction: (record: SaleRecord, action: "enviar" | "aprovar" | "recusar" | "cancelar" | "converter") => Promise<void>;
  runAction: (record: SaleRecord, action: "confirmar" | "cancelar") => Promise<void>;
}) {
  const columns = (showSaleColumns ? 10 : 8) + (showItemType ? 1 : 0);
  const allSelected = records.length > 0 && records.every(record => selectedIds.has(record.id));
  return (
    <div className="min-h-[300px] min-w-0 flex-1 overflow-x-auto">
      <Table className="erp-workspace-table min-w-[1180px] border-b border-[#e7e7e4]">
        <TableHeader>
          <TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
            <TableHead className="w-12 px-4"><Checkbox checked={allSelected} onCheckedChange={checked => setSelectedIds(checked ? new Set(records.map(record => record.id)) : new Set())} aria-label="Selecionar todos desta página" /></TableHead>
            <TableHead>{showSaleColumns ? "Data da venda" : "Data"}</TableHead>
            <TableHead>Número</TableHead>
            <TableHead className="erp-table-identity-heading">Descrição</TableHead>
            {showItemType ? <TableHead>Tipo</TableHead> : null}
            <TableHead>Cliente</TableHead>
            <TableHead className="text-right">Valor (R$)</TableHead>
            <TableHead>Situação</TableHead>
            {showSaleColumns ? <TableHead>Atendimento</TableHead> : null}
            {showSaleColumns ? <TableHead>Nota fiscal</TableHead> : null}
            <TableHead className="w-28" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow><TableCell colSpan={columns} className="h-32 text-center text-gray-500"><Loader2 className="mx-auto mb-2 size-5 animate-spin" />Carregando</TableCell></TableRow>
          ) : records.length === 0 ? (
            <TableRow><TableCell colSpan={columns}><ErpEmptyState /></TableCell></TableRow>
          ) : records.map((record) => {
            const isQuote = record.tipo_documento === "orcamento";
            const draft = record.status === "rascunho" && (!isQuote || !["recusado", "cancelado", "convertido"].includes(record.situacao));
            const openQuote = ["em_andamento", "enviada"].includes(record.situacao);
            const checked = selectedIds.has(record.id);
            return (
              <TableRow key={record.id} data-state={checked ? 'selected' : undefined}>
                <TableCell className="px-4"><Checkbox checked={checked} onCheckedChange={next => { const copy = new Set(selectedIds); if (next) copy.add(record.id); else copy.delete(record.id); setSelectedIds(copy) }} aria-label={`Selecionar ${record.numero}`} /></TableCell>
                <TableCell className="whitespace-nowrap">{formatErpValue(record.data)}{isQuote && record.validade ? <p className="mt-0.5 text-[12px] text-[#7a7a7a]">Válido até {formatErpValue(record.validade)}</p> : null}</TableCell>
                <TableCell className="whitespace-nowrap">
                  <button type="button" className="font-medium text-[#245ea6] hover:underline" onClick={() => void openDetails(record)}>{record.numero}</button>
                  <p className="mt-0.5"><span className={isQuote ? "erp-doc-type erp-doc-type-quote" : "erp-doc-type"}>{isQuote ? "Orçamento" : record.tipo_venda === "recorrente" ? "Recorrente" : "Venda"}</span></p>
                </TableCell>
                <TableCell><ErpRecordIdentity name={record.descricao} category={record.categoria} identityKey={'venda:' + record.id} icon={<FileCheck2 className="size-5" />} /></TableCell>
                {showItemType ? <TableCell className="whitespace-nowrap">{SALE_TYPE_LABEL[record.tipo_itens ?? ''] ?? '—'}</TableCell> : null}
                <TableCell>{record.cliente}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{currency(record.total)}</TableCell>
                <TableCell><ErpStatusBadge status={isQuote && record.status !== 'cancelada' ? record.situacao : record.status} /></TableCell>
                {showSaleColumns ? <TableCell>{isQuote ? <span className="text-[#aaa]">—</span> : <ErpStatusBadge status={record.atendimento_status} label={record.atendimento_status === 'parcial' ? 'Parcial' : undefined} />}</TableCell> : null}
                {showSaleColumns ? <TableCell>{isQuote ? <span className="text-[#aaa]">—</span> : <span className="text-[13px] text-[#555]">{NOTE_STATUS[record.fiscal_status] ?? record.fiscal_status}</span>}</TableCell> : null}
                <TableCell className="text-right">
                  <ErpRowActions items={[
                    { label: 'Ver detalhes', onClick: () => void openDetails(record) },
                    canManage && draft && { label: isQuote ? 'Editar orçamento' : 'Editar venda', onClick: () => void openEdit(record) },
                    canManage && record.status !== 'cancelada' && { label: 'Enviar por e-mail', onClick: () => openEmail(record) },
                    canManage && isQuote && openQuote && { label: 'Registrar envio', onClick: () => void runQuoteAction(record, 'enviar') },
                    canManage && isQuote && openQuote && { label: 'Aprovar', onClick: () => void runQuoteAction(record, 'aprovar') },
                    canManage && isQuote && record.situacao === 'aprovado' && { label: 'Converter em venda', onClick: () => void runQuoteAction(record, 'converter') },
                    canManage && isQuote && !["recusado", "cancelado", "convertido"].includes(record.situacao) && record.status !== 'cancelada' && { label: 'Recusar', destructive: true, onClick: () => void runQuoteAction(record, 'recusar') },
                    canManage && !isQuote && draft && { label: 'Confirmar venda', onClick: () => void runAction(record, 'confirmar') },
                    canManage && !isQuote && record.status === 'confirmada' && ['pendente', 'parcial'].includes(record.atendimento_status) && { label: 'Registrar atendimento', onClick: () => void openFulfill(record) },
                    !isQuote && { label: 'Pré-validação fiscal', onClick: () => void openFiscalPreflight(record) },
                    !isQuote && record.status === 'confirmada' && { label: 'Nota fiscal (NF-e)', onClick: () => openProductInvoice(record) },
                    canManage && !isQuote && !["rascunho", "cancelada", "cancelado"].includes(record.status) && { label: 'Registrar devolução', onClick: () => openReturns(record, true) },
                    !isQuote && record.tem_devolucao && { label: 'Ver devoluções', onClick: () => openReturns(record, false) },
                    canManage && !isQuote && record.status !== 'cancelada' && { label: 'Cancelar venda', destructive: true, onClick: () => void runAction(record, 'cancelar') },
                  ]} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={50} total={totalRecords} onPageChange={setPage} /></div>
    </div>
  );
}
