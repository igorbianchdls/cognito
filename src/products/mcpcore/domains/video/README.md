# Ferramentas de vídeo (video_)

As ferramentas `video_` (`tools/catalog.ts`: listar projetos, ler um projeto com os comentários abertos e editar seguindo-os) deixam o Claude e o ChatGPT trabalharem nos projetos do editor de vídeo do Marketing:

- Executa como a pessoa (`../workspace/server/database.ts`: papel `authenticated` com usuário e organização do Clerk), então as políticas do schema `marketing` decidem o acesso: quem só visualiza não altera, outra empresa não aparece.
- `server/projects.ts`: lê e grava projetos em `marketing.video_projects`, guardando a versão anterior em `marketing.video_project_versions` e uma revisão nova (`data.rev`), que o editor aberto percebe e carrega (Ctrl+Z desfaz).
- `server/convert.ts`: o projeto em segundos e campos em português, nos dois sentidos.
- `../workspace/server/media.ts` (compartilhado com Drive e CRM): traz arquivos de links públicos para o Drive (só https público, até 50 MB), lendo formato, duração e tamanho do próprio arquivo.

As edições usam as mesmas funções do editor (`src/products/marketing/frontend/editor/project/ops.ts`, `presets.ts`, `templates.ts`), sem nada do navegador.

Teste: `pnpm marketing:smoke` (no CI).
