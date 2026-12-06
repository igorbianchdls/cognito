'use client'
// Públicos de anúncio, Formulários de lead, Resultados e Regras do gerenciador de anúncios.
import Link from 'next/link'
import { useState } from 'react'
import { Card, Notice, Page, campoCls, perigo, primario, secundario } from '@/products/analytics/frontend/ui'
import { chamar, useApi } from '../automacoes/api'
import { ComConexao, brl, n0, pc, type Estado } from './comum'

const quando = (s: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')
const Msg = ({ m }: { m: { t: 'ok' | 'erro'; s: string } | null }) => (m ? <div className="mb-3"><Notice tone={m.t === 'erro' ? 'error' : undefined}>{m.s}</Notice></div> : null)
const Kpi = ({ t, v, s }: { t: string; v: string; s?: string }) => (
  <div className="rounded-xl border border-[#ececef] bg-white p-3"><p className="text-[12px] text-[#777]">{t}</p><p className="mt-0.5 text-[20px] font-semibold text-[#111]">{v}</p>{s ? <p className="text-[11.5px] text-[#999]">{s}</p> : null}</div>)

// ---------------------------------------------------------------- Públicos de anúncio

type PublicoA = { id: string; nome: string; tipo: 'personalizado' | 'semelhante'; segmento: { id: string; nome: string } | null; base: { id: string; nome: string } | null; percentual: number | null
  enviados: number; tamanho: number | null; auto_sync: boolean; status: string; erro: string | null; sincronizado_em: string | null }

export function PublicosAnuncio() {
  return (
    <Page title="Públicos de anúncio" subtitle="Leve os públicos do CRM para a Meta (e-mail e telefone criptografados) e crie públicos semelhantes a eles.">
      <ComConexao>{e => <PublicosLista estado={e} />}</ComConexao>
    </Page>
  )
}
function PublicosLista({ estado }: { estado: Estado }) {
  const { dados, erro, recarregar } = useApi<{ publicos: PublicoA[]; segmentos: { id: string; nome: string }[] }>('/api/marketing/anuncios/publicos')
  const [m, setM] = useState<{ t: 'ok' | 'erro'; s: string } | null>(null)
  const [novo, setNovo] = useState<'personalizado' | 'semelhante' | null>(null)
  const [f, setF] = useState({ nome: '', segmento_id: '', base_id: '', percentual: 1, auto_sync: true })
  const [ocupado, setOcupado] = useState(false)
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  const bases = dados.publicos.filter(p => p.tipo === 'personalizado' && p.status === 'pronto')
  async function criar() {
    setOcupado(true)
    const r = await chamar<{ enviados?: number }>('POST', '/api/marketing/anuncios/publicos', { tipo: novo, ...f })
    setOcupado(false)
    if (!r.ok) return setM({ t: 'erro', s: r.erro })
    setM({ t: 'ok', s: novo === 'personalizado' ? `Público criado com ${n0(r.dados.enviados)} pessoa(s) enviadas em hash.` : 'Público semelhante criado. A Meta leva algumas horas para montá-lo.' })
    setNovo(null); setF({ nome: '', segmento_id: '', base_id: '', percentual: 1, auto_sync: true }); recarregar()
  }
  async function acao(id: string, corpo: Record<string, unknown>, ok: string) {
    const r = await chamar('POST', `/api/marketing/anuncios/publicos/${id}`, corpo)
    setM(r.ok ? { t: 'ok', s: ok } : { t: 'erro', s: r.erro }); recarregar()
  }
  const editar = estado.papel.editar
  return (
    <div className="grid gap-4">
      <Msg m={m} />
      {editar && !novo ? <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setNovo('personalizado')} className={primario}>Novo público do CRM</button>
        <button type="button" disabled={!bases.length} onClick={() => setNovo('semelhante')} className={secundario} title={bases.length ? undefined : 'Crie um público do CRM antes'}>Novo público semelhante</button></div> : null}
      {novo ? (
        <Card title={novo === 'personalizado' ? 'Público a partir do CRM' : 'Público semelhante'}>
          <div className="grid max-w-xl gap-3 text-[13px] text-[#555]">
            <label>Nome<input value={f.nome} maxLength={120} onChange={e => setF({ ...f, nome: e.target.value })} className={`${campoCls} mt-1 w-full`} placeholder={novo === 'personalizado' ? 'Ex.: Clientes que compraram' : 'Ex.: Parecidos com clientes 1%'} /></label>
            {novo === 'personalizado' ? <>
              <label>Público do CRM<select value={f.segmento_id} onChange={e => setF({ ...f, segmento_id: e.target.value })} className={`${campoCls} mt-1 w-full`}><option value="">Escolha…</option>{dados.segmentos.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}</select>
                {!dados.segmentos.length ? <span className="mt-1 block text-[12px]">Crie públicos em <Link href="/marketing/automacoes/publicos" className="underline">Automações → Públicos</Link>.</span> : null}</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.auto_sync} onChange={e => setF({ ...f, auto_sync: e.target.checked })} />Atualizar todo dia com os contatos novos do público</label>
              <p className="text-[12px] text-[#888]">Vão só e-mail e telefone, em SHA-256 (a Meta não vê os dados em claro). Quem pediu para sair de algum canal fica de fora.</p>
            </> : <>
              <label>A partir de<select value={f.base_id} onChange={e => setF({ ...f, base_id: e.target.value })} className={`${campoCls} mt-1 w-full`}><option value="">Escolha…</option>{bases.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
              <label>Tamanho: {f.percentual}% da população do Brasil<input type="range" min={1} max={10} value={f.percentual} onChange={e => setF({ ...f, percentual: Number(e.target.value) })} className="mt-1 w-full" /></label>
              <p className="text-[12px] text-[#888]">1% é o mais parecido; 10% alcança mais gente, menos parecida.</p>
            </>}
            <div className="flex gap-2"><button type="button" onClick={() => setNovo(null)} className={secundario}>Cancelar</button>
              <button type="button" disabled={ocupado || !f.nome.trim() || (novo === 'personalizado' ? !f.segmento_id : !f.base_id)} onClick={() => void criar()} className={primario}>{ocupado ? 'Enviando…' : 'Criar'}</button></div>
          </div>
        </Card>) : null}
      <Card title="Públicos">
        {!dados.publicos.length ? <p className="text-[13px] text-[#777]">Nenhum público ainda.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-[13px]">
            <thead><tr className="text-left text-[12px] text-[#888]"><th className="py-2">Nome</th><th>Origem</th><th>Pessoas</th><th>Situação</th><th>Atualizado</th><th /></tr></thead>
            <tbody>{dados.publicos.map(p => (
              <tr key={p.id} className="border-t border-[#f2f2f4]">
                <td className="py-2 font-medium text-[#111]">{p.nome}</td>
                <td>{p.tipo === 'semelhante' ? `Semelhante ${p.percentual}% a ${p.base?.nome ?? '—'}` : `CRM: ${p.segmento?.nome ?? '—'}`}</td>
                <td>{p.tipo === 'semelhante' ? '—' : n0(p.enviados)}</td>
                <td>{p.status === 'pronto' ? 'Pronto' : p.status === 'erro' ? <span className="text-[#a12b2b]" title={p.erro ?? ''}>Erro</span> : 'Preparando'}{p.tipo === 'personalizado' && p.auto_sync ? <span className="ml-1 text-[11px] text-[#888]">· diário</span> : null}</td>
                <td>{quando(p.sincronizado_em)}</td>
                <td className="whitespace-nowrap text-right">{editar && p.tipo === 'personalizado' ? <>
                  <button type="button" onClick={() => void acao(p.id, { acao: 'sincronizar' }, 'Público atualizado.')} className="px-2 text-[#2563eb] hover:underline">Atualizar</button>
                  <button type="button" onClick={() => void acao(p.id, { auto_sync: !p.auto_sync }, p.auto_sync ? 'Atualização diária desligada.' : 'Atualização diária ligada.')} className="px-2 text-[#555] hover:underline">{p.auto_sync ? 'Parar diário' : 'Diário'}</button></> : null}
                  {estado.papel.gerente ? <button type="button" onClick={() => { if (confirm(`Excluir o público "${p.nome}"?`)) void acao(p.id, { acao: 'excluir' }, 'Público excluído.') }} className="px-2 text-[#a12b2b] hover:underline">Excluir</button> : null}</td>
              </tr>))}</tbody>
          </table></div>)}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- Formulários de lead

type Form = { id: string; meta_id: string; nome: string; etiqueta: string | null; ativo: boolean; leads: number; ultimo: string | null }
type LeadL = { id: string; formulario: string; contato: { id: string; nome: string } | null; status: string; erro: string | null; recebido_em: string; resumo: string }

export function FormulariosLead() {
  return (
    <Page title="Formulários de lead" subtitle="Cada lead dos formulários do Facebook e do Instagram vira contato no CRM, com etiqueta, e pode entrar numa jornada.">
      <ComConexao>{e => <FormulariosLista estado={e} />}</ComConexao>
    </Page>
  )
}
function FormulariosLista({ estado }: { estado: Estado }) {
  const { dados, erro, recarregar } = useApi<{ formularios: Form[]; disponiveis: { id: string; nome: string; status: string }[]; erro: string | null; leads: LeadL[] }>('/api/marketing/anuncios/formularios')
  const [m, setM] = useState<{ t: 'ok' | 'erro'; s: string } | null>(null)
  const [etq, setEtq] = useState<Record<string, string>>({})
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  const nomes = new Map(dados.formularios.map(f => [f.meta_id, f.nome]))
  async function enviar(url: string, corpo: Record<string, unknown>, ok: string) {
    const r = await chamar('POST', url, corpo)
    setM(r.ok ? { t: 'ok', s: ok } : { t: 'erro', s: r.erro }); recarregar()
  }
  const editar = estado.papel.editar
  return (
    <div className="grid gap-4">
      <Msg m={m} />
      {dados.erro ? <Notice tone="error">{dados.erro}</Notice> : null}
      <Card title="Formulários ligados ao CRM">
        {!dados.formularios.length ? <p className="text-[13px] text-[#777]">Nenhum formulário ligado ainda. Ligue um dos formulários da página abaixo.</p> : (
          <div className="grid gap-2">{dados.formularios.map(f => (
            <div key={f.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-[#ececef] p-3 text-[13px]">
              <div className="min-w-[180px] flex-1"><b className="text-[#111]">{f.nome}</b><span className="block text-[12px] text-[#888]">{n0(f.leads)} lead(s) · último: {quando(f.ultimo)}</span></div>
              <label className="flex items-center gap-1.5 text-[12.5px] text-[#555]">Etiqueta<input defaultValue={f.etiqueta ?? ''} maxLength={60} disabled={!editar} onChange={e => setEtq({ ...etq, [f.id]: e.target.value })} className={`${campoCls} w-40`} /></label>
              {editar && etq[f.id] !== undefined && etq[f.id] !== (f.etiqueta ?? '') ? <button type="button" onClick={() => void enviar('/api/marketing/anuncios/formularios', { id: f.id, etiqueta: etq[f.id] }, 'Etiqueta salva.')} className={secundario}>Salvar</button> : null}
              {editar ? <button type="button" onClick={() => void enviar('/api/marketing/anuncios/formularios', { id: f.id, ativo: !f.ativo }, f.ativo ? 'Formulário desligado: leads novos não entram no CRM.' : 'Formulário ligado.')} className={secundario}>{f.ativo ? 'Desligar' : 'Ligar'}</button> : null}
              {editar && estado.modo === 'simulado' && f.ativo ? <button type="button" onClick={() => void enviar('/api/marketing/anuncios/formularios/teste', { id: f.id }, 'Lead de teste criado: veja o contato no CRM e a jornada, se houver.')} className={secundario}>Gerar lead de teste</button> : null}
            </div>))}</div>)}
        <p className="mt-3 text-[12px] text-[#888]">Para levar o lead a uma jornada, crie uma jornada com o gatilho “Lead de anúncio” em <Link href="/marketing/automacoes/jornadas" className="underline">Automações → Jornadas</Link>.</p>
      </Card>
      {dados.disponiveis.length ? (
        <Card title="Na página da Meta">
          <div className="grid gap-2">{dados.disponiveis.map(f => (
            <div key={f.id} className="flex items-center justify-between rounded-lg border border-[#ececef] p-3 text-[13px]"><span>{f.nome}{f.status !== 'ACTIVE' ? <span className="ml-1 text-[12px] text-[#888]">(inativo na Meta)</span> : null}</span>
              {editar ? <button type="button" onClick={() => void enviar('/api/marketing/anuncios/formularios', { meta_id: f.id, etiqueta: 'Lead de anúncio' }, 'Formulário ligado ao CRM.')} className={primario}>Ligar ao CRM</button> : null}</div>))}</div>
        </Card>) : null}
      <Card title="Últimos leads">
        {!dados.leads.length ? <p className="text-[13px] text-[#777]">Nenhum lead ainda.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-[13px]">
            <thead><tr className="text-left text-[12px] text-[#888]"><th className="py-2">Quando</th><th>Formulário</th><th>Lead</th><th>CRM</th></tr></thead>
            <tbody>{dados.leads.map(l => (
              <tr key={l.id} className="border-t border-[#f2f2f4]"><td className="py-2">{quando(l.recebido_em)}</td><td>{nomes.get(l.formulario) ?? l.formulario}</td><td>{l.resumo || '—'}</td>
                <td>{l.contato ? <Link href={`/crm/contatos/${l.contato.id}`} className="text-[#2563eb] hover:underline">{l.contato.nome}</Link> : l.status === 'erro' ? <span className="text-[#a12b2b]">{l.erro}</span> : '—'}</td></tr>))}</tbody>
          </table></div>)}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- Resultados

type Res = { dias: number; papel: Estado['papel']; totais: { impressoes: number; alcance: number; cliques: number; leads: number; compras: number; ctr: number | null; gasto?: number; valor_compras?: number; cpl?: number | null; cpc?: number | null; roas?: number | null; roas_erp?: number | null }
  serie: { dia: string; impressoes: number; cliques: number; leads: number; gasto?: number }[]; funil: { leads: number; no_crm: number; erros: number; clientes: number; vendas: number; receita?: number }; conversoes: { enviadas: number; pendentes: number } }

export function ResultadosAnuncios() {
  return <Page title="Resultados dos anúncios" subtitle="Quanto custou, quanto trouxe e o caminho do anúncio até a venda no ERP."><ComConexao>{() => <ResultadosCorpo />}</ComConexao></Page>
}
function ResultadosCorpo() {
  const [dias, setDias] = useState(30)
  const { dados: r, erro } = useApi<Res>(`/api/marketing/anuncios/resultados?dias=${dias}`)
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!r) return <Notice>Carregando…</Notice>
  const t = r.totais, custo = r.papel.gerente
  const chave = custo ? 'gasto' : 'cliques'
  const max = Math.max(1, ...r.serie.map(x => Number(x[chave] ?? 0)))
  const roasx = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x`)
  return (
    <div className="grid gap-4">
      <div className="flex gap-1" role="group" aria-label="Período">{[7, 14, 30, 90].map(d => <button key={d} type="button" onClick={() => setDias(d)} aria-pressed={dias === d} className={`rounded-lg px-3 py-1.5 text-[12.5px] ${dias === d ? 'bg-[#111] text-white' : 'bg-white text-[#555] ring-1 ring-[#e5e5ea]'}`}>{d} dias</button>)}</div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {custo ? <Kpi t="Gasto" v={brl(t.gasto)} /> : null}
        <Kpi t="Alcance" v={n0(t.alcance)} s={`${n0(t.impressoes)} impressões`} />
        <Kpi t="Cliques" v={n0(t.cliques)} s={`CTR ${pc(t.ctr)}${custo ? ` · CPC ${brl(t.cpc)}` : ''}`} />
        <Kpi t="Leads" v={n0(t.leads)} s={custo ? `CPL ${brl(t.cpl)}` : undefined} />
        <Kpi t="Compras (pixel)" v={n0(t.compras)} s={custo ? `${brl(t.valor_compras)} · ROAS ${roasx(t.roas)}` : undefined} />
        <Kpi t="Leads que compraram (ERP)" v={n0(r.funil.clientes)} s={`${n0(r.funil.vendas)} venda(s)${custo ? ` · ${brl(r.funil.receita)}` : ''}`} />
        {custo ? <Kpi t="Retorno com vendas do ERP" v={roasx(t.roas_erp)} s="receita das vendas ÷ gasto" /> : null}
        <Kpi t="Conversões enviadas à Meta" v={n0(r.conversoes.enviadas)} s={r.conversoes.pendentes ? `${n0(r.conversoes.pendentes)} na fila` : 'API de Conversões'} />
      </div>
      <Card title={custo ? 'Gasto por dia' : 'Cliques por dia'}>
        {!r.serie.length ? <p className="text-[13px] text-[#777]">Sem números no período. Os números chegam da Meta de hora em hora.</p> : (
          <div className="flex h-40 items-end gap-[2px]" role="img" aria-label={custo ? 'Gasto por dia' : 'Cliques por dia'}>
            {r.serie.map(x => { const v = Number(x[chave] ?? 0); return <div key={x.dia} title={`${x.dia.split('-').reverse().join('/')}: ${custo ? brl(v) : n0(v)}`} className="flex-1 rounded-t bg-[#111]/80" style={{ height: `${Math.max(2, (100 * v) / max)}%` }} /> })}
          </div>)}
      </Card>
      <Card title="Do anúncio até a venda">
        <ol className="grid gap-2 text-[13px] sm:grid-cols-4">
          {[['Leads recebidos', r.funil.leads], ['Viraram contato no CRM', r.funil.no_crm], ['Compraram (ERP)', r.funil.clientes], ['Vendas', r.funil.vendas]].map(([k, v]) => (
            <li key={k} className="rounded-lg bg-[#fafafa] p-3"><span className="text-[#777]">{k}</span><b className="block text-[18px] text-[#111]">{n0(v as number)}</b></li>))}
        </ol>
        {r.funil.erros ? <p className="mt-2 text-[12.5px] text-[#a12b2b]">{n0(r.funil.erros)} lead(s) não entraram no CRM (veja em Formulários de lead).</p> : null}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- Regras

type Regra = { id: string; nome: string; campanha: { id: string; nome: string } | null; metrica: string; operador: 'maior' | 'menor'; valor: number; janela_dias: number; acao: 'pausar' | 'avisar'; ativo: boolean; ultima_execucao: string | null }
type Regras = { papel: Estado['papel']; metricas: Record<string, string>; campanhas: { id: string; nome: string }[]; regras: Regra[]; disparos: { acao: string; detalhe: Record<string, unknown>; em: string; campanha_nome: string | null }[] }

export function RegrasAnuncios() {
  return <Page title="Regras automáticas" subtitle="Pausar ou avisar quando uma campanha passa do limite. As regras só pausam: nunca ativam nem aumentam gasto."><ComConexao>{() => <RegrasCorpo />}</ComConexao></Page>
}
function RegrasCorpo() {
  const { dados, erro, recarregar } = useApi<Regras>('/api/marketing/anuncios/regras')
  const [m, setM] = useState<{ t: 'ok' | 'erro'; s: string } | null>(null)
  const [f, setF] = useState({ nome: '', campanha_id: '', metrica: 'cpl', operador: 'maior', valor: '20', janela_dias: 3, acao: 'pausar' })
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  const fmt = (metrica: string, v: number) => (metrica === 'ctr' ? pc(v) : metrica === 'roas' ? `${v}x` : brl(v))
  async function enviar(corpo: Record<string, unknown>, ok: string) {
    const r = await chamar('POST', '/api/marketing/anuncios/regras', corpo)
    setM(r.ok ? { t: 'ok', s: ok } : { t: 'erro', s: r.erro }); recarregar()
    return r.ok
  }
  const g = dados.papel.gerente
  return (
    <div className="grid gap-4">
      <Msg m={m} />
      {g ? (
        <Card title="Nova regra">
          <div className="grid gap-2 text-[13px] text-[#555] md:grid-cols-3">
            <label>Nome<input value={f.nome} maxLength={120} onChange={e => setF({ ...f, nome: e.target.value })} className={`${campoCls} mt-1 w-full`} placeholder="Ex.: Lead caro demais" /></label>
            <label>Campanha<select value={f.campanha_id} onChange={e => setF({ ...f, campanha_id: e.target.value })} className={`${campoCls} mt-1 w-full`}><option value="">Todas as ativas</option>{dados.campanhas.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
            <label>Se<select value={f.metrica} onChange={e => setF({ ...f, metrica: e.target.value })} className={`${campoCls} mt-1 w-full`}>{Object.entries(dados.metricas).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>For<select value={f.operador} onChange={e => setF({ ...f, operador: e.target.value })} className={`${campoCls} mt-1 w-full`}><option value="maior">maior que</option><option value="menor">menor que</option></select></label>
            <label>{f.metrica === 'ctr' ? 'Valor (%)' : f.metrica === 'roas' ? 'Valor (x)' : 'Valor (R$)'}<input type="number" min={0} step="0.01" value={f.valor} onChange={e => setF({ ...f, valor: e.target.value })} className={`${campoCls} mt-1 w-full`} /></label>
            <label>Nos últimos<select value={f.janela_dias} onChange={e => setF({ ...f, janela_dias: Number(e.target.value) })} className={`${campoCls} mt-1 w-full`}>{[1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{d} dia(s)</option>)}</select></label>
            <label>Então<select value={f.acao} onChange={e => setF({ ...f, acao: e.target.value })} className={`${campoCls} mt-1 w-full`}><option value="pausar">Pausar a campanha</option><option value="avisar">Só avisar (fica no histórico)</option></select></label>
          </div>
          <button type="button" disabled={!f.nome.trim() || f.valor === ''} onClick={() => void enviar({ ...f, valor: Number(f.valor), campanha_id: f.campanha_id || null }, 'Regra criada.').then(ok => { if (ok) setF({ ...f, nome: '' }) })} className={`${primario} mt-3`}>Criar regra</button>
          <p className="mt-2 text-[12px] text-[#888]">As regras rodam de hora em hora (cada uma no máximo a cada 6 horas) e só julgam campanhas com pelo menos 500 impressões no período.</p>
        </Card>) : <Notice>Só dono ou administrador cria regras.</Notice>}
      <Card title="Regras">
        {!dados.regras.length ? <p className="text-[13px] text-[#777]">Nenhuma regra ainda.</p> : (
          <div className="grid gap-2">{dados.regras.map(r => (
            <div key={r.id} className={`flex flex-wrap items-center gap-3 rounded-lg border border-[#ececef] p-3 text-[13px] ${r.ativo ? '' : 'opacity-60'}`}>
              <div className="min-w-[220px] flex-1"><b className="text-[#111]">{r.nome}</b>
                <span className="block text-[12.5px] text-[#555]">{r.acao === 'pausar' ? 'Pausa' : 'Avisa'} {r.campanha ? `“${r.campanha.nome}”` : 'qualquer campanha ativa'} se {dados.metricas[r.metrica]?.toLowerCase()} {r.operador === 'maior' ? '>' : '<'} {fmt(r.metrica, r.valor)} nos últimos {r.janela_dias} dia(s)</span>
                <span className="block text-[11.5px] text-[#999]">Última verificação: {quando(r.ultima_execucao)}</span></div>
              {g ? <><button type="button" onClick={() => void enviar({ id: r.id, ativo: !r.ativo }, r.ativo ? 'Regra desligada.' : 'Regra ligada.')} className={secundario}>{r.ativo ? 'Desligar' : 'Ligar'}</button>
                <button type="button" onClick={() => { if (confirm(`Excluir a regra "${r.nome}"?`)) void enviar({ id: r.id, excluir: true }, 'Regra excluída.') }} className={perigo}>Excluir</button></> : null}
            </div>))}</div>)}
      </Card>
      <Card title="O que as regras fizeram">
        {!dados.disparos.length ? <p className="text-[13px] text-[#777]">Nada ainda.</p> : (
          <ul className="grid gap-1.5 text-[13px]">{dados.disparos.map((x, i) => (
            <li key={i} className="border-b border-[#f2f2f4] pb-1.5"><span className="text-[#888]">{quando(x.em)}</span> · <b>{x.acao === 'regra_pausou' ? 'Pausou' : x.acao === 'regra_avisou' ? 'Aviso' : 'Erro'}</b> {x.campanha_nome ?? ''} — {String(x.detalhe.nome ?? '')}
              {x.acao === 'regra_erro' ? <span className="text-[#a12b2b]"> ({String(x.detalhe.erro ?? '')})</span> : null}</li>))}</ul>)}
      </Card>
    </div>
  )
}
