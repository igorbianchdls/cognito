#!/usr/bin/env bash
# Testes de tela do CRM (ficha do contato, empresas, atividades e agenda): banco de testes com as migrações do CRM, Next
# em modo de teste (pessoa fixa "ana_ui" da empresa "org_ui", só fora de produção) e o roteiro do Playwright.
# Uso: PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm run crm:ui
set -euo pipefail
raiz="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$raiz"
porta="${CRM_UI_PORTA:-3110}"
evolution="${CRM_UI_EVOLUTION:-3111}"
tests/base/test-db.sh crm_ui >/dev/null
url_banco="postgresql://${PGUSER:-postgres}:${PGPASSWORD:-}@${PGHOST:-localhost}:${PGPORT:-5432}/crm_ui"
psql -q "$url_banco" -c "INSERT INTO shared.empresas (id, clerk_organization_id) VALUES (9100, 'org_ui'); INSERT INTO shared.usuarios (id, clerk_user_id) VALUES (9101, 'ana_ui');
  INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role, status) VALUES (9101, 9100, 'owner', 'active');"
pkill -f "next dev -p $porta" 2>/dev/null || true
rm -rf .next/dev
if [ -f .next/BUILD_ID ]; then echo "Há uma compilação de produção em .next; mova a pasta antes de rodar os testes de tela." >&2; exit 1; fi
log="$(mktemp)"
NODE_ENV=development NOTAS_TESTE_USUARIO=ana_ui:org_ui CRM_TESTE_USUARIO=ana_ui:org_ui SUPABASE_DB_URL="$url_banco" INBOX_CREDENTIAL_KEY="$(openssl rand -base64 32)" \
  NEXT_PUBLIC_SUPABASE_URL=https://falso.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=falsa \
  INBOX_EVOLUTION_URL="http://127.0.0.1:$evolution" INBOX_EVOLUTION_KEY=chave-de-teste npx next dev -p "$porta" >"$log" 2>&1 &
servidor=$!
trap 'kill $servidor 2>/dev/null || true; pkill -f "next dev -p $porta" 2>/dev/null || true' EXIT
for _ in $(seq 1 90); do curl -sf -o /dev/null "http://localhost:$porta/api/crm/v1/resumo" && break; sleep 2; done
curl -s -o /dev/null --max-time 240 "http://localhost:$porta/crm/empresas" || true
CRM_UI_BANCO="$url_banco" CRM_UI_EVOLUTION="$evolution" CRM_UI_URL="http://localhost:$porta" node --test tests/crm/ui.test.mjs || { tail -40 "$log"; exit 1; }
