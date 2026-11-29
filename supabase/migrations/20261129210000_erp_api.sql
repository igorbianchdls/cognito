-- API v1 do ERP: as chaves de API também valem para o ERP (escopos erp:leitura e erp:escrita) e as gravações da API
-- aceitam Idempotency-Key em todas as rotas: o mesmo pedido repetido (ex.: depois de um tempo esgotado) devolve a
-- mesma resposta em vez de gravar de novo. Só o servidor lê e grava a tabela de repetição.
BEGIN;

ALTER TABLE chaves.chaves_api DROP CONSTRAINT chaves_api_escopos_check;
ALTER TABLE chaves.chaves_api ADD CONSTRAINT chaves_api_escopos_check
  CHECK (escopos <@ ARRAY['analytics:leitura', 'analytics:escrita', 'erp:leitura', 'erp:escrita']::text[] AND cardinality(escopos) >= 1);

CREATE TABLE chaves.repeticoes (
  empresa text NOT NULL,
  usuario text NOT NULL,
  chave text NOT NULL CHECK (char_length(chave) BETWEEN 1 AND 200),
  operacao text NOT NULL,
  impressao text NOT NULL,
  status int,
  corpo jsonb,
  criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa, usuario, chave)
);
CREATE INDEX ON chaves.repeticoes (criado_em);
ALTER TABLE chaves.repeticoes ENABLE ROW LEVEL SECURITY;
GRANT ALL ON chaves.repeticoes TO service_role;

-- Rascunhos das ferramentas do conector que nascem da API v1: a prévia guarda o pedido; a confirmação (com o
-- rascunho_id, pela mesma pessoa e empresa, em até 30 minutos, uma vez só) executa exatamente o que foi mostrado.
CREATE TABLE chaves.rascunhos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa text NOT NULL,
  usuario text NOT NULL,
  ferramenta text NOT NULL,
  chave_operacao uuid NOT NULL,
  dados jsonb NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  usado_em timestamptz
);
CREATE INDEX ON chaves.rascunhos (criado_em);
ALTER TABLE chaves.rascunhos ENABLE ROW LEVEL SECURITY;
GRANT ALL ON chaves.rascunhos TO service_role;

COMMIT;
