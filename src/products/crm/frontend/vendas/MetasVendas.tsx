'use client'
// Metas do mês (crm_metas e crm_definir_metas). Com o ERP, é a mesma meta de lá, por vendedor do ERP e com as vendas
// confirmadas; só com o CRM, é por pessoa e com os negócios ganhos.
import { useState } from 'react'
import { Card, Notice, campoCls, primario, secundario } from '@/products/analytics/frontend/ui'
import { crm, dinheiro, useCrm, useMembros } from '../api'

type Linha = { meta?: number; realizado: number; percentual?: number }
type Metas = { mes: string; fonte: 'erp' | 'crm'; empresa?: Linha; vendedores: (Linha & { vendedor_id?: string; responsavel_id?: string; nome?: string })[] }
type Alvo = { chave: string; nome: string; linha: Linha; corpo: (meta: number | null) => Record<string, unknown> }

const mesAtual = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
const valorDigitado = (t: string) => (t.trim() ? Number(t.trim().replace(/\./g, '').replace(',', '.')) : null)

export function MetasVendas() {
  const membros = useMembros()
  const [mes, setMes] = useState(mesAtual)
  const r = useCrm<Metas>('/metas', { mes })
  const [editando, setEditando] = useState<{ chave: string; texto: string } | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const d = r.dados?.mes === mes ? r.dados : null

  const pessoas: Alvo[] = !d ? [] : d.fonte === 'erp'
    ? d.vendedores.map(v => ({ chave: v.vendedor_id!, nome: v.nome ?? 'Vendedor', linha: v, corpo: meta => ({ vendedores: [{ vendedor_id: Number(v.vendedor_id), meta }] }) }))
    : [...membros.map(m => ({ id: m.id, nome: m.name })), ...d.vendedores.filter(v => v.responsavel_id && v.responsavel_id !== 'ninguem' && !membros.some(m => m.id === v.responsavel_id)).map(v => ({ id: v.responsavel_id!, nome: 'Equipe' }))]
      .map(m => ({ chave: m.id, nome: m.nome, linha: d.vendedores.find(v => v.responsavel_id === m.id) ?? { realizado: 0 }, corpo: (meta: number | null) => ({ vendedores: [{ responsavel_id: m.id, meta }] }) }))
      .sort((a, b) => b.linha.realizado - a.linha.realizado)
  const alvos: Alvo[] = [...(d?.empresa ? [{ chave: 'empresa', nome: 'Empresa', linha: d.empresa, corpo: (meta: number | null) => ({ empresa: meta }) }] : []), ...pessoas]

  async function salvar(alvo: Alvo) {
    const valor = valorDigitado(editando?.texto ?? '')
    if (valor !== null && !(valor > 0)) return setErro('Informe um valor maior que zero, ou deixe vazio para apagar a meta.')
    setSalvando(true); setErro(null)
    try { await crm('PUT', '/metas', { mes, ...alvo.corpo(valor) }); setEditando(null); r.recarregar() }
    catch (e) { setErro((e as Error).message) }
    finally { setSalvando(false) }
  }

  return <div className="grid gap-4">
    <div><input type="month" value={mes} onChange={e => { setMes(e.target.value || mesAtual()); setEditando(null); setErro(null) }} aria-label="Mês das metas" className={campoCls} /></div>
    {erro ? <Notice tone="error">{erro}</Notice> : null}
    {!d ? <Notice tone={r.erro ? 'error' : 'muted'}>{r.erro ?? 'Carregando…'}</Notice> : <Card>
      <p className="mb-3 text-[13px] text-[#777]">{d.fonte === 'erp' ? 'É a mesma meta do ERP. O realizado são as vendas confirmadas no mês.' : 'O realizado são os negócios ganhos no mês.'}</p>
      <ul className="grid gap-1">{alvos.map(a => <li key={a.chave} aria-label={a.nome} className="grid gap-2 border-t border-[#f0f0f0] py-3 text-[13px] first:border-t-0 sm:grid-cols-[180px_1fr_auto] sm:items-center">
        <span className={a.chave === 'empresa' ? 'font-semibold' : 'font-medium'}>{a.nome}</span>
        <span className="min-w-0"><span className="mb-1 block tabular-nums text-[#555]">{dinheiro(a.linha.realizado)}{a.linha.meta ? ` de ${dinheiro(a.linha.meta)} · ${(a.linha.percentual ?? 0).toLocaleString('pt-BR')}%` : ' · sem meta'}</span>
          <span className="block h-2 rounded bg-[#f2f2f4]"><span className={`block h-2 rounded ${(a.linha.percentual ?? 0) >= 100 ? 'bg-[#16a34a]' : 'bg-[#2563eb]'}`} style={{ width: `${Math.min(100, a.linha.meta ? a.linha.percentual ?? 0 : 0)}%` }} /></span></span>
        {editando?.chave === a.chave ? <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); void salvar(a) }}>
          <input autoFocus inputMode="decimal" value={editando.texto} onChange={e => setEditando({ chave: a.chave, texto: e.target.value })} placeholder="R$ (vazio apaga)" aria-label={`Meta de ${a.nome}`} className={`${campoCls} w-36`} />
          <button type="submit" disabled={salvando} className={primario}>Salvar</button>
          <button type="button" onClick={() => setEditando(null)} className={secundario}>Cancelar</button>
        </form> : <button type="button" className={secundario} onClick={() => { setErro(null); setEditando({ chave: a.chave, texto: a.linha.meta ? a.linha.meta.toLocaleString('pt-BR', { useGrouping: false }) : '' }) }}>{a.linha.meta ? 'Alterar meta' : 'Definir meta'}</button>}
      </li>)}</ul>
      {d.fonte === 'erp' && !pessoas.length ? <p className="text-[13px] text-[#777]">Nenhum vendedor cadastrado no ERP. Cadastre em Cadastros › Vendedores.</p> : null}
    </Card>}
  </div>
}
