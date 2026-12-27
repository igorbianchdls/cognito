# CRM

Um produto só com o atendimento (WhatsApp, Instagram e Messenger, com a equipe), contatos, negócios e tarefas, segmentos, vendas das plataformas (Hotmart, Kiwify, Eduzz, Stripe), IA no atendimento e relatórios. Até novembro de 2026 eram três seções (Atendimento, Automação e CRM) sobre o schema `inbox`; agora é uma aba só no menu do Otto, **CRM**, sobre o schema `crm`: Conversas, Contatos, Vendas, Automações, Relatórios e Configurações. Os endereços são os de quando eram três abas: `/atendimento` (a caixa de entrada; `/crm?c=…` redireciona), `/crm/…` e `/automacoes/…`. Não os inverta: há redirecionamentos permanentes guardados nos navegadores (`/crm/canais` → `/atendimento/canais`) (migração `20261130090000_crm_renomear.sql`). Endereços antigos (`/inbox/…`, `/negocios`, `/automacoes`, `/disparos`, `/segmentos`) redirecionam, e `/api/inbox/…` continua respondendo (webhooks já cadastrados na Meta e nas plataformas, links de descadastro já enviados). As ferramentas do conector se chamam `crm_…` e saem de `server/api/operacoes.ts` (cada operação na pasta do seu domínio), a mesma lista da API v1 (`/api/crm/v1`, documentação em `/desenvolvedores/crm`) e do CLI.

## Onde fica

- **Telas** (`src/app/(crm)`, com `atendimento`, `crm` e `automacoes` na mesma moldura):
  - Caixa de entrada (`/atendimento`): abaixo dos itens do CRM, o menu do Otto (`frontend/atendimento/MenuAtendimento.tsx`, depois de haver um canal, com o estado publicado pela caixa de entrada em `estadoMenuAtendimento.ts`) mostra Pastas (pastas pessoais de conversas: cada atendente cria as suas, uma conversa pode estar em várias e continua na pasta depois de encerrada), Canais (os conectados) e Etiquetas; lista em cartões com número da conversa (`#123`, também na busca), prioridade (nenhuma, baixa, média, alta, urgente; ordem "Prioridade"), etiquetas e pastas; chat ao vivo com atalhos R (responder) e N (nota), ↑/↓ entre conversas, notas internas, respostas rápidas com "/"; painel do contato com situação, prioridade, responsável, equipe, pastas, etiquetas, compras e negócios.
  - Contatos (`/crm/contatos`): ficha, etiquetas, importação e exportação em CSV.
  - Canais (`/atendimento/canais`): conectar WhatsApp e canal de teste. Sem as variáveis da Meta no servidor, WhatsApp e Instagram aparecem como "Em breve" (`/api/crm/configuracao` diz só se está pronto).
  - Configurações (`/crm/configuracoes`): etiquetas, respostas rápidas, IA, horário, equipes e lembretes; o resto fica em "Avançado", fechado.
- **Supabase:**
  - schema `crm` (criado como `inbox` em `supabase/migrations/20261123120000_inbox_schema.sql` e renomeado): canais, contatos e identidades por canal, etiquetas, conversas, mensagens, notas e respostas rápidas. Acesso pelos papéis do ERP, como os outros products.
  - schema `crm_private`: tokens dos canais, cifrados. Não é exposto na API.
  - Canais, identidades e mensagens só o servidor grava; o navegador lê e muda só responsável, situação, nome do canal, contatos, etiquetas, notas e respostas.
  - Conversas e mensagens entram no Supabase Realtime: a caixa de entrada busca de novo só a conversa que mudou, e o chat aberto recebe as mensagens e os status direto. Se a conexão cai, tudo é buscado a cada 15 s até ela voltar.
  - A lista carrega 50 conversas por vez (filtros, busca e ordem feitos no banco) e o chat as 50 mensagens mais recentes, com "Carregar mensagens anteriores" ao rolar para cima. As regras ficam em `frontend/atendimento/caixaDeEntrada.ts` (teste: `pnpm crm:caixa-de-entrada`).
