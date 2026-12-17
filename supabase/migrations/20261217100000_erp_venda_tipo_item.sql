-- Venda de um tipo só, como no Conta Azul: de produtos (NF-e, estoque, entrega, devolução) ou de serviços (NFS-e,
-- contrato, ordem de serviço). O caso misto (peça e mão de obra) passa pela ordem de serviço, que gera um documento
-- de cada tipo. A conferência dos itens contra o tipo fica no servidor (regras de venda), com mensagem para a tela e a IA.

-- 1. O tipo fica gravado na venda e no contrato; as listas de produtos e de serviços filtram por ele.
ALTER TABLE erp.vendas ADD COLUMN IF NOT EXISTS tipo_item text NOT NULL DEFAULT 'produto';
ALTER TABLE erp.vendas DROP CONSTRAINT IF EXISTS vendas_tipo_item_check;
ALTER TABLE erp.vendas ADD CONSTRAINT vendas_tipo_item_check CHECK (tipo_item IN ('produto','servico'));
COMMENT ON COLUMN erp.vendas.tipo_item IS 'produto ou servico: a venda (e o orçamento) tem itens de um tipo só.';

ALTER TABLE erp.contratos_vendas ADD COLUMN IF NOT EXISTS tipo_item text NOT NULL DEFAULT 'servico';
ALTER TABLE erp.contratos_vendas DROP CONSTRAINT IF EXISTS contratos_vendas_tipo_item_check;
ALTER TABLE erp.contratos_vendas ADD CONSTRAINT contratos_vendas_tipo_item_check CHECK (tipo_item IN ('produto','servico'));
COMMENT ON COLUMN erp.contratos_vendas.tipo_item IS 'produto ou servico: o contrato e as vendas que ele gera têm itens de um tipo só.';

CREATE INDEX IF NOT EXISTS vendas_tipo_item_data_idx ON erp.vendas (empresa_id, tipo_item, data_venda DESC) WHERE excluido_em IS NULL;

-- 2. As vendas que já existem: só com serviços viram "servico"; as demais (com produto) ficam "produto".
-- Só a coluna nova muda, então as travas de período e de documento não se aplicam a esta correção.
ALTER TABLE erp.vendas DISABLE TRIGGER USER;
UPDATE erp.vendas AS v SET tipo_item = 'servico'
WHERE EXISTS (SELECT 1 FROM erp.vendas_itens i WHERE i.empresa_id = v.empresa_id AND i.venda_id = v.id AND i.excluido_em IS NULL)
  AND NOT EXISTS (SELECT 1 FROM erp.vendas_itens i WHERE i.empresa_id = v.empresa_id AND i.venda_id = v.id AND i.excluido_em IS NULL AND i.produto_id IS NOT NULL);
ALTER TABLE erp.vendas ENABLE TRIGGER USER;

ALTER TABLE erp.contratos_vendas DISABLE TRIGGER USER;
UPDATE erp.contratos_vendas AS c SET tipo_item = 'produto'
WHERE EXISTS (SELECT 1 FROM erp.contratos_vendas_itens i WHERE i.empresa_id = c.empresa_id AND i.contrato_id = c.id AND i.produto_id IS NOT NULL);
ALTER TABLE erp.contratos_vendas ENABLE TRIGGER USER;

-- 3. A OS com peças e serviços gera dois documentos: o de serviços fica em orcamento_id/venda_id (ou o único, se a
-- OS tem um tipo só) e o de produtos, quando a OS mistura, em orcamento_produtos_id/venda_produtos_id.
ALTER TABLE erp.ordens_servico ADD COLUMN IF NOT EXISTS orcamento_produtos_id bigint;
ALTER TABLE erp.ordens_servico ADD COLUMN IF NOT EXISTS venda_produtos_id bigint;
ALTER TABLE erp.ordens_servico DROP CONSTRAINT IF EXISTS ordens_servico_orcamento_produtos_fk;
ALTER TABLE erp.ordens_servico ADD CONSTRAINT ordens_servico_orcamento_produtos_fk
  FOREIGN KEY (empresa_id, orcamento_produtos_id) REFERENCES erp.vendas (empresa_id, id) ON DELETE RESTRICT;
