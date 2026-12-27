-- Apaga as tabelas do Analytics, do Drive, das Notas e do Marketing, produtos que saíram do Otto em dezembro de 2026.
--   * Só apaga o que está vazio: se alguma tabela tiver linhas, nada muda. A exceção é notas.notificacoes, desde que
--     todos os avisos do CRM já estejam em crm.notifications.
--   * Se algo fora desses schemas for apagado junto (CASCADE), nada muda.
--   * Ficam: marketing.sound_effects e sound_effect_favorites (biblioteca de sons), o schema swipe e o bucket `drive`
--     com as políticas dele, onde o CRM guarda os anexos das conversas.
--   * Antes, em produção: tirar `drive` e `analytics` dos schemas expostos na API do Supabase, senão ela para.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  alvos text[] := ARRAY['analytics', 'drive', 'notas', 'marketing_private'];
  ficam text[] := ARRAY['sound_effects', 'sound_effect_favorites'];
  t record; p record; tem boolean; lista text; antes bigint; depois bigint;
  contar text := $q$
    WITH fora AS (SELECT oid FROM pg_namespace WHERE nspname <> ALL ($1) AND nspname <> 'marketing' AND nspname !~ '^pg_(toast|temp)')
    SELECT (SELECT count(*) FROM pg_class WHERE relnamespace IN (SELECT oid FROM fora))
      + (SELECT count(*) FROM pg_proc WHERE pronamespace IN (SELECT oid FROM fora))
      + (SELECT count(*) FROM pg_constraint WHERE connamespace IN (SELECT oid FROM fora))
      + (SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE NOT a.attisdropped AND c.relnamespace IN (SELECT oid FROM fora))
      + (SELECT count(*) FROM pg_policy o JOIN pg_class c ON c.oid = o.polrelid WHERE c.relnamespace IN (SELECT oid FROM fora))
      + (SELECT count(*) FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE c.relnamespace IN (SELECT oid FROM fora)) $q$;
BEGIN
  FOR t IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND (n.nspname = ANY (alvos) OR (n.nspname = 'marketing' AND c.relname <> ALL (ficam)))
  LOOP
    IF t.nspname = 'notas' AND t.relname = 'notificacoes' THEN
      EXECUTE $q$SELECT EXISTS (SELECT 1 FROM notas.notificacoes n WHERE NOT EXISTS (SELECT 1 FROM crm.notifications c WHERE c.key = n.chave))$q$ INTO tem;
    ELSE
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I)', t.nspname, t.relname) INTO tem;
    END IF;
    IF tem THEN RAISE EXCEPTION '%.% tem dados: nada foi apagado', t.nspname, t.relname; END IF;
  END LOOP;

  -- Os canais de tempo real das Notas: as políticas usam uma função que sai junto.
  FOR p IN SELECT schemaname, tablename, policyname FROM pg_policies WHERE schemaname = 'realtime' AND policyname IN ('notas: ouvir canais', 'notas: enviar nos canais') LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
  END LOOP;

  EXECUTE contar INTO antes USING alvos;
  SELECT string_agg(format('marketing.%I', c.relname), ', ') INTO lista FROM pg_class c
    WHERE c.relnamespace = to_regnamespace('marketing') AND c.relkind IN ('r', 'p') AND c.relname <> ALL (ficam);
  IF lista IS NOT NULL THEN EXECUTE 'DROP TABLE ' || lista; END IF;
  DROP SCHEMA IF EXISTS analytics CASCADE;
  DROP SCHEMA IF EXISTS drive CASCADE;
  DROP SCHEMA IF EXISTS notas CASCADE;
  DROP SCHEMA IF EXISTS marketing_private CASCADE;
  EXECUTE contar INTO depois USING alvos;
  IF antes <> depois THEN RAISE EXCEPTION 'Algo fora dos produtos removidos seria apagado junto (% objetos): nada mudou', antes - depois; END IF;
END $$;

COMMIT;
