# Testes do Otto

Todos os testes que não são de uma função só. Os testes pequenos de uma função continuam ao lado do código, em `src/products/**/*.test.ts` (ex.: `erp/regras`, `notas/shared`, `marketing/shared/videoModels.test.ts`). Em `scripts/` ficam só ferramentas: seeds, manutenção, CLIs e aplicação de migrações.

## Pastas

| Pasta | O que tem |
|---|---|
| `base/` | O que vale para o Otto todo: banco de teste (`test-db.sh`, `banco-local.sh`), migrações, rotas abertas sem login e isolamento entre empresas |
| `erp/` | ERP: regras de negócio, documentos, financeiro, estoque, dashboards, NFS-e simulada, telas e API |
| `crm/` | CRM: atendimento, API v1, regras de vendas, metas, volume e telas |
| `marketing/` | Marketing: editor de vídeo (regras e telas) e ferramentas `video_` |
| `notas/` | Telas das Notas (os testes de servidor ficam em `src/products/notas/server`) |
| `analytics/` | Analytics: captura, consultas e telas |
| `plugins/` | Conectores do ChatGPT e do Claude, e as ferramentas do workspace (Drive, Analytics, CRM, vídeo) no banco |
| `shared/` | Banco compartilhado (empresas, usuários, concorrência) |
| `auth/` | Entrada e criação de empresa |
| `portaldocontador/` | Portal do Contador (veja o README da pasta) |

## Comandos

- `npm run test:regras`: rápidos, sem banco (segundos). Inclui `test:base` (migrações e rotas).
- `npm run test:banco`: cria o banco de teste (precisa de `PGHOST`, `PGUSER`, `PGPASSWORD`, `INBOX_TEST_DB_URL` e `WORKSPACE_TEST_DB_URL`), roda os testes de banco e, por último, o de isolamento entre empresas.
- `npm run test:tela`: telas no navegador (Playwright), um produto por vez. Precisa de `.next` sem compilação de produção.
- `npm test`: regras + banco, como o CI.
- `npm run produtos:integracao`: Notas, Vídeos e Analytics num Postgres local próprio (`base/banco-local.sh`).
- Cada produto tem os seus (`crm:api-smoke`, `marketing:editor-ui`, `erp:regras`…); veja `package.json`.

## ERP

- **`erp/api-http-smoke.mjs`** (`npm run erp:api-http-smoke`, no CI, dentro de `test:regras`): as rotas reais do ERP sobre um Postgres em memória (PGlite), com sessão de teste. São 57 cenários: cadastros, vendas e compras do começo ao fim, baixas parciais e estorno, juros/multa/desconto, renegociação, transferência, estoque (ajuste, inventário, kits, locais), devolução e crédito, os cartões de contas a receber e a pagar (`erp/cartoes-financeiros.mjs`), comissões, período fechado e reaberto, conciliação, DRE, orçamento × realizado, NFS-e simulada, API v1 e volume. Os cenários de ordem de serviço, orçamento até a venda, contratos e o isolamento entre empresas em todas as tabelas do ERP ficam em `erp/fluxos-comerciais.mjs`.
- **O banco em memória** sai de `base/erp-catalogo.json`: a estrutura dos schemas `erp` e `shared` da produção (sem dados de empresas). Depois de aplicar uma migração do ERP ou do shared, gere de novo com `npm run erp:catalogo-teste`; o teste `base/catalogo-erp.test.ts` falha enquanto o catálogo estiver atrasado.
- **Os outros arquivos de `erp/`** são de etapas antigas: vários precisam do banco de produção (`.env.local`) ou aplicam migrações da época do `tenant_id`, e não rodam no CI. O nome diz o que cada um conferia.

## Os testes de `base/`

- `migracoes.test.ts`: nome no formato `<versão de 14 dígitos>_<nome>.sql`, versão e nome únicos, e as migrações do banco de teste existem.
- `rotas.test.ts`: toda rota de API aberta sem login (rotas públicas e internas do `src/proxy.ts`) está numa lista revisada e confere assinatura, token ou segredo; o atalho dos testes de tela só vale fora de produção.
- `isolamento.test.ts`: toda tabela com `workspace_id` que o navegador lê tem as regras de acesso (RLS) ligadas, e uma pessoa de outra empresa não vê nenhuma linha.
- `catalogo-erp.test.ts`: o catálogo do ERP não tem dados nem chaves e está em dia com as migrações do ERP e do shared.

Uma tabela, migração ou rota nova que fure essas regras faz o CI falhar.
