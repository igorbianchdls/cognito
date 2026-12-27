'use client'

import '@xyflow/react/dist/style.css'
import Link from 'next/link'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '@clerk/nextjs'
import {
  Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, applyNodeChanges, useReactFlow, type Connection, type Edge, type EdgeChange, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react'
import { NODE_LABEL, PRIORIDADE_LABEL, outputs, validate, type FlowNode, type Graph, type NodeType } from '../../shared/fluxos'
import { CHANNEL_LABEL } from '@/products/crm/shared/rules'
import { deniedMessage, supabase, type Channel, type Tag } from '@/products/crm/frontend/data'
import { type FlowRow, type Stats, type Ctx, type BlockData, COLOR, GRUPOS, newId } from './editorComum'
import { NodeForm } from './FormularioBloco'
import { TriggersPanel } from './PainelGatilhos'

function defaults(type: NodeType, ctx: Ctx): FlowNode {
  const id = newId()
  switch (type) {
    case 'mensagem': return { id, type, texto: 'Escreva a mensagem…' }
    case 'pergunta': return { id, type, texto: 'Qual é o seu e-mail?', campo: 'email', validar: 'email' }
    case 'condicao': return { id, type, regra: { tipo: 'etiqueta', etiqueta: ctx.tags[0]?.id ?? '', tem: true } }
    case 'etiqueta': return { id, type, acao: 'colocar', etiqueta: ctx.tags[0]?.id ?? '' }
    case 'campo': return { id, type, campo: 'origem', valor: '' }
    case 'prioridade': return { id, type, prioridade: 'alta' }
    case 'esperar': return { id, type, minutos: 60 }
    case 'humano': return { id, type, texto: 'Já vou chamar alguém da equipe!' }
    case 'webhook': return { id, type, url: 'https://' }
    case 'ir_para': return { id, type, fluxo: ctx.flows[0]?.id ?? '' }
    case 'ia': return { id, type }
    case 'negocio': return { id, type, funil: ctx.pipelines[0]?.id ?? '', etapa: ctx.pipelines[0]?.stages[0]?.id ?? '', titulo: 'Negócio de {{nome}}' }
    case 'email': return { id, type, modelo: ctx.emails[0]?.id ?? '' }
    case 'sms': return { id, type, texto: '{{primeiro_nome}}, ' }
    case 'whatsapp': { const canal = ctx.channels.find(c => c.kind === 'whatsapp')?.id ?? ''; return { id, type, canal, modelo: ctx.waTemplates.find(t => t.channel_id === canal && t.status === 'aprovado')?.id ?? '' } }
    case 'ab': return { id, type, percentual: 50 }
    case 'esperar_ate': return { id, type, modo: 'hora', hora: '09:00' }
  }
}

function summary(n: FlowNode, tagName: (id: string) => string, names: (id: string) => string) {
  switch (n.type) {
    case 'email': return n.modelo ? `E-mail: ${names(n.modelo)}${n.assunto ? ` · "${n.assunto}"` : ''}` : 'Escolha o modelo de e-mail'
    case 'sms': return n.texto
    case 'whatsapp': return n.modelo ? `Modelo: ${names(n.modelo)}` : 'Escolha o modelo aprovado'
    case 'ab': return `Divide os contatos: ${n.percentual}% no caminho A e ${100 - n.percentual}% no B`
    case 'esperar_ate': return n.modo === 'hora' ? `Próximo ${n.hora}` : n.modo === 'data' ? `Até ${n.data ?? '(data)'} às ${n.hora}` : `${n.dias ? `${Math.abs(n.dias)} dia(s) ${n.dias < 0 ? 'antes de' : 'depois de'}` : 'No dia de'} {{${n.campo ?? 'campo'}}} às ${n.hora}`
    case 'mensagem': case 'pergunta': return n.texto
    case 'condicao': return n.regra.tipo === 'etiqueta' ? `${n.regra.tem ? 'Tem' : 'Não tem'} a etiqueta ${tagName(n.regra.etiqueta)}` : n.regra.tipo === 'campo' ? `Campo ${n.regra.campo} ${n.regra.operador.replace('_', ' ')} ${n.regra.valor ?? ''}` : n.regra.tipo === 'horario' ? (n.regra.dentro ? 'Dentro do horário' : 'Fora do horário') : `Canal ${CHANNEL_LABEL[n.regra.canal]}`
    case 'etiqueta': return `${n.acao === 'colocar' ? 'Colocar' : 'Tirar'} ${tagName(n.etiqueta)}`
    case 'prioridade': return `Prioridade ${PRIORIDADE_LABEL[n.prioridade].toLowerCase()}`
    case 'campo': return `${n.campo} = ${n.valor || '(vazio)'}`
    case 'esperar': return n.minutos >= 1440 && n.minutos % 1440 === 0 ? `${n.minutos / 1440} dia(s)` : n.minutos >= 60 && n.minutos % 60 === 0 ? `${n.minutos / 60} hora(s)` : `${n.minutos} min`
    case 'humano': return n.texto || 'Abre a conversa para a equipe'
    case 'webhook': return n.url
    case 'ir_para': return 'Continua em outra automação'
    case 'ia': return 'A IA responde com a base de conhecimento'
    case 'negocio': return n.titulo || 'Cria um negócio no funil'
  }
}

const Block = memo(function Block({ data, selected }: NodeProps<Node<BlockData>>) {
  const { node, isStart, stats, tagName, names } = data
  const outs = outputs(node)
  const single = outs.length === 1 && outs[0].handle === 'next'
  return (
    <div className={`w-[250px] rounded-xl border bg-white text-left shadow-sm ${selected ? 'border-[#111] ring-2 ring-[#111]/10' : 'border-[#e5e5ea]'}`}>
      <Handle type="target" position={Position.Left} id="in" className="!size-3 !border-2 !border-white !bg-[#8e8e93]" />
      <div className="flex items-center gap-1.5 rounded-t-xl px-3 py-1.5 text-[11.5px] font-semibold text-white" style={{ background: COLOR[node.type] }}>
        {NODE_LABEL[node.type]}{isStart ? <span className="ml-auto rounded bg-white/25 px-1.5 text-[10px]">INÍCIO</span> : null}
        {stats?.entrou ? <span className="ml-auto rounded bg-white/25 px-1.5 text-[10px]" title="Pessoas que passaram (30 dias)">▶ {stats.entrou}</span> : null}
      </div>
      <p className="line-clamp-3 whitespace-pre-wrap px-3 py-2 text-[12.5px] text-[#333]">{summary(node, tagName, names)}</p>
      {stats && (stats.enviou || stats.ignorado) ? <p className="px-3 pb-1.5 text-[11px] text-[#666]">{stats.enviou} enviado(s){stats.ignorado ? ` · ${stats.ignorado} fora das regras` : ''}</p> : null}
      {!single ? (
        <div className="border-t border-[#f2f2f4] py-1">
          {outs.map(o => (
            <div key={o.handle} className="relative px-3 py-1 text-right text-[12px] text-[#444]">
              {o.label}{(o.handle.startsWith('b:') || o.handle === 'a' || o.handle === 'b') && stats?.clicou[o.label ?? ''] ? <span className="ml-1 text-[#8e8e93]">({stats.clicou[o.label ?? '']})</span> : null}
              <Handle type="source" position={Position.Right} id={o.handle} className="!size-3 !border-2 !border-white !bg-[#111]" />
            </div>
          ))}
        </div>
      ) : <Handle type="source" position={Position.Right} id="next" className="!size-3 !border-2 !border-white !bg-[#111]" />}
      {stats?.erro ? <p className="rounded-b-xl bg-[#fdf2f2] px-3 py-1 text-[11px] text-[#a12b2b]">{stats.erro} erro(s)</p> : null}
    </div>
  )
})
const nodeTypes = { bloco: Block }

/** Sets where an output of a node goes (null removes the arrow). */
function connect(g: Graph, source: string, handle: string, target: string | null): Graph {
  return { ...g, nodes: g.nodes.map(n => {
    if (n.id !== source) return n
    if (handle.startsWith('b:') && n.type === 'mensagem') return { ...n, botoes: n.botoes?.map(b => (b.id === handle.slice(2) ? { ...b, next: target } : b)) }
    if (handle === 'sim' && n.type === 'condicao') return { ...n, sim: target }
    if (handle === 'nao' && n.type === 'condicao') return { ...n, nao: target }
    if (handle === 'a' && n.type === 'ab') return { ...n, a: target }
    if (handle === 'b' && n.type === 'ab') return { ...n, b: target }
    return 'next' in n || ['mensagem', 'pergunta', 'etiqueta', 'campo', 'prioridade', 'esperar', 'webhook', 'ia', 'negocio', 'email', 'sms', 'whatsapp', 'esperar_ate'].includes(n.type) ? { ...n, next: target } as FlowNode : n
  }) }
}
function removeNode(g: Graph, id: string): Graph {
  let out: Graph = { ...g, nodes: g.nodes.filter(n => n.id !== id), start: g.start === id ? null : g.start }
  for (const n of out.nodes) for (const o of outputs(n)) if (o.target === id) out = connect(out, n.id, o.handle, null)
  const positions = { ...(g.positions ?? {}) }; delete positions[id]
  return { ...out, positions }
}

export function FlowEditor({ flowId }: { flowId: string }) {
  return <ReactFlowProvider><Editor flowId={flowId} /></ReactFlowProvider>
}

function Editor({ flowId }: { flowId: string }) {
  const { orgId, isLoaded } = useAuth()
  const flowApi = useReactFlow()
  const [flow, setFlow] = useState<FlowRow | null>(null)
  const [graph, setGraph] = useState<Graph | null>(null)
  const [name, setName] = useState('')
  const [ctx, setCtx] = useState<Ctx>({ tags: [], flows: [], pipelines: [], emails: [], waTemplates: [], channels: [], segments: [], forms: [] })
  const [channels, setChannels] = useState<Channel[]>([])
  const [stats, setStats] = useState<Stats>({})
  const [selected, setSelected] = useState<string | null>(null)
  const [tab, setTab] = useState<'bloco' | 'gatilhos' | 'publicar'>('gatilhos')
  const [saving, setSaving] = useState<'salvo' | 'salvando' | 'erro'>('salvo')
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const dirty = useRef(false)

  useEffect(() => {
    if (!isLoaded || !orgId) return
    let live = true
    const since = new Date(Date.now() - 30 * 86400000).toISOString()
    void Promise.all([
      supabase().from('flows').select('id, name, status, draft, graph, version').eq('id', flowId).maybeSingle(),
      supabase().from('tags').select('id, name, color').eq('workspace_id', orgId).order('name'),
      supabase().from('flows').select('id, name').eq('workspace_id', orgId).neq('id', flowId).order('name'),
      supabase().from('channels').select('id, kind, name, external_id, display, status, provider, last_error, created_at').eq('workspace_id', orgId).order('created_at'),
      supabase().from('flow_events').select('node_id, kind, detail').eq('flow_id', flowId).gte('created_at', since).limit(20000),
      supabase().from('pipelines').select('id, name, pipeline_stages(id, name, position)').eq('workspace_id', orgId).order('position'),
      supabase().from('email_templates').select('id, name, subject').eq('workspace_id', orgId).order('name'),
      supabase().from('wa_templates').select('id, channel_id, name, status').eq('workspace_id', orgId).order('name'),
      supabase().from('segments').select('id, name').eq('workspace_id', orgId).order('name'),
      supabase().from('forms').select('id, name').eq('workspace_id', orgId).order('name'),
    ]).then(([f, t, fl, ch, ev, pl, em, wt, sg, fo]) => {
      if (!live) return
      const row = f.data as FlowRow | null
      if (!row) { setMessage({ text: 'Automação não encontrada.', error: true }); return }
      setFlow(row); setGraph(row.draft); setName(row.name)
      setCtx({ tags: (t.data ?? []) as Tag[], flows: (fl.data ?? []) as Ctx['flows'], emails: (em.data ?? []) as Ctx['emails'], waTemplates: (wt.data ?? []) as Ctx['waTemplates'],
        // Os blocos de modelo aprovado só saem pelo número oficial; os gatilhos usam a lista completa.
        channels: ((ch.data ?? []) as Channel[]).filter(c => c.provider !== 'evolution'), segments: (sg.data ?? []) as Ctx['segments'], forms: (fo.data ?? []) as Ctx['forms'],
        pipelines: ((pl.data ?? []) as { id: string; name: string; pipeline_stages: { id: string; name: string; position: number }[] }[]).map(p => ({ id: p.id, name: p.name, stages: [...p.pipeline_stages].sort((a, b) => a.position - b.position) })) })
      setChannels((ch.data ?? []) as Channel[])
      const s: Stats = {}
      for (const e of (ev.data ?? []) as { node_id: string | null; kind: string; detail: string | null }[]) {
        if (!e.node_id) continue
        const x = s[e.node_id] ??= { entrou: 0, erro: 0, enviou: 0, ignorado: 0, clicou: {} }
        if (e.kind === 'entrou') x.entrou++
        else if (e.kind === 'erro' || e.kind === 'falhou') x.erro++
        else if (e.kind === 'enviou') x.enviou++
        else if (e.kind === 'ignorado') x.ignorado++
        else if (e.kind === 'clicou' && e.detail) x.clicou[e.detail] = (x.clicou[e.detail] ?? 0) + 1
      }
      setStats(s)
    })
    return () => { live = false }
  }, [isLoaded, orgId, flowId])

  // Draft autosave.
  useEffect(() => {
    if (!graph || !dirty.current) return
    setSaving('salvando')
    const timer = setTimeout(async () => {
      const { error } = await supabase().from('flows').update({ draft: graph, name: name.trim() || 'Automação' }).eq('id', flowId)
      setSaving(error ? 'erro' : 'salvo')
      if (error) setMessage({ text: deniedMessage(error, 'Não foi possível salvar o rascunho.'), error: true })
    }, 700)
    return () => clearTimeout(timer)
  }, [graph, name, flowId])
  const change = useCallback((fn: (g: Graph) => Graph) => { dirty.current = true; setGraph(g => (g ? fn(g) : g)) }, [])

  const tagName = useCallback((id: string) => ctx.tags.find(t => t.id === id)?.name ?? '(etiqueta)', [ctx.tags])
  const names = useCallback((id: string) => ctx.emails.find(t => t.id === id)?.name ?? ctx.waTemplates.find(t => t.id === id)?.name ?? '(apagado)', [ctx.emails, ctx.waTemplates])
  // React Flow keeps its own node state (sizes, selection, drag); the graph is rebuilt into it when it changes.
  const [nodes, setNodes] = useState<Node<BlockData>[]>([])
  useEffect(() => {
    setNodes(prev => {
      const old = new Map(prev.map(n => [n.id, n]))
      return (graph?.nodes ?? []).map((n, i) => ({
        ...(old.get(n.id) ?? {}), id: n.id, type: 'bloco', position: graph?.positions?.[n.id] ?? old.get(n.id)?.position ?? { x: 60 + (i % 4) * 320, y: 60 + Math.floor(i / 4) * 240 },
        data: { node: n, isStart: graph?.start === n.id, stats: stats[n.id], tagName, names },
      }))
    })
  }, [graph, stats, tagName, names])
  const edges = useMemo<Edge[]>(() => (graph?.nodes ?? []).flatMap(n => outputs(n).filter(o => o.target).map(o => ({
    id: `${n.id}|${o.handle}`, source: n.id, sourceHandle: o.handle, target: o.target!, targetHandle: 'in', type: 'smoothstep',
    style: { strokeWidth: 2, stroke: '#b4b4bb' },
  }))), [graph])

  const onNodesChange = useCallback((changes: NodeChange<Node<BlockData>>[]) => {
    setNodes(ns => applyNodeChanges(changes, ns))
    for (const c of changes) {
      // Positions go to the graph when a drag ends (not on every pixel).
      if (c.type === 'position' && c.position && c.dragging === false) { const p = c.position; change(g => ({ ...g, positions: { ...(g.positions ?? {}), [c.id]: { x: Math.round(p.x), y: Math.round(p.y) } } })) }
      if (c.type === 'select' && c.selected) { setSelected(c.id); setTab('bloco') }
      if (c.type === 'remove') { change(g => removeNode(g, c.id)); setSelected(s => (s === c.id ? null : s)) }
    }
  }, [change])
  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    for (const c of changes) if (c.type === 'remove') { const [source, handle] = c.id.split('|'); change(g => connect(g, source, handle, null)) }
  }, [change])
  const onConnect = useCallback((c: Connection) => { if (c.source && c.target && c.source !== c.target) change(g => connect(g, c.source, c.sourceHandle ?? 'next', c.target)) }, [change])

  function add(type: NodeType) {
    const node = defaults(type, ctx)
    const center = flowApi.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
    change(g => ({ ...g, start: g.start ?? node.id, nodes: [...g.nodes, node], positions: { ...(g.positions ?? {}), [node.id]: { x: Math.round(center.x - 125), y: Math.round(center.y - 60) } } }))
    setSelected(node.id); setTab('bloco')
  }
  async function publish() {
    if (!graph || !flow) return
    const problems = validate(graph)
    if (problems.length) return setMessage({ text: 'Antes de publicar: ' + problems.join(' '), error: true })
    const { error } = await supabase().from('flows').update({ draft: graph, graph, name: name.trim() || 'Automação', status: 'ativo', version: flow.version + 1, published_at: new Date().toISOString() }).eq('id', flowId)
    if (error) return setMessage({ text: deniedMessage(error, 'Não foi possível publicar.'), error: true })
    setFlow({ ...flow, graph, status: 'ativo', version: flow.version + 1 }); dirty.current = false; setSaving('salvo')
    setMessage({ text: `Publicada (versão ${flow.version + 1}). Quem já está na automação continua na versão nova a partir do próximo passo.` })
  }
  async function pause() {
    if (!flow) return
    const status = flow.status === 'ativo' ? 'pausado' : 'ativo'
    if (status === 'ativo' && !flow.version) return publish()
    const { error } = await supabase().from('flows').update({ status }).eq('id', flowId)
    if (!error) setFlow({ ...flow, status })
    setMessage(error ? { text: deniedMessage(error, 'Não foi possível mudar.'), error: true } : { text: status === 'ativo' ? 'Automação ativa.' : 'Automação pausada: ninguém novo entra e quem está nela para.' })
  }

  if (!graph || !flow) return <div className="p-8 text-[14px] text-[#666]">{message?.text ?? 'Carregando…'}</div>
  const node = graph.nodes.find(n => n.id === selected) ?? null
  const changed = JSON.stringify({ ...graph, positions: undefined }) !== JSON.stringify({ ...(flow.graph ?? {}), positions: undefined })
  return (
    <div className="flex h-[calc(100dvh-var(--app-header-h))] min-h-0 flex-col bg-white">
      <header className="flex flex-wrap items-center gap-2 border-b border-[#ececef] px-3 py-2">
        <Link href="/automacoes/jornadas" className="rounded-md px-2 py-1 text-[13px] text-[#555] hover:bg-[#f2f2f4]">← Jornadas</Link>
        <input value={name} onChange={e => { dirty.current = true; setName(e.target.value) }} aria-label="Nome da automação" className="min-w-0 flex-1 rounded-md px-2 py-1 text-[15px] font-semibold outline-none hover:bg-[#f7f7f8] focus:bg-[#f7f7f8]" />
        <span className="text-[12px] text-[#8e8e93]">{saving === 'salvando' ? 'Salvando…' : saving === 'erro' ? 'Não salvo' : 'Rascunho salvo'}</span>
        <details className="relative">
          <summary className="flex h-8 cursor-pointer list-none items-center rounded-lg border border-[#e2e2e2] px-3 text-[13px]">+ Bloco</summary>
          <div className="absolute right-0 z-20 mt-1 grid max-h-[70vh] w-60 gap-0.5 overflow-y-auto rounded-xl border border-[#e5e5ea] bg-white p-1 shadow-lg">
            {GRUPOS.map(g => (
              <div key={g.titulo}>
                <p className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-[#8e8e93]">{g.titulo}</p>
                {g.tipos.map(t => (
                  <button key={t} type="button" onClick={e => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; add(t) }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-[#f2f2f4]"><span className="size-2.5 rounded-full" style={{ background: COLOR[t] }} />{NODE_LABEL[t]}</button>
                ))}
              </div>
            ))}
          </div>
        </details>
        <button type="button" onClick={() => void pause()} className="h-8 rounded-lg border border-[#e2e2e2] px-3 text-[13px]">{flow.status === 'ativo' ? 'Pausar' : 'Ativar'}</button>
        <button type="button" onClick={() => void publish()} className="h-8 rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white">{flow.version ? (changed ? 'Publicar alterações' : 'Publicada') : 'Publicar'}</button>
      </header>
      {message ? <p role={message.error ? 'alert' : 'status'} className={`border-b px-4 py-2 text-[13px] ${message.error ? 'border-[#f3d2d2] bg-[#fdf6f6] text-[#8a2b2b]' : 'border-[#ececef] bg-[#f7f7f8]'}`}>{message.text}</p> : null}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 bg-[#fafafb]">
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
            onPaneClick={() => setSelected(null)} fitView fitViewOptions={{ padding: 0.2, maxZoom: 1 }} deleteKeyCode={['Backspace', 'Delete']} proOptions={{ hideAttribution: true }}>
            <Background gap={20} color="#e5e5ea" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <aside className="hidden w-[340px] shrink-0 flex-col border-l border-[#ececef] md:flex">
          <div role="tablist" className="flex border-b border-[#ececef] text-[13px]">
            {([['bloco', 'Bloco'], ['gatilhos', 'Gatilhos'], ['publicar', 'Como funciona']] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`flex-1 py-2.5 ${tab === id ? 'border-b-2 border-[#111] font-medium' : 'text-[#8e8e93]'}`}>{label}</button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {tab === 'bloco' ? (node ? <NodeForm key={node.id} node={node} ctx={ctx} isStart={graph.start === node.id}
              onChange={n => change(g => ({ ...g, nodes: g.nodes.map(x => (x.id === n.id ? n : x)) }))}
              onStart={() => change(g => ({ ...g, start: node.id }))} onRemove={() => { change(g => removeNode(g, node.id)); setSelected(null) }} />
              : <p className="text-[13px] text-[#8e8e93]">Clique num bloco para editar. Arraste da bolinha preta à direita de um bloco até outro para ligar.</p>) : null}
            {tab === 'gatilhos' ? <TriggersPanel flowId={flowId} channels={channels} ctx={ctx} onMessage={setMessage} /> : null}
            {tab === 'publicar' ? <Help /> : null}
          </div>
        </aside>
      </div>
    </div>
  )
}

function Help() {
  return (
    <div className="grid gap-2 text-[13px] text-[#444]">
      <p><b>Rascunho e publicação.</b> As mudanças ficam no rascunho (salvo sozinho). Só a versão publicada roda.</p>
      <p><b>Textos com dados do contato:</b> use {'{{nome}}'}, {'{{primeiro_nome}}'}, {'{{email}}'}, {'{{telefone}}'} ou qualquer campo, como {'{{tamanho}}'}.</p>
      <p><b>Botões:</b> até 3 viram botões no WhatsApp; de 4 a 10 viram uma lista. No Instagram e Messenger, respostas rápidas.</p>
      <p><b>Janela de 24 h:</b> a automação só envia enquanto a janela da Meta está aberta. Esperas longas podem terminar fora dela.</p>
      <p><b>Um fluxo por vez:</b> quando um gatilho de conversa inicia uma automação, a anterior daquele contato para. Gatilhos de marketing (público, etiqueta, formulário, data, compra no ERP, contato novo, lead de anúncio, manual) não interrompem nada: só impedem entrar duas vezes na mesma jornada ao mesmo tempo.</p>
      <p><b>E-mail, SMS e WhatsApp (modelo):</b> só vão para quem tem consentimento no canal, respeitando o limite por pessoa a cada 24 h e o horário permitido (fora dele, a jornada espera). Regras em Automações → E-mail → Configurações.</p>
      <p><b>Teste A/B:</b> cada contato cai sempre no mesmo lado; os números de cada lado aparecem no bloco.</p>
    </div>
  )
}
