-- O padrão de estoque negativo vale na criação do produto: quem cadastra (erp.cadastros.visualizar) também lê as configurações.
DROP POLICY IF EXISTS configuracoes_empresa_select ON erp.configuracoes_empresa;
CREATE POLICY configuracoes_empresa_select ON erp.configuracoes_empresa FOR SELECT TO erp_runtime USING (
  shared.has_erp_capability(empresa_id, 'erp.vendas.visualizar') OR shared.has_erp_capability(empresa_id, 'erp.estoque.visualizar')
  OR shared.has_erp_capability(empresa_id, 'erp.cadastros.visualizar') OR shared.has_erp_capability(empresa_id, 'erp.configuracoes.gerenciar'));
