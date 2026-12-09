# Servidor do CRM: onde fica cada coisa

Organizado por domínio desde dezembro de 2026. Antes de criar um arquivo, veja em qual pasta ele entra.

| Pasta | O que tem |
| --- | --- |
| `core/` | Base usada por todos: conexão com o banco e transações como a pessoa (`db.ts`), erros e quem pede nas rotas (`http.ts`), cifra dos tokens dos canais (`crypto.ts`), aviso no sino do Otto (`sino.ts`). Não importa nenhuma outra pasta. |
| `atendimento/` | WhatsApp, Instagram e Messenger: webhooks da Meta (`meta.ts`, `webhooks.ts`), entrada de mensagens e comentários (`ingest.ts`), envio (`send.ts`), ações da caixa de entrada (`actions.ts`), anexos (`media.ts`), equipes e distribuição (`teams.ts`), IA (`ai.ts`), saúde e configuração (`saude.ts`). Não importa `vendas/`: uma empresa que só usa o atendimento não carrega o pacote de vendas. |
| `contatos/` | Segmentos (`segments.ts`, o filtro dos contatos, usado também pelas Automações como públicos) e pontuação (`pontuacao.ts`). |
| `vendas/` | Negócios mexidos pelo sistema (`deals.ts`), regras automáticas (`regrasVendas.ts`), formulários de captura (`formularios.ts`), lembretes das atividades (`lembretes.ts`). |
| `integracoes/` | Vendas das plataformas (Hotmart, Kiwify, Eduzz, Stripe: `sales.ts`), ponte com o ERP (`erp.ts`), webhooks de saída (`webhooksSaida.ts`). |
| `relatorios/` | Relatórios do período (`reports.ts`). |
| `api/` | API v1: o formato das operações e os ajudantes comuns (`operacao.ts`), a lista completa na ordem da documentação (`operacoes.ts`) e a execução (`apiV1.ts`). A lista que junta CRM, Automações e Anúncios, com a especificação OpenAPI, fica em `src/products/plataforma/server/apiV1.ts`. |

## Operações (API v1, conector, CLI)

Cada pasta tem o seu `operacoes.ts` com as operações do domínio: `atendimento/` (conversas, base de conhecimento), `contatos/` (contatos, empresas, campos, pontuação, segmentos), `vendas/` (funis, negócios, atividades; e `operacoesPacote.ts` com regras, formulários, preferências, metas e o relatório de vendas), `relatorios/`, `integracoes/` (ERP e webhooks de saída). Operação nova entra na pasta do domínio e na lista de `api/operacoes.ts`.

## O que ficou de fora

- Jornadas, disparos, envio de e-mail e SMS são do produto Automações (`src/products/automacoes`). O CRM chama só o motor, os disparos, os gatilhos, o e-mail e `shared/fluxos`.
- O relógio de minuto é da plataforma (`src/products/plataforma/server/relogio.ts`).
- `tests/base/dependencias.test.ts` confere essas regras.
