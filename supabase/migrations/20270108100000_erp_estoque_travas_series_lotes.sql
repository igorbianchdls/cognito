-- Correções do stress test avançado do estoque (ES-08, ES-29 e ES-30, src/products/erp/regras/estoque.md).
--  * Ordem única das travas: empresa (erp.travar_evolucao) e depois estoque. Na ordem inversa, operações simultâneas
--    esperavam uma pela outra e o banco derrubava uma delas.
--  * Número de série acompanha a transferência e sai na contagem e na saída manual.
--  * Lote: validade divergente e saída de lote sem saldo são recusadas; maiúsculas e minúsculas são o mesmo lote.
--  * Ligar de novo o controle de lote ou de série acerta lotes e números com o saldo de cada local.
-- Só funções e um gatilho recriado (erp.produtos); nenhuma tabela muda e nenhum registro antigo é alterado.
-- Para voltar atrás, recrie as funções como estão em 20270107100000, 20261213110000 e nas migrações das travas.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION erp.travar_ledger_estoque()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE linha jsonb := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
BEGIN
 -- Ordem única (ES-08): empresa antes do estoque. A mesma de stockLock(), no servidor.
 PERFORM erp.travar_evolucao((linha->>'empresa_id')::bigint);
 PERFORM pg_advisory_xact_lock((linha->>'empresa_id')::int,hashtext('erp-stock-ledger'));
 IF TG_OP='UPDATE' AND TG_TABLE_NAME IN ('saldos_estoque','reservas_estoque') THEN
   IF ROW(OLD.empresa_id,OLD.produto_id,OLD.local_estoque_id) IS DISTINCT FROM ROW(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id) THEN
     RAISE EXCEPTION 'O vínculo deste movimento de estoque não pode mudar.' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $function$;

CREATE OR REPLACE FUNCTION erp.validar_kit_simples()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE raiz bigint;
BEGIN
  PERFORM erp.travar_evolucao(NEW.empresa_id);
  PERFORM pg_advisory_xact_lock(NEW.empresa_id::int, hashtext('erp-stock-ledger'));
  SELECT produto_id INTO raiz FROM erp.kits_produtos WHERE empresa_id=NEW.empresa_id AND id=NEW.kit_id;
  IF raiz=NEW.produto_componente_id OR EXISTS(SELECT 1 FROM erp.kits_produtos WHERE empresa_id=NEW.empresa_id AND produto_id=NEW.produto_componente_id AND ativo AND excluido_em IS NULL)
    OR EXISTS(SELECT 1 FROM erp.kits_produtos_itens i JOIN erp.kits_produtos k ON k.empresa_id=i.empresa_id AND k.id=i.kit_id WHERE i.empresa_id=NEW.empresa_id AND i.produto_componente_id=raiz AND k.ativo AND k.excluido_em IS NULL) THEN
    RAISE EXCEPTION 'Um kit não pode conter outro kit.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION erp.validar_ativacao_kit_simples()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 PERFORM erp.travar_evolucao(NEW.empresa_id);
 PERFORM pg_advisory_xact_lock(NEW.empresa_id::int,hashtext('erp-stock-ledger'));
 IF NEW.ativo AND NEW.excluido_em IS NULL AND (
   EXISTS(SELECT 1 FROM erp.kits_produtos_itens i JOIN erp.kits_produtos k ON k.empresa_id=i.empresa_id AND k.id=i.kit_id WHERE i.empresa_id=NEW.empresa_id AND i.produto_componente_id=NEW.produto_id AND k.ativo AND k.excluido_em IS NULL)
   OR EXISTS(SELECT 1 FROM erp.kits_produtos_itens i JOIN erp.kits_produtos k ON k.empresa_id=i.empresa_id AND k.produto_id=i.produto_componente_id WHERE i.empresa_id=NEW.empresa_id AND i.kit_id=NEW.id AND k.ativo AND k.excluido_em IS NULL)) THEN
   RAISE EXCEPTION 'Um kit não pode conter outro kit.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION erp.baixar_series_excedentes(p_empresa bigint, p_produto bigint, p_local bigint, p_saldo numeric, p_movimentacao bigint, p_usuario bigint)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 UPDATE erp.numeros_serie SET status='baixado',saida_em=now(),saida_movimentacao_id=p_movimentacao,atualizado_por=p_usuario
  WHERE id IN (SELECT id FROM erp.numeros_serie WHERE empresa_id=p_empresa AND produto_id=p_produto AND local_estoque_id=p_local AND status='em_estoque'
   ORDER BY entrada_em,id LIMIT greatest((SELECT count(*) FROM erp.numeros_serie WHERE empresa_id=p_empresa AND produto_id=p_produto AND local_estoque_id=p_local AND status='em_estoque')-greatest(floor(p_saldo),0),0)::int);
