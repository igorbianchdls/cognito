-- Etapa final da retirada do Marketing, Analytics, Drive, Notas e Swipe: apaga os schemas do banco. NÃO TEM VOLTA sem a
-- cópia. Está fora de supabase/migrations de propósito: só vira migração depois do passo a passo do README desta pasta.
-- O schema "acesso" fica (permissões do CRM e das chaves de API), e o bucket "drive" e as regras dele também (anexos do CRM).
--
-- Trava: tudo roda numa transação. Se a limpeza levar junto qualquer coisa de fora destes schemas (regra, gatilho, view,
-- função, tabela, coluna ou restrição), ou se uma função que fica citar um deles, dá erro e nada muda.
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TEMP TABLE saem ON COMMIT DROP AS SELECT unnest(ARRAY['marketing', 'marketing_private', 'analytics', 'drive', 'notas', 'swipe']) AS nome;

DO $$ BEGIN
  IF to_regclass('shared.notificacoes') IS NULL THEN RAISE EXCEPTION 'Aplique antes a migração 20261225100000_shared_notificacoes.sql'; END IF;
END $$;

-- Avisos gravados pelo código antigo entre a migração e a publicação.
INSERT INTO shared.notificacoes (id, workspace_id, user_id, texto, link, chave, lida_em, created_at)
  SELECT id, workspace_id, user_id, texto, link, chave, lida_em, created_at FROM notas.notificacoes WHERE pagina_id IS NULL
  ON CONFLICT DO NOTHING;

-- Regras do Storage e do Realtime que eram destes produtos (as do bucket "drive" ficam).
DROP POLICY IF EXISTS "sound-effects: read" ON storage.objects;
DO $$ BEGIN
  IF to_regclass('realtime.messages') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "notas: enviar nos canais" ON realtime.messages';
    EXECUTE 'DROP POLICY IF EXISTS "notas: ouvir canais" ON realtime.messages';
  END IF;
END $$;

CREATE FUNCTION pg_temp.de_fora() RETURNS TABLE (item text) LANGUAGE sql AS $$
  WITH n AS (SELECT oid, nspname FROM pg_namespace WHERE nspname NOT IN (SELECT nome FROM saem) AND nspname !~ '^pg_' AND nspname <> 'information_schema')
  SELECT 'relação ' || c.oid::regclass FROM pg_class c JOIN n ON n.oid = c.relnamespace
  UNION ALL SELECT 'coluna ' || c.oid::regclass || '.' || a.attname || coalesce(' = ' || pg_get_expr(d.adbin, d.adrelid), '') FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid JOIN n ON n.oid = c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'p', 'v', 'm')
  UNION ALL SELECT 'regra ' || p.polrelid::regclass || ': ' || p.polname FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN n ON n.oid = c.relnamespace
  UNION ALL SELECT 'gatilho ' || t.tgrelid::regclass || ': ' || t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN n ON n.oid = c.relnamespace WHERE NOT t.tgisinternal
  UNION ALL SELECT 'função ' || p.oid::regprocedure FROM pg_proc p JOIN n ON n.oid = p.pronamespace
  UNION ALL SELECT 'restrição ' || k.conrelid::regclass || ': ' || k.conname FROM pg_constraint k JOIN n ON n.oid = k.connamespace WHERE k.conrelid <> 0
$$;
CREATE TEMP TABLE antes ON COMMIT DROP AS SELECT item FROM pg_temp.de_fora();

DROP SCHEMA IF EXISTS marketing, marketing_private, analytics, drive, notas, swipe CASCADE;

DO $$ DECLARE perdidos text; citam text; BEGIN
  SELECT string_agg(item, E'\n') INTO perdidos FROM (SELECT item FROM antes EXCEPT SELECT item FROM pg_temp.de_fora()) x;
  IF perdidos IS NOT NULL THEN RAISE EXCEPTION E'A limpeza levaria junto coisas de outros schemas:\n%', perdidos; END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO citam FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND p.prosrc ~ '\y(marketing|marketing_private|analytics|drive|notas|swipe)\.[a-z_]+';
  IF citam IS NOT NULL THEN RAISE EXCEPTION 'Funções que ficam ainda citam estes schemas: %', citam; END IF;
END $$;

COMMIT;
