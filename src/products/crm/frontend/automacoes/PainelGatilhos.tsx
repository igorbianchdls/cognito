'use client'
// Gatilhos da jornada: o que faz um contato entrar (mensagem, comentário, compra, formulário…).
import { useEffect, useState } from 'react'
import { useAuth } from '@clerk/nextjs'
import { MARKETING_TRIGGERS, TRIGGER_LABEL, type TriggerKind } from '../../shared/fluxos'
import { CHANNEL_LABEL } from '@/products/crm/shared/rules'
import { deniedMessage, supabase, type Channel } from '@/products/crm/frontend/data'
import { type Trigger, type Ctx, input } from './editorComum'

export function TriggersPanel({ flowId, channels, ctx, onMessage }: { flowId: string; channels: Channel[]; ctx: Ctx; onMessage: (m: { text: string; error?: boolean }) => void }) {
  const { orgId } = useAuth()
  const [list, setList] = useState<Trigger[]>([])
  const [version, setVersion] = useState(0)
  const [kind, setKind] = useState<TriggerKind>('palavra_chave')
  const [form, setForm] = useState({ palavras: '', modo: 'contem', codigo: '', post: '', resposta_publica: '', produto: '', canal: '', segmento: '', etiqueta: '', formulario: '', campo: 'aniversario', hora: '09:00', valor_minimo: '', origem: '', incluir_atuais: false })
  const marketing = (MARKETING_TRIGGERS as readonly string[]).includes(kind)
  useEffect(() => {
    let live = true
    void supabase().from('triggers').select('id, kind, channel_id, config, active').eq('flow_id', flowId).order('created_at').then(r => { if (live) setList((r.data ?? []) as Trigger[]) })
    return () => { live = false }
  }, [flowId, version])
  async function add() {
    const palavras = form.palavras.split(',').map(s => s.trim()).filter(Boolean)
    const config: Record<string, unknown> = kind === 'palavra_chave' ? { palavras, modo: form.modo } : kind === 'link_ref' ? { codigo: form.codigo.trim() }
      : kind === 'comentario' ? { palavras, post: form.post.trim() || undefined, resposta_publica: form.resposta_publica.trim() || undefined }
        : kind === 'story' ? { palavras } : ['compra', 'reembolso', 'carrinho_abandonado'].includes(kind) ? { produto: form.produto.trim() || undefined }
          : kind === 'segmento' ? { segmento: form.segmento, incluir_atuais: form.incluir_atuais || undefined } : kind === 'etiqueta' ? { etiqueta: form.etiqueta }
            : kind === 'formulario' ? { formulario: form.formulario || undefined } : kind === 'data' ? { campo: form.campo.trim(), hora: form.hora }
              : kind === 'erp_compra' ? { valor_minimo: Number(form.valor_minimo) || undefined } : kind === 'cliente_novo' ? { origem: form.origem.trim() || undefined }
                : kind === 'lead_anuncio' ? { formulario: form.formulario.trim() || undefined } : {}
    if (kind === 'segmento' && !form.segmento) return onMessage({ text: 'Escolha o público.', error: true })
    if (kind === 'etiqueta' && !form.etiqueta) return onMessage({ text: 'Escolha a etiqueta.', error: true })
    if (kind === 'data' && !/^[a-z][a-z0-9_]{0,39}$/.test(form.campo.trim())) return onMessage({ text: 'Escreva o nome do campo com a data (ex.: aniversario).', error: true })
    if (kind === 'palavra_chave' && !palavras.length) return onMessage({ text: 'Escreva ao menos uma palavra.', error: true })
    if (kind === 'link_ref' && !/^[A-Za-z0-9_-]{3,40}$/.test(form.codigo.trim())) return onMessage({ text: 'Código com 3 a 40 letras, números, - ou _ (ex.: anuncio_verao).', error: true })
    const { error } = await supabase().from('triggers').insert({ workspace_id: orgId, flow_id: flowId, kind, config, channel_id: marketing ? null : form.canal || null })
    onMessage(error ? { text: deniedMessage(error, 'Não foi possível adicionar.'), error: true } : { text: 'Gatilho adicionado. Publique a automação para ele valer.' })
    if (!error) { setForm({ ...form, palavras: '', codigo: '', post: '', resposta_publica: '', produto: '' }); setVersion(v => v + 1) }
  }
  const wa = channels.find(c => c.kind === 'whatsapp' && c.display)
  const describe = (t: Trigger) => {
    const c = t.config, w = Array.isArray(c.palavras) ? (c.palavras as string[]).join(', ') : ''
    if ((MARKETING_TRIGGERS as readonly string[]).includes(t.kind)) return [
      typeof c.segmento === 'string' && `público ${ctx.segments.find(s => s.id === c.segmento)?.name ?? '(apagado)'}`, c.incluir_atuais && 'inclui quem já estava',
      t.kind === 'etiqueta' && typeof c.etiqueta === 'string' && `etiqueta ${ctx.tags.find(x => x.id === c.etiqueta)?.name ?? '(apagada)'}`,
      t.kind === 'formulario' && (typeof c.formulario === 'string' ? `formulário ${ctx.forms.find(x => x.id === c.formulario)?.name ?? '(apagado)'}` : 'qualquer formulário'),
      t.kind === 'data' && `campo ${String(c.campo)} às ${String(c.hora ?? '09:00')}`, c.valor_minimo && `a partir de R$ ${String(c.valor_minimo)}`, c.origem && `origem ${String(c.origem)}`,
      t.kind === 'lead_anuncio' && (c.formulario ? `formulário ${String(c.formulario)}` : 'qualquer formulário de anúncio'), t.kind === 'manual' && 'pelo botão Iniciar na lista de jornadas'].filter(Boolean).join(' · ')
    return [w && `"${w}"`, c.modo === 'igual' && 'mensagem exata', c.codigo && `código ${c.codigo}`, c.post && `post ${c.post}`, c.resposta_publica && 'com resposta pública', c.produto && `produto ${c.produto}`,
      t.channel_id ? channels.find(ch => ch.id === t.channel_id)?.name : 'todos os canais'].filter(Boolean).join(' · ')
  }
  return (
    <div className="grid gap-3 text-[13px]">
      <p className="text-[#555]">O que faz esta automação começar. O primeiro que combinar vale.</p>
      <ul className="grid gap-1.5">
        {list.map(t => (
          <li key={t.id} className="rounded-lg border border-[#ececef] px-3 py-2">
            <div className="flex items-center gap-2"><b>{TRIGGER_LABEL[t.kind]}</b>
              <label className="ml-auto flex items-center gap-1 text-[12px]"><input type="checkbox" checked={t.active} onChange={async e => { await supabase().from('triggers').update({ active: e.target.checked }).eq('id', t.id); setVersion(v => v + 1) }} />ligado</label>
              <button type="button" onClick={async () => { await supabase().from('triggers').delete().eq('id', t.id); setVersion(v => v + 1) }} className="text-[#a33]" aria-label="Remover gatilho">✕</button>
            </div>
            <p className="text-[12px] text-[#666]">{describe(t)}</p>
            {t.kind === 'link_ref' && wa?.display ? <p className="mt-1 break-all text-[12px] text-[#2563eb]">wa.me/{wa.display.replace(/\D/g, '')}?text={encodeURIComponent(String(t.config.codigo))}</p> : null}
          </li>
        ))}
        {!list.length ? <li className="text-[12px] text-[#a33]">Sem gatilho: a automação só roda se outra a chamar.</li> : null}
      </ul>
      <div className="grid gap-2 rounded-xl bg-[#f7f7f8] p-3">
        <label className="text-[#555]">Novo gatilho<select value={kind} onChange={e => setKind(e.target.value as TriggerKind)} className={input}>{Object.entries(TRIGGER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        {kind === 'palavra_chave' || kind === 'comentario' || kind === 'story' ? (
          <label className="text-[#555]">Palavras (separadas por vírgula){kind !== 'palavra_chave' ? ' — vazio = qualquer' : ''}<input value={form.palavras} onChange={e => setForm({ ...form, palavras: e.target.value })} className={input} placeholder="preço, quero, link" /></label>
        ) : null}
        {kind === 'palavra_chave' ? <select value={form.modo} onChange={e => setForm({ ...form, modo: e.target.value })} className={input} aria-label="Modo"><option value="contem">A mensagem contém</option><option value="igual">A mensagem é exatamente</option></select> : null}
        {kind === 'link_ref' ? <label className="text-[#555]">Código<input value={form.codigo} onChange={e => setForm({ ...form, codigo: e.target.value })} className={input} placeholder="anuncio_verao" /></label> : null}
        {kind === 'comentario' ? (<>
          <label className="text-[#555]">Só no post (id, opcional)<input value={form.post} onChange={e => setForm({ ...form, post: e.target.value })} className={input} /></label>
          <label className="text-[#555]">Resposta pública no comentário (opcional)<input value={form.resposta_publica} onChange={e => setForm({ ...form, resposta_publica: e.target.value })} className={input} placeholder="Te mandei no Direct! 📩" /></label>
        </>) : null}
        {['compra', 'reembolso', 'carrinho_abandonado'].includes(kind) ? <label className="text-[#555]">Só para o produto (opcional)<input value={form.produto} onChange={e => setForm({ ...form, produto: e.target.value })} className={input} /></label> : null}
        {kind === 'segmento' ? (<>
          <label className="text-[#555]">Público<select value={form.segmento} onChange={e => setForm({ ...form, segmento: e.target.value })} className={input}><option value="">Escolha…</option>{ctx.segments.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="flex items-center gap-2 text-[#555]"><input type="checkbox" checked={form.incluir_atuais} onChange={e => setForm({ ...form, incluir_atuais: e.target.checked })} />Incluir quem já está no público hoje</label>
          <p className="text-[12px] text-[#8e8e93]">Confere a cada poucos minutos quem entrou. Sem a opção acima, só quem entrar daqui em diante.</p>
        </>) : null}
        {kind === 'etiqueta' ? <label className="text-[#555]">Etiqueta<select value={form.etiqueta} onChange={e => setForm({ ...form, etiqueta: e.target.value })} className={input}><option value="">Escolha…</option>{ctx.tags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label> : null}
        {kind === 'formulario' ? <label className="text-[#555]">Formulário<select value={form.formulario} onChange={e => setForm({ ...form, formulario: e.target.value })} className={input}><option value="">Qualquer formulário</option>{ctx.forms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label> : null}
        {kind === 'data' ? (<>
          <label className="text-[#555]">Campo com a data (dia/mês/ano ou AAAA-MM-DD)<input value={form.campo} onChange={e => setForm({ ...form, campo: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} className={input} /></label>
          <label className="text-[#555]">Hora<input type="time" value={form.hora} onChange={e => setForm({ ...form, hora: e.target.value })} className={input} /></label>
          <p className="text-[12px] text-[#8e8e93]">Todo ano, no dia e mês do campo (bom para aniversário). Uma vez por ano por contato.</p>
        </>) : null}
        {kind === 'erp_compra' ? <label className="text-[#555]">Valor mínimo da venda (opcional)<input type="number" min={0} value={form.valor_minimo} onChange={e => setForm({ ...form, valor_minimo: e.target.value })} className={input} placeholder="0" /></label> : null}
        {kind === 'erp_compra' ? <p className="text-[12px] text-[#8e8e93]">Venda confirmada no ERP de um cliente ligado a um contato do CRM.</p> : null}
        {kind === 'cliente_novo' ? <label className="text-[#555]">Só desta origem (opcional)<input value={form.origem} onChange={e => setForm({ ...form, origem: e.target.value })} className={input} placeholder="site, anúncio, importação…" /></label> : null}
        {kind === 'lead_anuncio' ? <label className="text-[#555]">Só deste formulário da Meta (id, opcional)<input value={form.formulario} onChange={e => setForm({ ...form, formulario: e.target.value })} className={input} /></label> : null}
        {kind === 'manual' ? <p className="text-[12px] text-[#8e8e93]">Aparece o botão Iniciar na lista de jornadas: você escolhe o público, vê quantos contatos e confirma.</p> : null}
        {!marketing && kind !== 'compra' && kind !== 'reembolso' && kind !== 'carrinho_abandonado' ? (
          <label className="text-[#555]">Canal<select value={form.canal} onChange={e => setForm({ ...form, canal: e.target.value })} className={input}><option value="">Todos</option>{channels.map(c => <option key={c.id} value={c.id}>{c.name} ({CHANNEL_LABEL[c.kind]})</option>)}</select></label>
        ) : null}
        {kind === 'comentario' || kind === 'story' ? <p className="text-[12px] text-[#8e8e93]">Precisa do Instagram conectado com as permissões de comentários e mensagens da Meta.</p> : null}
        {kind === 'fora_do_horario' ? <p className="text-[12px] text-[#8e8e93]">Use o horário de Configurações. Roda no máximo uma vez a cada 12 h por contato.</p> : null}
        {['compra', 'reembolso', 'carrinho_abandonado'].includes(kind) ? <p className="text-[12px] text-[#8e8e93]">Precisa de uma integração de vendas em Canais → Integrações.</p> : null}
        <button type="button" onClick={() => void add()} className="h-8 rounded-lg bg-[#111] text-white">Adicionar gatilho</button>
      </div>
    </div>
  )
}
