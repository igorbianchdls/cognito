-- CRM, pacote de vendas: regra da empresa calculada uma vez por consulta; visões salvas; regras automáticas de vendas;
-- lembretes de atividades; formulários de captura; visibilidade por responsável; metas de vendas.
BEGIN;

-- ---------------------------------------------------------------- empresa do contato/negócio/atividade: uma vez por consulta
-- (crm.company_ok rodava uma consulta por linha; 50 mil contatos num recálculo de pontuação levavam 12 s.)
DROP POLICY "contacts: company" ON crm.contacts;
DROP POLICY "deals: company" ON crm.deals;
DROP POLICY "tasks: company" ON crm.tasks;
CREATE POLICY "contacts: company" ON crm.contacts AS RESTRICTIVE FOR ALL TO authenticated USING (true)
  WITH CHECK (company_id IS NULL OR company_id IN (SELECT id FROM crm.companies WHERE workspace_id = (SELECT editor.org())));
CREATE POLICY "deals: company" ON crm.deals AS RESTRICTIVE FOR ALL TO authenticated USING (true)
  WITH CHECK (company_id IS NULL OR company_id IN (SELECT id FROM crm.companies WHERE workspace_id = (SELECT editor.org())));
CREATE POLICY "tasks: company" ON crm.tasks AS RESTRICTIVE FOR ALL TO authenticated USING (true)
  WITH CHECK (company_id IS NULL OR company_id IN (SELECT id FROM crm.companies WHERE workspace_id = (SELECT editor.org())));

-- ---------------------------------------------------------------- funil: negócio parado; visões salvas das listas
ALTER TABLE crm.pipelines ADD COLUMN rot_days int NOT NULL DEFAULT 14 CHECK (rot_days BETWEEN 1 AND 365);
GRANT UPDATE (rot_days) ON crm.pipelines TO authenticated;
CREATE TABLE crm.views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  user_id text NOT NULL DEFAULT editor.uid(),
  entity text NOT NULL CHECK (entity IN ('contatos', 'negocios')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  filters jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(filters) = 'object'),
  shared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.views (workspace_id, entity);
ALTER TABLE crm.views ENABLE ROW LEVEL SECURITY;
CREATE POLICY "views: read" ON crm.views FOR SELECT TO authenticated USING (workspace_id = (SELECT editor.org()) AND (SELECT editor.can_read(editor.org())) AND (shared OR user_id = (SELECT editor.uid())));
CREATE POLICY "views: write" ON crm.views FOR ALL TO authenticated USING (workspace_id = (SELECT editor.org()) AND user_id = (SELECT editor.uid()) AND (SELECT editor.can_read(editor.org())))
  WITH CHECK (workspace_id = (SELECT editor.org()) AND user_id = (SELECT editor.uid()) AND (SELECT editor.can_read(editor.org())));
GRANT SELECT, INSERT, UPDATE, DELETE ON crm.views TO authenticated;
GRANT ALL ON crm.views TO service_role;

-- ---------------------------------------------------------------- regras automáticas de vendas
CREATE TABLE crm.deal_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  trigger text NOT NULL CHECK (trigger IN ('criado', 'entrou_etapa', 'ganho', 'perdido', 'parado')),
  pipeline_id uuid REFERENCES crm.pipelines (id) ON DELETE CASCADE,
  stage_id uuid REFERENCES crm.pipeline_stages (id) ON DELETE CASCADE,
  days int CHECK (days IS NULL OR days BETWEEN 1 AND 365),
  actions jsonb NOT NULL CHECK (jsonb_typeof(actions) = 'array' AND jsonb_array_length(actions) BETWEEN 1 AND 10),
  created_by text DEFAULT editor.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (trigger <> 'entrou_etapa' OR stage_id IS NOT NULL),
  CHECK (trigger <> 'parado' OR days IS NOT NULL)
);
CREATE INDEX ON crm.deal_rules (workspace_id) WHERE active;
CREATE TABLE crm.rule_runs (
  rule_id uuid NOT NULL REFERENCES crm.deal_rules (id) ON DELETE CASCADE,
  deal_id uuid NOT NULL REFERENCES crm.deals (id) ON DELETE CASCADE,
  key text NOT NULL,
  workspace_id text NOT NULL,
  ran_at timestamptz NOT NULL DEFAULT now(),
  result text,
  PRIMARY KEY (rule_id, deal_id, key)
);
CREATE INDEX ON crm.rule_runs (workspace_id, ran_at DESC);
CREATE INDEX ON crm.deal_events (at);

