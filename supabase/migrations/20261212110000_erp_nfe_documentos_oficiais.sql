-- NF-e e NFC-e pelo provedor fiscal: os arquivos oficiais (XML autorizado, DANFE e XML dos eventos de cancelamento e
-- carta de correção) passam pelo mesmo registro da NFS-e, que antes aceitava só NFS-e.
BEGIN;
CREATE OR REPLACE FUNCTION erp.registrar_documento_oficial(p_empresa bigint,p_nota bigint,p_finalidade text,p_caminho text,p_nome text,p_mime text,p_tamanho bigint,p_hash text)
 RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE n erp.notas_fiscais; a erp.arquivos; actor bigint; extensao text;
BEGIN
  actor:=shared.current_user_id();
  IF p_empresa IS DISTINCT FROM shared.erp_empresa_contexto() OR actor IS NULL THEN
    RAISE EXCEPTION 'Contexto fiscal inválido' USING ERRCODE='42501'; END IF;
  SELECT * INTO n FROM erp.notas_fiscais WHERE empresa_id=p_empresa AND id=p_nota AND excluido_em IS NULL;
  IF n.id IS NULL OR n.tipo NOT IN ('nfse','nfe','nfce') OR n.direcao<>'saida' OR n.modo_operacao<>'real' OR n.status NOT IN ('emitida','cancelada')
    OR NOT shared.has_erp_capability(p_empresa,'erp.vendas.gerenciar') THEN
    RAISE EXCEPTION 'Sem permissão para registrar este documento fiscal.' USING ERRCODE='42501'; END IF;
  extensao:=CASE p_mime WHEN 'application/pdf' THEN 'pdf' WHEN 'application/xml' THEN 'xml' END;
  IF extensao IS NULL OR p_finalidade NOT IN ('xml_autorizado','documento_auxiliar','xml_evento')
    OR (p_finalidade='documento_auxiliar')<>(extensao='pdf') OR p_tamanho NOT BETWEEN 1 AND 10485760 OR p_hash !~ '^[0-9a-f]{64}$'
    OR p_caminho IS DISTINCT FROM p_empresa||'/notas/'||p_nota||'/oficial/'||p_finalidade||'-'||p_hash||'.'||extensao
    OR p_nome !~ '^[A-Za-z0-9._-]{1,120}$' THEN
    RAISE EXCEPTION 'Referência do documento fiscal inválida' USING ERRCODE='22023'; END IF;
  INSERT INTO erp.arquivos(empresa_id,bucket,caminho,nome,mime_type,tamanho_bytes,hash_sha256,criado_por,atualizado_por,metadata)
    VALUES(p_empresa,'erp-fiscal',p_caminho,p_nome,p_mime,p_tamanho,p_hash,actor,actor,jsonb_build_object('documento','nota_fiscal','nota_fiscal_id',p_nota,'origem','provedor','provedor',n.provedor))
    ON CONFLICT(bucket,caminho) WHERE bucket='erp-fiscal' DO NOTHING;
  SELECT * INTO a FROM erp.arquivos WHERE bucket='erp-fiscal' AND caminho=p_caminho;
  IF a.empresa_id<>p_empresa OR a.hash_sha256<>p_hash OR a.tamanho_bytes<>p_tamanho OR a.excluido_em IS NOT NULL THEN
    RAISE EXCEPTION 'Arquivo fiscal já registrado com outros metadados' USING ERRCODE='23514'; END IF;
  INSERT INTO erp.notas_fiscais_arquivos(empresa_id,nota_fiscal_id,arquivo_id,finalidade,descricao,criado_por)
    VALUES(p_empresa,p_nota,a.id,p_finalidade,CASE p_finalidade WHEN 'xml_autorizado' THEN 'XML oficial da '||(CASE n.tipo WHEN 'nfse' THEN 'NFS-e' WHEN 'nfe' THEN 'NF-e' ELSE 'NFC-e' END)||' (provedor)'
      WHEN 'documento_auxiliar' THEN CASE n.tipo WHEN 'nfse' THEN 'PDF oficial da NFS-e (provedor)' ELSE 'DANFE da '||(CASE n.tipo WHEN 'nfse' THEN 'NFS-e' WHEN 'nfe' THEN 'NF-e' ELSE 'NFC-e' END)||' (provedor)' END
      ELSE 'XML de evento da '||(CASE n.tipo WHEN 'nfse' THEN 'NFS-e' WHEN 'nfe' THEN 'NF-e' ELSE 'NFC-e' END)||' (provedor)' END,actor)
    ON CONFLICT(empresa_id,nota_fiscal_id,arquivo_id) DO NOTHING;
  RETURN a.id;
END $function$;
REVOKE ALL ON FUNCTION erp.registrar_documento_oficial(bigint,bigint,text,text,text,text,bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION erp.registrar_documento_oficial(bigint,bigint,text,text,text,text,bigint,text) TO erp_runtime,service_role;
COMMIT;
