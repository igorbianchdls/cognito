'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2, RefreshCw } from 'lucide-react'

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useErpConfirmation, useErpPrompt } from '@/products/erp/frontend/components/ErpConfirmation'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpRowActions, ErpSelectField } from '@/products/erp/frontend/components/ErpListControls'
import { formatarDocumento } from '@/products/erp/shared/cpfCnpj'
import { ErpListPagination } from '@/products/erp/frontend/components/ErpListPagination'
import { ErrorBanner, currency, dateLabel, erpJson, errorMessage } from '@/products/erp/frontend/modules/vendas/commercialUi'

type Manifestation = 'ciencia' | 'confirmada' | 'desconhecida' | 'nao_realizada'
type Received = {
  id: string; chave_acesso: string; emitente_documento: string | null; emitente_nome: string | null; serie: string | null; numero: string | null; data_emissao: string | null
  valor_total: number | null; nivel_detalhe: 'resumo' | 'completo'; situacao: 'autorizada' | 'cancelada'; manifestacao: Manifestation | null
  manifestacao_status: 'enviando' | 'registrada' | 'falha' | 'incerta' | null; manifestacao_mensagem: string | null; compra_id: string | null
}
type ListResult = { records: Received[]; total: number; sincronizacao: { sincronizada_em: string | null; mensagem: string | null } | null; provedor_real?: boolean }

const FILTERS: Array<[string, string]> = [['pendentes', 'Sem manifestação'], ['nao_importadas', 'Não importadas'], ['importadas', 'Importadas']]
const MANIFESTATION: Record<Manifestation, string> = { ciencia: 'Ciência', confirmada: 'Confirmada', desconhecida: 'Desconhecida', nao_realizada: 'Não realizada' }
const HOUR = 60 * 60 * 1000
const document = (value: string | null) => value ? formatarDocumento(value) : '—'

function manifestationBadge(row: Received) {
  if (!row.manifestacao) return <span className="text-sm text-gray-500">Pendente</span>
  const name = MANIFESTATION[row.manifestacao]
  if (row.manifestacao_status === 'registrada') return <ErpStatusBadge status={row.manifestacao} label={name} tone={['desconhecida', 'nao_realizada'].includes(row.manifestacao) ? 'danger' : 'success'} />
  if (row.manifestacao_status === 'falha') return <span title={row.manifestacao_mensagem ?? ''}><ErpStatusBadge status="falha" label={`${name}: recusada`} tone="danger" /></span>
  return <ErpStatusBadge status="enviando" label={`${name}: sem resposta`} tone="warning" />
}

