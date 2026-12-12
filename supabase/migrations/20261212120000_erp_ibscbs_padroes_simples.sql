-- Reforma tributária (IBS/CBS) na NF-e e NFC-e do Simples Nacional, obrigatória a partir de 01/01/2027.
-- Empresa: classificação padrão do IBS/CBS (vale para produtos e serviços sem a sua), código de atividade do Simples
-- padrão, se a empresa optou pelo regime regular do IBS/CBS, e as alíquotas que a lei deixa para cada ano ou faixa
-- (CBS a partir de 2027; IBS e CBS dentro do Simples, conforme a faixa do anexo). Produto: código de atividade do Simples.
-- Tudo opcional: o ERP diz na prévia da nota o que falta, em vez de inventar alíquota.
BEGIN;

ALTER TABLE erp.configuracoes_fiscais
 ADD COLUMN ibscbs_cst_padrao text CHECK (ibscbs_cst_padrao IS NULL OR ibscbs_cst_padrao ~ '^[0-9]{3}$'),
 ADD COLUMN ibscbs_classificacao_padrao text CHECK (ibscbs_classificacao_padrao IS NULL OR ibscbs_classificacao_padrao ~ '^[0-9]{6}$'),
 ADD COLUMN codigo_atividade_simples_padrao text CHECK (codigo_atividade_simples_padrao IS NULL OR codigo_atividade_simples_padrao IN ('01','02','03','04','90')),
 ADD COLUMN ibscbs_regime_regular boolean NOT NULL DEFAULT false,
 ADD COLUMN aliquota_cbs numeric(7,4) CHECK (aliquota_cbs IS NULL OR aliquota_cbs BETWEEN 0 AND 100),
 ADD COLUMN aliquota_ibs_estadual numeric(7,4) CHECK (aliquota_ibs_estadual IS NULL OR aliquota_ibs_estadual BETWEEN 0 AND 100),
 ADD COLUMN aliquota_ibs_municipal numeric(7,4) CHECK (aliquota_ibs_municipal IS NULL OR aliquota_ibs_municipal BETWEEN 0 AND 100),
 ADD COLUMN aliquota_ibs_simples numeric(7,4) CHECK (aliquota_ibs_simples IS NULL OR aliquota_ibs_simples BETWEEN 0 AND 100),
 ADD COLUMN aliquota_cbs_simples numeric(7,4) CHECK (aliquota_cbs_simples IS NULL OR aliquota_cbs_simples BETWEEN 0 AND 100),
 ADD CONSTRAINT configuracoes_fiscais_ibscbs_padrao_chk CHECK (
  (ibscbs_cst_padrao IS NULL) = (ibscbs_classificacao_padrao IS NULL)
  AND (ibscbs_classificacao_padrao IS NULL OR left(ibscbs_classificacao_padrao,3) = ibscbs_cst_padrao));
COMMENT ON COLUMN erp.configuracoes_fiscais.ibscbs_classificacao_padrao IS 'cClassTrib padrão do IBS/CBS, usado nos produtos e serviços sem classificação própria.';
COMMENT ON COLUMN erp.configuracoes_fiscais.codigo_atividade_simples_padrao IS 'Código de atividade do Simples na NF-e (01, 02, 03, 04 ou 90), para produtos sem o seu.';
COMMENT ON COLUMN erp.configuracoes_fiscais.ibscbs_regime_regular IS 'Empresa do Simples que optou por recolher IBS e CBS pelo regime regular (tipoRegimeIbsCbs 1).';
COMMENT ON COLUMN erp.configuracoes_fiscais.aliquota_cbs IS 'Alíquota da CBS (%). Vazia: 0,9% em 2026; a partir de 2027 é obrigatória.';
COMMENT ON COLUMN erp.configuracoes_fiscais.aliquota_ibs_simples IS 'Percentual do IBS dentro do Simples, conforme a faixa do anexo (%).';
COMMENT ON COLUMN erp.configuracoes_fiscais.aliquota_cbs_simples IS 'Percentual da CBS dentro do Simples, conforme a faixa do anexo (%).';

ALTER TABLE erp.produtos
 ADD COLUMN codigo_atividade_simples text CHECK (codigo_atividade_simples IS NULL OR codigo_atividade_simples IN ('01','02','03','04','90'));
COMMENT ON COLUMN erp.produtos.codigo_atividade_simples IS 'Código de atividade do Simples na NF-e (01 revenda ou industrialização, 02 demais bens, 03/04 Zona Franca, 90 não tributável).';

COMMIT;
