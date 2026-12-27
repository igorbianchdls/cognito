-- CNPJ ou CPF do contador, autorizado a baixar o XML da NF-e (grupo autXML). A SEFAZ da Bahia recusa a nota sem ele
-- (rejeição 486); nos outros estados é opcional. Só uma coluna nova e vazia.
ALTER TABLE erp.configuracoes_fiscais ADD COLUMN IF NOT EXISTS documento_contador text;
ALTER TABLE erp.configuracoes_fiscais
 ADD CONSTRAINT configuracoes_fiscais_documento_contador_check CHECK (documento_contador IS NULL OR documento_contador ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$');
COMMENT ON COLUMN erp.configuracoes_fiscais.documento_contador IS 'CNPJ ou CPF do contador (sem pontuação), que vai na NF-e como autorizado a baixar o XML.';
