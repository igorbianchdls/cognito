// Campos completos dos cadastros (padrão de mercado): pessoa (fiscal, endereço, cobrança, papéis), produto (fiscal,
// pesos e dimensões, estoque máximo, centro de custo) e serviço (tipo e centro de custo). Grava só as chaves enviadas,
import { CODIGO_BENEFICIO, MENSAGEM_BENEFICIO } from '@/products/erp/shared/fiscalRuleContracts'
import { indicadorNfse } from '@/products/erp/shared/indicadorOperacao'
import { findIbsCbsClassification, SIMPLES_ACTIVITY_CODES } from '@/products/erp/shared/ibsCbs'
// então clientes da API que mandam apenas os campos básicos não apagam o resto.
import type { SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

type Query = Pick<SQLClient, 'query'>
type Values = Record<string, unknown>
const has = (values: Values, key: string) => Object.prototype.hasOwnProperty.call(values, key)
const textOrNull = (value: unknown, max = 200) => { const t = String(value ?? '').trim(); return t ? t.slice(0, max) : null }
const fail = (message: string) => { throw new ErpDomainError('VALIDATION_ERROR', message, 422) }

function numberOrNull(value: unknown, label: string) {
  if (value === '' || value == null) return null
  const n = Number(String(value).replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) fail(`${label} inválido.`)
  return n
}
function dateOrNull(value: unknown, label: string) {
  const t = String(value ?? '').trim()
  if (!t) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) fail(`${label}: use a data no formato AAAA-MM-DD.`)
  return t
}
async function costCenter(client: Query, tenantId: number, value: unknown) {
  if (value === '' || value == null || value === 'nenhum') return null
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) fail('Centro de custo inválido.')
  const found = await client.query('SELECT 1 FROM erp.centros_custo WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL', [tenantId, id])
  if (!found.rows[0]) fail('Centro de custo não encontrado nesta empresa.')
  return id
}

async function applyUpdate(client: Query, table: string, tenantId: number, id: number, sets: Array<[string, unknown]>) {
  if (!sets.length) return
  const params: unknown[] = [tenantId, id]
  const sql = sets.map(([column, value]) => `${column} = $${params.push(value)}`).join(', ')
  await client.query(`UPDATE erp.${table} SET ${sql} WHERE empresa_id = $1 AND id = $2`, params)
}

const ENTITY_TEXT: Array<[string, number]> = [
  ['nome_fantasia', 200], ['codigo', 60], ['email', 200], ['telefone', 40], ['cidade', 120], ['inscricao_estadual', 30], ['inscricao_municipal', 30], ['inscricao_suframa', 30],
  ['celular', 40], ['cep', 12], ['logradouro', 200], ['numero', 20], ['complemento', 120], ['bairro', 120], ['pais', 80],
  ['contato_cobranca_whatsapp', 40], ['observacoes', 2000],
]
const IE_INDICATORS = ['contribuinte', 'contribuinte_isento', 'nao_contribuinte']
const ROLES = { cliente: 'eh_cliente', fornecedor: 'eh_fornecedor', transportadora: 'eh_transportadora' } as const

