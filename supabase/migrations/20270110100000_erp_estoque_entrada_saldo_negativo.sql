-- ES-03 (src/products/erp/regras/estoque.md): produto que ficou com saldo negativo e depois teve a permissão desligada aceita entradas.
-- Antes, qualquer entrada que não zerasse o negativo era recusada na conferência do fim da transação. Agora a recusa vale só para o que
-- piora o saldo: a alteração que diminui o disponível (físico menos reservado) e a saída. As demais conferências não mudam.
-- Só uma função; nenhuma tabela muda e nenhum registro é alterado. Para voltar atrás: recrie a função de 20261126030000.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION erp.validar_saldo_estoque_final()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  saldo erp.saldos_estoque%ROWTYPE;
  movimentos numeric;
  reservas numeric;
  ultimo erp.movimentacoes_estoque%ROWTYPE;
  negativo boolean;
  piora boolean;
  linha jsonb := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  anterior jsonb := CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
BEGIN
  SELECT * INTO saldo FROM erp.saldos_estoque WHERE empresa_id=(linha->>'empresa_id')::bigint
    AND produto_id=(linha->>'produto_id')::bigint AND local_estoque_id=(linha->>'local_estoque_id')::bigint;
  IF NOT FOUND THEN RAISE EXCEPTION 'Este produto ainda não tem saldo de estoque neste local.' USING ERRCODE='23514'; END IF;
  SELECT permite_estoque_negativo INTO negativo FROM erp.produtos WHERE empresa_id=saldo.empresa_id AND id=saldo.produto_id;
  SELECT COALESCE(sum(quantidade),0) INTO movimentos FROM erp.movimentacoes_estoque WHERE empresa_id=saldo.empresa_id AND produto_id=saldo.produto_id AND local_estoque_id=saldo.local_estoque_id;
  SELECT COALESCE(sum(quantidade-quantidade_atendida),0) INTO reservas FROM erp.reservas_estoque WHERE empresa_id=saldo.empresa_id AND produto_id=saldo.produto_id AND local_estoque_id=saldo.local_estoque_id AND status='ativa';
  SELECT * INTO ultimo FROM erp.movimentacoes_estoque WHERE empresa_id=saldo.empresa_id AND produto_id=saldo.produto_id AND local_estoque_id=saldo.local_estoque_id ORDER BY id DESC LIMIT 1;
  -- Toda reserva também altera o saldo na mesma transação; por isso a linha da reserva não decide se piorou.
  piora := CASE TG_TABLE_NAME
    WHEN 'movimentacoes_estoque' THEN (linha->>'quantidade')::numeric<0
    WHEN 'saldos_estoque' THEN (linha->>'quantidade_fisica')::numeric-(linha->>'quantidade_reservada')::numeric
      < COALESCE((anterior->>'quantidade_fisica')::numeric-(anterior->>'quantidade_reservada')::numeric,0)
    ELSE false END;
  IF saldo.quantidade_fisica <> movimentos OR saldo.quantidade_reservada <> reservas
    OR (NOT negativo AND piora AND saldo.quantidade_fisica < saldo.quantidade_reservada)
    OR saldo.quantidade_fisica::text IN ('NaN','Infinity','-Infinity')
    OR saldo.custo_medio::text IN ('NaN','Infinity','-Infinity')
    OR (ultimo.id IS NOT NULL AND (ultimo.saldo_apos <> saldo.quantidade_fisica OR ultimo.custo_medio_apos <> saldo.custo_medio)) THEN
    RAISE EXCEPTION 'O saldo de estoque não confere com os movimentos e as reservas.' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $function$;

COMMIT;
