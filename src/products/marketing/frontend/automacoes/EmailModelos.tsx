'use client'
// Modelos de e-mail em blocos: lista, editor (adicionar, mover, apagar blocos), prévia ao vivo com a marca e envio de
// teste para o remetente.
import { useMemo, useState } from 'react'
import { Card, Notice, campoCls, perigo, primario, secundario } from '@/products/analytics/frontend/ui'
import { BLOCK_LABEL, STARTER_TEMPLATES, emailProblems, renderEmailHtml, type EmailBlock } from '../../shared/email'
import { chamar, useApi } from './api'
import { useConfig } from './Configuracoes'

type Modelo = { id?: string; nome: string; assunto: string; pre_cabecalho: string | null; blocos: EmailBlock[]; atualizado_em?: string }
const campo = `${campoCls} mt-1 w-full`
const novoId = () => 'b' + Math.random().toString(36).slice(2, 8)
const EXEMPLO = { nome: 'Maria Souza', primeiro_nome: 'Maria', email: 'maria@exemplo.com' }

function blocoPadrao(tipo: EmailBlock['tipo']): EmailBlock {
  const id = novoId()
  switch (tipo) {
    case 'titulo': return { id, tipo, texto: 'Um título' }
    case 'texto': return { id, tipo, texto: 'Escreva o texto. Use {{primeiro_nome}} para o nome do contato.' }
    case 'botao': return { id, tipo, texto: 'Saiba mais', link: 'https://' }
    case 'imagem': return { id, tipo, url: 'https://', alt: '' }
    case 'divisor': return { id, tipo }
    case 'espaco': return { id, tipo, altura: 24 }
  }
}

