-- Configurações gerais do ERP por empresa (página Configurações, como no Conta Azul):
-- Estoque › "Verificar estoque ao criar venda" (VD-27) e Vendas › modelo do e-mail de venda e orçamento.
CREATE TABLE IF NOT EXISTS erp.configuracoes_empresa (
  empresa_id bigint PRIMARY KEY REFERENCES shared.empresas(id) ON DELETE CASCADE,
  verificar_estoque_venda boolean NOT NULL DEFAULT false,
  email_venda_assunto text NOT NULL DEFAULT '{documento} {numero} - {empresa}',
  email_venda_mensagem text NOT NULL DEFAULT E'Olá, {cliente}.\n\nSegue o resumo da {documento} {numero}, no valor de {valor}.\n\n{itens}\n\nQualquer dúvida, é só responder este e-mail.\n\n{empresa}',
  email_venda_responder_para text,
  atualizado_por bigint,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT configuracoes_email_assunto_tamanho CHECK (length(email_venda_assunto) BETWEEN 3 AND 200),
  CONSTRAINT configuracoes_email_mensagem_tamanho CHECK (length(email_venda_mensagem) BETWEEN 10 AND 4000)
);

ALTER TABLE erp.configuracoes_empresa ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS configuracoes_empresa_select ON erp.configuracoes_empresa;
CREATE POLICY configuracoes_empresa_select ON erp.configuracoes_empresa FOR SELECT TO erp_runtime USING (
  shared.has_erp_capability(empresa_id, 'erp.vendas.visualizar') OR shared.has_erp_capability(empresa_id, 'erp.estoque.visualizar')
  OR shared.has_erp_capability(empresa_id, 'erp.configuracoes.gerenciar'));
DROP POLICY IF EXISTS configuracoes_empresa_write ON erp.configuracoes_empresa;
CREATE POLICY configuracoes_empresa_write ON erp.configuracoes_empresa FOR ALL TO erp_runtime
  USING (shared.has_erp_capability(empresa_id, 'erp.configuracoes.gerenciar'))
  WITH CHECK (shared.has_erp_capability(empresa_id, 'erp.configuracoes.gerenciar'));
GRANT SELECT, INSERT, UPDATE, DELETE ON erp.configuracoes_empresa TO erp_runtime;
GRANT ALL ON erp.configuracoes_empresa TO service_role;
