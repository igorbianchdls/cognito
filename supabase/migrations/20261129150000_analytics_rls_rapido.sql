-- Analytics: regras de leitura que o Postgres calcula uma vez por consulta, não uma vez por linha.
-- `editor.can_read(workspace_id)` é SECURITY DEFINER (não vira parte da consulta) e era chamado para cada evento: num site
-- com 200 mil eventos, uma contagem levava 22 s em vez de 7 ms. Como can_read(ws) só é verdadeiro quando ws é a empresa
-- da sessão (editor.org()) e a pessoa é membro dela, a regra equivalente é
--   workspace_id = (SELECT analytics.empresa_atual()) AND (SELECT editor.can_read(analytics.empresa_atual()))
-- e os dois (SELECT …) viram constantes da consulta. Mesma segurança: outra empresa, ou quem não é membro, não vê nada.
BEGIN;

-- A empresa da sessão, por uma função com os direitos do dono: o papel só-leitura do SQL (analytics_sql) não lê auth.jwt().
CREATE FUNCTION analytics.empresa_atual() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT editor.org() $$;
REVOKE ALL ON FUNCTION analytics.empresa_atual() FROM public, anon;
GRANT EXECUTE ON FUNCTION analytics.empresa_atual() TO authenticated, analytics_sql, service_role;

DO $$
DECLARE r record; lista text;
BEGIN
  FOR r IN SELECT tablename, policyname, roles AS papeis FROM pg_policies
    WHERE schemaname = 'analytics' AND cmd = 'SELECT' AND qual = 'editor.can_read(workspace_id)'
  LOOP
    SELECT string_agg(quote_ident(x), ', ') INTO lista FROM unnest(r.papeis) x;
    EXECUTE format('DROP POLICY %I ON analytics.%I', r.policyname, r.tablename);
    EXECUTE format('CREATE POLICY %I ON analytics.%I FOR SELECT TO %s USING (workspace_id = (SELECT analytics.empresa_atual()) AND (SELECT editor.can_read(analytics.empresa_atual())))',
      r.policyname, r.tablename, lista);
  END LOOP;
END $$;

-- Os pedaços das gravações seguem a gravação: a mesma ideia dentro da subconsulta.
DROP POLICY "recording_chunks: read" ON analytics.recording_chunks;
CREATE POLICY "recording_chunks: read" ON analytics.recording_chunks FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM analytics.recordings r WHERE r.property_id = recording_chunks.property_id AND r.session_id = recording_chunks.session_id
    AND r.workspace_id = (SELECT analytics.empresa_atual()) AND (SELECT editor.can_read(analytics.empresa_atual()))));

COMMIT;
