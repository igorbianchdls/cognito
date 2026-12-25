-- CNPJ alfanumérico (Receita Federal): 12 posições com letras ou números e 2 dígitos verificadores.
-- O certificado A1 de empresa com CNPJ novo era recusado por esta trava. Os CNPJs atuais continuam válidos.
BEGIN;
ALTER TABLE erp.certificados_fiscais DROP CONSTRAINT certificados_fiscais_cnpj_check;
ALTER TABLE erp.certificados_fiscais ADD CONSTRAINT certificados_fiscais_cnpj_check CHECK(cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$');
COMMIT;
