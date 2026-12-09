'use client'
// Campanhas: conexão com a Meta, limite de gasto da empresa, lista com os números e as ações (pausar, ativar, orçamento).
import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { Card, Notice, Page, campoCls, primario, secundario } from '@/products/analytics/frontend/ui'
import { chamar, useApi } from '@/products/automacoes/frontend/api'
import { Assistente } from './Assistente'
import { AvisoSimulado, Confirmar, OBJETIVOS, STATUS, brl, n0, pc, useEstado, type Estado } from './comum'

type Campanha = { id: string; nome: string; objetivo: keyof typeof OBJETIVOS; status: string; simulada: boolean; inicio: string; fim: string | null; erro: string | null
  criativo: { nome: string; tipo: string } | null; impressoes: number; alcance: number; cliques: number; leads: number; compras: number; ctr: number | null
  orcamento_diario?: number; gasto?: number; cpl?: number | null; roas?: number | null }
type Lista = { dias: number; campanhas: Campanha[]; sincronizado_em: string | null; papel: Estado['papel']
  totais: { impressoes: number; alcance: number; cliques: number; leads: number; compras: number; gasto?: number; cpl?: number | null; roas?: number | null; orcamento_ativo?: number; limite_diario?: number | null } }
type Previa = { acao: string; campanha: string; orcamento_diario: number; antes: number; gasto_maximo: number; periodo: string; total_ativas_por_dia: number; limite_diario: number; simulada: boolean }

export function Campanhas() {
  const { dados: estado, erro, recarregar } = useEstado()
  const params = useSearchParams()
  const [novo, setNovo] = useState(false)
  if (erro) return <Page title="Campanhas"><Notice tone="error">{erro}</Notice></Page>
  if (!estado) return <Page title="Campanhas"><Notice>Carregando…</Notice></Page>
  const conectado = estado.conexao?.status === 'conectado'
  if (novo && conectado) return <Page title="Nova campanha"><AvisoSimulado estado={estado} /><Assistente estado={estado} onFechar={() => setNovo(false)} /></Page>
  return (
    <Page title="Campanhas" subtitle="Anúncios no Facebook e no Instagram. Toda campanha nasce pausada; ativar e mudar orçamento pedem confirmação, dentro do limite da empresa."
      actions={conectado && estado.papel.gerente ? <button type="button" onClick={() => setNovo(true)} className={primario}>Nova campanha</button> : undefined}>
      <AvisoSimulado estado={estado} />
      {params.get('conexao') === 'erro' ? <Notice tone="error">Não deu para concluir o login na Meta. Tente conectar de novo.</Notice> : null}
      {!conectado ? <Conectar estado={estado} onPronto={recarregar} /> : <Lista estado={estado} onMudou={recarregar} />}
    </Page>
  )
}

