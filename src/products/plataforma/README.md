# Plataforma

O que é comum a todos os produtos do Otto: a moldura das telas (menu lateral, cabeçalho do topo, seletor de empresa) e a **categoria da empresa**, que decide o que aparece no menu.

## Onde fica

- `shared/categorias.ts`: as categorias (`gestao`, `atendimento`, `clinica`, `completo`; `marketing` saiu em dezembro de 2026 e, se ainda estiver no banco, é lida como `completo`), as seções do menu de cada uma, na ordem, e onde o Otto abre (`/`). É a regra única, usada no navegador e no servidor.
- `frontend/shell/AppShell.tsx`: a moldura usada por ERP, CRM, Clínica e Configurações. `AppHeader.tsx` é o cabeçalho do topo (notificações, configurações, ajuda e conta).
- `frontend/nav/`: o menu lateral (`Sidebar.tsx` e `sidebar.module.css`), no visual da barra do Notion: no topo, recolher o menu, a caixa de entrada e o "Novo"; a busca (Ctrl+K); as **abas dos produtos** em ícones (Clínica, ERP e CRM — a aberta mostra o nome, como "Home" no Notion), só as da categoria da empresa; a lista do produto aberto; e no rodapé a empresa, ajuda e configurações. Produtos, seções e atalhos do "Novo" ficam em `secoes.ts`; cada item do ERP só aparece para perfis com a permissão (`useErpAccess`). Clicar numa aba abre o início daquele produto. As telas não têm barra no topo: a conta da pessoa fica no rodapé do menu e, com o menu fechado (ou no celular), um botão no canto de cima à esquerda (`shell/AbrirMenu.tsx`) abre o menu.
- `frontend/empresa/`: o seletor de empresa (com a categoria de cada uma e "Criar empresa"), `useEmpresaAtiva` (empresas da pessoa e a categoria da ativa) e o cartão "Categoria da empresa" das Configurações.
- `server/empresa.ts` e `/api/plataforma/empresas`: lista as empresas da pessoa com a categoria (GET) e muda a categoria da empresa ativa (PATCH, só owner e admin).
- `server/relogio.ts`: o relógio de um minuto (rota `/api/crm/internal/tick`, com `CRON_SECRET` ou `INBOX_TICK_SECRET`). Acorda as jornadas que esperam tempo, roda os gatilhos das automações, manda disparos agendados, reprocessa avisos da Meta, prazos e avaliações do atendimento, lembretes (do CRM e das consultas da Clínica), regras de vendas, webhooks de saída, pontuação, notas fiscais e, uma vez por hora, a saúde do atendimento (aviso no sino). Saiu do CRM em dezembro de 2026, porque serve a vários produtos.
- `server/apiV1.ts`: junta as operações do CRM e das Automações numa lista só (`OPERACOES`), que vira a API v1 (`/api/crm/v1`), a especificação OpenAPI, a documentação em `/desenvolvedores/crm`, o CLI e as ferramentas do conector. Cada produto mantém as suas operações.
- `server/chaves.ts`, `server/pg.ts`, `server/http.ts`, `frontend/ChavesView.tsx` e `/api/plataforma/chaves`: os tokens de API da empresa (Configurações › Tokens), usados pela API v1 do ERP e do CRM e pelo conector MCP para agentes (`/api/agentes/mcp`). Vieram do Analytics em dezembro de 2026, quando ele foi removido.
- `frontend/ui.tsx`: peças de tela comuns (página, cartão, aviso, botões e campo) usadas pelo CRM e pelas Automações.
- Banco: `shared.empresas.categoria` (`supabase/migrations/20261125190000_plataforma_categoria_empresa.sql`), padrão `completo`; a categoria `clinica` entrou em `20261225150000_clinica_agenda.sql`.

## Estado atual

A categoria é o **foco** da empresa: organiza o menu, os atalhos do "Novo" e a página inicial, mas não bloqueia telas, API nem plugin. Quando houver cobrança, uma tabela de assinaturas passa a definir o que fica liberado (bloqueio nas telas, na API, no banco e no plugin).
