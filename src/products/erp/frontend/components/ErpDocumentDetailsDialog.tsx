'use client'
import { ErpCommercialDocumentButtons } from './ErpCommercialDocumentButtons'

import { ErpAttachments, type ErpAttachmentDocument } from '@/products/erp/frontend/components/ErpAttachments'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { Printer } from 'lucide-react'
import { useState } from 'react'
import { ErpHistoryPanel } from './ErpHistoryPanel'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

type DetailRecord = Record<string, unknown>

const MONEY = new Set(['total', 'valor', 'valor_unitario', 'valor_total', 'valor_desconto', 'desconto_calculado', 'desconto'])
const WORDS: Record<string, string> = { orcamento: 'Orçamento', rascunho: 'Rascunho', confirmada: 'Confirmada', cancelada: 'Cancelada', aprovada: 'Aprovada', aprovado: 'Aprovado', em_andamento: 'Em andamento',
  cotacao: 'Cotação', concluida: 'Concluída', servico: 'Serviço', percentual: 'Percentual', valor: 'Valor em reais', parcialmente_recebida: 'Recebida parcialmente', nao_aplicavel: 'Não se aplica', edicao: 'Edição', criacao: 'Criação' }

/** Valor como a pessoa lê: data no formato brasileiro, reais com vírgula e situação por extenso. */
function display(value: unknown, key = '', row?: DetailRecord) {
  if (value == null || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não'
  if (typeof value === 'object') return JSON.stringify(value)
  const text = String(value)
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return key.endsWith('_em') && text.length > 10 ? new Date(text).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : text.slice(0, 10).split('-').reverse().join('/')
  if (key === 'desconto' && row?.tipo_desconto === 'percentual') return `${Number(text).toLocaleString('pt-BR')}%`
  if (MONEY.has(key) && Number.isFinite(Number(text))) return Number(text).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  if (key === 'quantidade' || key === 'numero_parcela') return Number(text).toLocaleString('pt-BR', { maximumFractionDigits: 4 })
  if (WORDS[text]) return WORDS[text]
  return /^[a-z]+(_[a-z]+)*$/.test(text) && ['status', 'situacao', 'tipo_documento', 'tipo_movimento', 'tipo_desconto', 'evento', 'status_anterior', 'status_novo'].includes(key) ? text.replaceAll('_', ' ').replace(/^./, c => c.toLocaleUpperCase('pt-BR')) : text
}

const headerFields = ['numero', 'tipo_documento', 'status', 'situacao', 'tipo_movimento', 'cliente_nome', 'fornecedor_nome', 'data_venda', 'data_compra', 'validade_em', 'previsao_entrega', 'data_prevista_entrega', 'tipo_desconto', 'desconto', 'desconto_calculado', 'total', 'observacoes']
const labels: Record<string, string> = {
  tipo_desconto:'Tipo de desconto', desconto:'Desconto informado', desconto_calculado:'Desconto em reais',
  numero: 'Número', status: 'Situação', tipo_movimento: 'Movimento', cliente_nome: 'Cliente',
  tipo_documento: 'Documento', situacao: 'Negociação', validade_em: 'Validade', previsao_entrega: 'Previsão de entrega',
  fornecedor_nome: 'Fornecedor', data_venda: 'Data da venda', data_compra: 'Data da compra',
  data_prevista_entrega: 'Entrega prevista', total: 'Total', observacoes: 'Observações',
}
const columnLabels: Record<string, string> = { descricao: 'Descrição', quantidade: 'Quantidade', valor_unitario: 'Valor unitário', desconto: 'Desconto', valor_desconto: 'Desconto', total: 'Total', numero_parcela: 'Parcela',
  data_vencimento: 'Vencimento', valor: 'Valor', numero: 'Número', serie: 'Série', chave_acesso: 'Chave de acesso', status: 'Situação', valor_total: 'Valor', evento: 'Evento', status_anterior: 'De', status_novo: 'Para', versao: 'Versão', criado_em: 'Data' }

export function ErpDocumentDetailsDialog({ open, onOpenChange, title, loading, document, items, installments, events, invoices = [], documentKind }: {
  documentKind?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  loading: boolean
  document?: DetailRecord | null
  items?: DetailRecord[]
  installments?: DetailRecord[]
  events?: DetailRecord[]
  invoices?: DetailRecord[]
}) {
  const [fiscalId,setFiscalId]=useState<string|null>(null)
  // Anexos do documento (venda, compra, contrato, ordem de serviço).
  const access=useErpAccess()
  const attachment:{documento:ErpAttachmentDocument;manage:boolean}|null=documentKind==='vendas'?{documento:'venda',manage:access.can('erp.vendas.gerenciar')}:documentKind==='compras'?{documento:'compra',manage:access.can('erp.compras.gerenciar')}:documentKind==='contratos'?{documento:'contrato',manage:access.can('erp.vendas.gerenciar')}:documentKind==='ordens-servico'?{documento:'ordem_servico',manage:access.can('erp.vendas.gerenciar')}:null
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="h-[88vh] max-w-[min(980px,96vw)] overflow-hidden p-0">
      <DialogHeader className="flex-row items-center justify-between border-b px-6 py-4"><DialogTitle>{title}</DialogTitle>{documentKind==='vendas'&&document?.tipo_documento==='orcamento' ? <ErpCommercialDocumentButtons key={String(document.id)} kind="orcamento" id={String(document.id)} version={Number(document.versao)} canArchive={access.can('erp.vendas.gerenciar')}/> : <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="size-4" />Imprimir / PDF</Button>}</DialogHeader>
      <div className="overflow-y-auto px-6 py-5">
        {loading ? <div className="py-20 text-center text-sm text-gray-500">Carregando detalhes...</div> : document ? <div className="grid gap-6">
          <section className="grid gap-3"><h3 className="text-sm font-semibold">Informações</h3><dl className="grid gap-3 rounded-md border bg-gray-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
            {headerFields.filter((key) => document[key] != null && document[key] !== '').map((key) => <div key={key}><dt className="text-xs text-gray-500">{labels[key]}</dt><dd className="mt-1 text-sm font-medium text-gray-900">{display(document[key], key, document)}</dd></div>)}
          </dl></section>
          {document.cliente_snapshot && typeof document.cliente_snapshot==='object' ? <section className="grid gap-2"><h3 className="text-sm font-semibold">Dados do cliente no documento</h3><dl className="grid gap-2 rounded border p-3 sm:grid-cols-2">{Object.entries(document.cliente_snapshot as Record<string,unknown>).filter(([key,value])=>key!=='origem' && value!=null && value!=='').map(([key,value])=><div key={key}><dt className="text-xs text-gray-500">{key.replaceAll('_',' ')}</dt><dd className="text-sm">{display(value)}</dd></div>)}</dl></section> : null}
          <DetailTable title="Itens" rows={items || []} columns={['descricao', 'quantidade', 'valor_unitario', 'desconto', 'valor_desconto', 'total']} />
          <DetailTable title="Parcelas previstas" rows={installments || []} columns={['numero_parcela', 'data_vencimento', 'valor']} />
          {invoices.length ? <DetailTable title="Notas fiscais vinculadas" rows={invoices} columns={['numero', 'serie', 'chave_acesso', 'status', 'valor_total']} /> : null}
          {invoices.filter(invoice=>invoice.id).map(invoice=><Button key={String(invoice.id)} variant="outline" onClick={()=>setFiscalId(fiscalId===String(invoice.id)?null:String(invoice.id))}>Histórico da nota {String(invoice.numero)}</Button>)}
          {fiscalId && invoices.some(invoice=>String(invoice.id)===fiscalId)?<ErpHistoryPanel kind={documentKind==='compras'?'notas-compra':'notas-fiscais'} id={fiscalId}/>:null}
          {attachment && document.id ? <ErpAttachments documento={attachment.documento} registroId={String(document.id)} canManage={attachment.manage} /> : null}
          {documentKind && document.id ? <ErpHistoryPanel kind={documentKind} id={String(document.id)}/> : <DetailTable title="Histórico" rows={events || []} columns={['evento', 'status_anterior', 'status_novo', 'versao', 'criado_em']} />}
        </div> : <div className="py-20 text-center text-sm text-gray-500">Documento não encontrado.</div>}
      </div>
    </DialogContent>
  </Dialog>
}

function DetailTable({ title, rows, columns }: { title: string; rows: DetailRecord[]; columns: string[] }) {
  if (!rows.length) return null
  const visibleColumns = columns.filter((column) => rows.some((row) => row[column] != null && row[column] !== ''))
  return <section className="grid gap-3"><h3 className="text-sm font-semibold">{title}</h3><div className="overflow-hidden rounded-md border"><Table><TableHeader><TableRow className="bg-gray-50">{visibleColumns.map((column) => <TableHead key={column} className="text-xs">{columnLabels[column] ?? column.replaceAll('_', ' ')}</TableHead>)}</TableRow></TableHeader><TableBody>{rows.map((row, index) => <TableRow key={String(row.id || `${title}-${index}`)}>{visibleColumns.map((column) => <TableCell key={column} className="text-sm">{display(row[column], column, row)}</TableCell>)}</TableRow>)}</TableBody></Table></div></section>
}
