'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'
import { ErpRowActions } from '@/products/erp/frontend/components/ErpListControls'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { PLATAFORMA_INFO, SITUACAO_CANAL, type CanalConfiguracao, type Plataforma } from '@/products/erp/shared/ecommerce'
import { CatalogPicker, DialogActions, DialogError, ErrorBanner, Field, NativeSelect, erpJson, errorMessage, inputClass, type Option } from '../vendas/commercialUi'
import { Aviso, dataHora, useLojas, type Loja, type LojasResposta } from './comum'

const TOM = { conectado: 'success', pausado: 'default', reconectar: 'danger' } as const

const CONECTADA = 'Loja conectada. Os anúncios e os pedidos novos começam a aparecer em alguns minutos.'
// Lojas e marketplaces: conectar, configurar e ver se estão em dia.
export function StoresPage() {
  const params = useSearchParams(), { can } = useErpAccess(), confirmar = useErpConfirmation()
  const { data, loading, error, setError, reload } = useLojas()
  const [editando, setEditando] = useState<Loja | null>(null)
  const [conectando, setConectando] = useState<string | null>(null)
  const [dados, setDados] = useState<{ plataforma: Plataforma; conta?: string } | null>(null)
  const [aviso, setAviso] = useState<string | null>(params.get('conectada') ? CONECTADA : null)
  const [falhaRetorno] = useState(params.get('erro'))
  const administra = can('erp.configuracoes.gerenciar')

  async function agir(fn: () => Promise<unknown>, ok: string) {
    setError(null); setAviso(null)
    try { await fn(); setAviso(ok); reload() } catch (e) { setError(errorMessage(e, 'Não foi possível concluir.')) }
  }
  async function conectar(plataforma: Plataforma, conta?: string) {
    setError(null)
    if (PLATAFORMA_INFO[plataforma].campos) { setDados({ plataforma, conta }); return }
    setConectando(plataforma)
    try { window.location.assign((await erpJson<{ url: string }>('/api/erp/ecommerce/canais', { method: 'POST', body: { plataforma } })).url) }
    catch (e) { setError(errorMessage(e, 'Não foi possível começar a conexão.')); setConectando(null) }
  }
  async function desconectar(l: Loja) {
    if (!await confirmar({ title: `Desconectar ${l.nome}?`, description: 'O Otto deixa de receber pedidos e de atualizar o estoque desta loja. As vendas já importadas continuam no ERP.', confirmLabel: 'Desconectar', destructive: true })) return
    await agir(() => erpJson(`/api/erp/ecommerce/canais/${l.id}`, { method: 'DELETE' }), 'Loja desconectada.')
  }

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Ecommerce" title="Lojas" menuItems={[{ label: 'Atualizar dados', onSelect: reload }]} />
    <ErrorBanner error={error ?? falhaRetorno} />
    {aviso ? <Aviso>{aviso}</Aviso> : null}
    <div className="grid gap-4 px-5 py-5 md:px-8 lg:px-10">
      {data?.records.map(l => <section key={l.id} className="rounded-md border border-[#e6e9ee] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1"><h2 className="text-[16px] font-semibold text-[#1f2328]">{l.nome}</h2><p className="text-[13px] text-gray-500">{PLATAFORMA_INFO[l.plataforma].nome} · conta {l.conta}</p></div>
          <ErpStatusBadge status={l.situacao} label={SITUACAO_CANAL[l.situacao]} tone={TOM[l.situacao]} />
          {l.situacao === 'reconectar' && administra ? <Button size="sm" onClick={() => void conectar(l.plataforma, l.conta)}>Conectar de novo</Button> : null}
          <ErpRowActions items={[
            administra && { label: 'Configurar', onClick: () => setEditando(l) },
            l.situacao === 'conectado' && can('erp.vendas.gerenciar') && { label: 'Sincronizar agora', onClick: () => void agir(() => erpJson(`/api/erp/ecommerce/canais/${l.id}/sincronizar`, { method: 'POST', body: {} }), 'Sincronização pedida. O resultado aparece em alguns minutos.') },
            administra && l.situacao !== 'reconectar' && { label: l.situacao === 'pausado' ? 'Retomar' : 'Pausar', onClick: () => void agir(() => erpJson(`/api/erp/ecommerce/canais/${l.id}`, { method: 'PATCH', body: { pausado: l.situacao !== 'pausado' } }), l.situacao === 'pausado' ? 'Loja retomada.' : 'Loja pausada: pedidos e estoque não são mais sincronizados.') },
            administra && { label: 'Desconectar', destructive: true, onClick: () => void desconectar(l) },
          ]} />
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-[13px] md:grid-cols-4">
          {([['Anúncios', l.anuncios], ['Sem produto ligado', l.sem_produto], ['Pedidos com problema', l.pedidos_com_erro], ['Última sincronização', dataHora(l.ultima_rotina_em)]] as const).map(([t, v]) => <div key={t}><dt className="text-gray-500">{t}</dt><dd className="mt-0.5 font-medium text-[#1f2328]">{v}</dd></div>)}
        </dl>
        {l.erro ? <p role="alert" className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-[13px] text-amber-900">{l.erro}</p> : null}
      </section>)}
      {data && administra ? <section>
        <h2 className="mb-3 text-[15px] font-semibold text-[#1f2328]">{data.records.length ? 'Conectar outra loja' : 'Conecte a sua primeira loja'}</h2>
        <div className="grid gap-3 md:grid-cols-2">{data.plataformas.map(p => <div key={p.id} className="flex items-start gap-3 rounded-md border border-[#e6e9ee] p-4">
          <div className="min-w-0 flex-1"><h3 className="text-[15px] font-medium text-[#1f2328]">{p.nome}</h3><p className="mt-1 text-[13px] text-gray-500">{p.descricao}</p>{!p.pronta ? <p className="mt-2 text-[13px] text-amber-800">Ainda não ativada no servidor do Otto.</p> : null}</div>
          <Button variant="outline" size="sm" disabled={!p.pronta || conectando !== null} onClick={() => void conectar(p.id)} aria-label={`Conectar ${p.nome}`}>{conectando === p.id ? 'Abrindo…' : 'Conectar'}</Button>
        </div>)}</div>
      </section> : null}
      {loading && !data ? <p className="text-sm text-gray-500">Carregando…</p> : null}
      {data && !administra && !data.records.length ? <p className="text-sm text-gray-500">Nenhuma loja conectada. Peça a quem administra a empresa para conectar.</p> : null}
    </div>
    {dados ? <Conectar {...dados} onClose={() => setDados(null)} onDone={() => { setDados(null); setAviso(CONECTADA); reload() }} /> : null}
    {editando && data ? <Configurar loja={editando} opcoes={data.opcoes} onClose={() => setEditando(null)} onDone={() => { setEditando(null); setAviso('Configuração salva.'); reload() }} /> : null}
  </div>
}

/** Loja que pede o endereço ou as chaves antes de conectar. */
function Conectar({ plataforma, conta, onClose, onDone }: { plataforma: Plataforma; conta?: string; onClose: () => void; onDone: () => void }) {
  const { nome, campos = [] } = PLATAFORMA_INFO[plataforma]
  const [valores, setValores] = useState<Record<string, string>>(conta ? { [campos[0].id]: conta } : {})
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null)
  async function salvar() {
    setSaving(true); setError(null)
    try {
      const r = await erpJson<{ url?: string }>('/api/erp/ecommerce/canais', { method: 'POST', body: { plataforma, dados: valores } })
      // Sem endereço, bastaram as chaves: a loja já está ligada.
      if (r.url) window.location.assign(r.url); else onDone()
    } catch (e) { setError(errorMessage(e, 'Não foi possível conectar.')); setSaving(false) }
  }
  return <Dialog open onOpenChange={v => { if (!v && !saving) onClose() }}><DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
    <DialogHeader><DialogTitle>Conectar {nome}</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">{campos.map(c => <div key={c.id}>
      <Field label={c.rotulo}><input className={inputClass} type={c.segredo ? 'password' : 'text'} autoComplete="off" spellCheck={false} maxLength={500} placeholder={c.exemplo} value={valores[c.id] ?? ''} onChange={e => setValores(v => ({ ...v, [c.id]: e.target.value }))} /></Field>
      {c.ajuda ? <p className="mt-1 text-[12px] text-gray-500">{c.ajuda}</p> : null}
    </div>)}</div>
    <DialogError error={error} />
    <DialogActions onCancel={onClose} onConfirm={() => void salvar()} saving={saving} label="Conectar" disabled={campos.some(c => !valores[c.id]?.trim())} />
  </DialogContent></Dialog>
}

