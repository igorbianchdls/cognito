// Consultas públicas para preencher cadastros: CNPJ (dados da Receita) e CEP, pela BrasilAPI.
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

const BASE = 'https://brasilapi.com.br/api'

function cnpjValid(digits: string) {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1{13}$/.test(digits)) return false
  const check = (length: number) => {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    const sum = weights.reduce((total, weight, index) => total + Number(digits[index]) * weight, 0)
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  return check(12) === Number(digits[12]) && check(13) === Number(digits[13])
}

async function get(path: string, notFound: string) {
  let response: Response
  try { response = await fetch(`${BASE}${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000), cache: 'no-store' }) }
  catch { throw new ErpDomainError('LOOKUP_UNAVAILABLE', 'A consulta pública não respondeu. Tente de novo ou preencha à mão.', 503) }
  if (response.status === 404 || response.status === 400) throw new ErpDomainError('NOT_FOUND', notFound, 404)
  if (!response.ok) throw new ErpDomainError('LOOKUP_UNAVAILABLE', 'A consulta pública está indisponível agora. Preencha à mão.', 503)
  return response.json() as Promise<Record<string, unknown>>
}
const str = (value: unknown) => (value == null ? '' : String(value).trim())

export async function lookupCnpj(raw: string) {
  const cnpj = raw.replace(/\D/g, '')
  if (!cnpjValid(cnpj)) throw new ErpDomainError('VALIDATION_ERROR', 'CNPJ inválido.', 422)
  const data = await get(`/cnpj/v1/${cnpj}`, 'CNPJ não encontrado na Receita.')
  const phone = str(data.ddd_telefone_1).replace(/\D/g, '')
  return {
    documento: cnpj,
    nome: str(data.razao_social),
    nome_fantasia: str(data.nome_fantasia),
    data_abertura: str(data.data_inicio_atividade).slice(0, 10),
    situacao: str(data.descricao_situacao_cadastral),
    optante_simples: data.opcao_pelo_simples === true ? 'sim' : 'nao',
    email: str(data.email).toLowerCase(),
    telefone: phone,
    cep: str(data.cep).replace(/\D/g, ''),
    logradouro: [str(data.descricao_tipo_de_logradouro), str(data.logradouro)].filter(Boolean).join(' '),
    numero: str(data.numero),
    complemento: str(data.complemento),
    bairro: str(data.bairro),
    cidade: str(data.municipio),
    uf: str(data.uf).toUpperCase(),
  }
}

export async function lookupCep(raw: string) {
  const cep = raw.replace(/\D/g, '')
  if (!/^\d{8}$/.test(cep)) throw new ErpDomainError('VALIDATION_ERROR', 'CEP deve ter 8 dígitos.', 422)
  const data = await get(`/cep/v2/${cep}`, 'CEP não encontrado.')
  return { cep, logradouro: str(data.street), bairro: str(data.neighborhood), cidade: str(data.city), uf: str(data.state).toUpperCase() }
}
