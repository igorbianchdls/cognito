-- Chaves de API por empresa: outros sistemas (e o CLI) falam com o Otto sem o login do navegador. Só o hash da chave
-- fica guardado; a chave aparece uma vez, ao criar. A chave age como quem a criou (as regras de acesso valem: se a
-- pessoa sair da empresa ou perder o perfil, a chave para de funcionar sozinha), limitada aos escopos que recebeu.
BEGIN;

-- Schema próprio: o shared é fechado para o papel authenticated de propósito.
CREATE SCHEMA chaves;
GRANT USAGE ON SCHEMA chaves TO authenticated, service_role;

CREATE TABLE chaves.chaves_api (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  nome text NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 80),
  prefixo text NOT NULL CHECK (prefixo ~ '^otto_sk_[0-9a-f]{4}$'),
  hash text NOT NULL UNIQUE CHECK (hash ~ '^[0-9a-f]{64}$'),
  criado_por text NOT NULL,
  escopos text[] NOT NULL CHECK (escopos <@ ARRAY['analytics:leitura', 'analytics:escrita']::text[] AND cardinality(escopos) >= 1),
  ultimo_uso timestamptz,
  revogada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON chaves.chaves_api (workspace_id, created_at DESC);

-- Quantos pedidos cada chave fez em cada minuto (o limite vale entre todos os servidores).
CREATE TABLE chaves.chaves_api_uso (
  chave_id uuid NOT NULL REFERENCES chaves.chaves_api (id) ON DELETE CASCADE,
  minuto timestamptz NOT NULL,
  n int NOT NULL DEFAULT 0,
  PRIMARY KEY (chave_id, minuto)
);

ALTER TABLE chaves.chaves_api ENABLE ROW LEVEL SECURITY;
ALTER TABLE chaves.chaves_api_uso ENABLE ROW LEVEL SECURITY;
-- Quem é da empresa vê as chaves (sem o hash, pelas colunas que a tela pede); quem pode alterar cria e revoga.
CREATE POLICY "chaves_api: read" ON chaves.chaves_api FOR SELECT TO authenticated
  USING (workspace_id = (SELECT editor.org()) AND (SELECT editor.can_read(editor.org())));
CREATE POLICY "chaves_api: insert" ON chaves.chaves_api FOR INSERT TO authenticated
  WITH CHECK (workspace_id = (SELECT editor.org()) AND (SELECT editor.can_write(editor.org())) AND criado_por = (SELECT editor.uid()));
CREATE POLICY "chaves_api: update" ON chaves.chaves_api FOR UPDATE TO authenticated
  USING (workspace_id = (SELECT editor.org()) AND (SELECT editor.can_write(editor.org())))
  WITH CHECK (workspace_id = (SELECT editor.org()) AND (SELECT editor.can_write(editor.org())));
GRANT SELECT (id, workspace_id, nome, prefixo, criado_por, escopos, ultimo_uso, revogada_em, created_at), INSERT, UPDATE (revogada_em, nome) ON chaves.chaves_api TO authenticated;
GRANT ALL ON chaves.chaves_api, chaves.chaves_api_uso TO service_role;

COMMIT;