ALTER TABLE erp.ordens_servico DROP CONSTRAINT IF EXISTS ordens_servico_venda_produtos_fk;
ALTER TABLE erp.ordens_servico ADD CONSTRAINT ordens_servico_venda_produtos_fk
  FOREIGN KEY (empresa_id, venda_produtos_id) REFERENCES erp.vendas (empresa_id, id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS os_orcamento_produtos_unico ON erp.ordens_servico (empresa_id, orcamento_produtos_id)
  WHERE orcamento_produtos_id IS NOT NULL AND excluido_em IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS os_venda_produtos_unica ON erp.ordens_servico (empresa_id, venda_produtos_id)
  WHERE venda_produtos_id IS NOT NULL AND excluido_em IS NULL;

-- A segunda venda e o segundo orçamento da OS passam pela mesma conferência de cliente e de tipo de documento.
CREATE OR REPLACE FUNCTION erp.validar_origem_comercial()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v erp.vendas; compra erp.compras; j jsonb; ligado bigint; chave text;
BEGIN
 PERFORM erp.travar_evolucao(NEW.empresa_id);
 j:=to_jsonb(NEW);
 IF TG_OP='UPDATE' THEN
  IF OLD.id<>NEW.id OR OLD.empresa_id<>NEW.empresa_id THEN RAISE EXCEPTION 'A identificação do documento não pode mudar.' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='compras' AND (to_jsonb(OLD)->'fornecedor_id') IS DISTINCT FROM (j->'fornecedor_id') THEN RAISE EXCEPTION 'O fornecedor da compra não pode mudar.' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='vendas' AND (to_jsonb(OLD)->'tipo_documento') IS DISTINCT FROM (j->'tipo_documento') THEN RAISE EXCEPTION 'Para converter, gere um novo documento ligado a este.' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME IN ('contas_receber','contas_pagar') AND (
   (to_jsonb(OLD)->>'venda_id' IS NOT NULL AND to_jsonb(OLD)->'venda_id' IS DISTINCT FROM j->'venda_id') OR
   (to_jsonb(OLD)->>'compra_id' IS NOT NULL AND to_jsonb(OLD)->'compra_id' IS DISTINCT FROM j->'compra_id')) THEN RAISE EXCEPTION 'A venda ou compra de origem do título não pode mudar.' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_TABLE_NAME='ordens_servico' THEN
  FOREACH chave IN ARRAY ARRAY['venda_id','orcamento_id','venda_produtos_id','orcamento_produtos_id'] LOOP
   ligado:=(j->>chave)::bigint;
   IF ligado IS NOT NULL THEN
    SELECT * INTO v FROM erp.vendas WHERE empresa_id=NEW.empresa_id AND id=ligado;
    IF v.id IS NULL OR v.cliente_id<>NEW.cliente_id OR v.tipo_documento<>(CASE WHEN chave LIKE 'venda%' THEN 'venda' ELSE 'orcamento' END) THEN
     RAISE EXCEPTION 'A venda ou o orçamento da OS precisa ser do mesmo cliente.' USING ERRCODE='23514'; END IF;
   END IF;
  END LOOP;
 ELSIF TG_TABLE_NAME IN ('vendas','contas_receber') THEN
  ligado:=(j->>CASE WHEN TG_TABLE_NAME='vendas' THEN 'venda_origem_id' ELSE 'venda_id' END)::bigint;
  IF ligado IS NOT NULL THEN
   SELECT * INTO v FROM erp.vendas WHERE empresa_id=NEW.empresa_id AND id=ligado;
   IF v.id IS NULL OR v.cliente_id<>NEW.cliente_id THEN RAISE EXCEPTION 'O documento precisa ser do mesmo cliente do documento de origem.' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='contas_pagar' AND j->>'compra_id' IS NOT NULL THEN
  SELECT * INTO compra FROM erp.compras WHERE empresa_id=NEW.empresa_id AND id=NEW.compra_id;
  IF compra.id IS NULL OR compra.fornecedor_id<>NEW.fornecedor_id THEN
   RAISE EXCEPTION 'O fornecedor do título precisa ser o da compra de origem.' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $function$;
