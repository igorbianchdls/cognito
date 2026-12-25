'use client'
// O que os atendimentos geraram: itens a cobrar (viram venda no ERP) e o que já foi cobrado.
import { useState } from 'react'
import Link from 'next/link'
import { diaLocal, reais } from '../shared/regras'
import { clinica, useClinica, useInicio, type Linha } from './api'
import { Abas, Acao, Aviso, Carregando, Cartao, dia, Pagina, primario, secundario, Selo, Vazio, entrada } from './ui'

export function CobrancaItens({ pacienteId }: { pacienteId?: string }) {
  const { inicio } = useInicio(), [aba, setAba] = useState<'a_cobrar' | 'cobrados'>('a_cobrar'), { dados, erro, recarregar } = useClinica(`itens?situacao=${aba}${pacienteId ? `&paciente_id=${pacienteId}` : ''}`)
  const [sel, setSel] = useState<Record<string, string[]>>({}), [venc, setVenc] = useState(diaLocal(new Date(), inicio.fuso)), [aviso, setAviso] = useState<{ tom: 'ok' | 'atencao'; texto: string } | null>(null)
  const pode = !inicio.eu.somente_leitura && (inicio.eu.papel !== 'profissional' || inicio.eu.admin)
  const grupos = new Map<string, Linha[]>()
  for (const i of dados?.itens ?? []) { const k = aba === 'a_cobrar' ? i.paciente_id : String(i.venda_id); grupos.set(k, [...(grupos.get(k) ?? []), i]) }
  const contar = (r: Linha) => { setAviso(r.confirmada ? { tom: 'ok', texto: 'Cobrança feita: a conta a receber está no ERP.' } : { tom: 'atencao', texto: r.aviso ?? 'A venda ficou em rascunho no ERP.' }); recarregar() }
  return <div><Abas rotulo="Cobranças" abas={[['a_cobrar', 'A cobrar'], ['cobrados', 'Cobrados']]} atual={aba} aoTrocar={a => { setAba(a); setAviso(null) }} />
    {aviso ? <div className="mb-3"><Aviso tom={aviso.tom}>{aviso.texto}</Aviso></div> : null}{erro ? <Aviso tom="erro">{erro}</Aviso> : !dados ? <Carregando /> : !grupos.size ? <Vazio>{aba === 'a_cobrar' ? 'Nada a cobrar. Os itens aparecem aqui quando um atendimento começa.' : 'Nada cobrado ainda.'}</Vazio> : null}
    {aba === 'a_cobrar' && grupos.size && pode ? <label className="mb-3 flex items-center gap-2 text-[13px] text-[#555]">Vencimento <input type="date" value={venc} onChange={e => setVenc(e.target.value)} className={entrada + ' h-9 !w-auto'} /></label> : null}
    <div className="grid gap-3">{[...grupos].map(([k, itens]) => { const marcados = sel[k] ?? itens.map(i => i.id), v = itens[0].venda, total = itens.filter(i => aba === 'cobrados' || marcados.includes(i.id)).reduce((s, i) => s + Number(i.total), 0); return <Cartao key={k} titulo={itens[0].paciente} acoes={<Link className={secundario} href={`/clinica/pacientes/${itens[0].paciente_id}`}>Ficha</Link>}>
      <ul className="divide-y divide-[#f1f1f1]">{itens.map(i => <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[14px]"><label className="flex items-center gap-2">{aba === 'a_cobrar' && pode ? <input type="checkbox" checked={marcados.includes(i.id)} onChange={e => setSel(a => ({ ...a, [k]: e.target.checked ? [...marcados, i.id] : marcados.filter(x => x !== i.id) }))} /> : null}<span>{i.descricao}{i.quantidade > 1 ? ` × ${i.quantidade}` : ''} <span className="text-[#777]">· {dia(i.iniciado_em, inicio.fuso)} · {i.profissional}</span></span></label><span className="flex items-center gap-2">{reais(i.total)}{aba === 'a_cobrar' && pode ? <Acao confirmar="Tirar este item da cobrança?" fazer={async () => { await clinica('DELETE', `itens/${i.id}`); recarregar() }}>Tirar</Acao> : null}</span></li>)}</ul>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#eee] pt-3 text-[14px]"><b>{reais(total)}</b>{aba === 'a_cobrar' ? pode ? <Acao classe={primario} fazer={async () => contar(await clinica('POST', 'cobrancas', { itens: marcados, vencimento: venc }))}>Cobrar</Acao> : null : <span className="flex flex-wrap items-center gap-2">{v ? <><Selo tom={v.status === 'confirmada' ? (v.recebido >= v.total ? 'verde' : 'azul') : v.status === 'rascunho' ? 'amarelo' : 'vermelho'}>{v.status === 'confirmada' ? (v.recebido >= v.total ? 'Recebido' : v.recebido > 0 ? `Recebido ${reais(v.recebido)}` : 'A receber') : v.status === 'rascunho' ? 'Venda em rascunho' : 'Venda cancelada'}</Selo><span className="text-[#777]">Venda {v.numero}</span></> : <Selo tom="vermelho">Venda excluída do ERP</Selo>}
        {pode && v?.status === 'rascunho' ? <Acao fazer={async () => contar(await clinica('POST', `cobrancas/${k}/confirmar`))}>Confirmar</Acao> : null}{pode && (!v || v.status === 'cancelada') ? <Acao fazer={async () => { await clinica('DELETE', `cobrancas/${k}`); recarregar() }}>Desfazer cobrança</Acao> : null}</span>}</div>
    </Cartao> })}</div></div>
}
export function FinanceiroView() {
  return <Pagina titulo="Cobranças" sub={<>As cobranças viram vendas no ERP. O recebimento é feito em <Link className="underline" href="/erp/financeiro/contas-a-receber">Contas a receber</Link>.</>}><CobrancaItens /></Pagina>
}