$function$;

CREATE OR REPLACE FUNCTION erp.somar_lote(p_empresa bigint, p_produto bigint, p_local bigint, p_lote text, p_validade date, p_quantidade numeric, p_movimentacao bigint, p_motivo text, p_usuario bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_id bigint; v_nome text:=coalesce(nullif(btrim(p_lote),''),'SEM LOTE');
BEGIN
 -- "l-01" e "L-01" são o mesmo lote: fica a grafia já cadastrada, de preferência a deste local.
 SELECT lote INTO v_nome FROM (SELECT lote,local_estoque_id,id FROM erp.lotes_estoque WHERE empresa_id=p_empresa AND produto_id=p_produto AND lower(lote)=lower(v_nome)
  UNION ALL SELECT v_nome,NULL,NULL) n ORDER BY (local_estoque_id=p_local) DESC NULLS LAST,id NULLS LAST LIMIT 1;
 INSERT INTO erp.lotes_estoque(empresa_id,produto_id,local_estoque_id,lote,validade,quantidade) VALUES(p_empresa,p_produto,p_local,v_nome,p_validade,p_quantidade)
 ON CONFLICT(empresa_id,produto_id,local_estoque_id,lote) DO UPDATE SET quantidade=erp.lotes_estoque.quantidade+EXCLUDED.quantidade,
  validade=CASE WHEN erp.lotes_estoque.quantidade<=0 THEN coalesce(EXCLUDED.validade,erp.lotes_estoque.validade) ELSE coalesce(erp.lotes_estoque.validade,EXCLUDED.validade) END,atualizado_em=now()
 RETURNING id INTO v_id;
 INSERT INTO erp.lotes_movimentos(empresa_id,lote_id,movimentacao_id,quantidade,motivo,criado_por) VALUES(p_empresa,v_id,p_movimentacao,p_quantidade,p_motivo,p_usuario);
 RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION erp.consumir_lotes(p_empresa bigint, p_produto bigint, p_local bigint, p_lote text, p_quantidade numeric, p_movimentacao bigint, p_motivo text, p_usuario bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_resto numeric:=p_quantidade; v_lote record; v_tira numeric; v_nome text:=nullif(btrim(p_lote),'');
BEGIN
 FOR v_lote IN SELECT id,quantidade FROM erp.lotes_estoque WHERE empresa_id=p_empresa AND produto_id=p_produto AND local_estoque_id=p_local AND quantidade>0
   ORDER BY (lower(lote)=lower(coalesce(v_nome,''))) DESC,(lote='SEM LOTE'),validade NULLS LAST,id FOR UPDATE LOOP
  EXIT WHEN v_resto<=0;
  v_tira:=least(v_lote.quantidade,v_resto);
  UPDATE erp.lotes_estoque SET quantidade=quantidade-v_tira,atualizado_em=now() WHERE id=v_lote.id;
  INSERT INTO erp.lotes_movimentos(empresa_id,lote_id,movimentacao_id,quantidade,motivo,criado_por) VALUES(p_empresa,v_lote.id,p_movimentacao,-v_tira,p_motivo,p_usuario);
  v_resto:=v_resto-v_tira;
 END LOOP;
 IF v_resto>0 THEN PERFORM erp.somar_lote(p_empresa,p_produto,p_local,'SEM LOTE',NULL,-v_resto,p_movimentacao,p_motivo,p_usuario); END IF;
END $function$;

CREATE OR REPLACE FUNCTION erp.acertar_series_venda(p_empresa bigint, p_produto bigint, p_local bigint, p_venda bigint, p_movimentacao bigint, p_usuario bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_fora int; v_ligados int;
BEGIN
 SELECT greatest(0,floor(coalesce(-sum(s.quantidade),0)))::int INTO v_fora FROM erp.movimentacoes_estoque s
  LEFT JOIN erp.documentos_estoque d ON d.empresa_id=s.empresa_id AND d.id=s.documento_estoque_id
  WHERE s.empresa_id=p_empresa AND s.produto_id=p_produto AND ((s.origem_tipo='venda' AND s.origem_id=p_venda) OR (d.tipo='devolucao_cliente' AND d.venda_id=p_venda));
 SELECT count(*) INTO v_ligados FROM erp.numeros_serie WHERE empresa_id=p_empresa AND produto_id=p_produto AND venda_id=p_venda AND status='vendido';
 IF v_ligados<v_fora THEN
  UPDATE erp.numeros_serie SET status='vendido',venda_id=p_venda,saida_em=now(),saida_movimentacao_id=p_movimentacao,atualizado_por=p_usuario
   WHERE id IN (SELECT id FROM erp.numeros_serie WHERE empresa_id=p_empresa AND produto_id=p_produto AND status='em_estoque' AND (local_estoque_id=p_local OR local_estoque_id IS NULL)
    ORDER BY (local_estoque_id=p_local) DESC NULLS LAST,entrada_em,id LIMIT v_fora-v_ligados FOR UPDATE);
 ELSIF v_ligados>v_fora THEN
  UPDATE erp.numeros_serie SET status='em_estoque',venda_id=NULL,saida_em=NULL,saida_movimentacao_id=NULL,local_estoque_id=p_local,atualizado_por=p_usuario
   WHERE id IN (SELECT id FROM erp.numeros_serie WHERE empresa_id=p_empresa AND produto_id=p_produto AND venda_id=p_venda AND status='vendido'
    ORDER BY saida_em DESC,id DESC LIMIT v_ligados-v_fora FOR UPDATE);
 END IF;
END $function$;

CREATE OR REPLACE FUNCTION erp.iniciar_lotes_produto()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_local record;
BEGIN
 IF (NEW.controla_lote AND NOT coalesce(OLD.controla_lote,false)) OR (NEW.controla_serie AND NOT coalesce(OLD.controla_serie,false)) THEN
  PERFORM erp.travar_evolucao(NEW.empresa_id);
  PERFORM pg_advisory_xact_lock(NEW.empresa_id::int,hashtext('erp-stock-ledger'));
 END IF;
 IF NEW.controla_lote AND NOT coalesce(OLD.controla_lote,false) THEN
  -- O estoque pode ter mudado com o controle desligado: o que falta nos lotes entra em SEM LOTE; o que sobra sai do que vence primeiro.
  FOR v_local IN SELECT s.local_estoque_id,s.quantidade_fisica-coalesce((SELECT sum(l.quantidade) FROM erp.lotes_estoque l WHERE l.empresa_id=s.empresa_id AND l.produto_id=s.produto_id AND l.local_estoque_id=s.local_estoque_id),0) AS diferenca
    FROM erp.saldos_estoque s WHERE s.empresa_id=NEW.empresa_id AND s.produto_id=NEW.id LOOP
   IF v_local.diferenca>0 THEN PERFORM erp.somar_lote(NEW.empresa_id,NEW.id,v_local.local_estoque_id,NULL,NULL,v_local.diferenca,NULL,'controle de lote ligado',NEW.atualizado_por);
   ELSIF v_local.diferenca<0 THEN PERFORM erp.consumir_lotes(NEW.empresa_id,NEW.id,v_local.local_estoque_id,NULL,-v_local.diferenca,NULL,'controle de lote ligado',NEW.atualizado_por); END IF;
  END LOOP;
 END IF;
 IF NEW.controla_serie AND NOT coalesce(OLD.controla_serie,false) THEN
  FOR v_local IN SELECT s.local_estoque_id,s.quantidade_fisica FROM erp.saldos_estoque s WHERE s.empresa_id=NEW.empresa_id AND s.produto_id=NEW.id LOOP
   PERFORM erp.baixar_series_excedentes(NEW.empresa_id,NEW.id,v_local.local_estoque_id,v_local.quantidade_fisica,NULL,NEW.atualizado_por);
  END LOOP;
 END IF;
 RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION erp.movimentar_lotes_series()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_produto record; v_validade date; v_lote record; v_serie text; v_series jsonb:=NEW.metadata->'series'; v_origem bigint; v_venda bigint; v_compra bigint; v_local_origem bigint; v_nome text:=nullif(btrim(NEW.metadata->>'lote'),''); v_outra date; v_movidos int:=0;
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
  -- ES-30: o lote informado na entrada mantém a validade que já tem; o informado na saída precisa ter a quantidade neste local.
  IF v_nome IS NOT NULL AND NEW.quantidade>0 AND v_validade IS NOT NULL THEN
   SELECT validade INTO v_outra FROM erp.lotes_estoque WHERE empresa_id=NEW.empresa_id AND produto_id=NEW.produto_id AND lower(lote)=lower(v_nome) AND quantidade>0 AND validade<>v_validade LIMIT 1;
   IF FOUND THEN RAISE EXCEPTION 'O lote % já está no estoque com validade %. Confira a data ou corrija a validade do lote.', v_nome, to_char(v_outra,'DD/MM/YYYY') USING ERRCODE='P0001'; END IF;
  ELSIF v_nome IS NOT NULL AND NEW.quantidade<0 AND -NEW.quantidade>coalesce((SELECT sum(quantidade) FROM erp.lotes_estoque WHERE empresa_id=NEW.empresa_id AND produto_id=NEW.produto_id AND local_estoque_id=NEW.local_estoque_id AND lower(lote)=lower(v_nome)),0) THEN
   RAISE EXCEPTION 'O lote % não tem essa quantidade neste local. Confira o lote ou registre a saída sem informar o lote.', v_nome USING ERRCODE='P0001';
  END IF;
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
 -- ES-29: na transferência os números acompanham as unidades: os informados e, no que faltar, os que entraram primeiro.
 IF v_produto.controla_serie AND NEW.tipo='transferencia_entrada' AND NEW.origem_id IS NOT NULL THEN
  SELECT local_estoque_id INTO v_local_origem FROM erp.movimentacoes_estoque WHERE empresa_id=NEW.empresa_id AND tipo='transferencia_saida' AND origem_tipo=NEW.origem_tipo AND origem_id=NEW.origem_id AND produto_id=NEW.produto_id ORDER BY id DESC LIMIT 1;
  IF jsonb_typeof(v_series)='array' THEN
   IF jsonb_array_length(v_series)>NEW.quantidade THEN RAISE EXCEPTION 'Há mais números de série do que unidades no movimento.' USING ERRCODE='P0001'; END IF;
   FOR v_serie IN SELECT btrim(value) FROM jsonb_array_elements_text(v_series) LOOP
    UPDATE erp.numeros_serie SET local_estoque_id=NEW.local_estoque_id,atualizado_por=NEW.criado_por
     WHERE empresa_id=NEW.empresa_id AND produto_id=NEW.produto_id AND numero=v_serie AND status='em_estoque' AND (local_estoque_id=v_local_origem OR local_estoque_id IS NULL);
    IF NOT FOUND THEN RAISE EXCEPTION 'O número de série % não está no local de origem.', v_serie USING ERRCODE='P0001'; END IF;
    v_movidos:=v_movidos+1;
   END LOOP;
  END IF;
  UPDATE erp.numeros_serie SET local_estoque_id=NEW.local_estoque_id,atualizado_por=NEW.criado_por
   WHERE id IN (SELECT id FROM erp.numeros_serie WHERE empresa_id=NEW.empresa_id AND produto_id=NEW.produto_id AND status='em_estoque' AND local_estoque_id=v_local_origem
    ORDER BY entrada_em,id LIMIT greatest(floor(NEW.quantidade)::int-v_movidos,0));
 ELSIF v_produto.controla_serie AND jsonb_typeof(v_series)='array' AND jsonb_array_length(v_series)>0 THEN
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
     WHERE empresa_id=NEW.empresa_id AND produto_id=NEW.produto_id AND numero=v_serie AND status='em_estoque' AND (local_estoque_id=NEW.local_estoque_id OR local_estoque_id IS NULL);
    IF NOT FOUND THEN RAISE EXCEPTION 'O número de série % não está no estoque deste local.', v_serie USING ERRCODE='P0001'; END IF;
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
 -- Saída sem dizer os números (movimento manual, contagem): nunca sobram mais números do que unidades no local.
 IF v_produto.controla_serie AND NEW.quantidade<0 AND NEW.tipo<>'transferencia_saida' THEN
  PERFORM erp.baixar_series_excedentes(NEW.empresa_id,NEW.produto_id,NEW.local_estoque_id,NEW.saldo_apos,NEW.id,NEW.criado_por);
 END IF;
 RETURN NULL;
END $function$;

REVOKE ALL ON FUNCTION erp.baixar_series_excedentes(bigint,bigint,bigint,numeric,bigint,bigint) FROM PUBLIC,anon,authenticated,erp_runtime;
DROP TRIGGER iniciar_lotes_produto ON erp.produtos;
CREATE TRIGGER iniciar_lotes_produto AFTER INSERT OR UPDATE OF controla_lote,controla_serie ON erp.produtos FOR EACH ROW EXECUTE FUNCTION erp.iniciar_lotes_produto();

COMMIT;
