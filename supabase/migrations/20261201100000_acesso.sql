-- As funções de acesso do Otto saem do schema "editor" (nome que sobrou de quando o editor de vídeo foi o primeiro
-- produto no Supabase) para um schema próprio, "acesso": quem é a pessoa (uid), a empresa da sessão (org), o papel
-- dela (member_role), se é membro (is_member), se lê (can_read) e se altera (can_write), e o gatilho touch_updated_at.
-- As regras de acesso, gatilhos e valores padrão das tabelas guardam a função pelo identificador interno, então
-- continuam funcionando sem mudança; os corpos das funções que citam essas pelo nome são reescritos aqui.
-- Funções de passagem com os nomes antigos ficam em "editor" só até o código novo estar no ar
-- (a migração 20261201110000_acesso_fim as apaga). O schema "editor" fica só com o editor de vídeo.
BEGIN;

CREATE SCHEMA acesso;
GRANT USAGE ON SCHEMA acesso TO authenticated, service_role;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'analytics_sql') THEN GRANT USAGE ON SCHEMA acesso TO analytics_sql; END IF; END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['editor.uid()', 'editor.org()', 'editor.is_member(text)', 'editor.member_role(text)', 'editor.can_read(text)', 'editor.can_write(text)', 'editor.touch_updated_at()'] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN EXECUTE format('ALTER FUNCTION %s SET SCHEMA acesso', f); END IF;
  END LOOP;
END
$$;

-- Corpos que citam as funções pelo nome (em qualquer schema): passam a citar acesso.*
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND p.prokind = 'f'
      AND p.prosrc ~ 'editor\.(uid|org|is_member|member_role|can_read|can_write|touch_updated_at)\(' LOOP
    EXECUTE regexp_replace(pg_get_functiondef(f.oid), 'editor\.(uid|org|is_member|member_role|can_read|can_write|touch_updated_at)\(', 'acesso.\1(', 'g');
  END LOOP;
END
$$;

-- Passagem temporária para a versão do aplicativo que ainda chama editor.* (apagada em 20261201110000_acesso_fim).
CREATE FUNCTION editor.uid() RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT acesso.uid() $$;
CREATE FUNCTION editor.org() RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT acesso.org() $$;
CREATE FUNCTION editor.member_role(ws text) RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT acesso.member_role(ws) $$;
CREATE FUNCTION editor.can_read(ws text) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT acesso.can_read(ws) $$;
CREATE FUNCTION editor.can_write(ws text) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT acesso.can_write(ws) $$;
REVOKE ALL ON FUNCTION editor.uid(), editor.org(), editor.member_role(text), editor.can_read(text), editor.can_write(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION editor.uid(), editor.org(), editor.member_role(text), editor.can_read(text), editor.can_write(text) TO authenticated, service_role;

COMMIT;
