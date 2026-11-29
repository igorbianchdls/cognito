-- CRM completo: empresas, campos personalizados, mesclar contatos, negócios com produtos e previsão, motivos de perda,
-- atividades (ligação, reunião, e-mail, visita) na agenda, distribuição de negócios em rodízio, pontuação de contatos,
-- ligação com o ERP, webhooks de saída e chaves de API com os escopos crm:leitura e crm:escrita.
-- Também: as regras de acesso do CRM passam a conferir a empresa e o papel da pessoa uma vez por consulta, não uma vez
-- por linha (mesmo resultado: editor.can_read(ws) só é verdadeiro quando ws é a empresa da sessão e a pessoa é membro).
BEGIN;

-- ---------------------------------------------------------------- regras de acesso uma vez por consulta
DO $$
DECLARE p record; q text; c text;
  rd constant text := '((workspace_id = ( SELECT editor.org() AS org)) AND ( SELECT editor.can_read(editor.org()) AS can_read))';
  wr constant text := '((workspace_id = ( SELECT editor.org() AS org)) AND ( SELECT editor.can_write(editor.org()) AS can_write))';
BEGIN
  FOR p IN SELECT schemaname, tablename, policyname, qual, with_check FROM pg_policies WHERE schemaname IN ('crm', 'crm_private') LOOP
    q := replace(replace(p.qual, 'editor.can_read(workspace_id)', rd), 'editor.can_write(workspace_id)', wr);
    c := replace(replace(p.with_check, 'editor.can_read(workspace_id)', rd), 'editor.can_write(workspace_id)', wr);
    IF q IS DISTINCT FROM p.qual OR c IS DISTINCT FROM p.with_check THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename)
        || CASE WHEN q IS NOT NULL THEN format(' USING (%s)', q) ELSE '' END
        || CASE WHEN c IS NOT NULL THEN format(' WITH CHECK (%s)', c) ELSE '' END;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- empresas (organizações dos contatos)
CREATE TABLE crm.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  document text CHECK (document IS NULL OR document ~ '^[0-9]{11}$|^[0-9]{14}$'),
  domain text CHECK (domain IS NULL OR char_length(domain) <= 200),
  phone text CHECK (phone IS NULL OR phone ~ '^\+?[0-9]{8,15}$'),
  email text CHECK (email IS NULL OR (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND char_length(email) <= 200)),
  industry text CHECK (industry IS NULL OR char_length(industry) <= 80),
  size text CHECK (size IS NULL OR size IN ('1-10', '11-50', '51-200', '201-1000', '1000+')),
  city text CHECK (city IS NULL OR char_length(city) <= 80),
  state text CHECK (state IS NULL OR char_length(state) <= 40),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 4000),
  fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fields) = 'object'),
  owner text,
  erp_cliente_id bigint,
  created_by text DEFAULT editor.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.companies (workspace_id, lower(name));
CREATE INDEX ON crm.companies (workspace_id, domain);
CREATE TRIGGER touch BEFORE UPDATE ON crm.companies FOR EACH ROW EXECUTE FUNCTION editor.touch_updated_at();

ALTER TABLE crm.contacts
  ADD COLUMN company_id uuid REFERENCES crm.companies (id) ON DELETE SET NULL,
  ADD COLUMN job_title text CHECK (job_title IS NULL OR char_length(job_title) <= 120),
  ADD COLUMN owner text,
  ADD COLUMN lifecycle text NOT NULL DEFAULT 'lead' CHECK (lifecycle IN ('lead', 'oportunidade', 'cliente', 'inativo')),
  ADD COLUMN score int NOT NULL DEFAULT 0;
CREATE INDEX ON crm.contacts (company_id);
CREATE INDEX ON crm.contacts (workspace_id, lower(email));
CREATE INDEX ON crm.contacts (workspace_id, score DESC);

