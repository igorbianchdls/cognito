import { createHash } from 'node:crypto'

import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { validarDataExtrato } from '@/products/erp/regras/contas-bancarias'
import { erpToday } from '@/products/erp/server/core/businessDate'
import { exigirRegra } from '@/products/erp/server/core/exigirRegra'
import { assertErpPeriodOpen } from '@/products/erp/server/contabilidade/periodRepository'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

/** Problema no arquivo ou na conta, dito a quem importa (não é erro do sistema). */
const invalid = (message: string) => new ErpDomainError('VALIDATION_ERROR', message, 422)

function tag(block: string, name: string) {
  const match = block.match(new RegExp(`<${name}>\\s*([^<\\r\\n]+)`, 'i'))
  return match?.[1]?.trim() || ''
}

/** Dia que existe no calendário (31/02 não). */
function realDate(date: string) {
  const parsed = new Date(`${date}T12:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
}

function parseDate(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 8)
  if (digits.length !== 8) throw invalid(`Data OFX inválida: ${value}`)
  const date = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  if (!realDate(date)) throw invalid(`Data OFX inválida: ${value}`)
  return date
}

export type BankTransaction = {
  externalId: string; date: string; type: 'credito' | 'debito'; amount: number
  description: string; counterpart: string | null; document: string | null; balance?: number | null
}

/**
 * CB-43: identificação de cada transação do OFX. Sem FITID, linhas iguais no arquivo são transações diferentes e recebem um
 * sequencial. Com o FITID repetido no mesmo arquivo, a que tem outros dados ganha uma identificação própria, feita do
 * conteúdo, para continuar a mesma na próxima exportação. Só a repetição idêntica (mesmo FITID e mesmos dados) é a mesma.
 */
function ofxIdentity(seen: Map<string, { same: number; content: string }>, block: string, content: string) {
  const fitid = tag(block, 'FITID')
  const id = fitid || createHash('sha256').update(block).digest('hex')
  const before = seen.get(id)
  if (!before) { seen.set(id, { same: 1, content }); return id }
  if (!fitid) { before.same += 1; return `${id}|${before.same}` }
  return before.content === content ? id : contentIdentity(id, content)
}
const contentIdentity = (id: string, content: string) => `${id}#${createHash('sha256').update(content).digest('hex').slice(0, 16)}`
const lineContent = (line: BankTransaction) => `${line.date}|${line.type}|${line.amount.toFixed(2)}|${line.description}|${line.counterpart || ''}`

/** Conta do arquivo (ACCTID). Um OFX pode trazer mais de uma conta, cada uma no seu bloco. */
export function ofxAccounts(content: string): Array<{ number: string; content: string }> {
  const blocks = content.split(/(?=<(?:CC)?STMTRS>)/i).filter(part => /^<(?:CC)?STMTRS>/i.test(part))
  return (blocks.length ? blocks : [content]).map(part => ({ number: tag(part, 'ACCTID'), content: part })).filter(part => part.number)
}

/** O número do cadastro e o do arquivo são a mesma conta? Bancos escrevem com ou sem agência, zeros, traço e dígito. */
export function sameBankAccount(registered: string[], fileNumber: string) {
  const digits = (value: string) => value.replace(/[^\dxX]/g, '').toUpperCase().replace(/^0+/, '')
  const file = digits(fileNumber)
  return registered.map(digits).filter(Boolean).some(number => file === number || (number.length >= 4 && file.endsWith(number)) || (file.length >= 4 && number.endsWith(file)))
}

/**
 * CB-52: download interrompido. O arquivo abre o documento, a lista de transações ou uma transação e não fecha: pode faltar
 * dinheiro no fim, e não dá para saber quanto. Há bancos que nunca fecham as transações; aí vale o fim da lista.
 */
function assertCompleteOfx(content: string) {
  const unclosed = (name: string) => new RegExp(`<${name}>`, 'i').test(content) && !new RegExp(`</${name}\\s*>`, 'i').test(content)
  const last = content.split(/<STMTTRN>/i).slice(1).pop()
  const cut = last !== undefined && !/<\/(STMTTRN|BANKTRANLIST)\s*>/i.test(last)
  if (unclosed('OFX') || unclosed('BANKTRANLIST') || cut) throw invalid('O arquivo OFX está incompleto: ele termina antes do fim do extrato, e podem faltar transações. Nada foi importado. Baixe o extrato de novo no banco e importe o arquivo inteiro.')
}

/** Um bloco por transação, mesmo que alguma não esteja fechada. */
const ofxBlocks = (content: string) => (content.match(/<STMTTRN>(?:(?!<STMTTRN>)[\s\S])*/gi) || []).map(part =>
  part.match(/^[\s\S]*?<\/STMTTRN>/i)?.[0] ?? part.slice('<STMTTRN>'.length).split(/<\/BANKTRANLIST>/i)[0])

export function parseOfxTransactions(content: string): BankTransaction[] {
  assertCompleteOfx(content)
  const blocks = ofxBlocks(content)
  const seen = new Map<string, { same: number; content: string }>()
  return blocks.map((block, index) => {
    const rawAmount = Number(tag(block, 'TRNAMT').replace(',', '.'))
    if (!Number.isFinite(rawAmount) || rawAmount === 0) throw invalid(`Valor inválido na transação ${index + 1}.`)
    if (Math.abs(rawAmount * 100 - Math.round(rawAmount * 100)) > 1e-4) throw invalid(`O valor da transação ${index + 1} tem mais de 2 casas decimais.`)
    const date = parseDate(tag(block, 'DTPOSTED')), type = rawAmount >= 0 ? 'credito' as const : 'debito' as const
    const description = tag(block, 'MEMO') || tag(block, 'NAME') || tag(block, 'TRNTYPE') || 'Transação OFX'
    return {
      externalId: ofxIdentity(seen, block, `${date}|${type}|${Math.abs(rawAmount).toFixed(2)}|${description}|${tag(block, 'NAME')}`),
      date, type, amount: Math.abs(rawAmount), description,
      counterpart: tag(block, 'NAME') || null,
      document: tag(block, 'CHECKNUM') || tag(block, 'REFNUM') || null,
    }
  })
}

// Saldo informado pelo banco no OFX (LEDGERBAL): base da comparação extrato × ERP.
export function parseOfxBalance(content: string) {
  const ledger = content.match(/<LEDGERBAL>[\s\S]*?(<\/LEDGERBAL>|$)/i)?.[0]
  if (!ledger) return null
  // CB-53: campo ausente ou vazio é "sem saldo", não saldo zero.
  const value = tag(ledger, 'BALAMT'), amount = Number(value.replace(',', '.'))
  const date = tag(ledger, 'DTASOF')
  if (!value || !Number.isFinite(amount) || !date) return null
  return { amount: Math.round(amount * 100) / 100, date: parseDate(date) }
}

// Mapeamento de colunas do CSV do banco (fica salvo na conta financeira para as próximas importações).
export type CsvMapping = {
  separador?: string; linhas_ignorar?: number; formato_data?: 'dd/mm/aaaa' | 'aaaa-mm-dd'; decimal?: ',' | '.'
  coluna_data: string; coluna_descricao: string; coluna_valor?: string; coluna_credito?: string; coluna_debito?: string
  coluna_documento?: string; coluna_saldo?: string
}

/**
 * Saldo no fim do extrato. Alguns bancos exportam do mais novo para o mais antigo: o saldo que vale é o da última transação
 * do dia mais recente. Num arquivo de um dia só, a própria conta (saldo anterior + valor) mostra a ordem.
 */
export function finalBalance(transactions: BankTransaction[]) {
  const lines = transactions.filter(line => line.balance != null)
  if (!lines.length) return null
  const signed = (line: BankTransaction) => line.type === 'credito' ? line.amount : -line.amount
  const first = lines[0], last = lines[lines.length - 1]
  const follows = (a: BankTransaction, b: BankTransaction) => Math.abs(a.balance! + signed(b) - b.balance!) < 0.005
  const descending = first.date !== last.date ? first.date > last.date
    : lines.slice(1).filter((line, i) => follows(line, lines[i])).length > lines.slice(1).filter((line, i) => follows(lines[i], line)).length
  const day = lines.reduce((max, line) => line.date > max ? line.date : max, '')
  const ofDay = lines.filter(line => line.date === day)
  const line = descending ? ofDay[0] : ofDay[ofDay.length - 1]
  return { amount: line.balance!, date: line.date }
}

function splitCsvLine(line: string, separator: string) {
  const cells: string[] = []
  let current = '', quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '"') { if (quoted && line[i + 1] === '"') { current += '"'; i++ } else quoted = !quoted }
    else if (char === separator && !quoted) { cells.push(current.trim()); current = '' }
    else current += char
  }
  cells.push(current.trim())
  return cells
}

