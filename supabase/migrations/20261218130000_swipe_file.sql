-- Swipe File (Marketing › Swipe): anúncios guardados pela equipe, em pastas, por empresa (workspace_id = organização do
-- Clerk, como marketing.ads_*). Entram por arquivo enviado (vídeo ou imagem) e, depois, por link da Biblioteca de Anúncios.
-- As tabelas são lidas e gravadas pelo servidor (service_role); a permissão de cada pessoa é conferida no servidor
-- (acesso.can_read / acesso.can_write), como nos Anúncios do Marketing.
BEGIN;

CREATE SCHEMA IF NOT EXISTS swipe;
REVOKE ALL ON SCHEMA swipe FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA swipe TO service_role;

CREATE TABLE swipe.anuncios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  origem text NOT NULL CHECK (origem IN ('upload', 'link')),
  plataforma text NOT NULL DEFAULT 'outra' CHECK (plataforma IN ('facebook', 'instagram', 'tiktok', 'youtube', 'linkedin', 'google', 'outra')),
  id_externo text,
  marca text NOT NULL DEFAULT '' CHECK (char_length(marca) <= 120),
  titulo text NOT NULL DEFAULT '' CHECK (char_length(titulo) <= 255),
  texto text NOT NULL DEFAULT '' CHECK (char_length(texto) <= 5000),
  cta text NOT NULL DEFAULT '' CHECK (char_length(cta) <= 60),
  link_destino text CHECK (link_destino IS NULL OR char_length(link_destino) <= 2000),
  link_origem text CHECK (link_origem IS NULL OR char_length(link_origem) <= 2000),
  formato text NOT NULL CHECK (formato IN ('video', 'imagem', 'carrossel')),
  iniciado_em date,
  encerrado_em date,
  dados jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_por text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em timestamptz,
  CONSTRAINT swipe_anuncios_datas CHECK (encerrado_em IS NULL OR iniciado_em IS NULL OR encerrado_em >= iniciado_em)
);
-- O mesmo anúncio da mesma plataforma não entra duas vezes na mesma empresa.
CREATE UNIQUE INDEX swipe_anuncios_externo ON swipe.anuncios (workspace_id, plataforma, id_externo) WHERE id_externo IS NOT NULL AND excluido_em IS NULL;
CREATE INDEX swipe_anuncios_lista ON swipe.anuncios (workspace_id, criado_em DESC) WHERE excluido_em IS NULL;

CREATE TABLE swipe.midias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  anuncio_id uuid NOT NULL REFERENCES swipe.anuncios (id) ON DELETE CASCADE,
  ordem int NOT NULL DEFAULT 0 CHECK (ordem >= 0),
  tipo text NOT NULL CHECK (tipo IN ('video', 'imagem')),
  caminho text NOT NULL CHECK (char_length(caminho) <= 500),
  tamanho_bytes bigint CHECK (tamanho_bytes IS NULL OR tamanho_bytes >= 0),
  mime text NOT NULL CHECK (char_length(mime) <= 100),
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (anuncio_id, ordem)
);
CREATE INDEX swipe_midias_empresa ON swipe.midias (workspace_id);

CREATE TABLE swipe.pastas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 1 AND 80),
  criado_por text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em timestamptz
);
CREATE UNIQUE INDEX swipe_pastas_nome ON swipe.pastas (workspace_id, lower(btrim(nome))) WHERE excluido_em IS NULL;

-- Um anúncio pode estar em várias pastas; sem pasta, fica só em "Todos".
CREATE TABLE swipe.salvos (
  workspace_id text NOT NULL,
  anuncio_id uuid NOT NULL REFERENCES swipe.anuncios (id) ON DELETE CASCADE,
  pasta_id uuid NOT NULL REFERENCES swipe.pastas (id) ON DELETE CASCADE,
  salvo_por text NOT NULL,
  salvo_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (anuncio_id, pasta_id)
);
CREATE INDEX swipe_salvos_pasta ON swipe.salvos (pasta_id, salvo_em DESC);

-- Anotação e etiquetas da equipe ficam no próprio anúncio.
ALTER TABLE swipe.anuncios
  ADD COLUMN anotacao text NOT NULL DEFAULT '' CHECK (char_length(anotacao) <= 2000),
  ADD COLUMN etiquetas text[] NOT NULL DEFAULT '{}' CHECK (cardinality(etiquetas) <= 20);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['anuncios', 'midias', 'pastas', 'salvos'] LOOP
    EXECUTE format('ALTER TABLE swipe.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON swipe.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON swipe.%I TO service_role', t);
  END LOOP;
END $$;

-- Arquivos do Swipe File: bucket privado (URLs assinadas de 1 hora), vídeos de até 500 MB.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('swipe', 'swipe', false, 524288000, ARRAY['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'])
ON CONFLICT (id) DO NOTHING;

COMMIT;
