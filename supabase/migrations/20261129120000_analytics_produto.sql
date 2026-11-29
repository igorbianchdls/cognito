-- Analytics, o que faltava do lado PostHog: pesquisas no site, contas (B2B: a empresa-cliente de cada evento), ações
-- criadas pela barra sobre o site (seletor → evento) e o editor SQL. O SQL da pessoa roda num papel próprio que só lê
-- os eventos e as contas, com as mesmas regras de acesso (só a empresa dela), em transação só de leitura.
BEGIN;

-- ---------- contas (B2B) ----------
ALTER TABLE analytics.events ADD COLUMN group_id text CHECK (group_id IS NULL OR char_length(group_id) <= 200);
CREATE INDEX events_conta ON analytics.events (property_id, group_id, "timestamp") WHERE group_id IS NOT NULL;
DROP VIEW analytics.events_people;
CREATE VIEW analytics.events_people WITH (security_invoker = true) AS
  SELECT e.*, COALESCE(i.user_id, e.user_id, e.distinct_id) AS person
  FROM analytics.events e LEFT JOIN analytics.identities i ON i.property_id = e.property_id AND i.distinct_id = e.distinct_id;
GRANT SELECT ON analytics.events_people TO authenticated;
GRANT ALL ON analytics.events_people TO service_role;

CREATE TABLE analytics.groups (
  property_id uuid NOT NULL REFERENCES analytics.properties (id) ON DELETE CASCADE,
  workspace_id text NOT NULL,
  group_id text NOT NULL CHECK (char_length(group_id) BETWEEN 1 AND 200),
  name text,
  props jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(props) = 'object'),
  first_seen timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, group_id)
);

-- ---------- pesquisas ----------
CREATE TABLE analytics.surveys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  property_id uuid NOT NULL REFERENCES analytics.properties (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  perguntas jsonb NOT NULL CHECK (jsonb_typeof(perguntas) = 'array' AND jsonb_array_length(perguntas) BETWEEN 1 AND 5),
  alvo jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(alvo) = 'object'),  -- páginas, atraso, % de quem vê, só identificados
  ativo boolean NOT NULL DEFAULT false,
  created_by text DEFAULT editor.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON analytics.surveys (property_id);

-- ---------- ações (barra sobre o site: clicar num elemento vira um evento com nome) ----------
CREATE TABLE analytics.actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  property_id uuid NOT NULL REFERENCES analytics.properties (id) ON DELETE CASCADE,
  evento text NOT NULL CHECK (evento ~ '^[A-Za-z0-9_.:\- ]{1,120}$'),
  seletor text NOT NULL CHECK (char_length(seletor) BETWEEN 1 AND 300),
  pagina text CHECK (pagina IS NULL OR char_length(pagina) <= 500),
  texto text CHECK (texto IS NULL OR char_length(texto) <= 120),
  created_by text DEFAULT editor.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, seletor, pagina)
);

DO $$
DECLARE t text;
BEGIN
  ALTER TABLE analytics.groups ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "groups: read" ON analytics.groups FOR SELECT TO authenticated USING (editor.can_read(workspace_id));
  FOREACH t IN ARRAY ARRAY['surveys', 'actions'] LOOP
    EXECUTE format('ALTER TABLE analytics.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "%s: read" ON analytics.%I FOR SELECT TO authenticated USING (editor.can_read(workspace_id))', t, t);
    EXECUTE format('CREATE TRIGGER touch BEFORE UPDATE ON analytics.%I FOR EACH ROW EXECUTE FUNCTION editor.touch_updated_at()', t);
    EXECUTE format('CREATE POLICY "%1$s: insert" ON analytics.%1$I FOR INSERT TO authenticated WITH CHECK (editor.can_write(workspace_id)
      AND EXISTS (SELECT 1 FROM analytics.properties p WHERE p.id = property_id AND p.workspace_id = %1$I.workspace_id))', t);
    EXECUTE format('CREATE POLICY "%1$s: update" ON analytics.%1$I FOR UPDATE TO authenticated USING (editor.can_write(workspace_id))
      WITH CHECK (editor.can_write(workspace_id) AND EXISTS (SELECT 1 FROM analytics.properties p WHERE p.id = property_id AND p.workspace_id = %1$I.workspace_id))', t);
    EXECUTE format('CREATE POLICY "%1$s: delete" ON analytics.%1$I FOR DELETE TO authenticated USING (editor.can_write(workspace_id))', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.surveys, analytics.actions TO authenticated;
GRANT SELECT ON analytics.groups TO authenticated;
GRANT ALL ON analytics.groups, analytics.surveys, analytics.actions TO service_role;

-- ---------- editor SQL: um papel que só lê eventos, pessoas e contas ----------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'analytics_sql') THEN CREATE ROLE analytics_sql NOLOGIN; END IF;
END $$;
-- SET ROLE confere o usuário da conexão (postgres, o do servidor do Otto), não o papel atual; "authenticated" é reservado
-- no Supabase. Então só o servidor desce para este papel, depois de pôr o usuário e a empresa da pessoa.
GRANT analytics_sql TO postgres;
GRANT USAGE ON SCHEMA analytics, editor TO analytics_sql;
GRANT EXECUTE ON FUNCTION editor.can_read(text), editor.member_role(text), editor.uid(), editor.org() TO analytics_sql;
GRANT SELECT ON analytics.events, analytics.identities, analytics.events_people, analytics.groups TO analytics_sql;
CREATE POLICY "events: sql" ON analytics.events FOR SELECT TO analytics_sql USING (editor.can_read(workspace_id));
CREATE POLICY "identities: sql" ON analytics.identities FOR SELECT TO analytics_sql USING (editor.can_read(workspace_id));
CREATE POLICY "groups: sql" ON analytics.groups FOR SELECT TO analytics_sql USING (editor.can_read(workspace_id));

COMMIT;
