-- Tokens (chaves de API) com data de validade: quem cria escolhe 7, 30, 90 dias, 1 ano ou sem validade. Depois da
-- data, a chave é recusada como se tivesse sido revogada. As chaves que já existem continuam sem validade.
BEGIN;

ALTER TABLE chaves.chaves_api ADD COLUMN expira_em timestamptz;
ALTER TABLE chaves.chaves_api ADD CONSTRAINT chaves_api_expira_depois CHECK (expira_em IS NULL OR expira_em > created_at);
GRANT SELECT (expira_em) ON chaves.chaves_api TO authenticated;

COMMIT;
