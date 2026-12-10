-- Caixa de entrada nova: pastas pessoais de conversas, número da conversa e prioridade.
--   * folders / folder_conversations: pastas que cada atendente cria e onde põe conversas (uma conversa pode estar em
--     várias). Só o dono vê e mexe, dentro da empresa da sessão; visualizador também tem pastas (não muda a conversa).
--   * conversations.number: número da conversa na empresa (#1, #2…), dado pelo banco num contador por empresa (não
--     repete com mensagens chegando ao mesmo tempo). Pode ter buracos: um INSERT que perde a corrida gasta um número.
--   * conversations.priority: nenhuma, baixa, média, alta ou urgente; o navegador muda como muda situação e responsável.
BEGIN;

-- ---------------------------------------------------------------- pastas

CREATE TABLE crm.folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  user_id text NOT NULL DEFAULT acesso.uid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  color text NOT NULL DEFAULT '#8e8e93' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  position int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.folders (workspace_id, user_id, position);

CREATE TABLE crm.folder_conversations (
  folder_id uuid NOT NULL REFERENCES crm.folders (id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES crm.conversations (id) ON DELETE CASCADE,
  workspace_id text NOT NULL,
  user_id text NOT NULL DEFAULT acesso.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (folder_id, conversation_id)
);
CREATE INDEX ON crm.folder_conversations (conversation_id);
CREATE INDEX ON crm.folder_conversations (workspace_id, user_id);

ALTER TABLE crm.folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.folder_conversations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "folders: own" ON crm.folders FOR ALL TO authenticated
  USING (workspace_id = (SELECT acesso.org()) AND user_id = (SELECT acesso.uid()) AND (SELECT acesso.can_read(acesso.org())))
  WITH CHECK (workspace_id = (SELECT acesso.org()) AND user_id = (SELECT acesso.uid()) AND (SELECT acesso.can_read(acesso.org())));
-- A ligação só vale entre uma pasta da pessoa e uma conversa que ela enxerga, na mesma empresa.
CREATE POLICY "folder_conversations: own" ON crm.folder_conversations FOR ALL TO authenticated
  USING (workspace_id = (SELECT acesso.org()) AND user_id = (SELECT acesso.uid()) AND (SELECT acesso.can_read(acesso.org())))
  WITH CHECK (workspace_id = (SELECT acesso.org()) AND user_id = (SELECT acesso.uid()) AND (SELECT acesso.can_read(acesso.org()))
    AND EXISTS (SELECT 1 FROM crm.folders f WHERE f.id = folder_id AND f.workspace_id = folder_conversations.workspace_id AND f.user_id = folder_conversations.user_id)
    AND EXISTS (SELECT 1 FROM crm.conversations c WHERE c.id = conversation_id AND c.workspace_id = folder_conversations.workspace_id));
GRANT SELECT, INSERT, DELETE ON crm.folders, crm.folder_conversations TO authenticated;
GRANT UPDATE (name, color, position) ON crm.folders TO authenticated;
GRANT ALL ON crm.folders, crm.folder_conversations TO service_role;

-- ---------------------------------------------------------------- número da conversa

CREATE TABLE crm_private.conversation_numbers (
  workspace_id text PRIMARY KEY,
  last bigint NOT NULL
);
GRANT ALL ON crm_private.conversation_numbers TO service_role;

ALTER TABLE crm.conversations ADD COLUMN number bigint;
WITH n AS (SELECT id, row_number() OVER (PARTITION BY workspace_id ORDER BY created_at, id) AS k FROM crm.conversations)
UPDATE crm.conversations c SET number = n.k FROM n WHERE n.id = c.id;
INSERT INTO crm_private.conversation_numbers (workspace_id, last)
  SELECT workspace_id, max(number) FROM crm.conversations GROUP BY workspace_id;

CREATE FUNCTION crm.conversation_number() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO crm_private.conversation_numbers AS c (workspace_id, last) VALUES (NEW.workspace_id, 1)
    ON CONFLICT (workspace_id) DO UPDATE SET last = c.last + 1
    RETURNING last INTO NEW.number;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION crm.conversation_number() FROM PUBLIC;
CREATE TRIGGER set_number BEFORE INSERT ON crm.conversations FOR EACH ROW EXECUTE FUNCTION crm.conversation_number();
ALTER TABLE crm.conversations ALTER COLUMN number SET NOT NULL;
ALTER TABLE crm.conversations ADD CONSTRAINT conversations_workspace_number_key UNIQUE (workspace_id, number);

-- ---------------------------------------------------------------- prioridade

CREATE TYPE crm.conversation_priority AS ENUM ('nenhuma', 'baixa', 'media', 'alta', 'urgente');
ALTER TABLE crm.conversations ADD COLUMN priority crm.conversation_priority NOT NULL DEFAULT 'nenhuma';
CREATE INDEX ON crm.conversations (workspace_id, priority) WHERE status <> 'fechada';
GRANT UPDATE (priority) ON crm.conversations TO authenticated;

COMMIT;
