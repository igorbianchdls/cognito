# Ferramentas do CRM no conector

`crm_` no ChatGPT e no Claude, registradas por `mcp/registerWorkspaceTools.ts` e executadas por `executeTool.ts`.

- **Como a pessoa:** cada chamada roda com o papel `authenticated` e as claims do Clerk da empresa escolhida (`server/database.ts`; `server/media.ts` guarda e assina os arquivos do Storage, como os anexos do atendimento). Valem as políticas dos schemas do CRM: quem só visualiza consulta e não altera; outra empresa não aparece.
- **Confirmação:** as ações com impacto (como `crm_responder`) pedem `confirmado: true` depois da prévia; no Claude toda escrita pede permissão.

Testes: `pnpm plugins:workspace-db-smoke` com um Postgres local preparado (stubs do Supabase e as migrações de `tests/base/test-db.sh`); Storage e a Meta são simulados. A documentação das ferramentas é conferida no CI (`chatgptplugin:tool-documentation-smoke`).
