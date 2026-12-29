#!/usr/bin/env bash
# O PDV e o "desfazer venda" num Postgres de verdade (banco pdv_test, criado de novo a cada vez), com a SEFAZ de mentira.
# Uso: PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm run erp:pdv-banco
set -euo pipefail
cd "$(dirname "$0")/../.."
SUPABASE_DB_URL="$(node tests/clinica/banco.mjs pdv_test)"
export SUPABASE_DB_URL
npx tsx --test tests/erp/pdv-banco.test.ts