export function EmailModelos() {
  const { dados, erro, recarregar } = useApi<{ modelos: Modelo[] }>('/api/marketing/automacoes/email/modelos')
  const [aberto, setAberto] = useState<Modelo | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  if (aberto) return <Editor modelo={aberto} onFechar={m => { setAberto(null); if (m) setMsg(m); recarregar() }} />
  return (
    <div className="grid gap-4">
      {msg ? <p role="status" className="rounded-xl border border-[#ececec] bg-white px-4 py-3 text-[14px]">{msg}</p> : null}
      <Card title="Comece por um modelo pronto">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {STARTER_TEMPLATES.map(t => (
            <button key={t.nome} type="button" onClick={() => setAberto({ nome: t.nome, assunto: t.assunto, pre_cabecalho: null, blocos: t.blocos.map(b => ({ ...b, id: novoId() })) })}
              className="rounded-xl border border-[#ececef] bg-white p-3 text-left text-[13px] hover:border-[#c7c7cc]"><b className="block">{t.nome}</b><span className="text-[#777]">{t.assunto.replace('{{primeiro_nome}}', 'Maria')}</span></button>
          ))}
        </div>
      </Card>
      <Card className="overflow-x-auto p-0">
        <div className="flex items-center justify-between border-b border-[#ececec] px-4 py-2.5">
          <p className="text-[13px] text-[#777]">{dados.modelos.length} modelo(s)</p>
          <button type="button" onClick={() => setAberto({ nome: 'Novo modelo', assunto: '', pre_cabecalho: null, blocos: [blocoPadrao('titulo'), blocoPadrao('texto'), blocoPadrao('botao')] })} className={primario}>Novo modelo</button>
        </div>
        {!dados.modelos.length ? <p className="p-6 text-[14px] text-[#777]">Nenhum modelo ainda. Use um pronto acima ou crie do zero.</p> : (
          <table className="w-full text-left text-[14px]">
            <thead className="border-b border-[#ececec] text-[12px] uppercase tracking-wide text-[#888]"><tr><th className="px-4 py-2 font-medium">Modelo</th><th className="hidden px-4 py-2 font-medium sm:table-cell">Assunto</th><th className="px-4 py-2 font-medium" /></tr></thead>
            <tbody>{dados.modelos.map(m => (
              <tr key={m.id} className="border-b border-[#f3f3f3] last:border-0">
                <td className="px-4 py-2.5"><button type="button" onClick={() => setAberto(m)} className="font-medium hover:underline">{m.nome}</button></td>
                <td className="hidden px-4 py-2.5 text-[#555] sm:table-cell">{m.assunto}</td>
                <td className="px-4 py-2.5 text-right text-[13px]"><button type="button" onClick={() => setAberto({ ...m, id: undefined, nome: m.nome + ' (cópia)' })} className="underline">Duplicar</button></td>
              </tr>))}</tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

function Editor({ modelo, onFechar }: { modelo: Modelo; onFechar: (msg?: string) => void }) {
  const { dados: cfg } = useConfig()
  const [m, setM] = useState<Modelo>(modelo)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const problemas = emailProblems(m.blocos)
  const html = useMemo(() => renderEmailHtml(m.blocos, { vars: EXEMPLO, brand: { logo_url: cfg?.email?.logo_url, brand_color: cfg?.email?.brand_color, from_name: 'Sua empresa' }, unsubscribeUrl: '#', preheader: m.pre_cabecalho }), [m, cfg])
  const muda = (i: number, b: Partial<EmailBlock>) => setM({ ...m, blocos: m.blocos.map((x, j) => (j === i ? { ...x, ...b } as EmailBlock : x)) })
  const move = (i: number, d: number) => { const b = [...m.blocos]; const [x] = b.splice(i, 1); b.splice(Math.max(0, Math.min(b.length, i + d)), 0, x); setM({ ...m, blocos: b }) }
  async function salvar() {
    setBusy(true)
    const r = await chamar<{ id: string }>('POST', '/api/marketing/automacoes/email/modelos', m)
    setBusy(false)
    if (!r.ok) return setMsg(r.erro)
    setM({ ...m, id: r.dados.id }); setMsg('Modelo salvo.')
  }
  async function teste() {
    const para = cfg?.email?.from_email
    if (!m.id || !para) return setMsg(!m.id ? 'Salve o modelo antes do teste.' : 'Configure o remetente em Configurações.')
    const r = await chamar('POST', `/api/marketing/automacoes/email/modelos/${m.id}/teste`, { email: para })
    setMsg(r.ok ? `Teste enviado para ${para}.` : r.erro)
  }
  async function excluir() {
    if (!m.id || !window.confirm(`Excluir o modelo "${m.nome}"? Jornadas e campanhas que usam ele param de enviar este e-mail.`)) return
    const r = await chamar('DELETE', `/api/marketing/automacoes/email/modelos/${m.id}`)
    if (r.ok) onFechar('Modelo excluído.'); else setMsg(r.erro)
  }
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,620px)]">
      <Card title={m.id ? 'Editar modelo' : 'Novo modelo'} className="h-fit">
        <div className="grid gap-3 text-[13px] text-[#555]">
          <label>Nome do modelo<input value={m.nome} onChange={e => setM({ ...m, nome: e.target.value })} className={campo} /></label>
          <label>Assunto<input value={m.assunto} onChange={e => setM({ ...m, assunto: e.target.value })} placeholder="{{primeiro_nome}}, …" className={campo} /></label>
          <label>Texto de pré-visualização (opcional)<input value={m.pre_cabecalho ?? ''} onChange={e => setM({ ...m, pre_cabecalho: e.target.value || null })} placeholder="Aparece ao lado do assunto na caixa de entrada" className={campo} /></label>
          <ol className="grid gap-2">
            {m.blocos.map((b, i) => (
              <li key={b.id} className="rounded-xl border border-[#ececef] bg-[#fafafb] p-2.5">
                <div className="mb-1.5 flex items-center gap-1 text-[12px]"><b className="text-[#111]">{BLOCK_LABEL[b.tipo]}</b>
                  <button type="button" onClick={() => move(i, -1)} disabled={!i} className="ml-auto rounded px-1.5 hover:bg-white disabled:opacity-30" aria-label="Subir">↑</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === m.blocos.length - 1} className="rounded px-1.5 hover:bg-white disabled:opacity-30" aria-label="Descer">↓</button>
                  <button type="button" onClick={() => setM({ ...m, blocos: m.blocos.filter((_, j) => j !== i) })} className="rounded px-1.5 text-[#a33] hover:bg-white" aria-label="Apagar bloco">✕</button>
                </div>
                {b.tipo === 'titulo' ? <input value={b.texto} onChange={e => muda(i, { texto: e.target.value })} className={campo} aria-label="Título" /> : null}
                {b.tipo === 'texto' ? <textarea value={b.texto} onChange={e => muda(i, { texto: e.target.value })} rows={4} className={`${campo} h-auto py-2`} aria-label="Texto" /> : null}
                {b.tipo === 'botao' ? <div className="grid gap-1.5 sm:grid-cols-2"><input value={b.texto} onChange={e => muda(i, { texto: e.target.value })} className={campo} aria-label="Texto do botão" /><input value={b.link} onChange={e => muda(i, { link: e.target.value })} className={campo} aria-label="Link do botão" /></div> : null}
                {b.tipo === 'imagem' ? <div className="grid gap-1.5"><input value={b.url} onChange={e => muda(i, { url: e.target.value })} className={campo} aria-label="Endereço da imagem" placeholder="https://…" /><input value={b.alt ?? ''} onChange={e => muda(i, { alt: e.target.value })} className={campo} aria-label="Descrição da imagem" placeholder="Descrição (acessibilidade)" /><input value={b.link ?? ''} onChange={e => muda(i, { link: e.target.value || undefined })} className={campo} aria-label="Link da imagem" placeholder="Link ao clicar (opcional)" /></div> : null}
                {b.tipo === 'espaco' ? <input type="number" min={8} max={120} value={b.altura ?? 24} onChange={e => muda(i, { altura: Number(e.target.value) })} className={campo} aria-label="Altura do espaço" /> : null}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-1.5">{(Object.keys(BLOCK_LABEL) as EmailBlock['tipo'][]).map(t => <button key={t} type="button" onClick={() => setM({ ...m, blocos: [...m.blocos, blocoPadrao(t)] })} className={secundario}>+ {BLOCK_LABEL[t]}</button>)}</div>
          {problemas.length ? <p className="text-[12px] text-[#b45309]">{problemas.join(' ')}</p> : null}
          {msg ? <p role="status" className="text-[13px] text-[#111]">{msg}</p> : null}
          <div className="flex flex-wrap gap-2 border-t border-[#f2f2f4] pt-3">
            <button type="button" disabled={busy || problemas.length > 0 || !cfg?.pode_editar} onClick={() => void salvar()} className={primario}>Salvar</button>
            <button type="button" disabled={!m.id || !cfg?.email_ligado} onClick={() => void teste()} className={secundario} title={cfg?.email_ligado ? '' : 'O envio de e-mail ainda não foi ligado'}>Enviar teste</button>
            <button type="button" onClick={() => onFechar()} className={secundario}>Voltar</button>
            {m.id ? <button type="button" onClick={() => void excluir()} className={`${perigo} ml-auto`}>Excluir</button> : null}
          </div>
        </div>
      </Card>
      <Card title="Prévia" className="h-fit">
        <p className="mb-2 text-[12px] text-[#888]">Assunto: <b className="text-[#111]">{m.assunto.replace(/\{\{\s*primeiro_nome\s*\}\}/g, 'Maria') || '(sem assunto)'}</b> · com os dados de exemplo da Maria</p>
        <iframe title="Prévia do e-mail" srcDoc={html} sandbox="" className="h-[640px] w-full rounded-lg border border-[#ececef] bg-white" />
      </Card>
    </div>
  )
}
