-- Marketing → Anúncios: gerenciador de anúncios da Meta (Facebook e Instagram), no mesmo app da Meta do CRM.
--   * Até a Meta liberar o app (verificação e revisão), tudo roda em modo simulado: as telas funcionam de ponta a ponta,
--     nada é criado na Meta e nenhum centavo é gasto. O modo real liga só por configuração do servidor (META_ADS_MODO).
--   * Só o servidor lê e grava (custos são visíveis só para dono e administrador): authenticated não tem acesso direto.
--   * O token da Meta fica lacrado (AES-256-GCM, chave só no servidor) em marketing_private.ads_tokens.
--   * Campanhas nascem pausadas; ativar ou mudar orçamento pede prévia e confirmação, dentro do limite diário da empresa.
--   * Para desfazer: DROP SCHEMA marketing_private CASCADE; e DROP TABLE marketing.ads_* CASCADE;
BEGIN;

CREATE SCHEMA IF NOT EXISTS marketing_private;
REVOKE ALL ON SCHEMA marketing_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA marketing_private TO service_role;

-- Conexão da empresa com a Meta: conta de anúncios, página e Instagram escolhidos, e o limite de gasto por dia.
CREATE TABLE marketing.ads_conexoes (
  workspace_id text PRIMARY KEY,
  modo text NOT NULL CHECK (modo IN ('simulado', 'real')),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'conectado', 'erro')),
  meta_usuario text,
  opcoes jsonb NOT NULL DEFAULT '{}',
  conta_id text, conta_nome text, moeda text NOT NULL DEFAULT 'BRL',
  pagina_id text, pagina_nome text,
  instagram_id text, instagram_nome text,
  pixel_id text,
  limite_diario numeric(12, 2) CHECK (limite_diario IS NULL OR limite_diario BETWEEN 1 AND 1000000),
  conectado_por text, conectado_em timestamptz,
  sincronizado_em timestamptz,
  erro text,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE marketing_private.ads_tokens (
  workspace_id text PRIMARY KEY,
  token text NOT NULL,
  expira_em timestamptz,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

-- Criativos: imagens e vídeos do Editor, de Vídeos, do Drive ou de um link, com textos e os recortes por formato.
CREATE TABLE marketing.ads_criativos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  nome text NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 120),
  tipo text NOT NULL CHECK (tipo IN ('imagem', 'video')),
  origem text NOT NULL CHECK (origem IN ('editor', 'video', 'drive', 'link')),
  ref text,
  midia_url text NOT NULL,
  formatos jsonb NOT NULL DEFAULT '{}',
  texto text NOT NULL DEFAULT '' CHECK (char_length(texto) <= 2000),
  titulo text NOT NULL DEFAULT '' CHECK (char_length(titulo) <= 255),
  link text,
  cta text NOT NULL DEFAULT 'LEARN_MORE',
  criado_por text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em timestamptz
);
CREATE INDEX ON marketing.ads_criativos (workspace_id, criado_em DESC) WHERE excluido_em IS NULL;

-- Públicos de anúncio: personalizados (contatos de um público do CRM, com e-mail e telefone em hash) e semelhantes.
CREATE TABLE marketing.ads_publicos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  nome text NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 120),
  tipo text NOT NULL CHECK (tipo IN ('personalizado', 'semelhante')),
  segmento_id uuid,
  base_id uuid REFERENCES marketing.ads_publicos (id) ON DELETE SET NULL,
  pais text NOT NULL DEFAULT 'BR',
  percentual int CHECK (percentual IS NULL OR percentual BETWEEN 1 AND 10),
  meta_id text,
  enviados int NOT NULL DEFAULT 0,
  tamanho int,
  auto_sync boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pronto', 'erro')),
  erro text,
  sincronizado_em timestamptz,
  criado_por text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON marketing.ads_publicos (workspace_id);

-- Campanhas (espelho do que está na Meta, ou o simulado): campanha, conjunto e anúncio de uma vez.
CREATE TABLE marketing.ads_campanhas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  simulada boolean NOT NULL,
  conta_id text NOT NULL,
  meta_id text, conjunto_meta_id text, criativo_meta_id text, anuncio_meta_id text,
  nome text NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 200),
  objetivo text NOT NULL CHECK (objetivo IN ('leads', 'trafego', 'vendas', 'reconhecimento', 'engajamento', 'mensagens')),
  status text NOT NULL DEFAULT 'pausada' CHECK (status IN ('pausada', 'ativa', 'em_revisao', 'rejeitada', 'concluida', 'arquivada', 'erro')),
  orcamento_diario numeric(12, 2) NOT NULL CHECK (orcamento_diario >= 1),
  inicio date NOT NULL,
  fim date CHECK (fim IS NULL OR fim >= inicio),
  publico jsonb NOT NULL DEFAULT '{}',
  posicionamentos jsonb NOT NULL DEFAULT '{}',
  criativo_id uuid REFERENCES marketing.ads_criativos (id) ON DELETE SET NULL,
  formulario_id text,
  erro text,
  criado_por text NOT NULL,
  confirmado_por text, confirmado_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON marketing.ads_campanhas (workspace_id, criado_em DESC);
