-- Marketing → Automações (dezembro de 2026): o motor de automações do CRM vira multicanal (e-mail, SMS, WhatsApp,
-- Instagram), com gatilhos novos, consentimento por canal, registro de cada envio (aberturas, cliques, devoluções),
-- modelos de e-mail em blocos, domínio de envio e limites por pessoa e horário. Tudo continua no schema crm, sobre os
-- mesmos contatos, etiquetas e segmentos (nada duplicado). Leitura por quem é da empresa; escrita pelo servidor, que
-- confere o perfil (acesso.can_write) antes, ou pelo navegador onde a regra de acesso já confere.

-- Gatilhos novos (os valores novos só são usados depois desta migração).
ALTER TYPE crm.trigger_kind ADD VALUE IF NOT EXISTS 'segmento';
ALTER TYPE crm.trigger_kind ADD VALUE IF NOT EXISTS 'etiqueta';
ALTER TYPE crm.trigger_kind ADD VALUE IF NOT EXISTS 'formulario';
ALTER TYPE crm.trigger_kind ADD VALUE IF NOT EXISTS 'data';
ALTER TYPE crm.trigger_kind ADD VALUE IF NOT EXISTS 'erp_compra';
ALTER TYPE crm.trigger_kind ADD VALUE IF NOT EXISTS 'cliente_novo';
ALTER TYPE crm.trigger_kind ADD VALUE IF NOT EXISTS 'lead_anuncio';
ALTER TYPE crm.trigger_kind ADD VALUE IF NOT EXISTS 'manual';
-- Canais de consentimento e de disparo.
ALTER TYPE crm.broadcast_kind ADD VALUE IF NOT EXISTS 'sms';
ALTER TYPE crm.broadcast_kind ADD VALUE IF NOT EXISTS 'instagram';

-- Regras de envio da empresa: quantas mensagens de marketing uma pessoa recebe por dia e em que horário.
CREATE TABLE crm.marketing_settings (
  workspace_id text PRIMARY KEY,
  daily_limit int NOT NULL DEFAULT 3 CHECK (daily_limit BETWEEN 1 AND 20),
  send_from time NOT NULL DEFAULT '08:00',
  send_until time NOT NULL DEFAULT '21:00',
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo' CHECK (char_length(timezone) <= 60),
  sms_sender text CHECK (sms_sender IS NULL OR char_length(sms_sender) <= 30),
  -- Anúncios: limite de gasto por dia da empresa (reais) e quem vê custos.
  ads_daily_cap numeric(12,2) NOT NULL DEFAULT 200 CHECK (ads_daily_cap >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (send_from < send_until)
);
CREATE TRIGGER touch BEFORE UPDATE ON crm.marketing_settings FOR EACH ROW EXECUTE FUNCTION acesso.touch_updated_at();

-- Marca e domínio do e-mail.
ALTER TABLE crm.email_settings
  ADD COLUMN logo_url text CHECK (logo_url IS NULL OR (logo_url ~ '^https://' AND char_length(logo_url) <= 500)),
  ADD COLUMN brand_color text CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9a-fA-F]{6}$'),
  ADD COLUMN domain text CHECK (domain IS NULL OR (domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$' AND char_length(domain) <= 200)),
  ADD COLUMN domain_status jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN domain_checked_at timestamptz,
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN suspended_reason text CHECK (suspended_reason IS NULL OR char_length(suspended_reason) <= 300);

-- Modelos de e-mail em blocos (título, texto, botão, imagem, divisor, espaço).
CREATE TABLE crm.email_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  subject text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),
  preheader text CHECK (preheader IS NULL OR char_length(preheader) <= 200),
  blocks jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(blocks) = 'array' AND jsonb_array_length(blocks) <= 60),
  created_by text DEFAULT acesso.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.email_templates (workspace_id, updated_at DESC);
CREATE TRIGGER touch BEFORE UPDATE ON crm.email_templates FOR EACH ROW EXECUTE FUNCTION acesso.touch_updated_at();

