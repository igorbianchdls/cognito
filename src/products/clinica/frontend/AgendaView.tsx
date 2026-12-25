'use client'
// Agenda: o dia (uma coluna por profissional) ou a semana (de um profissional). Clicar num horário marca; clicar num
// agendamento abre as ações. Os horários aparecem no fuso da unidade.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { diaDaSemana, diaLocal, horaLocal, idade, instante, mostrarTelefone, PROXIMOS, somarDias, STATUS_AGENDA, type StatusAgenda } from '../shared/regras'
import { clinica, useClinica, useInicio, type Linha } from './api'
import { BuscaPaciente, NovoPaciente } from './Paciente'
import { Acao, Aviso, entrada, Formulario, Janela, opcoes, Pagina, perigo, primario, quando, secundario, Selo, type CampoForm } from './ui'

const PX = 1.1, DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
export const TOM: Record<StatusAgenda, string> = { agendado: 'azul', confirmado: 'verde', chegou: 'amarelo', em_atendimento: 'roxo', concluido: 'cinza', faltou: 'vermelho', cancelado: 'cinza' }
const minutos = (d: string, fuso: string) => { const [h, m] = horaLocal(d, fuso).split(':').map(Number); return h * 60 + m }
/** Quem se cruza no horário fica lado a lado (encaixes). */
export function faixas(l: Linha[]) {
  const out = new Map<string, [number, number]>()
  let grupo: Linha[] = [], fim = 0
  const fechar = () => { const cols: number[] = []; const pos = grupo.map(a => { const i = new Date(a.inicio).getTime(); let c = cols.findIndex(f => f <= i); if (c < 0) c = cols.push(0) - 1; cols[c] = new Date(a.fim).getTime(); return c }); grupo.forEach((a, n) => out.set(a.id, [pos[n], cols.length])); grupo = [] }
  for (const a of [...l].sort((x, y) => new Date(x.inicio).getTime() - new Date(y.inicio).getTime())) { if (grupo.length && new Date(a.inicio).getTime() >= fim) fechar(); if (!grupo.length) fim = 0; grupo.push(a); fim = Math.max(fim, new Date(a.fim).getTime()) }
  fechar()
  return out
}
type Coluna = { id: string; titulo: string; sub?: string; dia: string; profissional: string; cor: string }

