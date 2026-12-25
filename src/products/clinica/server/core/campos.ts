// Leitura dos campos que chegam nas requisições: tipo, tamanho e formato conferidos, com erro em português.
import { dataValida, digitos, telefone } from '../../shared/regras'
import { ClinicaError } from './db'

export type Campo = { rotulo: string; obrigatorio?: boolean } & (
  | { tipo: 'texto'; max: number; formato?: RegExp; maiusculas?: boolean } | { tipo: 'digitos'; tamanhos: number[] } | { tipo: 'telefone' }
  | { tipo: 'inteiro' | 'numero'; min: number; max: number } | { tipo: 'data' | 'hora' | 'instante' | 'sim_nao' | 'uuid' | 'id' } | { tipo: 'opcao'; valores: readonly string[] })
export type Campos = Record<string, Campo>
export type Corpo = Record<string, unknown>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function uuid(v: unknown, rotulo = 'Registro'): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new ClinicaError(`${rotulo}: escolha um item válido.`)
  return v.toLowerCase()
}
export function lerCampo(c: Campo, v: unknown): unknown {
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
    if (c.obrigatorio) throw new ClinicaError(`Preencha o campo ${c.rotulo}.`)
    return null
  }
  const ruim = (porque = 'valor inválido') => new ClinicaError(`${c.rotulo}: ${porque}.`)
  switch (c.tipo) {
    case 'texto': {
      if (typeof v !== 'string') throw ruim()
      const t = c.maiusculas ? v.trim().toUpperCase() : v.trim()
      if (t.length > c.max) throw ruim(`use até ${c.max} caracteres`)
      if (c.formato && !c.formato.test(t)) throw ruim()
      return t
    }
    case 'digitos': { const d = digitos(v); if (!c.tamanhos.includes(d.length)) throw ruim(`precisa ter ${c.tamanhos.join(' ou ')} dígitos`); return d }
    case 'telefone': { const t = telefone(v); if (!t) throw ruim('informe com DDD'); return t }
    case 'inteiro': case 'numero': {
      const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'))
      if (!Number.isFinite(n) || n < c.min || n > c.max || (c.tipo === 'inteiro' && !Number.isInteger(n))) throw ruim(`use um número de ${c.min} a ${c.max}`)
      return n
    }
    case 'data': if (typeof v !== 'string' || !dataValida(v)) throw ruim('data inválida'); return v
    case 'hora': if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d(:\d{2})?$/.test(v)) throw ruim('hora inválida'); return v.slice(0, 5)
    case 'instante': { const d = new Date(String(v)); if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(v) || Number.isNaN(d.getTime())) throw ruim('data e hora inválidas'); return d.toISOString() }
    case 'sim_nao': if (typeof v !== 'boolean') throw ruim(); return v
    case 'uuid': return uuid(v, c.rotulo)
    case 'id': { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw ruim(); return n }
    case 'opcao': if (!c.valores.includes(String(v))) throw ruim('escolha uma das opções'); return String(v)
  }
}
/** Os campos conhecidos que vieram no corpo. Na criação, os obrigatórios precisam vir. */
export function lerCampos(campos: Campos, corpo: Corpo, criando: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, c] of Object.entries(campos)) if (k in corpo || (criando && c.obrigatorio)) out[k] = lerCampo(c, corpo[k])
  return out
}
export const texto = (rotulo: string, max: number, obrigatorio = false): Campo => ({ tipo: 'texto', rotulo, max, obrigatorio })
export const ref = (rotulo: string, obrigatorio = false): Campo => ({ tipo: 'uuid', rotulo, obrigatorio })
export const ativo: Campo = { tipo: 'sim_nao', rotulo: 'Ativo', obrigatorio: true }
export const uf: Campo = { tipo: 'texto', rotulo: 'UF', max: 2, formato: /^[A-Z]{2}$/, maiusculas: true }
export const ENDERECO: Campos = { cep: { tipo: 'digitos', rotulo: 'CEP', tamanhos: [8] }, logradouro: texto('Endereço', 200), complemento: texto('Complemento', 100), bairro: texto('Bairro', 100), cidade: texto('Cidade', 100), uf }
