// XML do lote de guias no padrão TISS (guia de consulta e SP/SADT). Montado pela estrutura publicada da versão 4.01.00;
// ainda NÃO foi conferido com o XSD oficial nem com uma operadora: a tela avisa. O CID não vai na guia (sigilo).
import { createHash } from 'node:crypto'

const VERSAO_TISS = '4.01.00'
const CONSELHO: Record<string, string> = { CRESS: '01', COREN: '02', CRFa: '04', CREFITO: '05', CRM: '06', CRN: '07', CRO: '08', CRP: '09' }
const UF_IBGE: Record<string, string> = { RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27', SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41', SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53' }
export type GuiaTiss = { numero: number; tipo: 'consulta' | 'sp_sadt'; carteirinha: string; numero_operadora: string | null; senha: string | null; data_atendimento: string
  profissional: { nome: string; conselho: string | null; registro: string | null; uf: string | null; cbo: string | null }; retorno?: boolean; teleconsulta?: boolean; itens: { codigo_tuss: string; descricao: string; quantidade: number; valor_unitario: number }[] }
export type LoteTiss = { numero: number; tipo: 'consulta' | 'sp_sadt'; registro_ans: string; codigo_prestador: string; nome_prestador: string; cnes: string | null; guias: GuiaTiss[] }

type No = [nome: string, valor: string | No[]] | null
const v2 = (n: number) => n.toFixed(2)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// ISO-8859-1, como o padrão pede: o que não existe nela sai sem acento ou fora.
const latin = (s: string) => [...s.normalize('NFC')].map(c => (c.charCodeAt(0) <= 255 ? c : c.normalize('NFD').replace(/[^\x20-\x7e]/g, ''))).join('').replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').trim()
const texto = (n: No): string => (!n ? '' : typeof n[1] === 'string' ? latin(n[1]) : n[1].map(texto).join(''))
const xml = (n: No): string => (!n ? '' : `<ans:${n[0]}>${typeof n[1] === 'string' ? esc(latin(n[1])) : n[1].map(xml).join('')}</ans:${n[0]}>`)

/** O que falta no cadastro para o XML sair; vazio quando está completo. */
export function faltasDoLote(l: LoteTiss): string[] {
  const f = new Set<string>()
  if (!l.registro_ans) f.add('registro ANS do convênio')
  if (!l.codigo_prestador) f.add('código do prestador no convênio')
  for (const g of l.guias) {
    const p = g.profissional
    if (!p.conselho || !p.registro || !p.uf || !UF_IBGE[p.uf]) f.add(`conselho, número e UF de ${p.nome}`)
    if (!p.cbo) f.add(`CBO de ${p.nome}`)
  }
  return [...f]
}
export function xmlDoLote(l: LoteTiss, quando: { data: string; hora: string }): string {
  const prestador: No = ['codigoPrestadorNaOperadora', l.codigo_prestador], cnes = l.cnes ?? '9999999'
  const prof = (g: GuiaTiss, nome = 'nomeProfissional'): No[] => [[nome, g.profissional.nome.slice(0, 70)], ['conselhoProfissional', CONSELHO[g.profissional.conselho!] ?? '10'], ['numeroConselhoProfissional', g.profissional.registro!], ['UF', UF_IBGE[g.profissional.uf!]], ['CBOS', g.profissional.cbo!]]
  const beneficiario = (g: GuiaTiss): No => ['dadosBeneficiario', [['numeroCarteira', g.carteirinha], ['atendimentoRN', 'N']]]
  const consulta = (g: GuiaTiss): No => ['guiaConsulta', [
    ['cabecalhoConsulta', [['registroANS', l.registro_ans], ['numeroGuiaPrestador', String(g.numero)]]], g.numero_operadora ? ['numeroGuiaOperadora', g.numero_operadora] : null, beneficiario(g),
    ['contratadoExecutante', [prestador, ['CNES', cnes]]], ['profissionalExecutante', prof(g)], ['indicacaoAcidente', '9'],
    ['dadosAtendimento', [['regimeAtendimento', g.teleconsulta ? '05' : '01'], ['dataAtendimento', g.data_atendimento], ['tipoConsulta', g.retorno ? '2' : '1'], ['procedimento', [['codigoTabela', '22'], ['codigoProcedimento', g.itens[0].codigo_tuss], ['valorProcedimento', v2(g.itens[0].valor_unitario)]]]]]]]
  const sadt = (g: GuiaTiss): No => {
    const total = v2(g.itens.reduce((s, i) => s + Math.round(i.quantidade * i.valor_unitario * 100), 0) / 100)
    return ['guiaSP-SADT', [
      ['cabecalhoGuia', [['registroANS', l.registro_ans], ['numeroGuiaPrestador', String(g.numero)]]],
      g.senha || g.numero_operadora ? ['dadosAutorizacao', [g.numero_operadora ? ['numeroGuiaOperadora', g.numero_operadora] : null, ['dataAutorizacao', g.data_atendimento], g.senha ? ['senha', g.senha] : null]] : null, beneficiario(g),
      ['dadosSolicitante', [['contratadoSolicitante', [prestador]], ['nomeContratadoSolicitante', l.nome_prestador.slice(0, 70)], ['profissionalSolicitante', prof(g)]]], ['dadosSolicitacao', [['caraterAtendimento', '1']]],
      ['dadosExecutante', [['contratadoExecutante', [prestador]], ['CNES', cnes]]], ['dadosAtendimento', [['tipoAtendimento', '05'], ['indicacaoAcidente', '9'], ['regimeAtendimento', g.teleconsulta ? '05' : '01']]],
      ['procedimentosExecutados', g.itens.map((i, n): No => ['procedimentoExecutado', [['sequencialItem', String(n + 1)], ['dataExecucao', g.data_atendimento], ['procedimento', [['codigoTabela', '22'], ['codigoProcedimento', i.codigo_tuss], ['descricaoProcedimento', i.descricao.slice(0, 150)]]],
        ['quantidadeExecutada', String(i.quantidade)], ['reducaoAcrescimo', '1.00'], ['valorUnitario', v2(i.valor_unitario)], ['valorTotal', v2(Math.round(i.quantidade * i.valor_unitario * 100) / 100)]]])],
      ['valorTotal', [['valorProcedimentos', total], ['valorTotalGeral', total]]]]]
  }
  const corpo: No[] = [
    ['cabecalho', [['identificacaoTransacao', [['tipoTransacao', 'ENVIO_LOTE_GUIAS'], ['sequencialTransacao', String(l.numero)], ['dataRegistroTransacao', quando.data], ['horaRegistroTransacao', quando.hora]]],
      ['origem', [['identificacaoPrestador', [prestador]]]], ['destino', [['registroANS', l.registro_ans]]], ['Padrao', VERSAO_TISS]]],
    ['prestadorParaOperadora', [['loteGuias', [['numeroLote', String(l.numero)], ['guiasTISS', l.guias.map(g => (l.tipo === 'consulta' ? consulta(g) : sadt(g)))]]]]]]
  // O hash do epílogo é o MD5 de todos os valores, em ordem, em ISO-8859-1.
  const hash = createHash('md5').update(Buffer.from(corpo.map(texto).join(''), 'latin1')).digest('hex')
  return `<?xml version="1.0" encoding="ISO-8859-1"?>\n<ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.ans.gov.br/padroes/tiss/schemas http://www.ans.gov.br/padroes/tiss/schemas/tissV4_01_00.xsd">${corpo.map(xml).join('')}${xml(['epilogo', [['hash', hash]]])}</ans:mensagemTISS>\n`
}
