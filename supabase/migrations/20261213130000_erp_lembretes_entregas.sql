-- Lembretes de cobrança enviados de verdade (e-mail; WhatsApp por link pronto), separação e entrega das vendas
-- e a opção de emitir a NF-e automaticamente ao confirmar a venda.

CREATE TABLE IF NOT EXISTS erp.lembretes_cobranca_config (
  empresa_id bigint PRIMARY KEY REFERENCES shared.empresas(id) ON DELETE CASCADE,
  ativo boolean NOT NULL DEFAULT false,
  dias_antes integer[] NOT NULL DEFAULT ARRAY[3],
  no_vencimento boolean NOT NULL DEFAULT true,
  dias_depois integer[] NOT NULL DEFAULT ARRAY[1, 7],
  enviar_email boolean NOT NULL DEFAULT true,
  preparar_whatsapp boolean NOT NULL DEFAULT true,
  assunto text NOT NULL DEFAULT 'Lembrete de pagamento: {descricao}',
  mensagem text NOT NULL DEFAULT E'Olá, {cliente}.\n\nEste é um lembrete da parcela de {valor} com vencimento em {vencimento} ({situacao}).\n\nReferência: {descricao}.\n\nSe já pagou, por favor desconsidere esta mensagem.\n\n{empresa}',
  responder_para text,
  atualizado_por bigint,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lembretes_dias_antes_validos CHECK (dias_antes <@ ARRAY[1,2,3,4,5,6,7,10,15,30]::integer[]),
  CONSTRAINT lembretes_dias_depois_validos CHECK (dias_depois <@ ARRAY[1,2,3,5,7,10,15,20,30,45,60,90]::integer[]),
  CONSTRAINT lembretes_assunto_tamanho CHECK (length(assunto) BETWEEN 3 AND 200),
  CONSTRAINT lembretes_mensagem_tamanho CHECK (length(mensagem) BETWEEN 10 AND 4000)
);

