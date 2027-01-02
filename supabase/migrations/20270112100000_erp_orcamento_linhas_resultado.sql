-- CO-33: o orçamento anual passa a guardar também o que a DRE por competência mostra sem categoria financeira:
-- devoluções de vendas, custo das mercadorias vendidas (CMV) e juros, multas e descontos das baixas.
-- Só acrescenta: as linhas por categoria continuam iguais e o código anterior segue funcionando.
ALTER TABLE erp.orcamentos_financeiros_linhas ADD COLUMN linha text;
ALTER TABLE erp.orcamentos_financeiros_linhas ALTER COLUMN categoria_id DROP NOT NULL;
ALTER TABLE erp.orcamentos_financeiros_linhas
  ADD CONSTRAINT orcamentos_linhas_linha_valida CHECK (linha IN ('devolucoes', 'cmv', 'encargos_receber', 'encargos_pagar')),
  ADD CONSTRAINT orcamentos_linhas_categoria_ou_linha CHECK ((categoria_id IS NULL) <> (linha IS NULL));
-- Nas linhas sem categoria o mês pode ficar negativo (ex.: mais desconto do que juros recebidos).
ALTER TABLE erp.orcamentos_financeiros_linhas DROP CONSTRAINT orcamentos_financeiros_linhas_valor_check;
ALTER TABLE erp.orcamentos_financeiros_linhas ADD CONSTRAINT orcamentos_financeiros_linhas_valor_check CHECK (valor >= 0 OR linha IS NOT NULL);
CREATE UNIQUE INDEX orcamentos_linhas_sem_categoria_unico ON erp.orcamentos_financeiros_linhas (orcamento_id, linha, coalesce(centro_custo_id, 0), mes) WHERE linha IS NOT NULL;