/**
 * Número de uma célula do banco. Vazia (ou só um traço) é sem valor: null. Aceita R$, sinal antes ou depois, parênteses e
 * o indicador D/C (1.234,56 D). O que não dá para ler com certeza é NaN: quem chama recusa a linha, não a ignora.
 */
export function csvNumber(value: string, decimal: ',' | '.'): number | null {
  let text = value.replace(/R\$/gi, '').replace(/[\s\u00a0]/g, '').replace(/\u2212/g, '-')
  if (!text || /^-+$/.test(text)) return null
  let sign = 1
  const flag = text.match(/^(?:([DC])(?=[\d+-]))|(?<=[\d+-])([DC])$/i)
  if (flag) { if ((flag[1] || flag[2]).toUpperCase() === 'D') sign = -1; text = text.replace(/^[DC]|[DC]$/i, '') }
  if (/^\(.*\)$/.test(text) || /^-|-$/.test(text)) sign = -1
  text = text.replace(/^\((.*)\)$/, '$1').replace(/^[+-]|[+-]$/g, '')
  const pattern = decimal === ',' ? /^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2}0*)?$/ : /^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2}0*)?$/
  if (!pattern.test(text)) return NaN
  return sign * Number(decimal === ',' ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, ''))
}

function csvDate(value: string, format: CsvMapping['formato_data']) {
  const text = value.trim().slice(0, 10)
  const match = format === 'aaaa-mm-dd' ? text.match(/^(\d{4})-(\d{2})-(\d{2})$/) : text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (!match) return null
  const date = format === 'aaaa-mm-dd' ? `${match[1]}-${match[2]}-${match[3]}` : `${match[3]}-${match[2]}-${match[1]}`
  return realDate(date) ? date : null
}

