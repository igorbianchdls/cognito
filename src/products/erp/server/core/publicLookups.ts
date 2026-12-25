// Consultas públicas para preencher cadastros: CNPJ (dados da Receita) e CEP, pela BrasilAPI. Se ela falhar, o CNPJ é
// buscado na Minha Receita, projeto aberto com os mesmos dados e os mesmos nomes de campo.
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { limparDocumento, validCnpj } from '@/products/erp/shared/cpfCnpj'

const BRASIL_API = 'https://brasilapi.com.br/api'
const MINHA_RECEITA = 'https://minhareceita.org'
// Sem User-Agent próprio o fetch se identifica como "node", e a proteção contra robôs da BrasilAPI responde 403
// (BrasilAPI/BrasilAPI, issue 826). O nome é genérico de propósito.
const HEADERS = { Accept: 'application/json', 'User-Agent': 'erp-cadastro/1.0' }

/** Tenta os endereços em ordem. "Não encontrado" é resposta válida e encerra; outra falha passa para o próximo. */
async function get(urls: string[], notFound: string) {
  let semResposta = true
  for (const url of urls) {
    const host = new URL(url).hostname
    try {
      const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(7000), cache: 'no-store' })
      if (response.status === 404 || response.status === 400) throw new ErpDomainError('NOT_FOUND', notFound, 404)
      if (response.ok) return await response.json() as Record<string, unknown>
      semResposta = false
      console.warn(JSON.stringify({ scope: 'erp.consulta_publica', host, status: response.status }))
    } catch (error) {
      if (error instanceof ErpDomainError) throw error
      console.warn(JSON.stringify({ scope: 'erp.consulta_publica', host, erro: error instanceof Error ? error.name : 'desconhecido' }))
    }
  }
  throw new ErpDomainError('LOOKUP_UNAVAILABLE', semResposta ? 'A consulta pública não respondeu. Tente de novo ou preencha à mão.'
    : 'A consulta pública está indisponível agora. Preencha à mão.', 503)
}
const str = (value: unknown) => (value == null ? '' : String(value).trim())

export async function lookupCnpj(raw: string) {
  const cnpj = limparDocumento(raw)
  if (!validCnpj(cnpj)) throw new ErpDomainError('VALIDATION_ERROR', 'CNPJ inválido.', 422)
  const data = await get([`${BRASIL_API}/cnpj/v1/${cnpj}`, `${MINHA_RECEITA}/${cnpj}`], 'CNPJ não encontrado na Receita.')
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
    codigo_municipio_ibge: str(data.codigo_municipio_ibge).replace(/\D/g, ''),
    mei: data.opcao_pelo_mei === true ? 'sim' : 'nao',
  }
}

export async function lookupCep(raw: string) {
  const cep = raw.replace(/\D/g, '')
  if (!/^\d{8}$/.test(cep)) throw new ErpDomainError('VALIDATION_ERROR', 'CEP deve ter 8 dígitos.', 422)
  const data = await get([`${BRASIL_API}/cep/v2/${cep}`], 'CEP não encontrado.')
  return { cep, logradouro: str(data.street), bairro: str(data.neighborhood), cidade: str(data.city), uf: str(data.state).toUpperCase() }
}

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, ' ').trim().toUpperCase()

/** Código IBGE (7 dígitos) do município pelo nome e UF, para quem não sabe o código. Devolve '' se não achar. */
export async function lookupIbgeCode(municipio: string, uf: string) {
  if (!/^[A-Z]{2}$/.test(uf) || !municipio.trim()) return ''
  const list = await get([`${BRASIL_API}/ibge/municipios/v1/${uf}?providers=dados-abertos-br,gov,wikipedia`], 'UF não encontrada.') as unknown as Array<{ nome?: string; codigo_ibge?: string | number }>
  const wanted = plain(municipio)
  const found = Array.isArray(list) ? list.find(item => plain(String(item.nome ?? '')) === wanted) : undefined
  const code = String(found?.codigo_ibge ?? '').slice(0, 7)
  return /^\d{7}$/.test(code) ? code : ''
}
