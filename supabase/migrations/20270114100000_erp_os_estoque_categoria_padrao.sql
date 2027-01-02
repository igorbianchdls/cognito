-- OS-05: as peças da ordem de serviço passam a ser reservadas na aprovação e a sair do estoque na conclusão.
-- A reserva ganha uma segunda origem: antes era só a venda, agora pode ser a OS (nunca as duas).
-- VD-66: categoria de receita padrão da empresa, uma para vendas de produtos e outra para as de serviços.
-- Só acrescenta: as reservas das vendas continuam iguais e o código anterior segue funcionando.
-- Para desfazer: cancele as reservas de OS e remova as colunas, os índices e as restrições criadas aqui; depois volte o NOT NULL.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE erp.reservas_estoque
  ADD COLUMN ordem_servico_id bigint,
  ADD COLUMN ordem_servico_item_id bigint,
  ALTER COLUMN venda_id DROP NOT NULL,
  ALTER COLUMN venda_item_id DROP NOT NULL,
  ADD CONSTRAINT reservas_estoque_origem_chk CHECK (
    (venda_id IS NOT NULL AND venda_item_id IS NOT NULL AND ordem_servico_id IS NULL AND ordem_servico_item_id IS NULL)
    OR (venda_id IS NULL AND venda_item_id IS NULL AND ordem_servico_id IS NOT NULL AND ordem_servico_item_id IS NOT NULL)),
  ADD CONSTRAINT reservas_estoque_ordem_fk FOREIGN KEY (empresa_id, ordem_servico_id) REFERENCES erp.ordens_servico(empresa_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT reservas_estoque_ordem_item_fk FOREIGN KEY (empresa_id, ordem_servico_item_id) REFERENCES erp.ordens_servico_itens(empresa_id, id) ON DELETE RESTRICT;
CREATE INDEX reservas_estoque_ordem_idx ON erp.reservas_estoque (empresa_id, ordem_servico_id) WHERE ordem_servico_id IS NOT NULL;
-- Uma linha da OS tem no máximo uma reserva valendo por produto; as liberadas ficam no histórico.
CREATE UNIQUE INDEX reservas_estoque_ordem_item_ativa ON erp.reservas_estoque (empresa_id, ordem_servico_item_id, produto_id)
  WHERE ordem_servico_item_id IS NOT NULL AND status IN ('ativa', 'atendida');

ALTER TABLE erp.configuracoes_empresa
  ADD COLUMN categoria_venda_produto_id bigint,
  ADD COLUMN categoria_venda_servico_id bigint,
  ADD CONSTRAINT configuracoes_categoria_produto_fk FOREIGN KEY (empresa_id, categoria_venda_produto_id) REFERENCES erp.categorias(empresa_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT configuracoes_categoria_servico_fk FOREIGN KEY (empresa_id, categoria_venda_servico_id) REFERENCES erp.categorias(empresa_id, id) ON DELETE RESTRICT;
COMMIT;
