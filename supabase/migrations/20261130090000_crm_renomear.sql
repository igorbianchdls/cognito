-- Atendimento e CRM viram um produto só, o CRM: os schemas inbox e inbox_private passam a se chamar crm e crm_private.
-- Tabelas, dados, regras de acesso, permissões, gatilhos e o tempo real acompanham o schema (o Postgres guarda as
-- referências pelo identificador interno, não pelo nome). Só os corpos das funções guardam o nome em texto: são
-- recriados aqui com crm. no lugar de inbox. O relógio de um minuto passa a chamar /api/crm/internal/tick.
BEGIN;

ALTER SCHEMA inbox RENAME TO crm;
ALTER SCHEMA inbox_private RENAME TO crm_private;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('crm', 'crm_private') AND p.prosrc ~ 'inbox' LOOP
    EXECUTE replace(replace(pg_get_functiondef(f.oid), 'inbox_private.', 'crm_private.'), 'inbox.', 'crm.');
  END LOOP;
END
$$;

-- Relógio (só no Supabase, onde existe pg_cron). O segredo continua no Vault com o mesmo nome.
DO $outer$
BEGIN
  IF to_regnamespace('cron') IS NULL OR to_regnamespace('net') IS NULL THEN RETURN; END IF;
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('inbox-tick', 'crm-tick');
  PERFORM cron.schedule('crm-tick', '* * * * *', $job$
    SELECT net.http_post(
      url := 'https://cognito-seven.vercel.app/api/crm/internal/tick',
      headers := jsonb_build_object('content-type', 'application/json',
        'authorization', 'Bearer ' || coalesce((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'inbox_tick_secret'), '')),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    )
  $job$);
END
$outer$;

COMMIT;
