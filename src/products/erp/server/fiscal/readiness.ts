// O que falta para emitir nota real: os dados fiscais da empresa, a emissão pelo governo, os cadastros (serviços sem
// código de tributação nacional, produtos sem NCM/CFOP, clientes sem documento) e, se pedido, a conferência de uma venda.
// Só leitura: usado pelo conector (conferir_pendencias_fiscais / consultar_dados_fiscais) e pela API v1.
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'
import { getFiscalProviderSettings, getFiscalSettings } from './settings'
import { exigenciaIbsCbs } from '../../regras/notas-servico'
import { CST_SEM_INDICADOR } from '../../shared/indicadorOperacao'
import { erpToday } from '../core/businessDate'
import { validCnpj } from '../../shared/cpfCnpj'
import { inscricaoEstadualValida } from '../../shared/inscricaoEstadual'
import { getGovernoConfig } from './governo/configuracao'
import { NCM_VIGENCIA, ncmExiste } from './nfe/ncmTabela'
import { ESTADO_INVALIDO, ESTADOS, estadoValido } from './sefaz/estados'
import { csrtDo, responsavelTecnico } from './sefaz/xmlNfe'
import { preflightSaleFiscal } from '../servicos/ordensServicoRepository'

type Row = Record<string, unknown>
export type FiscalPending = { area: 'empresa' | 'provedor' | 'servicos' | 'produtos' | 'clientes' | 'venda'; nota: 'nfse' | 'nfe' | 'todas'; gravidade: 'bloqueia' | 'conferir'; mensagem: string }

export const fiscalReadinessSchema = z.object({ venda_id: z.coerce.number().int().positive().optional() }).strict()

function context(company: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company) throw new ErpDomainError('FORBIDDEN', 'Contexto fiscal autenticado inválido.', 403)
}

/** Dados fiscais e provedor num só lugar. */
export async function fiscalSituation(company: number) {
  context(company)
  const [{ record }, provider, governo] = await Promise.all([getFiscalSettings(company), getFiscalProviderSettings(company), getGovernoConfig(company).catch(() => null)])
  return {
    dados: record,
    provedor: { atual: provider.provedor, ambiente: provider.ambiente, real: provider.provedor !== 'simulador_local' },
    modo: provider.provedor === 'simulador_local' ? 'simulado' : provider.ambiente === 'producao' ? 'real_producao' : 'real_homologacao',
    // NFS-e: se a empresa pode emitir pela API do governo, e por quê (governo/README.md).
    nfse_governo: governo?.configurado ? { notas_novas: governo.decisao.destino, motivo: governo.decisao.motivo, notas_mes: governo.notas_mes } : null,
  }
}