// Notas recebidas: NF-e emitidas contra o CNPJ da empresa, lidas da SEFAZ. Daqui se faz a manifestação do
// destinatário e se importa a nota como compra (o XML completo vem depois da ciência ou da confirmação).
export function ReceivedInvoicesPage() {
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const autoSynced = useRef(false)
  const confirmAction = useErpConfirmation()
  const prompt = useErpPrompt()

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try { setData(await erpJson<ListResult>(`/api/erp/notas-recebidas?pagina=${page}${filter ? `&situacao=${filter}` : ''}`)) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar as notas recebidas.')) }
    finally { setLoading(false) }
  }, [page, filter])
  useEffect(() => { void load() }, [load])

  const sync = useCallback(async (silent = false) => {
    setBusy('sync'); if (!silent) { setError(null); setNotice(null) }
    try {
      const result = await erpJson<{ lidas: number; ha_mais: boolean; mensagem: string | null; aguardar_ate?: string }>('/api/erp/notas-recebidas', { method: 'POST', body: { acao: 'sincronizar' } })
      if (result.aguardar_ate) { if (!silent) setNotice(result.mensagem ?? '') }
      else if (result.mensagem) setError(result.mensagem)
      else if (!silent) setNotice(result.lidas ? `${result.lidas} nota(s) lida(s) da SEFAZ.${result.ha_mais ? ' Ainda há mais: sincronize de novo.' : ''}` : 'Nenhuma nota nova.')
      await load()
    } catch (syncError) { if (!silent) setError(errorMessage(syncError, 'Não foi possível consultar a SEFAZ.')) }
    finally { setBusy(null) }
  }, [load])
  // Ao abrir, sincroniza sozinho se a última leitura tem mais de 1 hora (falha silenciosa: o botão mostra o erro).
  useEffect(() => {
    if (!data || autoSynced.current || data.provedor_real === false) return
    autoSynced.current = true
    const last = data.sincronizacao?.sincronizada_em ? new Date(data.sincronizacao.sincronizada_em).getTime() : 0
    if (Date.now() - last > HOUR) void sync(true)
  }, [data, sync])

  async function act(row: Received, body: Record<string, unknown>, done: string) {
    setBusy(row.id); setError(null); setNotice(null)
    try { const result = await erpJson<{ avisos?: string[] }>(`/api/erp/notas-recebidas/${row.id}`, { method: 'POST', body }); setNotice([done, ...(result.avisos ?? [])].join(' ')); await load() }
    catch (actError) { setError(errorMessage(actError, 'Não foi possível concluir a ação.')); await load() }
    finally { setBusy(null) }
  }
  async function manifest(row: Received, evento: Manifestation) {
    const who = `${row.emitente_nome ?? 'Emitente'} · nota ${row.numero ?? '—'} · ${currency(row.valor_total)}`
    if (evento === 'nao_realizada') {
      const justificativa = await prompt({ title: 'Operação não realizada', description: 'Informe à SEFAZ que a compra não aconteceu (ex.: mercadoria recusada). Depois disso a nota não pode ser importada.', inputLabel: 'Justificativa (15 a 255 caracteres)', type: 'text', minimumLength: 15, maximum: 255, defaultValue: '', details: who, confirmLabel: 'Registrar na SEFAZ', destructive: true })
      if (justificativa) await act(row, { acao: 'manifestar', evento, justificativa }, 'Manifestação registrada.')
      return
    }
    const texts: Record<Exclude<Manifestation, 'nao_realizada'>, string> = {
      ciencia: 'Registrar ciência da operação? Isso libera o XML completo da nota, sem confirmar a compra.',
      confirmada: 'Confirmar a operação na SEFAZ? Diz que a compra aconteceu e a mercadoria foi recebida. Não dá para desfazer.',
      desconhecida: 'Registrar desconhecimento da operação? Diz à SEFAZ que a empresa não reconhece esta compra. Não dá para desfazer.',
    }
    if (await confirmAction(`${texts[evento]}\n\n${who}`)) await act(row, { acao: 'manifestar', evento }, 'Manifestação registrada.')
  }

  const records = data?.records ?? []
  const lastSync = data?.sincronizacao?.sincronizada_em
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Notas fiscais" title="Notas recebidas" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={[{ label: busy === 'sync' ? 'Buscando…' : 'Buscar na SEFAZ', primary: true, icon: <RefreshCw className={`size-4 ${busy === 'sync' ? 'animate-spin' : ''}`} />, onClick: () => void sync(), disabled: busy !== null || data?.provedor_real === false }]} />
    {data?.provedor_real === false ? <div role="status" className="mx-5 mt-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 md:mx-8 lg:mx-10">Para ver as notas emitidas contra o CNPJ da empresa, ligue a emissão pelo governo em Configurações › Fiscal e certificado, passo 3 (só nos estados atendidos).</div> : null}
    <ErpFilterBar><ErpSelectField label="Mostrar" value={filter} options={FILTERS} onChange={value => { setFilter(value); setPage(1) }} allLabel="Todas" /></ErpFilterBar>
    <p className="mx-5 mt-3 text-sm text-gray-500 md:mx-8 lg:mx-10">NF-e emitidas contra o CNPJ da empresa, lidas direto da SEFAZ.{lastSync ? ` Última leitura: ${new Date(lastSync).toLocaleString('pt-BR')}.` : ''} A SEFAZ entrega primeiro o resumo; a ciência libera o XML para importar a compra.</p>
    {notice ? <div role="status" className="mx-5 mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 md:mx-8 lg:mx-10">{notice}</div> : null}
    <ErrorBanner error={error} />
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[900px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Emissão</TableHead><TableHead className="erp-table-identity-heading">Emitente</TableHead><TableHead>Nota</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Manifestação</TableHead><TableHead>Compra</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
      <TableBody>
        {loading && !data ? <TableRow><TableCell colSpan={7} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : records.length === 0 ? <TableRow><TableCell colSpan={7}><ErpEmptyState title={filter ? 'Nenhum resultado encontrado' : 'Nenhuma nota recebida'} description={filter ? undefined : 'Busque na SEFAZ para trazer as NF-e emitidas contra o CNPJ da empresa.'} /></TableCell></TableRow>
          : records.map(row => { const denied = row.manifestacao_status === 'registrada' && ['desconhecida', 'nao_realizada'].includes(row.manifestacao ?? ''), concluded = row.manifestacao_status === 'registrada' && row.manifestacao !== 'ciencia'
            return <TableRow key={row.id}>
              <TableCell>{dateLabel(row.data_emissao)}</TableCell>
              <TableCell><div className="font-medium">{row.emitente_nome ?? '—'}</div><div className="text-xs text-gray-500">{document(row.emitente_documento)}</div></TableCell>
              <TableCell><div>{row.numero ?? '—'}{row.serie ? ` / série ${row.serie}` : ''}</div>{row.situacao === 'cancelada' ? <ErpStatusBadge status="cancelada" label="Cancelada pelo emitente" tone="danger" /> : <div className="text-xs text-gray-500">{row.nivel_detalhe === 'completo' ? 'XML completo' : 'Só o resumo'}</div>}</TableCell>
              <TableCell className="text-right tabular-nums">{currency(row.valor_total)}</TableCell>
              <TableCell>{manifestationBadge(row)}</TableCell>
              <TableCell>{row.compra_id ? <Link className="text-sm underline" href="/erp/compras/pedidos-compra">Importada</Link> : <span className="text-sm text-gray-500">—</span>}</TableCell>
              <TableCell className="text-right">{busy === row.id ? <Loader2 className="ml-auto size-4 animate-spin" /> : <ErpRowActions items={[
                !row.compra_id && row.situacao === 'autorizada' && !denied && { label: 'Importar como compra', onClick: () => void act(row, { acao: 'importar', gera_financeiro: true }, 'Compra criada a partir da nota.') },
                !row.manifestacao && row.situacao === 'autorizada' && { label: 'Ciência da operação', onClick: () => void manifest(row, 'ciencia') },
                !concluded && row.situacao === 'autorizada' && { label: 'Confirmar a operação', onClick: () => void manifest(row, 'confirmada') },
                !concluded && { label: 'Desconhecer a operação', onClick: () => void manifest(row, 'desconhecida'), destructive: true },
                !concluded && { label: 'Operação não realizada', onClick: () => void manifest(row, 'nao_realizada'), destructive: true },
                row.manifestacao && ['falha', 'incerta', 'enviando'].includes(row.manifestacao_status ?? '') && { label: 'Tentar a manifestação de novo', onClick: () => void manifest(row, row.manifestacao!) },
              ]} />}</TableCell>
            </TableRow> })}
      </TableBody></Table></div>
    <ErpListPagination page={page} count={records.length} total={data?.total ?? 0} hasMore={page * 50 < (data?.total ?? 0)} loading={loading} onPage={setPage} />
  </div>
}
