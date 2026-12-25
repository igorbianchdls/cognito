#!/usr/bin/env bash
# Testes do servidor da Clínica num Postgres de verdade (banco clinica_test, criado de novo a cada vez).
# Uso: PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm run clinica:banco
set -euo pipefail
cd "$(dirname "$0")/../.."
SUPABASE_DB_URL="$(node tests/clinica/banco.mjs clinica_test)"
export SUPABASE_DB_URL
npx tsx --test tests/clinica/fluxo.test.ts
