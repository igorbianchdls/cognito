# Permissões (PE)

Quem pode fazer o quê no ERP. Caminhos relativos a `src/products/erp/server/` salvo indicação. Legenda no [README](README.md).

## Como funciona

- Cada pessoa tem, em cada empresa, um **papel** (`owner`, `admin`, `member`, `viewer`) e um **perfil de acesso**.
- O perfil é uma lista de **capacidades** (`erp.vendas.gerenciar`, `erp.financeiro.baixar`…).
- A checagem acontece em três lugares: servidor (`core/access.ts` → `resolveErpAccess()`), banco (`shared.has_erp_capability()` + RLS) e chat (`mcpcore/domains/erp/schemas/actionContracts.ts` → `proposalCapabilities()`, conferido de novo na confirmação).

## Regras

| # | Regra | Onde | Mensagem | Teste |
|---|---|---|---|---|
| PE-01 | Dono e administrador têm todas as capacidades, independente do perfil. | `src/products/auth/server/accessPolicy.ts` → `effectiveCapabilities()`; banco: `has_erp_capability()` | — | 🧪 |
| PE-02 | Papel "viewer" só fica com as capacidades de **visualizar** do perfil, mesmo que o perfil tenha mais. | `effectiveCapabilities()`; banco: `has_erp_capability()` | — | ❌ |
| PE-03 | Sem perfil definido: dono/administrador = Administrador; demais = Consulta. | `core/access.ts` → `resolveErpSession()` | — | ❌ |
| PE-04 | Vínculo suspenso, empresa ou usuário inativos não acessam nada. | banco: `shared.is_tenant_member()` | "Vínculo com a empresa revogado." | ❌ |
| PE-05 | Pelo chat, a permissão é conferida na prévia **e de novo na confirmação** (permissão revogada no meio é recusada). | `mcpcore/domains/erp/actions/approvalRepository.ts` → `assertCurrentAccess()` | "Permissão revogada." | ❌ |
| PE-06 | Ações com mais de uma área exigem todas as capacidades: devolução de compra (compras + financeiro + estoque), receber compra (compras + estoque), excluir cadastro (consulta de todas as áreas), liberar crédito (financeiro). | CP-42, CD-31, VD-23; chat: `proposalCapabilities()` | "… exige permissão de …" | 🧪 |
| PE-07 | Efeito automático em outra área não exige a capacidade dela: confirmar, entregar e cancelar venda (financeiro e estoque), confirmar e cancelar compra (financeiro), pagar comissão e lançar título (trava do cadastro). O documento é carregado antes, com o acesso da pessoa (vale o escopo "próprias vendas"); só os efeitos rodam com o papel do servidor. Sem isso o RLS esconderia as linhas e a gravação "daria certo" sem alterar nada, inclusive nas travas de pagamento e entrega. | `src/lib/postgres.ts` → `runErpSystemEffects()` | "Você não tem permissão para esta operação." | 🧪 `api-http-smoke.mjs` ("Perfis Vendas, Compras e Financeiro") |
| PE-08 | Quem gerencia vendas (perfil Vendas) emite, corrige e cancela notas de produto e de serviço das vendas que vê; cancelar segue a mesma regra de emitir. No escopo "próprias vendas", vê, baixa, envia e age só nas notas das próprias vendas e nas avulsas que criou; nas outras a resposta é "não encontrada". Dados fiscais, certificado e forma de emissão só mudam com `configuracoes.gerenciar`; quem vê vendas usa essa configuração sem alterá-la (sem isso, uma empresa com provedor real teria nota simulada). | `server/fiscal/acesso.ts` → `readFiscalConfig()` e `noteScope()`; histórico e retenção via `runErpSystemEffects()` | "Nota … não encontrada." | 🧪 `api-http-smoke.mjs` ("Notas fiscais no perfil Vendas"), `fiscal-nfe-fluxo.mjs`, `fiscal-governo-fluxo.mjs` ("perfil Vendas") |
| PE-09 | Quem aceita um convite entra na empresa já no primeiro login: o Otto confere no Clerk as empresas da pessoa, sem depender do aviso (webhook). Começa no perfil Consulta (convite do contador: perfil Contador com o portal liberado). Suspensão e perfil definidos em Membros continuam valendo. | `src/products/auth/server/clerkLoginSync.ts`, `clerkTenantBootstrap.ts` → `completeClerkLogin()` | — | 🧪 `api-http-smoke.mjs` ("Pessoa convidada entra na empresa") |
| PE-10 | Perfis sem relatórios (Vendas, Compras, Estoque) abrem o ERP num Início com atalhos das áreas do perfil, sem o painel de indicadores. | `frontend/modules/overview/ProfileHome.tsx` | — | 🧪 `telas-ui.mjs` (perfil "vendas") |
| PE-11 | Página que fica numa área mas mostra dados de outra pede as duas permissões: parcelas a receber (em Vendas) e a pagar (em Compras) pedem financeiro.visualizar; tabelas de preço pedem cadastros.visualizar; rotinas pedem configuracoes.gerenciar. As abas que o perfil não abre somem. O histórico de importações pede cadastros.visualizar. | `shared/moduleAccess.ts` → `getErpPageCapabilities()`, `shared/operationAccess.ts` | "Sem acesso a …" | 🧪 `telas-ui.mjs` (perfil "vendas") |
| PE-12 | O operador do PDV vende, recebe e devolve sem ter as permissões de vendas, estoque e financeiro: o servidor as empresta só dentro das operações do PDV, depois de conferir o turno. O PDV só aparece em empresa liberada (PDV-11). | `src/lib/postgres.ts` → `runErpDelegated()`; `pdv/acesso.ts` → `noPdv()` | "Seu perfil não permite esta operação." | ✅ `pdv-banco.test.ts` |

