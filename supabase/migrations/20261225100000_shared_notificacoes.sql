-- O sino do Otto (avisos de cada pessoa) sai do schema notas, que vai deixar de existir, e passa para o shared: serve ao
-- CRM (lembretes e alertas). Só o servidor lê e grava: a pessoa e a empresa são conferidas em
-- src/products/plataforma/server/avisos.ts.
--   * Copia os avisos que não dependem de uma página das Notas. A tabela antiga não é alterada.
--   * Para desfazer: DROP TABLE shared.notificacoes;
BEGIN;

CREATE TABLE shared.notificacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  user_id text NOT NULL,
  texto text NOT NULL DEFAULT '' CHECK (char_length(texto) <= 500),
  link text CHECK (link IS NULL OR char_length(link) <= 2000),
  chave text UNIQUE CHECK (char_length(chave) <= 300),
  lida_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notificacoes_pessoa_idx ON shared.notificacoes (workspace_id, user_id, created_at DESC);
ALTER TABLE shared.notificacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shared.notificacoes FROM PUBLIC, anon, authenticated;
GRANT ALL ON shared.notificacoes TO service_role;

DO $$ BEGIN
  IF to_regclass('notas.notificacoes') IS NOT NULL THEN
    EXECUTE 'INSERT INTO shared.notificacoes (id, workspace_id, user_id, texto, link, chave, lida_em, created_at)
      SELECT id, workspace_id, user_id, texto, link, chave, lida_em, created_at FROM notas.notificacoes WHERE pagina_id IS NULL
      ON CONFLICT DO NOTHING';
  END IF;
END $$;

COMMIT;