-- Campanhas de e-mail e SMS usam os disparos: modelo de e-mail, assunto B (teste A/B) e texto do SMS.
ALTER TABLE crm.broadcasts
  ADD COLUMN email_template_id uuid REFERENCES crm.email_templates (id) ON DELETE SET NULL,
  ADD COLUMN subject_b text CHECK (subject_b IS NULL OR char_length(subject_b) <= 200),
  ADD COLUMN confirmed_by text,
  ADD COLUMN confirmed_at timestamptz;
ALTER TABLE crm.broadcast_recipients ADD COLUMN variant text CHECK (variant IS NULL OR variant IN ('a', 'b'));

-- Cada mensagem de marketing enviada (por jornada ou campanha), com o que aconteceu depois.
CREATE TABLE crm.marketing_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  contact_id uuid REFERENCES crm.contacts (id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp', 'instagram')),
  flow_id uuid REFERENCES crm.flows (id) ON DELETE SET NULL,
  run_id uuid REFERENCES crm.flow_runs (id) ON DELETE SET NULL,
  node_id text,
  broadcast_id uuid REFERENCES crm.broadcasts (id) ON DELETE SET NULL,
  variant text CHECK (variant IS NULL OR variant IN ('a', 'b')),
  subject text CHECK (subject IS NULL OR char_length(subject) <= 200),
  status text NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado', 'entregue', 'lido', 'falhou', 'ignorado', 'devolvido')),
  error text CHECK (error IS NULL OR char_length(error) <= 300),
  external_id text,
  message_id uuid,
  sent_at timestamptz NOT NULL DEFAULT now(),
  opened_at timestamptz,
  clicked_at timestamptz,
  clicks int NOT NULL DEFAULT 0,
  bounced_at timestamptz,
  complained_at timestamptz,
  unsubscribed_at timestamptz
);
CREATE INDEX ON crm.marketing_sends (workspace_id, sent_at DESC);
CREATE INDEX ON crm.marketing_sends (contact_id, sent_at DESC);
CREATE INDEX ON crm.marketing_sends (flow_id, node_id) WHERE flow_id IS NOT NULL;
CREATE INDEX ON crm.marketing_sends (broadcast_id) WHERE broadcast_id IS NOT NULL;
CREATE INDEX ON crm.marketing_sends (external_id) WHERE external_id IS NOT NULL;

-- Histórico do consentimento (quem saiu ou voltou, por qual canal e de onde veio o pedido).
CREATE TABLE crm.consent_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  contact_id uuid NOT NULL REFERENCES crm.contacts (id) ON DELETE CASCADE,
  channel crm.broadcast_kind NOT NULL,
  action text NOT NULL CHECK (action IN ('saiu', 'voltou')),
  source text NOT NULL CHECK (char_length(source) <= 120),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON crm.consent_events (contact_id, created_at DESC);
CREATE INDEX ON crm.consent_events (workspace_id, created_at DESC);

-- Fila de acontecimentos que podem iniciar jornadas (etiqueta, formulário, cliente novo, venda do ERP, lead de anúncio).
-- O relógio (tick) consome em lotes.
CREATE TABLE crm.automation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('etiqueta', 'formulario', 'cliente_novo', 'erp_compra', 'lead_anuncio', 'carrinho_abandonado')),
  contact_id uuid NOT NULL REFERENCES crm.contacts (id) ON DELETE CASCADE,
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX ON crm.automation_events (created_at) WHERE processed_at IS NULL;

-- Quem já entrou por um gatilho (segmento, data): evita repetir. A chave diferencia (ex.: o ano do aniversário).
CREATE TABLE crm.trigger_entries (
  trigger_id uuid NOT NULL REFERENCES crm.triggers (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES crm.contacts (id) ON DELETE CASCADE,
  key text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trigger_id, contact_id, key)
);

-- Até onde o relógio já olhou as vendas do ERP de cada empresa.
CREATE TABLE crm.erp_cursor (
  workspace_id text PRIMARY KEY,
  last_seen timestamptz NOT NULL DEFAULT now()
);

-- Etiqueta colocada e contato novo viram acontecimentos da fila (para os gatilhos "Etiqueta" e "Cliente novo").
CREATE FUNCTION crm.enqueue_tag_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM crm.triggers t WHERE t.workspace_id = NEW.workspace_id AND t.active AND t.kind::text = 'etiqueta') THEN
    INSERT INTO crm.automation_events (workspace_id, kind, contact_id, data) VALUES (NEW.workspace_id, 'etiqueta', NEW.contact_id, jsonb_build_object('tag_id', NEW.tag_id));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER enqueue_tag_event AFTER INSERT ON crm.contact_tags FOR EACH ROW EXECUTE FUNCTION crm.enqueue_tag_event();

