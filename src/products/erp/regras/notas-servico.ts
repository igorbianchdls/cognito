// Regras de notas de serviço (catálogo: notas-servico.md). Funções puras.
import { ok, recusa, type Resultado } from './resultado'

/**
 * NS-15: a competência da nota não pode ser futura. "Hoje" é o da empresa (GE-01, `hojeDaEmpresa`),
 * nunca a data UTC — vale para a emissão individual e para o lote.
 */
export function validarCompetencia(dados: { competencia: string; hoje: string }): Resultado {
  return dados.competencia <= dados.hoje ? ok() : recusa('NS-15', 'A competência não pode ser futura.')
}

// Subitens da LC 116 com prazo maior: processamento e hospedagem de dados, licença de software, conteúdo pela internet
// e transporte coletivo municipal (os 4 primeiros dígitos do código de tributação nacional).
const IBS_CBS_MARCO_2027 = ['0103', '0105', '0109', '1601']

/**
 * NS-35: desde quando a NFS-e do governo precisa do grupo IBS/CBS (Atos Conjuntos RFB/CGIBS 4, 7 e 27/2026), pela competência.
 * - 'obrigatorio': sem a classificação, a nota não sai.
 * - 'avisar': ainda não é obrigatório; a nota sai e o ERP avisa a data.
 * Regime normal já devia informar desde 01/10/2026, mas até 31/12/2026 o governo não recusa a falta: só avisa.
 * Simples: 01/03/2027 em qualquer serviço, a não ser que recolha IBS e CBS pelo regime regular (aí vale a data de todos).
 * MEI: só avisa. O leiaute fala em "optantes do Simples", sem citar o MEI; confirmar antes de bloquear.
 */
export function exigenciaIbsCbs(dados: { regime: string; codigoTributacao: string; competencia: string; regimeRegular?: boolean }): { exigencia: 'obrigatorio' | 'avisar'; desde: string } {
  const optante = dados.regime === 'mei' || (dados.regime.startsWith('simples') && !dados.regimeRegular)
  const desde = optante || IBS_CBS_MARCO_2027.includes(dados.codigoTributacao.slice(0, 4)) ? '2027-03-01' : '2027-01-01'
  return { exigencia: dados.regime !== 'mei' && dados.competencia >= desde ? 'obrigatorio' : 'avisar', desde }
}
