// OS-13: a ordem concluída só está faturada quando a venda dela é confirmada. Usado na lista, nos cartões e nos dashboards.
/**
 * Situação do faturamento da ordem (`alias` é a tabela erp.ordens_servico na consulta): a_faturar, em_rascunho ou faturada.
 * Nulo enquanto a ordem não foi concluída, quando não tem valor a cobrar (garantia, cortesia) e quando a venda não é visível para a pessoa.
 */
export const faturamentoDaOrdemSql = (alias: string) => `CASE WHEN ${alias}.status<>'concluida' OR ${alias}.total<=0 THEN NULL ELSE
  (SELECT CASE WHEN count(*)=0 AND coalesce(${alias}.venda_id,${alias}.venda_produtos_id) IS NOT NULL THEN NULL
      WHEN count(*) FILTER (WHERE fat.status<>'cancelada' AND fat.excluido_em IS NULL)=0 THEN 'a_faturar'
      WHEN bool_and(fat.status IN ('confirmada','faturada')) FILTER (WHERE fat.status<>'cancelada' AND fat.excluido_em IS NULL) THEN 'faturada' ELSE 'em_rascunho' END
    FROM erp.vendas fat WHERE fat.empresa_id=${alias}.empresa_id AND fat.id IN (${alias}.venda_id,${alias}.venda_produtos_id)) END`
