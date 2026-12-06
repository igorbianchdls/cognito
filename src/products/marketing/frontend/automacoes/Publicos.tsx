'use client'
// Públicos: importar uma lista (planilha CSV lida no navegador) e o alcance de um público em cada canal.
import { useEffect, useState } from 'react'
import { useAuth } from '@clerk/nextjs'
import { Card, campoCls, primario } from '@/products/analytics/frontend/ui'
import { supabase } from '@/products/crm/frontend/data'
import { chamar, num } from './api'

/** Lê um CSV simples (vírgula ou ponto e vírgula, com aspas); a primeira linha tem os nomes das colunas. */
export function lerCsv(texto: string) {
  const linhas: string[][] = []
  let campo = '', linha: string[] = [], aspas = false
  const sep = (texto.split('\n')[0].match(/;/g)?.length ?? 0) > (texto.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (aspas) { if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++ } else if (c === '"') aspas = false; else campo += c; continue }
    if (c === '"') aspas = true
    else if (c === sep) { linha.push(campo); campo = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && texto[i + 1] === '\n') i++; linha.push(campo); campo = ''; if (linha.some(x => x.trim())) linhas.push(linha); linha = [] }
    else campo += c
  }
  linha.push(campo); if (linha.some(x => x.trim())) linhas.push(linha)
  const [cab, ...resto] = linhas
  if (!cab) return []
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
  const col = (...nomes: string[]) => cab.findIndex(h => nomes.includes(norm(h)))
  const iNome = col('nome', 'name', 'nome completo'), iEmail = col('email', 'e-mail'), iTel = col('telefone', 'celular', 'whatsapp', 'phone', 'fone')
  return resto.map(l => ({ nome: iNome >= 0 ? l[iNome]?.trim() : '', email: iEmail >= 0 ? l[iEmail]?.trim() : '', telefone: iTel >= 0 ? l[iTel]?.trim() : '' }))
}

export function ImportarLista({ onPronto }: { onPronto?: () => void }) {
  const [nome, setNome] = useState('')
  const [linhas, setLinhas] = useState<ReturnType<typeof lerCsv>>([])
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function importar() {
    setBusy(true)
    const r = await chamar<{ criados: number; atualizados: number; ignorados: number; erros: unknown[] }>('POST', '/api/marketing/automacoes/publicos/importar', { nome, contatos: linhas })
    setBusy(false)
    if (!r.ok) return setMsg(r.erro)
    setMsg(`Lista importada: ${num(r.dados.criados)} novo(s), ${num(r.dados.atualizados)} atualizado(s)${r.dados.ignorados ? `, ${num(r.dados.ignorados)} linha(s) sem e-mail ou telefone` : ''}. O público "Lista: ${nome}" foi criado.`)
    setLinhas([]); setNome(''); onPronto?.()
  }
  return (
    <Card title="Importar lista (CSV)" className="h-fit">
      <div className="grid gap-3 text-[13px] text-[#555]">
        <p>Colunas aceitas: nome, email, telefone. Quem já existe (mesmo e-mail ou telefone) é atualizado. Importe só contatos que pediram para receber.</p>
        <label>Nome da lista<input value={nome} maxLength={30} onChange={e => setNome(e.target.value)} placeholder="Ex.: Feira 2026" className={`${campoCls} mt-1 w-full`} /></label>
        <label>Planilha<input type="file" accept=".csv,text/csv" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 5_000_000) return setMsg('Arquivo grande demais (até 5 MB).'); setLinhas(lerCsv(await f.text())); setMsg(null) }} className="mt-1 block w-full text-[13px]" /></label>
        {linhas.length ? <p>{num(linhas.length)} linha(s) lida(s); {num(linhas.filter(l => l.email || l.telefone).length)} com e-mail ou telefone.</p> : null}
        {msg ? <p role="status" className="text-[#111]">{msg}</p> : null}
        <button type="button" disabled={busy || !nome.trim() || !linhas.length} onClick={() => void importar()} className={`${primario} w-fit`}>{busy ? 'Importando…' : 'Importar'}</button>
      </div>
    </Card>
  )
}

export function AlcancePorCanal() {
  const { orgId } = useAuth()
  const [segs, setSegs] = useState<{ id: string; name: string }[] | null>(null)
  const [sel, setSel] = useState('')
  const [r, setR] = useState<Record<string, number> | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    if (!orgId) return
    let vivo = true
    void supabase().from('segments').select('id, name').eq('workspace_id', orgId).order('name').then(x => { if (vivo) setSegs((x.data ?? []) as { id: string; name: string }[]) })
    return () => { vivo = false }
  }, [orgId])
  async function ver(id: string) {
    setSel(id); setR(null); if (!id) return
    const x = await chamar<Record<string, number>>('GET', `/api/marketing/automacoes/publicos/${id}/alcance`)
    if (x.ok) { setR(x.dados); setMsg(null) } else setMsg(x.erro)
  }
  return (
    <Card title="Alcance por canal" className="h-fit">
      <div className="grid gap-3 text-[13px] text-[#555]">
        <select value={sel} onChange={e => void ver(e.target.value)} aria-label="Público" className={`${campoCls} w-full`}><option value="">Escolha um público…</option>{(segs ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {msg ? <p role="alert">{msg}</p> : null}
        {r ? <dl className="grid grid-cols-2 gap-2">{[['No público', r.total], ['E-mail', r.email], ['SMS', r.sms], ['WhatsApp', r.whatsapp], ['Instagram', r.instagram]].map(([l, v]) => (
          <div key={String(l)} className="rounded-lg bg-[#fafafa] p-2"><dt className="text-[12px] text-[#777]">{l}</dt><dd className="text-[18px] font-semibold tabular-nums text-[#111]">{num(Number(v))}</dd></div>))}</dl> : null}
        <p className="text-[12px] text-[#888]">Conta quem tem o contato do canal e não pediu para sair dele.</p>
      </div>
    </Card>
  )
}