// Saldo zero é saldo; só o que não dá para ler fica sem saldo.
const readBalance = (value: number | null) => value == null || Number.isNaN(value) ? null : value

export function parseCsvTransactions(content: string, mapping: CsvMapping) {
  const separator = mapping.separador || (content.split(/\r?\n/)[mapping.linhas_ignorar || 0]?.includes(';') ? ';' : ',')
  const decimal = mapping.decimal || (separator === ';' ? ',' : '.')
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/).slice(mapping.linhas_ignorar || 0).filter(line => line.trim())
  if (lines.length < 2) throw invalid('O CSV precisa de cabeçalho e ao menos uma linha.')
  const header = splitCsvLine(lines[0], separator).map(cell => cell.toLowerCase())
  const column = (name?: string) => {
    if (!name) return -1
    const index = header.indexOf(name.trim().toLowerCase())
    if (index < 0) throw invalid(`Coluna "${name}" não encontrada no CSV.`)
    return index
  }
  const dateCol = column(mapping.coluna_data), descCol = column(mapping.coluna_descricao)
  const valueCol = column(mapping.coluna_valor), creditCol = column(mapping.coluna_credito), debitCol = column(mapping.coluna_debito)
  const docCol = column(mapping.coluna_documento), balanceCol = column(mapping.coluna_saldo)
  if (valueCol < 0 && (creditCol < 0 || debitCol < 0)) throw invalid('Informe a coluna de valor ou as colunas de crédito e débito.')
  const seen = new Map<string, number>()
  const transactions: BankTransaction[] = []
  const unreadable: string[] = []
  const skipped = mapping.linhas_ignorar || 0
  lines.slice(1).forEach((line, index) => {
    const cells = splitCsvLine(line, separator)
    const date = csvDate(cells[dateCol] || '', mapping.formato_data || 'dd/mm/aaaa')
    if (!date) throw invalid(`Data inválida na linha ${index + 2 + skipped}.`)
    let value = valueCol >= 0 ? csvNumber(cells[valueCol] || '', decimal) : null
    if (valueCol < 0) {
      const credit = csvNumber(cells[creditCol] || '', decimal), debit = csvNumber(cells[debitCol] || '', decimal)
      value = Number.isNaN(credit) || Number.isNaN(debit) ? NaN : credit ? Math.abs(credit) : debit ? -Math.abs(debit) : null
    }
    // CB-39: valor que não dá para ler nunca é pulado em silêncio; faltaria dinheiro no extrato sem ninguém saber.
    if (Number.isNaN(value)) { unreadable.push(`linha ${index + 2 + skipped} ("${(valueCol >= 0 ? cells[valueCol] : cells[creditCol] || cells[debitCol]).slice(0, 30)}")`); return }
    if (!value) return // linhas de saldo ou sem movimento
    const description = (cells[descCol] || '').trim() || 'Transação CSV'
    // Identificador estável: mesma data, valor e descrição repetidos no arquivo recebem um sequencial.
    const base = `${date}|${value.toFixed(2)}|${description.toLowerCase()}`
    const occurrence = (seen.get(base) || 0) + 1
    seen.set(base, occurrence)
    transactions.push({
      externalId: 'csv:' + createHash('sha256').update(`${base}|${occurrence}`).digest('hex'),
      date, type: value > 0 ? 'credito' : 'debito', amount: Math.round(Math.abs(value) * 100) / 100,
      description, counterpart: null, document: docCol >= 0 ? cells[docCol] || null : null,
      balance: readBalance(balanceCol >= 0 ? csvNumber(cells[balanceCol] || '', decimal) : null),
    })
  })
  if (unreadable.length) throw invalid(`Não foi possível ler o valor de ${unreadable.length} ${unreadable.length === 1 ? 'linha' : 'linhas'}: ${unreadable.slice(0, 5).join(', ')}${unreadable.length > 5 ? ' e outras' : ''}. Nada foi importado. Corrija o arquivo ou confira a coluna de valor escolhida.`)
  return transactions
}