/** Pessoa: dados fiscais, endereço principal, cobrança, observações e papéis (cliente, fornecedor, transportadora). */
// Contatos e endereço principal ficam nas tabelas próprias (entidades_contatos/entidades_enderecos); as colunas
// antigas da entidade são só reflexo delas. Esses campos são validados aqui e gravados em saveRegistrationRelations.
export const ENTITY_RELATION_FIELDS = ['email', 'telefone', 'celular', 'contato_cobranca_emails', 'contato_cobranca_whatsapp', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep', 'pais']

export async function saveEntityProfile(client: Query, tenantId: number, id: number, values: Values, ownRole?: keyof typeof ROLES | 'vendedor') {
  const sets: Array<[string, unknown]> = []
  for (const [key, max] of ENTITY_TEXT) if (has(values, key) && !ENTITY_RELATION_FIELDS.includes(key)) sets.push([key, textOrNull(values[key], max)])
  if (has(values, 'uf')) {
    const uf = String(values.uf ?? '').trim().toUpperCase()
    if (uf && !/^[A-Z]{2}$/.test(uf)) fail('UF: use a sigla do estado com 2 letras.')
  }
  if (has(values, 'email') && String(values.email ?? '').trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(values.email).trim())) fail('E-mail inválido.')
  if (has(values, 'indicador_inscricao_estadual')) {
    const indicator = String(values.indicador_inscricao_estadual ?? '').trim()
    if (indicator && !IE_INDICATORS.includes(indicator)) fail('Indicador de inscrição estadual inválido.')
    sets.push(['indicador_inscricao_estadual', indicator || null])
  }
  if (has(values, 'optante_simples')) sets.push(['optante_simples', values.optante_simples === true || values.optante_simples === 'sim' || values.optante_simples === 'true'])
  if (has(values, 'data_abertura')) sets.push(['data_abertura', dateOrNull(values.data_abertura, 'Abertura da empresa')])
  if (has(values, 'contato_cobranca_emails')) {
    const raw = Array.isArray(values.contato_cobranca_emails) ? values.contato_cobranca_emails : String(values.contato_cobranca_emails ?? '').split(/[,;\s]+/)
    const emails = raw.map(item => String(item).trim().toLowerCase()).filter(Boolean)
    if (emails.length > 10) fail('Informe até 10 e-mails de cobrança.')
    if (emails.some(email => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) fail('Há um e-mail de cobrança inválido.')
  }
  // Papéis marcados no mesmo cadastro. O papel da tela onde a pessoa está não é removido (o cadastro sumiria dela).
  if (has(values, 'papeis')) {
    const chosen = (Array.isArray(values.papeis) ? values.papeis : String(values.papeis ?? '').split(',')).map(item => String(item).trim())
    for (const [role, column] of Object.entries(ROLES)) sets.push([column, chosen.includes(role) || role === ownRole])
  }
  await applyUpdate(client, 'entidades', tenantId, id, sets)
}

const ORIGINS = ['0', '1', '2', '3', '4', '5', '6', '7', '8']
// Códigos fiscais de dígitos fixos (aceitos com pontuação): vazio limpa o campo.
function fixedDigits(values: Values, sets: Array<[string, unknown]>, key: string, size: number, label: string, pattern?: RegExp) {
  if (!has(values, key)) return
  const code = String(values[key] ?? '').replace(/\D/g, '')
  if (code && (code.length !== size || (pattern && !pattern.test(code)))) fail(`${label} deve ter ${size} dígitos${pattern ? ' válidos' : ''}.`)
  sets.push([key, code || null])
}
/** IBS/CBS (reforma tributária): classificação tributária (cClassTrib, 6 dígitos) da tabela oficial; o CST são os seus 3
 * primeiros dígitos, preenchido sozinho quando não vem. */
function ibsCbs(values: Values, sets: Array<[string, unknown]>) {
  if (has(values, 'ibscbs_classificacao')) {
    const code = String(values.ibscbs_classificacao ?? '').replace(/\D/g, '')
    if (code && code.length !== 6) fail('Classificação tributária do IBS/CBS deve ter 6 dígitos.')
    const official = code ? findIbsCbsClassification(code) : undefined
    if (code && !official) fail(`A classificação ${code} não está na tabela oficial do IBS/CBS.`)
    const cst = String(values.ibscbs_cst ?? '').replace(/\D/g, '')
    if (official && cst && cst !== official.cst) fail(`A classificação ${code} é do CST ${official.cst}, não ${cst}.`)
    sets.push(['ibscbs_classificacao', code || null], ['ibscbs_cst', official?.cst ?? (code ? null : (cst || null))])
    if (!code && cst) fail('Escolha a classificação tributária do IBS/CBS junto com o CST.')
    return
  }
  fixedDigits(values, sets, 'ibscbs_cst', 3, 'CST do IBS/CBS')
}
/** Produto: código de barras, fiscal (NCM, CEST, origem, tipo), pesos e dimensões, estoque máximo, centro de custo e observações. */
export async function saveProductProfile(client: Query, tenantId: number, id: number, values: Values) {
  const sets: Array<[string, unknown]> = []
  if (has(values, 'codigo_barras')) {
    const ean = String(values.codigo_barras ?? '').replace(/\D/g, '')
    if (ean && ![8, 12, 13, 14].includes(ean.length)) fail('Código de barras (EAN/GTIN) deve ter 8, 12, 13 ou 14 dígitos.')
    sets.push(['codigo_barras', ean || null])
  }
  if (has(values, 'ncm')) {
    const ncm = String(values.ncm ?? '').replace(/\D/g, '')
    if (ncm && ncm.length !== 8) fail('NCM deve ter 8 dígitos.')
    sets.push(['ncm', ncm || null])
  }
  if (has(values, 'cest')) {
    const cest = String(values.cest ?? '').replace(/\D/g, '')
    if (cest && cest.length !== 7) fail('CEST deve ter 7 dígitos.')
    sets.push(['cest', cest || null])
  }
  if (has(values, 'origem')) {
    const origin = String(values.origem ?? '').trim()
    if (origin && !ORIGINS.includes(origin)) fail('Origem da mercadoria inválida (0 a 8).')
    sets.push(['origem', origin || null])
  }
  if (has(values, 'tipo_produto')) sets.push(['tipo_produto', textOrNull(values.tipo_produto, 60)])
  for (const [key, label] of [['peso_bruto', 'Peso bruto'], ['peso_liquido', 'Peso líquido'], ['altura', 'Altura'], ['largura', 'Largura'], ['profundidade', 'Profundidade'], ['estoque_maximo', 'Estoque máximo']] as const)
    if (has(values, key)) sets.push([key, numberOrNull(values[key], label)])
  if (has(values, 'centro_custo_id')) sets.push(['centro_custo_id', await costCenter(client, tenantId, values.centro_custo_id)])
  if (has(values, 'descricao_loja')) sets.push(['descricao_loja', textOrNull(values.descricao_loja, 20000)])
  if (has(values, 'observacoes')) sets.push(['descricao', textOrNull(values.observacoes, 2000)])
  // Rastreabilidade: lote/validade (saída pelo vencimento mais próximo) e número de série por unidade.
  if (has(values, 'controla_lote')) sets.push(['controla_lote', values.controla_lote === 'sim' || values.controla_lote === true])
  if (has(values, 'controla_serie')) sets.push(['controla_serie', values.controla_serie === 'sim' || values.controla_serie === true])
  if (has(values, 'dias_alerta_validade')) {
    const days = numberOrNull(values.dias_alerta_validade, 'Aviso de validade')
    if (days != null && (!Number.isInteger(days) || days < 0 || days > 3650)) fail('Aviso de validade deve ser um número de dias entre 0 e 3650.')
    sets.push(['dias_alerta_validade', days])
  }
  // NF-e: CFOP de venda no estado, ICMS (CST no regime normal, CSOSN no Simples), PIS/COFINS e IBS/CBS.
  fixedDigits(values, sets, 'cfop', 4, 'CFOP de venda (5xxx, 6xxx ou 7xxx)', /^[5-7]/)
  fixedDigits(values, sets, 'cst_icms', 2, 'CST do ICMS')
  fixedDigits(values, sets, 'csosn', 3, 'CSOSN')
  fixedDigits(values, sets, 'cst_pis_cofins', 2, 'CST do PIS/COFINS')
  if (has(values, 'aliquota_icms')) {
    const rate = numberOrNull(values.aliquota_icms, 'Alíquota de ICMS')
    if (rate != null && rate > 100) fail('Alíquota de ICMS deve ficar entre 0 e 100%.')
    sets.push(['aliquota_icms', rate])
  }
  if (has(values, 'reducao_base_icms')) {
    const rate = numberOrNull(values.reducao_base_icms, 'Redução da base do ICMS')
    if (rate != null && rate !== 0 && (rate < 0 || rate >= 100)) fail('Redução da base do ICMS deve ficar entre 0 e 100%.')
    sets.push(['reducao_base_icms', rate || null])
  }
  if (has(values, 'codigo_beneficio_fiscal')) {
    const code = String(values.codigo_beneficio_fiscal ?? '').trim().toUpperCase()
    if (code && !CODIGO_BENEFICIO.test(code)) fail(MENSAGEM_BENEFICIO)
    sets.push(['codigo_beneficio_fiscal', code || null])
  }
  ibsCbs(values, sets)
  if (has(values, 'codigo_atividade_simples')) {
    const code = String(values.codigo_atividade_simples ?? '').trim()
    if (code && !SIMPLES_ACTIVITY_CODES.some(item => item.value === code)) fail('Código de atividade do Simples inválido (01, 02, 03, 04 ou 90).')
    sets.push(['codigo_atividade_simples', code || null])
  }
  await applyUpdate(client, 'produtos', tenantId, id, sets)
}

/** Serviço: tipo (prestado ou tomado), centro de custo e IBS/CBS da NFS-e. */
export async function saveServiceProfile(client: Query, tenantId: number, id: number, values: Values) {
  const sets: Array<[string, unknown]> = []
  if (has(values, 'tipo_servico')) {
    const kind = String(values.tipo_servico ?? '').trim()
    if (kind && !['prestado', 'tomado', 'ambos'].includes(kind)) fail('Tipo do serviço inválido.')
    sets.push(['tipo_servico', kind || null])
  }
  if (has(values, 'centro_custo_id')) sets.push(['centro_custo_id', await costCenter(client, tenantId, values.centro_custo_id)])
  // NFS-e: IBS/CBS e o indicador da operação (cIndOp).
  ibsCbs(values, sets)
  if (has(values, 'ibscbs_indicador_operacao')) {
    const code = String(values.ibscbs_indicador_operacao ?? '').replace(/\D/g, '')
    if (code && !indicadorNfse(code)) fail('Indicador da operação do IBS/CBS não aceito na NFS-e: escolha um da tabela oficial.')
    sets.push(['ibscbs_indicador_operacao', code || null])
  }
  await applyUpdate(client, 'servicos', tenantId, id, sets)
}
