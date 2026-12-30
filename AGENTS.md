<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Organização do código

- Cada produto fica em `src/products/<produto>/`, com `frontend/`, `server/`, `shared/` e, quando existe, `api/`.
- No ERP, `server/` é organizado por domínio (`cadastros/`, `vendas/`, `ecommerce/`, `financeiro/`, `fiscal/`, `core/`…). Antes de criar um arquivo, veja o mapa em `src/products/erp/server/README.md`.
- No CRM, `server/` também é organizado por domínio (`core/`, `atendimento/`, `contatos/`, `vendas/`, `automacoes/`, `integracoes/`, `relatorios/`, `api/`); mapa em `src/products/crm/server/README.md`. Atendimento, vendas e automações (jornadas, disparos, e-mail e SMS) são um produto só, o CRM, no código e no banco (schema `crm`): as telas ficam em `src/app/(crm)`, com os endereços `/atendimento`, `/crm` e `/automacoes`.
- Na Clínica, `server/` também é por domínio (`core/`, `agenda/`, `pacientes/`, `prontuario/`, `financeiro/`, `online/`, `convenios/`, `api/`); mapa e regras de acesso ao prontuário em `src/products/clinica/server/README.md`.
- Arquivos novos não usam o prefixo `erp` no nome e não há `index.ts` só de reexportação.
- Formulários do ERP: documento ou cadastro grande abre em página inteira (`components/ErpFullForm.tsx`); cadastro pequeno ou ação rápida abre em janela (`components/FormDialog.tsx`, nunca `@/components/ui/dialog` direto). Os dois usam os mesmos campos, Cancelar à esquerda e Salvar verde à direita.
