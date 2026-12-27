# Servidor do CRM: onde fica cada coisa

Organizado por domínio desde dezembro de 2026. Antes de criar um arquivo, veja em qual pasta ele entra.

| Pasta | O que tem |
| --- | --- |
| `core/` | Base usada por todos: conexão com o banco e transações como a pessoa (`db.ts`), erros e quem pede nas rotas (`http.ts`), cifra dos tokens dos canais (`crypto.ts`), avisos no sino do menu (`sino.ts`: gravar, listar e marcar como lidos). Não importa nenhuma outra pasta. |
| `atendimento/` | WhatsApp, Instagram e Messenger: webhooks da Meta (`meta.ts`, `webhooks.ts`), WhatsApp por QR Code (`evolution.ts`, `qrcode.ts`), entrada de mensagens e comentários (`ingest.ts`), envio (`send.ts`), ações da caixa de entrada (`actions.ts`), anexos (`media.ts`), equipes e distribuição (`teams.ts`), IA (`ai.ts`), saúde e configuração (`saude.ts`). Não importa `vendas/`: uma empresa que só usa o atendimento não carrega o pacote de vendas. |
| `contatos/` | Segmentos (`segments.ts`, o filtro dos contatos, usado também pelas automações como públicos) e pontuação (`pontuacao.ts`). |
| `vendas/` | Negócios mexidos pelo sistema (`deals.ts`), regras automáticas (`regrasVendas.ts`), formulários de captura (`formularios.ts`), lembretes das atividades (`lembretes.ts`). |
| `automacoes/` | Jornadas (`motor.ts`, `gatilhos.ts`, `jornadas.ts`), disparos de WhatsApp (`disparos.ts`), envio de e-mail e SMS (`envio.ts`, `email.ts`, `sms.ts`), regras das telas (`automacoes.ts`). Usa os outros domínios; eles a chamam só por `motor`, `disparos`, `gatilhos` e `email`. Guia em `automacoes/README.md`. |
| `integracoes/` | Vendas das plataformas (Hotmart, Kiwify, Eduzz, Stripe: `sales.ts`), ponte com o ERP (`erp.ts`), webhooks de saída (`webhooksSaida.ts`). |
| `relatorios/` | Relatórios do período (`reports.ts`). |
| `api/` | API v1: o formato das operações e os ajudantes comuns (`operacao.ts`), a lista completa na ordem da documentação (`operacoes.ts`) e a execução (`apiV1.ts`). A lista que junta estas operações com as de `automacoes/`, com a especificação OpenAPI, fica em `src/products/plataforma/server/apiV1.ts`. |

## Operações (API v1, conector, CLI)

Cada pasta tem o seu `operacoes.ts` com as operações do domínio: `atendimento/` (conversas, base de conhecimento), `contatos/` (contatos, empresas, campos, pontuação, segmentos), `vendas/` (funis, negócios, atividades; e `operacoesPacote.ts` com regras, formulários, preferências, metas e o relatório de vendas), `relatorios/`, `integracoes/` (ERP e webhooks de saída). Operação nova entra na pasta do domínio e na lista de `api/operacoes.ts`.

## Tabelas (schema `crm`) por domínio

Tudo fica no schema `crm` (o atendimento não tem schema próprio: conversa, contato e negócio se cruzam o tempo todo). Segredos e contadores ficam em `crm_private`, fora da API do navegador.

| Domínio | Tabelas |
| --- | --- |
| Atendimento | `channels`, `conversations` (com `number` por empresa e `priority`), `messages`, `notes`, `quick_replies`, `folders` e `folder_conversations` (pastas pessoais), `teams`, `team_members`, `ratings`, `kb_articles`, `wa_templates`, `views`, `settings` |
| Contatos | `contacts`, `contact_identities`, `contact_tags`, `tags`, `contact_merges`, `companies`, `field_defs`, `segments`, `score_rules`, `consent_events`, `optouts` |
| Vendas | `pipelines`, `pipeline_stages`, `deals`, `deal_items`, `deal_events`, `deal_rules`, `rule_runs`, `lost_reasons`, `goals`, `tasks`, `forms` |
| Integrações | `integrations`, `purchases`, `abandoned_carts`, `webhooks`, `erp_cursor` |
| Automações | `flows`, `flow_runs`, `flow_events`, `triggers`, `trigger_entries`, `automation_events`, `broadcasts`, `broadcast_recipients`, `email_settings`, `email_templates`, `marketing_sends`, `marketing_settings` |
| Avisos (sino) | `notifications` (uma linha por pessoa; só o servidor grava) |
| `crm_private` | `channel_credentials`, `integration_secrets`, `webhook_secrets`, `webhook_events`, `outbox`, `digests`, `conversation_numbers` |

## O que ficou de fora

- O relógio de minuto é da plataforma (`src/products/plataforma/server/relogio.ts`).
- `tests/base/dependencias.test.ts` confere essas regras.
