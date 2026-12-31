-- Apaga as tabelas do conector antigo de WhatsApp (schema whatsapp), que saiu do Otto. O WhatsApp do CRM é outro e fica no schema crm.
--   * Só apaga se as 5 tabelas estiverem vazias; se alguma tiver linhas, nada muda.
--   * As funções do schema (empresa_atual, membro_ativo, usuario_atual) só serviam às regras dessas tabelas e vão junto.
--   * RESTRICT: se algo de fora depender delas, a migração para.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL row_security = off;

DO $$
DECLARE
  t record; f record; tem boolean; lista text;
BEGIN
  IF to_regnamespace('whatsapp') IS NULL THEN RETURN; END IF;
  FOR t IN SELECT c.oid::regclass AS nome FROM pg_class c WHERE c.relnamespace = 'whatsapp'::regnamespace AND c.relkind IN ('r', 'p') LOOP
    EXECUTE format('LOCK TABLE %s IN ACCESS EXCLUSIVE MODE', t.nome);
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s)', t.nome) INTO tem;
    IF tem THEN RAISE EXCEPTION '% tem dados: nada foi apagado', t.nome; END IF;
  END LOOP;
  SELECT string_agg(c.oid::regclass::text, ', ') INTO lista FROM pg_class c WHERE c.relnamespace = 'whatsapp'::regnamespace AND c.relkind IN ('r', 'p');
  IF lista IS NOT NULL THEN EXECUTE 'DROP TABLE ' || lista || ' RESTRICT'; END IF;
  FOR f IN SELECT p.oid::regprocedure AS nome FROM pg_proc p WHERE p.pronamespace = 'whatsapp'::regnamespace LOOP
    EXECUTE format('DROP FUNCTION %s RESTRICT', f.nome);
  END LOOP;
  DROP SCHEMA whatsapp RESTRICT;
END $$;

COMMIT;
