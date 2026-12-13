-- NFS-e pela API do governo (Sefin Nacional / Emissor Nacional): gratuita, para empresas de municípios que aceitam a
-- emissão nacional. O resto continua no provedor (Notaas). Documentação: src/products/erp/server/fiscal/governo/README.md
BEGIN;

-- Rota da NFS-e por empresa: automatico (governo quando der, senão provedor), governo (sempre) ou provedor (nunca o governo).
-- Empresas que já existem ficam em "provedor" até alguém ligar a rota automática na tela; as novas nascem em "automatico".
ALTER TABLE erp.configuracoes_fiscais
 ADD COLUMN nfse_rota text NOT NULL DEFAULT 'provedor' CHECK(nfse_rota IN ('automatico','governo','provedor')),
 -- Séries próprias da DPS no governo (faixa 1–49999 = aplicativo próprio do contribuinte), separadas da série do provedor.
 ADD COLUMN serie_dps_governo text NOT NULL DEFAULT '900' CHECK(serie_dps_governo ~ '^([0-9]{1,4}|[0-4][0-9]{4})$'),
 ADD COLUMN serie_dps_governo_teste text NOT NULL DEFAULT '901' CHECK(serie_dps_governo_teste ~ '^([0-9]{1,4}|[0-4][0-9]{4})$'),
 -- Só mande a inscrição municipal se a prefeitura a cadastrou no CNC nacional (senão o governo recusa com E0120).
 ADD COLUMN governo_informar_im boolean NOT NULL DEFAULT false,
 -- Lei 12.741: percentual aproximado dos tributos (no Simples ME/EPP, o do Simples). Exigido pelo governo em ME/EPP e não optantes.
 ADD COLUMN percentual_tributos_aproximado numeric(5,2) CHECK(percentual_tributos_aproximado IS NULL OR percentual_tributos_aproximado BETWEEN 0 AND 99.99),
 ADD CONSTRAINT configuracoes_fiscais_series_governo_chk CHECK(serie_dps_governo<>serie_dps_governo_teste AND serie_dps_governo<>serie_dps AND serie_dps_governo_teste<>serie_dps);
ALTER TABLE erp.configuracoes_fiscais ALTER COLUMN nfse_rota SET DEFAULT 'automatico';
GRANT UPDATE(nfse_rota,serie_dps_governo,serie_dps_governo_teste,governo_informar_im,percentual_tributos_aproximado) ON erp.configuracoes_fiscais TO erp_runtime;

-- Municípios e a adesão ao Sistema Nacional NFS-e (cache da consulta pública do ADN, mais ajustes manuais).
-- Tabela global (sem empresa): todos leem. O servidor grava o que o ADN devolveu (origem 'api'); linha manual
-- (origem 'manual', ajustada por nós no banco) nunca é sobrescrita pela consulta.
CREATE TABLE erp.nfse_municipios(
 codigo_ibge text PRIMARY KEY CHECK(codigo_ibge ~ '^[0-9]{7}$'),
 nome text CHECK(nome IS NULL OR length(nome) BETWEEN 1 AND 120),
 uf text CHECK(uf IS NULL OR uf ~ '^[A-Z]{2}$'),
 aderente_ambiente_nacional boolean,
 -- Aceita a emissão pelo Emissor Nacional / Sefin Nacional (é o que decide a rota pelo governo).
 aderente_emissor_nacional boolean,
 -- Regimes que podem emitir pelo governo neste município (null = todos): simples_nacional, mei, lucro_presumido...
 regimes_permitidos text[],
 origem text NOT NULL DEFAULT 'api' CHECK(origem IN ('api','manual')),
 parametros jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(parametros)='object'),
 observacao text CHECK(observacao IS NULL OR length(observacao)<=500),
 verificado_em timestamptz NOT NULL DEFAULT now(),
 atualizado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE erp.nfse_municipios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erp.nfse_municipios FROM PUBLIC,anon,authenticated,erp_runtime;
GRANT SELECT,INSERT,UPDATE(nome,uf,aderente_ambiente_nacional,aderente_emissor_nacional,parametros,verificado_em,atualizado_em) ON erp.nfse_municipios TO erp_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON erp.nfse_municipios TO service_role;
CREATE POLICY ler_nfse_municipios ON erp.nfse_municipios FOR SELECT TO erp_runtime USING(true);
CREATE POLICY gravar_nfse_municipios ON erp.nfse_municipios FOR INSERT TO erp_runtime WITH CHECK(origem='api' AND regimes_permitidos IS NULL AND observacao IS NULL);
CREATE POLICY atualizar_nfse_municipios ON erp.nfse_municipios FOR UPDATE TO erp_runtime USING(origem='api') WITH CHECK(origem='api');
COMMENT ON TABLE erp.nfse_municipios IS 'Adesão dos municípios ao Sistema Nacional NFS-e (consulta do ADN em cache + ajustes manuais). Decide se a NFS-e pode sair pela API do governo.';

-- Integridade da nota: a NFS-e real pode sair pela API do governo (provedor governo_nacional) mesmo com a empresa
-- configurada na Notaas; fora isso, a nota real segue no provedor da configuração. Resto igual à versão anterior.
CREATE OR REPLACE FUNCTION erp.validar_integridade_nota_fiscal()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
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
  -- O id da nota no provedor, uma vez gravado, não muda (é por ele que o aviso do provedor acha a nota). A exceção é
  -- a nota recusada: corrigida e reenviada, ela ganha um id novo no provedor.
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
    -- Nota real autorizada por provedor assíncrono: precisa do id do provedor (é por ele que o retorno chega).
    IF NEW.status IN ('aguardando_retorno','emitida') AND COALESCE(NEW.integracao_snapshot->>'numeracao','erp')='provedor' AND NEW.provedor_documento_id IS NULL
      AND COALESCE(NEW.integracao_snapshot->>'envio_incerto','false')<>'true' THEN
      RAISE EXCEPTION 'Nota enviada ao provedor sem o id do provedor.' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

COMMIT;
