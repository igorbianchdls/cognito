#!/usr/bin/env bash
# Cria um Postgres descartável com os substitutos do Supabase e as migrações dos produtos, para os testes de banco.
#   PGHOST=localhost PGUSER=postgres PGPASSWORD=… tests/base/test-db.sh otto_test
# As migrações rodam na ordem da versão (a mesma ordem da produção), não na ordem desta lista.
set -euo pipefail
db="${1:-otto_test}"
raiz="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$raiz"
nomes="editor_schema social_schema editor_social_roles editor_versoes editor_comentarios drive_schema analytics_schema analytics_goals
  analytics_postgres analytics_ga analytics_produto analytics_rls_rapido chaves_api chaves_expiracao erp_api videohosting_schema videohosting_drop
  inbox_schema inbox_reliability inbox_automations inbox_tick_cron inbox_sales inbox_deals inbox_segments inbox_broadcasts inbox_teams
  inbox_ai crm_renomear crm_completo crm_vendas marketing_schema marketing_sem_posts acesso acesso_fim editor_para_marketing
  marketing_automacoes marketing_anuncios crm_pastas_numero_prioridade crm_gatilhos_sem_execucao_publica crm_whatsapp_qrcode crm_notificacoes apagar_produtos_removidos"
arquivos=()
for name in $nomes; do
  achados=(supabase/migrations/*_"$name".sql)
  [ "${#achados[@]}" = 1 ] && [ -f "${achados[0]}" ] || { echo "migração $name: esperado 1 arquivo, achados ${#achados[@]}" >&2; exit 1; }
  arquivos+=("${achados[0]}")
done
psql -v ON_ERROR_STOP=1 -qc "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db" postgres
psql -v ON_ERROR_STOP=1 -q -f supabase/tests/stubs.sql "$db"
for file in $(printf '%s\n' "${arquivos[@]}" | sort); do
  psql -v ON_ERROR_STOP=1 -q -f "$file" "$db" > /dev/null
done
echo "database $db ready"
