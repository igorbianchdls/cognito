// IBS e CBS (reforma tributária, LC 214/2025): tabela oficial de CST e classificação tributária (cClassTrib) e as
// alíquotas que a lei fixa para cada ano. A tabela vem da Calculadora da Receita e da IT 2025.002 do Portal da NF-e
// (ver ibsCbsClassificacoes.ts); para atualizar, gere de novo esse arquivo com a versão nova da tabela oficial.
import { IBSCBS_TABLE as data } from './ibsCbsClassificacoes'

export type IbsCbsClassification = { codigo: string; cst: string; nome: string; nfe: boolean; nfse: boolean; reducao: number }
export const IBSCBS_SOURCE = data.fonte
export const IBSCBS_CSTS: ReadonlyArray<{ cst: string; nome: string }> = data.csts
export const IBSCBS_CLASSIFICATIONS: ReadonlyArray<IbsCbsClassification> = data.classificacoes

const byCode = new Map(IBSCBS_CLASSIFICATIONS.map(item => [item.codigo, item]))
export const findIbsCbsClassification = (codigo: unknown) => byCode.get(String(codigo ?? '').trim())

/** Códigos de atividade do Simples na NF-e (campo codigoAtividadeSimples). */
export const SIMPLES_ACTIVITY_CODES = [
  { value: '01', label: '01 · Revenda ou industrialização (Anexo I/II)' },
  { value: '02', label: '02 · Demais bens, sem ICMS' },
  { value: '03', label: '03 · Industrialização na Zona Franca' },
  { value: '04', label: '04 · Demais operações na Zona Franca' },
  { value: '90', label: '90 · Não tributável' },
]

// CST em que a nota leva as alíquotas do IBS e da CBS (as demais são isenção, imunidade, monofásica ou ajuste).
export const IBSCBS_TAXED_CST = ['000', '010', '011', '200', '220', '221', '222', '510', '515', '550']

/** Começo da cobrança do IBS e da CBS, e da obrigação do Simples de informar os dois nas notas (Atos Conjuntos RFB/CGIBS 4, 7 e 27/2026). */
export const COBRANCA_IBSCBS_DESDE = '2027-03-01'

/**
 * Alíquotas do IBS e da CBS (%) na data da nota. 2026: fase de teste, CBS 0,9% e IBS 0,1% estadual (LC 214/2025, transição).
 * A cobrança foi adiada para 01/03/2027: até 28/02/2027 seguem as de teste, sem somar ao total (NT 2025.002 v1.62).
 * Depois, até 2028: IBS 0,05% estadual e 0,05% municipal. A CBS de 2027 é 10,4%; a dos anos seguintes a empresa informa.
 * A partir de 2029 a transição do IBS muda todo ano: a empresa informa as três.
 */
export function ibsCbsRates(day: string, override: { cbs?: unknown; ibsEstadual?: unknown; ibsMunicipal?: unknown } = {}) {
  const year = Number(day.slice(0, 4))
  const num = (value: unknown) => value === null || value === undefined || value === '' ? null : Number(value)
  const base = day < COBRANCA_IBSCBS_DESDE ? { cbs: 0.9, ibsEstadual: 0.1, ibsMunicipal: 0 } : year <= 2028 ? { cbs: year === 2027 ? 10.4 : null, ibsEstadual: 0.05, ibsMunicipal: 0.05 } : { cbs: null, ibsEstadual: null, ibsMunicipal: null }
  return {
    cbs: num(override.cbs) ?? base.cbs,
    ibsEstadual: num(override.ibsEstadual) ?? base.ibsEstadual,
    ibsMunicipal: num(override.ibsMunicipal) ?? base.ibsMunicipal,
  }
}
