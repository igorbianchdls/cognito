// E-mail de marketing em blocos: o editor monta a lista, o servidor transforma em HTML (com logo e cor da marca, rodapé
// com endereço e descadastro) e em texto simples. Regras puras, usadas pela tela (prévia) e pelo envio.

export type EmailBlock =
  | { id: string; tipo: 'titulo'; texto: string }
  | { id: string; tipo: 'texto'; texto: string }
  | { id: string; tipo: 'botao'; texto: string; link: string }
  | { id: string; tipo: 'imagem'; url: string; alt?: string; link?: string }
  | { id: string; tipo: 'divisor' }
  | { id: string; tipo: 'espaco'; altura?: number }

export type EmailBrand = { logo_url?: string | null; brand_color?: string | null; from_name?: string | null; address?: string | null }

export const BLOCK_LABEL: Record<EmailBlock['tipo'], string> = { titulo: 'Título', texto: 'Texto', botao: 'Botão', imagem: 'Imagem', divisor: 'Divisor', espaco: 'Espaço' }
export const MAX_BLOCKS = 60

const HTTPS = /^https:\/\/[^\s"'<>]+$/
const LINK = /^(https:\/\/[^\s"'<>]+|mailto:[^\s"'<>]+|\{\{\s*[a-z_]+\s*\}\})$/i

/** Problemas que impedem salvar/enviar (lista vazia = ok). */
export function emailProblems(blocks: unknown): string[] {
  if (!Array.isArray(blocks)) return ['Modelo inválido.']
  if (!blocks.length) return ['O e-mail não tem blocos.']
  if (blocks.length > MAX_BLOCKS) return [`Use no máximo ${MAX_BLOCKS} blocos.`]
  const out: string[] = []
  for (const b of blocks as EmailBlock[]) {
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') { out.push('Bloco inválido.'); continue }
    switch (b.tipo) {
      case 'titulo': case 'texto':
        if (typeof b.texto !== 'string' || !b.texto.trim()) out.push(`${BLOCK_LABEL[b.tipo]} sem texto.`)
        else if (b.texto.length > 10000) out.push(`${BLOCK_LABEL[b.tipo]} grande demais.`)
        break
      case 'botao':
        if (!b.texto?.trim() || b.texto.length > 60) out.push('Botão precisa de texto com até 60 caracteres.')
        if (!LINK.test(b.link ?? '')) out.push('O link do botão precisa começar com https://.')
        break
      case 'imagem':
        if (!HTTPS.test(b.url ?? '')) out.push('A imagem precisa de um endereço https://.')
        if (b.link && !LINK.test(b.link)) out.push('O link da imagem precisa começar com https://.')
        break
      case 'divisor': case 'espaco': break
      default: out.push('Tipo de bloco desconhecido.')
    }
  }
  return [...new Set(out)]
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const fillVars = (text: string, vars: Record<string, unknown>) =>
  text.replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi, (_, k: string) => { const v = vars[k.toLowerCase()]; return v == null ? '' : String(v) })
const color = (c?: string | null) => (c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#111111')

export type RenderOptions = {
  vars?: Record<string, unknown>
  brand?: EmailBrand
  unsubscribeUrl: string
  preheader?: string | null
  /** Troca cada link por um link de rastreio (cliques); sem ele, os links vão direto. */
  trackLink?: (url: string) => string
  /** Imagem de 1 pixel para contar aberturas. */
  openPixelUrl?: string
}

/** Blocos → HTML de e-mail (tabelas simples, estilos em linha, largura 600). */
export function renderEmailHtml(blocks: EmailBlock[], o: RenderOptions) {
  const vars = o.vars ?? {}, brand = o.brand ?? {}, main = color(brand.brand_color)
  const href = (raw: string) => { const u = fillVars(raw, vars).trim(); if (!/^(https:\/\/|mailto:)/i.test(u)) return null; return o.trackLink && u.startsWith('https://') ? o.trackLink(u) : u }
  const text = (s: string) => esc(fillVars(s, vars)).replace(/https:\/\/[^\s<]+/g, u => { const h = href(u.replace(/&amp;/g, '&')); return h ? `<a href="${esc(h)}" style="color:${main}">${u}</a>` : u }).replace(/\n/g, '<br>')
  const rows = blocks.map(b => {
    switch (b.tipo) {
      case 'titulo': return `<tr><td style="padding:8px 32px;font:700 24px/1.3 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111">${text(b.texto)}</td></tr>`
      case 'texto': return `<tr><td style="padding:8px 32px;font:16px/1.6 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#333">${text(b.texto).split(/(?:<br>){2,}/).map(p => `<p style="margin:0 0 14px">${p}</p>`).join('')}</td></tr>`
      case 'botao': { const h = href(b.link); return h ? `<tr><td style="padding:12px 32px"><a href="${esc(h)}" style="display:inline-block;background:${main};color:#fff;text-decoration:none;font:600 16px/1 -apple-system,Segoe UI,Roboto,Arial,sans-serif;padding:14px 24px;border-radius:8px">${esc(fillVars(b.texto, vars))}</a></td></tr>` : '' }
      case 'imagem': { const img = `<img src="${esc(b.url)}" alt="${esc(b.alt ?? '')}" width="536" style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:6px">`; const h = b.link ? href(b.link) : null; return `<tr><td style="padding:8px 32px">${h ? `<a href="${esc(h)}">${img}</a>` : img}</td></tr>` }
      case 'divisor': return '<tr><td style="padding:12px 32px"><hr style="border:0;border-top:1px solid #e5e5e5;margin:0"></td></tr>'
      case 'espaco': return `<tr><td style="height:${Math.min(Math.max(b.altura ?? 24, 8), 120)}px;line-height:0;font-size:0">&nbsp;</td></tr>`
    }
  }).join('')
  const logo = brand.logo_url && HTTPS.test(brand.logo_url) ? `<tr><td style="padding:28px 32px 8px"><img src="${esc(brand.logo_url)}" alt="${esc(brand.from_name ?? '')}" height="40" style="display:block;height:40px;width:auto;border:0"></td></tr>` : `<tr><td style="height:24px"></td></tr>`
  const pre = o.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(fillVars(o.preheader, vars))}</div>` : ''
  const foot = `${brand.address ? esc(brand.address) + '<br>' : ''}Você recebe este e-mail porque se cadastrou com ${esc(brand.from_name ?? 'a empresa')}.<br><a href="${esc(o.unsubscribeUrl)}" style="color:#888">Não quero mais receber estes e-mails</a>`
  const pixel = o.openPixelUrl ? `<img src="${esc(o.openPixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">` : ''
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f4f5">${pre}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border-radius:10px;border-top:4px solid ${main}">${logo}${rows}<tr><td style="height:24px"></td></tr></table><p style="max-width:600px;margin:16px auto 0;padding:0 16px;font:12px/1.5 Arial,sans-serif;color:#888;text-align:center">${foot}</p>${pixel}</td></tr></table></body></html>`
}

/** Blocos → texto simples (a parte "text/plain" do e-mail). */
export function renderEmailText(blocks: EmailBlock[], o: Pick<RenderOptions, 'vars' | 'brand' | 'unsubscribeUrl'>) {
  const vars = o.vars ?? {}
  const parts = blocks.map(b => b.tipo === 'titulo' || b.tipo === 'texto' ? fillVars(b.texto, vars).trim() : b.tipo === 'botao' ? `${fillVars(b.texto, vars)}: ${fillVars(b.link, vars)}` : b.tipo === 'divisor' ? '---' : '').filter(Boolean)
  return `${parts.join('\n\n')}\n\n--\n${o.brand?.address ? o.brand.address + '\n' : ''}Para não receber mais: ${o.unsubscribeUrl}`
}

/** Modelos prontos para começar. */
export const STARTER_TEMPLATES: { nome: string; assunto: string; blocos: EmailBlock[] }[] = [
  { nome: 'Boas-vindas', assunto: 'Que bom ter você aqui, {{primeiro_nome}}!', blocos: [
    { id: 'b1', tipo: 'titulo', texto: 'Boas-vindas, {{primeiro_nome}}!' },
    { id: 'b2', tipo: 'texto', texto: 'Obrigado por se cadastrar. A partir de agora você recebe novidades, dicas e ofertas em primeira mão.' },
    { id: 'b3', tipo: 'botao', texto: 'Conhecer a loja', link: 'https://' },
  ] },
  { nome: 'Oferta', assunto: '{{primeiro_nome}}, uma oferta especial para você', blocos: [
    { id: 'b1', tipo: 'titulo', texto: 'Só esta semana' },
    { id: 'b2', tipo: 'texto', texto: 'Separamos uma condição especial para clientes como você. Aproveite antes que acabe.' },
    { id: 'b3', tipo: 'botao', texto: 'Ver oferta', link: 'https://' },
  ] },
  { nome: 'Carrinho abandonado', assunto: 'Esqueceu algo, {{primeiro_nome}}?', blocos: [
    { id: 'b1', tipo: 'titulo', texto: 'Seu carrinho está esperando' },
    { id: 'b2', tipo: 'texto', texto: 'Guardamos os itens para você. Finalize a compra quando quiser.' },
    { id: 'b3', tipo: 'botao', texto: 'Finalizar compra', link: 'https://' },
  ] },
  { nome: 'Aniversário', assunto: 'Feliz aniversário, {{primeiro_nome}}! 🎉', blocos: [
    { id: 'b1', tipo: 'titulo', texto: 'Feliz aniversário!' },
    { id: 'b2', tipo: 'texto', texto: 'Para comemorar, preparamos um presente: use o cupom ANIVER10 na sua próxima compra.' },
    { id: 'b3', tipo: 'botao', texto: 'Usar meu presente', link: 'https://' },
  ] },
]