/** Lista o que bloqueia (ou deve ser conferido) para emitir NFS-e e NF-e reais. */
export async function fiscalReadiness(company: number, input: z.infer<typeof fiscalReadinessSchema> = {}) {
  const situation = await fiscalSituation(company)
  const pend: FiscalPending[] = []
  const add = (area: FiscalPending['area'], nota: FiscalPending['nota'], gravidade: FiscalPending['gravidade'], mensagem: string) => pend.push({ area, nota, gravidade, mensagem })
  const d = (situation.dados ?? {}) as Row
  if (!situation.dados) add('empresa', 'todas', 'bloqueia', 'Cadastre os dados fiscais da empresa (CNPJ, razão social, regime e endereço).')
  else {
    if (!validCnpj(String(d.cnpj ?? ''))) add('empresa', 'todas', 'bloqueia', 'CNPJ da empresa ausente ou inválido.')
    if (!String(d.razao_social ?? '').trim()) add('empresa', 'todas', 'bloqueia', 'Informe a razão social.')
    const mei = d.regime_tributario === 'mei'
    if (!d.regime_tributario) add('empresa', 'todas', 'bloqueia', 'Informe o regime tributário.')
    if (!/^\d{7}$/.test(String(d.endereco_codigo_municipio ?? ''))) add('empresa', 'todas', 'bloqueia', 'Código IBGE do município da empresa (7 dígitos).')
    if (!String(d.inscricao_estadual ?? '').replace(/\D/g, '')) add('empresa', 'nfe', 'bloqueia', 'Informe a inscrição estadual (obrigatória na NF-e e NFC-e).')
    else if (estadoValido(d.endereco_uf) && !inscricaoEstadualValida(d.inscricao_estadual, d.endereco_uf)) add('empresa', 'nfe', 'conferir', `A inscrição estadual não confere com o formato de ${String(d.endereco_uf).toUpperCase()}: veja se foi digitada certa.`)
    if (estadoValido(d.endereco_uf) && ESTADOS[String(d.endereco_uf).toUpperCase()].contador && !d.documento_contador) add('empresa', 'nfe', 'conferir', 'Informe o CNPJ ou CPF do contador nos dados fiscais: a SEFAZ da Bahia exige na NF-e. Sem contador, a nota sai com o CNPJ da própria SEFAZ.')
    const iss = d.aliquota_iss_padrao == null ? null : Number(d.aliquota_iss_padrao)
    if (iss == null && !mei) add('empresa', 'nfse', 'conferir', 'Sem alíquota de ISS padrão: cada nota precisará da alíquota.')
    else if (String(d.regime_tributario ?? '').startsWith('simples') && iss === 5) add('empresa', 'nfse', 'conferir', 'Alíquota de ISS em 5% no Simples: confira com o contador a da sua faixa (costuma ser menor).')
    if (!d.ibscbs_classificacao_padrao) add('empresa', 'todas', 'conferir', String(d.regime_tributario ?? '').startsWith('lucro') ? 'Sem classificação padrão de IBS/CBS: a lei já exige do regime normal. Preencha nos dados fiscais ou em cada produto e serviço; sem ela a nota de produto sai sem IBS/CBS.'
      : 'Sem classificação padrão de IBS/CBS: preencha até 28/02/2027 nos dados fiscais ou em cada produto e serviço. No Simples ela é obrigatória a partir de 01/03/2027.')
  }
  if (!situation.provedor.real) add('provedor', 'todas', 'bloqueia', 'A empresa está no simulador: as notas não têm validade fiscal. Ligue a emissão real em Configurações › Fiscal e certificado, passo 3 (comece em homologação).')
  else if (situation.provedor.ambiente === 'homologacao') add('provedor', 'todas', 'conferir', 'Emissão em homologação: as notas são de teste. Troque para produção quando os testes passarem.')
  const gov = situation.nfse_governo
  if (gov?.notas_novas === 'bloqueada') add('provedor', 'nfse', 'bloqueia', `NFS-e pelo governo: ${gov.motivo}`)
  // NF-e e NFC-e saem direto na SEFAZ do estado; as exigências de cada um estão em sefaz/estados.ts.
  const uf = String(d.endereco_uf ?? '').toUpperCase()
  if (situation.dados && !estadoValido(uf)) add('empresa', 'nfe', 'bloqueia', ESTADO_INVALIDO)
  else if (situation.provedor.real && ESTADOS[uf].responsavelTecnico && !responsavelTecnico()) add('provedor', 'nfe', 'bloqueia', `A SEFAZ de ${uf} exige os dados do responsável técnico pelo sistema. Fale com o suporte do Otto: é uma configuração nossa.`)
  else if (situation.provedor.real && ESTADOS[uf].csrt && !csrtDo(uf)) add('provedor', 'nfe', 'bloqueia', `A SEFAZ de ${uf} exige o código de segurança do responsável pelo sistema (CSRT). Fale com o suporte do Otto: é uma configuração nossa.`)

  const [counts] = await runQuery<Row>(`SELECT
      (SELECT count(*) FROM erp.servicos s WHERE s.empresa_id = e.empresa_id AND s.ativo AND s.excluido_em IS NULL)::int AS servicos,
      (SELECT count(*) FROM erp.servicos s WHERE s.empresa_id = e.empresa_id AND s.ativo AND s.excluido_em IS NULL AND s.codigo_tributacao_nacional ~ '^\\d{6}$')::int AS servicos_com_codigo,
      (SELECT count(*) FROM erp.produtos p WHERE p.empresa_id = e.empresa_id AND p.ativo AND p.excluido_em IS NULL)::int AS produtos,
      (SELECT count(*) FROM erp.produtos p WHERE p.empresa_id = e.empresa_id AND p.ativo AND p.excluido_em IS NULL AND coalesce(p.ncm, '') !~ '^\\d{8}$')::int AS produtos_sem_ncm,
      (SELECT count(*) FROM erp.produtos p WHERE p.empresa_id = e.empresa_id AND p.ativo AND p.excluido_em IS NULL AND coalesce(p.cfop, '') !~ '^\\d{4}$')::int AS produtos_sem_cfop,
      (SELECT count(*) FROM erp.entidades x WHERE x.empresa_id = e.empresa_id AND x.eh_cliente AND x.ativo AND x.excluido_em IS NULL)::int AS clientes,
      (SELECT count(*) FROM erp.entidades x WHERE x.empresa_id = e.empresa_id AND x.eh_cliente AND x.ativo AND x.excluido_em IS NULL
        AND length(regexp_replace(coalesce(x.documento, ''), '[^0-9A-Za-z]', '', 'g')) NOT IN (11, 14))::int AS clientes_sem_documento
    FROM (SELECT $1::bigint AS empresa_id) e`, [company])
  const servicosSemCodigo = await runQuery<Row>(`SELECT s.id::text, s.nome FROM erp.servicos s WHERE s.empresa_id = $1 AND s.ativo AND s.excluido_em IS NULL
    AND coalesce(s.codigo_tributacao_nacional, '') !~ '^\\d{6}$' ORDER BY s.nome LIMIT 20`, [company])
  if (servicosSemCodigo.length) add('servicos', 'nfse', Number(counts.servicos_com_codigo) ? 'conferir' : 'bloqueia', `${servicosSemCodigo.length === 20 ? '20 ou mais' : servicosSemCodigo.length} serviço(s) sem código de tributação nacional (6 dígitos): ${servicosSemCodigo.map(s => `${s.nome} (id ${s.id})`).join(', ')}. A nota deles não sai; a dos outros serviços sai normalmente.`)
  // IBS/CBS na NFS-e do governo (NS-35): o que falta em cada serviço e se já impede a emissão pela data de hoje.
  if (situation.provedor.real && gov?.notas_novas === 'governo') {
    const servicos = await runQuery<Row>(`SELECT s.id::text, s.nome, coalesce(s.codigo_tributacao_nacional, '') AS codigo, coalesce(s.codigo_nbs, '') AS nbs,
      coalesce(s.ibscbs_cst, '') AS cst, coalesce(s.ibscbs_classificacao, '') AS classificacao, coalesce(s.ibscbs_indicador_operacao, '') AS indicador
      FROM erp.servicos s WHERE s.empresa_id = $1 AND s.ativo AND s.excluido_em IS NULL AND coalesce(s.tipo_servico, '') <> 'tomado' ORDER BY s.nome LIMIT 500`, [company])
    const regime = String(d.regime_tributario ?? ''), hoje = erpToday()
    const grupos = new Map<string, { gravidade: FiscalPending['gravidade']; desde: string; nomes: string[] }>()
    for (const s of servicos) {
      const classificacao = s.classificacao || d.ibscbs_classificacao_padrao, cst = String(s.cst || (s.classificacao ? '' : d.ibscbs_cst_padrao) || '')
      const falta = [!classificacao && 'classificação', !/^\d{9}$/.test(String(s.nbs)) && 'NBS', !s.indicador && !CST_SEM_INDICADOR.includes(cst) && 'indicador da operação'].filter(Boolean)
      if (!falta.length) continue
      // Com a classificação preenchida, o governo já recusa a falta do resto, em qualquer data. MEI só é avisado.
      const { exigencia, desde } = exigenciaIbsCbs({ regime, regimeRegular: d.ibscbs_regime_regular === true, codigoTributacao: String(s.codigo), competencia: hoje })
      const gravidade = regime !== 'mei' && (classificacao || exigencia === 'obrigatorio') ? 'bloqueia' as const : 'conferir' as const
      const chave = gravidade + desde, grupo = grupos.get(chave) ?? { gravidade, desde, nomes: [] }
      grupo.nomes.push(`${s.nome} (id ${s.id}: ${falta.join(', ')})`); grupos.set(chave, grupo)
    }
    for (const { gravidade, desde, nomes } of grupos.values()) add('servicos', 'nfse', gravidade === 'bloqueia' && nomes.length < servicos.length ? 'conferir' : gravidade,
      `${nomes.length} serviço(s) com dados do IBS/CBS faltando${gravidade === 'bloqueia' ? ': a nota deles não sai' : regime === 'mei' ? '; confirme com o contador se o MEI precisa informar em 2027' : `, obrigatórios a partir de ${desde.split('-').reverse().join('/')}`}: ${nomes.slice(0, 20).join('; ')}${nomes.length > 20 ? '…' : ''}.`)
  }
  if (Number(counts.produtos_sem_ncm)) add('produtos', 'nfe', 'bloqueia', `${counts.produtos_sem_ncm} de ${counts.produtos} produto(s) sem NCM (8 dígitos).`)
  const ncms = await runQuery<Row>(`SELECT ncm, count(*)::int AS produtos FROM erp.produtos WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL AND ncm ~ '^\\d{8}$' GROUP BY ncm`, [company])
  const inexistentes = ncms.filter(item => !ncmExiste(item.ncm))
  if (inexistentes.length) add('produtos', 'nfe', 'conferir', `${inexistentes.reduce((soma, item) => soma + Number(item.produtos), 0)} produto(s) com NCM fora da tabela oficial de ${NCM_VIGENCIA}: ${inexistentes.slice(0, 5).map(item => item.ncm).join(', ')}${inexistentes.length > 5 ? '…' : ''}. A SEFAZ recusa código que não existe.`)
  if (Number(counts.produtos_sem_cfop)) add('produtos', 'nfe', 'conferir', `${counts.produtos_sem_cfop} produto(s) sem CFOP: vale o das regras fiscais ou o padrão da operação.`)
  if (Number(counts.clientes_sem_documento)) add('clientes', 'todas', 'conferir', `${counts.clientes_sem_documento} cliente(s) sem CPF/CNPJ válido: a nota deles será recusada.`)

  let venda: unknown = null
  if (input.venda_id) {
    const result = await preflightSaleFiscal(company, input.venda_id, situation.provedor.ambiente === 'producao' ? 'producao' : 'homologacao')
    venda = { venda_id: String(input.venda_id), pronta: result.ready, problemas: result.issues }
    for (const issue of result.issues.filter(i => i.severity === 'error')) add('venda', 'todas', 'bloqueia', issue.message)
  }
  const bloqueia = (nota: 'nfse' | 'nfe') => pend.some(p => p.gravidade === 'bloqueia' && (p.nota === nota || p.nota === 'todas'))
  return { modo: situation.modo, pode_emitir: { nfse: !bloqueia('nfse'), nfe: !bloqueia('nfe') }, pendencias: pend,
    cadastros: { ...counts, servicos_sem_codigo: servicosSemCodigo }, venda }
}
