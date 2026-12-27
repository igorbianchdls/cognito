-- Avisos do CRM (lembretes de atividades, resumo do dia, problemas dos canais): uma linha por pessoa, mostrada no sino do
-- menu do Otto. Até dezembro de 2026 iam para notas.notificacoes, do produto Notas, que saiu do Otto.
--   * Só o servidor grava. Cada pessoa lê os seus, na empresa aberta, e só pode mudar `read_at`.
--   * `key` evita o mesmo aviso duas vezes.
--   * Copia os avisos do CRM que já estavam em notas.notificacoes (que fica como está). Rodar de novo não duplica.
--   * Para desfazer: DROP TABLE crm.notifications;
BEGIN;

CREATE TABLE IF NOT EXISTS crm.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  user_id text NOT NULL,
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  link text NOT NULL CHECK (link ~ '^/([^/]|$)' AND char_length(link) <= 300),
  key text NOT NULL UNIQUE CHECK (char_length(key) <= 300),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_pessoa_idx ON crm.notifications (workspace_id, user_id, created_at DESC);
ALTER TABLE crm.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications: read own" ON crm.notifications;
CREATE POLICY "notifications: read own" ON crm.notifications FOR SELECT TO authenticated
  USING (workspace_id = (SELECT acesso.org()) AND user_id = (SELECT acesso.uid()) AND (SELECT acesso.can_read(acesso.org())));
DROP POLICY IF EXISTS "notifications: mark own" ON crm.notifications;
CREATE POLICY "notifications: mark own" ON crm.notifications FOR UPDATE TO authenticated
  USING (workspace_id = (SELECT acesso.org()) AND user_id = (SELECT acesso.uid()) AND (SELECT acesso.can_read(acesso.org())))
  WITH CHECK (workspace_id = (SELECT acesso.org()) AND user_id = (SELECT acesso.uid()));
REVOKE ALL ON crm.notifications FROM PUBLIC, authenticated;
GRANT SELECT, UPDATE (read_at) ON crm.notifications TO authenticated;
GRANT ALL ON crm.notifications TO service_role;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'notas' AND table_name = 'notificacoes' AND column_name = 'link') THEN
    EXECUTE $q$
      INSERT INTO crm.notifications (workspace_id, user_id, text, link, key, read_at, created_at)
      SELECT workspace_id, user_id, texto, link, chave, lida_em, created_at FROM notas.notificacoes
      WHERE chave LIKE 'crm-%' AND link ~ '^/([^/]|$)' AND texto <> ''
      ON CONFLICT (key) DO NOTHING
    $q$;
  END IF;
END $$;

COMMIT;
