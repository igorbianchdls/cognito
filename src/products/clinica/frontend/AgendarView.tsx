'use client'
// Página pública de agendamento, sem login: atendimento, profissional, horário e dados.
import { useEffect, useMemo, useState } from 'react'
import { horaLocal, somarDias } from '../shared/regras'
import type { Linha } from './api'
import { Aviso, entrada, primario, secundario } from './ui'

export async function publico(caminho: string, corpo?: Linha) {
  const r = await fetch(`/api/clinica/publico/${caminho}`, corpo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) } : { cache: 'no-store' }).catch(() => null)
  if (!r) throw new Error('Sem conexão. Tente de novo.')
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.erro ?? 'Não foi possível concluir.')
  return d
}
export function Moldura({ clinica, children }: { clinica?: string; children: React.ReactNode }) { return <main className="min-h-dvh bg-[#f6f6f8] px-4 py-8 text-[#111]"><div className="mx-auto grid w-full max-w-xl gap-4 rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.08)]">{clinica ? <p className="text-[14px] text-[#666]">{clinica}</p> : null}{children}</div></main> }
export const enderecoDe = (u: Linha) => [u.logradouro, u.numero, u.bairro, u.cidade, u.uf].filter(Boolean).join(', ')

export function AgendarView({ slug, pagina, hoje }: { slug: string; pagina: Linha; hoje: string }) {
  const [proc, setProc] = useState(''), [prof, setProf] = useState(''), [dia, setDia] = useState(hoje), [vagas, setVagas] = useState<Linha | null>(null), [hora, setHora] = useState(''), [erro, setErro] = useState<string | null>(null), [indo, setIndo] = useState(false), [versao, setVersao] = useState(0)
  const procs = useMemo(() => [...new Map(pagina.oferta.map((o: Linha) => [o.procedimento_id, o.procedimento])).entries()] as [string, string][], [pagina]), profs = pagina.oferta.filter((o: Linha) => o.procedimento_id === proc), escolha = profs.find((o: Linha) => o.profissional_id === prof), chave = `${proc}|${prof}|${dia}|${versao}`
  useEffect(() => {
    if (!proc || !prof) return
    let vivo = true
    publico(`pagina/${slug}/vagas?profissional_id=${prof}&procedimento_id=${proc}&dia=${dia}`).then(d => { if (vivo) setVagas({ ...d, chave }) }, (e: Error) => { if (vivo) { setErro(e.message); setVagas({ dias: [], chave }) } })
    return () => { vivo = false }
  }, [slug, proc, prof, dia, chave])
  const atuais = vagas?.chave === chave ? vagas : null, fuso = atuais?.fuso ?? vagas?.fuso ?? 'America/Sao_Paulo', botao = (on: boolean) => `rounded-lg border px-3 py-2 text-left text-[14px] ${on ? 'border-[#111] bg-[#111] text-white' : 'border-[#ddd] bg-white hover:border-[#999]'}`
  return <Moldura clinica={pagina.clinica}><header><h1 className="text-[24px] font-semibold tracking-[-0.02em]">{pagina.titulo}</h1>{pagina.descricao ? <p className="mt-1 whitespace-pre-wrap text-[15px] text-[#555]">{pagina.descricao}</p> : null}<p className="mt-1 text-[14px] text-[#666]">{[enderecoDe(pagina.unidade), pagina.unidade?.telefone].filter(Boolean).join(' · ')}</p></header>
    {!procs.length ? <Aviso>Não há atendimentos abertos para agendar pela internet. Fale com a clínica.</Aviso> : null}
    {procs.length ? <section><h2 className="mb-2 text-[15px] font-semibold">Qual atendimento?</h2><div className="grid gap-2">{procs.map(([id, n]) => <button key={id} type="button" aria-pressed={proc === id} className={botao(proc === id)} onClick={() => { const l = pagina.oferta.filter((o: Linha) => o.procedimento_id === id); setProc(id); setProf(l.length === 1 ? l[0].profissional_id : ''); setHora(''); setErro(null) }}>{n}</button>)}</div></section> : null}
    {proc && (profs.length > 1 || !prof) ? <section><h2 className="mb-2 text-[15px] font-semibold">Com quem?</h2><div className="grid gap-2">{profs.map((o: Linha) => <button key={o.profissional_id} type="button" aria-pressed={prof === o.profissional_id} className={botao(prof === o.profissional_id)} onClick={() => { setProf(o.profissional_id); setHora(''); setErro(null) }}>{o.profissional}<span className="block text-[12px] opacity-75">{[o.especialidade, o.registro].filter(Boolean).join(' · ')}</span></button>)}</div></section> : null}
    {escolha ? <section><h2 className="mb-1 text-[15px] font-semibold">Quando?</h2><p className="mb-2 text-[13px] text-[#666]">{profs.length === 1 ? `Com ${escolha.profissional}. ` : ''}Dura {escolha.duracao} minutos.</p>
      <div className="mb-3 flex items-center justify-between"><button type="button" className={secundario} disabled={dia <= hoje} onClick={() => { setDia(somarDias(dia, -7)); setHora('') }}>Semana anterior</button><button type="button" className={secundario} onClick={() => { setDia(somarDias(dia, 7)); setHora('') }}>Próxima semana</button></div>
      {!atuais ? <p aria-busy="true" className="py-4 text-[14px] text-[#777]">Buscando horários…</p> : atuais.dias.some((d: Linha) => d.horarios.length) ? <div className="grid gap-3">{atuais.dias.filter((d: Linha) => d.horarios.length).map((d: Linha) => <div key={d.dia}><h3 className="mb-1 text-[13px] text-[#666]">{new Date(d.dia + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</h3><div className="flex flex-wrap gap-2">{d.horarios.map((h: string) => <button key={h} type="button" aria-pressed={hora === h} className={botao(hora === h)} onClick={() => setHora(h)}>{horaLocal(h, fuso)}</button>)}</div></div>)}</div> : <p className="py-4 text-[14px] text-[#777]">Sem horários livres nestes dias.</p>}</section> : null}
    {hora && escolha ? <form className="grid gap-3 border-t border-[#eee] pt-4" onSubmit={async e => {
      e.preventDefault(); const f = new FormData(e.currentTarget); setErro(null); setIndo(true)
      try { const r = await publico(`pagina/${slug}`, { ...Object.fromEntries(['nome', 'cpf', 'nascimento', 'telefone', 'email', 'site'].map(k => [k, f.get(k) || null])), aceita_dados: f.get('aceita_dados') === 'on', aceita_mensagens: f.get('aceita_mensagens') === 'on', profissional_id: prof, procedimento_id: proc, inicio: hora }); window.location.assign(`/agendar/c/${r.token}`) } catch (x) { setErro((x as Error).message); setIndo(false); if (/disponível/.test((x as Error).message)) { setHora(''); setVersao(v => v + 1) } }
    }}><h2 className="text-[15px] font-semibold">Seus dados</h2>{([['nome', 'Nome completo do paciente', 'text', 'name'], ['cpf', 'CPF', 'text', 'off'], ['nascimento', 'Data de nascimento', 'date', 'bday'], ['telefone', 'Celular com DDD', 'tel', 'tel'], ['email', 'E-mail (opcional)', 'email', 'email']] as const).map(([k, r, t, a]) => <label key={k} className="text-[14px] text-[#444]">{r}<input name={k} type={t} required={k !== 'email'} autoComplete={a} inputMode={k === 'cpf' ? 'numeric' : undefined} maxLength={200} className={entrada + ' mt-1 h-10'} /></label>)}
      <input name="site" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute left-[-9999px] h-0 w-0 opacity-0" /><label className="flex items-start gap-2 text-[14px]"><input type="checkbox" name="aceita_dados" required className="mt-1" /><span>Autorizo {pagina.clinica} a usar estes dados para o meu cadastro e atendimento de saúde.</span></label><label className="flex items-start gap-2 text-[14px]"><input type="checkbox" name="aceita_mensagens" className="mt-1" /><span>Quero receber lembretes pelo WhatsApp.</span></label>
      {escolha.preparo ? <Aviso tom="atencao"><b>Preparo:</b> <span className="whitespace-pre-wrap">{escolha.preparo}</span></Aviso> : null}<button type="submit" className={primario + ' h-11'} disabled={indo}>{indo ? 'Agendando…' : 'Agendar'}</button></form> : null}
    {erro ? <Aviso tom="erro">{erro}</Aviso> : null}</Moldura>
}
