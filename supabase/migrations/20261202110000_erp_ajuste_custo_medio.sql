-- Ajuste de custo médio: corrige o custo do saldo sem mexer na quantidade. Fica registrado no histórico de
-- movimentações como tipo 'ajuste_custo' com quantidade zero (o custo novo vai em custo_unitario/custo_medio_apos).
ALTER TABLE erp.movimentacoes_estoque DROP CONSTRAINT IF EXISTS movimentacoes_estoque_tipo_chk;
ALTER TABLE erp.movimentacoes_estoque ADD CONSTRAINT movimentacoes_estoque_tipo_chk CHECK (tipo = ANY (ARRAY[
  'entrada', 'saida', 'ajuste_entrada', 'ajuste_saida', 'transferencia_entrada', 'transferencia_saida', 'estorno', 'ajuste_custo']));
ALTER TABLE erp.movimentacoes_estoque DROP CONSTRAINT IF EXISTS movimentacoes_estoque_quantidade_chk;
ALTER TABLE erp.movimentacoes_estoque ADD CONSTRAINT movimentacoes_estoque_quantidade_chk CHECK (
  (quantidade <> 0 OR tipo = 'ajuste_custo') AND custo_unitario >= 0 AND custo_medio_apos >= 0);
