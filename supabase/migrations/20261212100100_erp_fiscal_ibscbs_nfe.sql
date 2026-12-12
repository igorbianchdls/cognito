-- Reforma tributária (IBS/CBS, LC 214/2025) e NF-e de produto pelo provedor fiscal.
-- Serviço: CST e classificação tributária do IBS/CBS (e o indicador de operação da NFS-e), que vão na NFS-e.
-- Produto: o que a NF-e pede por item além do NCM e da origem que já existiam (CFOP, situação tributária do ICMS
-- conforme o regime, PIS/COFINS e IBS/CBS). Empresa: série e natureza da operação padrão da NF-e.
-- Tudo opcional: sem preencher, o provedor usa o padrão configurado nele (ou recusa, dizendo o que falta).
BEGIN;

ALTER TABLE erp.servicos
 ADD COLUMN ibscbs_cst text CHECK (ibscbs_cst IS NULL OR ibscbs_cst ~ '^[0-9]{3}$'),
 ADD COLUMN ibscbs_classificacao text CHECK (ibscbs_classificacao IS NULL OR ibscbs_classificacao ~ '^[0-9]{6}$'),
 ADD COLUMN ibscbs_indicador_operacao text CHECK (ibscbs_indicador_operacao IS NULL OR ibscbs_indicador_operacao ~ '^[0-9]{6}$');
COMMENT ON COLUMN erp.servicos.ibscbs_cst IS 'CST do IBS/CBS (3 dígitos) da NFS-e.';
COMMENT ON COLUMN erp.servicos.ibscbs_classificacao IS 'Classificação tributária do IBS/CBS (cClassTrib, 6 dígitos).';
COMMENT ON COLUMN erp.servicos.ibscbs_indicador_operacao IS 'Indicador da operação do IBS/CBS na NFS-e (cIndOp, 6 dígitos).';

ALTER TABLE erp.produtos
 ADD COLUMN cfop text CHECK (cfop IS NULL OR cfop ~ '^[5-7][0-9]{3}$'),
 ADD COLUMN cst_icms text CHECK (cst_icms IS NULL OR cst_icms ~ '^[0-9]{2}$'),
 ADD COLUMN csosn text CHECK (csosn IS NULL OR csosn ~ '^[0-9]{3}$'),
 ADD COLUMN aliquota_icms numeric(5,2) CHECK (aliquota_icms IS NULL OR aliquota_icms BETWEEN 0 AND 100),
 ADD COLUMN cst_pis_cofins text CHECK (cst_pis_cofins IS NULL OR cst_pis_cofins ~ '^[0-9]{2}$'),
 ADD COLUMN ibscbs_cst text CHECK (ibscbs_cst IS NULL OR ibscbs_cst ~ '^[0-9]{3}$'),
 ADD COLUMN ibscbs_classificacao text CHECK (ibscbs_classificacao IS NULL OR ibscbs_classificacao ~ '^[0-9]{6}$');
COMMENT ON COLUMN erp.produtos.cfop IS 'CFOP de venda dentro do estado (5xxx). Na venda para outro estado o ERP troca o 5 inicial por 6.';
COMMENT ON COLUMN erp.produtos.cst_icms IS 'CST do ICMS (2 dígitos), para empresa do regime normal.';
COMMENT ON COLUMN erp.produtos.csosn IS 'CSOSN (3 dígitos), para empresa do Simples Nacional ou MEI.';

ALTER TABLE erp.configuracoes_fiscais
 ADD COLUMN serie_nfe integer CHECK (serie_nfe IS NULL OR serie_nfe BETWEEN 0 AND 889),
 ADD COLUMN natureza_operacao_padrao text CHECK (natureza_operacao_padrao IS NULL OR length(btrim(natureza_operacao_padrao)) BETWEEN 1 AND 60);
COMMENT ON COLUMN erp.configuracoes_fiscais.serie_nfe IS 'Série da NF-e (modelo 55). Vazio: a série padrão do provedor.';

COMMIT;
