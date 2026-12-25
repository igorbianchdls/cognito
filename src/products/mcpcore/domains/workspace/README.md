# Ferramentas do CRM

`crm_` no ChatGPT e no Claude, registradas por `mcp/registerWorkspaceTools.ts` e executadas por `executeTool.ts`. O catálogo (`domains/crm/tools/catalog.ts`) sai da mesma lista de operações da API v1.

- **Como a pessoa:** cada chamada roda com o papel `authenticated` e as claims do Clerk da empresa escolhida (`server/database.ts`). Valem as políticas do schema `crm`: quem só visualiza consulta e não altera; outra empresa não aparece.
- **Arquivos:** `server/media.ts` guarda, assina e apaga os anexos do atendimento no bucket `drive` do Storage. O produto Drive saiu em dezembro de 2026; o bucket ficou por causa desses anexos.
- **Confirmação:** exclusões e envios exigem `confirmado: true`; no Claude toda escrita pede permissão.

Testes: `pnpm plugins:workspace-db-smoke` com um Postgres local preparado (`tests/base/test-db.sh`). A documentação das ferramentas é conferida no CI (`chatgptplugin:tool-documentation-smoke`).
