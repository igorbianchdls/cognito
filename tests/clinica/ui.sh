#!/usr/bin/env bash
# Testes de tela da Clínica: banco de teste com o catálogo do ERP e as migrações da clínica, Next em modo de teste
# (a dona da empresa A, só fora de produção) e o roteiro do Playwright.
# Uso: PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm run clinica:ui
set -euo pipefail
raiz="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$raiz"
porta="${CLINICA_UI_PORTA:-3120}"
if [ -f .next/BUILD_ID ]; then echo "Há uma compilação de produção em .next; mova a pasta antes de rodar os testes de tela." >&2; exit 1; fi
url_banco="$(node tests/clinica/banco.mjs clinica_ui)"
rm -rf .next/dev
log="$(mktemp)"
NODE_ENV=development NOTAS_TESTE_USUARIO=dona:org_a SUPABASE_DB_URL="$url_banco" INBOX_CREDENTIAL_KEY="$(openssl rand -base64 32)" npx next dev -p "$porta" >"$log" 2>&1 &
servidor=$!
trap 'kill $servidor 2>/dev/null || true; pkill -f "next dev -p $porta" 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://localhost:$porta/api/clinica/inicio" && break; sleep 1; done
CLINICA_UI_URL="http://localhost:$porta" node --test tests/clinica/ui.test.mjs || { tail -40 "$log"; exit 1; }
