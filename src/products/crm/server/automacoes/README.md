# Automações

Domínio do CRM: para quem usa, é o item **Automações** do menu dele. Reúne jornadas (estilo ManyChat), disparos de WhatsApp com modelos aprovados, e-mail pelo Amazon SES, SMS, respostas automáticas no Instagram, públicos e resultados. Usa os contatos, os canais e o envio do CRM; não tem contatos próprios.

## Onde fica

- **Telas:** `src/app/(crm)/automacoes` (item Automações do CRM no menu do Otto): `/automacoes/jornadas` (e `/jornadas/[id]`, o editor), `/whatsapp`, `/email`, `/sms`, `/instagram`, `/publicos`, `/resultados`. `/automacoes` leva a Jornadas. Os endereços antigos redirecionam (`next.config.ts`): `/marketing/automacoes/...`, `/crm/automacoes`, `/crm/disparos`, `/crm/segmentos`.
- **Componentes:** `src/products/crm/frontend/automacoes/` (editor de jornada `FlowEditor.tsx`, listas, públicos com `SegmentEditor.tsx`, modelos de e-mail, resultados). `api.ts`, na mesma pasta, chama as rotas.
- **Servidor** (esta pasta, `src/products/crm/server/automacoes/`):
  - `motor.ts`: o motor. Gatilhos (mensagem recebida, comentário, compra, formulário) começam uma execução, que anda pelo grafo publicado bloco a bloco e para esperando resposta ou tempo (o relógio acorda). Roda com a conexão de serviço. O bloco "Prioridade da conversa" muda a prioridade da conversa que começou a jornada (por exemplo, "urgente" quando a mensagem fala em reembolso), e a caixa de entrada pode ordenar por ela.
  - `gatilhos.ts`: fila de eventos que podem começar jornadas.
  - `disparos.ts`: disparos para um público, palavra de saída (SAIR).
  - `envio.ts`, `email.ts`, `sms.ts`: envio por canal, rastreio de abertura e clique.
  - `jornadas.ts`, `automacoes.ts`: regras das telas (modelos de jornada, configurações, domínio e marca do e-mail, resultados).
  - `operacoes.ts`: operações `disparos.listar` e `automacoes.listar` da API v1 e do conector (ferramentas `crm_listar_disparos` e `crm_listar_automacoes`, mesmo nome de antes).
  - `http.ts`: tratamento de erro das rotas (`AutomacaoError`).
- **Compartilhado** (em `src/products/crm/`): `shared/fluxos.ts` (tipos do grafo, horário de atendimento, `fill` para variáveis) e `shared/email.ts`.
- **Rotas:** `/api/automacoes/**`. `/api/marketing/automacoes/**`, `/api/crm/disparos/**` e `/api/crm/modelos/**` continuam respondendo (reescritas no `next.config.ts`). Ficam com os nomes antigos, por estarem em links já enviados ou cadastrados fora: o pixel e o clique do e-mail (`/api/marketing/e/a` e `/e/c`), os eventos do SES (`/api/marketing/ses/eventos`) e o descadastro (`/api/crm/sair`).
- **Banco:** schema `crm`, como o resto do produto (`flows`, `flow_runs`, `broadcasts`, `segments`…).

## Quem importa quem

- As automações importam os outros domínios do CRM (contatos, canais, envio, segmentos).
- Os outros domínios chamam as automações só por `motor`, `disparos`, `gatilhos` e `email` (e `shared/fluxos`). O teste `tests/base/dependencias.test.ts` confere.
- O relógio de minuto (`src/products/plataforma/server/relogio.ts`) acorda as execuções que esperam tempo e manda os disparos.

## Testes

`npm run automacoes:smoke` (banco), dentro de `test:regras` e `test:banco`.
