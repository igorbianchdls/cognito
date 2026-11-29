// Campos personalizados do CRM (contato, empresa, negócio): os tipos, como cada valor é conferido e como aparece.
// Usado pelo servidor (API, conector) e pelas telas, para a regra ser uma só.

export const ENTIDADES = ['contato', 'empresa', 'negocio'] as const
export type Entidade = (typeof ENTIDADES)[number]
export const TIPOS_CAMPO = ['texto', 'numero', 'moeda', 'data', 'opcao', 'multipla', 'sim_nao', 'url', 'email', 'telefone'] as const
export type TipoCampo = (typeof TIPOS_CAMPO)[number]
export const TIPO_ROTULO: Record<TipoCampo, string> = {
  texto: 'Texto', numero: 'Número', moeda: 'Valor (R$)', data: 'Data', opcao: 'Uma opção', multipla: 'Várias opções',
  sim_nao: 'Sim ou não', url: 'Link', email: 'E-mail', telefone: 'Telefone',
}
export type DefCampo = { id: string; entity: Entidade; key: string; label: string; type: TipoCampo; options: string[]; required: boolean; position: number }
export type Valor = string | number | boolean | string[] | null

export const CHAVE_CAMPO = /^[a-z][a-z0-9_]{0,39}$/
/** "Data de aniversário" → "data_de_aniversario". */
export const chaveDe = (rotulo: string) => rotulo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[^a-z]+/, '').slice(0, 40) || 'campo'

/** Confere e normaliza um valor para o tipo do campo. Lança Error com a mensagem para a pessoa. */
export function valorDoCampo(def: Pick<DefCampo, 'label' | 'type' | 'options'>, v: unknown): Valor {
  if (v === null || v === undefined || v === '') return null
  const erro = (m: string) => { throw new Error(`${def.label}: ${m}`) }
  switch (def.type) {
    case 'texto': return String(v).slice(0, 2000)
    case 'numero': case 'moeda': {
      const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'))
      if (!Number.isFinite(n)) erro('precisa ser um número.')
      return def.type === 'moeda' ? Math.round(n * 100) / 100 : n
    }
    case 'data': {
      const s = String(v)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + 'T00:00:00Z'))) erro('use a data no formato AAAA-MM-DD.')
      return s
    }
    case 'opcao': {
      const s = String(v)
      const achada = def.options.find(o => o.toLowerCase() === s.toLowerCase())
      if (!achada) erro(`escolha uma das opções: ${def.options.join(', ')}.`)
      return achada!
    }
    case 'multipla': {
      const lista = Array.isArray(v) ? v.map(String) : String(v).split(',').map(s => s.trim()).filter(Boolean)
      return lista.map(s => def.options.find(o => o.toLowerCase() === s.toLowerCase()) ?? erro(`"${s}" não é uma opção (${def.options.join(', ')}).`)) as string[]
    }
    case 'sim_nao':
      if (typeof v === 'boolean') return v
      if (['sim', 'true', '1', 's'].includes(String(v).toLowerCase())) return true
      if (['nao', 'não', 'false', '0', 'n'].includes(String(v).toLowerCase())) return false
      return erro('use sim ou não.')
    case 'url': { const s = String(v).trim(); if (!/^https?:\/\/\S+$/.test(s)) erro('use um link começando com https://.'); return s.slice(0, 500) }
    case 'email': { const s = String(v).trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) erro('e-mail inválido.'); return s }
    case 'telefone': { const d = String(v).replace(/\D/g, ''); if (d.length < 8 || d.length > 15) erro('telefone inválido.'); return '+' + (d.length === 10 || d.length === 11 ? '55' + d : d) }
  }
}

/**
 * Junta os campos enviados aos que já existem: campos definidos são conferidos pelo tipo; os sem definição (campos livres
 * de antes, ou das automações) passam como texto/número/sim-não. null apaga. Obrigatórios vazios são recusados.
 */
export function juntarCampos(defs: DefCampo[], atuais: Record<string, unknown>, novos: Record<string, unknown> | undefined, { criando = false } = {}) {
  const porChave = new Map(defs.map(d => [d.key, d]))
  const porRotulo = new Map(defs.map(d => [d.label.toLowerCase(), d]))
  const saida: Record<string, unknown> = { ...atuais }
  for (const [k, v] of Object.entries(novos ?? {})) {
    const def = porChave.get(k) ?? porRotulo.get(k.toLowerCase())
    const chave = def?.key ?? k
    if (!def && !CHAVE_CAMPO.test(chave)) throw new Error(`Campo "${k}" não existe. Crie o campo antes ou use uma chave em minúsculas (ex.: cidade).`)
    const valor = def ? valorDoCampo(def, v) : v === null || v === '' ? null : typeof v === 'number' || typeof v === 'boolean' ? v : String(v).slice(0, 2000)
    if (valor === null || (Array.isArray(valor) && !valor.length)) delete saida[chave]
    else saida[chave] = valor
  }
  if (criando || novos) for (const d of defs) if (d.required && (saida[d.key] === undefined || saida[d.key] === null)) throw new Error(`${d.label} é obrigatório.`)
  return saida
}

/** Os campos como a pessoa lê: rótulo → valor, na ordem das definições (os livres no fim). */
export function camposLegiveis(defs: DefCampo[], valores: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  for (const d of [...defs].sort((a, b) => a.position - b.position)) if (valores[d.key] !== undefined) out[d.label] = valores[d.key]
  for (const [k, v] of Object.entries(valores)) if (!defs.some(d => d.key === k)) out[k] = v
  return out
}

export function mostrarValor(def: Pick<DefCampo, 'type'> | undefined, v: unknown) {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.join(', ')
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não'
  if (def?.type === 'moeda' && typeof v === 'number') return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  if (def?.type === 'data' && typeof v === 'string') return v.split('-').reverse().join('/')
  return String(v)
}
