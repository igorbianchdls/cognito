-- Uma meta de vendas só: nas empresas com o ERP (categorias gestao, clinica e completo) o CRM passa a ler e gravar
-- erp.metas_vendas. Aqui as metas que estavam só no CRM são copiadas; onde os dois lados tinham meta para o mesmo mês e
-- vendedor, fica a do ERP. A pessoa do CRM é o vendedor do ERP com o mesmo e-mail; sem par, a meta não é copiada.
-- Nada é apagado: crm.goals continua valendo para as empresas só com CRM e guarda o que não teve par.
BEGIN;

INSERT INTO erp.metas_vendas (empresa_id, vendedor_id, mes, valor)
SELECT e.id, v.id, g.month, g.value
FROM crm.goals g
JOIN shared.empresas e ON e.clerk_organization_id = g.workspace_id AND e.categoria IN ('gestao', 'clinica', 'completo')
LEFT JOIN LATERAL (
  SELECT s.id FROM shared.usuarios u
  JOIN erp.entidades s ON s.empresa_id = e.id AND lower(s.email) = lower(u.email) AND s.eh_vendedor AND s.excluido_em IS NULL
  WHERE u.clerk_user_id = g.user_id AND coalesce(s.email, '') <> ''
  ORDER BY s.ativo DESC, s.id LIMIT 1
) v ON true
WHERE g.value > 0 AND (g.user_id IS NULL OR v.id IS NOT NULL)
ON CONFLICT (empresa_id, (coalesce(vendedor_id, 0)), mes) DO NOTHING;

COMMIT;
