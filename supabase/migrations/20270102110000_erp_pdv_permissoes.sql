-- PDV: perfil Caixa e quem opera e supervisiona. Aplicar só depois de o código com o PDV estar no ar (ver 20270102100000_erp_pdv.sql).
BEGIN;
INSERT INTO shared.perfis_acesso (id, nome, descricao) VALUES ('caixa', 'Caixa', 'Opera o PDV: abre o caixa, vende e fecha o próprio turno.') ON CONFLICT (id) DO NOTHING;
INSERT INTO shared.permissoes_perfil (perfil_acesso_id, capability)
SELECT p.perfil, p.capability FROM (VALUES ('administrador', 'erp.pdv.operar'), ('administrador', 'erp.pdv.supervisionar'), ('vendas', 'erp.pdv.operar'), ('caixa', 'erp.pdv.operar')) AS p (perfil, capability)
JOIN shared.perfis_acesso a ON a.id = p.perfil
ON CONFLICT DO NOTHING;
COMMIT;
