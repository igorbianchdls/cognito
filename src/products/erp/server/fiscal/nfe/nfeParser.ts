import { createHash } from 'node:crypto'

import { XMLParser } from 'fast-xml-parser'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { limparDocumento } from '@/products/erp/shared/cpfCnpj'

// Problemas no XML enviado são do pedido (422 com a mensagem), não falha do servidor.
const invalida = (mensagem: string) => new ErpDomainError('VALIDATION_ERROR', mensagem, 422)

type XmlNode = Record<string, unknown>

export type ParsedNfe = {
  chave_acesso: string
  numero: string
  serie: string
  data_emissao: string
  data_vencimento: string
  /** Duplicatas da cobrança, na ordem da nota; vazio quando a nota não traz. */
  duplicatas: Array<{ vencimento: string; valor: number }>
  /** tpNF: 'entrada' é a nota em que o próprio emitente registra uma entrada (não é venda para a empresa). */
  tipo_operacao: 'entrada' | 'saida'
  /** finNFe 4: devolução de mercadoria. */
  finalidade: 'normal' | 'complementar' | 'ajuste' | 'devolucao'
  destinatario_documento: string
  fornecedor: { nome: string; documento: string }
  ambiente?: 'homologacao' | 'producao'
  emitente_snapshot: XmlNode
  destinatario_snapshot: XmlNode
  valor_produtos: number
  valor_total: number
  frete: number
  desconto: number
  totais: {
    base_icms: number
    valor_icms: number
    base_icms_st: number
    valor_icms_st: number
    valor_fcp: number
    valor_fcp_st: number
    valor_ipi: number
    valor_ii: number
    valor_pis: number
    valor_cofins: number
    valor_seguro: number
    outras_despesas: number
  }
  protocolo: string
  codigo_status_sefaz: string
  motivo_status_sefaz: string
  itens: Array<{
    numero_item: number
    codigo: string
    /** Código de barras da unidade comercial; vazio em "SEM GTIN". */
    gtin: string
    descricao: string
    ncm: string
    cfop: string
    unidade: string
    quantidade: number
    valor_unitario: number
    valor_total: number
    desconto: number
    /** Grupo rastro: lotes que compõem a quantidade do item. */
    lotes: Array<{ lote: string; quantidade: number; validade: string }>
    tributos: XmlNode
  }>
  xml: string
  xml_hash: string
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
})

function object(value: unknown): XmlNode {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as XmlNode : {}
}

function array(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  return value == null ? [] : [value]
}

function string(value: unknown) {
  return value == null ? '' : String(value).trim()
}

