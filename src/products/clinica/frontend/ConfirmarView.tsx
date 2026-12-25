'use client'
// O link que o paciente recebe: ver, confirmar ou cancelar a consulta.
import { useState } from 'react'
import { enderecoDe, Moldura, publico } from './AgendarView'
import type { Linha } from './api'
import { Acao, Aviso, perigo, primario } from './ui'

const SITUACAO: Record<string, ['ok' | 'normal' | 'atencao', string]> = { agendado: ['normal', 'Consulta marcada. Você vem?'], confirmado: ['ok', 'Presença confirmada. Até lá!'], cancelado: ['atencao', 'Esta consulta foi cancelada.'], chegou: ['ok', 'Você já chegou.'], em_atendimento: ['ok', 'Atendimento em curso.'], concluido: ['normal', 'Esta consulta já aconteceu.'], faltou: ['atencao', 'Esta consulta passou.'] }
export function ConfirmarView({ token, inicial }: { token: string; inicial: Linha }) {
  const [a, setA] = useState(inicial), [tom, texto] = SITUACAO[a.status], responder = async (acao: string) => setA(await publico(`confirmacao/${token}`, { acao }))
  return <Moldura clinica={a.clinica}><h1 className="text-[22px] font-semibold">Olá, {a.nome}</h1><Aviso tom={tom}>{texto}</Aviso>
    <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-[15px] [&_dt]:text-[#777]"><dt>Quando</dt><dd>{new Date(a.inicio).toLocaleString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: a.fuso })}</dd><dt>Com</dt><dd>{a.profissional}</dd>{a.procedimento ? <><dt>Atendimento</dt><dd>{a.procedimento}</dd></> : null}<dt>Onde</dt><dd>{a.teleconsulta ? 'Por vídeo' : [a.unidade, enderecoDe(a)].filter(Boolean).join(' · ')}</dd>{a.telefone ? <><dt>Telefone</dt><dd>{a.telefone}</dd></> : null}</dl>
    {a.preparo && a.pode_responder ? <Aviso tom="atencao"><b>Preparo:</b> <span className="whitespace-pre-wrap">{a.preparo}</span></Aviso> : null}{a.video ? <a className={primario + ' h-11'} href={a.video} target="_blank" rel="noreferrer noopener">Entrar na consulta por vídeo</a> : null}
    {a.pode_responder ? <div className="flex flex-wrap gap-2">{a.status !== 'confirmado' ? <Acao classe={primario} fazer={() => responder('confirmar')}>Confirmar presença</Acao> : null}<Acao classe={perigo} confirmar="Cancelar esta consulta?" fazer={() => responder('cancelar')}>Cancelar consulta</Acao></div> : null}<p className="text-[13px] text-[#777]">Guarde este link para ver ou cancelar a consulta.</p></Moldura>
}