function Configurar({ loja, opcoes, onClose, onDone }: { loja: Loja; opcoes: LojasResposta['opcoes']; onClose: () => void; onDone: () => void }) {
  const [nome, setNome] = useState(loja.nome)
  const [c, setC] = useState<CanalConfiguracao>(loja.configuracao)
  const [categoria, setCategoria] = useState<Option | null>(loja.configuracao.categoria_id ? { id: String(loja.configuracao.categoria_id), nome: 'Categoria atual' } : null)
  const [numeros, setNumeros] = useState({ seguranca: String(c.estoque_seguranca), ajuste: String(c.ajuste_preco).replace('.', ','), prazo: String(c.prazo_recebimento_dias) })
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null)
  const marketplace = PLATAFORMA_INFO[loja.plataforma].marketplace
  const mudar = <K extends keyof CanalConfiguracao>(k: K, v: CanalConfiguracao[K]) => setC(atual => ({ ...atual, [k]: v }))
  async function salvar() {
    setSaving(true); setError(null)
    try {
      await erpJson(`/api/erp/ecommerce/canais/${loja.id}`, { method: 'PATCH', body: { nome: nome.trim(), configuracao: { ...c, categoria_id: categoria ? Number(categoria.id) : null, estoque_seguranca: Number(numeros.seguranca || 0), ajuste_preco: Number((numeros.ajuste || '0').replace(',', '.')), prazo_recebimento_dias: Number(numeros.prazo || 0) } } })
      onDone()
    } catch (e) { setError(errorMessage(e, 'Não foi possível salvar.')) } finally { setSaving(false) }
  }
  const marca = (k: 'confirmar_venda' | 'enviar_estoque' | 'enviar_preco', texto: string, ajuda: string) => <label className="flex items-start gap-2.5 text-[14px]"><input type="checkbox" className="mt-0.5 size-4" checked={c[k]} onChange={e => mudar(k, e.target.checked)} /><span>{texto}<span className="block text-[12px] text-gray-500">{ajuda}</span></span></label>
  const lista = (k: 'local_estoque_id' | 'conta_financeira_id' | 'metodo_pagamento_id', titulo: string, itens: Option[], vazio: string) => <Field label={titulo}><NativeSelect label={titulo} value={c[k] ? String(c[k]) : ''} placeholder={vazio} options={itens} onChange={id => mudar(k, id ? Number(id) : null)} /></Field>
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
    <DialogHeader><DialogTitle>Configurar {loja.nome}</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2 md:grid-cols-2">
      <Field label="Nome no Otto" className="md:col-span-2"><input className={inputClass} maxLength={120} value={nome} onChange={e => setNome(e.target.value)} /></Field>
      <div className="grid gap-3 md:col-span-2">
        {marca('confirmar_venda', 'Confirmar a venda quando o pedido for pago', 'Reserva o estoque e cria a conta a receber. Desligado, o pedido entra como rascunho.')}
        {marca('enviar_estoque', 'Atualizar o estoque da loja', 'O estoque do ERP manda: o que mudar aqui vai para os anúncios ligados.')}
        {marca('enviar_preco', 'Atualizar o preço da loja', 'O preço de venda do ERP vai para os anúncios ligados.')}
      </div>
      {lista('local_estoque_id', 'Local de estoque', opcoes.locais, 'Todos os locais de venda')}
      <Field label="Reserva de segurança (unidades)"><input className={inputClass} inputMode="numeric" value={numeros.seguranca} onChange={e => setNumeros(n => ({ ...n, seguranca: e.target.value.replace(/\D/g, '') }))} /></Field>
      <Field label="Ajuste sobre o preço (%)"><input className={inputClass} inputMode="decimal" value={numeros.ajuste} onChange={e => setNumeros(n => ({ ...n, ajuste: e.target.value }))} /></Field>
      <Field label="Dias para o dinheiro cair"><input className={inputClass} inputMode="numeric" value={numeros.prazo} onChange={e => setNumeros(n => ({ ...n, prazo: e.target.value.replace(/\D/g, '') }))} /></Field>
      {lista('conta_financeira_id', 'Conta que recebe', opcoes.contas, 'Conta padrão')}
      {lista('metodo_pagamento_id', 'Forma de pagamento', opcoes.formas, 'Não informar')}
      <Field label="Categoria da receita"><CatalogPicker type="categoria" categoryType="receita" label="Categoria da receita" value={categoria} onChange={setCategoria} /></Field>
      <Field label="Importar pedidos feitos a partir de"><input type="date" className={inputClass} value={c.importar_desde ?? ''} onChange={e => mudar('importar_desde', e.target.value || null)} /></Field>
      {marketplace ? <Field label={PLATAFORMA_INFO[loja.plataforma].cnpj ? 'CNPJ do marketplace na nota (se for outro)' : 'CNPJ do marketplace na nota (obrigatório)'}><input className={inputClass} maxLength={14} placeholder={PLATAFORMA_INFO[loja.plataforma].cnpj ?? ''} value={c.intermediador_cnpj ?? ''} onChange={e => mudar('intermediador_cnpj', e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '') || null)} /></Field> : null}
    </div>
    <DialogError error={error} />
    <DialogActions onCancel={onClose} onConfirm={() => void salvar()} saving={saving} label="Salvar" disabled={!nome.trim()} />
  </DialogContent></Dialog>
}
