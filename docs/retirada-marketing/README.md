# Retirada do Marketing, Analytics, Drive, Notas e Swipe (dezembro de 2026)

Saíram os produtos `marketing` (editor de vídeo, vídeos com IA, sound effects, Swipe e Anúncios da Meta), `analytics`, `drive` e `notas` (com Artefatos): telas, APIs, tarefas agendadas, ferramentas do chat, SDK dos sites (`otto.js`) e testes.

## O que ficou, e onde

- **Schema `acesso`:** as funções de permissão do CRM, das Automações e das chaves de API.
- **Bucket `drive` do Storage e as regras dele:** os anexos do atendimento (`<empresa>/crm/…`).
- **`/api/marketing/e` e `/api/marketing/ses`:** rastreio e avisos de e-mail das Automações; o endereço ficou por causa dos e-mails já enviados.
- **Chaves de API e conexão com o banco:** `src/products/plataforma/server` (`chaves.ts`, `pg.ts`); a tela é `frontend/ChavesView.tsx`.
- **Sino:** `shared.notificacoes`, no alto do menu, para todos os produtos.
- **Gatilho "Lead de anúncio" das jornadas:** jornadas antigas continuam abrindo, mas nada mais o dispara; não aparece para jornadas novas.

## Ordem da publicação

1. Aplicar `supabase/migrations/20261225100000_shared_notificacoes.sql` (só cria e copia).
2. Rodar `npm run erp:catalogo-teste` e tirar a versão de `PENDENTES` em `tests/base/catalogo-erp.test.ts`.
3. Publicar o código e conferir em produção: CRM, Automações, sino, Tokens e o conector do chat.
4. Guardar a cópia das tabelas e dos arquivos dos buckets `swipe` e `sound-effects`.
5. Na API do Supabase (Settings › API › Exposed schemas), tirar `marketing`, `drive` e `analytics`. Antes de apagar: um schema exposto que não existe derruba a API inteira, inclusive a do CRM.
6. Aplicar `limpeza-banco.sql`.
7. Esvaziar e apagar os buckets `swipe`, `sound-effects`, `notas` e `marketing-videos` pelo painel ou pela API do Storage. **Não** apagar o `drive`.
8. Tirar da Vercel as variáveis que só estes produtos usavam.
