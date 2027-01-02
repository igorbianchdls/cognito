-- Correções de compras pedidas em 02/01/2027. Só regras de gatilho: nenhuma tabela ou dado muda.

-- CP-07: a cotação em rascunho pode trocar de fornecedor. Pedido e compra continuam presos a ele.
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
  IF TG_TABLE_NAME='compras' AND (to_jsonb(OLD)->'fornecedor_id') IS DISTINCT FROM (j->'fornecedor_id')
   AND NOT (to_jsonb(OLD)->>'status'='rascunho' AND to_jsonb(OLD)->>'tipo_movimento'='cotacao') THEN RAISE EXCEPTION 'O fornecedor da compra não pode mudar.' USING ERRCODE='23514'; END IF;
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

-- Trocar o fornecedor da cotação derruba a aprovação: quem aprovou olhou para outro fornecedor.
CREATE OR REPLACE FUNCTION erp.aprovacao_compra()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_limite numeric;
BEGIN
 IF NEW.origem IN ('xml','recorrencia') THEN RETURN NEW; END IF;
 IF NEW.status='cancelada' OR NEW.excluido_em IS NOT NULL THEN
  IF TG_OP='UPDATE' THEN PERFORM erp.cancelar_aprovacao(NEW.empresa_id,'compra',NEW.id,'Compra cancelada.'); END IF;
  RETURN NEW;
 END IF;
 SELECT compra_limite INTO v_limite FROM erp.aprovacoes_config WHERE empresa_id=NEW.empresa_id;
 IF v_limite IS NULL OR NEW.total<v_limite THEN
  IF TG_OP='UPDATE' AND NEW.status='rascunho' THEN PERFORM erp.cancelar_aprovacao(NEW.empresa_id,'compra',NEW.id,'Valor abaixo do limite.'); END IF;
  RETURN NEW;
 END IF;
 IF NEW.status='rascunho' THEN
  IF TG_OP='INSERT' THEN RETURN NEW; END IF;
  IF NEW.fornecedor_id IS DISTINCT FROM OLD.fornecedor_id THEN
   UPDATE erp.aprovacoes SET status='cancelada',observacao=coalesce(observacao,'O fornecedor mudou.') WHERE empresa_id=NEW.empresa_id AND tipo='compra' AND documento_id=NEW.id AND status IN ('pendente','aprovada');
  END IF;
  PERFORM erp.exigir_aprovacao(NEW.empresa_id,'compra',NEW.id,NEW.total,'Compra '||coalesce(NEW.numero,NEW.id::text)||coalesce(' · '||NEW.fornecedor_nome_snapshot,''),coalesce(NEW.criado_por,NEW.atualizado_por));
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND OLD.status<>'rascunho' THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM erp.aprovacoes WHERE empresa_id=NEW.empresa_id AND tipo='compra' AND documento_id=NEW.id AND status='aprovada' AND valor>=NEW.total) THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN RAISE EXCEPTION 'Compras a partir do limite de aprovação precisam ser salvas como rascunho e aprovadas antes de confirmar.' USING ERRCODE='P0001'; END IF;
 RAISE EXCEPTION 'Esta compra passa do limite de aprovação e ainda não foi aprovada. Peça a aprovação em Financeiro, Aprovações.' USING ERRCODE='P0001';
END $function$;

-- CP-14: a previsão do pedido de compra não pede aprovação de pagamento; a conta pede quando o pedido é confirmado.
CREATE OR REPLACE FUNCTION erp.aprovacao_conta_pagar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_limite numeric;
BEGIN
 IF NEW.excluido_em IS NOT NULL OR NEW.status='cancelado' THEN
  PERFORM erp.cancelar_aprovacao(NEW.empresa_id,'pagamento',NEW.id,'Conta cancelada.'); RETURN NULL;
 END IF;
 IF NEW.status='pago' THEN RETURN NULL; END IF;
 IF NEW.tipo_lancamento='previsao' AND NEW.compra_id IS NOT NULL THEN RETURN NULL; END IF;
 SELECT pagamento_limite INTO v_limite FROM erp.aprovacoes_config WHERE empresa_id=NEW.empresa_id;
 IF v_limite IS NULL OR NEW.valor_total<v_limite THEN RETURN NULL; END IF;
 IF NEW.compra_id IS NOT NULL AND EXISTS(SELECT 1 FROM erp.aprovacoes WHERE empresa_id=NEW.empresa_id AND tipo='compra' AND documento_id=NEW.compra_id AND status='aprovada' AND valor>=NEW.valor_total) THEN RETURN NULL; END IF;
 PERFORM erp.exigir_aprovacao(NEW.empresa_id,'pagamento',NEW.id,NEW.valor_total,coalesce(nullif(btrim(NEW.descricao),''),'Conta a pagar '||NEW.id)||coalesce(' · '||NEW.fornecedor_nome_snapshot,''),coalesce(NEW.criado_por,NEW.atualizado_por));
 RETURN NULL;
END $function$;

