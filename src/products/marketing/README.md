# Marketing

Antes se chamava Social. Hoje: o editor de vídeo (a base do Otto), vídeos com IA, a biblioteca de sound effects, as Automações (jornadas, e-mail, SMS, WhatsApp, Instagram, públicos e resultados, sobre o motor e os contatos do CRM) e os Anúncios (gerenciador de anúncios da Meta). As notificações saíram em dezembro de 2026. Postar e agendar nas redes saiu em novembro de 2026 (migração `20261130100000_marketing_sem_posts`). Em dezembro de 2026 o produto Editor entrou aqui: o código veio de `src/products/editor` e as tabelas do schema `editor`, que deixou de existir (`20261201120000_editor_para_marketing.sql`).

## Onde fica

- Telas: `src/app/marketing`. O editor fica em `/marketing/editor` (início, com o menu) e `/marketing/editor/[id]` (projeto aberto, tela cheia); `/editor` e `/editor/...` redirecionam para lá. Com o menu (`(menu)/layout.tsx`): `/marketing/sound-effects`, `/marketing/videos`; `/marketing`, `/marketing/postar` e `/marketing/posts` levam ao editor.
- Editor de vídeo: `frontend/editor` (editor, linha do tempo, prévia com Remotion, exportação, versões, comentários, IA), `frontend/shell` (moldura com o menu do Otto, visual base, fontes e a ligação com a conta, usada também pelo Drive) e `frontend/lib` (cliente do Supabase no schema `marketing` e fila de gravação, usada também pelo Drive). Servidor: `server/editor` (`/api/marketing/editor/ia`, o Claude com as ações da linha do tempo; `/api/marketing/editor/legendas`, legendas automáticas). Os arquivos (vídeos, imagens e áudios) vêm do Drive (`src/products/drive`).
- Sound effects: `frontend/sounds`, lidos pelo servidor em `/api/marketing/sound-effects` (`server/soundEffects.ts`: consulta como a pessoa, com as mesmas políticas, e devolve URLs assinadas de uma hora). A tela mostra as categorias em dois grupos (Edição e Temas), carrega 40 efeitos por vez conforme a pessoa rola e busca no servidor, no título e nas tags. Os arquivos ficam no bucket privado `sound-effects` (uma pasta por categoria) e o catálogo na tabela `marketing.sound_effects` (`supabase/migrations/20261125150000_marketing_sound_effects.sql`), a mesma para todas as empresas. Quem é membro ativo de alguma empresa lê e toca por URL assinada (`marketing.can_use_sound_effects`, em `20261125160000_marketing_sound_effects_access.sql`); só o `service_role` inclui efeitos (arquivo no bucket + linha na tabela), pelo script `scripts/marketing/import-sound-effects.mjs`: busca no Epidemic Sound por categoria, baixa o MP3 e cadastra com o título e as tags exatamente como no Epidemic (`--apply` importa; sem ele, só lista; rodar de novo só acrescenta o que falta).
- Vídeos (`/marketing/videos`): vídeos gerados por IA. Tela em `frontend/videos` (galeria com Todos/Salvos/Meus, zoom e filtro; caixa de prompt com Formato, Duração, Modelo e Estilo; detalhe com baixar, enviar ao Drive, gerar variação, cancelar e excluir). Catálogo de modelos e regras do pedido e da cota em `shared/videoModels.ts` (testes em `videoModels.test.ts`, `npm run marketing:videos`). Servidor em `server/videos.ts` e rotas `/api/marketing/videos`, `/api/marketing/videos/[id]` e `/api/marketing/videos/referencia`: lê como a pessoa (`acesso.can_read`), grava só pelo servidor depois de conferir `acesso.can_write` e a cota mensal da empresa (`marketing.video_quotas`, padrão 5 min). Tabelas `marketing.video_generations` e `marketing.video_saves` e bucket privado `marketing-videos` (`supabase/migrations/20261126050000_marketing_videos.sql`). O provedor é plugável (`server/videoProviders`): hoje só o de demonstração, que entrega um clipe de `public/marketing/videos-demo` depois de alguns segundos; a integração real (fal.ai, Replicate, Runway…) implementa a mesma interface e entra com `VIDEO_PROVIDER`.
- Código: também `frontend/settings` (preferências de aparência, só no navegador).
- Automações e Anúncios: telas em `src/app/marketing/(automacao)` (menu do Otto, sem os estilos do editor). Antigos `/crm/automacoes`, `/crm/disparos` e `/crm/segmentos` redirecionam para Jornadas, WhatsApp e Públicos.
- Banco: schema `marketing` (criado como `social` em `20261119150000_social_schema.sql` e renomeado em `20261125140000_marketing_schema.sql`). Do editor: `marketing.video_projects` (o projeto inteiro em `data`), `marketing.video_project_versions` (versões manuais, automáticas, de exportação e de restauração; as automáticas são podadas por `marketing.podar_versoes_video`) e `marketing.video_comments` (comentários presos a um segundo do vídeo). O assistente (Claude e ChatGPT, ferramentas `video_`) usa as mesmas tabelas: `src/products/mcpcore/domains/video`.

## Acesso

O navegador fala direto com o Supabase, levando o token de sessão do Clerk. Cada linha tem `workspace_id`, que é o id da organização no Clerk (a mesma empresa do ERP). As políticas seguem os papéis do ERP (`shared.usuarios_empresas`), pelas funções do schema `acesso`:

- ler: membro ativo da empresa ativa no token (owner, admin, member ou viewer) — `acesso.can_read`;
- alterar: owner, admin ou member (viewer só lê) — `acesso.can_write`;
- membro suspenso ou removido, ou empresa desativada, não acessa nada. Os dados ficam guardados, como os do ERP.

Notificações com `user_id` são só da pessoa.

## Estado atual

Na seção Marketing do menu do Otto, em modo demonstração (tudo no navegador) até `NEXT_PUBLIC_EDITOR_REMOTE=1`. Para salvar no banco:

1. No Clerk do Cognito, ativar a integração com o Supabase (põe `role: authenticated` no token).
2. No Supabase do Cognito, adicionar o Clerk em Authentication → Third-party auth.
3. Na Vercel, definir `NEXT_PUBLIC_EDITOR_REMOTE=1`.

Testes: `npm run marketing:editor-ui` (tela), `npm run marketing:editor-regras`, `pnpm marketing:smoke` e `pnpm plugins:workspace-db-smoke`.
