-- CRM, pacote de vendas: regra da empresa calculada uma vez por consulta; visões salvas; regras automáticas de vendas;
-- lembretes de atividades; formulários de captura; visibilidade por responsável; metas de vendas.
BEGIN;

-- ---------------------------------------------------------------- empresa do contato/negócio/atividade: uma vez por consulta
-- (crm.company_ok rodava uma consulta por linha; 50 mil contatos num recálculo de pontuação levavam 12 s.)
DROP POLICY "contacts: company" ON crm.contacts;
DROP POLICY "deals: company" ON crm.deals;
DROP POLICY "tasks: company" ON crm.tasks;
CREATE POLICY "contacts: company" ON crm.contacts AS RESTRICTIVE FOR ALL TO authenticated USING (true)
  WITH CHECK (company_id IS NULL OR company_id IN (SELECT id FROM crm.companies WHERE workspace_id = (SELECT editor.org())));
CREATE POLICY "deals: company" ON crm.deals AS RESTRICTIVE FOR ALL TO authenticated USING (true)
  WITH CHECK (company_id IS NULL OR company_id IN (SELECT id FROM crm.companies WHERE workspace_id = (SELECT editor.org())));
CREATE POLICY "tasks: company" ON crm.tasks AS RESTRICTIVE FOR ALL TO authenticated USING (true)
  WITH CHECK (company_id IS NULL OR company_id IN (SELECT id FROM crm.companies WHERE workspace_id = (SELECT editor.org())));

COMMIT;