function number(value: unknown) {
  const parsed = Number(string(value).replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : 0
}

function documentOf(node: XmlNode) {
  return limparDocumento(node.CNPJ || node.CPF)
}

function dateOf(value: unknown) {
  const raw = string(value)
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : ''
}

export function parseNfeXml(xmlValue: unknown): ParsedNfe {
  const xml = string(xmlValue)
  if (!xml || xml.length > 10_000_000) throw invalida('XML da NF-e ausente ou acima de 10 MB.')

  let parsed: XmlNode
  try {
    parsed = object(parser.parse(xml))
  } catch {
    throw invalida('O arquivo XML da NF-e está inválido.')
  }

  const processNode = object(parsed.nfeProc)
  const protocolInfo = object(object(processNode.protNFe).infProt)
  if (Object.keys(processNode).length === 0 || Object.keys(protocolInfo).length === 0) {
    throw invalida('Envie o XML processado da NF-e, com protocolo de autorização da SEFAZ.')
  }

  const statusCode = string(protocolInfo.cStat)
  const statusReason = string(protocolInfo.xMotivo)
  // 150: autorizada fora do prazo (contingência). Vale como a 100.
  if (statusCode !== '100' && statusCode !== '150') {
    throw invalida(`A NF-e não está autorizada pela SEFAZ${statusCode ? ` (${statusCode}${statusReason ? ` - ${statusReason}` : ''})` : ''}.`)
  }

  const nfeNode = object(processNode.NFe)
  const info = object(nfeNode.infNFe)
  if (Object.keys(info).length === 0) throw invalida('O XML não contem uma NF-e autorizavel.')

  const ide = object(info.ide)
  const issuer = object(info.emit)
  const recipient = object(info.dest)
  const total = object(object(info.total).ICMSTot)
  const billing = object(info.cobr)
  const duplicates = array(billing.dup).map(object).map(item => ({ vencimento: dateOf(item.dVenc), valor: number(item.vDup) }))
  const accessKey = string(info['@_Id'] || protocolInfo.chNFe)
    .replace(/^NFe/, '')
    .replace(/[^0-9A-Z]/g, '') // a chave leva o CNPJ do emitente, que pode ter letras

  if (accessKey.length !== 44) throw invalida('Chave de acesso da NF-e inválida.')

  const supplierDocument = documentOf(issuer)
  const recipientDocument = documentOf(recipient)
  const supplierName = string(issuer.xNome)
  const valueProducts = number(total.vProd)
  const valueTotal = number(total.vNF)
  if (!supplierName || supplierDocument.length < 11) throw invalida('Emitente da NF-e inválido.')
  if (valueTotal <= 0) throw invalida('Valor total da NF-e precisa ser maior que zero.')

  const items = array(info.det).map((rawDetail, index) => {
    const detail = object(rawDetail)
    const product = object(detail.prod)
    const quantity = number(product.qCom)
    const unitValue = number(product.vUnCom)
    const itemTotal = number(product.vProd)
    if (!string(product.xProd) || quantity <= 0 || unitValue < 0 || itemTotal < 0) {
      throw invalida('A NF-e possui item com dados inválidos.')
    }
    return {
      numero_item: Number(detail['@_nItem']) || index + 1,
      codigo: string(product.cProd),
      gtin: string(product.cEAN).replace(/\D/g, ''),
      descricao: string(product.xProd),
      ncm: string(product.NCM),
      cfop: string(product.CFOP),
      unidade: string(product.uCom) || 'UN',
      quantidade: quantity,
      valor_unitario: unitValue,
      valor_total: itemTotal,
      desconto: number(product.vDesc),
      lotes: array(product.rastro).map(object).map(item => ({ lote: string(item.nLote), quantidade: number(item.qLote), validade: dateOf(item.dVal) })),
      tributos: object(detail.imposto),
    }
  })
  if (items.length === 0) throw invalida('A NF-e não possui itens.')

  const itemSum = Number(items.reduce((sum, item) => sum + item.valor_total, 0).toFixed(2))
  if (Math.abs(itemSum - Number(valueProducts.toFixed(2))) > 0.02) {
    throw invalida('A soma dos itens não confere com o total de produtos da NF-e.')
  }

  const issueDate = dateOf(ide.dhEmi || ide.dEmi)
  if (!issueDate) throw invalida('Data de emissão da NF-e inválida.')

  return {
    chave_acesso: accessKey,
    numero: string(ide.nNF),
    serie: string(ide.serie),
    data_emissao: issueDate,
    data_vencimento: duplicates[0]?.vencimento || issueDate,
    duplicatas: duplicates,
    tipo_operacao: string(ide.tpNF) === '0' ? 'entrada' : 'saida',
    finalidade: ({ '2': 'complementar', '3': 'ajuste', '4': 'devolucao' } as const)[string(ide.finNFe)] ?? 'normal',
    destinatario_documento: recipientDocument,
    fornecedor: { nome: supplierName, documento: supplierDocument },
    ambiente: string(ide.tpAmb) === '1' ? 'producao' : string(ide.tpAmb) === '2' ? 'homologacao' : undefined,
    emitente_snapshot: issuer,
    destinatario_snapshot: recipient,
    valor_produtos: valueProducts,
    valor_total: valueTotal,
    frete: number(total.vFrete),
    desconto: number(total.vDesc),
    totais: {
      base_icms: number(total.vBC),
      valor_icms: number(total.vICMS),
      base_icms_st: number(total.vBCST),
      valor_icms_st: number(total.vST),
      valor_fcp: number(total.vFCP),
      valor_fcp_st: number(total.vFCPST),
      valor_ipi: number(total.vIPI),
      valor_ii: number(total.vII),
      valor_pis: number(total.vPIS),
      valor_cofins: number(total.vCOFINS),
      valor_seguro: number(total.vSeg),
      outras_despesas: number(total.vOutro),
    },
    protocolo: string(protocolInfo.nProt),
    codigo_status_sefaz: statusCode,
    motivo_status_sefaz: statusReason,
    itens: items,
    xml,
    xml_hash: createHash('sha256').update(xml).digest('hex'),
  }
}