CREATE FUNCTION crm.enqueue_contact_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM crm.triggers t WHERE t.workspace_id = NEW.workspace_id AND t.active AND t.kind::text = 'cliente_novo') THEN
    INSERT INTO crm.automation_events (workspace_id, kind, contact_id, data) VALUES (NEW.workspace_id, 'cliente_novo', NEW.id, jsonb_build_object('origem', NEW.source));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER enqueue_contact_event AFTER INSERT ON crm.contacts FOR EACH ROW EXECUTE FUNCTION crm.enqueue_contact_event();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['marketing_settings', 'email_templates', 'marketing_sends', 'consent_events', 'automation_events', 'trigger_entries', 'erp_cursor'] LOOP
    EXECUTE format('ALTER TABLE crm.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
CREATE POLICY "marketing_settings: read" ON crm.marketing_settings FOR SELECT TO authenticated USING (acesso.can_read(workspace_id));
CREATE POLICY "marketing_settings: insert" ON crm.marketing_settings FOR INSERT TO authenticated WITH CHECK (acesso.can_write(workspace_id));
CREATE POLICY "marketing_settings: update" ON crm.marketing_settings FOR UPDATE TO authenticated USING (acesso.can_write(workspace_id)) WITH CHECK (acesso.can_write(workspace_id));
CREATE POLICY "email_templates: read" ON crm.email_templates FOR SELECT TO authenticated USING (acesso.can_read(workspace_id));
CREATE POLICY "email_templates: insert" ON crm.email_templates FOR INSERT TO authenticated WITH CHECK (acesso.can_write(workspace_id));
CREATE POLICY "email_templates: update" ON crm.email_templates FOR UPDATE TO authenticated USING (acesso.can_write(workspace_id)) WITH CHECK (acesso.can_write(workspace_id));
CREATE POLICY "email_templates: delete" ON crm.email_templates FOR DELETE TO authenticated USING (acesso.can_write(workspace_id));
CREATE POLICY "marketing_sends: read" ON crm.marketing_sends FOR SELECT TO authenticated USING (acesso.can_read(workspace_id));
CREATE POLICY "consent_events: read" ON crm.consent_events FOR SELECT TO authenticated USING (acesso.can_read(workspace_id));
CREATE POLICY "automation_events: read" ON crm.automation_events FOR SELECT TO authenticated USING (acesso.can_read(workspace_id));
CREATE POLICY "trigger_entries: read" ON crm.trigger_entries FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM crm.triggers t WHERE t.id = trigger_id AND acesso.can_read(t.workspace_id)));

GRANT SELECT ON crm.marketing_settings, crm.email_templates, crm.marketing_sends, crm.consent_events, crm.automation_events, crm.trigger_entries TO authenticated;
GRANT INSERT, UPDATE ON crm.marketing_settings TO authenticated;
GRANT INSERT, UPDATE, DELETE ON crm.email_templates TO authenticated;
GRANT INSERT (email_template_id, subject_b), UPDATE (email_template_id, subject_b) ON crm.broadcasts TO authenticated;
GRANT INSERT (logo_url, brand_color, domain), UPDATE (logo_url, brand_color, domain) ON crm.email_settings TO authenticated;
GRANT ALL ON crm.marketing_settings, crm.email_templates, crm.marketing_sends, crm.consent_events, crm.automation_events, crm.trigger_entries, crm.erp_cursor TO service_role;

-- Acontecimentos dos blocos de envio nas jornadas (enviou, ficou de fora pelas regras, falhou, esperou o horário).
ALTER TABLE crm.flow_events DROP CONSTRAINT IF EXISTS flow_events_kind_check,
  ADD CONSTRAINT flow_events_kind_check CHECK (kind IN ('iniciou', 'entrou', 'clicou', 'respondeu', 'concluiu', 'saiu', 'erro', 'ia_respondeu', 'ia_passou',
    'enviou', 'ignorado', 'falhou', 'aguardou_horario'));