-- CP-61: a nota de entrada guardada sem compra, ou cuja compra foi cancelada, pode ser ligada a outra compra do mesmo fornecedor.
CREATE OR REPLACE FUNCTION erp.validar_integridade_nota_fiscal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE documento record; config record;
BEGIN
  IF TG_OP='UPDATE' AND OLD.provedor='simulador_local' AND NEW.provedor IS DISTINCT FROM OLD.provedor THEN
    RAISE EXCEPTION 'Uma nota simulada não pode ser convertida em nota real.' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN
    IF OLD.conteudo_bloqueado_em IS NOT NULL THEN RAISE EXCEPTION 'Documento fiscal autorizado não pode ser excluído.' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD.conteudo_bloqueado_em IS NOT NULL AND NEW.compra_id IS DISTINCT FROM OLD.compra_id AND OLD.direcao='entrada' AND OLD.status='emitida'
    AND (OLD.compra_id IS NULL OR EXISTS(SELECT 1 FROM erp.compras WHERE empresa_id=OLD.empresa_id AND id=OLD.compra_id AND status='cancelada'))
    AND EXISTS(SELECT 1 FROM erp.compras WHERE empresa_id=NEW.empresa_id AND id=NEW.compra_id AND fornecedor_id=NEW.entidade_id AND excluido_em IS NULL AND status<>'cancelada')
    AND (to_jsonb(NEW)-ARRAY['modo_operacao','compra_id','atualizado_em','atualizado_por'])=(to_jsonb(OLD)-ARRAY['modo_operacao','compra_id','atualizado_em','atualizado_por']) THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND OLD.conteudo_bloqueado_em IS NOT NULL THEN
    IF (to_jsonb(NEW)-ARRAY['modo_operacao','status','atualizado_em','atualizado_por','cancelada_em','erro_codigo','erro_mensagem','codigo_status_sefaz','motivo_status_sefaz','resposta_provedor','xml_url','pdf_url','danfe_url','versao'])
      IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['modo_operacao','status','atualizado_em','atualizado_por','cancelada_em','erro_codigo','erro_mensagem','codigo_status_sefaz','motivo_status_sefaz','resposta_provedor','xml_url','pdf_url','danfe_url','versao']) THEN
      RAISE EXCEPTION 'Nota fiscal autorizada não pode ser alterada.' USING ERRCODE='23514';
    END IF;
    IF NEW.status NOT IN ('emitida','cancelada','corrigida','denegada') OR
      (OLD.status IN ('cancelada','denegada') AND NEW.status<>OLD.status) THEN
      RAISE EXCEPTION 'Nota fiscal finalizada não pode mudar de situação.' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='INSERT' THEN NEW.conteudo_bloqueado_em:=NULL; END IF;
  
  
  IF TG_OP='UPDATE' AND OLD.provedor_documento_id IS NOT NULL AND NEW.provedor_documento_id IS DISTINCT FROM OLD.provedor_documento_id AND OLD.status<>'falha' THEN
    RAISE EXCEPTION 'O id da nota no provedor não pode ser trocado.' USING ERRCODE='23514';
  END IF;
  IF NEW.venda_id IS NOT NULL THEN
    SELECT cliente_id INTO documento FROM erp.vendas WHERE empresa_id=NEW.empresa_id AND id=NEW.venda_id;
    IF documento.cliente_id IS DISTINCT FROM NEW.entidade_id THEN RAISE EXCEPTION 'Destinatário diferente do cliente da venda.' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.compra_id IS NOT NULL THEN
    SELECT fornecedor_id INTO documento FROM erp.compras WHERE empresa_id=NEW.empresa_id AND id=NEW.compra_id;
    IF documento.fornecedor_id IS DISTINCT FROM NEW.entidade_id THEN RAISE EXCEPTION 'O emitente da nota precisa ser o fornecedor da compra.' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.provedor IS DISTINCT FROM 'simulador_local' AND NEW.direcao='saida' AND NEW.status IN ('pronta_envio','aguardando_retorno','emitida','corrigida','denegada') THEN
    SELECT * INTO config FROM erp.configuracoes_fiscais WHERE empresa_id=NEW.empresa_id AND id=NEW.configuracao_fiscal_id;
    IF NOT FOUND OR (NEW.provedor IS DISTINCT FROM config.provedor AND NOT (NEW.provedor='governo_nacional' AND NEW.tipo='nfse' AND config.provedor<>'simulador_local')) OR NEW.ambiente IS DISTINCT FROM config.ambiente
      OR NEW.modelo_emissao IS NULL OR NEW.emitente_snapshot='{}'::jsonb OR NEW.destinatario_snapshot='{}'::jsonb THEN
      RAISE EXCEPTION 'A nota não está pronta para emissão: confira a configuração fiscal.' USING ERRCODE='23514';
    END IF;
    IF NEW.status='pronta_envio' AND (NOT config.ativo OR config.excluido_em IS NOT NULL) THEN
      RAISE EXCEPTION 'Configuração fiscal inativa.' USING ERRCODE='23514';
    END IF;
    IF NEW.modelo_emissao='nfse_nacional' AND COALESCE(NEW.integracao_snapshot->>'numeracao','erp')<>'provedor'
      AND (NEW.data_competencia IS NULL OR NEW.numero_dps IS NULL OR NEW.serie_dps IS NULL
      OR NEW.codigo_municipio_emissao IS NULL OR NEW.codigo_municipio_prestacao IS NULL) THEN
      RAISE EXCEPTION 'Identificação da DPS nacional incompleta.' USING ERRCODE='23514';
    END IF;
    
    IF NEW.status IN ('aguardando_retorno','emitida') AND COALESCE(NEW.integracao_snapshot->>'numeracao','erp')='provedor' AND NEW.provedor_documento_id IS NULL
      AND COALESCE(NEW.integracao_snapshot->>'envio_incerto','false')<>'true' THEN
      RAISE EXCEPTION 'Nota enviada ao provedor sem o id do provedor.' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
