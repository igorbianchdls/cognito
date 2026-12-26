-- NF-e e NFC-e direto na SEFAZ, sem provedor pago, e o fim da Notaas (nenhuma empresa a usava: sem chave e sem nota).
--  * O ERP passa a numerar as notas de produto: de que número continuar (quem já emitia em outro sistema).
--  * Os XML oficiais ficam no banco: a nota assinada é gravada antes de ir à SEFAZ, para poder consultar ou repetir o
--    mesmo envio quando a resposta não chega.
--  * Notas recebidas passam a vir do serviço nacional da SEFAZ, que entrega o XML junto e pede uma hora entre consultas.
BEGIN;

ALTER TABLE erp.configuracoes_fiscais
 DROP CONSTRAINT IF EXISTS configuracoes_fiscais_notaas_certificado_impressao_check,
 DROP CONSTRAINT IF EXISTS configuracoes_fiscais_notaas_projeto_id_check,
 DROP COLUMN IF EXISTS notaas_projeto_id,
 DROP COLUMN IF EXISTS notaas_certificado_impressao,
 ADD COLUMN proximo_numero_nfe integer CHECK(proximo_numero_nfe BETWEEN 1 AND 999999999),
 ADD COLUMN serie_nfce integer CHECK(serie_nfce BETWEEN 0 AND 889),
 ADD COLUMN proximo_numero_nfce integer CHECK(proximo_numero_nfce BETWEEN 1 AND 999999999);
COMMENT ON COLUMN erp.configuracoes_fiscais.proximo_numero_nfe IS 'Número a partir do qual o ERP emite a NF-e (quem já emitia em outro sistema). Depois segue a sequência das notas.';
COMMENT ON COLUMN erp.configuracoes_fiscais.proximo_numero_nfce IS 'O mesmo, para a NFC-e.';
GRANT UPDATE(proximo_numero_nfe,serie_nfce,proximo_numero_nfce) ON erp.configuracoes_fiscais TO erp_runtime;

CREATE TABLE erp.notas_fiscais_xml(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 empresa_id bigint NOT NULL REFERENCES shared.empresas(id) ON DELETE RESTRICT,
 nota_fiscal_id bigint NOT NULL,
 tipo text NOT NULL CHECK(tipo IN ('nfe_assinada','nfe_autorizada','cancelamento','carta_correcao')),
 sequencial smallint NOT NULL DEFAULT 1 CHECK(sequencial BETWEEN 1 AND 999),
 chave_acesso text NOT NULL CHECK(chave_acesso ~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$'),
 xml text NOT NULL CHECK(length(xml) BETWEEN 50 AND 5000000),
 criado_em timestamptz NOT NULL DEFAULT now(),
 criado_por bigint REFERENCES shared.usuarios(id),
 UNIQUE(empresa_id,nota_fiscal_id,tipo,chave_acesso,sequencial),
 FOREIGN KEY(empresa_id,nota_fiscal_id) REFERENCES erp.notas_fiscais(empresa_id,id) ON DELETE RESTRICT
);
CREATE INDEX notas_fiscais_xml_criado_por_idx ON erp.notas_fiscais_xml(criado_por);
COMMENT ON TABLE erp.notas_fiscais_xml IS 'XML oficiais da NF-e/NFC-e emitidas pelo ERP: a nota assinada (gravada antes do envio), a autorizada, o cancelamento e as cartas. Só recebe linhas: nunca muda nem apaga.';
ALTER TABLE erp.notas_fiscais_xml ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erp.notas_fiscais_xml FROM PUBLIC,anon,authenticated,erp_runtime;
GRANT SELECT,INSERT ON erp.notas_fiscais_xml TO erp_runtime,service_role;
CREATE POLICY ler_nota_xml ON erp.notas_fiscais_xml FOR SELECT TO erp_runtime
 USING(shared.has_erp_capability(empresa_id,'erp.vendas.visualizar'));
CREATE POLICY inserir_nota_xml ON erp.notas_fiscais_xml FOR INSERT TO erp_runtime
 WITH CHECK(shared.has_erp_capability(empresa_id,'erp.vendas.gerenciar'));

ALTER TABLE erp.notas_recebidas ADD COLUMN xml text CHECK(length(xml)<=5000000);
GRANT UPDATE(xml) ON erp.notas_recebidas TO erp_runtime,service_role;
COMMENT ON TABLE erp.notas_recebidas IS 'NF-e emitidas contra o CNPJ da empresa, lidas do serviço nacional da SEFAZ, com manifestação e importação como compra.';
-- O ponto da leitura é por ambiente; ao trocar de homologação para produção começa do zero.
ALTER TABLE erp.notas_recebidas_sincronizacoes
 ADD COLUMN ambiente text CHECK(ambiente IN ('homologacao','producao')),
 ADD COLUMN aguardar_ate timestamptz;
GRANT UPDATE(ambiente,aguardar_ate) ON erp.notas_recebidas_sincronizacoes TO erp_runtime,service_role;

COMMIT;