-- ---------------------------------------------------------------- lembretes de atividades
ALTER TABLE crm.tasks ADD COLUMN reminded_at timestamptz;
CREATE INDEX ON crm.tasks (due_at) WHERE done_at IS NULL AND reminded_at IS NULL;
CREATE TABLE crm_private.digests (
  workspace_id text NOT NULL,
  user_id text NOT NULL,
  day date NOT NULL,
  PRIMARY KEY (workspace_id, user_id, day)
);
ALTER TABLE crm.settings ADD COLUMN reminder_minutes int NOT NULL DEFAULT 15 CHECK (reminder_minutes BETWEEN 0 AND 1440),
  ADD COLUMN daily_digest boolean NOT NULL DEFAULT true,
  ADD COLUMN visibility text NOT NULL DEFAULT 'todos' CHECK (visibility IN ('todos', 'proprios'));
GRANT UPDATE (reminder_minutes, daily_digest, visibility) ON crm.settings TO authenticated;
-- O sino do Otto (notas.notificacoes) também leva avisos do CRM, com o link para abrir.
DO $$ BEGIN
  IF to_regclass('notas.notificacoes') IS NOT NULL THEN
    ALTER TABLE notas.notificacoes ADD COLUMN IF NOT EXISTS link text CHECK (link IS NULL OR (link ~ '^/' AND char_length(link) <= 300));
  END IF;
END $$;

-- ---------------------------------------------------------------- formulários de captura
CREATE TABLE crm.forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  title text CHECK (title IS NULL OR char_length(title) <= 120),
  fields jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(fields) = 'array'),
  pipeline_id uuid REFERENCES crm.pipelines (id) ON DELETE SET NULL,
  stage_id uuid REFERENCES crm.pipeline_stages (id) ON DELETE SET NULL,
  tag text CHECK (tag IS NULL OR char_length(tag) <= 40),
  flow_id uuid REFERENCES crm.flows (id) ON DELETE SET NULL,
  success_message text CHECK (success_message IS NULL OR char_length(success_message) <= 300),
  active boolean NOT NULL DEFAULT true,
  submissions int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.forms (workspace_id);

-- ---------------------------------------------------------------- metas de vendas
CREATE TABLE crm.goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  user_id text,
  value numeric(14, 2) NOT NULL CHECK (value >= 0),
  UNIQUE NULLS NOT DISTINCT (workspace_id, month, user_id)
);

DO $$
DECLARE t text;
  rd constant text := '(workspace_id = (SELECT editor.org()) AND (SELECT editor.can_read(editor.org())))';
  wr constant text := '(workspace_id = (SELECT editor.org()) AND (SELECT editor.can_write(editor.org())))';
BEGIN
  FOREACH t IN ARRAY ARRAY['deal_rules', 'rule_runs', 'forms', 'goals'] LOOP
    EXECUTE format('ALTER TABLE crm.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "%s: read" ON crm.%I FOR SELECT TO authenticated USING %s', t, t, rd);
    IF t <> 'rule_runs' THEN
      EXECUTE format('CREATE POLICY "%s: write" ON crm.%I FOR ALL TO authenticated USING %s WITH CHECK %s', t, t, wr, wr);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON crm.%I TO authenticated', t);
    ELSE
      EXECUTE format('GRANT SELECT ON crm.%I TO authenticated', t);
    END IF;
    EXECUTE format('GRANT ALL ON crm.%I TO service_role', t);
  END LOOP;
END $$;
REVOKE UPDATE ON crm.forms FROM authenticated;
GRANT UPDATE (name, title, fields, pipeline_id, stage_id, tag, flow_id, success_message, active) ON crm.forms TO authenticated;
GRANT ALL ON crm_private.digests TO service_role;

-- ---------------------------------------------------------------- visibilidade: cada vendedor vê os seus negócios e atividades
-- Com "proprios", quem é membro ou visualizador vê os negócios e atividades em que é responsável e os sem responsável;
-- donos e administradores veem tudo. Calculado uma vez por consulta.
CREATE FUNCTION crm.ve_tudo() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT s.visibility FROM crm.settings s WHERE s.workspace_id = editor.org()), 'todos') = 'todos'
    OR editor.member_role(editor.org()) IN ('owner', 'admin')
$$;
REVOKE ALL ON FUNCTION crm.ve_tudo() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.ve_tudo() TO authenticated, service_role;
CREATE POLICY "deals: visibilidade" ON crm.deals AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT crm.ve_tudo()) OR owner IS NULL OR owner = (SELECT editor.uid()));
CREATE POLICY "tasks: visibilidade" ON crm.tasks AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT crm.ve_tudo()) OR assignee IS NULL OR assignee = (SELECT editor.uid()));

COMMIT;
