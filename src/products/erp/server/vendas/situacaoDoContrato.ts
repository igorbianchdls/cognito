import { ERP_TODAY_SQL } from '../core/businessDate'

/**
 * CT-16: situação mostrada do contrato. O ativo ou pausado que passou da data final aparece como vencido: não gera mais vendas,
 * mas a situação gravada não muda sozinha, porque encerrar é uma decisão com motivo (CT-03).
 */
export const situacaoDoContratoSql = (alias: string) => `CASE WHEN ${alias}.status IN ('ativo', 'pausado') AND ${alias}.data_fim < ${ERP_TODAY_SQL} THEN 'vencido' ELSE ${alias}.status END`
