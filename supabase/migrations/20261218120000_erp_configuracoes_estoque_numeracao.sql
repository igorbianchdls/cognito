-- Configurações › Estoque: padrão de "Permitir estoque negativo" dos produtos novos.
-- Configurações › Vendas: próximo número da venda e do orçamento no ano (como no Conta Azul).
ALTER TABLE erp.configuracoes_empresa ADD COLUMN IF NOT EXISTS estoque_negativo_padrao boolean NOT NULL DEFAULT false;

-- erp.numeracoes não é acessível ao runtime: leitura e ajuste passam por estas funções, que conferem a empresa e a permissão.
CREATE OR REPLACE FUNCTION erp.numeracao_vendas(empresa_id bigint)
RETURNS TABLE(tipo text, prefixo text, ano integer, proximo bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $$
#variable_conflict use_column
DECLARE
  v_empresa bigint := numeracao_vendas.empresa_id;
  v_ano integer := extract(year FROM erp.hoje())::integer;
BEGIN
  IF v_empresa IS DISTINCT FROM shared.erp_empresa_contexto() OR NOT shared.has_erp_capability(v_empresa, 'erp.vendas.visualizar') THEN
    RAISE EXCEPTION 'Seu perfil não permite ver a numeração.' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT x.tipo, x.prefixo, v_ano, coalesce(n.proximo, 1)
    FROM (VALUES ('venda', 'VEN'), ('orcamento', 'ORC')) AS x(tipo, prefixo)
    LEFT JOIN erp.numeracoes n ON n.empresa_id = v_empresa AND n.tipo = x.tipo AND n.ano = v_ano;
END
$$;

CREATE OR REPLACE FUNCTION erp.definir_proximo_numero(empresa_id bigint, tipo text, proximo bigint)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $$
#variable_conflict use_column
DECLARE
  v_empresa bigint := definir_proximo_numero.empresa_id;
  v_tipo text := definir_proximo_numero.tipo;
  v_proximo bigint := definir_proximo_numero.proximo;
  v_ano integer := extract(year FROM erp.hoje())::integer;
BEGIN
  IF v_empresa IS DISTINCT FROM shared.erp_empresa_contexto() OR NOT shared.has_erp_capability(v_empresa, 'erp.configuracoes.gerenciar') THEN
    RAISE EXCEPTION 'Seu perfil não permite mudar a numeração.' USING ERRCODE='42501';
  END IF;
  IF v_tipo NOT IN ('venda', 'orcamento') THEN RAISE EXCEPTION 'Tipo de numeração inválido.' USING ERRCODE='22023'; END IF;
  IF v_proximo IS NULL OR v_proximo < 1 OR v_proximo > 99999999 THEN RAISE EXCEPTION 'O próximo número precisa estar entre 1 e 99999999.' USING ERRCODE='22023'; END IF;
  -- Número já usado não se repete: erp.proximo_numero pula os que existirem.
  INSERT INTO erp.numeracoes AS n (empresa_id, tipo, ano, proximo) VALUES (v_empresa, v_tipo, v_ano, v_proximo)
  ON CONFLICT (empresa_id, tipo, ano) DO UPDATE SET proximo = EXCLUDED.proximo, atualizado_em = now();
  RETURN v_proximo;
END
$$;

REVOKE ALL ON FUNCTION erp.numeracao_vendas(bigint), erp.definir_proximo_numero(bigint, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp.numeracao_vendas(bigint), erp.definir_proximo_numero(bigint, text, bigint) TO erp_runtime, service_role;
