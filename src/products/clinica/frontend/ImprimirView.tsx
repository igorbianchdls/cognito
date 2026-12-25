'use client'
import { ConteudoRegistro } from './ProntuarioView'
import { useClinica, type Linha } from './api'
import { mostrarCpf, TIPOS_DOCUMENTO } from '../shared/regras'
import { Aviso, dia, primario, quando } from './ui'

const TITULO: Record<string, string> = { evolucoes: 'Evolução', fichas: 'Ficha', prescricoes: 'Receita' }
export function ImprimirView({ tipo, id }: { tipo: string; id: string }) {
  const { dados: d, erro } = useClinica(`registros/${tipo}/${id}`)
  if (!d) return <main className="p-8">{erro ? <Aviso tom="erro">{erro}</Aviso> : 'Carregando…'}</main>
  const vias = tipo === 'prescricoes' && d.registro.tipo !== 'simples' ? ['1ª via: farmácia', '2ª via: paciente'] : ['']
  return <main className="mx-auto max-w-[800px] bg-white p-8 text-[#111] print:max-w-none print:p-0"><div className="mb-6 flex items-center justify-between gap-3 print:hidden"><p className="text-[14px] text-[#666]">Confira e imprima. Para valer, o documento precisa da assinatura do profissional.</p><button type="button" className={primario} onClick={() => window.print()}>Imprimir</button></div>{vias.map((v, i) => <Via key={i} d={d} tipo={tipo} via={v} quebra={i > 0} />)}</main>
}
function Via({ d, tipo, via, quebra }: { d: Linha; tipo: string; via: string; quebra: boolean }) {
  const r = d.registro, c = d.cabecalho, end = (p: (string | null)[]) => p.filter(Boolean).join(', ')
  return <article className="flex min-h-[900px] flex-col py-4 text-[15px]" style={quebra ? { breakBefore: 'page' } : undefined}><header className="border-b border-[#ccc] pb-3 text-center"><p className="text-[18px] font-semibold">{c.empresa}</p><p className="text-[13px] text-[#555]">{end([c.u_logradouro, c.u_numero, c.u_bairro, c.u_cidade, c.u_uf])}{c.u_telefone ? ` · ${c.u_telefone}` : ''}</p></header>
    <h1 className="my-6 text-center text-[20px] font-semibold">{tipo === 'documentos' ? r.titulo || TIPOS_DOCUMENTO[r.tipo] : tipo === 'fichas' ? r.nome : tipo === 'prescricoes' && r.tipo === 'controle_especial' ? 'Receituário de controle especial' : TITULO[tipo]}</h1>{via ? <p className="mb-3 text-right text-[12px]">{via}</p> : null}
    <p className="mb-5"><b>Paciente:</b> {c.nome_social || c.paciente}{c.cpf ? ` · CPF ${mostrarCpf(c.cpf)}` : ''}{c.nascimento ? ` · Nascimento ${dia(c.nascimento)}` : ''}{tipo === 'prescricoes' && c.logradouro ? <><br /><b>Endereço:</b> {end([c.logradouro, c.numero_endereco, c.bairro, c.cidade_paciente, c.uf_paciente])}</> : null}</p>
    <ConteudoRegistro r={r} tipo={tipo} />{r.assinada_em ? null : <p className="mt-6 text-center font-semibold text-[#a33]">RASCUNHO: sem validade</p>}
    <footer className="mt-auto pt-16 text-center"><p className="mb-10 text-left">{[c.u_cidade, dia(r.assinada_em ?? r.criado_em, c.fuso)].filter(Boolean).join(', ')}</p><div className="mx-auto w-72 border-t border-[#111] pt-1">{c.profissional}<br /><span className="text-[13px]">{[c.conselho, c.registro_uf, c.registro].filter(Boolean).join(' ')}{c.rqe ? ` · RQE ${c.rqe}` : ''}{c.especialidade ? ` · ${c.especialidade}` : ''}</span></div>{r.hash ? <p className="mt-6 break-all text-[10px] text-[#777]">Registro interno finalizado em {quando(r.assinada_em, c.fuso)} · {r.hash}. Não é assinatura digital ICP-Brasil.</p> : null}</footer></article>
}