type StatementLine = { data: string; tipo: 'credito' | 'debito'; valor: number; descricao: string }
export type DivergentTransaction = StatementLine & { identificador: string; gravada: StatementLine }
function divergentWarning(items: DivergentTransaction[]) {
  const line = (item: StatementLine) => `${item.data.split('-').reverse().join('/')} ${item.tipo === 'debito' ? 'saída' : 'entrada'} de R$ ${item.valor.toFixed(2).replace('.', ',')}`
  const one = items.length === 1
  return `Atenção: ${items.length} ${one ? 'linha não entrou' : 'linhas não entraram'} porque o banco repetiu a identificação de outra transação com dados diferentes: `
    + `${items.slice(0, 3).map(item => `${line(item)} ("${item.descricao.slice(0, 40)}"; já havia ${line(item.gravada)}, "${item.gravada.descricao.slice(0, 40)}")`).join('; ')}${items.length > 3 ? ` e mais ${items.length - 3}` : ''}. `
    + `Confira no extrato do banco e, se ${one ? 'for outra transação, adicione-a' : 'forem outras transações, adicione-as'} à mão na conciliação.`
}

/** Linhas idênticas até na identificação, no mesmo arquivo: entra uma só, e quem importa fica sabendo. */
function repeatedWarning(items: BankTransaction[]) {
  if (!items.length) return ''
  const one = items.length === 1, line = items[0]
  return `O arquivo repete ${items.length} ${one ? 'linha' : 'linhas'} com a mesma identificação e os mesmos dados (ex.: ${showDate(line.date)}, ${showMoney(line.amount)}, "${line.description.slice(0, 40)}"). `
    + `${one ? 'Ela entrou' : 'Cada uma entrou'} uma vez só. Se no banco forem transações separadas, adicione à mão na conciliação.`
}
const showDate = (date: string) => date.split('-').reverse().join('/')
const showMoney = (value: number) => `R$ ${value.toFixed(2).replace('.', ',')}`

/** CB-44: o arquivo é desta conta? Com mais de uma conta no arquivo, usa só a parte da conta escolhida. */
async function ofxSection(input: { tenantId: number; accountId: number; content: string; confirmAccount?: boolean }): Promise<{ content: string; learn: string | null }> {
  const sections = ofxAccounts(input.content)
  if (!sections.length) return { content: input.content, learn: null }
  const [account] = await runQuery<{ nome: string; agencia: string | null; conta: string | null; digito: string | null; ofx_conta: string | null }>(
    "SELECT nome, agencia, conta, digito, metadata ->> 'ofx_conta' AS ofx_conta FROM erp.contas_financeiras WHERE empresa_id = $1 AND id = $2", [input.tenantId, input.accountId])
  if (!account) return { content: input.content, learn: null }
  const learned = account.ofx_conta ? [account.ofx_conta] : []
  const registered = account.conta ? [account.conta, `${account.conta}${account.digito || ''}`, `${account.agencia || ''}${account.conta}${account.digito || ''}`] : []
  const matching = sections.filter(section => sameBankAccount([...learned, ...registered], section.number))
  const numbers = [...new Set(sections.map(section => section.number))]
  if (numbers.length > 1) {
    if (!matching.length) throw invalid(`O arquivo traz ${numbers.length} contas (${numbers.slice(0, 4).join(', ')}) e nenhuma delas é a conta ${account.nome}. Informe o número da conta no cadastro dela ou exporte um arquivo por conta. Nada foi importado.`)
    return { content: matching.map(section => section.content).join('\n'), learn: null }
  }
  if (matching.length) return { content: input.content, learn: null }
  // Sem número conhecido, a primeira importação ensina; as próximas conferem.
  if (!learned.length && !registered.length) return { content: input.content, learn: numbers[0] }
  if (input.confirmAccount) return { content: input.content, learn: numbers[0] }
  throw new ErpDomainError('BANK_ACCOUNT_MISMATCH', `O arquivo é da conta ${numbers[0]} do banco, e a conta ${account.nome} ${registered.length ? `está cadastrada com o número ${account.conta}${account.digito ? `-${account.digito}` : ''}` : `recebeu até agora extratos da conta ${learned[0]}`}. Nada foi importado. Confira se escolheu a conta certa.`, 409, { conta_arquivo: numbers[0] })
}

