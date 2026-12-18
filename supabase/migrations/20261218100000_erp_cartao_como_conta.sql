-- O cartão de crédito vira um tipo de conta financeira (como no Conta Azul): cada cartão fica ligado a uma conta
-- do tipo 'cartao', e a fatura (compras, importação OFX/CSV, fechamento e pagamento) abre a partir dela.
-- conta_financeira_id continua sendo a conta que paga a fatura.
BEGIN;

ALTER TABLE erp.cartoes_corporativos ADD COLUMN IF NOT EXISTS conta_cartao_id bigint;
ALTER TABLE erp.cartoes_corporativos DROP CONSTRAINT IF EXISTS cartoes_corporativos_conta_cartao_fk;
ALTER TABLE erp.cartoes_corporativos ADD CONSTRAINT cartoes_corporativos_conta_cartao_fk
  FOREIGN KEY (empresa_id, conta_cartao_id) REFERENCES erp.contas_financeiras(empresa_id, id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS cartoes_corporativos_conta_cartao_idx ON erp.cartoes_corporativos(empresa_id, conta_cartao_id) WHERE conta_cartao_id IS NOT NULL;

-- Cartões já cadastrados ganham a conta do tipo cartão, com o mesmo nome e o banco emissor.
DO $$
DECLARE r record; nova bigint;
BEGIN
  FOR r IN SELECT c.id, c.empresa_id, c.nome, c.ativo, c.criado_por, e.nome AS emissor
           FROM erp.cartoes_corporativos c JOIN erp.entidades e ON e.empresa_id = c.empresa_id AND e.id = c.emissor_id
           WHERE c.conta_cartao_id IS NULL LOOP
    INSERT INTO erp.contas_financeiras(empresa_id, nome, tipo, banco, ativo, criado_por)
    VALUES (r.empresa_id, r.nome, 'cartao', left(r.emissor, 120), r.ativo, r.criado_por) RETURNING id INTO nova;
    UPDATE erp.cartoes_corporativos SET conta_cartao_id = nova WHERE id = r.id;
  END LOOP;
END $$;

COMMIT;
