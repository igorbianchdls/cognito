'use client'

// Alertas: regras que o Otto confere todo dia de manhã (o dia anterior contra a média dos 7 dias antes, ou contra um
// valor) e o histórico de quando dispararam. "Verificar agora" roda a conferência na hora.
import { useState } from 'react'
import { api, apagar, salvar, useLista } from './api'
import { EventoSelect } from './seletores'
import { Card, campoCls, Notice, perigo, primario, quando, secundario, Tela, Vazio } from './ui'

type Alerta = { id: string; name: string; metrica: string; evento: string | null; condicao: string; valor: number; ativo: boolean }
type Disparo = { id: string; alert_id: string; dia: string; texto: string; created_at: string }
const METRICAS = { visitantes: 'Visitantes', sessoes: 'Sessões', paginas: 'Páginas vistas', evento: 'Um evento', receita: 'Receita (R$)' }
const CONDICOES = { cai: 'cair mais de', sobe: 'subir mais de', abaixo: 'ficar abaixo de', acima: 'ficar acima de' }
const frase = (a: Alerta) => `${a.metrica === 'evento' ? `Evento "${a.evento}"` : METRICAS[a.metrica as keyof typeof METRICAS]} ${CONDICOES[a.condicao as keyof typeof CONDICOES]} ${a.valor.toLocaleString('pt-BR')}${a.condicao === 'cai' || a.condicao === 'sobe' ? '% (contra a média de 7 dias)' : ''} num dia`

export function AlertasView() {
  return <Tela title="Alertas" subtitle="O Otto confere todo dia de manhã e avisa aqui quando algo foge do normal.">{site => <Alertas key={site.id} site={site.id} />}</Tela>
}

function Alertas({ site }: { site: string }) {
  const l = useLista<Alerta>('alertas', site), d = useLista<Disparo>('disparos', site)
  const [novo, setNovo] = useState<Omit<Alerta, 'id' | 'ativo'> | null>(null)
  const [msg, setMsg] = useState<{ t: string; erro?: boolean } | null>(null)
  const gravar = async () => {
    if (!novo?.name.trim()) { setMsg({ t: 'Dê um nome ao alerta.', erro: true }); return }
    try { await salvar('alertas', { property_id: site, ...novo, evento: novo.metrica === 'evento' ? novo.evento : null }); setNovo(null); setMsg(null); await l.recarregar() } catch (e) { setMsg({ t: (e as Error).message, erro: true }) }
  }
  return <div className="grid gap-4">
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primario} onClick={() => setNovo({ name: 'Visitas caíram', metrica: 'visitantes', evento: null, condicao: 'cai', valor: 30 })}>Novo alerta</button>
      <button type="button" className={secundario} onClick={async () => { try { const r = await api<{ alertas: number; disparos: number }>('alertas', { json: { propriedade: site } }); setMsg({ t: `${r.alertas} alerta(s) conferido(s) com os números de ontem; ${r.disparos} disparo(s) novo(s).` }); await d.recarregar() } catch (e) { setMsg({ t: (e as Error).message, erro: true }) } }}>Verificar agora</button>
    </div>
    {msg ? <p role={msg.erro ? 'alert' : 'status'} className={`text-[13px] ${msg.erro ? 'text-[#a33]' : 'text-[#2f7a3a]'}`}>{msg.t}</p> : null}
    {novo ? <Card className="grid gap-2">
      <input aria-label="Nome do alerta" value={novo.name} onChange={e => setNovo({ ...novo, name: e.target.value })} className={`${campoCls} text-[14px] font-medium`} />
      <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-[#333]">Avisar quando
        <select aria-label="Métrica" value={novo.metrica} onChange={e => setNovo({ ...novo, metrica: e.target.value })} className={campoCls}>{Object.entries(METRICAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {novo.metrica === 'evento' ? <EventoSelect site={site} todos={false} value={novo.evento ?? 'compra'} onChange={evento => setNovo({ ...novo, evento })} /> : null}
        <select aria-label="Condição" value={novo.condicao} onChange={e => setNovo({ ...novo, condicao: e.target.value })} className={campoCls}>{Object.entries(CONDICOES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input aria-label="Valor" type="number" min={0} value={novo.valor} onChange={e => setNovo({ ...novo, valor: Math.max(0, Number(e.target.value) || 0) })} className={`${campoCls} w-24`} />
        {novo.condicao === 'cai' || novo.condicao === 'sobe' ? '% contra a média dos 7 dias antes' : ''}
      </div>
      <div className="flex gap-2"><button type="button" onClick={() => void gravar()} className={primario}>Salvar alerta</button><button type="button" onClick={() => setNovo(null)} className={secundario}>Cancelar</button></div>
    </Card> : null}
    {l.erro ? <Notice tone="error">{l.erro}</Notice> : !l.itens ? <div className="h-24 animate-pulse rounded-2xl bg-[#f0f0f0]" /> : !l.itens.length && !novo ? <Vazio titulo="Nenhum alerta ainda">Ex.: avisar quando as visitas caírem mais de 30%, ou quando um dia ficar sem nenhuma compra.</Vazio>
      : l.itens.length ? <Card className="p-0"><ul className="divide-y divide-[#f2f2f2]">{l.itens.map(a => <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-3" data-alerta>
        <button type="button" role="switch" aria-checked={a.ativo} aria-label={`Ligar ${a.name}`} onClick={async () => { await salvar('alertas', { ativo: !a.ativo }, a.id).catch(() => undefined); await l.recarregar() }}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${a.ativo ? 'bg-[#2f9e44]' : 'bg-[#d5d8dc]'}`}><span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform ${a.ativo ? 'translate-x-[18px]' : 'translate-x-0.5'}`} /></button>
        <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium text-[#111]">{a.name}</span><span className="block text-[12px] text-[#888]">{frase(a)}</span></span>
        <button type="button" className={perigo} onClick={async () => { if (!confirm(`Apagar o alerta "${a.name}"?`)) return; await apagar('alertas', a.id).catch(() => undefined); await l.recarregar() }}>Apagar</button>
      </li>)}</ul></Card> : null}
    <Card title="Disparos">
      {!d.itens ? <p className="text-[13px] text-[#888]">Carregando…</p> : !d.itens.length ? <p className="text-[13px] text-[#888]">Nenhum alerta disparou ainda.</p> : <ul className="grid gap-2" data-disparos>{d.itens.map(x => <li key={x.id} className="flex gap-3 rounded-lg border border-[#fbe3d3] bg-[#fff8f3] px-3 py-2 text-[13px]">
        <span className="shrink-0 font-medium text-[#a34a0b]">{x.dia.split('-').reverse().join('/')}</span>
        <span className="min-w-0"><b className="font-medium text-[#111]">{l.itens?.find(a => a.id === x.alert_id)?.name ?? 'Alerta'}</b> · {x.texto}</span>
        <span className="ml-auto shrink-0 text-[11.5px] text-[#999]">{quando(x.created_at)}</span></li>)}</ul>}
    </Card>
  </div>
}
