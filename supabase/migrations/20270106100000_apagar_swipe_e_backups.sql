-- Apaga o Swipe (anúncios salvos, sem tela desde a saída do Marketing) e as cópias antigas de dados do ERP no banco.
--   * swipe: anuncios, midias, pastas e salvos. Os arquivos ficam no bucket `swipe` e saem pela API de Storage, não por SQL.
--   * backup_20261213: cópia das tabelas do ERP da empresa de demonstração, feita antes da recarga de 13/12/2026.
--   * backup: PDFs simulados (DEMO-…) de 12/12/2026.
--   * Só tabelas: se houver outra coisa nesses schemas, ou se algo de fora depender delas (RESTRICT), nada muda.
--   * Fica: a biblioteca de sons (marketing.sound_effects e sound_effect_favorites).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
DECLARE
  s text; lista text;
BEGIN
  FOREACH s IN ARRAY ARRAY['swipe', 'backup', 'backup_20261213'] LOOP
    IF to_regnamespace(s) IS NULL THEN CONTINUE; END IF;
    SELECT string_agg(format('%I.%I', s, c.relname), ', ') INTO lista
      FROM pg_class c WHERE c.relnamespace = to_regnamespace(s) AND c.relkind IN ('r', 'p');
    IF lista IS NOT NULL THEN EXECUTE 'DROP TABLE ' || lista || ' RESTRICT'; END IF;
    EXECUTE format('DROP SCHEMA %I RESTRICT', s);
  END LOOP;
END $$;

COMMIT;
