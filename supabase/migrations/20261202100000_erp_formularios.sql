-- Formulários no padrão de mercado: vendedor do contrato, data de abertura da empresa e código de referência da compra.

-- Contrato: vendedor responsável (vai para as vendas geradas).
ALTER TABLE erp.contratos_vendas ADD COLUMN vendedor_id bigint;
ALTER TABLE erp.contratos_vendas ADD CONSTRAINT contratos_vendas_vendedor_fk FOREIGN KEY (empresa_id, vendedor_id) REFERENCES erp.entidades(empresa_id, id) ON DELETE RESTRICT;
CREATE INDEX contratos_vendas_vendedor_idx ON erp.contratos_vendas(empresa_id, vendedor_id) WHERE vendedor_id IS NOT NULL;

-- Cadastro de pessoa: data de abertura da empresa (vem da busca por CNPJ).
ALTER TABLE erp.entidades ADD COLUMN data_abertura date;

-- Compra: número da nota ou documento do fornecedor.
ALTER TABLE erp.compras ADD COLUMN codigo_referencia text CHECK (codigo_referencia IS NULL OR length(codigo_referencia) <= 60);
