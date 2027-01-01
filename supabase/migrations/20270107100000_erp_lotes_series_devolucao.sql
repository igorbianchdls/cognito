-- Lote e número de série acompanham a venda e a volta dela (ES-26 e ES-27, src/products/erp/regras/estoque.md).
--  * Cancelar, desfazer ou devolver a venda recoloca as unidades nos lotes de onde saíram (antes iam para SEM LOTE).
--  * A entrega da venda marca os números de série como vendidos: os informados e, no que faltar, os que entraram primeiro.
--    Cancelar ou devolver os traz de volta ao estoque.
--  * Cancelar ou devolver a compra retira os lotes e os números que ela trouxe, e não os que vencem primeiro.
-- Só funções: nenhuma tabela muda e nenhum registro antigo é alterado. Para voltar atrás, recrie erp.movimentar_lotes_series()
-- como está em 20261213110000_erp_lotes_series.sql.
BEGIN;

-- O que a venda ainda tem fora, por lote; o último a sair volta primeiro. O que não veio de lote conhecido fica em SEM LOTE.
CREATE OR REPLACE FUNCTION erp.devolver_lotes_venda(p_empresa bigint,p_produto bigint,p_local bigint,p_venda bigint,p_quantidade numeric,p_movimentacao bigint,p_usuario bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_resto numeric:=p_quantidade; v_lote record; v_volta numeric;
BEGIN
 FOR v_lote IN SELECT l.lote,max(l.validade) AS validade,-sum(m.quantidade) AS quantidade FROM erp.lotes_movimentos m
   JOIN erp.lotes_estoque l ON l.empresa_id=m.empresa_id AND l.id=m.lote_id
   JOIN erp.movimentacoes_estoque s ON s.empresa_id=m.empresa_id AND s.id=m.movimentacao_id
   LEFT JOIN erp.documentos_estoque d ON d.empresa_id=s.empresa_id AND d.id=s.documento_estoque_id
   WHERE m.empresa_id=p_empresa AND s.produto_id=p_produto AND ((s.origem_tipo='venda' AND s.origem_id=p_venda) OR (d.tipo='devolucao_cliente' AND d.venda_id=p_venda))
   GROUP BY l.lote HAVING sum(m.quantidade)<0
   ORDER BY bool_or(l.local_estoque_id=p_local AND m.quantidade<0) DESC,max(m.id) FILTER (WHERE m.quantidade<0) DESC LOOP
  EXIT WHEN v_resto<=0;
  v_volta:=least(v_lote.quantidade,v_resto);
  PERFORM erp.somar_lote(p_empresa,p_produto,p_local,v_lote.lote,v_lote.validade,v_volta,p_movimentacao,'devolução da venda',p_usuario);
  v_resto:=v_resto-v_volta;
 END LOOP;
 IF v_resto>0 THEN PERFORM erp.somar_lote(p_empresa,p_produto,p_local,NULL,NULL,v_resto,p_movimentacao,'devolução da venda',p_usuario); END IF;
END $$;

-- Estorno da compra: sai primeiro dos lotes que ela trouxe; o que faltar segue a ordem normal (vence primeiro, sai primeiro).
CREATE OR REPLACE FUNCTION erp.retirar_lotes_compra(p_empresa bigint,p_produto bigint,p_local bigint,p_compra bigint,p_quantidade numeric,p_movimentacao bigint,p_motivo text,p_usuario bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_resto numeric:=p_quantidade; v_lote record; v_tira numeric;
BEGIN
 FOR v_lote IN SELECT l.id,l.lote,least(sum(m.quantidade),max(l.quantidade)) AS quantidade FROM erp.lotes_movimentos m
   JOIN erp.lotes_estoque l ON l.empresa_id=m.empresa_id AND l.id=m.lote_id
   JOIN erp.movimentacoes_estoque s ON s.empresa_id=m.empresa_id AND s.id=m.movimentacao_id
   WHERE m.empresa_id=p_empresa AND s.produto_id=p_produto AND l.local_estoque_id=p_local
    AND s.origem_tipo IN ('compra','cancelamento_compra','devolucao_fornecedor') AND s.origem_id=p_compra
   GROUP BY l.id,l.lote HAVING least(sum(m.quantidade),max(l.quantidade))>0 ORDER BY l.id LOOP
  EXIT WHEN v_resto<=0;
  v_tira:=least(v_lote.quantidade,v_resto);
  PERFORM erp.consumir_lotes(p_empresa,p_produto,p_local,v_lote.lote,v_tira,p_movimentacao,p_motivo,p_usuario);
  v_resto:=v_resto-v_tira;
 END LOOP;
 IF v_resto>0 THEN PERFORM erp.consumir_lotes(p_empresa,p_produto,p_local,NULL,v_resto,p_movimentacao,p_motivo,p_usuario); END IF;
END $$;

-- Deixa a venda com tantos números ligados quantas unidades ela tem fora do estoque. Números já ligados (pela pessoa, na
-- entrega ou na tela) contam; sem número suficiente no estoque, a diferença continua sem número e a venda não é barrada.
CREATE OR REPLACE FUNCTION erp.acertar_series_venda(p_empresa bigint,p_produto bigint,p_local bigint,p_venda bigint,p_movimentacao bigint,p_usuario bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_fora int; v_ligados int;
BEGIN
 SELECT greatest(0,floor(coalesce(-sum(s.quantidade),0)))::int INTO v_fora FROM erp.movimentacoes_estoque s
  LEFT JOIN erp.documentos_estoque d ON d.empresa_id=s.empresa_id AND d.id=s.documento_estoque_id
  WHERE s.empresa_id=p_empresa AND s.produto_id=p_produto AND ((s.origem_tipo='venda' AND s.origem_id=p_venda) OR (d.tipo='devolucao_cliente' AND d.venda_id=p_venda));
 SELECT count(*) INTO v_ligados FROM erp.numeros_serie WHERE empresa_id=p_empresa AND produto_id=p_produto AND venda_id=p_venda AND status='vendido';
 IF v_ligados<v_fora THEN
  UPDATE erp.numeros_serie SET status='vendido',venda_id=p_venda,saida_em=now(),saida_movimentacao_id=p_movimentacao,atualizado_por=p_usuario
   WHERE id IN (SELECT id FROM erp.numeros_serie WHERE empresa_id=p_empresa AND produto_id=p_produto AND status='em_estoque'
    ORDER BY (local_estoque_id=p_local) DESC NULLS LAST,entrada_em,id LIMIT v_fora-v_ligados FOR UPDATE);
 ELSIF v_ligados>v_fora THEN
  UPDATE erp.numeros_serie SET status='em_estoque',venda_id=NULL,saida_em=NULL,saida_movimentacao_id=NULL,local_estoque_id=p_local,atualizado_por=p_usuario
   WHERE id IN (SELECT id FROM erp.numeros_serie WHERE empresa_id=p_empresa AND produto_id=p_produto AND venda_id=p_venda AND status='vendido'
    ORDER BY saida_em DESC,id DESC LIMIT v_ligados-v_fora FOR UPDATE);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION erp.movimentar_lotes_series() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_produto record; v_validade date; v_lote record; v_serie text; v_series jsonb:=NEW.metadata->'series'; v_origem bigint; v_venda bigint; v_compra bigint;
BEGIN
 SELECT controla_lote,controla_serie INTO v_produto FROM erp.produtos WHERE empresa_id=NEW.empresa_id AND id=NEW.produto_id;
 IF NOT coalesce(v_produto.controla_lote,false) AND NOT coalesce(v_produto.controla_serie,false) THEN RETURN NULL; END IF;
 -- De que venda o movimento é (a saída da entrega ou a devolução do cliente) e de que compra é o estorno.
 IF NEW.origem_tipo='venda' THEN v_venda:=NEW.origem_id;
 ELSIF NEW.documento_estoque_id IS NOT NULL THEN
  SELECT venda_id INTO v_venda FROM erp.documentos_estoque WHERE empresa_id=NEW.empresa_id AND id=NEW.documento_estoque_id AND tipo='devolucao_cliente';
 END IF;
 IF NEW.origem_tipo IN ('cancelamento_compra','devolucao_fornecedor') THEN v_compra:=NEW.origem_id; END IF;
 IF v_produto.controla_lote THEN
  BEGIN v_validade:=nullif(NEW.metadata->>'validade','')::date; EXCEPTION WHEN others THEN v_validade:=NULL; END;
  IF NEW.quantidade>0 THEN
   -- Transferência: o destino recebe os mesmos lotes que saíram da origem.
   IF NEW.tipo='transferencia_entrada' AND NEW.origem_id IS NOT NULL AND NOT (NEW.metadata ? 'lote') THEN
    FOR v_lote IN SELECT l.lote,l.validade,-sum(m.quantidade) AS quantidade FROM erp.lotes_movimentos m
      JOIN erp.lotes_estoque l ON l.empresa_id=m.empresa_id AND l.id=m.lote_id
      JOIN erp.movimentacoes_estoque s ON s.empresa_id=m.empresa_id AND s.id=m.movimentacao_id
      WHERE m.empresa_id=NEW.empresa_id AND s.tipo='transferencia_saida' AND s.origem_tipo=NEW.origem_tipo AND s.origem_id=NEW.origem_id AND s.produto_id=NEW.produto_id
      GROUP BY l.lote,l.validade HAVING sum(m.quantidade)<0 LOOP
     PERFORM erp.somar_lote(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id,v_lote.lote,v_lote.validade,least(v_lote.quantidade,NEW.quantidade),NEW.id,'transferência',NEW.criado_por);
    END LOOP;
    IF FOUND THEN NULL; ELSE PERFORM erp.somar_lote(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id,NULL,NULL,NEW.quantidade,NEW.id,'transferência',NEW.criado_por); END IF;
   ELSIF v_venda IS NOT NULL AND NOT (NEW.metadata ? 'lote') THEN
    PERFORM erp.devolver_lotes_venda(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id,v_venda,NEW.quantidade,NEW.id,NEW.criado_por);
   ELSE
    PERFORM erp.somar_lote(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id,NEW.metadata->>'lote',v_validade,NEW.quantidade,NEW.id,NEW.tipo,NEW.criado_por);
   END IF;
  ELSIF NEW.quantidade<0 AND v_compra IS NOT NULL AND NOT (NEW.metadata ? 'lote') THEN
   PERFORM erp.retirar_lotes_compra(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id,v_compra,-NEW.quantidade,NEW.id,NEW.tipo,NEW.criado_por);
  ELSIF NEW.quantidade<0 THEN
   PERFORM erp.consumir_lotes(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id,NEW.metadata->>'lote',-NEW.quantidade,NEW.id,NEW.tipo,NEW.criado_por);
  END IF;
 END IF;
 IF v_produto.controla_serie AND jsonb_typeof(v_series)='array' AND jsonb_array_length(v_series)>0 THEN
  IF jsonb_array_length(v_series)>abs(NEW.quantidade) THEN RAISE EXCEPTION 'Há mais números de série do que unidades no movimento.' USING ERRCODE='P0001'; END IF;
  FOR v_serie IN SELECT btrim(value) FROM jsonb_array_elements_text(v_series) LOOP
   IF NEW.quantidade>0 THEN
    v_origem:=CASE WHEN NEW.origem_tipo='compra' THEN NEW.origem_id END;
    INSERT INTO erp.numeros_serie(empresa_id,produto_id,numero,local_estoque_id,entrada_movimentacao_id,compra_id,criado_por,atualizado_por)
     VALUES(NEW.empresa_id,NEW.produto_id,v_serie,NEW.local_estoque_id,NEW.id,v_origem,NEW.criado_por,NEW.criado_por)
     ON CONFLICT(empresa_id,produto_id,numero) DO UPDATE SET status='em_estoque',saida_em=NULL,saida_movimentacao_id=NULL,venda_id=NULL,local_estoque_id=EXCLUDED.local_estoque_id,atualizado_por=EXCLUDED.atualizado_por
     WHERE erp.numeros_serie.status<>'em_estoque';
    IF NOT FOUND THEN RAISE EXCEPTION 'O número de série % já está no estoque.', v_serie USING ERRCODE='P0001'; END IF;
   ELSE
    UPDATE erp.numeros_serie SET status=CASE WHEN NEW.origem_tipo='venda' THEN 'vendido' ELSE 'baixado' END,saida_em=now(),saida_movimentacao_id=NEW.id,
      venda_id=CASE WHEN NEW.origem_tipo='venda' THEN NEW.origem_id END,atualizado_por=NEW.criado_por
     WHERE empresa_id=NEW.empresa_id AND produto_id=NEW.produto_id AND numero=v_serie AND status='em_estoque';
    IF NOT FOUND THEN RAISE EXCEPTION 'O número de série % não está no estoque.', v_serie USING ERRCODE='P0001'; END IF;
   END IF;
  END LOOP;
 END IF;
 IF v_produto.controla_serie AND v_venda IS NOT NULL THEN
  PERFORM erp.acertar_series_venda(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id,v_venda,NEW.id,NEW.criado_por);
 ELSIF v_produto.controla_serie AND v_compra IS NOT NULL AND NEW.quantidade<0 THEN
  UPDATE erp.numeros_serie SET status='baixado',saida_em=now(),saida_movimentacao_id=NEW.id,atualizado_por=NEW.criado_por
   WHERE id IN (SELECT id FROM erp.numeros_serie WHERE empresa_id=NEW.empresa_id AND produto_id=NEW.produto_id AND compra_id=v_compra AND status='em_estoque'
    ORDER BY (local_estoque_id=NEW.local_estoque_id) DESC NULLS LAST,id LIMIT floor(-NEW.quantidade)::int);
 END IF;
 RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION erp.devolver_lotes_venda(bigint,bigint,bigint,bigint,numeric,bigint,bigint),erp.retirar_lotes_compra(bigint,bigint,bigint,bigint,numeric,bigint,text,bigint),
 erp.acertar_series_venda(bigint,bigint,bigint,bigint,bigint,bigint),erp.movimentar_lotes_series() FROM PUBLIC,anon,authenticated;

COMMIT;