CREATE TABLE IF NOT EXISTS erp.lembretes_cobranca_envios (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_id bigint NOT NULL REFERENCES shared.empresas(id) ON DELETE CASCADE,
  parcela_id bigint NOT NULL,
  momento integer NOT NULL,
  canal text NOT NULL CHECK (canal IN ('email', 'whatsapp')),
  destinatario text,
  status text NOT NULL CHECK (status IN ('enviado', 'falha', 'preparado', 'sem_contato', 'aberto_whatsapp')),
  erro text,
  manual boolean NOT NULL DEFAULT false,
  referencia_externa text,
  enviado_por bigint,
  enviado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (empresa_id, parcela_id) REFERENCES erp.contas_receber_parcelas(empresa_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS lembretes_envio_automatico_unico ON erp.lembretes_cobranca_envios (empresa_id, parcela_id, momento, canal) WHERE NOT manual;
CREATE INDEX IF NOT EXISTS lembretes_envios_empresa_data ON erp.lembretes_cobranca_envios (empresa_id, enviado_em DESC);

ALTER TABLE erp.lembretes_cobranca_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp.lembretes_cobranca_envios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lembretes_config_select ON erp.lembretes_cobranca_config;
CREATE POLICY lembretes_config_select ON erp.lembretes_cobranca_config FOR SELECT TO erp_runtime USING (shared.has_erp_capability(empresa_id, 'erp.financeiro.visualizar'));
DROP POLICY IF EXISTS lembretes_config_write ON erp.lembretes_cobranca_config;
CREATE POLICY lembretes_config_write ON erp.lembretes_cobranca_config FOR ALL TO erp_runtime USING (shared.has_erp_capability(empresa_id, 'erp.financeiro.gerenciar')) WITH CHECK (shared.has_erp_capability(empresa_id, 'erp.financeiro.gerenciar'));
DROP POLICY IF EXISTS lembretes_envios_select ON erp.lembretes_cobranca_envios;
CREATE POLICY lembretes_envios_select ON erp.lembretes_cobranca_envios FOR SELECT TO erp_runtime USING (shared.has_erp_capability(empresa_id, 'erp.financeiro.visualizar'));
DROP POLICY IF EXISTS lembretes_envios_insert ON erp.lembretes_cobranca_envios;
CREATE POLICY lembretes_envios_insert ON erp.lembretes_cobranca_envios FOR INSERT TO erp_runtime WITH CHECK (shared.has_erp_capability(empresa_id, 'erp.financeiro.gerenciar'));
GRANT SELECT, INSERT, UPDATE, DELETE ON erp.lembretes_cobranca_config TO erp_runtime;
GRANT SELECT, INSERT ON erp.lembretes_cobranca_envios TO erp_runtime;
GRANT ALL ON erp.lembretes_cobranca_config, erp.lembretes_cobranca_envios TO service_role;

ALTER TABLE erp.vendas
  ADD COLUMN IF NOT EXISTS entrega_status text NOT NULL DEFAULT 'pendente',
  ADD COLUMN IF NOT EXISTS codigo_rastreio text,
  ADD COLUMN IF NOT EXISTS url_rastreio text,
  ADD COLUMN IF NOT EXISTS separado_em timestamptz,
  ADD COLUMN IF NOT EXISTS despachado_em timestamptz,
  ADD COLUMN IF NOT EXISTS entregue_em timestamptz,
  ADD COLUMN IF NOT EXISTS entrega_observacao text;
DO $$ BEGIN
  ALTER TABLE erp.vendas ADD CONSTRAINT vendas_entrega_status_valido CHECK (entrega_status IN ('pendente', 'separado', 'despachado', 'entregue', 'retirado', 'nao_aplicavel'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE erp.vendas ADD CONSTRAINT vendas_codigo_rastreio_tamanho CHECK (codigo_rastreio IS NULL OR length(codigo_rastreio) <= 80);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS vendas_entrega_pendente ON erp.vendas (empresa_id, entrega_status) WHERE status = 'confirmada' AND excluido_em IS NULL;

ALTER TABLE erp.configuracoes_fiscais ADD COLUMN IF NOT EXISTS emitir_nota_ao_confirmar boolean NOT NULL DEFAULT false;

UPDATE erp.vendas SET entrega_status = CASE WHEN atendimento_status = 'nao_aplicavel' THEN 'nao_aplicavel' ELSE 'entregue' END,
  entregue_em = CASE WHEN atendimento_status = 'nao_aplicavel' THEN NULL ELSE coalesce(atendida_em, confirmada_em) END
WHERE entrega_status = 'pendente' AND status = 'confirmada' AND atendimento_status IN ('atendido', 'nao_aplicavel') AND confirmada_em < '2026-12-13';

CREATE OR REPLACE FUNCTION erp.venda_entrega_sem_produto() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.atendimento_status = 'nao_aplicavel' AND NEW.entrega_status = 'pendente' THEN NEW.entrega_status := 'nao_aplicavel'; END IF;
  IF NEW.atendimento_status <> 'nao_aplicavel' AND NEW.entrega_status = 'nao_aplicavel' AND NEW.status = 'confirmada' THEN NEW.entrega_status := 'pendente'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS venda_entrega_sem_produto ON erp.vendas;
CREATE TRIGGER venda_entrega_sem_produto BEFORE INSERT OR UPDATE OF atendimento_status ON erp.vendas FOR EACH ROW EXECUTE FUNCTION erp.venda_entrega_sem_produto();

CREATE OR REPLACE FUNCTION erp.vendedor_do_usuario(p_empresa bigint) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT e.id FROM erp.entidades e
  JOIN shared.usuarios u ON u.id = nullif(current_setting('app.erp_user_id', true), '')::bigint AND lower(u.email) = lower(e.email)
  WHERE e.empresa_id = p_empresa AND p_empresa = nullif(current_setting('app.erp_empresa_id', true), '')::bigint
    AND e.eh_vendedor AND e.excluido_em IS NULL AND coalesce(e.email, '') <> ''
  ORDER BY e.ativo DESC, e.id LIMIT 1
$$;
REVOKE ALL ON FUNCTION erp.vendedor_do_usuario(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp.vendedor_do_usuario(bigint) TO erp_runtime, service_role;
