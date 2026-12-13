-- Fatura do cartão de crédito importada do arquivo do banco (OFX ou CSV): cada linha guarda o identificador do arquivo,
-- para importar de novo a mesma fatura sem duplicar.
ALTER TABLE erp.cartoes_lancamentos ADD COLUMN IF NOT EXISTS id_externo text CHECK(id_externo IS NULL OR length(id_externo) BETWEEN 1 AND 200);
CREATE UNIQUE INDEX IF NOT EXISTS cartoes_lancamentos_id_externo_uidx ON erp.cartoes_lancamentos(empresa_id,cartao_id,id_externo)
 WHERE id_externo IS NOT NULL AND excluido_em IS NULL;