-- A empresa do contato é da mesma empresa do Otto.
CREATE FUNCTION crm.company_ok(ws text, c uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c IS NULL OR EXISTS (SELECT 1 FROM crm.companies x WHERE x.id = c AND x.workspace_id = ws)
$$;
GRANT EXECUTE ON FUNCTION crm.company_ok(text, uuid) TO authenticated;
CREATE POLICY "contacts: company" ON crm.contacts AS RESTRICTIVE FOR ALL TO authenticated USING (true) WITH CHECK (crm.company_ok(workspace_id, company_id));

-- ---------------------------------------------------------------- campos personalizados
CREATE TABLE crm.field_defs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  entity text NOT NULL CHECK (entity IN ('contato', 'empresa', 'negocio')),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  type text NOT NULL CHECK (type IN ('texto', 'numero', 'moeda', 'data', 'opcao', 'multipla', 'sim_nao', 'url', 'email', 'telefone')),
  options text[] NOT NULL DEFAULT '{}' CHECK (cardinality(options) <= 50),
  required boolean NOT NULL DEFAULT false,
  position int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, entity, key)
);

-- ---------------------------------------------------------------- mesclar contatos duplicados
CREATE TABLE crm.contact_merges (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  kept_id uuid NOT NULL,
  removed_id uuid NOT NULL,
  removed jsonb NOT NULL,
  by text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.contact_merges (workspace_id, at DESC);

-- Aponta para "novo" tudo o que apontava para "antigo" (as chaves estrangeiras de uma coluna para a tabela).
CREATE FUNCTION crm.repoint(t regclass, antigo uuid, novo uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.conrelid::regclass AS tab, a.attname AS col FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = t AND cardinality(c.conkey) = 1 LOOP
    EXECUTE format('UPDATE %s SET %I = $1 WHERE %I = $2', r.tab, r.col, r.col) USING novo, antigo;
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION crm.repoint(regclass, uuid, uuid) FROM PUBLIC;

-- Junta "sai" em "fica": conversas, mensagens, canais, etiquetas, negócios, atividades, compras… passam para "fica";
-- os dados vazios de "fica" são preenchidos com os de "sai"; "sai" é guardado em contact_merges e apagado.
CREATE FUNCTION crm.merge_contacts(fica uuid, sai uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE k crm.contacts; g crm.contacts; c record;
BEGIN
  SELECT * INTO k FROM crm.contacts WHERE id = fica FOR UPDATE;
  SELECT * INTO g FROM crm.contacts WHERE id = sai FOR UPDATE;
  IF k.id IS NULL OR g.id IS NULL OR k.workspace_id <> g.workspace_id OR fica = sai THEN
    RAISE EXCEPTION 'Contatos inválidos para mesclar.' USING ERRCODE = '22023';
  END IF;
  IF NOT editor.can_write(k.workspace_id) THEN RAISE EXCEPTION 'Seu perfil só pode visualizar.' USING ERRCODE = '42501'; END IF;
  -- Os dois falaram pelo mesmo canal: a conversa de "sai" entra na de "fica".
  FOR c IN SELECT gc.id AS de, kc.id AS para FROM crm.conversations gc
      JOIN crm.conversations kc ON kc.channel_id = gc.channel_id AND kc.contact_id = fica WHERE gc.contact_id = sai LOOP
    PERFORM crm.repoint('crm.conversations'::regclass, c.de, c.para);
    UPDATE crm.conversations x SET last_message_at = greatest(x.last_message_at, y.last_message_at),
        last_inbound_at = greatest(x.last_inbound_at, y.last_inbound_at), unread = x.unread + y.unread
      FROM crm.conversations y WHERE x.id = c.para AND y.id = c.de;
    DELETE FROM crm.conversations WHERE id = c.de;
  END LOOP;
  DELETE FROM crm.contact_tags x WHERE x.contact_id = sai AND EXISTS (SELECT 1 FROM crm.contact_tags y WHERE y.contact_id = fica AND y.tag_id = x.tag_id);
  DELETE FROM crm.broadcast_recipients x WHERE x.contact_id = sai AND EXISTS (SELECT 1 FROM crm.broadcast_recipients y WHERE y.contact_id = fica AND y.broadcast_id = x.broadcast_id);
  DELETE FROM crm.optouts x WHERE x.contact_id = sai AND EXISTS (SELECT 1 FROM crm.optouts y WHERE y.contact_id = fica AND y.kind = x.kind);
  PERFORM crm.repoint('crm.contacts'::regclass, sai, fica);
  INSERT INTO crm.contact_merges (workspace_id, kept_id, removed_id, removed, by) VALUES (k.workspace_id, fica, sai, to_jsonb(g), editor.uid());
  DELETE FROM crm.contacts WHERE id = sai;
  UPDATE crm.contacts SET
    name = CASE WHEN k.name = 'Sem nome' THEN g.name ELSE k.name END,
    phone = coalesce(k.phone, g.phone), email = coalesce(k.email, g.email), avatar_url = coalesce(k.avatar_url, g.avatar_url),
    fields = g.fields || k.fields, erp_cliente_id = coalesce(k.erp_cliente_id, g.erp_cliente_id), source = coalesce(k.source, g.source),
    company_id = coalesce(k.company_id, g.company_id), job_title = coalesce(k.job_title, g.job_title), owner = coalesce(k.owner, g.owner),
    lifecycle = CASE WHEN 'cliente' IN (k.lifecycle, g.lifecycle) THEN 'cliente' WHEN 'oportunidade' IN (k.lifecycle, g.lifecycle) THEN 'oportunidade' ELSE k.lifecycle END,
    created_at = least(k.created_at, g.created_at)
  WHERE id = fica;
  RETURN fica;
END $$;
REVOKE EXECUTE ON FUNCTION crm.merge_contacts(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.merge_contacts(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------- negócios: empresa, campos, produtos, previsão, motivos
ALTER TABLE crm.deals
  ADD COLUMN company_id uuid REFERENCES crm.companies (id) ON DELETE SET NULL,
  ADD COLUMN fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fields) = 'object'),
  ADD COLUMN source text CHECK (source IS NULL OR char_length(source) <= 120),
  ADD COLUMN erp_venda_id bigint,
  ADD COLUMN erp_tipo text CHECK (erp_tipo IS NULL OR erp_tipo IN ('venda', 'orcamento'));
CREATE INDEX ON crm.deals (company_id);
CREATE INDEX ON crm.deals (workspace_id, expected_close);
CREATE POLICY "deals: company" ON crm.deals AS RESTRICTIVE FOR ALL TO authenticated USING (true) WITH CHECK (crm.company_ok(workspace_id, company_id));
GRANT INSERT (company_id, fields, source), UPDATE (company_id, fields, source) ON crm.deals TO authenticated;

ALTER TABLE crm.pipeline_stages ADD COLUMN probability int CHECK (probability IS NULL OR probability BETWEEN 0 AND 100);
UPDATE crm.pipeline_stages SET probability = CASE kind WHEN 'ganho' THEN 100 WHEN 'perdido' THEN 0 END WHERE kind <> 'aberto';

-- Distribuição: negócio novo sem responsável vai para a próxima pessoa disponível do time (rodízio).
ALTER TABLE crm.pipelines
  ADD COLUMN assign_mode text NOT NULL DEFAULT 'manual' CHECK (assign_mode IN ('manual', 'rodizio')),
  ADD COLUMN assign_team_id uuid REFERENCES crm.teams (id) ON DELETE SET NULL;
ALTER TABLE crm.team_members ADD COLUMN last_deal_at timestamptz;

CREATE FUNCTION crm.deal_assign() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p crm.pipelines; who text;
BEGIN
  IF NEW.owner IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO p FROM crm.pipelines WHERE id = NEW.pipeline_id;
  IF p.assign_mode <> 'rodizio' OR p.assign_team_id IS NULL THEN RETURN NEW; END IF;
  SELECT user_id INTO who FROM crm.team_members WHERE team_id = p.assign_team_id AND available
    ORDER BY last_deal_at NULLS FIRST, user_id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF who IS NOT NULL THEN
    NEW.owner := who;
    UPDATE crm.team_members SET last_deal_at = now() WHERE team_id = p.assign_team_id AND user_id = who;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION crm.deal_assign() FROM PUBLIC;
CREATE TRIGGER assign BEFORE INSERT ON crm.deals FOR EACH ROW EXECUTE FUNCTION crm.deal_assign();

CREATE TABLE crm.deal_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  deal_id uuid NOT NULL REFERENCES crm.deals (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  quantity numeric(14, 3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price numeric(14, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  discount numeric(5, 2) NOT NULL DEFAULT 0 CHECK (discount BETWEEN 0 AND 100),
  erp_produto_id bigint,
  erp_servico_id bigint,
  position int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (erp_produto_id IS NULL OR erp_servico_id IS NULL)
);
CREATE INDEX ON crm.deal_items (deal_id, position);
-- Com produtos, o valor do negócio é a soma dos itens.
CREATE FUNCTION crm.deal_items_total() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d uuid := coalesce(NEW.deal_id, OLD.deal_id);
BEGIN
  UPDATE crm.deals SET value = (SELECT CASE WHEN count(*) = 0 THEN crm.deals.value ELSE round(sum(quantity * unit_price * (1 - discount / 100)), 2) END
    FROM crm.deal_items WHERE deal_id = d) WHERE id = d;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION crm.deal_items_total() FROM PUBLIC;
CREATE TRIGGER total AFTER INSERT OR UPDATE OR DELETE ON crm.deal_items FOR EACH ROW EXECUTE FUNCTION crm.deal_items_total();

CREATE TABLE crm.lost_reasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  position int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON crm.lost_reasons (workspace_id, lower(name));

-- ---------------------------------------------------------------- atividades: as tarefas ganham tipo, horário e empresa
ALTER TABLE crm.tasks
  ADD COLUMN kind text NOT NULL DEFAULT 'tarefa' CHECK (kind IN ('tarefa', 'ligacao', 'reuniao', 'email', 'visita', 'mensagem')),
  ADD COLUMN ends_at timestamptz,
  ADD COLUMN company_id uuid REFERENCES crm.companies (id) ON DELETE CASCADE,
  ADD COLUMN outcome text CHECK (outcome IS NULL OR char_length(outcome) <= 2000),
  ADD COLUMN location text CHECK (location IS NULL OR char_length(location) <= 300),
  ADD CONSTRAINT tasks_ends_after CHECK (ends_at IS NULL OR due_at IS NULL OR ends_at >= due_at);
CREATE INDEX ON crm.tasks (workspace_id, due_at);
CREATE INDEX ON crm.tasks (company_id);
CREATE POLICY "tasks: company" ON crm.tasks AS RESTRICTIVE FOR ALL TO authenticated USING (true) WITH CHECK (crm.company_ok(workspace_id, company_id));

-- ---------------------------------------------------------------- pontuação de contatos (regras dos segmentos + pontos)
CREATE TABLE crm.score_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  rules jsonb NOT NULL,
  points int NOT NULL CHECK (points BETWEEN -1000 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.score_rules (workspace_id);
ALTER TABLE crm.settings ADD COLUMN scored_at timestamptz;

-- ---------------------------------------------------------------- webhooks de saída
CREATE TABLE crm.webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  url text NOT NULL CHECK (url ~ '^https://' AND char_length(url) <= 500),
  events text[] NOT NULL CHECK (cardinality(events) BETWEEN 1 AND 20),
  active boolean NOT NULL DEFAULT true,
  last_status int,
  last_error text,
  last_at timestamptz,
  created_by text DEFAULT editor.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.webhooks (workspace_id) WHERE active;
CREATE TABLE crm_private.webhook_secrets (
  webhook_id uuid PRIMARY KEY REFERENCES crm.webhooks (id) ON DELETE CASCADE,
  secret text NOT NULL
);
CREATE TABLE crm_private.outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  webhook_id uuid NOT NULL REFERENCES crm.webhooks (id) ON DELETE CASCADE,
  event text NOT NULL,
  payload jsonb NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'entregue', 'desistiu')),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE INDEX ON crm_private.outbox (next_at) WHERE status = 'pendente';
CREATE INDEX ON crm_private.outbox (webhook_id, created_at DESC);

-- Um evento entra na fila de cada webhook ativo da empresa que o assina.
CREATE FUNCTION crm.emit(ws text, ev text, dados jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO crm_private.outbox (workspace_id, webhook_id, event, payload)
  SELECT ws, w.id, ev, jsonb_build_object('evento', ev, 'empresa_id', ws, 'em', now(), 'dados', dados)
  FROM crm.webhooks w WHERE w.workspace_id = ws AND w.active AND ev = ANY (w.events)
$$;
REVOKE EXECUTE ON FUNCTION crm.emit(text, text, jsonb) FROM PUBLIC;

CREATE FUNCTION crm.emit_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE k text; ev text; r jsonb := to_jsonb(NEW) - 'fields';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM crm.webhooks w WHERE w.workspace_id = NEW.workspace_id AND w.active) THEN RETURN NULL; END IF;
  r := r || jsonb_build_object('campos', to_jsonb(NEW) -> 'fields');
  CASE TG_TABLE_NAME
    WHEN 'contacts' THEN
      IF TG_OP = 'INSERT' THEN ev := 'contato.criado';
      ELSIF (OLD.name, OLD.phone, OLD.email, OLD.fields, OLD.company_id, OLD.owner, OLD.lifecycle, OLD.job_title)
        IS DISTINCT FROM (NEW.name, NEW.phone, NEW.email, NEW.fields, NEW.company_id, NEW.owner, NEW.lifecycle, NEW.job_title) THEN ev := 'contato.alterado';
      END IF;
    WHEN 'companies' THEN ev := CASE TG_OP WHEN 'INSERT' THEN 'empresa.criada' ELSE 'empresa.alterada' END;
    WHEN 'deals' THEN
      IF TG_OP = 'INSERT' THEN ev := 'negocio.criado';
      ELSIF NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
        SELECT CASE s.kind WHEN 'ganho' THEN 'negocio.ganho' WHEN 'perdido' THEN 'negocio.perdido' ELSE 'negocio.movido' END INTO ev FROM crm.pipeline_stages s WHERE s.id = NEW.stage_id;
        SELECT r || jsonb_build_object('etapa', s.name, 'etapa_anterior', (SELECT name FROM crm.pipeline_stages WHERE id = OLD.stage_id)) INTO r FROM crm.pipeline_stages s WHERE s.id = NEW.stage_id;
      ELSIF (OLD.title, OLD.value, OLD.owner, OLD.expected_close, OLD.contact_id, OLD.company_id, OLD.fields) IS DISTINCT FROM (NEW.title, NEW.value, NEW.owner, NEW.expected_close, NEW.contact_id, NEW.company_id, NEW.fields) THEN
        ev := 'negocio.alterado';
      END IF;
    WHEN 'tasks' THEN
      IF TG_OP = 'INSERT' THEN ev := 'atividade.criada';
      ELSIF NEW.done_at IS NOT NULL AND OLD.done_at IS NULL THEN ev := 'atividade.concluida';
      END IF;
    WHEN 'conversations' THEN IF TG_OP = 'INSERT' THEN ev := 'conversa.criada'; END IF;
    WHEN 'messages' THEN
      IF TG_OP = 'INSERT' AND NEW.direction = 'entrada' THEN
        ev := 'mensagem.recebida';
        r := jsonb_build_object('id', NEW.id, 'conversa_id', NEW.conversation_id, 'tipo', NEW.kind, 'texto', NEW.body, 'em', NEW.created_at,
          'contato_id', (SELECT contact_id FROM crm.conversations WHERE id = NEW.conversation_id));
      END IF;
    ELSE NULL;
  END CASE;
  IF ev IS NOT NULL THEN PERFORM crm.emit(NEW.workspace_id, ev, r); END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION crm.emit_row() FROM PUBLIC;
CREATE TRIGGER emit AFTER INSERT OR UPDATE ON crm.contacts FOR EACH ROW EXECUTE FUNCTION crm.emit_row();
CREATE TRIGGER emit AFTER INSERT OR UPDATE ON crm.companies FOR EACH ROW EXECUTE FUNCTION crm.emit_row();
CREATE TRIGGER emit AFTER INSERT OR UPDATE ON crm.deals FOR EACH ROW EXECUTE FUNCTION crm.emit_row();
CREATE TRIGGER emit AFTER INSERT OR UPDATE ON crm.tasks FOR EACH ROW EXECUTE FUNCTION crm.emit_row();
CREATE TRIGGER emit AFTER INSERT ON crm.conversations FOR EACH ROW EXECUTE FUNCTION crm.emit_row();
CREATE TRIGGER emit AFTER INSERT ON crm.messages FOR EACH ROW EXECUTE FUNCTION crm.emit_row();

-- ---------------------------------------------------------------- acesso às tabelas novas
DO $$
DECLARE t text;
  rd constant text := '(workspace_id = (SELECT editor.org()) AND (SELECT editor.can_read(editor.org())))';
  wr constant text := '(workspace_id = (SELECT editor.org()) AND (SELECT editor.can_write(editor.org())))';
BEGIN
  FOREACH t IN ARRAY ARRAY['companies', 'field_defs', 'contact_merges', 'deal_items', 'lost_reasons', 'score_rules', 'webhooks'] LOOP
    EXECUTE format('ALTER TABLE crm.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "%s: read" ON crm.%I FOR SELECT TO authenticated USING %s', t, t, rd);
    IF t <> 'contact_merges' THEN
      EXECUTE format('CREATE POLICY "%s: insert" ON crm.%I FOR INSERT TO authenticated WITH CHECK %s', t, t, wr);
      EXECUTE format('CREATE POLICY "%s: update" ON crm.%I FOR UPDATE TO authenticated USING %s WITH CHECK %s', t, t, wr, wr);
      EXECUTE format('CREATE POLICY "%s: delete" ON crm.%I FOR DELETE TO authenticated USING %s', t, t, wr);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON crm.%I TO authenticated', t);
    ELSE
      EXECUTE format('GRANT SELECT ON crm.%I TO authenticated', t);
    END IF;
    EXECUTE format('GRANT ALL ON crm.%I TO service_role', t);
  END LOOP;
END $$;
-- Os itens só entram num negócio da mesma empresa.
CREATE POLICY "deal_items: deal" ON crm.deal_items AS RESTRICTIVE FOR ALL TO authenticated USING (true)
  WITH CHECK (EXISTS (SELECT 1 FROM crm.deals d WHERE d.id = deal_id AND d.workspace_id = deal_items.workspace_id));
REVOKE UPDATE ON crm.webhooks FROM authenticated;
GRANT UPDATE (url, events, active) ON crm.webhooks TO authenticated;
GRANT UPDATE (assign_mode, assign_team_id) ON crm.pipelines TO authenticated;
GRANT ALL ON crm_private.webhook_secrets, crm_private.outbox TO service_role;

-- ---------------------------------------------------------------- chaves de API também para o CRM
ALTER TABLE chaves.chaves_api DROP CONSTRAINT chaves_api_escopos_check;
ALTER TABLE chaves.chaves_api ADD CONSTRAINT chaves_api_escopos_check
  CHECK (escopos <@ ARRAY['analytics:leitura', 'analytics:escrita', 'erp:leitura', 'erp:escrita', 'notas:leitura', 'notas:escrita', 'crm:leitura', 'crm:escrita']::text[] AND cardinality(escopos) >= 1);

COMMIT;
