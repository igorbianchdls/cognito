-- Notaas pela conta do Otto: o cliente não cola chave. O servidor cria um projeto por empresa na organização do Otto,
-- envia o certificado A1 que a empresa já subiu e gera uma chave só daquele projeto (guardada em credenciais_fiscais).
-- Aqui fica o id do projeto e a impressão digital do último certificado enviado, para reenviar só quando ele mudar.
BEGIN;
ALTER TABLE erp.configuracoes_fiscais
  ADD COLUMN notaas_projeto_id text CHECK (notaas_projeto_id IS NULL OR notaas_projeto_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  ADD COLUMN notaas_certificado_impressao text CHECK (notaas_certificado_impressao IS NULL OR notaas_certificado_impressao ~ '^[A-Fa-f0-9:]{20,200}$');
GRANT UPDATE(notaas_projeto_id,notaas_certificado_impressao) ON erp.configuracoes_fiscais TO erp_runtime;
COMMENT ON COLUMN erp.configuracoes_fiscais.notaas_projeto_id IS 'Projeto da empresa na organização Notaas do Otto (NOTAAS_ORG_TOKEN).';
COMMENT ON COLUMN erp.configuracoes_fiscais.notaas_certificado_impressao IS 'Impressão digital do certificado A1 enviado ao projeto Notaas.';
COMMIT;
