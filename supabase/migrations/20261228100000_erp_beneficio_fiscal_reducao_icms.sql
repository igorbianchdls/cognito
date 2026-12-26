-- NF-e em todos os estados: código de benefício fiscal (cBenef), exigido em parte deles, e redução da base do ICMS
-- (CST 20 e 70). Ficam no produto e podem ser trocados pela regra fiscal. Só colunas novas e vazias.
ALTER TABLE erp.produtos
 ADD COLUMN IF NOT EXISTS codigo_beneficio_fiscal text,
 ADD COLUMN IF NOT EXISTS reducao_base_icms numeric(7,4);
ALTER TABLE erp.regras_fiscais
 ADD COLUMN IF NOT EXISTS codigo_beneficio_fiscal text,
 ADD COLUMN IF NOT EXISTS reducao_base_icms numeric(7,4);

ALTER TABLE erp.produtos
 ADD CONSTRAINT produtos_codigo_beneficio_fiscal_check CHECK (codigo_beneficio_fiscal IS NULL OR codigo_beneficio_fiscal ~ '^([A-Z0-9]{8}|[A-Z0-9]{10}|SEM CBENEF)$'),
 ADD CONSTRAINT produtos_reducao_base_icms_check CHECK (reducao_base_icms IS NULL OR (reducao_base_icms > 0 AND reducao_base_icms < 100));
ALTER TABLE erp.regras_fiscais
 ADD CONSTRAINT regras_fiscais_codigo_beneficio_fiscal_check CHECK (codigo_beneficio_fiscal IS NULL OR codigo_beneficio_fiscal ~ '^([A-Z0-9]{8}|[A-Z0-9]{10}|SEM CBENEF)$'),
 ADD CONSTRAINT regras_fiscais_reducao_base_icms_check CHECK (reducao_base_icms IS NULL OR (reducao_base_icms > 0 AND reducao_base_icms < 100));

COMMENT ON COLUMN erp.produtos.codigo_beneficio_fiscal IS 'Código de benefício fiscal da tabela do estado (cBenef) para CST com isenção, redução ou diferimento.';
COMMENT ON COLUMN erp.produtos.reducao_base_icms IS 'Percentual de redução da base do ICMS próprio (pRedBC), usado nos CST 20, 70 e 90 e no CSOSN 900.';
