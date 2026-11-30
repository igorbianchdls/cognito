#!/usr/bin/env bash
# Creates a throwaway Postgres database with the Supabase stand-ins and the product migrations, for the database tests.
#   PGHOST=localhost PGUSER=postgres PGPASSWORD=… scripts/test-db.sh otto_test
set -euo pipefail
db="${1:-otto_test}"
psql -v ON_ERROR_STOP=1 -qc "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db" postgres
psql -v ON_ERROR_STOP=1 -q -f supabase/tests/stubs.sql "$db"
for name in editor_schema social_schema editor_social_roles editor_versoes editor_comentarios drive_schema analytics_schema analytics_goals analytics_postgres analytics_ga analytics_produto analytics_rls_rapido chaves_api erp_api videohosting_schema videohosting_drop inbox_schema inbox_reliability inbox_automations inbox_tick_cron inbox_sales inbox_deals inbox_segments inbox_broadcasts inbox_teams inbox_ai crm_renomear crm_completo crm_vendas acesso acesso_fim marketing_schema marketing_sem_posts editor_para_marketing; do
  file=$(ls supabase/migrations/*_"$name".sql)
  psql -v ON_ERROR_STOP=1 -q -f "$file" "$db" > /dev/null
done
echo "database $db ready"