- **Servidor** (`server/`, organizado por domínio; mapa em `server/README.md`):
  - `atendimento/meta.ts`: lê os webhooks da Meta (WhatsApp Cloud API, Instagram, Messenger), confere a assinatura, envia texto e baixa anexos pela Graph API.
  - `atendimento/evolution.ts` e `qrcode.ts`: WhatsApp por QR Code pela Evolution API (não oficial). O canal tem `provider = 'evolution'` e guarda quem aceitou o risco e quando; o código nunca vai para o banco. Sem janela de 24 h para a equipe; disparos e modelos são recusados; automações só respondem quem escreveu nas últimas 24 h, com limite (`LIMITE_AUTOMATICO` em `send.ts`). O relógio confere as conexões a cada 5 minutos e avisa no sino quem resolve.
  - `atendimento/ingest.ts`: transforma o webhook em contato, conversa e mensagem (sem duplicar entregas repetidas); status só avança.
  - `atendimento/actions.ts`: responder (com a janela de 24 h da Meta), conectar WhatsApp, canal de teste.
  - `core/crypto.ts`: AES-256-GCM para os tokens.
- **Rotas:** `GET/POST /api/crm/webhook/meta` (pública, assinada pela Meta), `POST /api/crm/canais`, `POST /api/crm/canais/[id]/simular`, `POST /api/crm/conversas/[id]/mensagens`, `GET /api/crm/midia/[id]`.
- **Anexos recebidos:** copiados para o bucket `drive`, em `<empresa>/crm/…` (os links da Meta expiram). Ao excluir um contato ou canal, os arquivos dele são apagados junto (LGPD).
- **Avisos da Meta não se perdem:** cada webhook é guardado em `crm_private.webhook_events` antes de responder "recebido" (se não der para guardar, a Meta recebe erro e manda de novo). Falhas ficam pendentes e são reprocessadas no próximo aviso e pela tarefa diária `/api/crm/internal/webhooks` (vercel.json, com `CRON_SECRET`); depois de 8 tentativas aparece `WEBHOOK_GAVE_UP` nos logs. Processados somem após 7 dias.
- **Desconectar x excluir:** desconectar para de enviar e receber, esquece o token e guarda o histórico; excluir apaga canal, conversas, mensagens e arquivos (pede para digitar EXCLUIR). Os dois passam pelo servidor (`/api/crm/canais/[id]`, `/api/crm/contatos/[id]`).

## Regras da Meta que o Inbox segue

- Resposta livre só até 24 h depois da última mensagem do cliente. Depois disso, só modelo aprovado (vem com os Disparos). A tela avisa e trava o envio.
- Um número ou conta atende uma empresa só no Otto.

## Configuração (Vercel)

- `INBOX_CREDENTIAL_KEY`: 32 bytes em base64 (`openssl rand -base64 32`). Sem ela, não dá para conectar canais da Meta.
- `INBOX_META_APP_SECRET`: chave secreta do app da Meta (confere a assinatura do webhook). Sem ela, o webhook recusa tudo.
- `INBOX_META_VERIFY_TOKEN`: texto qualquer, o mesmo cadastrado no app da Meta em Webhooks. O endereço do webhook é `https://<domínio>/api/crm/webhook/meta`; assine `messages` no WhatsApp e `messages` e `messaging_postbacks` no Instagram e no Messenger.
- Opcional: `INBOX_META_GRAPH_URL` (padrão `https://graph.facebook.com/v23.0`).
- `INBOX_EVOLUTION_URL` e `INBOX_EVOLUTION_KEY`: endereço (HTTPS) e chave geral (`AUTHENTICATION_API_KEY`) do servidor da Evolution API. Sem elas, "WhatsApp por QR Code" aparece como "Em breve".

Enquanto não houver app da Meta, o **canal de teste** permite usar tudo: cria uma conversa de exemplo e simula mensagens de clientes.

## Automações, relógio e telas

