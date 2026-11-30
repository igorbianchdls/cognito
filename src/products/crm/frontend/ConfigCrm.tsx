'use client'
// Configurações do CRM completo: campos personalizados, motivos de perda, pontuação de contatos e webhooks de saída.
import { useEffect, useState } from 'react'
import { Card } from '@/products/analytics/frontend/ui'
import { TIPO_ROTULO, TIPOS_CAMPO } from '../shared/campos'
import { crm, dataHora, useCrm } from './api'

const ENT = { contato: 'Contatos', empresa: 'Empresas', negocio: 'Negócios' } as const
const cls = 'h-9 rounded-lg border border-[#e2e2e2] bg-white px-2.5 text-[13px]'

export function CamposCard() {
  const r = useCrm<{ campos: { id: string; entidade: keyof typeof ENT; chave: string; nome: string; tipo: string; opcoes?: string[]; obrigatorio?: boolean }[] }>('/campos')
  const [novo, setNovo] = useState({ entidade: 'contato', nome: '', tipo: 'texto', opcoes: '', obrigatorio: false })
  const [msg, setMsg] = useState<string | null>(null)
  return <Card title="Campos personalizados">
    <p className="mb-3 text-[13px] text-[#666]">Informações próprias do seu negócio nas fichas (ex.: plano, data de aniversário, segmento). Aparecem nas telas, na API e no conector.</p>
    {(Object.keys(ENT) as (keyof typeof ENT)[]).map(e => { const cs = (r.dados?.campos ?? []).filter(c => c.entidade === e); return cs.length ? <div key={e} className="mb-2">
      <p className="text-[12px] font-semibold uppercase tracking-wide text-[#8e8e93]">{ENT[e]}</p>
      <ul className="grid gap-1 text-[13px]">{cs.map(c => <li key={c.id} className="flex items-center gap-2"><span className="flex-1">{c.nome}{c.obrigatorio ? <span className="text-[#a33]"> *</span> : null}
        <span className="ml-1 text-[12px] text-[#8e8e93]">{TIPO_ROTULO[c.tipo as keyof typeof TIPO_ROTULO]}{c.opcoes?.length ? `: ${c.opcoes.join(', ')}` : ''} · {c.chave}</span></span>
        <button type="button" aria-label={`Excluir ${c.nome}`} onClick={async () => { if (!window.confirm(`Tirar o campo "${c.nome}" das fichas? Os valores ficam guardados.`)) return; try { await crm('DELETE', `/campos/${c.id}`); r.recarregar() } catch (x) { setMsg((x as Error).message) } }} className="text-[#c7c7cc] hover:text-[#a33]">✕</button></li>)}</ul>
    </div> : null })}
    <form className="mt-2 grid gap-2" onSubmit={async e => {
      e.preventDefault(); if (!novo.nome.trim()) return
      try { await crm('PUT', '/campos', { entidade: novo.entidade, nome: novo.nome.trim(), tipo: novo.tipo, obrigatorio: novo.obrigatorio, ...(novo.opcoes.trim() ? { opcoes: novo.opcoes.split(',').map(s => s.trim()).filter(Boolean) } : {}) })
        setNovo({ ...novo, nome: '', opcoes: '' }); setMsg('Campo criado.'); r.recarregar() } catch (x) { setMsg((x as Error).message) }
    }}>
      <div className="flex flex-wrap gap-2">
        <select value={novo.entidade} onChange={e => setNovo({ ...novo, entidade: e.target.value })} aria-label="Onde" className={cls}>{Object.entries(ENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} placeholder="Nome do campo" aria-label="Nome do campo" className={`${cls} min-w-0 flex-1`} />
        <select value={novo.tipo} onChange={e => setNovo({ ...novo, tipo: e.target.value })} aria-label="Tipo" className={cls}>{TIPOS_CAMPO.map(t => <option key={t} value={t}>{TIPO_ROTULO[t]}</option>)}</select>
      </div>
      {['opcao', 'multipla'].includes(novo.tipo) ? <input value={novo.opcoes} onChange={e => setNovo({ ...novo, opcoes: e.target.value })} placeholder="Opções separadas por vírgula (ex.: Básico, Pro, Empresa)" aria-label="Opções" className={cls} /> : null}
      <div className="flex items-center gap-3"><label className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={novo.obrigatorio} onChange={e => setNovo({ ...novo, obrigatorio: e.target.checked })} />Obrigatório</label>
        <button type="submit" className="ml-auto h-9 rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white">Adicionar campo</button></div>
    </form>
    {msg ? <p role="status" className="mt-2 text-[13px] text-[#555]">{msg}</p> : null}
  </Card>
}

export function MotivosCard() {
  const r = useCrm<{ motivos: { nome: string; negocios: number }[] }>('/motivos-perda')
  const [texto, setTexto] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  // Preenche uma vez, quando os motivos chegam (durante a renderização, sem efeito).
  if (r.dados && texto === null) setTexto(r.dados.motivos.map(m => m.nome).join('\n'))
  return <Card title="Motivos de perda">
    <p className="mb-2 text-[13px] text-[#666]">Aparecem para escolher ao marcar um negócio como perdido, e o relatório mostra quanto se perde por cada um. Um por linha.</p>
    <textarea value={texto ?? ''} onChange={e => setTexto(e.target.value)} rows={5} aria-label="Motivos de perda" placeholder={'Preço\nConcorrente\nSem resposta\nSem orçamento'} className="w-full rounded-lg border border-[#e2e2e2] px-3 py-2 text-[13px]" />
    <button type="button" onClick={async () => { try { await crm('PUT', '/motivos-perda', { motivos: (texto ?? '').split('\n').map(s => s.trim()).filter(Boolean) }); setMsg('Motivos salvos.'); r.recarregar() } catch (x) { setMsg((x as Error).message) } }}
      className="mt-2 h-9 rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white">Salvar</button>
    {msg ? <p role="status" className="mt-2 text-[13px] text-[#555]">{msg}</p> : null}
  </Card>
}

type Regra = { nome: string; pontos: number; campo: string; op: string; valor: string }
const CONDICOES: { campo: string; op: string; rotulo: string; valor?: 'etiqueta' | 'texto' | 'numero' | 'dias' }[] = [
  { campo: 'etiqueta', op: 'tem', rotulo: 'Tem a etiqueta', valor: 'etiqueta' }, { campo: 'comprou', op: 'sim', rotulo: 'Comprou' }, { campo: 'total_gasto', op: 'maior', rotulo: 'Gastou mais de (R$)', valor: 'numero' },
  { campo: 'negocio', op: 'aberto', rotulo: 'Tem negócio aberto' }, { campo: 'negocio', op: 'ganho', rotulo: 'Tem negócio ganho' }, { campo: 'origem', op: 'igual', rotulo: 'Origem é', valor: 'texto' },
  { campo: 'ultima_mensagem', op: 'ha_menos', rotulo: 'Escreveu há menos de (dias)', valor: 'dias' }, { campo: 'ultima_mensagem', op: 'ha_mais', rotulo: 'Sem escrever há mais de (dias)', valor: 'dias' },
  { campo: 'email', op: 'preenchido', rotulo: 'Tem e-mail' }, { campo: 'telefone', op: 'preenchido', rotulo: 'Tem telefone' }, { campo: 'reembolsou', op: 'sim', rotulo: 'Pediu reembolso' },
]
export function PontuacaoCard() {
  const r = useCrm<{ regras: { nome: string; pontos: number; regras: { condicoes: { campo: string; op: string; valor?: string | number }[] } }[]; calculado_em?: string }>('/pontuacao')
  const tags = useCrm<{ etiquetas: { id: string; nome: string }[] }>('/etiquetas')
  const [regras, setRegras] = useState<Regra[] | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  if (r.dados && !regras) setRegras(r.dados.regras.map(x => { const c = x.regras.condicoes[0] ?? { campo: 'comprou', op: 'sim' }; return { nome: x.nome, pontos: x.pontos, campo: c.campo, op: c.op, valor: c.valor === undefined ? '' : String(c.valor) } }))
  const chave = (x: { campo: string; op: string }) => `${x.campo}:${x.op}`
  async function salvar() {
    try {
      const out = await crm<{ contatos_alterados: number }>('PUT', '/pontuacao', { regras: (regras ?? []).map(x => { const d = CONDICOES.find(c => chave(c) === chave(x))!
        return { nome: x.nome.trim() || d.rotulo, pontos: x.pontos, regras: { modo: 'todas', condicoes: [{ campo: x.campo, op: x.op, ...(d.valor ? { valor: d.valor === 'numero' || d.valor === 'dias' ? Number(x.valor) : x.valor } : {}) }] } } }) })
      setMsg(`Regras salvas. ${out.contatos_alterados} contato(s) com a pontuação atualizada.`); r.recarregar()
    } catch (x) { setMsg((x as Error).message) }
  }
  return <Card title="Pontuação de contatos">
    <p className="mb-2 text-[13px] text-[#666]">Pontos para priorizar quem está mais quente. A soma aparece na ficha e ordena a lista de contatos; recalcula sozinha a cada hora.</p>
    <ul className="grid gap-1.5">{(regras ?? []).map((x, i) => { const d = CONDICOES.find(c => chave(c) === chave(x)); return <li key={i} className="flex flex-wrap items-center gap-1.5 text-[13px]">
      <select value={chave(x)} onChange={e => { const [campo, op] = e.target.value.split(':'); setRegras(regras!.map((y, j) => j === i ? { ...y, campo, op, valor: '' } : y)) }} aria-label="Condição" className={`${cls} min-w-0 flex-1`}>{CONDICOES.map(c => <option key={chave(c)} value={chave(c)}>{c.rotulo}</option>)}</select>
      {d?.valor === 'etiqueta' ? <select value={x.valor} onChange={e => setRegras(regras!.map((y, j) => j === i ? { ...y, valor: e.target.value } : y))} aria-label="Etiqueta" className={cls}><option value="">Etiqueta…</option>{(tags.dados?.etiquetas ?? []).map(t => <option key={t.id} value={t.id}>{t.nome}</option>)}</select>
        : d?.valor ? <input value={x.valor} onChange={e => setRegras(regras!.map((y, j) => j === i ? { ...y, valor: e.target.value } : y))} aria-label="Valor" className={`${cls} w-24`} /> : null}
      <input type="number" value={x.pontos} onChange={e => setRegras(regras!.map((y, j) => j === i ? { ...y, pontos: Number(e.target.value) } : y))} aria-label="Pontos" className={`${cls} w-20`} />
      <span className="text-[12px] text-[#8e8e93]">pts</span>
      <button type="button" aria-label="Tirar regra" onClick={() => setRegras(regras!.filter((_, j) => j !== i))} className="text-[#c7c7cc] hover:text-[#a33]">✕</button></li> })}</ul>
    <div className="mt-2 flex items-center gap-2"><button type="button" onClick={() => setRegras([...(regras ?? []), { nome: '', pontos: 10, campo: 'comprou', op: 'sim', valor: '' }])} className="text-[13px] text-[#2563eb] underline">+ regra</button>
      <button type="button" onClick={() => void salvar()} className="ml-auto h-9 rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white">Salvar e recalcular</button></div>
    {r.dados?.calculado_em ? <p className="mt-1 text-[12px] text-[#8e8e93]">Último cálculo: {dataHora(r.dados.calculado_em)}</p> : null}
    {msg ? <p role="status" className="mt-2 text-[13px] text-[#555]">{msg}</p> : null}
  </Card>
}

type Webhook = { id: string; url: string; eventos: string[]; ativo: boolean; ultima_entrega?: { em: string; status?: number; erro?: string } }
export function WebhooksCard() {
  const r = useCrm<{ webhooks: Webhook[]; eventos_disponiveis: string[] }>('/webhooks')
  const [url, setUrl] = useState('')
  const [eventos, setEventos] = useState<string[]>(['contato.criado', 'negocio.ganho'])
  const [segredo, setSegredo] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const todos = r.dados?.eventos_disponiveis ?? []
  return <Card title="Webhooks">
    <p className="mb-2 text-[13px] text-[#666]">Avise outro sistema (Zapier, Make, n8n, seu site) quando algo acontece no CRM. Cada aviso vai assinado; veja como conferir em <a href="/desenvolvedores/crm#webhooks-de-saida" target="_blank" rel="noreferrer" className="underline">Documentação</a>.</p>
    {segredo ? <div role="status" className="mb-2 rounded-lg border border-[#f0e2b6] bg-[#fffaf0] p-2.5 text-[12.5px]">Segredo deste webhook (aparece só agora; guarde-o): <code className="break-all font-mono">{segredo}</code></div> : null}
    <ul className="grid gap-1.5">{(r.dados?.webhooks ?? []).map(w => <li key={w.id} className="rounded-lg border border-[#ececef] px-3 py-2 text-[13px]">
      <p className="flex items-center gap-2"><code className="min-w-0 flex-1 truncate font-mono text-[12px]">{w.url}</code>
        <button type="button" onClick={async () => { try { const t = await crm<{ entregue: boolean; status?: number; erro?: string }>('POST', `/webhooks/${w.id}/testar`); setMsg(t.entregue ? `Teste entregue (${t.status}).` : `Teste falhou: ${t.erro}`); r.recarregar() } catch (x) { setMsg((x as Error).message) } }} className="text-[12px] underline">Testar</button>
        <button type="button" onClick={async () => { try { await crm('PATCH', `/webhooks/${w.id}`, { ativo: !w.ativo }); r.recarregar() } catch (x) { setMsg((x as Error).message) } }} className="text-[12px] underline">{w.ativo ? 'Pausar' : 'Ativar'}</button>
        <button type="button" aria-label="Excluir webhook" onClick={async () => { if (!window.confirm('Excluir este webhook?')) return; try { await crm('DELETE', `/webhooks/${w.id}`); r.recarregar() } catch (x) { setMsg((x as Error).message) } }} className="text-[#c7c7cc] hover:text-[#a33]">✕</button></p>
      <p className="text-[12px] text-[#8e8e93]">{w.ativo ? '' : 'Pausado · '}{w.eventos.join(', ')}{w.ultima_entrega ? ` · último: ${dataHora(w.ultima_entrega.em)} ${w.ultima_entrega.erro ? `— ${w.ultima_entrega.erro}` : `(${w.ultima_entrega.status})`}` : ''}</p>
    </li>)}</ul>
    <form className="mt-2 grid gap-2" onSubmit={async e => {
      e.preventDefault()
      try { const c = await crm<{ segredo: string }>('POST', '/webhooks', { url: url.trim(), eventos }); setSegredo(c.segredo); setUrl(''); r.recarregar() } catch (x) { setMsg((x as Error).message) }
    }}>
      <input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" aria-label="Endereço do webhook" className={cls} />
      <div className="flex flex-wrap gap-1.5">{todos.map(ev => { const on = eventos.includes(ev); return <button key={ev} type="button" aria-pressed={on} onClick={() => setEventos(on ? eventos.filter(x => x !== ev) : [...eventos, ev])}
        className={`rounded-full border px-2 py-0.5 font-mono text-[11.5px] ${on ? 'border-[#111] bg-[#111] text-white' : 'border-[#e2e2e2]'}`}>{ev}</button> })}</div>
      <button type="submit" disabled={!url.trim() || !eventos.length} className="h-9 w-fit rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white disabled:opacity-40">Adicionar webhook</button>
    </form>
    {msg ? <p role="status" className="mt-2 text-[13px] text-[#555]">{msg}</p> : null}
  </Card>
}

type RegraVenda = { id: string; nome: string; ativa: boolean; gatilho: string; quando: string; funil_id?: string; etapa_id?: string; dias?: number; acoes: Record<string, unknown>[]; execucoes: number; ultima_execucao?: string }
type FunilOpc = { id: string; nome: string; etapas: { id: string; nome: string }[] }
const GATILHO: Record<string, string> = { criado: 'Negócio criado', entrou_etapa: 'Entrou na etapa', ganho: 'Negócio ganho', perdido: 'Negócio perdido', parado: 'Parado sem atividade' }
export function RegrasCard() {
  const r = useCrm<{ regras: RegraVenda[] }>('/regras')
  const funis = useCrm<{ funis: FunilOpc[] }>('/funis')
  const automacoes = useCrm<{ automacoes: { id: string; nome: string; situacao: string }[] }>('/automacoes')
  const vazio = { id: '', nome: '', gatilho: 'entrou_etapa', funil_id: '', etapa_id: '', dias: 7, acao: 'criar_atividade', atividade: 'ligacao', titulo: 'Ligar para {{primeiro_nome}}', em_dias: 1, etiqueta: '', automacao_id: '' }
  const [f, setF] = useState<typeof vazio | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const etapas = (funis.dados?.funis ?? []).flatMap(p => p.etapas.map(e => ({ ...e, funil: p.nome, funil_id: p.id })))
  async function salvar() {
    if (!f) return
    const acao = f.acao === 'criar_atividade' ? { tipo: 'criar_atividade', atividade: f.atividade, titulo: f.titulo, em_dias: f.em_dias } : f.acao === 'etiquetar' ? { tipo: 'etiquetar', etiqueta: f.etiqueta } : { tipo: 'iniciar_automacao', automacao_id: f.automacao_id }
    try {
      await crm('PUT', '/regras', { ...(f.id ? { id: f.id } : {}), nome: f.nome.trim() || `${GATILHO[f.gatilho]} → ${f.acao === 'criar_atividade' ? 'atividade' : f.acao === 'etiquetar' ? 'etiqueta' : 'automação'}`, gatilho: f.gatilho,
        funil_id: f.gatilho === 'entrou_etapa' ? etapas.find(e => e.id === f.etapa_id)?.funil_id ?? null : f.funil_id || null, etapa_id: f.gatilho === 'entrou_etapa' ? f.etapa_id : null, dias: f.gatilho === 'parado' ? f.dias : null, acoes: [acao] })
      setF(null); setMsg('Regra salva. Ela vale para o que acontecer daqui em diante.'); r.recarregar()
    } catch (x) { setMsg((x as Error).message) }
  }
  return <Card title="Regras automáticas de vendas">
    <p className="mb-2 text-[13px] text-[#666]">Quando um negócio muda, o CRM age sozinho: agenda a próxima atividade, etiqueta o contato ou inicia uma automação (que pode mandar mensagem).</p>
    <ul className="grid gap-1.5">{(r.dados?.regras ?? []).map(x => <li key={x.id} className="rounded-lg border border-[#ececef] px-3 py-2 text-[13px]">
      <p className="flex items-center gap-2"><b className="flex-1 font-medium">{x.nome}</b>
        <button type="button" onClick={async () => { try { await crm('PUT', '/regras', { id: x.id, nome: x.nome, gatilho: x.gatilho, funil_id: x.funil_id ?? null, etapa_id: x.etapa_id ?? null, dias: x.dias ?? null, acoes: x.acoes, ativa: !x.ativa }); r.recarregar() } catch (e) { setMsg((e as Error).message) } }} className="text-[12px] underline">{x.ativa ? 'Pausar' : 'Ativar'}</button>
        <button type="button" aria-label={`Excluir ${x.nome}`} onClick={async () => { if (!window.confirm('Excluir esta regra?')) return; try { await crm('DELETE', `/regras/${x.id}`); r.recarregar() } catch (e) { setMsg((e as Error).message) } }} className="text-[#c7c7cc] hover:text-[#a33]">✕</button></p>
      <p className="text-[12px] text-[#8e8e93]">{x.ativa ? '' : 'Pausada · '}Quando: {x.quando} · rodou {x.execucoes}×{x.ultima_execucao ? `, a última em ${dataHora(x.ultima_execucao)}` : ''}</p>
    </li>)}</ul>
    {f ? <form className="mt-2 grid gap-2 rounded-lg bg-[#f7f7f8] p-3 text-[13px]" onSubmit={e => { e.preventDefault(); void salvar() }}>
      <input value={f.nome} onChange={e => setF({ ...f, nome: e.target.value })} placeholder="Nome (opcional)" aria-label="Nome da regra" className={cls} />
      <div className="flex flex-wrap gap-2"><span className="self-center text-[#636366]">Quando</span>
        <select value={f.gatilho} onChange={e => setF({ ...f, gatilho: e.target.value })} aria-label="Quando" className={cls}>{Object.entries(GATILHO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {f.gatilho === 'entrou_etapa' ? <select value={f.etapa_id} onChange={e => setF({ ...f, etapa_id: e.target.value })} aria-label="Etapa" className={cls}><option value="">Etapa…</option>{etapas.map(e => <option key={e.id} value={e.id}>{e.funil} · {e.nome}</option>)}</select>
          : <select value={f.funil_id} onChange={e => setF({ ...f, funil_id: e.target.value })} aria-label="Funil" className={cls}><option value="">Qualquer funil</option>{funis.dados?.funis.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}</select>}
        {f.gatilho === 'parado' ? <label className="flex items-center gap-1">há <input type="number" min={1} max={365} value={f.dias} onChange={e => setF({ ...f, dias: Number(e.target.value) || 7 })} aria-label="Dias" className={`${cls} w-16`} /> dias</label> : null}
      </div>
      <div className="flex flex-wrap gap-2"><span className="self-center text-[#636366]">Então</span>
        <select value={f.acao} onChange={e => setF({ ...f, acao: e.target.value })} aria-label="Então" className={cls}><option value="criar_atividade">Agendar atividade</option><option value="etiquetar">Etiquetar o contato</option><option value="iniciar_automacao">Iniciar automação</option></select>
        {f.acao === 'criar_atividade' ? <>
          <select value={f.atividade} onChange={e => setF({ ...f, atividade: e.target.value })} aria-label="Tipo de atividade" className={cls}>{Object.entries({ ligacao: 'Ligação', reuniao: 'Reunião', email: 'E-mail', tarefa: 'Tarefa', visita: 'Visita', mensagem: 'Mensagem' }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <input value={f.titulo} onChange={e => setF({ ...f, titulo: e.target.value })} aria-label="Título da atividade" className={`${cls} min-w-0 flex-1`} />
          <label className="flex items-center gap-1">em <input type="number" min={0} max={365} value={f.em_dias} onChange={e => setF({ ...f, em_dias: Number(e.target.value) || 0 })} aria-label="Em dias" className={`${cls} w-14`} /> dia(s), para o dono do negócio</label></> : null}
        {f.acao === 'etiquetar' ? <input value={f.etiqueta} onChange={e => setF({ ...f, etiqueta: e.target.value })} placeholder="Etiqueta" aria-label="Etiqueta" className={cls} /> : null}
        {f.acao === 'iniciar_automacao' ? <select value={f.automacao_id} onChange={e => setF({ ...f, automacao_id: e.target.value })} aria-label="Automação" className={cls}><option value="">Automação…</option>{automacoes.dados?.automacoes.map(a => <option key={a.id} value={a.id}>{a.nome}{a.situacao !== 'ativo' ? ' (não ativa)' : ''}</option>)}</select> : null}
      </div>
      <div className="flex gap-2"><button type="submit" className="h-9 rounded-lg bg-[#111] px-4 text-white">Salvar regra</button><button type="button" onClick={() => setF(null)} className="h-9 rounded-lg border border-[#e2e2e2] px-4">Cancelar</button></div>
    </form> : <button type="button" onClick={() => setF(vazio)} className="mt-2 h-9 rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white">Nova regra</button>}
    {msg ? <p role="status" className="mt-2 text-[13px] text-[#555]">{msg}</p> : null}
  </Card>
}

type Form = { id: string; nome: string; titulo?: string; funil_id?: string; etapa_id?: string; etiqueta?: string; automacao_id?: string; mensagem_sucesso?: string; ativo: boolean; envios: number; link: string; envio_api: string; campos: unknown[] }
export function FormulariosCard() {
  const r = useCrm<{ formularios: Form[] }>('/formularios')
  const funis = useCrm<{ funis: FunilOpc[] }>('/funis')
  const [novo, setNovo] = useState<{ nome: string; funil_id: string; etiqueta: string; mensagem_sucesso: string } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const codigo = (x: Form) => `<form action="${x.envio_api}" method="post">\n  <input name="nome" placeholder="Nome" required>\n  <input name="email" type="email" placeholder="E-mail" required>\n  <input name="telefone" placeholder="WhatsApp">\n  <textarea name="mensagem"></textarea>\n  <input name="site" style="display:none" tabindex="-1" autocomplete="off">\n  <button>Enviar</button>\n</form>`
  return <Card title="Formulários de captura">
    <p className="mb-2 text-[13px] text-[#666]">Uma página para divulgar (anúncios, bio, QR code) ou um formulário no seu site: cada envio vira contato com a origem e as UTMs, ganha a etiqueta e abre o negócio no funil.</p>
    <ul className="grid gap-1.5">{(r.dados?.formularios ?? []).map(x => <li key={x.id} className="rounded-lg border border-[#ececef] px-3 py-2 text-[13px]">
      <p className="flex items-center gap-2"><b className="flex-1 font-medium">{x.nome}</b><span className="text-[12px] text-[#8e8e93]">{x.envios} envio(s)</span>
        <button type="button" aria-label={`Excluir ${x.nome}`} onClick={async () => { if (!window.confirm('Excluir este formulário? O link deixa de funcionar.')) return; try { await crm('DELETE', `/formularios/${x.id}`); r.recarregar() } catch (e) { setMsg((e as Error).message) } }} className="text-[#c7c7cc] hover:text-[#a33]">✕</button></p>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px]"><a href={x.link} target="_blank" rel="noreferrer" className="break-all text-[#2563eb] underline">{x.link}</a>
        <button type="button" onClick={() => void navigator.clipboard?.writeText(x.link).then(() => setMsg('Link copiado.'))} className="underline">Copiar link</button>
        <button type="button" onClick={() => void navigator.clipboard?.writeText(codigo(x)).then(() => setMsg('Código copiado: cole no HTML do seu site.'))} className="underline">Copiar código do site</button></p>
      <p className="text-[12px] text-[#8e8e93]">{[x.etiqueta && `etiqueta ${x.etiqueta}`, x.funil_id && `negócio em ${funis.dados?.funis.find(p => p.id === x.funil_id)?.nome ?? 'funil'}`, !x.ativo && 'pausado'].filter(Boolean).join(' · ')}</p>
    </li>)}</ul>
    {novo ? <form className="mt-2 grid gap-2 text-[13px]" onSubmit={async e => {
      e.preventDefault()
      try { const c = await crm<{ link: string }>('PUT', '/formularios', { nome: novo.nome.trim() || 'Site', funil_id: novo.funil_id || null, etiqueta: novo.etiqueta.trim() || null, mensagem_sucesso: novo.mensagem_sucesso.trim() || null }); setNovo(null); setMsg(`Formulário criado: ${c.link}`); r.recarregar() } catch (x) { setMsg((x as Error).message) }
    }}>
      <input value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} placeholder="Nome (ex.: Site, Anúncio Black Friday)" aria-label="Nome do formulário" className={cls} />
      <div className="flex flex-wrap gap-2">
        <select value={novo.funil_id} onChange={e => setNovo({ ...novo, funil_id: e.target.value })} aria-label="Abrir negócio no funil" className={cls}><option value="">Sem negócio</option>{funis.dados?.funis.map(p => <option key={p.id} value={p.id}>Negócio em {p.nome}</option>)}</select>
        <input value={novo.etiqueta} onChange={e => setNovo({ ...novo, etiqueta: e.target.value })} placeholder="Etiqueta (opcional)" aria-label="Etiqueta do formulário" className={cls} />
      </div>
      <input value={novo.mensagem_sucesso} onChange={e => setNovo({ ...novo, mensagem_sucesso: e.target.value })} placeholder="Mensagem depois do envio (opcional)" aria-label="Mensagem de sucesso" className={cls} />
      <div className="flex gap-2"><button type="submit" className="h-9 rounded-lg bg-[#111] px-4 text-white">Criar formulário</button><button type="button" onClick={() => setNovo(null)} className="h-9 rounded-lg border border-[#e2e2e2] px-4">Cancelar</button></div>
    </form> : <button type="button" onClick={() => setNovo({ nome: '', funil_id: '', etiqueta: '', mensagem_sucesso: '' })} className="mt-2 h-9 rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white">Novo formulário</button>}
    {msg ? <p role="status" className="mt-2 break-all text-[13px] text-[#555]">{msg}</p> : null}
  </Card>
}

export function PreferenciasCard() {
  const r = useCrm<{ lembrete_minutos: number; resumo_diario: boolean; visibilidade: string; voce_ve_tudo: boolean }>('/preferencias')
  const [msg, setMsg] = useState<string | null>(null)
  const salvar = async (d: Record<string, unknown>) => { try { await crm('PATCH', '/preferencias', d); setMsg('Salvo.'); r.recarregar() } catch (x) { setMsg((x as Error).message) } }
  if (!r.dados) return null
  return <Card title="Lembretes e visibilidade">
    <label className="flex flex-wrap items-center gap-2 text-[13px]">Avisar no sino (e por e-mail, se configurado)
      <select value={r.dados.lembrete_minutos} onChange={e => void salvar({ lembrete_minutos: Number(e.target.value) })} aria-label="Minutos antes" className={cls}>{[[0, 'nunca'], [5, '5 min antes'], [15, '15 min antes'], [30, '30 min antes'], [60, '1 h antes'], [1440, '1 dia antes']].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
    <label className="mt-2 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={r.dados.resumo_diario} onChange={e => void salvar({ resumo_diario: e.target.checked })} />Resumo do dia às 8 h (o que vence hoje e o que está atrasado)</label>
    <fieldset className="mt-3 border-t border-[#f2f2f4] pt-2 text-[13px]"><legend className="font-medium">Quem vê os negócios e atividades</legend>
      <label className="mt-1 flex items-center gap-2"><input type="radio" checked={r.dados.visibilidade === 'todos'} onChange={() => void salvar({ visibilidade: 'todos' })} />Toda a equipe vê tudo</label>
      <label className="mt-1 flex items-center gap-2"><input type="radio" checked={r.dados.visibilidade === 'proprios'} onChange={() => void salvar({ visibilidade: 'proprios' })} />Cada vendedor vê os seus (e os sem responsável); donos e administradores veem tudo</label>
    </fieldset>
    {msg ? <p role="status" className="mt-2 text-[13px] text-[#555]">{msg}</p> : null}
  </Card>
}