function Conectar({ estado, onPronto }: { estado: Estado; onPronto: () => void }) {
  const [msg, setMsg] = useState<string | null>(null)
  const [f, setF] = useState({ conta_id: '', pagina_id: '', pixel_id: '' })
  const op = estado.conexao?.opcoes
  async function iniciar() {
    const r = await chamar<{ url?: string }>('POST', '/api/marketing/anuncios/conexao')
    if (!r.ok) return setMsg(r.erro)
    if (r.dados.url) { window.location.href = r.dados.url; return }
    onPronto()
  }
  async function escolher() {
    const r = await chamar('POST', '/api/marketing/anuncios/conexao/escolher', { ...f, pixel_id: f.pixel_id || undefined })
    if (r.ok) onPronto(); else setMsg(r.erro)
  }
  if (!estado.papel.gerente) return <Notice>A conta de anúncios ainda não foi conectada. Peça ao dono ou a um administrador da empresa.</Notice>
  return (
    <Card title="Conectar a Meta" className="max-w-2xl">
      <div className="grid gap-3 text-[13px] text-[#555]">
        {!op?.contas ? (<>
          <p>Use a mesma conta do Facebook que administra a página e a conta de anúncios da empresa. Você escolhe a conta de anúncios, a página (com o Instagram ligado a ela) e o pixel.</p>
          <ul className="list-disc pl-5"><li>O acesso fica guardado lacrado no servidor e pode ser desligado a qualquer momento.</li><li>Nada é publicado ou ativado sem você confirmar.</li></ul>
          <button type="button" onClick={() => void iniciar()} className={`${primario} w-fit`}>{estado.modo_servidor === 'simulado' ? 'Conectar (demonstração)' : 'Entrar com o Facebook'}</button>
        </>) : (<>
          <p>Conectado como <b>{op.usuario}</b>. Escolha onde os anúncios vão rodar:</p>
          <label>Conta de anúncios<select value={f.conta_id} onChange={e => setF({ ...f, conta_id: e.target.value, pixel_id: '' })} className={`${campoCls} mt-1 w-full`}>
            <option value="">Escolha…</option>{op.contas.map(c => <option key={c.id} value={c.id} disabled={!c.ativa}>{c.nome} ({c.moeda}){c.ativa ? '' : ' — desativada'}</option>)}</select></label>
          <label>Página do Facebook<select value={f.pagina_id} onChange={e => setF({ ...f, pagina_id: e.target.value })} className={`${campoCls} mt-1 w-full`}>
            <option value="">Escolha…</option>{(op.paginas ?? []).map(p => <option key={p.id} value={p.id}>{p.nome}{p.instagram ? ` · Instagram @${p.instagram.nome}` : ' · sem Instagram'}</option>)}</select></label>
          <label>Pixel (para campanhas de vendas)<select value={f.pixel_id} onChange={e => setF({ ...f, pixel_id: e.target.value })} className={`${campoCls} mt-1 w-full`}>
            <option value="">Sem pixel por enquanto</option>{(op.pixels?.[f.conta_id] ?? []).map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
          <button type="button" disabled={!f.conta_id || !f.pagina_id} onClick={() => void escolher()} className={`${primario} w-fit`}>Concluir conexão</button>
        </>)}
        {msg ? <p role="alert" className="text-[#a33]">{msg}</p> : null}
      </div>
    </Card>
  )
}

function Lista({ estado, onMudou }: { estado: Estado; onMudou: () => void }) {
  const [dias, setDias] = useState(30)
  const { dados, erro, recarregar } = useApi<Lista>(`/api/marketing/anuncios/campanhas?dias=${dias}`)
  const [msg, setMsg] = useState<string | null>(null)
  const [conf, setConf] = useState<{ c: Campanha; acao: 'ativar' | 'orcamento'; valor?: number; previa: Previa; chave: string } | null>(null)
  const [orc, setOrc] = useState<{ c: Campanha; valor: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const g = estado.papel.gerente
  async function sincronizar() {
    setOcupado(true); const r = await chamar('POST', '/api/marketing/anuncios/sincronizar'); setOcupado(false)
    setMsg(r.ok ? 'Números atualizados.' : r.erro); recarregar()
  }
  async function pausar(c: Campanha) {
    const r = await chamar('POST', `/api/marketing/anuncios/campanhas/${c.id}`, { acao: 'pausar' })
    setMsg(r.ok ? `"${c.nome}" pausada.` : r.erro); recarregar()
  }
  async function previa(c: Campanha, acao: 'ativar' | 'orcamento', valor?: number) {
    const r = await chamar<{ previa: Previa; chave: string }>('POST', `/api/marketing/anuncios/campanhas/${c.id}`, { acao, orcamento_diario: valor })
    if (!r.ok) return setMsg(r.erro)
    setOrc(null); setConf({ c, acao, valor, ...r.dados })
  }
  async function confirmar() {
    if (!conf) return
    setOcupado(true)
    const r = await chamar('POST', `/api/marketing/anuncios/campanhas/${conf.c.id}`, { acao: conf.acao, orcamento_diario: conf.valor, confirmar: true, chave: conf.chave })
    setOcupado(false); setConf(null)
    setMsg(r.ok ? (conf.acao === 'ativar' ? `"${conf.c.nome}" está ativa.` : 'Orçamento alterado.') : r.erro); recarregar()
  }
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  const t = dados.totais, c = estado.conexao!
  return (
    <div className="grid gap-4">
      {msg ? <p role="status" className="rounded-xl border border-[#ececec] bg-white px-4 py-3 text-[14px]">{msg}</p> : null}
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#555]">
        <span>{c.conta?.nome} · {c.pagina?.nome}{c.instagram ? ` · @${c.instagram.nome}` : ''}</span>
        <select value={dias} onChange={e => setDias(Number(e.target.value))} aria-label="Período" className={`${campoCls} ml-auto`}>{[7, 14, 30, 90].map(x => <option key={x} value={x}>Últimos {x} dias</option>)}</select>
        <button type="button" disabled={ocupado} onClick={() => void sincronizar()} className={secundario}>Atualizar números</button>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {g ? <Kpi r="Gasto" v={brl(t.gasto)} s={t.limite_diario != null ? `ativas: ${brl(t.orcamento_ativo)}/dia de ${brl(t.limite_diario)}` : 'sem limite definido'} /> : null}
        <Kpi r="Alcance" v={n0(t.alcance)} s={`${n0(t.impressoes)} impressões`} />
        <Kpi r="Cliques" v={n0(t.cliques)} s={`CTR ${pc(t.impressoes ? t.cliques / t.impressoes : null)}`} />
        <Kpi r="Leads" v={n0(t.leads)} s={g ? `CPL ${brl(t.cpl)}` : undefined} />
        <Kpi r="Compras" v={n0(t.compras)} s={g ? `ROAS ${t.roas == null ? '—' : t.roas.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + 'x'}` : undefined} />
      </div>
      {g ? <Limite atual={estado.limite_diario ?? null} onSalvo={() => { onMudou(); recarregar() }} /> : null}
      <Card className="overflow-x-auto p-0">
        {!dados.campanhas.length ? <p className="p-6 text-[14px] text-[#777]">Nenhuma campanha ainda.{g ? ' Clique em “Nova campanha”: o assistente leva do objetivo à prévia com o gasto máximo.' : ''}</p> : (
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[#ececec] text-[11.5px] uppercase tracking-wide text-[#888]"><tr>
              <th className="px-4 py-2 font-medium">Campanha</th><th className="px-3 py-2 font-medium">Situação</th>{g ? <th className="px-3 py-2 text-right font-medium">Orçamento/dia</th> : null}
              {g ? <th className="px-3 py-2 text-right font-medium">Gasto</th> : null}<th className="px-3 py-2 text-right font-medium">Alcance</th><th className="px-3 py-2 text-right font-medium">Cliques</th>
              <th className="px-3 py-2 text-right font-medium">Resultados</th>{g ? <th className="px-3 py-2 text-right font-medium">Custo/resultado</th> : null}<th className="px-3 py-2" /></tr></thead>
            <tbody>{dados.campanhas.map(x => {
              const resultado = x.objetivo === 'leads' ? x.leads : x.objetivo === 'vendas' ? x.compras : x.cliques
              const st = STATUS[x.status] ?? { nome: x.status, cls: 'bg-[#f3f3f3] text-[#555]' }
              return (
                <tr key={x.id} className="border-b border-[#f3f3f3] last:border-0">
                  <td className="px-4 py-2.5"><b className="text-[#111]">{x.nome}</b><span className="block text-[12px] text-[#888]">{OBJETIVOS[x.objetivo]?.nome} · {x.inicio.split('-').reverse().join('/')}{x.fim ? ` a ${x.fim.split('-').reverse().join('/')}` : ''}{x.simulada ? ' · simulada' : ''}</span>
                    {x.erro ? <span className="block text-[12px] text-[#a12b2b]">{x.erro}</span> : null}</td>
                  <td className="px-3 py-2.5"><span className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${st.cls}`}>{st.nome}</span></td>
                  {g ? <td className="px-3 py-2.5 text-right tabular-nums">{brl(x.orcamento_diario)}</td> : null}
                  {g ? <td className="px-3 py-2.5 text-right tabular-nums">{brl(x.gasto)}</td> : null}
                  <td className="px-3 py-2.5 text-right tabular-nums">{n0(x.alcance)}</td><td className="px-3 py-2.5 text-right tabular-nums">{n0(x.cliques)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{n0(resultado)} <span className="text-[11px] text-[#888]">{x.objetivo === 'leads' ? 'leads' : x.objetivo === 'vendas' ? 'compras' : 'cliques'}</span></td>
                  {g ? <td className="px-3 py-2.5 text-right tabular-nums">{brl(resultado && x.gasto ? x.gasto / resultado : null)}</td> : null}
                  <td className="whitespace-nowrap px-3 py-2.5 text-right text-[12.5px]">
                    {x.status === 'ativa' && estado.papel.editar ? <button type="button" onClick={() => void pausar(x)} className="underline">Pausar</button> : null}
                    {x.status === 'pausada' && g ? <button type="button" onClick={() => void previa(x, 'ativar')} className="underline">Ativar</button> : null}
                    {g && ['ativa', 'pausada'].includes(x.status) ? <button type="button" onClick={() => setOrc({ c: x, valor: String(x.orcamento_diario ?? '') })} className="ml-3 underline">Orçamento</button> : null}
                  </td>
                </tr>)
            })}</tbody>
          </table>)}
      </Card>
      {orc ? (
        <div role="dialog" aria-modal="true" aria-label="Mudar orçamento" className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="text-[16px] font-semibold">Orçamento de “{orc.c.nome}”</h2>
            <label className="mt-3 block text-[13px] text-[#555]">Novo orçamento por dia (R$)<input type="number" min={6} step="0.01" value={orc.valor} onChange={e => setOrc({ ...orc, valor: e.target.value })} className={`${campoCls} mt-1 w-full`} /></label>
            <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setOrc(null)} className={secundario}>Cancelar</button>
              <button type="button" onClick={() => void previa(orc.c, 'orcamento', Number(orc.valor))} className={primario}>Ver prévia</button></div>
          </div>
        </div>) : null}
      {conf ? <Confirmar titulo={conf.acao === 'ativar' ? `Ativar “${conf.c.nome}”?` : `Mudar o orçamento de “${conf.c.nome}”?`} ocupado={ocupado}
        botao={conf.acao === 'ativar' ? 'Ativar campanha' : 'Mudar orçamento'} onCancelar={() => setConf(null)} onConfirmar={() => void confirmar()}
        linhas={[
          ...(conf.acao === 'orcamento' ? [['Orçamento atual', `${brl(conf.previa.antes)}/dia`] as [string, string]] : []),
          ['Orçamento', `${brl(conf.previa.orcamento_diario)}/dia`], ['Gasto máximo', `${brl(conf.previa.gasto_maximo)} (${conf.previa.periodo})`],
          ['Ativas somadas', `${brl(conf.previa.total_ativas_por_dia)}/dia`], ['Limite da empresa', `${brl(conf.previa.limite_diario)}/dia`]]}
        aviso={conf.previa.simulada ? 'Campanha simulada: nada é gasto de verdade.' : 'A Meta começa a cobrar no cartão da conta de anúncios assim que a campanha rodar.'} /> : null}
    </div>
  )
}

function Kpi({ r, v, s }: { r: string; v: string; s?: string }) {
  return <div className="rounded-xl border border-[#ececef] bg-white p-3"><p className="text-[12px] text-[#777]">{r}</p><p className="mt-0.5 text-[20px] font-semibold tabular-nums text-[#111]">{v}</p>{s ? <p className="text-[11.5px] text-[#888]">{s}</p> : null}</div>
}

function Limite({ atual, onSalvo }: { atual: number | null; onSalvo: () => void }) {
  const [v, setV] = useState(atual == null ? '' : String(atual))
  const [aberto, setAberto] = useState(atual == null)
  const [msg, setMsg] = useState<string | null>(null)
  async function salvar() {
    if (!window.confirm(`Definir o limite de gasto da empresa em ${brl(Number(v))} por dia? A soma das campanhas ativas nunca passa disso.`)) return
    const r = await chamar('PUT', '/api/marketing/anuncios/limite', { limite_diario: Number(v) })
    setMsg(r.ok ? 'Limite salvo.' : r.erro); if (r.ok) { setAberto(false); onSalvo() }
  }
  if (!aberto) return <p className="text-[12.5px] text-[#666]">Limite de gasto da empresa: <b>{brl(atual)}</b> por dia. <button type="button" onClick={() => setAberto(true)} className="underline">Mudar</button></p>
  return (
    <Card title="Limite de gasto por dia" className="max-w-xl">
      <div className="grid gap-2 text-[13px] text-[#555]">
        <p>A soma dos orçamentos das campanhas ativas nunca passa deste valor. É obrigatório antes de criar a primeira campanha.</p>
        <div className="flex gap-2"><input type="number" min={1} step="1" value={v} onChange={e => setV(e.target.value)} aria-label="Limite diário em reais" className={`${campoCls} w-40`} placeholder="R$ por dia" />
          <button type="button" disabled={!(Number(v) >= 1)} onClick={() => void salvar()} className={primario}>Salvar limite</button></div>
        {msg ? <p role="status">{msg}</p> : null}
      </div>
    </Card>
  )
}
