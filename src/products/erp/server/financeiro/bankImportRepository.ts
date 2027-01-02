import { createHash } from 'node:crypto'

import { runQuery, withTransaction } from '@/lib/postgres'
import { validarDataExtrato } from '@/products/erp/regras/contas-bancarias'
import { erpToday } from '@/products/erp/server/core/businessDate'
import { exigirRegra } from '@/products/erp/server/core/exigirRegra'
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

export function parseOfxTransactions(content: string): BankTransaction[] {
  const blocks = content.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi)
    || content.split(/<STMTTRN>/i).slice(1).map((part) => part.split(/<\/BANKTRANLIST>/i)[0])
  return blocks.map((block, index) => {
    const rawAmount = Number(tag(block, 'TRNAMT').replace(',', '.'))
    if (!Number.isFinite(rawAmount) || rawAmount === 0) throw invalid(`Valor inválido na transação ${index + 1}.`)
    if (Math.abs(rawAmount * 100 - Math.round(rawAmount * 100)) > 1e-4) throw invalid(`O valor da transação ${index + 1} tem mais de 2 casas decimais.`)
    return {
      externalId: tag(block, 'FITID') || createHash('sha256').update(block).digest('hex'),
      date: parseDate(tag(block, 'DTPOSTED')),
      type: rawAmount >= 0 ? 'credito' : 'debito',
      amount: Math.abs(rawAmount),
      description: tag(block, 'MEMO') || tag(block, 'NAME') || tag(block, 'TRNTYPE') || 'Transação OFX',
      counterpart: tag(block, 'NAME') || null,
      document: tag(block, 'CHECKNUM') || tag(block, 'REFNUM') || null,
    }
  })
}

// Saldo informado pelo banco no OFX (LEDGERBAL): base da comparação extrato × ERP.
export function parseOfxBalance(content: string) {
  const ledger = content.match(/<LEDGERBAL>[\s\S]*?(<\/LEDGERBAL>|$)/i)?.[0]
  if (!ledger) return null
  const amount = Number(tag(ledger, 'BALAMT').replace(',', '.'))
  const date = tag(ledger, 'DTASOF')
  if (!Number.isFinite(amount) || !date) return null
  return { amount: Math.round(amount * 100) / 100, date: parseDate(date) }
}

// Mapeamento de colunas do CSV do banco (fica salvo na conta financeira para as próximas importações).
export type CsvMapping = {
  separador?: string; linhas_ignorar?: number; formato_data?: 'dd/mm/aaaa' | 'aaaa-mm-dd'; decimal?: ',' | '.'
  coluna_data: string; coluna_descricao: string; coluna_valor?: string; coluna_credito?: string; coluna_debito?: string
  coluna_documento?: string; coluna_saldo?: string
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
  lines.slice(1).forEach((line, index) => {
    const cells = splitCsvLine(line, separator)
    const date = csvDate(cells[dateCol] || '', mapping.formato_data || 'dd/mm/aaaa')
    if (!date) throw invalid(`Data inválida na linha ${index + 2}.`)
    let value = valueCol >= 0 ? csvNumber(cells[valueCol] || '', decimal) : null
    if (valueCol < 0) {
      const credit = csvNumber(cells[creditCol] || '', decimal), debit = csvNumber(cells[debitCol] || '', decimal)
      value = Number.isNaN(credit) || Number.isNaN(debit) ? NaN : credit ? Math.abs(credit) : debit ? -Math.abs(debit) : null
    }
    // CB-39: valor que não dá para ler nunca é pulado em silêncio; faltaria dinheiro no extrato sem ninguém saber.
    if (Number.isNaN(value)) { unreadable.push(`linha ${index + 2} ("${(valueCol >= 0 ? cells[valueCol] : cells[creditCol] || cells[debitCol]).slice(0, 30)}")`); return }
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
      balance: balanceCol >= 0 ? csvNumber(cells[balanceCol] || '', decimal) || null : null,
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
    + `${items.slice(0, 3).map(item => `${line(item)} ("${item.descricao.slice(0, 40)}"; já havia ${line(item.gravada)})`).join('; ')}${items.length > 3 ? ` e mais ${items.length - 3}` : ''}. `
    + `Confira no extrato do banco e, se ${one ? 'for outra transação, adicione-a' : 'forem outras transações, adicione-as'} à mão na conciliação.`
}

export async function importErpBankStatement(input: {
  tenantId: number
  actorId: number
  accountId: number
  fileName: string
  content: string
  format?: 'ofx' | 'csv'
  mapping?: CsvMapping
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
  const transactions = format === 'csv' ? parseCsvTransactions(input.content, mapping!) : parseOfxTransactions(input.content)
  if (!transactions.length) throw invalid('Nenhuma transação foi encontrada no extrato.')
  if (transactions.length > 10000) throw invalid('O extrato excede o limite de 10.000 transações.')
  for (const transaction of transactions) exigirRegra(validarDataExtrato({ data: transaction.date, hoje: erpToday() }))
  const hash = createHash('sha256').update(input.content).digest('hex')
  const ofxBalance = format === 'ofx' ? parseOfxBalance(input.content) : null
  const lastWithBalance = [...transactions].reverse().find(transaction => transaction.balance != null)
  const statementBalance = ofxBalance || (lastWithBalance ? { amount: lastWithBalance.balance!, date: lastWithBalance.date } : null)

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
    const existing = await client.query(
      `SELECT id::text, total_importadas, total_ignoradas, status
       FROM erp.importacoes_bancarias
       WHERE empresa_id = $1 AND conta_financeira_id = $2 AND hash_arquivo = $3`,
      [input.tenantId, input.accountId, hash],
    )
    if (existing.rows[0]) return { ...(existing.rows[0] as { id: string; status: string }), reused: true }

    const dates = transactions.map((transaction) => transaction.date).sort()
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
    let ignored = 0
    const divergent: DivergentTransaction[] = []
    for (const transaction of transactions) {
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
      else {
        ignored += 1
        // CB-42: identificação já usada nesta conta com outra data, tipo ou valor. Pode ser dinheiro que falta: avisa, não some.
        const { rows: [saved] } = await client.query(
          `SELECT data_transacao::text AS data, tipo, valor::float8 AS valor, descricao FROM erp.transacoes_bancarias
           WHERE empresa_id = $1 AND conta_financeira_id = $2 AND identificador_externo = $3 AND excluido_em IS NULL`,
          [input.tenantId, input.accountId, transaction.externalId])
        if (saved && (saved.data !== transaction.date || saved.tipo !== transaction.type || Math.round(Number(saved.valor) * 100) !== Math.round(transaction.amount * 100))) {
          divergent.push({ identificador: transaction.externalId, data: transaction.date, tipo: transaction.type, valor: transaction.amount, descricao: transaction.description,
            gravada: { data: String(saved.data), tipo: saved.tipo as StatementLine['tipo'], valor: Number(saved.valor), descricao: String(saved.descricao) } })
        }
      }
    }
    const status = ignored === 0 ? 'concluida' : imported > 0 ? 'parcial' : 'concluida'
    await client.query(
      `UPDATE erp.importacoes_bancarias SET status = $3, total_importadas = $4,
         total_ignoradas = $5, concluido_em = now()
       WHERE empresa_id = $1 AND id = $2`,
      [input.tenantId, importId, status, imported, ignored],
    )
    return { id: String(importId), status, total: transactions.length, imported, ignored, reused: false,
      ...(divergent.length ? { divergentes: divergent.slice(0, 50), total_divergentes: divergent.length, aviso: divergentWarning(divergent) } : {}) }
  })
  return result
}