- Jornadas (estilo ManyChat), disparos de WhatsApp com modelos aprovados, e-mail pelo Amazon SES e SMS ficam no domínio `automacoes` (`server/automacoes`, `frontend/automacoes`, `shared/fluxos.ts` e `shared/email.ts`; telas em `/automacoes`; guia em `server/automacoes/README.md`). Entre o começo e o fim de dezembro de 2026 foram um produto separado. As tabelas sempre ficaram no schema `crm`. Os endereços antigos redirecionam e as rotas antigas continuam respondendo.
- O relógio de minuto (`/api/crm/internal/tick`) roda `src/products/plataforma/server/relogio.ts`.
- Telas em `frontend/` por domínio: `atendimento/` (caixa de entrada dividida em `InboxView`, `MenuAtendimento`, `CartaoConversa`, `Chat`, `PainelContato`, `pecas` e `pastas.ts`; canais, equipes, IA, horário), `contatos/`, `vendas/`, `integracoes/`, `automacoes/`, `relatorios/`, `configuracoes/`.

## Testes

`pnpm crm:atendimento-smoke` (no CI): webhooks do WhatsApp, Instagram e Messenger, assinatura, tokens cifrados, janela de 24 h e chamadas à Graph API. Com `INBOX_TEST_DB_URL`, testa também o caminho inteiro no banco e as regras de acesso. O CI monta esse banco do zero com `tests/base/test-db.sh` (stubs do Supabase em `supabase/tests/stubs.sql` + migrações).

## Vendas (dezembro de 2026)

- Lista de contatos e funil pela API v1 (filtros no servidor, ações em massa, visões salvas, negócios parados e próxima atividade no cartão).
- Regras automáticas de vendas (`server/vendas/regrasVendas.ts`), lembretes no sino do menu (`frontend/shell/Sino.tsx`, `/api/crm/avisos`, tabela `crm.notifications`; também leva os problemas dos canais) e por e-mail com resumo diário (`server/vendas/lembretes.ts`) e formulários de captura (`server/vendas/formularios.ts`, página pública `/f/<token>`, envio em `/api/crm/formulario/<token>`), todos no relógio de um minuto.
- Visibilidade "proprios" (cada vendedor vê os seus negócios e atividades; donos e administradores veem tudo), metas e relatório de vendas (`server/vendas/operacoesPacote.ts`).
- Testes: `crm:api-smoke`, `crm:vendas-smoke`, `crm:volume` (50 mil contatos) e `crm:ui` (Playwright).

## Servidor da Evolution API (WhatsApp por QR Code)

A Evolution precisa ficar ligada o tempo todo, então não roda na Vercel: é um servidor à parte com Docker (imagem `evoapicloud/evolution-api`), Postgres e Redis próprios e HTTPS na frente. Fixe uma versão testada em vez de `latest`.

1. No servidor: `AUTHENTICATION_API_KEY` longa e aleatória, `SERVER_URL` com o endereço HTTPS, `DATABASE_SAVE_DATA_NEW_MESSAGE=true` (o Otto baixa os arquivos recebidos pelo id da mensagem) e `CACHE_REDIS_ENABLED=true`. Não exponha Postgres nem Redis, e faça cópia do banco: ele tem as sessões dos números.
2. Da versão 2.4.0 em diante, ative a instalação no servidor de licenças da Evolution (`/manager/login`); antes disso ela responde 503.
3. Na Vercel: `INBOX_EVOLUTION_URL` e `INBOX_EVOLUTION_KEY`. O endereço dos avisos (`/api/crm/webhook/evolution`) e a assinatura são configurados pelo Otto em cada número. Trocar `INBOX_CREDENTIAL_KEY` invalida essas assinaturas: os números precisam ser desconectados e lidos de novo.
4. A licença pede que o uso da Evolution API seja visível: o aviso está no cartão de Canais; não remova.

`pnpm crm:qrcode-smoke` testa o caminho com um servidor de mentira, montado a partir do código-fonte da Evolution. Antes de liberar para clientes, confira com um servidor e um número de verdade.