export function AgendaView() {
  const { inicio } = useInicio(), { eu } = inicio
  const [unidade, setUnidade] = useState(inicio.unidades[0]?.id ?? ''), fuso = inicio.unidades.find(u => u.id === unidade)?.fuso ?? inicio.fuso
  const hoje = diaLocal(new Date(), fuso)
  const [dia, setDia] = useState(hoje), [modo, setModo] = useState<'dia' | 'semana'>('dia'), [prof, setProf] = useState(eu.papel === 'profissional' && eu.profissional_id ? eu.profissional_id : '')
  const q = useSearchParams(), [novo, setNovo] = useState<Linha | null>(q.get('novo') ? { dia: hoje } : null), [aberto, setAberto] = useState<string | null>(null), [bloqueio, setBloqueio] = useState(false), [cancelados, setCancelados] = useState(false)
  const [agora, setAgora] = useState(() => Date.now())
  const profSemana = prof || inicio.profissionais[0]?.id || ''
  const de = modo === 'dia' ? dia : somarDias(dia, -((diaDaSemana(dia) + 6) % 7)), n = modo === 'dia' ? 1 : 7
  const filtro = modo === 'semana' ? profSemana : prof
  const { dados, erro, recarregar } = useClinica(unidade ? `agenda?de=${instante(de, '00:00', fuso).toISOString()}&ate=${instante(somarDias(de, n), '00:00', fuso).toISOString()}&unidade_id=${unidade}${filtro ? `&profissional_id=${filtro}` : ''}` : null)
  // A recepção deixa a agenda aberta: atualiza sozinha a cada minuto e ao voltar para a aba.
  useEffect(() => { const r = () => { if (document.visibilityState === 'visible') { recarregar(); setAgora(Date.now()) } }; const t = setInterval(r, 60_000); document.addEventListener('visibilitychange', r); return () => { clearInterval(t); document.removeEventListener('visibilitychange', r) } }, [recarregar])

  const colunas: Coluna[] = modo === 'dia' ? inicio.profissionais.filter(p => !prof || p.id === prof).map(p => ({ id: p.id, titulo: p.nome, sub: p.especialidade ?? undefined, dia, profissional: p.id, cor: p.cor }))
    : Array.from({ length: 7 }, (_, i) => somarDias(de, i)).map(d => ({ id: d, titulo: `${DIAS[diaDaSemana(d)]} ${d.slice(8)}/${d.slice(5, 7)}`, dia: d, profissional: profSemana, cor: inicio.profissionais.find(p => p.id === profSemana)?.cor ?? '#2563eb' }))
  const visiveis: Linha[] = useMemo(() => (dados?.agendamentos ?? []).filter((a: Linha) => cancelados || (a.status !== 'cancelado' && a.status !== 'faltou')), [dados, cancelados])
  const [h0, h1] = useMemo(() => {
    const m = [8 * 60, 18 * 60]
    for (const h of dados?.horarios ?? []) { const [a, b] = [h.inicio, h.fim].map((x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5))); m[0] = Math.min(m[0], a); m[1] = Math.max(m[1], b) }
    for (const a of visiveis) { const i = minutos(a.inicio, fuso); m[0] = Math.min(m[0], i); m[1] = Math.max(m[1], Math.min(1440, i + (new Date(a.fim).getTime() - new Date(a.inicio).getTime()) / 60_000)) }
    return [Math.floor(m[0] / 60), Math.ceil(m[1] / 60)]
  }, [dados, visiveis, fuso])
  const gravar = !eu.somente_leitura
  if (!inicio.unidades.length || !inicio.profissionais.length) return <Pagina titulo="Agenda"><Aviso tom="atencao">Cadastre {inicio.unidades.length ? 'um profissional' : 'uma unidade'} para usar a agenda. {eu.papel === 'gestor' ? <Link className="font-medium underline" href="/clinica/configuracoes?aba=profissionais">Abrir configurações</Link> : 'Peça a um gestor.'}</Aviso></Pagina>
  const rotuloDia = new Date(de + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: modo === 'dia' ? 'long' : undefined, day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  return <Pagina larga titulo="Agenda" sub={modo === 'dia' ? rotuloDia : `Semana de ${rotuloDia}`} acoes={gravar ? <><button type="button" className={secundario} onClick={() => setBloqueio(true)}>Bloquear horário</button><button type="button" className={primario} onClick={() => setNovo({ dia: de < hoje ? hoje : dia, profissional_id: filtro || null })}>Novo agendamento</button></> : null}>
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <button type="button" className={secundario} aria-label={modo === 'dia' ? 'Dia anterior' : 'Semana anterior'} onClick={() => setDia(somarDias(dia, modo === 'dia' ? -1 : -7))}>‹</button><button type="button" className={secundario} onClick={() => setDia(hoje)}>Hoje</button>
      <button type="button" className={secundario} aria-label={modo === 'dia' ? 'Próximo dia' : 'Próxima semana'} onClick={() => setDia(somarDias(dia, modo === 'dia' ? 1 : 7))}>›</button>
      <input type="date" aria-label="Ir para o dia" value={dia} onChange={e => e.target.value && setDia(e.target.value)} className={entrada + ' h-9 !w-auto'} />
      <div role="group" aria-label="Visão" className="flex rounded-lg border border-[#e2e2e2] bg-white p-0.5">{(['dia', 'semana'] as const).map(m => <button key={m} type="button" aria-pressed={modo === m} onClick={() => setModo(m)} className={`h-8 rounded-md px-3 text-[13px] ${modo === m ? 'bg-[#111] text-white' : 'text-[#555]'}`}>{m === 'dia' ? 'Dia' : 'Semana'}</button>)}</div>
      <select aria-label="Profissional" value={modo === 'semana' ? profSemana : prof} onChange={e => setProf(e.target.value)} className={entrada + ' h-9 !w-auto max-w-52'}>{modo === 'dia' ? <option value="">Todos os profissionais</option> : null}{inicio.profissionais.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}</select>
      {inicio.unidades.length > 1 ? <select aria-label="Unidade" value={unidade} onChange={e => setUnidade(e.target.value)} className={entrada + ' h-9 !w-auto max-w-52'}>{inicio.unidades.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}</select> : null}
      <label className="flex items-center gap-1.5 text-[13px] text-[#555]"><input type="checkbox" checked={cancelados} onChange={e => setCancelados(e.target.checked)} />Mostrar faltas e cancelados</label>
    </div>
    {erro ? <div className="mb-3"><Aviso tom="erro">{erro}</Aviso></div> : null}
    <div className="overflow-auto rounded-2xl border border-[#ececec] bg-white" style={{ maxHeight: 'calc(100dvh - 210px)', minHeight: 320 }}>
      <div className="grid" style={{ gridTemplateColumns: `52px repeat(${colunas.length}, minmax(${modo === 'dia' ? 180 : 130}px, 1fr))` }}>
        <div className="sticky left-0 top-0 z-30 border-b border-[#ececec] bg-white" />
        {colunas.map(c => <div key={c.id} className={`sticky top-0 z-20 border-b border-l border-[#ececec] bg-white px-2 py-2 text-[13px] ${modo === 'semana' && c.dia === hoje ? 'font-semibold text-[#2a5db0]' : ''}`}><span className="flex items-center gap-1.5 font-medium"><i className="size-2 shrink-0 rounded-full" style={{ background: c.cor }} />{c.titulo}</span>{c.sub ? <span className="text-[12px] text-[#777]">{c.sub}</span> : null}</div>)}
        <div className="sticky left-0 z-10 bg-white" style={{ height: (h1 - h0) * 60 * PX }}>{Array.from({ length: h1 - h0 }, (_, i) => <span key={i} className="absolute right-2 text-[11px] text-[#888]" style={{ top: i * 60 * PX + 2 }}>{String(h0 + i).padStart(2, '0')}:00</span>)}</div>
        {colunas.map(c => <ColunaAgenda key={c.id} c={c} h0={h0} h1={h1} fuso={fuso} lista={visiveis.filter(a => a.profissional_id === c.profissional && diaLocal(a.inicio, fuso) === c.dia)} dados={dados} agora={agora} abrir={setAberto} marcar={gravar ? hora => setNovo({ dia: c.dia, hora, profissional_id: c.profissional }) : undefined} />)}
      </div>
    </div>
    {novo ? <NovoAgendamento inicial={{ unidade_id: unidade, ...novo }} fuso={fuso} aoFechar={() => setNovo(null)} pronto={() => { setNovo(null); recarregar() }} /> : null}
    {aberto ? <DetalheAgendamento id={aberto} fuso={fuso} aoFechar={() => setAberto(null)} mudou={recarregar} /> : null}
    {bloqueio ? <Bloqueio dia={dia} fuso={fuso} prof={filtro} bloqueios={dados?.bloqueios ?? []} aoFechar={() => setBloqueio(false)} mudou={recarregar} /> : null}
  </Pagina>
}
function ColunaAgenda({ c, h0, h1, fuso, lista, dados, agora, abrir, marcar }: { c: Coluna; h0: number; h1: number; fuso: string; lista: Linha[]; dados: Linha; agora: number; abrir: (id: string) => void; marcar?: (hora: string) => void }) {
  const lado = faixas(lista), topo = (m: number) => (m - h0 * 60) * PX, sem = diaDaSemana(c.dia)
  const grade = (dados?.horarios ?? []).filter((h: Linha) => h.profissional_id === c.profissional && h.dia_semana === sem && (!h.vale_de || h.vale_de <= c.dia) && (!h.vale_ate || h.vale_ate >= c.dia))
  const ini = instante(c.dia, '00:00', fuso).getTime(), fim = instante(somarDias(c.dia, 1), '00:00', fuso).getTime()
  const bloqueios = (dados?.bloqueios ?? []).filter((b: Linha) => b.profissional_id === c.profissional && new Date(b.inicio).getTime() < fim && new Date(b.fim).getTime() > ini)
  const linhaAgora = agora >= ini && agora < fim ? topo(minutos(new Date(agora).toISOString(), fuso)) : null
  return <div className="relative border-l border-[#ececec] bg-[#f7f7f8]" style={{ height: (h1 - h0) * 60 * PX }}>
    {grade.map((h: Linha) => { const [a, b] = [h.inicio, h.fim].map((x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5))); return <div key={h.id} className="absolute inset-x-0 bg-white" style={{ top: topo(a), height: (b - a) * PX }} /> })}
    {Array.from({ length: (h1 - h0) * 2 }, (_, i) => { const m = h0 * 60 + i * 30, hora = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; const cls = `absolute inset-x-0 border-t ${i % 2 ? 'border-dotted border-[#f0f0f0]' : 'border-[#ededed]'}`
      return marcar ? <button key={i} type="button" tabIndex={-1} aria-label={`Marcar ${c.titulo} às ${hora}`} className={cls + ' hover:bg-[#eaf2fd]'} style={{ top: i * 30 * PX, height: 30 * PX }} onClick={() => marcar(hora)} /> : <div key={i} className={cls} style={{ top: i * 30 * PX, height: 30 * PX }} /> })}
    {bloqueios.map((b: Linha) => { const a = Math.max(h0 * 60, new Date(b.inicio).getTime() <= ini ? 0 : minutos(b.inicio, fuso)), z = Math.min(h1 * 60, new Date(b.fim).getTime() >= fim ? 1440 : minutos(b.fim, fuso)); return z > a ? <div key={b.id} className="pointer-events-none absolute inset-x-0 overflow-hidden px-2 py-1 text-[12px] text-[#666]" style={{ top: topo(a), height: (z - a) * PX, background: 'repeating-linear-gradient(45deg,#ececec,#ececec 6px,#f6f6f6 6px,#f6f6f6 12px)' }}>{b.motivo || 'Bloqueado'}</div> : null })}
    {linhaAgora !== null && linhaAgora >= 0 ? <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-[#d64545]" style={{ top: linhaAgora }} /> : null}
    {lista.map(a => { const [col, n] = lado.get(a.id) ?? [0, 1], dur = (new Date(a.fim).getTime() - new Date(a.inicio).getTime()) / 60_000, apagado = ['cancelado', 'faltou'].includes(a.status); return <button key={a.id} type="button" onClick={() => abrir(a.id)} title={`${a.paciente} · ${STATUS_AGENDA[a.status as StatusAgenda]}`}
      className={`absolute z-[5] overflow-hidden rounded-md border border-white px-1.5 py-0.5 text-left text-[12px] leading-tight text-[#1c1c1c] shadow-sm hover:z-[6] hover:shadow ${apagado ? 'opacity-50 line-through' : ''}`} style={{ top: topo(minutos(a.inicio, fuso)), height: Math.max(20, dur * PX - 1), left: `${(col / n) * 100}%`, width: `calc(${100 / n}% - 2px)`, background: `color-mix(in srgb, ${c.cor} ${a.status === 'concluido' ? 10 : 20}%, white)`, borderLeft: `3px solid ${c.cor}` }}>
      <span className="block truncate"><b className="font-semibold">{horaLocal(a.inicio, fuso)} {a.nome_social || a.paciente}</b>{a.status !== 'agendado' ? <span className="ml-1 text-[11px]">· {STATUS_AGENDA[a.status as StatusAgenda]}</span> : null}</span>{dur * PX > 31 ? <span className="block truncate text-[11px] text-[#444]">{[a.procedimento, a.convenio, a.teleconsulta && 'Vídeo'].filter(Boolean).join(' · ')}</span> : null}</button> })}
  </div>
}

export function NovoAgendamento({ inicial, fuso, aoFechar, pronto }: { inicial: Linha; fuso: string; aoFechar: () => void; pronto: () => void }) {
  const { inicio } = useInicio()
  const [paciente, setPaciente] = useState<Linha | null>(inicial.paciente ?? null), [criando, setCriando] = useState<string | null>(null)
  const [f, setF] = useState<Linha>({ unidade_id: inicial.unidade_id ?? inicio.unidades[0]?.id, profissional_id: inicial.profissional_id ?? inicio.profissionais[0]?.id ?? '', procedimento_id: inicial.procedimento_id ?? '', sala_id: '', paciente_convenio_id: '', dia: inicial.dia ?? diaLocal(new Date(), fuso), hora: inicial.hora ?? '', duracao: '', encaixe: false, teleconsulta: false, observacoes: '' })
  const [erro, setErro] = useState<string | null>(null), [aviso, setAviso] = useState<string | null>(null), [indo, setIndo] = useState(false)
  const muda = (v: Linha) => setF((a: Linha) => ({ ...a, ...v }))
  const doProf = inicio.vinculos.filter(v => v.profissional_id === f.profissional_id), procs = doProf.length ? inicio.procedimentos.filter(p => doProf.some(v => v.procedimento_id === p.id)) : inicio.procedimentos
  const { dados: ficha } = useClinica(paciente ? `pacientes/${paciente.id}` : null)
  const { dados: livres } = useClinica(f.dia && f.profissional_id && f.unidade_id ? `agenda/livres?dia=${f.dia}&unidade_id=${f.unidade_id}&profissional_id=${f.profissional_id}${f.procedimento_id ? `&procedimento_id=${f.procedimento_id}` : ''}` : null)
  const horas: string[] = (livres?.dias[0]?.horarios ?? []).map((h: string) => horaLocal(h, fuso))
  const campo = (rotulo: string, k: string, el: React.ReactNode) => <div><label htmlFor={'ag-' + k} className="mb-1 block text-[13px] text-[#555]">{rotulo}</label>{el}</div>
  const lista = (k: string, ops: [string, string][], vazio?: string) => <select id={'ag-' + k} value={f[k] ?? ''} onChange={e => muda({ [k]: e.target.value, ...(k === 'profissional_id' ? { procedimento_id: '' } : {}) })} className={entrada + ' h-9'}>{vazio ? <option value="">{vazio}</option> : null}{ops.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
  if (aviso) return <Janela titulo="Agendado" aoFechar={pronto}><Aviso tom="atencao">{aviso}</Aviso><div className="flex justify-end"><button type="button" className={primario} onClick={pronto}>Entendi</button></div></Janela>
  if (criando !== null) return <Janela titulo="Novo paciente" aoFechar={() => setCriando(null)}><NovoPaciente nome={criando} aoCancelar={() => setCriando(null)} aoCriar={p => { setPaciente(p); setCriando(null) }} /></Janela>
  return <Janela titulo="Novo agendamento" aoFechar={aoFechar}>
    {paciente ? <div className="flex items-center justify-between rounded-lg bg-[#f6f6f7] px-3 py-2 text-[14px]"><span><b>{paciente.nome_social || paciente.nome}</b> {mostrarTelefone(paciente.telefone)}</span>{inicial.paciente ? null : <button type="button" className="text-[13px] underline" onClick={() => setPaciente(null)}>Trocar</button>}</div> : <BuscaPaciente aoEscolher={setPaciente} aoCriar={setCriando} />}
    <form className="grid gap-3" onSubmit={async e => {
      e.preventDefault(); setErro(null)
      if (!paciente) return setErro('Escolha o paciente.')
      const comeco = instante(f.dia, f.hora, fuso)
      setIndo(true)
      try {
        const r = await clinica('POST', 'agendamentos', { unidade_id: f.unidade_id, profissional_id: f.profissional_id, paciente_id: paciente.id, procedimento_id: f.procedimento_id || null, sala_id: f.sala_id || null, paciente_convenio_id: f.paciente_convenio_id || null, encaixe: f.encaixe, teleconsulta: f.teleconsulta, observacoes: f.observacoes || null, inicio: comeco.toISOString(), ...(f.duracao ? { fim: new Date(comeco.getTime() + Number(f.duracao) * 60_000).toISOString() } : {}), ...(inicial.lista_espera_id ? { lista_espera_id: inicial.lista_espera_id } : {}) })
        if (r.aviso) setAviso(r.aviso); else pronto()
      } catch (x) { setErro((x as Error).message) } finally { setIndo(false) }
    }}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {campo('Profissional', 'profissional_id', lista('profissional_id', opcoes(inicio.profissionais)))}{campo('Procedimento', 'procedimento_id', lista('procedimento_id', opcoes(procs), 'Sem procedimento'))}
        {campo('Dia', 'dia', <input id="ag-dia" type="date" required value={f.dia} onChange={e => muda({ dia: e.target.value })} className={entrada + ' h-9'} />)}{campo('Hora', 'hora', <input id="ag-hora" type="time" required value={f.hora} onChange={e => muda({ hora: e.target.value })} className={entrada + ' h-9'} />)}
        {horas.length ? <div className="sm:col-span-2"><p className="mb-1 text-[13px] text-[#555]">Horários livres</p><div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">{horas.map(h => <button key={h} type="button" aria-pressed={f.hora === h} onClick={() => muda({ hora: h })} className={`rounded-md border px-2 py-1 text-[13px] ${f.hora === h ? 'border-[#111] bg-[#111] text-white' : 'border-[#ddd] bg-white'}`}>{h}</button>)}</div></div> : null}
        {campo('Duração (min)', 'duracao', <input id="ag-duracao" type="number" min={5} max={480} value={f.duracao} placeholder={livres ? String(livres.duracao) : ''} onChange={e => muda({ duracao: e.target.value })} className={entrada + ' h-9'} />)}
        {inicio.salas.length ? campo('Sala', 'sala_id', lista('sala_id', opcoes(inicio.salas.filter(s => s.unidade_id === f.unidade_id)), 'Sem sala')) : null}
        {inicio.unidades.length > 1 ? campo('Unidade', 'unidade_id', lista('unidade_id', opcoes(inicio.unidades))) : null}
        {ficha?.convenios.length ? campo('Pagamento', 'paciente_convenio_id', lista('paciente_convenio_id', ficha.convenios.map((c: Linha) => [c.id, `${c.convenio}${c.plano ? ' · ' + c.plano : ''}`]), 'Particular')) : null}
      </div>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.teleconsulta} onChange={e => muda({ teleconsulta: e.target.checked })} />Teleconsulta (por vídeo)</label>
      {inicio.config.permite_encaixe ? <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.encaixe} onChange={e => muda({ encaixe: e.target.checked })} />Encaixe (permite dividir o horário)</label> : null}
      {campo('Observações', 'observacoes', <input id="ag-observacoes" maxLength={1000} value={f.observacoes} onChange={e => muda({ observacoes: e.target.value })} className={entrada + ' h-9'} />)}
      {erro ? <Aviso tom="erro">{erro}</Aviso> : null}
      <div className="flex justify-end gap-2"><button type="button" className={secundario} onClick={aoFechar}>Cancelar</button><button type="submit" className={primario} disabled={indo}>Agendar</button></div>
    </form>
  </Janela>
}

function DetalheAgendamento({ id, fuso, aoFechar, mudou }: { id: string; fuso: string; aoFechar: () => void; mudou: () => void }) {
  const { inicio } = useInicio(), { eu } = inicio, router = useRouter(), { dados: a, erro, recarregar } = useClinica(`agendamentos/${id}`), [remarcar, setRemarcar] = useState(false), [cancelar, setCancelar] = useState(false)
  if (!a) return <Janela titulo="Agendamento" aoFechar={aoFechar}>{erro ? <Aviso tom="erro">{erro}</Aviso> : <p className="text-[14px] text-[#777]">Carregando…</p>}</Janela>
  const status = a.status as StatusAgenda, muda = async (v: Linha) => { await clinica('PATCH', `agendamentos/${id}`, { versao: a.versao, ...v }); recarregar(); mudou() }
  const atende = eu.prontuario && a.profissional_id === eu.profissional_id && ['agendado', 'confirmado', 'chegou', 'em_atendimento'].includes(status)
  const acoes = PROXIMOS[status].filter(p => p !== 'cancelado' && (p !== 'faltou' || new Date(a.inicio) < new Date())), rotulo: Record<string, string> = { confirmado: status === 'chegou' ? 'Desfazer chegada' : 'Confirmar', chegou: 'Paciente chegou', faltou: 'Faltou', agendado: status === 'confirmado' ? 'Desfazer confirmação' : 'Reabrir' }
  return <Janela titulo={a.nome_social || a.paciente} aoFechar={aoFechar}>
    <div className="flex flex-wrap items-center gap-2 text-[14px]"><Selo tom={TOM[status]}>{STATUS_AGENDA[status]}</Selo>{a.encaixe ? <Selo>Encaixe</Selo> : null}{a.teleconsulta ? <Selo tom="roxo">Teleconsulta</Selo> : null}{a.origem === 'online' ? <Selo tom="azul">Marcou pela internet</Selo> : null}</div>
    <dl className="grid grid-cols-[110px_1fr] gap-y-1.5 text-[14px] [&_dt]:text-[#777]"><dt>Quando</dt><dd>{quando(a.inicio, fuso)} às {horaLocal(a.fim, fuso)}</dd><dt>Profissional</dt><dd>{a.profissional}</dd><dt>Procedimento</dt><dd>{a.procedimento ?? '—'}</dd><dt>Pagamento</dt><dd>{a.convenio ?? 'Particular'}</dd>{a.sala ? <><dt>Sala</dt><dd>{a.sala}</dd></> : null}
      <dt>Contato</dt><dd>{mostrarTelefone(a.telefone) || '—'}{a.nascimento ? ` · ${idade(a.nascimento, diaLocal(new Date(), fuso))}` : ''}</dd>{a.observacoes ? <><dt>Observações</dt><dd className="whitespace-pre-wrap">{a.observacoes}</dd></> : null}{a.motivo_cancelamento ? <><dt>Motivo</dt><dd>{a.motivo_cancelamento}</dd></> : null}
      {a.lembrete_em ? <><dt>Lembrete</dt><dd>{a.lembrete_erro ? <span className="text-[#a33]">Não enviado: {a.lembrete_erro}</span> : `Enviado em ${quando(a.lembrete_em, fuso)}`}</dd></> : null}{a.video ? <><dt>Vídeo</dt><dd><a className="break-all text-[#2a5db0] underline" href={a.video} target="_blank" rel="noreferrer noopener">{a.video}</a></dd></> : null}</dl>
    {remarcar ? <Formulario campos={[{ k: 'dia', r: 'Novo dia', t: 'data', ob: true, meia: true }, { k: 'hora', r: 'Nova hora', t: 'hora', ob: true, meia: true }, { k: 'profissional_id', r: 'Profissional', t: 'opcao', ob: true, opcoes: opcoes(inicio.profissionais) }, ...(inicio.config.permite_encaixe ? [{ k: 'encaixe', r: 'Encaixe', t: 'sim_nao' } as CampoForm] : [])]} inicial={{ dia: diaLocal(a.inicio, fuso), hora: horaLocal(a.inicio, fuso), profissional_id: a.profissional_id, encaixe: a.encaixe }} botao="Remarcar" aoCancelar={() => setRemarcar(false)}
      aoSalvar={async v => { await muda({ inicio: instante(String(v.dia), String(v.hora), fuso).toISOString(), ...(v.profissional_id !== a.profissional_id ? { profissional_id: v.profissional_id } : {}), ...('encaixe' in v ? { encaixe: v.encaixe } : {}) }); setRemarcar(false) }} />
      : cancelar ? <Formulario campos={[{ k: 'motivo', r: 'Motivo do cancelamento' }]} botao="Cancelar agendamento" aoCancelar={() => setCancelar(false)} aoSalvar={async v => { await muda({ status: 'cancelado', motivo: v.motivo }); setCancelar(false) }} />
      : <div className="flex flex-wrap gap-2 border-t border-[#eee] pt-3">
        {atende ? <Acao classe={primario} fazer={async () => { const r = await clinica('POST', `agendamentos/${id}/atender`); router.push(`/clinica/pacientes/${r.paciente_id}?aba=prontuario`) }}>{status === 'em_atendimento' ? 'Continuar atendimento' : 'Atender'}</Acao> : null}
        {eu.somente_leitura ? null : <>{acoes.map(p => <Acao key={p} fazer={() => muda({ status: p })}>{rotulo[p]}</Acao>)}{['agendado', 'confirmado', 'chegou'].includes(status) ? <><button type="button" className={secundario} onClick={() => setRemarcar(true)}>Remarcar</button><button type="button" className={perigo} onClick={() => setCancelar(true)}>Cancelar</button></> : null}</>}
        <Link className={secundario} href={`/clinica/pacientes/${a.paciente_id}`}>Ficha do paciente</Link>
      </div>}
  </Janela>
}
function Bloqueio({ dia, fuso, prof, bloqueios, aoFechar, mudou }: { dia: string; fuso: string; prof: string; bloqueios: Linha[]; aoFechar: () => void; mudou: () => void }) {
  const { inicio } = useInicio()
  return <Janela titulo="Bloquear horário" descricao="Férias, reunião, feriado: ninguém marca neste período, nem pela internet." aoFechar={aoFechar}>
    <Formulario campos={[{ k: 'profissional_id', r: 'Profissional', t: 'opcao', ob: true, opcoes: opcoes(inicio.profissionais) }, { k: 'de', r: 'Dia', t: 'data', ob: true, meia: true }, { k: 'hi', r: 'Das', t: 'hora', ob: true, meia: true }, { k: 'ate', r: 'Até o dia', t: 'data', ob: true, meia: true }, { k: 'hf', r: 'Às', t: 'hora', ob: true, meia: true }, { k: 'motivo', r: 'Motivo' }]} inicial={{ profissional_id: prof || inicio.profissionais[0]?.id, de: dia, ate: dia, hi: '08:00', hf: '18:00' }} botao="Bloquear" aoCancelar={aoFechar}
      aoSalvar={async v => { await clinica('POST', 'bloqueios', { profissional_id: v.profissional_id, motivo: v.motivo, inicio: instante(String(v.de), String(v.hi), fuso).toISOString(), fim: instante(String(v.ate), String(v.hf), fuso).toISOString() }); mudou(); aoFechar() }} />
    {bloqueios.length ? <ul className="border-t border-[#eee] pt-2 text-[14px]">{bloqueios.map(b => <li key={b.id} className="flex items-center justify-between gap-2 py-1"><span>{quando(b.inicio, fuso)} – {quando(b.fim, fuso)} · {b.motivo || 'Bloqueado'}</span><Acao fazer={async () => { await clinica('PATCH', `bloqueios/${b.id}`, { ativo: false }); mudou() }}>Liberar</Acao></li>)}</ul> : null}
  </Janela>
}