type SavedLine = { id: string; externo: string | null; data: string; tipo: 'credito' | 'debito'; valor: number; descricao: string; contraparte: string | null; arquivo: string | null }

/** Separa o que é novo no arquivo do que já está gravado, avisa o que ficou de fora e recusa mês fechado antes de gravar. */
async function planImport(client: SQLClient, input: { tenantId: number; accountId: number; transactions: BankTransaction[]; start: string; end: string; lookalikes?: 'skip' | 'import' }) {
  const ids = input.transactions.map(line => line.externalId)
  const saved = (await client.query(
    `SELECT t.id::text, t.identificador_externo AS externo, t.data_transacao::text AS data, t.tipo, t.valor::float8 AS valor, t.descricao, t.contraparte, i.nome_arquivo AS arquivo
     FROM erp.transacoes_bancarias t LEFT JOIN erp.importacoes_bancarias i ON i.empresa_id = t.empresa_id AND i.id = t.importacao_bancaria_id
     WHERE t.empresa_id = $1 AND t.conta_financeira_id = $2 AND t.excluido_em IS NULL
       AND (t.data_transacao BETWEEN $3::date AND $4::date OR t.identificador_externo = ANY($5::text[])) ORDER BY t.id`,
    [input.tenantId, input.accountId, input.start, input.end, ids])).rows as SavedLine[]
  const byId = new Map(saved.filter(line => line.externo).map(line => [line.externo!, line]))
  const savedContent = (line: SavedLine) => lineContent({ externalId: '', date: line.data, type: line.tipo, amount: Number(line.valor), description: line.descricao, counterpart: line.contraparte, document: null })
  const divergent: DivergentTransaction[] = [], repeated: BankTransaction[] = []
  let fresh: BankTransaction[] = []
  const inFile = new Set<string>()
  for (const line of input.transactions) {
    if (inFile.has(line.externalId)) { repeated.push(line); continue }
    inFile.add(line.externalId)
    const before = byId.get(line.externalId)
    if (!before) {
      // A mesma dupla de transações pode vir em outra ordem: a que ganhou identificação própria já está gravada com o FITID puro.
      const original = line.externalId.includes('#') ? byId.get(line.externalId.replace(/#[0-9a-f]{16}$/, '')) : undefined
      if (!original || savedContent(original) !== lineContent(line)) fresh.push(line)
      continue
    }
    if (line.externalId.startsWith('csv:')) continue
    // CB-42: identificação já usada nesta conta com outros dados. Pode ser dinheiro que falta: avisa, não some.
    const content = lineContent(line)
    if (savedContent(before) !== content && !byId.has(contentIdentity(line.externalId, content))) divergent.push({
      identificador: line.externalId, data: line.date, tipo: line.type, valor: line.amount, descricao: line.description,
      gravada: { data: before.data, tipo: before.tipo, valor: Number(before.valor), descricao: before.descricao } })
  }
  // CB-45: o mesmo movimento já gravado por outro arquivo (OFX e CSV do mesmo período) ou à mão, com outra identificação.
  const key = (date: string, type: string, amount: number) => `${date}|${type}|${Math.round(amount * 100)}`
  const others = new Map<string, SavedLine[]>()
  for (const line of saved) if (!line.externo || !inFile.has(line.externo)) { const k = key(line.data, line.tipo, Number(line.valor)); others.set(k, [...(others.get(k) || []), line]) }
  const alike: Array<{ line: BankTransaction; saved: SavedLine }> = []
  for (const line of fresh) { const match = others.get(key(line.date, line.type, line.amount))?.shift(); if (match) alike.push({ line, saved: match }) }
  if (alike.length && !input.lookalikes) {
    const files = [...new Set(alike.map(item => item.saved.arquivo ? `arquivo ${item.saved.arquivo}` : 'linhas adicionadas à mão'))]
    throw new ErpDomainError('STATEMENT_OVERLAP', `${alike.length} de ${input.transactions.length} ${input.transactions.length === 1 ? 'linha' : 'linhas'} deste extrato ${alike.length === 1 ? 'parece' : 'parecem'} já estar no ERP, com a mesma data, tipo e valor (${files.slice(0, 2).join(' e ')}). Nada foi importado. Escolha se quer pular essas linhas ou importar todas.`,
      409, { parecidas: alike.length, total: input.transactions.length, exemplos: alike.slice(0, 10).map(({ line, saved: before }) => ({ data: line.date, tipo: line.type, valor: line.amount, descricao: line.description, gravada: before.descricao, arquivo: before.arquivo })) })
  }
  if (input.lookalikes === 'skip') { const skip = new Set(alike.map(item => item.line)); fresh = fresh.filter(line => !skip.has(line)) }
  await assertOpenPeriods(client, input.tenantId, fresh)
  return { fresh, divergent, repeated, lookalikes: input.lookalikes === 'skip' ? alike.length : 0 }
}

/** CB-46: linha nova em mês fechado recusa o arquivo, dizendo quais datas e o que fazer. As já gravadas não atrapalham. */
async function assertOpenPeriods(client: SQLClient, tenantId: number, lines: BankTransaction[]) {
  if (!lines.length) return
  const closures = (await client.query(
    `SELECT periodo_inicio::text AS inicio, periodo_fim::text AS fim FROM erp.fechamentos_periodos
     WHERE empresa_id = $1 AND modulo IN ('financeiro', 'todos') AND reaberto_em IS NULL AND periodo_fim >= $2::date AND periodo_inicio <= $3::date ORDER BY periodo_fim`,
    [tenantId, lines.reduce((min, l) => l.date < min ? l.date : min, lines[0].date), lines.reduce((max, l) => l.date > max ? l.date : max, '')])).rows as Array<{ inicio: string; fim: string }>
  const blocked = lines.filter(line => closures.some(item => line.date >= item.inicio && line.date <= item.fim))
  if (!blocked.length) return
  const last = closures.filter(item => blocked.some(line => line.date >= item.inicio && line.date <= item.fim)).map(item => item.fim).sort().pop()!
  const next = new Date(Date.parse(`${last}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  throw new ErpDomainError('PERIOD_CLOSED', `${blocked.length} ${blocked.length === 1 ? 'linha nova é' : 'linhas novas são'} de período fechado (ex.: ${showDate(blocked[0].date)}, ${showMoney(blocked[0].amount)}, "${blocked[0].description.slice(0, 40)}"). Nada foi importado. `
    + `Exporte o extrato a partir de ${showDate(next)} ou reabra o período em Financeiro, Fechamentos, para importar tudo.`, 409)
}

/** Arquivos importados, com o que ainda dá para desfazer em cada um. */
export async function listBankImports(tenantId: number, accountId?: number) {
  return runQuery(
    `SELECT i.id::text, i.conta_financeira_id::text, c.nome AS conta, i.nome_arquivo AS arquivo, i.formato, i.periodo_inicio::text, i.periodo_fim::text, i.total_importadas,
       i.criado_em, i.metadata ->> 'desfeita_em' AS desfeita_em,
       count(t.id)::int AS linhas, count(t.id) FILTER (WHERE EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens x WHERE x.empresa_id = t.empresa_id AND x.transacao_bancaria_id = t.id AND x.desfeito_em IS NULL))::int AS conciliadas
     FROM erp.importacoes_bancarias i JOIN erp.contas_financeiras c ON c.empresa_id = i.empresa_id AND c.id = i.conta_financeira_id
     LEFT JOIN erp.transacoes_bancarias t ON t.empresa_id = i.empresa_id AND t.importacao_bancaria_id = i.id AND t.excluido_em IS NULL
     WHERE i.empresa_id = $1 AND ($2::bigint IS NULL OR i.conta_financeira_id = $2)
     GROUP BY i.id, c.nome ORDER BY i.criado_em DESC, i.id DESC LIMIT 50`, [tenantId, accountId ?? null])
}

/**
 * CB-47: desfaz a importação de um arquivo. Saem as linhas sem conciliação; as conciliadas ficam, e quem desfaz fica
 * sabendo quantas. O arquivo pode ser importado de novo, nesta ou em outra conta.
 */
export async function undoBankImport(input: { tenantId: number; actorId: number; importId: number }) {
  return withTransaction(async client => {
    const { rows: [item] } = await client.query(
      `SELECT i.id, i.metadata ->> 'desfeita_em' AS desfeita FROM erp.importacoes_bancarias i
       JOIN erp.contas_financeiras c ON c.empresa_id = i.empresa_id AND c.id = i.conta_financeira_id
       WHERE i.empresa_id = $1 AND i.id = $2 FOR UPDATE OF c, i`, [input.tenantId, input.importId])
    if (!item) throw new ErpDomainError('NOT_FOUND', 'Importação não encontrada.', 404)
    const lines = (await client.query(
      `SELECT t.id, t.data_transacao::text AS data, EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens x WHERE x.empresa_id = t.empresa_id AND x.transacao_bancaria_id = t.id AND x.desfeito_em IS NULL) AS conciliada
       FROM erp.transacoes_bancarias t WHERE t.empresa_id = $1 AND t.importacao_bancaria_id = $2 AND t.excluido_em IS NULL FOR UPDATE OF t`, [input.tenantId, input.importId])).rows as Array<{ id: string; data: string; conciliada: boolean }>
    const removable = lines.filter(line => !line.conciliada), kept = lines.length - removable.length
    if (!removable.length) throw new ErpDomainError('INVALID_STATE', kept ? `As ${kept} linhas desta importação estão conciliadas. Desfaça as conciliações antes de desfazer a importação.` : 'Esta importação não tem linhas para desfazer.', 409)
    for (const date of new Set(removable.map(line => line.data))) await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date })
    await client.query('UPDATE erp.transacoes_bancarias SET excluido_em = now(), atualizado_por = $3 WHERE empresa_id = $1 AND id = ANY($2::bigint[])', [input.tenantId, removable.map(line => line.id), input.actorId])
    await client.query(
      `UPDATE erp.importacoes_bancarias SET saldo_extrato = NULL, saldo_extrato_data = NULL, hash_arquivo = hash_arquivo || ':desfeita:' || id,
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('desfeita_em', now(), 'desfeita_por', $3::bigint, 'saldo_extrato', saldo_extrato, 'saldo_extrato_data', saldo_extrato_data)
       WHERE empresa_id = $1 AND id = $2`, [input.tenantId, input.importId, input.actorId])
    return { id: String(input.importId), removidas: removable.length, mantidas: kept,
      ...(kept ? { aviso: `${kept} ${kept === 1 ? 'linha conciliada ficou' : 'linhas conciliadas ficaram'}. Desfaça a conciliação dela${kept === 1 ? '' : 's'} para remover também.` } : {}) }
  })
}

export async function importErpBankStatement(input: {
  tenantId: number
  actorId: number
  accountId: number
  fileName: string
  content: string
  format?: 'ofx' | 'csv'
  mapping?: CsvMapping
  /** A pessoa conferiu: o arquivo é mesmo desta conta, apesar do número diferente. */
  confirmAccount?: boolean
  /** Linhas que parecem já importadas por outro arquivo: pular ou importar. Sem resposta, a importação pergunta. */
  lookalikes?: 'skip' | 'import'
}) {
  if (!Number.isInteger(input.accountId) || input.accountId <= 0) throw invalid('Conta financeira inválida.')
  if (!input.content.trim()) throw invalid('Arquivo de extrato vazio.')
  const format = input.format === 'csv' ? 'csv' : 'ofx'
  let mapping = input.mapping
  if (format === 'csv' && !mapping) {
    // Sem mapeamento informado, usa o salvo na conta.
    const [saved] = await runQuery<{ mapeamento: CsvMapping | null }>(
      "SELECT metadata -> 'csv_mapeamento' AS mapeamento FROM erp.contas_financeiras WHERE empresa_id = $1 AND id = $2", [input.tenantId, input.accountId])
    mapping = saved?.mapeamento || undefined
    if (!mapping) throw invalid('Informe o mapeamento das colunas do CSV (data, descrição e valor).')
  }
  if (format === 'ofx') assertCompleteOfx(input.content)
  const source = format === 'ofx' ? await ofxSection(input) : { content: input.content, learn: null }
  const transactions = format === 'csv' ? parseCsvTransactions(input.content, mapping!) : parseOfxTransactions(source.content)
  if (!transactions.length) throw invalid('Nenhuma transação foi encontrada no extrato.')
  if (transactions.length > 10000) throw invalid('O extrato excede o limite de 10.000 transações.')
  for (const transaction of transactions) exigirRegra(validarDataExtrato({ data: transaction.date, hoje: erpToday() }))
  const hash = createHash('sha256').update(input.content).digest('hex')
  const ofxBalance = format === 'ofx' ? parseOfxBalance(source.content) : null
  const statementBalance = ofxBalance || finalBalance(transactions)

  const result = await withTransaction(async (client) => {
    const account = await client.query(
      `SELECT id FROM erp.contas_financeiras
       WHERE empresa_id = $1 AND id = $2 AND ativo AND excluido_em IS NULL FOR UPDATE`,
      [input.tenantId, input.accountId],
    )
    if (!account.rows[0]) throw invalid('Conta financeira não encontrada ou inativa.')
    if (format === 'csv' && input.mapping) await client.query(
      "UPDATE erp.contas_financeiras SET metadata = metadata || jsonb_build_object('csv_mapeamento', $3::jsonb) WHERE empresa_id = $1 AND id = $2",
      [input.tenantId, input.accountId, JSON.stringify(input.mapping)])
    if (source.learn) await client.query(
      "UPDATE erp.contas_financeiras SET metadata = metadata || jsonb_build_object('ofx_conta', $3::text) WHERE empresa_id = $1 AND id = $2",
      [input.tenantId, input.accountId, source.learn])
    const existing = await client.query(
      `SELECT id::text, total_importadas, total_ignoradas, status
       FROM erp.importacoes_bancarias
       WHERE empresa_id = $1 AND conta_financeira_id = $2 AND hash_arquivo = $3`,
      [input.tenantId, input.accountId, hash],
    )
    if (existing.rows[0]) return { ...(existing.rows[0] as { id: string; status: string }), reused: true }

    const dates = transactions.map((transaction) => transaction.date).sort()
    const plan = await planImport(client, { ...input, transactions, start: dates[0], end: dates[dates.length - 1] })
    const importedFile = await client.query(
      `INSERT INTO erp.importacoes_bancarias
         (empresa_id, conta_financeira_id, formato, nome_arquivo, hash_arquivo,
          periodo_inicio, periodo_fim, status, total_linhas, criado_por, saldo_extrato, saldo_extrato_data)
       VALUES ($1, $2, $9, $3, $4, $5, $6, 'processando', $7, $8, $10, $11) RETURNING id`,
      [input.tenantId, input.accountId, input.fileName, hash, dates[0], dates[dates.length - 1], transactions.length, input.actorId,
        format, statementBalance?.amount ?? null, statementBalance?.date ?? null],
    )
    const importId = Number(importedFile.rows[0].id)
    let imported = 0
    let ignored = transactions.length - plan.fresh.length
    for (const transaction of plan.fresh) {
      const inserted = await client.query(
        `INSERT INTO erp.transacoes_bancarias
           (empresa_id, conta_financeira_id, importacao_bancaria_id, identificador_externo,
            data_transacao, tipo, valor, descricao, documento, contraparte, saldo_apos, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $12, $11, $11)
         ON CONFLICT (empresa_id, conta_financeira_id, identificador_externo)
           WHERE identificador_externo IS NOT NULL AND excluido_em IS NULL DO NOTHING
         RETURNING id`,
        [input.tenantId, input.accountId, importId, transaction.externalId, transaction.date,
          transaction.type, transaction.amount, transaction.description, transaction.document,
          transaction.counterpart, input.actorId, transaction.balance ?? null],
      )
      if (inserted.rows[0]) imported += 1
      else ignored += 1
    }
    const { divergent, lookalikes, repeated } = plan
    const warnings = [divergent.length ? divergentWarning(divergent) : '', repeatedWarning(repeated)].filter(Boolean).join(' ')
    const status = ignored === 0 ? 'concluida' : imported > 0 ? 'parcial' : 'concluida'
    await client.query(
      `UPDATE erp.importacoes_bancarias SET status = $3, total_importadas = $4,
         total_ignoradas = $5, concluido_em = now()
       WHERE empresa_id = $1 AND id = $2`,
      [input.tenantId, importId, status, imported, ignored],
    )
    return { id: String(importId), status, total: transactions.length, imported, ignored, reused: false,
      ...(divergent.length ? { divergentes: divergent.slice(0, 50), total_divergentes: divergent.length } : {}),
      ...(lookalikes ? { ja_importadas: lookalikes } : {}), ...(warnings ? { aviso: warnings } : {}) }
  })
  return result
}
