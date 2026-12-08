// Volume sintético para medir as telas do ERP com uma empresa grande (tests/erp/volume-telas.mjs). Só dados fictícios,
// gravados direto no banco local (PGlite) com os gatilhos desligados: serve para medir leitura, não regras de gravação.
export async function seedVolume(db, n) {
  const clientes = Math.max(200, Math.round(n / 10)), produtos = Math.max(100, Math.round(n / 20))
  await db.exec(`BEGIN; SET LOCAL session_replication_role = replica;
    INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente,eh_fornecedor,tipo_pessoa)
      SELECT 100000+g,1,'Cliente volume '||g,true,g%5=0,'juridica' FROM generate_series(1,${clientes}) g;
    INSERT INTO erp.produtos(id,empresa_id,nome,sku,preco_venda,custo,controla_estoque,permite_estoque_negativo)
      SELECT 100000+g,1,'Produto volume '||g,'VOL-'||g,10+g%90,5,true,true FROM generate_series(1,${produtos}) g;
    INSERT INTO erp.contas_receber(id,empresa_id,cliente_id,descricao,numero_documento,valor_total,data_emissao,data_competencia,categoria_id,status,origem,tipo_lancamento)
      SELECT 100000+g,1,100000+1+g%${clientes},'Venda volume '||g,'VOL-'||g,100+g%400,DATE '2026-01-01'+(g%340),DATE '2026-01-01'+(g%340),102,'aberto','manual',CASE WHEN g%10=0 THEN 'previsao' ELSE 'efetivo' END FROM generate_series(1,${n}) g;
    INSERT INTO erp.contas_receber_parcelas(id,empresa_id,conta_receber_id,numero_parcela,valor,valor_bruto,valor_liquido,data_vencimento,status)
      SELECT 100000+g,1,100000+g,1,100+g%400,100+g%400,100+g%400,DATE '2026-01-15'+(g%365),'aberto' FROM generate_series(1,${n}) g;
    INSERT INTO erp.contas_pagar(id,empresa_id,fornecedor_id,descricao,numero_documento,valor_total,data_emissao,data_competencia,categoria_id,status,origem,tipo_lancamento)
      SELECT 100000+g,1,100000+5*(1+g%(${clientes}/5)),'Despesa volume '||g,'VOLP-'||g,50+g%300,DATE '2026-01-01'+(g%340),DATE '2026-01-01'+(g%340),101,'aberto','manual',CASE WHEN g%10=0 THEN 'previsao' ELSE 'efetivo' END FROM generate_series(1,${n}) g;
    INSERT INTO erp.contas_pagar_parcelas(id,empresa_id,conta_pagar_id,numero_parcela,valor,valor_bruto,valor_liquido,data_vencimento,status)
      SELECT 100000+g,1,100000+g,1,50+g%300,50+g%300,50+g%300,DATE '2026-01-15'+(g%365),'aberto' FROM generate_series(1,${n}) g;
    INSERT INTO erp.pagamentos(empresa_id,tipo,conta_receber_parcela_id,conta_financeira_id,data_pagamento,valor,valor_liquido,origem,request_hash)
      SELECT 1,'receber',100000+g,101,DATE '2026-01-15'+(g%330),100+g%400,100+g%400,'manual',md5(g::text)||md5('r'||g) FROM generate_series(1,${n},2) g;
    INSERT INTO erp.pagamentos(empresa_id,tipo,conta_pagar_parcela_id,conta_financeira_id,data_pagamento,valor,valor_liquido,origem,request_hash)
      SELECT 1,'pagar',100000+g,101,DATE '2026-01-15'+(g%330),50+g%300,50+g%300,'manual',md5(g::text)||md5('p'||g) FROM generate_series(1,${n},2) g;
    UPDATE erp.contas_receber_parcelas SET status='pago' WHERE empresa_id=1 AND id>100000 AND id%2=1;
    UPDATE erp.contas_pagar_parcelas SET status='pago' WHERE empresa_id=1 AND id>100000 AND id%2=1;
    INSERT INTO erp.vendas(id,empresa_id,cliente_id,numero,tipo_documento,situacao,status,data_venda,subtotal,total,atendimento_status)
      SELECT 100000+g,1,100000+1+g%${clientes},'V'||g,CASE WHEN g%4=0 THEN 'orcamento' ELSE 'venda' END,CASE WHEN g%4=0 THEN 'em_andamento' END,CASE WHEN g%4=0 THEN 'rascunho' ELSE 'confirmada' END,DATE '2026-01-01'+(g%340),40,40,'pendente' FROM generate_series(1,${Math.round(n / 2)}) g;
    INSERT INTO erp.vendas_itens(empresa_id,venda_id,produto_id,descricao,quantidade,valor_unitario,total)
      SELECT 1,100000+g,100000+1+g%${produtos},'Item',2,20,40 FROM generate_series(1,${Math.round(n / 2)}) g;
    INSERT INTO erp.compras(id,empresa_id,fornecedor_id,numero,status,data_compra,subtotal,total,tipo_compra,tipo_movimento,origem)
      SELECT 100000+g,1,100000+5*(1+g%(${clientes}/5)),'C'||g,'confirmada',DATE '2026-01-01'+(g%340),100,100,'produto','compra','manual' FROM generate_series(1,${Math.round(n / 5)}) g;
    INSERT INTO erp.movimentacoes_estoque(empresa_id,produto_id,local_estoque_id,tipo,origem_tipo,quantidade,custo_unitario,saldo_apos,custo_medio_apos,chave_idempotencia,criado_em)
      SELECT 1,100000+1+g%${produtos},101,'entrada','manual',1,5,g,5,'vol-'||g,TIMESTAMPTZ '2026-01-01'+(g%340)*interval '1 day' FROM generate_series(1,${n}) g;
    INSERT INTO erp.saldos_estoque(empresa_id,produto_id,local_estoque_id,quantidade_fisica)
      SELECT 1,100000+g,101,50 FROM generate_series(1,${produtos}) g;
    INSERT INTO erp.ordens_servico(id,empresa_id,cliente_id,numero,status,data_inicio,subtotal,total)
      SELECT 100000+g,1,100000+1+g%${clientes},'OS'||g,'aprovada',DATE '2026-01-01'+(g%340),100,100 FROM generate_series(1,${Math.round(n / 5)}) g;
    COMMIT; ANALYZE;`)
  return { clientes, produtos, parcelas: n * 2, pagamentos: n, vendas: Math.round(n / 2), compras: Math.round(n / 5), movimentacoes: n, ordens: Math.round(n / 5) }
}
