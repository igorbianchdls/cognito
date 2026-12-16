-- Quanto a IA (Claude, ChatGPT e chaves de API) pede confirmação antes de gravar no ERP.
-- confirmacoes_usuario: a escolha de cada pessoa, por empresa (nível geral e exceções por área).
-- confirmacoes_empresa: o mínimo da empresa, definido por dono ou administrador; ninguém fica abaixo dele.
CREATE TABLE IF NOT EXISTS plugin.confirmacoes_usuario (
  empresa_id bigint NOT NULL,
  user_id bigint NOT NULL,
  nivel text NOT NULL DEFAULT 'equilibrado' CHECK (nivel IN ('cuidadoso','equilibrado','direto')),
  areas jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(areas) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, user_id)
);
CREATE TABLE IF NOT EXISTS plugin.confirmacoes_empresa (
  empresa_id bigint PRIMARY KEY,
  piso jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(piso) = 'object'),
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE plugin.confirmacoes_usuario ENABLE ROW LEVEL SECURITY;
ALTER TABLE plugin.confirmacoes_empresa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON plugin.confirmacoes_usuario, plugin.confirmacoes_empresa FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON plugin.confirmacoes_usuario, plugin.confirmacoes_empresa TO service_role;