## Perfis padrão

Capacidades sem o prefixo `erp.`. Fonte: `shared.permissoes_perfil` (banco).

| Capacidade | Administrador | Financeiro | Vendas | Compras | Estoque | Contador | Consulta |
|---|---|---|---|---|---|---|---|
| vendas.visualizar | ✅ | ✅ | ✅ | | | ✅ | ✅ |
| vendas.gerenciar | ✅ | | ✅ | | | | |
| compras.visualizar | ✅ | ✅ | | ✅ | | ✅ | ✅ |
| compras.gerenciar | ✅ | | | ✅ | | | |
| financeiro.visualizar | ✅ | ✅ | | | | ✅ | ✅ |
| financeiro.gerenciar | ✅ | ✅ | | | | | |
| financeiro.baixar | ✅ | ✅ | | | | | |
| financeiro.estornar | ✅ | ✅ | | | | | |
| estoque.visualizar | ✅ | | | ✅ | ✅ | | ✅ |
| estoque.movimentar | ✅ | | | ✅ | ✅ | | |
| estoque.ajustar | ✅ | | | | ✅ | | |
| cadastros.visualizar | ✅ | | ✅ | ✅ | ✅ | ✅ | ✅ |
| cadastros.gerenciar | ✅ | | ✅ | ✅ | | | |
| relatorios.visualizar | ✅ | ✅ | | | | ✅ | ✅ |
| configuracoes.gerenciar | ✅ | | | | | | |
| pdv.operar | ✅ | | ✅ | | | | |
| pdv.supervisionar | ✅ | | | | | | |

Perfil **Caixa**: só `pdv.operar`. Vai direto para `/pdv` e não abre nenhuma área do ERP.

## Pontos de atenção

- **Vendas e Compras criam cadastros, mas não excluem** (CD-31 exige consulta de todas as áreas). **Decidido manter (2026-11-26)**: excluir é sensível; quem precisa pede ao administrador.
- **Resumo de crédito do cliente (2026-11-26)**: quem vê o cadastro do cliente (`cadastros.visualizar`) vê em aberto, vencido, limite e disponível (VD-22), sem acesso aos títulos.
  Tela: formulário de venda, abaixo do cliente (`frontend/modules/vendas/CustomerCreditHint.tsx`, rota `/api/erp/catalogos/credito-cliente`).
  Chat: `obter_cadastro` de cliente traz `credito`. Fonte única: `vendas/commercialRules.ts` → `customerCreditSummary()`, a mesma conta da trava de crédito.
- **Compras recebe mercadoria (2026-11-26)**: o perfil Compras ganhou `estoque.movimentar` (migração `20261126040000_erp_perfil_compras_recebe.sql`). Ajustar estoque continua com Estoque e Administrador.
