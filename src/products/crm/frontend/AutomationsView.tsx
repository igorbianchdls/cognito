'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@clerk/nextjs'
import { Card, Notice, Page } from '@/products/analytics/frontend/ui'
import { TRIGGER_LABEL, type Graph, type TriggerKind } from '../shared/flows'
import { deniedMessage, supabase } from './data'

type Flow = { id: string; name: string; status: 'rascunho' | 'ativo' | 'pausado'; version: number; updated_at: string; triggers: { kind: TriggerKind; active: boolean }[] }
const STATUS = { rascunho: { label: 'Rascunho', cls: 'bg-[#f3f3f3] text-[#555]' }, ativo: { label: 'Ativa', cls: 'bg-[#e8f7ee] text-[#166534]' }, pausado: { label: 'Pausada', cls: 'bg-[#fff4e0] text-[#9a5b00]' } }

/** The company's automations: what starts each one, whether it is on, and how many people went through it. */
export function AutomationsView() {
  const { orgId, isLoaded } = useAuth()
  const router = useRouter()
  const [flows, setFlows] = useState<Flow[] | null>(null)
  const [runs, setRuns] = useState<Record<string, number>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [escolher, setEscolher] = useState(false)
  const [modelos, setModelos] = useState<{ id: string; nome: string; descricao: string; canal: string }[]>([])
  const [iniciar, setIniciar] = useState<Flow | null>(null)
  useEffect(() => {
    if (!escolher || modelos.length) return
    void fetch('/api/marketing/automacoes/jornadas/modelo').then(r => (r.ok ? r.json() : { modelos: [] })).then((d: { modelos: typeof modelos }) => setModelos(d.modelos ?? [])).catch(() => {})
  }, [escolher, modelos.length])

  const fetchAll = useCallback(async () => {
    if (!orgId) return null
    const since = new Date(Date.now() - 30 * 86400000).toISOString()
    const [f, r] = await Promise.all([
      supabase().from('flows').select('id, name, status, version, updated_at, triggers(kind, active)').eq('workspace_id', orgId).order('updated_at', { ascending: false }),
      supabase().from('flow_runs').select('flow_id').eq('workspace_id', orgId).gte('started_at', since).limit(10000),
    ])
    const counts: Record<string, number> = {}
    for (const row of (r.data ?? []) as { flow_id: string }[]) counts[row.flow_id] = (counts[row.flow_id] ?? 0) + 1
    return { flows: (f.data ?? []) as Flow[], counts }
  }, [orgId])
  useEffect(() => {
    if (!isLoaded) return
    let live = true
    void fetchAll().then(r => { if (live && r) { setFlows(r.flows); setRuns(r.counts) } })
    return () => { live = false }
  }, [isLoaded, fetchAll, version])

  async function create(template: 'vazia' | 'boas_vindas') {
    const start = 'n1'
    const draft: Graph = template === 'vazia' ? { start, nodes: [{ id: start, type: 'mensagem', texto: 'Olá, {{primeiro_nome}}! Como posso ajudar?' }], positions: { [start]: { x: 80, y: 80 } } } : {
      start, nodes: [
        { id: 'n1', type: 'mensagem', texto: 'Olá, {{primeiro_nome}}! 👋 Sobre o que você quer falar?', botoes: [{ id: 'a', label: 'Produtos', next: 'n2' }, { id: 'b', label: 'Meu pedido', next: 'n3' }, { id: 'c', label: 'Falar com alguém', next: 'n4' }] },
        { id: 'n2', type: 'mensagem', texto: 'Veja nosso catálogo: https://…', next: null },
        { id: 'n3', type: 'pergunta', texto: 'Qual o número do pedido?', campo: 'pedido', validar: 'texto', next: 'n4' },
        { id: 'n4', type: 'humano', texto: 'Já vou chamar alguém da equipe para te ajudar!' },
      ], positions: { n1: { x: 60, y: 60 }, n2: { x: 480, y: 0 }, n3: { x: 480, y: 160 }, n4: { x: 900, y: 200 } },
    }
    const { data, error } = await supabase().from('flows').insert({ workspace_id: orgId, name: template === 'vazia' ? 'Nova jornada' : 'Menu de boas-vindas no chat', draft }).select('id').single()
    if (error) return setMessage(deniedMessage(error, 'Não foi possível criar.'))
    router.push(`/marketing/automacoes/jornadas/${data.id}`)
  }
  async function fromModel(id: string) {
    const r = await fetch('/api/marketing/automacoes/jornadas/modelo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modelo: id }) }).catch(() => null)
    const d = (await r?.json().catch(() => ({}))) as { id?: string; erro?: string }
    if (!r?.ok || !d.id) return setMessage(d.erro ?? 'Não foi possível criar.')
    router.push(`/marketing/automacoes/jornadas/${d.id}`)
  }
  async function setStatus(f: Flow, status: Flow['status']) {
    if (status === 'ativo' && !f.version) return setMessage('Abra a jornada e publique antes de ativar.')
    const { error } = await supabase().from('flows').update({ status }).eq('id', f.id)
    setMessage(error ? deniedMessage(error, 'Não foi possível mudar.') : status === 'ativo' ? `"${f.name}" está ativa.` : `"${f.name}" foi pausada.`)
    setVersion(v => v + 1)
  }
  async function remove(f: Flow) {
    if (!window.confirm(`Excluir a jornada "${f.name}"? Quem estiver nela para no ponto em que está.`)) return
    const { error } = await supabase().from('flows').delete().eq('id', f.id)
    setMessage(error ? deniedMessage(error, 'Não foi possível excluir.') : 'Jornada excluída.')
    setVersion(v => v + 1)
  }

  if (!flows) return <Page title="Jornadas"><Notice>Carregando…</Notice></Page>
  const CANAL: Record<string, string> = { email: 'E-mail', sms: 'SMS', whatsapp: 'WhatsApp', instagram: 'Instagram', chat: 'Chat' }
  return (
    <Page title="Jornadas" subtitle="O caminho de cada contato: e-mails, SMS, WhatsApp e Instagram disparados por público, etiqueta, formulário, data, compra no ERP, lead de anúncio e mais."
      actions={<div className="flex gap-2">
        <button type="button" onClick={() => setEscolher(e => !e)} className="h-9 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">Usar um modelo</button>
        <button type="button" onClick={() => void create('vazia')} className="h-9 rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white">Nova jornada</button>
      </div>}>
      {message ? <div role="status" className="mb-4 rounded-xl border border-[#ececec] bg-white px-4 py-3 text-[14px]">{message}</div> : null}
      {escolher ? (
        <Card title="Modelos de jornada" className="mb-4">
          <p className="mb-3 text-[13px] text-[#666]">A jornada nasce em rascunho, com os e-mails prontos para você ajustar. Nada é enviado antes de publicar e ativar.</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[...modelos, { id: '__chat', nome: 'Menu de boas-vindas no chat', descricao: 'Botões que levam ao catálogo, perguntam o pedido ou chamam a equipe.', canal: 'chat' }].map(m => (
              <button key={m.id} type="button" onClick={() => void (m.id === '__chat' ? create('boas_vindas') : fromModel(m.id))} className="rounded-xl border border-[#ececef] bg-white p-3 text-left text-[13px] hover:border-[#c7c7cc]">
                <span className="mb-1 inline-block rounded-full bg-[#f3f3f5] px-2 py-0.5 text-[11px] text-[#555]">{CANAL[m.canal] ?? m.canal}</span>
                <b className="block text-[#111]">{m.nome}</b><span className="text-[#777]">{m.descricao}</span>
              </button>))}
          </div>
        </Card>) : null}
      {iniciar ? <IniciarManual flow={iniciar} onFechar={msg => { setIniciar(null); if (msg) { setMessage(msg); setVersion(v => v + 1) } }} /> : null}
      {!flows.length ? <Notice>Nenhuma jornada ainda. Use um modelo (boas-vindas, aniversário, carrinho abandonado, pós-compra, lead de anúncio…) ou comece do zero.</Notice> : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-[14px]">
            <thead className="border-b border-[#ececec] text-[12px] uppercase tracking-wide text-[#888]">
              <tr><th className="px-4 py-2.5 font-medium">Jornada</th><th className="px-4 py-2.5 font-medium">Gatilhos</th><th className="px-4 py-2.5 font-medium">Situação</th><th className="px-4 py-2.5 font-medium">Pessoas (30 dias)</th><th /></tr>
            </thead>
            <tbody>
              {flows.map(f => (
                <tr key={f.id} className="border-b border-[#f3f3f3] last:border-0">
                  <td className="px-4 py-3"><Link href={`/marketing/automacoes/jornadas/${f.id}`} className="font-medium text-[#111] hover:underline">{f.name}</Link>
                    <span className="ml-2 text-[12px] text-[#888]">{f.version ? `v${f.version}` : 'não publicada'}</span></td>
                  <td className="px-4 py-3 text-[13px] text-[#555]">{f.triggers.filter(t => t.active).map(t => TRIGGER_LABEL[t.kind]).join(', ') || <span className="text-[#a33]">sem gatilho</span>}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${STATUS[f.status].cls}`}>{STATUS[f.status].label}</span></td>
                  <td className="px-4 py-3 text-[#444]">{runs[f.id] ?? 0}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-[13px]">
                    {f.status === 'ativo' ? <button type="button" onClick={() => void setStatus(f, 'pausado')} className="underline">Pausar</button>
                      : <button type="button" onClick={() => void setStatus(f, 'ativo')} className="underline">Ativar</button>}
                    {f.triggers.some(t => t.kind === 'manual' && t.active) && f.status === 'ativo' ? <button type="button" onClick={() => setIniciar(f)} className="ml-3 underline">Iniciar</button> : null}
                    <button type="button" onClick={() => void remove(f)} className="ml-3 text-[#a33] underline">Excluir</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </Page>
  )
}

/** Início manual em duas etapas: prévia (quantos contatos) e confirmação. */
function IniciarManual({ flow, onFechar }: { flow: Flow; onFechar: (msg?: string) => void }) {
  const { orgId } = useAuth()
  const [segs, setSegs] = useState<{ id: string; name: string }[]>([])
  const [seg, setSeg] = useState('')
  const [previa, setPrevia] = useState<{ contatos: number; aviso: string | null } | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    if (!orgId) return
    let vivo = true
    void supabase().from('segments').select('id, name').eq('workspace_id', orgId).order('name').then(x => { if (vivo) setSegs((x.data ?? []) as { id: string; name: string }[]) })
    return () => { vivo = false }
  }, [orgId])
  async function chamar(confirmar: boolean) {
    setErro(null)
    const r = await fetch('/api/marketing/automacoes/jornadas/iniciar', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jornada_id: flow.id, segmento_id: seg, confirmar, contatos_previstos: previa?.contatos }) }).catch(() => null)
    const d = (await r?.json().catch(() => ({}))) as { erro?: string; contatos?: number; aviso?: string | null; iniciadas?: number; ja_estavam?: number }
    if (!r?.ok) return setErro(d.erro ?? 'Não foi possível concluir.')
    if (!confirmar) return setPrevia({ contatos: d.contatos ?? 0, aviso: d.aviso ?? null })
    onFechar(`"${flow.name}": ${d.iniciadas ?? 0} contato(s) entraram na jornada${d.ja_estavam ? `, ${d.ja_estavam} já estavam nela` : ''}.`)
  }
  return (
    <Card title={`Iniciar "${flow.name}"`} className="mb-4">
      <div className="grid max-w-xl gap-3 text-[13px] text-[#555]">
        <select value={seg} onChange={e => { setSeg(e.target.value); setPrevia(null) }} aria-label="Público" className="h-9 rounded-lg border border-[#e2e2e2] bg-white px-2">
          <option value="">Escolha o público…</option>{segs.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {previa ? <p className="rounded-lg bg-[#fafafa] p-3 text-[#111]"><b>{previa.contatos}</b> contato(s) vão entrar na jornada agora. As regras de envio (consentimento, limite diário e horário) continuam valendo.{previa.aviso ? ` ${previa.aviso}` : ''}</p> : null}
        {erro ? <p role="alert" className="text-[#a33]">{erro}</p> : null}
        <div className="flex gap-2">
          {!previa ? <button type="button" disabled={!seg} onClick={() => void chamar(false)} className="h-9 rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white disabled:opacity-40">Ver prévia</button>
            : <button type="button" disabled={!previa.contatos || !!previa.aviso} onClick={() => void chamar(true)} className="h-9 rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white disabled:opacity-40">Confirmar e iniciar</button>}
          <button type="button" onClick={() => onFechar()} className="h-9 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">Cancelar</button>
        </div>
      </div>
    </Card>
  )
}