CREATE UNIQUE INDEX ON marketing.ads_campanhas (workspace_id, meta_id) WHERE meta_id IS NOT NULL;

-- Números por dia de cada campanha (gasto, alcance, cliques, leads, compras pelo pixel).
CREATE TABLE marketing.ads_metricas (
  campanha_id uuid NOT NULL REFERENCES marketing.ads_campanhas (id) ON DELETE CASCADE,
  workspace_id text NOT NULL,
  dia date NOT NULL,
  gasto numeric(12, 2) NOT NULL DEFAULT 0,
  impressoes int NOT NULL DEFAULT 0,
  alcance int NOT NULL DEFAULT 0,
  cliques int NOT NULL DEFAULT 0,
  leads int NOT NULL DEFAULT 0,
  compras int NOT NULL DEFAULT 0,
  valor_compras numeric(12, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (campanha_id, dia)
);
CREATE INDEX ON marketing.ads_metricas (workspace_id, dia);

-- Formulários de lead da Meta ligados ao CRM: cada lead vira contato (com etiqueta) e pode entrar numa jornada.
CREATE TABLE marketing.ads_formularios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  meta_id text NOT NULL,
  nome text NOT NULL,
  pagina_id text,
  etiqueta text,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, meta_id)
);
CREATE TABLE marketing.ads_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  formulario_meta_id text NOT NULL,
  lead_meta_id text NOT NULL UNIQUE,
  campanha_meta_id text,
  contato_id uuid,
  dados jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'recebido' CHECK (status IN ('recebido', 'no_crm', 'erro')),
  erro text,
  recebido_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON marketing.ads_leads (workspace_id, recebido_em DESC);

-- Regras automáticas: pausar ou avisar quando o custo por lead, o gasto ou o retorno passam do limite.
CREATE TABLE marketing.ads_regras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  nome text NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 120),
  campanha_id uuid REFERENCES marketing.ads_campanhas (id) ON DELETE CASCADE,
  metrica text NOT NULL CHECK (metrica IN ('cpl', 'gasto', 'ctr', 'roas', 'cpc')),
  operador text NOT NULL CHECK (operador IN ('maior', 'menor')),
  valor numeric(12, 4) NOT NULL,
  janela_dias int NOT NULL DEFAULT 3 CHECK (janela_dias BETWEEN 1 AND 30),
  acao text NOT NULL CHECK (acao IN ('pausar', 'avisar')),
  ativo boolean NOT NULL DEFAULT true,
  ultima_execucao timestamptz,
  criado_por text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON marketing.ads_regras (workspace_id);

-- Vendas do ERP e leads enviados à Meta como conversões (API de Conversões), uma vez cada.
CREATE TABLE marketing.ads_conversoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  origem text NOT NULL CHECK (origem IN ('erp_venda', 'lead', 'crm_compra')),
  ref text NOT NULL,
  evento text NOT NULL,
  valor numeric(12, 2),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviado', 'erro', 'ignorado')),
  erro text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  enviado_em timestamptz,
  UNIQUE (workspace_id, origem, ref)
);
CREATE TABLE marketing.ads_cursor (workspace_id text PRIMARY KEY, ultima_venda timestamptz NOT NULL DEFAULT now());

-- Histórico do que foi feito (quem criou, ativou, pausou, mudou orçamento; regras automáticas).
CREATE TABLE marketing.ads_acoes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  campanha_id uuid REFERENCES marketing.ads_campanhas (id) ON DELETE CASCADE,
  acao text NOT NULL,
  detalhe jsonb NOT NULL DEFAULT '{}',
  por text NOT NULL,
  em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON marketing.ads_acoes (workspace_id, em DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ads_conexoes', 'ads_criativos', 'ads_publicos', 'ads_campanhas', 'ads_metricas', 'ads_formularios', 'ads_leads', 'ads_regras', 'ads_conversoes', 'ads_cursor', 'ads_acoes'] LOOP
    EXECUTE format('ALTER TABLE marketing.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON marketing.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON marketing.%I TO service_role', t);
  END LOOP;
END $$;
ALTER TABLE marketing_private.ads_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON marketing_private.ads_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON marketing_private.ads_tokens TO service_role;

COMMIT;
