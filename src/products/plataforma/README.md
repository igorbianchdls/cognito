# Plataforma

O que é comum a todos os produtos do Otto: a moldura das telas (menu lateral, cabeçalho do topo, seletor de empresa) e a **categoria da empresa**, que decide o que aparece no menu.

## Onde fica

- `shared/categorias.ts`: as categorias (`marketing`, `gestao`, `atendimento`, `completo`), as seções do menu de cada uma, na ordem, e onde o Otto abre (`/`). É a regra única, usada no navegador e no servidor.
- `frontend/shell/AppShell.tsx`: a moldura usada por todas as telas.
- `frontend/nav/`: o menu lateral (`Sidebar.tsx` e `sidebar.module.css`), no visual da barra do Notion: no topo, recolher o menu, o sino (`Sino.tsx`) e o "Novo"; a busca (Ctrl+K); as **abas dos produtos** em ícones (ERP, Automações, Atendimento, CRM — a aberta mostra o nome, como "Home" no Notion), só as da categoria da empresa; a lista do produto aberto (no Atendimento, pastas, caixas e etiquetas); e no rodapé a empresa, ajuda e configurações. Produtos, seções e atalhos do "Novo" ficam em `secoes.ts`; cada item do ERP só aparece para perfis com a permissão (`useErpAccess`). Clicar numa aba abre o início daquele produto. As telas não têm barra no topo: a conta da pessoa fica no rodapé do menu e, com o menu fechado (ou no celular), um botão no canto de cima à esquerda (`shell/AbrirMenu.tsx`) abre o menu.
- `frontend/empresa/`: o seletor de empresa (com a categoria de cada uma e "Criar empresa"), `useEmpresaAtiva` (empresas da pessoa e a categoria da ativa) e o cartão "Categoria da empresa" das Configurações.
- `server/empresa.ts` e `/api/plataforma/empresas`: lista as empresas da pessoa com a categoria (GET) e muda a categoria da empresa ativa (PATCH, só owner e admin).
- `server/relogio.ts`: o relógio de um minuto (rota `/api/crm/internal/tick`, com `CRON_SECRET` ou `INBOX_TICK_SECRET`). Acorda as jornadas que esperam tempo, roda os gatilhos de marketing, manda disparos agendados, reprocessa avisos da Meta, prazos e avaliações do atendimento, lembretes, regras de vendas, webhooks de saída, pontuação, notas fiscais e, uma vez por hora, a saúde do atendimento (aviso no sino). Saiu do CRM em dezembro de 2026, porque serve a vários produtos.
- `server/apiV1.ts`: junta as operações do CRM e das Automações numa lista só (`OPERACOES`), que vira a API v1 (`/api/crm/v1`), a especificação OpenAPI, a documentação em `/desenvolvedores/crm`, o CLI e as ferramentas do conector. Cada produto mantém as suas operações.
- `server/chaves.ts`, `/api/plataforma/chaves` e `frontend/ChavesView.tsx`: as chaves de API (Configurações › Tokens), usadas pelas APIs v1 e pelo conector. `server/pg.ts` é a conexão com o banco, como a pessoa ou como o servidor.
- `server/avisos.ts` e `/api/plataforma/avisos`: o sino (`shared.notificacoes`): avisos da pessoa na empresa ativa.
- Banco: `shared.empresas.categoria` (`supabase/migrations/20261125190000_plataforma_categoria_empresa.sql`), padrão `completo`.

## Estado atual

A categoria é o **foco** da empresa: organiza o menu, os atalhos do "Novo" e a página inicial, mas não bloqueia telas, API nem plugin. Quando houver cobrança, uma tabela de assinaturas passa a definir o que fica liberado (bloqueio nas telas, na API, no banco e no plugin).
