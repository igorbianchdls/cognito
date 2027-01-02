-- GE-41: venda de mes fechado pode ser entregue e compra de mes fechado pode ser recebida. Aprovado por quem usa o ERP em 02/01/2027.
CREATE OR REPLACE FUNCTION erp.validar_periodo_comercial_financeiro()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  anterior jsonb;
  posterior jsonb;
  registro jsonb;
  registros jsonb[];
  pai jsonb;
  empresa bigint;
  tipo text;
  pai_id bigint;
  tabela_pai text;
  coluna_pai text;
  coluna_parcela text;
  pago numeric;
BEGIN
  IF TG_OP <> 'INSERT' THEN anterior := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN posterior := to_jsonb(NEW); END IF;
  empresa := COALESCE((posterior->>'empresa_id')::bigint,(anterior->>'empresa_id')::bigint);
  IF TG_OP = 'UPDATE' AND (anterior->>'empresa_id') IS DISTINCT FROM (posterior->>'empresa_id') THEN
    RAISE EXCEPTION 'O registro não pode mudar de empresa.' USING ERRCODE='23514';
  END IF;
  PERFORM erp.travar_periodo_empresa(empresa, false);

  -- Status de recebimento e resumos podem evoluir ao pagar hoje uma divida antiga.
  -- Cancelamento, exclusao e alteracao da obrigacao continuam sujeitos ao fechamento.
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME IN ('contas_receber','contas_pagar')
    AND anterior->>'status' <> 'cancelado' AND posterior->>'status' <> 'cancelado'
    AND (anterior - ARRAY['atualizado_em','atualizado_por','status'])
      = (posterior - ARRAY['atualizado_em','atualizado_por','status']) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME IN ('contas_receber_parcelas','contas_pagar_parcelas')
    AND anterior->>'status' <> 'cancelado' AND posterior->>'status' <> 'cancelado'
    AND (anterior - ARRAY['atualizado_em','atualizado_por','conta_financeira_id','metodo_pagamento_id'])
      = (posterior - ARRAY['atualizado_em','atualizado_por','conta_financeira_id','metodo_pagamento_id']) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME IN ('contas_receber_parcelas','contas_pagar_parcelas')
    AND anterior->>'status' <> 'cancelado' AND posterior->>'status' <> 'cancelado'
    AND (anterior - ARRAY['atualizado_em','atualizado_por','status','valor_pago','data_pagamento'])
      = (posterior - ARRAY['atualizado_em','atualizado_por','status','valor_pago','data_pagamento']) THEN
    -- Nao permitir usar a excecao para inventar saldo pago sem pagamentos de origem.
    coluna_parcela := CASE WHEN TG_TABLE_NAME='contas_receber_parcelas'
      THEN 'conta_receber_parcela_id' ELSE 'conta_pagar_parcela_id' END;
    EXECUTE format('SELECT COALESCE(sum(valor),0) FROM erp.pagamentos
      WHERE empresa_id=$1 AND %I=$2 AND excluido_em IS NULL
        AND estornado_em IS NULL AND estorno_de_pagamento_id IS NULL', coluna_parcela)
      INTO pago USING empresa, (posterior->>'id')::bigint;
    IF (posterior->>'valor_pago')::numeric IS DISTINCT FROM pago THEN
      RAISE EXCEPTION 'O resumo de pagamento não confere com os pagamentos registrados.' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;

  -- GE-41: entregar a venda ou receber a compra de um mes fechado move so o estoque, com a data de hoje. O resto do documento
  -- (valores, datas, cliente, itens, cancelamento) continua sujeito ao fechamento.
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'vendas' AND posterior->>'status' = 'confirmada' AND posterior->>'atendimento_status' IN ('parcial','atendido')
    AND (anterior - ARRAY['atualizado_em','atualizado_por','versao','atendimento_status','atendida_em'])
      = (posterior - ARRAY['atualizado_em','atualizado_por','versao','atendimento_status','atendida_em']) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'vendas' AND posterior->>'status' = 'confirmada'
    AND (anterior - ARRAY['atualizado_em','atualizado_por','versao','entrega_status','codigo_rastreio','url_rastreio','separado_em','despachado_em','entregue_em','entrega_observacao'])
      = (posterior - ARRAY['atualizado_em','atualizado_por','versao','entrega_status','codigo_rastreio','url_rastreio','separado_em','despachado_em','entregue_em','entrega_observacao']) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'vendas_itens' AND (posterior->>'quantidade_atendida')::numeric >= (anterior->>'quantidade_atendida')::numeric
    AND (anterior - ARRAY['atualizado_em','atualizado_por','quantidade_atendida']) = (posterior - ARRAY['atualizado_em','atualizado_por','quantidade_atendida']) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'compras' AND anterior->>'status' IN ('confirmada','parcialmente_recebida') AND posterior->>'status' IN ('confirmada','parcialmente_recebida','recebida')
    AND (anterior - ARRAY['atualizado_em','atualizado_por','versao','status','tipo_movimento','recebida_em','local_estoque_id'])
      = (posterior - ARRAY['atualizado_em','atualizado_por','versao','status','tipo_movimento','recebida_em','local_estoque_id']) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'compras_itens' AND (posterior->>'quantidade_recebida')::numeric >= (anterior->>'quantidade_recebida')::numeric
    AND (anterior - ARRAY['atualizado_em','atualizado_por','quantidade_recebida','local_estoque_id'])
      = (posterior - ARRAY['atualizado_em','atualizado_por','quantidade_recebida','local_estoque_id']) THEN
    RETURN NEW;
  END IF;

  registros := ARRAY[anterior,posterior];
  FOREACH registro IN ARRAY registros LOOP
    CONTINUE WHEN registro IS NULL;
    CASE TG_TABLE_NAME
      WHEN 'pagamentos' THEN
        PERFORM erp.exigir_periodos_abertos(empresa,'financeiro',
          ARRAY[(registro->>'data_pagamento')::date,(registro->>'data_credito')::date]);
      WHEN 'transferencias_financeiras' THEN
        PERFORM erp.exigir_periodos_abertos(empresa,'financeiro',ARRAY[(registro->>'data_transferencia')::date]);
      WHEN 'transacoes_bancarias' THEN
        PERFORM erp.exigir_periodos_abertos(empresa,'financeiro',
          ARRAY[(registro->>'data_transacao')::date,(registro->>'data_compensacao')::date]);
      WHEN 'contas_receber','contas_pagar' THEN
        tipo := CASE WHEN TG_TABLE_NAME='contas_receber' THEN 'receber' ELSE 'pagar' END;
        PERFORM erp.exigir_periodos_abertos(empresa,'financeiro',
          ARRAY[COALESCE((registro->>'data_competencia')::date,(registro->>'data_emissao')::date)]);
        PERFORM erp.exigir_periodo_titulo_aberto(empresa,(registro->>'id')::bigint,tipo);
      WHEN 'contas_receber_parcelas','contas_pagar_parcelas','rateios_financeiros' THEN
        tipo := CASE WHEN TG_TABLE_NAME='rateios_financeiros' THEN registro->>'tipo'
          WHEN TG_TABLE_NAME='contas_receber_parcelas' THEN 'receber' ELSE 'pagar' END;
        pai_id := CASE WHEN tipo='receber' THEN (registro->>'conta_receber_id')::bigint
          ELSE (registro->>'conta_pagar_id')::bigint END;
        PERFORM erp.exigir_periodo_titulo_aberto(empresa,pai_id,tipo);
      WHEN 'vendas','compras','vendas_itens','compras_itens','vendas_recebimentos_previstos','compras_parcelas_previstas' THEN
        tipo := CASE WHEN TG_TABLE_NAME IN ('vendas','vendas_itens','vendas_recebimentos_previstos')
          THEN 'vendas' ELSE 'compras' END;
        IF TG_TABLE_NAME IN ('vendas','compras') THEN
          pai := registro;
        ELSE
          tabela_pai := tipo;
          coluna_pai := CASE WHEN tipo='vendas' THEN 'venda_id' ELSE 'compra_id' END;
          EXECUTE format('SELECT to_jsonb(p) FROM erp.%I p WHERE empresa_id=$1 AND id=$2',tabela_pai)
            INTO pai USING empresa,(registro->>coluna_pai)::bigint;
        END IF;
        PERFORM erp.exigir_periodos_abertos(empresa,tipo,
          ARRAY[COALESCE((pai->>'data_venda')::date,(pai->>'data_compra')::date)]);
        -- A competencia do documento tambem e protegida pelo fechamento financeiro.
        PERFORM erp.exigir_periodos_abertos(empresa,'financeiro',
          ARRAY[COALESCE((pai->>'data_competencia')::date,(pai->>'data_venda')::date,(pai->>'data_compra')::date)]);
      ELSE
        RAISE EXCEPTION 'Tabela nao prevista na protecao de periodos: %', TG_TABLE_NAME;
    END CASE;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
