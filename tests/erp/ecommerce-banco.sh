#!/usr/bin/env bash
# O Ecommerce do ERP num Postgres de verdade (banco ecommerce_test, criado de novo a cada vez) contra lojas simuladas.
# Uso: PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm run erp:ecommerce-banco
set -euo pipefail
cd "$(dirname "$0")/../.."
SUPABASE_DB_URL="$(node tests/clinica/banco.mjs ecommerce_test)"
export SUPABASE_DB_URL
npx tsx --test tests/erp/ecommerce-banco.test.ts
