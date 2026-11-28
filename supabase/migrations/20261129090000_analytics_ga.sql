-- Analytics, o que faltava para o "web analytics" (o lado do Google Analytics): cidade das visitas, tráfego da própria
-- equipe fora dos números (por IP, só comparado na chegada e nunca guardado), anotações nos gráficos e alertas
-- (as regras e cada vez que dispararam).
BEGIN;

ALTER TABLE analytics.events ADD COLUMN city text;
-- A visão guardou a lista de colunas quando foi criada: recriada para incluir a cidade.
DROP VIEW analytics.events_people;
CREATE VIEW analytics.events_people WITH (security_invoker = true) AS
  SELECT e.*, COALESCE(i.user_id, e.user_id, e.distinct_id) AS person
  FROM analytics.events e LEFT JOIN analytics.identities i ON i.property_id = e.property_id AND i.distinct_id = e.distinct_id;
GRANT SELECT ON analytics.events_people TO authenticated;
GRANT ALL ON analytics.events_people TO service_role;
ALTER TABLE analytics.properties ADD COLUMN excluded_ips text[] NOT NULL DEFAULT '{}' CHECK (cardinality(excluded_ips) <= 50);

-- ---------- anotações (ex.: "lançamos a campanha") ----------
CREATE TABLE analytics.annotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  property_id uuid NOT NULL REFERENCES analytics.properties (id) ON DELETE CASCADE,
  dia date NOT NULL,
  texto text NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 200),
  created_by text DEFAULT editor.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON analytics.annotations (property_id, dia);

-- ---------- alertas ----------
CREATE TABLE analytics.alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  property_id uuid NOT NULL REFERENCES analytics.properties (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  metrica text NOT NULL CHECK (metrica IN ('visitantes', 'sessoes', 'paginas', 'evento', 'receita')),
  evento text CHECK (evento IS NULL OR char_length(evento) BETWEEN 1 AND 120),
  condicao text NOT NULL CHECK (condicao IN ('cai', 'sobe', 'abaixo', 'acima')),  -- cai/sobe: % contra a média dos 7 dias antes
  valor numeric NOT NULL CHECK (valor >= 0),
  ativo boolean NOT NULL DEFAULT true,
  created_by text DEFAULT editor.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (metrica <> 'evento' OR evento IS NOT NULL)
);
CREATE INDEX ON analytics.alerts (property_id);

-- Cada disparo (um por alerta e dia), gravado pela verificação diária do servidor.
CREATE TABLE analytics.alert_hits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id uuid NOT NULL REFERENCES analytics.alerts (id) ON DELETE CASCADE,
  workspace_id text NOT NULL,
  property_id uuid NOT NULL REFERENCES analytics.properties (id) ON DELETE CASCADE,
  dia date NOT NULL,
  valor numeric NOT NULL,
  referencia numeric,
  texto text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (alert_id, dia)
);
CREATE INDEX ON analytics.alert_hits (property_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['annotations', 'alerts', 'alert_hits'] LOOP
    EXECUTE format('ALTER TABLE analytics.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "%s: read" ON analytics.%I FOR SELECT TO authenticated USING (editor.can_read(workspace_id))', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['annotations', 'alerts'] LOOP
    EXECUTE format('CREATE TRIGGER touch BEFORE UPDATE ON analytics.%I FOR EACH ROW EXECUTE FUNCTION editor.touch_updated_at()', t);
    EXECUTE format('CREATE POLICY "%1$s: insert" ON analytics.%1$I FOR INSERT TO authenticated WITH CHECK (editor.can_write(workspace_id)
      AND EXISTS (SELECT 1 FROM analytics.properties p WHERE p.id = property_id AND p.workspace_id = %1$I.workspace_id))', t);
    EXECUTE format('CREATE POLICY "%1$s: update" ON analytics.%1$I FOR UPDATE TO authenticated USING (editor.can_write(workspace_id))
      WITH CHECK (editor.can_write(workspace_id) AND EXISTS (SELECT 1 FROM analytics.properties p WHERE p.id = property_id AND p.workspace_id = %1$I.workspace_id))', t);
    EXECUTE format('CREATE POLICY "%1$s: delete" ON analytics.%1$I FOR DELETE TO authenticated USING (editor.can_write(workspace_id))', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.annotations, analytics.alerts, analytics.alert_hits TO authenticated;
GRANT ALL ON analytics.annotations, analytics.alerts, analytics.alert_hits TO service_role;

COMMIT;
