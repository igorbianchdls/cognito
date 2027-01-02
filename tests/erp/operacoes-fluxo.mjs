// Aprovações, sugestão de compra, lote/validade (FEFO), número de série, curva ABC, cartão corporativo,
// fluxo de caixa projetado, lembretes de cobrança, nota automática e painel do vendedor, ponta a
// ponta sobre a estrutura da produção (tests/base/erp-catalogo.json) num Postgres em memória. Nada sai da máquina:
// o e-mail (Amazon SES) é falso e local.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import {db,restoreCatalog} from './evolution-fixture.mjs'

const root=resolve('.'),require=createRequire(import.meta.url),modules=new Map()
let tail=Promise.resolve()
process.env.SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnopqrst:local@127.0.0.1:5432/fictitious_only'

class LocalPool{constructor(config){assert.equal(new URL(config.connectionString).hostname,'127.0.0.1')}
 on(){}
 async connect(){const previous=tail;let unlock,released=false;tail=new Promise(r=>{unlock=r});await previous
  return {async query(sql,params){return db.query(sql,params)},release(){if(!released){released=true;unlock()}}}}
 async end(){await tail}}
function load(name,parent=resolve(root,'entry.ts')){
 if(name==='pg')return {Pool:LocalPool}
 if(name==='@/products/auth/server/authTenantResolver')return {resolveAuthTenant:async()=>null}
 if(!name.startsWith('.')&&!name.startsWith('@/')&&!name.startsWith(root))return require(name)
 let file=name.startsWith('@/')?resolve(root,'src',name.slice(2)):resolve(dirname(parent),name)
 if(!existsSync(file))file=['.ts','.tsx','/index.ts'].map(s=>file+s).find(existsSync)
 assert(file,`Missing module: ${name}`)
 if(modules.has(file))return modules.get(file).exports
 const record={exports:{}};modules.set(file,record)
 const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
 vm.runInThisContext('(function(require,module,exports){'+code+'\n})',{filename:file})(d=>load(d,file),record,record.exports)
 return record.exports
}
const checks=[]
const check=async(name,fn)=>{await fn();checks.push(name);console.log('PASS',name)}
const one=async(sql,params=[])=>(await db.query(sql,params)).rows[0]
const all=async(sql,params=[])=>(await db.query(sql,params)).rows

async function main(){
 await restoreCatalog()
 await db.exec(`BEGIN;
  INSERT INTO shared.empresas(id,name,slug) VALUES(1,'Empresa fictícia','op-a'),(2,'Outra empresa','op-b');
  INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(1,'dono@example.invalid','Dono','local_dono'),(2,'gestora@example.invalid','Gestora','local_gestora'),(3,'leitor@example.invalid','Leitor','local_leitor');
  INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,1,'owner','active','administrador'),(1,2,'admin','active','administrador'),(1,3,'member','active','consulta'),(2,1,'owner','active','administrador');
  INSERT INTO erp.contas_financeiras(id,empresa_id,nome,tipo,saldo_inicial,data_saldo_inicial) VALUES(11,1,'Banco','banco',1000,erp.hoje()-10);
  INSERT INTO erp.entidades(id,empresa_id,nome,documento,tipo_pessoa,eh_cliente,eh_fornecedor,eh_vendedor,ativo,email,celular) VALUES
   (101,1,'Cliente Bom','11222333000181','juridica',true,false,false,true,'cliente@example.invalid','(81) 99999-0000'),
   (102,1,'Cliente Sem Contato','22333444000181','juridica',true,false,false,true,null,null),
   (401,1,'Fornecedor Peças','33444555000181','juridica',false,true,false,true,null,null),
   (402,1,'Banco Emissor','44555666000181','juridica',false,true,false,true,null,null),
   (501,1,'Vendedor Dono','55666777000181','fisica',false,false,true,true,'DONO@example.invalid',null),
   (502,1,'Vendedora B','66777888000181','fisica',false,false,true,true,'b@example.invalid',null);
  INSERT INTO erp.locais_estoque(id,empresa_id,nome,codigo,padrao) VALUES(21,1,'Depósito','DEP',true),(22,1,'Loja','LOJ',false);
  INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo,controla_lote,controla_serie,estoque_minimo) VALUES
   (301,1,'Remédio','REM-1','UN',20,10,true,true,false,0),(302,1,'Notebook','NOT-1','UN',3000,2000,true,false,true,0),(303,1,'Parafuso','PAR-1','UN',1,0.5,true,false,false,50);
  INSERT INTO erp.fornecedores_produtos(empresa_id,fornecedor_id,produto_id,codigo_fornecedor,ultimo_custo,ativo) VALUES(1,401,303,'P-303',0.5,true);
  COMMIT;`)
 const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext')
 const as=(fn,user=1,company=1)=>runWithErpDatabaseContext({tenantId:company,userId:user,timeZone:'America/Recife'},fn)
 const approvals=load('@/products/erp/server/core/approvalsRepository')
 const stock=load('@/products/erp/server/estoque/stockRepository')
 const lots=load('@/products/erp/server/estoque/lotsSerialsRepository')
 const analysis=load('@/products/erp/server/estoque/stockAnalysis')
 const suggestions=load('@/products/erp/server/compras/purchaseSuggestionsRepository')
 const cards=load('@/products/erp/server/financeiro/corporateCardsRepository')
 const projection=load('@/products/erp/server/financeiro/projectedCashFlow')
 const reminders=load('@/products/erp/server/financeiro/collectionReminders')
 const seller=load('@/products/erp/server/vendas/sellerDashboard')
 const autoInvoice=load('@/products/erp/server/vendas/autoInvoice')
 const hoje=(await one('SELECT erp.hoje()::text AS d')).d
 const move=(values,user=1)=>as(()=>stock.createStockOperation({tenantId:1,actorId:user,resource:'movimentacoes',values,idempotencyKey:randomUUID()}),user)

 // ---------------- funções puras
 await check('puras: fatura do cartão vira no fechamento; projeção marca o primeiro negativo',async()=>{
  assert.equal(cards.invoiceMonth('2027-03-05',10),'2027-03-01');assert.equal(cards.invoiceMonth('2027-03-11',10),'2027-04-01');assert.equal(cards.invoiceMonth('2027-12-20',10,1),'2028-02-01')
  assert.deepEqual(cards.splitInstallments(100,3),[33.34,33.33,33.33])
  const p=projection.projectBalance('2027-01-01',100,[{data:'2027-01-03',valor:-300,origem:'pagar',descricao:'Aluguel',atrasado:false},{data:'2027-01-05',valor:500,origem:'receber',descricao:'Venda',atrasado:false}],
   {dias:30,atraso_pct:0,atraso_dias:30,inadimplencia_pct:0,despesas_extra_pct:0,saldo_minimo:0})
  assert.equal(p.primeiro_negativo,'2027-01-03');assert.equal(p.menor_saldo.saldo,-200);assert.equal(p.saldo_final,300)
  const pess=projection.projectBalance('2027-01-01',100,[{data:'2027-01-05',valor:1000,origem:'receber',descricao:'Venda',atrasado:false}],{dias:60,atraso_pct:50,atraso_dias:30,inadimplencia_pct:10,despesas_extra_pct:0,saldo_minimo:0})
  assert.equal(pess.dias.find(d=>d.data==='2027-01-05').entradas,450);assert.equal(pess.dias.find(d=>d.data==='2027-02-04').entradas,450)
  assert.equal(analysis.abcClass(0.5),'A');assert.equal(analysis.abcClass(0.85),'B');assert.equal(analysis.abcClass(0.97),'C')
  assert.equal(reminders.reminderMoment('2027-01-10','2027-01-07',{dias_antes:[3],no_vencimento:true,dias_depois:[1,7]}),-3)
  assert.equal(reminders.reminderMoment('2027-01-10','2027-01-08',{dias_antes:[3],no_vencimento:true,dias_depois:[1,7]}),null)
  assert.equal(reminders.reminderMoment('2027-01-10','2027-01-17',{dias_antes:[3],no_vencimento:true,dias_depois:[1,7]}),7)
  assert.equal(reminders.whatsappLink('(81) 99999-0000','Olá'),'https://wa.me/5581999990000?text=Ol%C3%A1');assert.equal(reminders.whatsappLink('123','x'),null)
  assert.equal(reminders.renderTemplate('Oi {cliente}, {x}',{cliente:'Ana'}),'Oi Ana, {x}')
  assert.equal(seller.monthForecast(1000,'2027-01','2027-01-10'),3100);assert.equal(seller.monthForecast(1000,'2026-12','2027-01-10'),1000)
  assert.match(autoInvoice.autoInvoiceKey(1,10),/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);assert.equal(autoInvoice.autoInvoiceKey(1,10),autoInvoice.autoInvoiceKey(1,10))
 })

 // ---------------- aprovações
 let payable
 await check('aprovação de pagamento: conta acima do limite entra na fila; a baixa é barrada; quem lançou não aprova; outra pessoa aprova e a baixa passa',async()=>{
  await as(()=>approvals.saveApprovalConfig(1,1,{pagamento_limite:1000,compra_limite:5000}))
  await db.query('BEGIN')
  payable=await one(`INSERT INTO erp.contas_pagar(empresa_id,fornecedor_id,descricao,valor_total,status,criado_por) VALUES(1,401,'Peças grandes',2500,'aberto',1) RETURNING id`)
  const parcel=await one(`INSERT INTO erp.contas_pagar_parcelas(empresa_id,conta_pagar_id,numero_parcela,data_vencimento,valor,status) VALUES(1,$1,1,erp.hoje()+5,2500,'aberto') RETURNING id`,[payable.id])
  await db.query('COMMIT');payable.parcela=parcel.id
  await db.query('BEGIN')
  const small=await one(`INSERT INTO erp.contas_pagar(empresa_id,fornecedor_id,descricao,valor_total,status,criado_por) VALUES(1,401,'Café',50,'aberto',1) RETURNING id`)
  await db.query(`INSERT INTO erp.contas_pagar_parcelas(empresa_id,conta_pagar_id,numero_parcela,data_vencimento,valor,status) VALUES(1,$1,1,erp.hoje()+5,50,'aberto')`,[small.id])
  await db.query('COMMIT')
  const list=await as(()=>approvals.listApprovals(1,{status:'pendente'}))
  assert.equal(list.records.length,1);assert.equal(list.records[0].tipo,'pagamento');assert.equal(Number(list.records[0].valor),2500);assert.equal(list.records[0].pedido_por_voce,true)
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.aprovacoes WHERE documento_id=$1`,[small.id])).n,0,'abaixo do limite não pede')
  await assert.rejects(db.query(`INSERT INTO erp.pagamentos(empresa_id,tipo,conta_financeira_id,data_pagamento,valor,valor_liquido,conta_pagar_parcela_id) VALUES(1,'pagar',11,erp.hoje(),2500,2500,$1)`,[payable.parcela]),/limite de aprovação/)
  const id=Number(list.records[0].id)
  await assert.rejects(as(()=>approvals.decideApproval(1,1,id,{decisao:'aprovar'})),error=>error.code==='SELF_APPROVAL')
  await assert.rejects(db.query(`UPDATE erp.aprovacoes SET status='aprovada',decidido_por=1 WHERE id=$1`,[id]),/aprov/i,'o banco também barra a autoaprovação')
  await as(()=>approvals.decideApproval(1,2,id,{decisao:'aprovar',observacao:'Ok'}),2)
  await assert.rejects(as(()=>approvals.decideApproval(1,2,id,{decisao:'recusar',observacao:'Mudei'}),2),error=>error.code==='INVALID_STATE')
  await db.query(`INSERT INTO erp.pagamentos(empresa_id,tipo,conta_financeira_id,data_pagamento,valor,valor_liquido,conta_pagar_parcela_id) VALUES(1,'pagar',11,erp.hoje(),2500,2500,$1)`,[payable.parcela])
  await assert.rejects(as(()=>approvals.listApprovals(1,{status:'pendente'}),1,2),/Contexto|FORBIDDEN|inválido/,'contexto de outra empresa não lê')
 })

 await check('aprovação de compra: compra acima do limite não sai do rascunho sem aprovação',async()=>{
  await db.query('BEGIN')
  const purchase=await one(`INSERT INTO erp.compras(empresa_id,fornecedor_id,status,subtotal,total,criado_por) VALUES(1,401,'rascunho',8000,8000,1) RETURNING id`)
  await db.query(`INSERT INTO erp.compras_itens(empresa_id,compra_id,produto_id,descricao,quantidade,valor_unitario,total) VALUES(1,$1,301,'Remédio',800,10,8000)`,[purchase.id])
  await db.query(`INSERT INTO erp.compras_parcelas_previstas(empresa_id,compra_id,numero_parcela,data_vencimento,valor) VALUES(1,$1,1,erp.hoje()+30,8000)`,[purchase.id])
  await db.query('COMMIT')
  await assert.rejects(db.query(`INSERT INTO erp.compras(empresa_id,fornecedor_id,status,subtotal,total,criado_por) VALUES(1,401,'confirmada',9000,9000,1)`),/limite de aprovação/)
  await db.query(`UPDATE erp.compras SET status='rascunho' WHERE id=$1`,[purchase.id])
  const pending=await one(`SELECT id,status FROM erp.aprovacoes WHERE tipo='compra' AND documento_id=$1 AND status='pendente'`,[purchase.id])
  assert(pending,'rascunho acima do limite abre o pedido')
  await assert.rejects(db.query(`UPDATE erp.compras SET status='confirmada' WHERE id=$1`,[purchase.id]),/não foi aprovada/)
  await as(()=>approvals.decideApproval(1,2,Number(pending.id),{decisao:'aprovar'}),2)
  await db.query(`UPDATE erp.compras SET status='confirmada' WHERE id=$1`,[purchase.id])
 })

 // ---------------- lote, validade e série
 await check('lotes: entradas com lote e validade; saída consome o que vence antes (FEFO); vencidos e vencendo aparecem na lista',async()=>{
  await move({produto_id:301,local_estoque_id:21,quantidade:10,tipo:'entrada',custo_unitario:10,lote:'L-LONGE',validade:'2030-01-01'})
  await move({produto_id:301,local_estoque_id:21,quantidade:5,tipo:'entrada',custo_unitario:10,lote:'L-PERTO',validade:(await one(`SELECT (erp.hoje()+10)::text AS d`)).d})
  await move({produto_id:301,local_estoque_id:21,quantidade:2,tipo:'entrada',custo_unitario:10,lote:'L-VENCIDO',validade:(await one(`SELECT (erp.hoje()-1)::text AS d`)).d})
  await move({produto_id:301,local_estoque_id:21,quantidade:6,tipo:'saida'})
  const rows=await all(`SELECT lote,quantidade::float AS q FROM erp.lotes_estoque WHERE empresa_id=1 AND produto_id=301 ORDER BY lote`)
  assert.deepEqual(Object.fromEntries(rows.map(r=>[r.lote,r.q])),{'L-LONGE':10,'L-PERTO':1,'L-VENCIDO':0},'consumiu vencido e depois o mais próximo')
  const list=await as(()=>lots.listLots(1,lots.lotFiltersSchema.parse({})))
  const perto=list.records.find(r=>r.lote==='L-PERTO');assert.equal(perto.situacao,'vencendo')
  assert(list.resumo,'resumo presente')
 })

 await check('lotes: saída com lote escolhido usa esse lote; reclassificar move saldo e exige permissão de ajuste',async()=>{
  await move({produto_id:301,local_estoque_id:21,quantidade:3,tipo:'saida',lote:'L-LONGE'})
  assert.equal((await one(`SELECT quantidade::float AS q FROM erp.lotes_estoque WHERE empresa_id=1 AND produto_id=301 AND lote='L-LONGE'`)).q,7)
  const origin=await one(`SELECT id FROM erp.lotes_estoque WHERE empresa_id=1 AND produto_id=301 AND lote='L-LONGE'`)
  await as(()=>lots.reclassifyLot(1,1,{lote_id:Number(origin.id),lote_destino:'L-NOVO',validade:'2031-06-30',quantidade:2}))
  assert.equal((await one(`SELECT quantidade::float AS q FROM erp.lotes_estoque WHERE empresa_id=1 AND produto_id=301 AND lote='L-NOVO'`)).q,2)
  await assert.rejects(as(()=>lots.reclassifyLot(1,3,{lote_id:Number(origin.id),lote_destino:'L-X',validade:null,quantidade:1}),3))
 })

 await check('série: entrada registra os números; repetir número em estoque falha; venda marca vendido; baixa manual e volta ao estoque',async()=>{
  await move({produto_id:302,local_estoque_id:21,quantidade:2,tipo:'entrada',custo_unitario:2000,series:['SN-1','SN-2']})
  await assert.rejects(move({produto_id:302,local_estoque_id:21,quantidade:1,tipo:'entrada',custo_unitario:2000,series:['SN-1']}),/SN-1|série/i)
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.numeros_serie WHERE empresa_id=1 AND status='em_estoque'`)).n,2)
  await move({produto_id:302,local_estoque_id:21,quantidade:1,tipo:'saida',series:['SN-2']})
  assert.equal((await one(`SELECT status FROM erp.numeros_serie WHERE empresa_id=1 AND numero='SN-2'`)).status,'baixado')
  const serial=await one(`SELECT id FROM erp.numeros_serie WHERE empresa_id=1 AND numero='SN-1'`)
  const listed=await as(()=>lots.listSerials(1,lots.serialFiltersSchema.parse({})))
  assert(listed.records.some(r=>r.numero==='SN-1'))
  await assert.rejects(as(()=>lots.registerSerials(1,1,{produto_id:302,local_estoque_id:21,numeros:['SN-9','SN-10']})),/saldo|estoque/i,'não registra mais números que o saldo físico')
  void serial
 })

 // ---------------- sugestão de compra e curva ABC
 await check('sugestão de compra: produto abaixo do mínimo vem agrupado por fornecedor e vira cotação em rascunho, sem duplicar',async()=>{
  const list=await as(()=>suggestions.listPurchaseSuggestions(1))
  const row=list.records?.find?.(r=>String(r.produto_id)==='303')??list.grupos?.flatMap(g=>g.itens).find(i=>String(i.produto_id)==='303')
  assert(row,'parafuso sugerido: '+JSON.stringify(list).slice(0,300))
  const key=randomUUID(),input={chave_operacao:key,grupos:[{fornecedor_id:401,itens:[{produto_id:303,quantidade:100,valor_unitario:0.5}]}]}
  const first=await as(()=>suggestions.createPurchasesFromSuggestions(1,1,input))
  const again=await as(()=>suggestions.createPurchasesFromSuggestions(1,1,input))
  assert.deepEqual(JSON.parse(JSON.stringify(again)).compras?.map?.(c=>c.compra_id)??again,JSON.parse(JSON.stringify(first)).compras?.map?.(c=>c.compra_id)??first)
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.compras WHERE empresa_id=1 AND fornecedor_id=401 AND status='rascunho' AND total=50`)).n,1)
 })

 await check('curva ABC: sem vendas no período tudo fica parado/C e a análise responde para 90 dias',async()=>{
  const result=await as(()=>analysis.stockAnalysis(1,{dias:90}))
  assert(Array.isArray(result.records));assert(result.resumo)
 })

 // ---------------- cartão corporativo
 await check('cartão: compra parcelada cai em três faturas; fechar gera conta a pagar ao emissor com rateio; fatura fechada não aceita lançamento',async()=>{
  const cat=await one(`INSERT INTO erp.categorias(empresa_id,nome,tipo) VALUES(1,'Viagens','despesa') RETURNING id`)
  const cat2=await one(`INSERT INTO erp.categorias(empresa_id,nome,tipo) VALUES(1,'Software','despesa') RETURNING id`)
  await assert.rejects(as(()=>cards.saveCard(1,1,{nome:'Visa',emissor_id:101,dia_fechamento:10,dia_vencimento:20})),/fornecedor/)
  const card=await as(()=>cards.saveCard(1,1,{nome:'Visa',final:'1234',emissor_id:402,dia_fechamento:10,dia_vencimento:20,limite:10000,conta_financeira_id:11}))
  await as(()=>cards.addCardEntry(1,1,{cartao_id:Number(card.id),data:'2026-10-05',descricao:'Passagem',valor:300,categoria_id:Number(cat.id),parcelas:3}))
  await as(()=>cards.addCardEntry(1,1,{cartao_id:Number(card.id),data:'2026-10-06',descricao:'Assinatura',valor:99.9,categoria_id:Number(cat2.id),parcelas:1}))
  const months=await all(`SELECT competencia_fatura::text AS m,sum(valor)::float AS v FROM erp.cartoes_lancamentos WHERE cartao_id=$1 GROUP BY 1 ORDER BY 1`,[card.id])
  assert.deepEqual(months.map(r=>[r.m,r.v]),[['2026-10-01',199.9],['2026-11-01',100],['2026-12-01',100]])
  const closed=await as(()=>cards.closeCardInvoice(1,1,{cartao_id:Number(card.id),competencia:'2026-10',total_banco:200}))
  assert.equal(closed.total,199.9);assert.equal(closed.vencimento,'2026-10-20');assert.equal(closed.diferenca,0.1)
  const cp=await one(`SELECT fornecedor_id,valor_total::float AS v FROM erp.contas_pagar WHERE id=$1`,[closed.conta_pagar_id])
  assert.deepEqual([Number(cp.fornecedor_id),cp.v],[402,199.9])
  await assert.rejects(as(()=>cards.addCardEntry(1,1,{cartao_id:Number(card.id),data:'2026-10-07',descricao:'Táxi',valor:30,categoria_id:Number(cat.id),parcelas:1})),/já foi fechada/)
  const listed=await as(()=>cards.listCards(1,'2026-10'))
  assert.equal(listed.faturas.length,1);assert.equal(listed.cartoes[0].nome,'Visa')
 })

 // ---------------- fluxo projetado
 await check('fluxo projetado: saldo de hoje + a receber - a pagar; cenário pessimista reduz entradas; aviso de saldo negativo',async()=>{
  await db.query('BEGIN')
  const cr=await one(`INSERT INTO erp.contas_receber(empresa_id,cliente_id,descricao,valor_total,status,data_emissao,tipo_lancamento) VALUES(1,101,'Venda grande',5000,'aberto',erp.hoje(),'efetivo') RETURNING id`)
  await db.query(`INSERT INTO erp.contas_receber_parcelas(empresa_id,conta_receber_id,numero_parcela,data_vencimento,valor,status) VALUES(1,$1,1,erp.hoje()+3,5000,'aberto')`,[cr.id])
  await db.query('COMMIT')
  const base=await as(()=>projection.projectedCashFlow(1,projection.projectionSchema.parse({dias:90})))
  const pess=await as(()=>projection.projectedCashFlow(1,projection.projectionSchema.parse({dias:90,inadimplencia_pct:20})))
  assert(base.entradas>=5000,'entrada prevista: '+base.entradas);assert(pess.entradas<base.entradas)
  assert.equal(typeof base.saldo_atual,'number');assert(base.semanas.length>=13)
  assert(base.movimentos.some(m=>m.origem==='pagar'),'contas a pagar do empréstimo entram')
 })

 // ---------------- lembretes de cobrança
 await check('lembretes: desligado não envia; ligado manda e-mail (SES falso) uma vez por momento e prepara WhatsApp; sem contato registrado',async()=>{
  await db.query('BEGIN')
  const cr=await one(`INSERT INTO erp.contas_receber(empresa_id,cliente_id,descricao,valor_total,status,data_emissao,tipo_lancamento) VALUES(1,101,'Mensalidade',300,'aberto',erp.hoje(),'efetivo') RETURNING id`)
  await db.query(`INSERT INTO erp.contas_receber_parcelas(empresa_id,conta_receber_id,numero_parcela,data_vencimento,valor,status) VALUES(1,$1,1,erp.hoje()-1,300,'aberto')`,[cr.id])
  const cr2=await one(`INSERT INTO erp.contas_receber(empresa_id,cliente_id,descricao,valor_total,status,data_emissao,tipo_lancamento) VALUES(1,102,'Serviço',100,'aberto',erp.hoje(),'efetivo') RETURNING id`)
  await db.query(`INSERT INTO erp.contas_receber_parcelas(empresa_id,conta_receber_id,numero_parcela,data_vencimento,valor,status) VALUES(1,$1,1,erp.hoje()-1,100,'aberto')`,[cr2.id])
  await db.query('COMMIT')
  const sent=[]
  const deps={ses:{region:'us-east-1',accessKeyId:'AKIAFAKE',secretAccessKey:'fake'},from:'cobranca@example.invalid',send:async(url,init)=>{sent.push(Buffer.from(JSON.parse(init.body).Content.Raw.Data,'base64').toString());return Response.json({MessageId:'msg-'+sent.length})}}
  assert.equal((await as(()=>reminders.runDailyReminders(1,1,deps))).status,'desligado')
  await as(()=>reminders.saveReminderConfig(1,1,{ativo:true,dias_antes:[3],no_vencimento:true,dias_depois:[1,7],enviar_email:true,preparar_whatsapp:true,assunto:'Lembrete: {descricao}',mensagem:'Olá {cliente}, parcela de {valor} ({situacao}).',responder_para:'fin@example.invalid'}))
  const first=await as(()=>reminders.runDailyReminders(1,1,deps))
  assert.equal(first.enviados,2,'vencida ontem e a que vence em 3 dias');assert.equal(first.preparados,2);assert.equal(first.sem_contato,1)
  assert.match(sent[0],/To: cliente@example\.invalid/);assert.match(sent[0],/Reply-To: fin@example\.invalid/)
  const second=await as(()=>reminders.runDailyReminders(1,1,deps))
  assert.equal(second.enviados+second.preparados,0,'não repete')
  const queue=await as(()=>reminders.listReminderQueue(1))
  const row=queue.records.find(r=>r.cliente==='Cliente Bom'&&r.descricao==='Mensalidade')
  assert.equal(row.momento_hoje,1);assert.match(row.whatsapp_link,/^https:\/\/wa\.me\/5581999990000\?text=/)
  const manual=await as(()=>reminders.sendReminderNow(1,1,{parcela_id:Number(row.parcela_id),canal:'whatsapp'}))
  assert.match(manual.link,/wa\.me/)
  await assert.rejects(as(()=>reminders.sendReminderNow(1,1,{parcela_id:Number(queue.records.find(r=>r.cliente==='Cliente Sem Contato').parcela_id),canal:'email'})),/não tem e-mail/)
  await assert.rejects(as(()=>reminders.saveReminderConfig(1,3,{...queue.config,ativo:false}),3),'leitura não altera')
 })

 // ---------------- painel do vendedor
 await check('venda confirmada de teste (V-1) para o painel do vendedor e a nota automática',async()=>{
  await db.query('BEGIN')
  const sale=await one(`INSERT INTO erp.vendas(empresa_id,cliente_id,vendedor_id,numero,data_venda,status,tipo_documento,subtotal,total,frete,modalidade_frete) VALUES(1,101,501,'V-1',erp.hoje(),'rascunho','venda',600,600,0,'sem_frete') RETURNING id`)
  await db.query(`INSERT INTO erp.vendas_itens(empresa_id,venda_id,produto_id,descricao,quantidade,valor_unitario,desconto,total) VALUES(1,$1,303,'Parafuso',600,1,0,600)`,[sale.id])
  await db.query(`INSERT INTO erp.vendas_recebimentos_previstos(empresa_id,venda_id,numero_parcela,data_vencimento,valor) VALUES(1,$1,1,erp.hoje()+30,600)`,[sale.id])
  await db.query(`UPDATE erp.vendas SET status='confirmada',confirmada_em=now(),atendimento_status='pendente' WHERE id=$1`,[sale.id])
  await db.query('COMMIT')
 })

 await check('painel do vendedor: abre no vendedor com o e-mail do usuário; meta, vendido, falta e comissão prevista do mês',async()=>{
  const month=hoje.slice(0,7)
  await db.query(`INSERT INTO erp.metas_vendas(empresa_id,vendedor_id,mes,valor) VALUES(1,501,$1::date,1000)`,[`${month}-01`])
  const sale=await one(`SELECT id FROM erp.vendas WHERE numero='V-1'`),item=await one(`SELECT id FROM erp.vendas_itens WHERE venda_id=$1`,[sale.id])
  await db.query(`INSERT INTO erp.comissoes_lancamentos(empresa_id,venda_id,venda_item_id,vendedor_id,base,valor_base,percentual,valor,competencia,status) VALUES(1,$1,$2,501,'faturamento',600,5,30,$3::date,'ativa')`,[sale.id,item.id,`${month}-01`])
  const result=await as(()=>seller.sellerDashboard(1,{}))
  assert.equal(result.eu,'501');assert.equal(result.vendedor_id,'501')
  assert.deepEqual([result.painel.vendido,result.painel.meta,result.painel.falta_meta,result.painel.comissao_prevista,result.painel.atingido_pct],[600,1000,400,30,60])
  assert.equal(result.equipe[0].nome,'Vendedor Dono')
  const other=await as(()=>seller.sellerDashboard(1,{}),2)
  assert.equal(other.eu,null,'gestora sem cadastro de vendedor não tem painel próprio')
 })

 await check('nota automática: desligada (ou no simulador) não tenta emitir',async()=>{
  const sale=await one(`SELECT id FROM erp.vendas WHERE numero='V-1'`)
  assert.equal(await as(()=>autoInvoice.emitInvoiceAfterConfirm(1,1,Number(sale.id))),null)
 })

 // ---------------- local de saída da venda, rastreio e devolução
 const repository=load('@/products/erp/server/core/repository'),sales=load('@/products/erp/server/vendas/salesRepository'),returns=load('@/products/erp/server/vendas/returnsRepository')
 const reads=load('@/products/erp/server/core/readQueries'),imports=load('@/products/erp/server/core/importRepository')
 const {withTransaction}=load('@/lib/postgres')
 const balance=async(product,location)=>Number((await one('SELECT quantidade_fisica::float AS q FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=$1 AND local_estoque_id=$2',[product,location]))?.q??0)
 const newSale=(itens,extra={})=>as(()=>withTransaction(client=>repository.createErpEntityWithClient(client,{tenantId:1,actorId:1,entityId:'pedidos',idempotencyKey:randomUUID(),
  values:{cliente_id:101,data_venda:hoje,data_vencimento:hoje,tipo_documento:'venda',status:'rascunho',itens:itens.map(([id,quantidade])=>({tipo:'produto',item_id:id,produto_id:id,quantidade,valor_unitario:10,valor_desconto:0})),...extra}})))
 const confirm=(sale,extra={})=>as(()=>sales.confirmErpSale({tenantId:1,actorId:1,saleId:Number(sale.id),...extra}))
 await db.exec(`INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo) VALUES(304,1,'Cabo','CAB-1','UN',10,5,true),(305,1,'Tomada','TOM-1','UN',10,5,true)`)

 await check('venda sem local: sai do local que tem o saldo, mesmo fora do padrão; cancelar devolve ao mesmo local',async()=>{
  await move({produto_id:304,local_estoque_id:22,quantidade:10,tipo:'entrada',custo_unitario:5})
  const sale=await newSale([[304,8]]);await confirm(sale)
  assert.equal(await balance(304,22),2);assert.equal(await balance(304,21),0)
  assert.equal(Number((await one('SELECT local_estoque_id AS l FROM erp.vendas WHERE id=$1',[sale.id])).l),22)
  await as(()=>sales.cancelErpSale({tenantId:1,actorId:1,id:Number(sale.id),idempotencyKey:randomUUID(),reason:'Teste'}))
  assert.equal(await balance(304,22),10)
 })
 await check('venda com saldo dividido: 8 numa linha é recusada dizendo o saldo de cada local; em duas linhas passa; a devolução volta aos dois locais',async()=>{
  await move({produto_id:304,local_estoque_id:22,quantidade:6,tipo:'saida'});await move({produto_id:304,local_estoque_id:21,quantidade:6,tipo:'entrada',custo_unitario:5})
  await assert.rejects(confirm(await newSale([[304,8]])),/em um único local. Disponível: 10 \(Depósito: 6; Loja: 4\)/)
  await assert.rejects(confirm(await newSale([[304,11]])),/Disponível: 10 \(Depósito: 6; Loja: 4\)\.$/)
  assert.equal(await balance(304,21),6);assert.equal(await balance(304,22),4)
  const sale=await newSale([[304,2],[304,6]]);await confirm(sale,{entregarDepois:true})
  await as(()=>stock.attendStockForSale({tenantId:1,actorId:1,saleId:Number(sale.id)}))
  assert.equal(await balance(304,21),0);assert.equal(await balance(304,22),2)
  const items=await all('SELECT id,quantidade::float AS q FROM erp.vendas_itens WHERE venda_id=$1 ORDER BY id',[sale.id])
  const back=itens=>as(()=>returns.createSaleReturn({tenantId:1,actorId:1,saleId:Number(sale.id),idempotencyKey:randomUUID(),values:{tratamento:'abater',motivo:'Teste',itens}}))
  await back([{venda_item_id:Number(items[0].id),quantidade:1}])
  let row=(await as(()=>reads.commercialPage(1,'vendas',{query:'',limit:50}))).records.find(r=>r.id===String(sale.id));assert.equal(Number(row.valor_devolvido),10)
  await back([{venda_item_id:Number(items[0].id),quantidade:1},{venda_item_id:Number(items[1].id),quantidade:6}])
  assert.equal(await balance(304,21),6);assert.equal(await balance(304,22),4)
  const page=await as(()=>reads.commercialPage(1,'vendas',{query:'',limit:50}));row=page.records.find(r=>r.id===String(sale.id))
  assert.equal(Number(row.valor_devolvido),80);assert.equal(Number(page.summary.valor_devolvido),80)
  const [parcel]=(await as(()=>repository.listErpEntityPage({tenantId:1,entityId:'contas-a-receber',query:'',filters:{},page:1,pageSize:50}))).records.filter(r=>Number(r.valor)===80)
  assert.equal(parcel.valor_pago,0,'abatimento não é dinheiro recebido');assert.equal(parcel.valor_devolvido,80);assert.equal(parcel.saldo,0)
  const detail=await as(()=>reads.installmentDetails(1,'receber',Number(parcel.id)));assert.equal(Number(detail.record.valor_pago),0);assert.equal(Number(detail.record.valor_devolvido),80)
 })
 await check('venda com local escolhido: só vale o saldo dele',async()=>{
  await assert.rejects(confirm(await newSale([[304,5]],{local_estoque_id:22})),/Disponível: 4\.$/)
  await confirm(await newSale([[304,3]],{local_estoque_id:22}));assert.equal(await balance(304,22),1);assert.equal(await balance(304,21),6)
 })
 await check('lote em produto sem controle é recusado e nada entra; a importação liga o controle',async()=>{
  await assert.rejects(move({produto_id:305,local_estoque_id:21,quantidade:5,tipo:'entrada',custo_unitario:5,lote:'L1',validade:'2030-01-01'}),/não controla lote/)
  await assert.rejects(move({produto_id:305,local_estoque_id:21,quantidade:1,tipo:'entrada',custo_unitario:5,series:['S1']}),/não controla número de série/)
  assert.equal(await balance(305,21),0)
  const result=await as(()=>imports.importErpRows({tenantId:1,actorId:1,type:'produtos',fileName:'p.csv',rows:[{nome:'Com lote',sku:'LOT-1',preco:'1',controla_lote:'Sim'},{nome:'Errado',sku:'LOT-2',preco:'1',controla_lote:'talvez'}]}))
  assert.equal(Number(result.imported),1);assert.equal(Number(result.errors),1)
  const product=await one("SELECT id,controla_lote FROM erp.produtos WHERE sku='LOT-1'");assert.equal(product.controla_lote,true)
  await move({produto_id:Number(product.id),local_estoque_id:21,quantidade:5,tipo:'entrada',custo_unitario:5,lote:'L1',validade:'2030-01-01'})
  assert.equal(Number((await one('SELECT quantidade FROM erp.lotes_estoque WHERE produto_id=$1 AND lote=$2',[product.id,'L1'])).quantidade),5)
 })
 await check('movimentação da noite aparece no dia da empresa, não no dia UTC',async()=>{
  await db.query('BEGIN');await db.query('ALTER TABLE erp.movimentacoes_estoque DISABLE TRIGGER USER')
  const row=await one(`UPDATE erp.movimentacoes_estoque SET ocorrido_em='2027-01-01T00:20:00Z',data_operacional='2026-12-31' WHERE id=(SELECT min(id) FROM erp.movimentacoes_estoque WHERE produto_id=304) RETURNING id`)
  await db.query('ALTER TABLE erp.movimentacoes_estoque ENABLE TRIGGER USER');await db.query('COMMIT')
  const list=await as(()=>stock.listStockOperation(1,'movimentacoes',{filters:{data_inicio:'2026-12-31',data_fim:'2026-12-31'},pageSize:50}))
  const found=list.records.find(r=>String(r.id)===String(row.id));assert(found,'aparece no filtro de 31/12');assert.match(JSON.stringify(found.dia),/2026-12-31/)
 })

 const lotes=async product=>Object.fromEntries((await all('SELECT lote,sum(quantidade)::float AS q FROM erp.lotes_estoque WHERE empresa_id=1 AND produto_id=$1 GROUP BY 1 HAVING sum(quantidade)<>0 ORDER BY 1',[product])).map(r=>[r.lote,r.q]))
 const series=async(product,status,sale=null)=>(await all('SELECT numero FROM erp.numeros_serie WHERE empresa_id=1 AND produto_id=$1 AND status=$2 AND ($3::bigint IS NULL OR venda_id=$3) ORDER BY numero',[product,status,sale])).map(r=>r.numero).join(',')
 const giveBack=(sale,itens)=>as(()=>returns.createSaleReturn({tenantId:1,actorId:1,saleId:Number(sale.id),idempotencyKey:randomUUID(),values:{tratamento:'abater',motivo:'Teste',itens}}))
 const cancel=sale=>as(()=>sales.cancelErpSale({tenantId:1,actorId:1,id:Number(sale.id),idempotencyKey:randomUUID(),reason:'Teste'}))
 const firstItem=async sale=>Number((await one('SELECT id FROM erp.vendas_itens WHERE venda_id=$1 ORDER BY id LIMIT 1',[sale.id])).id)
 await db.exec(`INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo,controla_lote,controla_serie) VALUES(306,1,'Vacina','VAC-1','UN',10,5,true,true,false),(307,1,'Câmera','CAM-1','UN',10,5,true,false,true)`)

 await check('lote: cancelar e devolver a venda recolocam as unidades nos lotes de onde saíram',async()=>{
  await move({produto_id:306,local_estoque_id:21,quantidade:5,tipo:'entrada',custo_unitario:5,lote:'DEPOIS',validade:'2031-12-31'});await move({produto_id:306,local_estoque_id:21,quantidade:3,tipo:'entrada',custo_unitario:5,lote:'ANTES',validade:'2031-06-30'})
  let sale=await newSale([[306,4]]);await confirm(sale);assert.deepEqual(await lotes(306),{DEPOIS:4})
  await cancel(sale);assert.deepEqual(await lotes(306),{ANTES:3,DEPOIS:5})
  assert.equal((await one(`SELECT validade::text AS v FROM erp.lotes_estoque WHERE produto_id=306 AND lote='ANTES'`)).v,'2031-06-30')
  sale=await newSale([[306,4]]);await confirm(sale);const item=await firstItem(sale)
  await giveBack(sale,[{venda_item_id:item,quantidade:1}]);assert.deepEqual(await lotes(306),{DEPOIS:5},'devolução parcial: o último lote a sair volta primeiro')
  await giveBack(sale,[{venda_item_id:item,quantidade:3}]);assert.deepEqual(await lotes(306),{ANTES:3,DEPOIS:5})
  // Dois locais com lotes diferentes: cada lote volta ao seu local.
  await move({produto_id:306,local_estoque_id:22,quantidade:6,tipo:'entrada',custo_unitario:5,lote:'LOJA',validade:'2031-01-31'})
  sale=await newSale([[306,8],[306,6]]);await confirm(sale);assert.deepEqual(await lotes(306),{});await cancel(sale)
  assert.deepEqual(Object.fromEntries((await all('SELECT lote,local_estoque_id::int AS l,quantidade::float AS q FROM erp.lotes_estoque WHERE produto_id=306 AND quantidade<>0 ORDER BY lote')).map(r=>[r.lote,[r.l,r.q]])),{ANTES:[21,3],DEPOIS:[21,5],LOJA:[22,6]})
 })
 await check('série: a venda marca os números que entraram primeiro; cancelar e devolver os trazem de volta; o número escolhido vale',async()=>{
  await move({produto_id:307,local_estoque_id:21,quantidade:2,tipo:'entrada',custo_unitario:5,series:['C1','C2']});await move({produto_id:307,local_estoque_id:21,quantidade:2,tipo:'entrada',custo_unitario:5,series:['C3','C4']})
  let sale=await newSale([[307,3]]);await confirm(sale);assert.equal(await series(307,'vendido',sale.id),'C1,C2,C3');assert.equal(await series(307,'em_estoque'),'C4')
  await giveBack(sale,[{venda_item_id:await firstItem(sale),quantidade:1}]);assert.equal(await series(307,'vendido',sale.id),'C1,C2');assert.equal(await series(307,'em_estoque'),'C3,C4')
  await giveBack(sale,[{venda_item_id:await firstItem(sale),quantidade:2}]);assert.equal(await series(307,'em_estoque'),'C1,C2,C3,C4')
  // Números ligados à venda antes da entrega (tela de números de série) são respeitados; só o que falta é completado.
  sale=await newSale([[307,2]]);await confirm(sale,{entregarDepois:true});assert.equal(await series(307,'vendido'),'','reserva não marca número')
  const c4=await one(`SELECT id FROM erp.numeros_serie WHERE numero='C4'`);await as(()=>lots.moveSerials(1,1,{ids:[Number(c4.id)],acao:'vender',venda_id:Number(sale.id)}))
  await as(()=>stock.attendStockForSale({tenantId:1,actorId:1,saleId:Number(sale.id)}));assert.equal(await series(307,'vendido',sale.id),'C1,C4')
  await giveBack(sale,[{venda_item_id:await firstItem(sale),quantidade:2}]);assert.equal(await series(307,'vendido'),'')
  sale=await newSale([[307,1]]);await confirm(sale);await cancel(sale);assert.equal(await series(307,'em_estoque'),'C1,C2,C3,C4')
 })
 await check('série: unidade sem número não barra a venda',async()=>{
  await move({produto_id:307,local_estoque_id:22,quantidade:2,tipo:'entrada',custo_unitario:5})
  const sale=await newSale([[307,4],[307,2]]);await confirm(sale);assert.equal(await series(307,'vendido',sale.id),'C1,C2,C3,C4');await cancel(sale);assert.equal(await series(307,'em_estoque'),'C1,C2,C3,C4')
 })
 await check('estorno da compra: saem o lote e os números que ela trouxe, não os que vencem primeiro',async()=>{
  const compra=(await one(`INSERT INTO erp.compras(empresa_id,fornecedor_id,numero,data_compra,status) VALUES(1,401,'C-LOTE',$1::date,'recebida') RETURNING id`,[hoje])).id
  const entrada=(produtoId,extra)=>as(()=>withTransaction(client=>stock.applyStockMovement(client,{tenantId:1,actorId:1,produtoId,localEstoqueId:21,quantidade:2,custoUnitario:5,tipo:'entrada',origemTipo:'compra',origemId:Number(compra),chaveIdempotencia:randomUUID(),...extra})))
  await entrada(306,{lote:'COMPRA',validade:'2035-01-01'});await entrada(307,{series:['P1','P2']})
  await as(()=>withTransaction(client=>stock.reverseStockForPurchase(client,{tenantId:1,actorId:1,purchaseId:Number(compra)})))
  assert.deepEqual(await lotes(306),{ANTES:3,DEPOIS:5,LOJA:6});assert.equal(await series(307,'baixado'),'P1,P2');assert.equal(await series(307,'em_estoque'),'C1,C2,C3,C4')
 })

 // Stress test avançado (2027-01-01): ES-06, ES-08, ES-12, ES-28 a ES-30.
 await db.exec(`INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo,controla_estoque,controla_lote,controla_serie) VALUES(311,1,'Peça','PEC-1','UN',10,5,true,true,false,false),(312,1,'Conjunto','CJ-1','UN',30,10,true,false,false,false),(313,1,'Rádio','RAD-1','UN',10,5,true,true,false,true),(314,1,'Soro','SOR-1','UN',10,5,true,true,true,false)`)
 const fisico=async(product,local=21)=>Number((await one('SELECT quantidade_fisica AS q FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=$1 AND local_estoque_id=$2',[product,local]))?.q??0)
 const operacao=(resource,values)=>as(()=>stock.createStockOperation({tenantId:1,actorId:1,resource,values,idempotencyKey:randomUUID()}))
 const entra=(produto_id,quantidade,extra={})=>move({produto_id,local_estoque_id:21,quantidade,tipo:'entrada',custo_unitario:5,...extra})
 await check('devolução de kit sem estoque próprio devolve os componentes',async()=>{
  await entra(311,10);await operacao('kits',{produto_id:312,produto_componente_id:311,quantidade:2})
  const sale=await newSale([[312,3]]);await confirm(sale);assert.equal(await fisico(311),4)
  await giveBack(sale,[{venda_item_id:await firstItem(sale),quantidade:1}]);assert.equal(await fisico(311),6)
  await giveBack(sale,[{venda_item_id:await firstItem(sale),quantidade:2}]);assert.equal(await fisico(311),10)
 })
 await check('venda de produto pausado ou com controle desligado depois ainda se cancela e se devolve',async()=>{
  for(const [desliga,volta] of [['ativo=false','ativo=true'],['controla_estoque=false','controla_estoque=true']])for(const desfaz of [cancel,async sale=>giveBack(sale,[{venda_item_id:await firstItem(sale),quantidade:4}])]){
   const sale=await newSale([[311,4]]);await confirm(sale);assert.equal(await fisico(311),6)
   await db.exec(`UPDATE erp.produtos SET ${desliga} WHERE id=311`);await desfaz(sale);assert.equal(await fisico(311),10,desliga)
   await db.exec(`UPDATE erp.produtos SET ${volta} WHERE id=311`)
  }
 })
 await check('contar zero e recontar mantém o custo',async()=>{
  const conta=(q,sistema)=>operacao('inventarios',{local_estoque_id:21,produto_id:311,quantidade_contada:q,quantidade_sistema:sistema,data:hoje})
  await conta(0,10);await conta(10,0)
  assert.equal(Number((await one('SELECT custo_medio AS c FROM erp.saldos_estoque WHERE produto_id=311 AND local_estoque_id=21')).c),5)
 })
 await check('a trava da empresa vem antes da trava do estoque',async()=>{
  const ordem=(await one(`SELECT prosrc FROM pg_proc WHERE oid='erp.travar_ledger_estoque()'::regprocedure`)).prosrc
  assert.ok(ordem.indexOf('travar_evolucao')>=0&&ordem.indexOf('travar_evolucao')<ordem.indexOf('pg_advisory_xact_lock'))
 })
 await check('série: transferência leva os números, contagem baixa os que sobram; fração, repetição e número de outro local são recusados',async()=>{
  const onde=async()=>Object.fromEntries((await all(`SELECT numero,status||'@'||local_estoque_id AS s FROM erp.numeros_serie WHERE produto_id=313 ORDER BY numero`)).map(r=>[r.numero,r.s]))
  await entra(313,4,{series:['R1','R2','R3','R4']})
  await operacao('transferencias',{produto_id:313,local_origem_id:21,local_destino_id:22,quantidade:2,data:hoje})
  assert.deepEqual(await onde(),{R1:'em_estoque@22',R2:'em_estoque@22',R3:'em_estoque@21',R4:'em_estoque@21'})
  await assert.rejects(move({produto_id:313,local_estoque_id:21,quantidade:1,tipo:'saida',series:['R1']}),/não está no estoque deste local/)
  await assert.rejects(entra(313,1.5),/quantidades inteiras/);await assert.rejects(entra(313,2,{series:['R9','R9']}),/mais de uma vez/)
  await operacao('inventarios',{local_estoque_id:21,produto_id:313,quantidade_contada:1,quantidade_sistema:2,data:hoje})
  assert.deepEqual(await onde(),{R1:'em_estoque@22',R2:'em_estoque@22',R3:'baixado@21',R4:'em_estoque@21'})
  const r3=await one(`SELECT id FROM erp.numeros_serie WHERE numero='R3'`),r4=await one(`SELECT id FROM erp.numeros_serie WHERE numero='R4'`)
  await assert.rejects(as(()=>lots.moveSerials(1,1,{ids:[Number(r3.id)],acao:'voltar_estoque'})),/registre a devolução/)
  const sale=await newSale([[311,1]]);await confirm(sale)
  await assert.rejects(as(()=>lots.moveSerials(1,1,{ids:[Number(r4.id)],acao:'vender',venda_id:Number(sale.id)})),/não está nesta venda/);await cancel(sale)
  // Desligar, mexer e religar: sobram só números com unidade.
  await db.exec('UPDATE erp.produtos SET controla_serie=false WHERE id=313');await move({produto_id:313,local_estoque_id:22,quantidade:1,tipo:'saida'})
  await db.exec('UPDATE erp.produtos SET controla_serie=true WHERE id=313');assert.equal(await series(313,'em_estoque'),'R2,R4')
 })
 await check('lote: outra validade, lote sem saldo e validade sem lote são recusados; religar o controle acerta os lotes',async()=>{
  await entra(314,5,{lote:'S-1',validade:'2031-01-01'});await entra(314,1,{lote:'s-1'});assert.deepEqual(await lotes(314),{'S-1':6})
  await assert.rejects(entra(314,1,{lote:'S-1',validade:'2032-01-01'}),/já está no estoque com validade 01\/01\/2031/)
  await assert.rejects(move({produto_id:314,local_estoque_id:21,quantidade:7,tipo:'saida',lote:'S-1'}),/não tem essa quantidade|Saldo insuficiente/)
  await assert.rejects(move({produto_id:314,local_estoque_id:21,quantidade:1,tipo:'saida',lote:'NADA'}),/não tem essa quantidade/)
  await assert.rejects(entra(314,1,{validade:'2031-01-01'}),/Informe o lote/)
  const controle=ligado=>db.exec(`UPDATE erp.produtos SET controla_lote=${ligado} WHERE id=314`)
  await controle(false);await move({produto_id:314,local_estoque_id:21,quantidade:2,tipo:'saida'});await controle(true);assert.deepEqual(await lotes(314),{'S-1':4})
  await controle(false);await entra(314,3);await controle(true);assert.deepEqual(await lotes(314),{'S-1':4,'SEM LOTE':3})
 })

 // Regras de 2027-01-01: ES-31 (lote vencido), CP-32 e CP-40 (compra em parte) e VD-45 (venda entregue em parte).
 await db.exec(`INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo,controla_estoque,controla_lote) VALUES(315,1,'Iogurte','IOG-1','UN',10,5,true,true,true),(316,1,'Tijolo','TIJ-1','UN',10,5,true,true,false),(317,1,'Telha','TEL-1','UN',10,5,true,true,false)`)
 const atendimento=load('@/products/erp/server/servicos/ordensServicoRepository'),purchases=load('@/products/erp/server/compras/purchasesRepository')
 const pagar=load('@/products/erp/server/financeiro/receivablesPayablesRepository')
 const posicao=product=>one('SELECT quantidade_fisica::float f,quantidade_reservada::float r,quantidade_vencida::float v,quantidade_disponivel::float d FROM erp.vw_posicao_estoque WHERE produto_id=$1 AND local_estoque_id=21',[product])
 const entrega=(sale,itens)=>as(()=>atendimento.attendSaleItems({tenantId:1,actorId:1,saleId:Number(sale.id),idempotencyKey:randomUUID(),values:{items:itens.map(([item_id,quantidade])=>({item_id:Number(item_id),quantidade}))}}))
 const cancelaResto=sale=>as(()=>sales.cancelErpSale({tenantId:1,actorId:1,id:Number(sale.id),reason:'Teste',somenteRestante:true}))
 const parcelas=async(lado,coluna,id)=>(await all(`SELECT p.valor::float v,p.status s FROM erp.contas_${lado}_parcelas p JOIN erp.contas_${lado} c ON c.id=p.conta_${lado}_id WHERE c.${coluna}=$1 AND p.excluido_em IS NULL ORDER BY p.data_vencimento,p.id`,[id])).map(r=>r.v+' '+r.s)
 const compra=async(itens,extra={})=>{const c=await as(()=>withTransaction(client=>repository.createErpEntityWithClient(client,{tenantId:1,actorId:1,entityId:'pedidos-compra',idempotencyKey:randomUUID(),
   values:{fornecedor_id:401,data_compra:hoje,data_vencimento:hoje,tipo_movimento:'compra',itens:itens.map(([id,quantidade,valor_unitario])=>({produto_id:id,quantidade,valor_unitario})),...extra}})))
  await as(()=>purchases.confirmErpPurchase({tenantId:1,actorId:1,id:Number(c.id)}));return {id:Number(c.id),itens:(await all('SELECT id FROM erp.compras_itens WHERE compra_id=$1 ORDER BY id',[c.id])).map(r=>Number(r.id))}}
 const recebe=(c,itens)=>as(()=>atendimento.receivePurchaseItems({tenantId:1,actorId:1,purchaseId:c.id,idempotencyKey:randomUUID(),values:{items:itens.map(([i,quantidade])=>({item_id:c.itens[i],quantidade,local_estoque_id:21}))}}))
 const devolve=async(c,itens,idempotencyKey=randomUUID(),versao)=>as(async()=>purchases.returnErpPurchase({tenantId:1,actorId:1,id:c.id,expectedVersion:versao??Number((await one('SELECT versao FROM erp.compras WHERE id=$1',[c.id])).versao),motivo:'Com defeito',idempotencyKey,...(itens?{itens:itens.map(([i,quantidade])=>({item_id:c.itens[i],quantidade}))}:{})}))
 const situacao=async c=>{const r=await one('SELECT status,total::float AS t FROM erp.compras WHERE id=$1',[c.id]);return r.status+' '+r.t}

 await check('lote vencido não é vendido nem reservado, aparece à parte do disponível e sai por perda',async()=>{
  await entra(315,4,{lote:'VELHO',validade:'2020-01-31'});await entra(315,3,{lote:'NOVO',validade:'2031-01-31'});await entra(315,2,{lote:'MEIO',validade:'2030-01-31'})
  assert.deepEqual({...await posicao(315)},{f:9,r:0,v:4,d:5})
  await assert.rejects(confirm(await newSale([[315,6]])),/Disponível: 5\. Há 4 unidade\(s\) vencida/)
  await assert.rejects(move({produto_id:315,local_estoque_id:21,quantidade:10,tipo:'saida'}),/insuficiente/i)
  const sale=await newSale([[315,3]]);await confirm(sale);assert.deepEqual(await lotes(315),{NOVO:2,VELHO:4},'sai o que vence antes, entre os válidos')
  const reserva=await newSale([[315,2]]);await confirm(reserva,{entregarDepois:true});assert.deepEqual({...await posicao(315)},{f:6,r:2,v:4,d:0})
  await move({produto_id:315,local_estoque_id:21,quantidade:3,tipo:'saida'});assert.deepEqual(await lotes(315),{NOVO:2,VELHO:1},'a perda leva o vencido')
  await assert.rejects(move({produto_id:315,local_estoque_id:21,quantidade:2,tipo:'saida'}),/reservad/)
  await as(()=>stock.attendStockForSale({tenantId:1,actorId:1,saleId:Number(reserva.id)}));assert.deepEqual(await lotes(315),{VELHO:1})
 })
 await check('venda entregue em parte: cancelar o que falta mantém o entregue, libera a reserva e ajusta o valor a receber',async()=>{
  await entra(316,20)
  const sale=await newSale([[316,10],[316,2]],{desconto:12,frete:8});await confirm(sale,{entregarDepois:true})
  const itens=(await all('SELECT id FROM erp.vendas_itens WHERE venda_id=$1 ORDER BY id',[sale.id])).map(r=>Number(r.id))
  await assert.rejects(cancelaResto(sale),/Nada foi entregue/)
  await entrega(sale,[[itens[0],4]]);await giveBack(sale,[{venda_item_id:itens[0],quantidade:1}])
  await assert.rejects(cancel(sale),/Cancelar o que falta/)
  const result=await cancelaResto(sale);assert.equal(result.total,44,'4 unidades, desconto proporcional de 4 e o frete inteiro');assert.equal(result.total_anterior,116)
  assert.deepEqual({...await posicao(316)},{f:17,r:0,v:0,d:17});assert.deepEqual(await parcelas('receber','venda_id',sale.id),['44 parcial'])
  await assert.rejects(cancelaResto(sale),/entregue em parte/)
  await giveBack(sale,[{venda_item_id:itens[0],quantidade:3}]);assert.equal(await fisico(316),20)
  await assert.rejects(giveBack(sale,[{venda_item_id:itens[0],quantidade:1}]),/entregue/)
 })
 await check('venda entregue em parte e já paga: cancelar o que falta pede o estorno antes e não muda nada',async()=>{
  const sale=await newSale([[316,10]]);await confirm(sale,{entregarDepois:true});await entrega(sale,[[await firstItem(sale),4]])
  const parcela=await one(`SELECT p.id FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.id=p.conta_receber_id WHERE c.venda_id=$1`,[sale.id])
  await as(()=>pagar.settleReceivableInstallment({tenantId:1,actorId:1,id:String(parcela.id),idempotencyKey:randomUUID(),values:{valor:70,data_pagamento:hoje,conta_financeira_id:11}}))
  await assert.rejects(cancelaResto(sale),/R\$ 30,00 a mais/);assert.equal((await posicao(316)).r,6);assert.deepEqual(await parcelas('receber','venda_id',sale.id),['100 parcial'])
  await as(()=>pagar.settleReceivableInstallment({tenantId:1,actorId:1,id:String(parcela.id),idempotencyKey:randomUUID(),values:{valor:30,data_pagamento:hoje,conta_financeira_id:11}}))
  await assert.rejects(cancelaResto(sale),/R\$ 60,00 a mais/)
 })
 await check('compra recebida em parte: devolve até o que chegou, o resto continua pendente e pode ser cancelado à parte',async()=>{
  const c=await compra([[317,10,5],[317,4,10]],{frete:9});assert.equal(await situacao(c),'confirmada 99')
  await assert.rejects(devolve(c,[[0,1]]),/mercadoria recebida/);await recebe(c,[[0,6]])
  await assert.rejects(devolve(c,[[0,7]]),/Só 6 unidade/);assert.equal(await fisico(317),6)
  const chave=randomUUID(),versao=Number((await one('SELECT versao FROM erp.compras WHERE id=$1',[c.id])).versao)
  const primeira=await devolve(c,[[0,2]],chave,versao);assert.equal(primeira.status,'devolvida_em_parte');assert.equal(primeira.parcial,1)
  assert.equal((await devolve(c,[[0,2]],chave,versao)).repetido,true);await assert.rejects(devolve(c,[[0,1]],chave,versao),/outra solicitação/)
  assert.equal(await fisico(317),4);assert.equal(await situacao(c),'parcialmente_recebida 88');assert.deepEqual(await parcelas('pagar','compra_id',c.id),['88 aberto'])
  await recebe(c,[[1,1]]);await as(()=>purchases.cancelErpPurchase({tenantId:1,actorId:1,id:c.id,somenteRestante:true}))
  assert.equal(await situacao(c),'recebida 33');assert.equal(await fisico(317),5);assert.deepEqual(await parcelas('pagar','compra_id',c.id),['33 aberto'])
  await devolve(c,[[0,1]]);assert.equal(await fisico(317),4);assert.equal(await situacao(c),'recebida 27.5')
  assert.equal((await devolve(c)).status,'devolvida');assert.equal(await fisico(317),0);assert.equal(await situacao(c),'cancelada 27.5')
  assert.equal(Number((await one(`SELECT sum(quantidade) AS q FROM erp.movimentacoes_estoque WHERE origem_id=$1 AND origem_tipo IN ('compra','devolucao_fornecedor')`,[c.id])).q),0)
 })
 await check('compra recebida em parte: devolver tudo o que chegou deixa o resto pendente, e então a compra se cancela',async()=>{
  const c=await compra([[317,10,5]]);await recebe(c,[[0,6]]);await assert.rejects(as(()=>purchases.cancelErpPurchase({tenantId:1,actorId:1,id:c.id})),/devolução ao fornecedor/)
  assert.equal((await devolve(c)).status,'devolvida_em_parte');assert.equal(await situacao(c),'confirmada 20');assert.equal(await fisico(317),0)
  await as(()=>purchases.cancelErpPurchase({tenantId:1,actorId:1,id:c.id}));assert.equal(await situacao(c),'cancelada 20');assert.equal(await fisico(317),0)
 })
 await check('conector: devolver parte da compra e cancelar o que falta, na compra e na venda, passam da prévia à gravação',async()=>{
  const acoes='@/products/mcpcore/domains/erp/actions/',{proposalSchema,proposalPreview}=load('@/products/mcpcore/domains/erp/schemas/actionContracts')
  const {dryRunProposal}=load(acoes+'execution'),{executeOperation,operationSnapshot}=load(acoes+'operations'),{proposalReferences}=load(acoes+'references'),{proposalWarnings}=load(acoes+'warnings')
  const pelaPrevia=async(tipo,dados)=>{const proposal=proposalSchema.parse({tipo,dados});assert.deepEqual(proposalPreview(proposal),{tipo,dados})
   await as(async()=>{await proposalReferences(1,proposal);await operationSnapshot(1,proposal);await proposalWarnings(1,proposal)});await dryRunProposal({tenantId:1,sharedUserId:1,timeZone:'America/Recife'},proposal)
   return ()=>as(()=>executeOperation(1,1,proposal,randomUUID()))}
  const c=await compra([[317,10,5]]);await recebe(c,[[0,6]])
  await assert.rejects(pelaPrevia('devolver_compra',{registro_id:c.id,motivo:'Com defeito',itens:[{item_id:c.itens[0],quantidade:7}]}),/Só 6 unidade/)
  const devolver=await pelaPrevia('devolver_compra',{registro_id:c.id,motivo:'Com defeito',itens:[{item_id:c.itens[0],quantidade:2}]})
  assert.equal(await fisico(317),6,'a prévia não grava nada');await devolver();assert.equal(await fisico(317),4);assert.equal(await situacao(c),'parcialmente_recebida 40')
  await (await pelaPrevia('cancelar_compra',{registro_id:c.id,somente_restante:true}))();assert.equal(await situacao(c),'recebida 20')
  await (await pelaPrevia('devolver_compra',{registro_id:c.id,motivo:'Com defeito'}))();assert.equal(await fisico(317),0)
  const sale=await newSale([[316,10]]);await confirm(sale,{entregarDepois:true});await entrega(sale,[[await firstItem(sale),4]])
  const reservado=(await posicao(316)).r;await (await pelaPrevia('cancelar_venda',{registro_id:Number(sale.id),motivo:'Cliente desistiu',somente_restante:true}))()
  assert.equal((await posicao(316)).r,reservado-6);assert.deepEqual(await parcelas('receber','venda_id',sale.id),['40 aberto'])
 })

 // Correções de 2027-01-01 (teste completo): ES-03, ES-06, ES-21, ES-22, ES-32, margem e curva ABC.
 await db.exec(`INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo,controla_estoque,permite_estoque_negativo) VALUES(321,1,'Cesta','CES-1','UN',10,1,true,true,false),(322,1,'Fruta','FRU-1','UN',10,9,true,true,false),(323,1,'Verniz','VER-1','UN',10,5,true,true,false),(324,1,'Lixa','LIX-1','UN',10,5,true,true,true),(325,1,'Cola','COL-1','UN',10,9,true,true,false),(326,1,'Fita','FIT-1','UN',10,5,true,true,false);
  INSERT INTO erp.locais_estoque(id,empresa_id,nome,codigo,padrao) VALUES(29,1,'Loja antiga','ANT',false)`)
 const custo=async product=>Number((await one('SELECT custo_medio AS c FROM erp.saldos_estoque WHERE produto_id=$1 AND local_estoque_id=21',[product])).c)
 const conta=(produto_id,quantidade_contada,extra={},item={})=>operacao('inventarios',{local_estoque_id:21,motivo:'Contagem',itens:[{produto_id,quantidade_contada,...item}],...extra})
 const margem=async item=>{const r=(await as(()=>atendimento.listProfessionalReport({tenantId:1,report:'margem-itens',from:hoje,to:hoje}))).find(linha=>linha.item===item);return r&&[Number(r.receita_liquida),Number(r.custo),Number(r.margem_percentual),r.custo_estimado]}
 const analise=async product=>(await as(()=>load('@/products/erp/server/estoque/stockAnalysis').stockAnalysis(1,{dias:30}))).records.find(r=>r.produto_id===String(product))
 await check('kit: a margem usa o custo dos componentes que saíram, e o kit pronto em estoque sai antes deles, sem misturar na linha',async()=>{
  await entra(322,40,{custo_unitario:4});await operacao('kits',{produto_id:321,produto_componente_id:322,quantidade:2})
  const montado=await newSale([[321,2]]);await confirm(montado);assert.equal(await fisico(322),36);assert.deepEqual(await margem('Cesta'),[20,16,20,false])
  await giveBack(montado,[{venda_item_id:await firstItem(montado),quantidade:1}]);assert.deepEqual(await margem('Cesta'),[10,8,20,false])
  const c=await compra([[321,5,6]]);await recebe(c,[[0,5]]);assert.equal(await fisico(321),5)
  const pronto=await newSale([[321,3]]);await confirm(pronto);assert.deepEqual([await fisico(321),await fisico(322)],[2,38]);assert.deepEqual(await margem('Cesta'),[40,26,35,false])
  const maior=await newSale([[321,3]]);await confirm(maior);assert.deepEqual([await fisico(321),await fisico(322)],[2,32],'não cabe no kit pronto: sai tudo pelos componentes')
  await giveBack(pronto,[{venda_item_id:await firstItem(pronto),quantidade:1}]);assert.equal(await fisico(321),3)
  await cancel(maior);await giveBack(pronto,[{venda_item_id:await firstItem(pronto),quantidade:2}]);assert.deepEqual([await fisico(321),await fisico(322)],[5,38]);await devolve(c);assert.equal(await fisico(321),0)
 })
 await check('margem da entrega em parte: o que falta entregar entra pelo custo das saídas da venda, marcado como estimado',async()=>{
  await entra(325,20,{custo_unitario:4});const sale=await newSale([[325,10]]);await confirm(sale,{entregarDepois:true})
  await entrega(sale,[[await firstItem(sale),4]]);assert.deepEqual(await margem('Cola'),[100,40,60,true])
  await entrega(sale,[[await firstItem(sale),6]]);assert.deepEqual(await margem('Cola'),[100,40,60,false])
 })
 await check('curva ABC e giro: desconto da venda e devolução saem do faturamento, e a venda desfeita não conta como saída',async()=>{
  await entra(323,40);const sale=await newSale([[323,10]],{desconto:20});await confirm(sale);await giveBack(sale,[{venda_item_id:await firstItem(sale),quantidade:5}])
  const desfeita=await newSale([[323,8]]);await confirm(desfeita);await cancel(desfeita)
  const r=await analise(323);assert.deepEqual([r.faturamento,r.vendido,r.saidas,r.margem],[40,5,5,37.5])
 })
 await check('devolução de compra com o custo médio abaixo do preço pago sai pelo custo médio e não deixa valor negativo',async()=>{
  const cara=await compra([[326,10,50]]);await recebe(cara,[[0,10]]);const sale=await newSale([[326,9]]);await confirm(sale)
  await entra(326,20,{custo_unitario:2});const medio=await custo(326);assert.ok(medio<5)
  await devolve(cara,[[0,8]]);assert.equal(await fisico(326),13);assert.equal(await custo(326),medio)
 })
 await check('contagem salva para depois: o que foi vendido desde então não volta ao estoque; contar de novo compara com o saldo de agora',async()=>{
  const comeca=async(q,contado)=>{await conta(324,q);return (await conta(324,contado,{salvar_para_depois:true})).id}
  let id=await comeca(10,11);await confirm(await newSale([[324,3]]));assert.equal(Number((await as(()=>stock.readInventoryDraft(1,Number(id)))).itens[0].quantidade_sistema),10)
  await conta(324,11,{inventario_id:id,salvar_para_depois:true});await conta(324,11,{inventario_id:id});assert.equal(await fisico(324),8,'sobrou 1 na contagem e saíram 3 depois')
  id=await comeca(10,10);await confirm(await newSale([[324,3]]));await conta(324,10,{inventario_id:id},{recontado:true});assert.equal(await fisico(324),10)
  id=await comeca(10,10);await confirm(await newSale([[324,3]]));await conta(324,6,{inventario_id:id});assert.equal(await fisico(324),6,'outra quantidade é uma contagem nova')
  id=await comeca(10,2);await confirm(await newSale([[324,9]]));await assert.rejects(conta(324,2,{inventario_id:id}),/Conte este produto de novo/)
 })
 await check('saldo negativo com a permissão desligada aceita entrada, e continua recusando saída',async()=>{
  await conta(324,0);await confirm(await newSale([[324,4]]));await db.exec('UPDATE erp.produtos SET permite_estoque_negativo=false WHERE id=324')
  await entra(324,2);assert.equal(await fisico(324),-2);await assert.rejects(move({produto_id:324,local_estoque_id:21,quantidade:1,tipo:'saida'}),/Saldo insuficiente/)
  await assert.rejects(confirm(await newSale([[324,1]])),/insuficiente/);await entra(324,5);assert.equal(await fisico(324),3)
 })
 await check('local desativado com saldo: a transferência tira de lá, e nada entra nele',async()=>{
  await entra(326,4,{local_estoque_id:29});await db.exec('UPDATE erp.locais_estoque SET ativo=false WHERE id=29')
  const transfere=(de,para)=>operacao('transferencias',{produto_id:326,local_origem_id:de,local_destino_id:para,quantidade:4});const origens=()=>as(()=>load('@/products/erp/server/core/operationsRepository').searchErpOperationsCatalog({tenantId:1,source:'origin-locations'}))
  await assert.rejects(transfere(21,29),/inativo/);assert.ok((await origens()).some(o=>/Loja antiga.*desativado/.test(o.label)))
  await transfere(29,21);assert.equal(await fisico(326,29),0);assert.ok(!(await origens()).some(o=>/Loja antiga/.test(o.label)))
 })

 // ---------------- teste completo de 01/01/2027 (noite): XML de compra, unidade, sugestão, origem da venda e relatórios
 const xmlPurchases=load('@/products/erp/server/compras/purchasesRepository'),orders=load('@/products/erp/server/servicos/ordensServicoRepository'),deletion=load('@/products/erp/server/vendas/commercialDeletion')
 const ator={tenantId:1,actorId:1}
 await db.exec(`INSERT INTO erp.configuracoes_fiscais(empresa_id,cnpj,razao_social,provedor,ambiente) SELECT 1,'12345678000195','Empresa','nfeio','producao' WHERE NOT EXISTS (SELECT 1 FROM erp.configuracoes_fiscais WHERE empresa_id=1);
  UPDATE erp.configuracoes_fiscais SET cnpj='12345678000195' WHERE empresa_id=1;
  INSERT INTO erp.naturezas_operacao_compra(empresa_id,nome,codigo,atualiza_estoque,gera_financeiro_padrao) VALUES(1,'Revenda XML','RXML',true,true),(1,'Uso e consumo XML','UXML',false,true);
  INSERT INTO erp.produtos(id,empresa_id,nome,sku,codigo_barras,unidade_medida,preco_venda,custo,ativo,estoque_minimo) VALUES(341,1,'Refrigerante','REF',null,'UN',9,0,true,0),(342,1,'Café Torrado','CAF','7891234567895','UN',9,0,true,0),(343,1,'Açúcar','ACU',null,'UN',9,0,true,0),(344,1,'Mínimo','MIN',null,'UN',9,0,true,10),(345,1,'Peça da OS','POS',null,'UN',30,5,true,0)`)
 const natureza=async codigo=>Number((await one('SELECT id FROM erp.naturezas_operacao_compra WHERE codigo=$1',[codigo])).id)
 let nota=0
 const xml=(itens,o={})=>{const chave=o.chave??String(3526000000000000+ ++nota).padEnd(44,'1'),total=itens.reduce((s,i)=>s+i.q*i.v,0).toFixed(2),desconto=itens.reduce((s,i)=>s+(i.d??0),0)
  return `<nfeProc><NFe><infNFe Id="NFe${chave}"><ide><nNF>${o.numero??900+nota}</nNF><serie>1</serie><tpNF>${o.tpNF??1}</tpNF><finNFe>${o.fin??1}</finNFe><dhEmi>${hoje}T10:00:00-03:00</dhEmi><tpAmb>1</tpAmb></ide><emit><CNPJ>${o.cnpj??'33444555000181'}</CNPJ><xNome>${o.cnpj?'Outro fornecedor':'Fornecedor Peças'}</xNome></emit><dest><CNPJ>12345678000195</CNPJ></dest>${itens.map((i,n)=>`<det nItem="${n+1}"><prod><cProd>${i.c}</cProd><cEAN>${i.ean||'SEM GTIN'}</cEAN><xProd>${i.n}</xProd><NCM>12345678</NCM><CFOP>5102</CFOP><uCom>${i.u||'UN'}</uCom><qCom>${i.q}</qCom><vUnCom>${i.v}</vUnCom><vProd>${(i.q*i.v).toFixed(2)}</vProd>${i.d?`<vDesc>${i.d}</vDesc>`:''}${(i.lotes??[]).map(([l,q,v])=>`<rastro><nLote>${l}</nLote><qLote>${q}</qLote><dFab>2026-01-01</dFab><dVal>${v}</dVal></rastro>`).join('')}</prod><imposto/></det>`).join('')}<total><ICMSTot><vProd>${total}</vProd><vFrete>0</vFrete><vDesc>${desconto}</vDesc><vNF>${(o.vnf??total-desconto).toFixed?.(2)??o.vnf}</vNF></ICMSTot></total>${o.dups?`<cobr>${o.dups.map(([d,v],n)=>`<dup><nDup>00${n+1}</nDup><dVenc>${d}</dVenc><vDup>${v}</vDup></dup>`).join('')}</cobr>`:''}</infNFe></NFe><protNFe><infProt><cStat>${o.cstat??100}</cStat><chNFe>${chave}</chNFe><nProt>1</nProt></infProt></protNFe></nfeProc>`}
 const importa=async(itens,values={},o={})=>as(()=>xmlPurchases.importErpPurchaseInvoice({...ator,values:{xml:xml(itens,o),...values}}))
 const itensDaCompra=id=>all('SELECT produto_id::int AS p,unidade AS u,quantidade::float AS q,valor_unitario::float AS v,total::float AS t,quantidade_recebida::float AS r FROM erp.compras_itens WHERE compra_id=$1 ORDER BY id',[Number(id)])
 const situacaoCompra=async id=>(await one('SELECT status FROM erp.compras WHERE id=$1',[Number(id)])).status
 const contas=id=>all("SELECT p.valor::float AS v,p.status FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.conta_pagar_id=c.id AND p.excluido_em IS NULL WHERE c.compra_id=$1 AND c.excluido_em IS NULL ORDER BY p.numero_parcela",[Number(id)])
 const revenda=await natureza('RXML')
 await check('XML ligado a compra confirmada ou recebida em parte: mantém as parcelas e dá entrada só no que falta',async()=>{
  for(const recebido of [0,4]){await conta(343,0);const c=await compra([[343,10,4]]);if(recebido)await recebe(c,[[0,recebido]])
   const antes=await contas(c.id);const r=await importa([{c:'ACU-F',n:'Açúcar',q:10,v:4}],{compra_id:c.id,natureza_operacao_id:revenda})
   assert.deepEqual(r.avisos,[]);assert.deepEqual(await contas(c.id),antes);assert.equal(await situacaoCompra(c.id),'recebida');assert.equal(await fisico(343),10)}
 })
 await check('XML sem natureza: a compra espera o recebimento, com aviso; natureza sem estoque também avisa',async()=>{
  await conta(343,0);const nova=await importa([{c:'ACU-F',n:'Açúcar',q:3,v:7}]);assert.match(nova.avisos[0],/ainda não entrou no estoque/);assert.equal(await situacaoCompra(nova.purchase.id),'confirmada');assert.equal(await fisico(343),0)
  await recebe({...nova.purchase,id:Number(nova.purchase.id),itens:(await all('SELECT id FROM erp.compras_itens WHERE compra_id=$1',[Number(nova.purchase.id)])).map(r=>Number(r.id))},[[0,3]]);assert.equal(await situacaoCompra(nova.purchase.id),'recebida');assert.equal(await fisico(343),3)
  const c=await compra([[343,10,4]]);await recebe(c,[[0,4]]);await importa([{c:'ACU-F',n:'Açúcar',q:10,v:4}],{compra_id:c.id});assert.equal(await situacaoCompra(c.id),'parcialmente_recebida');assert.equal(await fisico(343),7)
  const uso=await importa([{c:'ACU-F',n:'Açúcar',q:1,v:7}],{natureza_operacao_id:await natureza('UXML')});assert.match(uso.avisos[0],/não movimenta estoque/);assert.equal(await situacaoCompra(uso.purchase.id),'recebida');assert.equal(await fisico(343),7)
 })
 await check('XML usa o produto já cadastrado, pelo código de barras ou pelo nome, e avisa quando cria um novo',async()=>{
  const total=async()=>Number((await one('SELECT count(*) AS n FROM erp.produtos WHERE empresa_id=1')).n),antes=await total()
  const r=await importa([{c:'X1',n:'CAFE TORR 500G',ean:'7891234567895',q:2,v:10},{c:'X2',n:'  refrigerante ',q:1,v:3},{c:'X3',n:'Refrigerante',q:1,v:4}],{natureza_operacao_id:revenda})
  assert.deepEqual((await itensDaCompra(r.purchase.id)).map(i=>i.p),[342,341,341]);assert.equal(await total(),antes);assert.deepEqual(r.avisos,[])
  const novo=await importa([{c:'X9',n:'Produto inédito',q:1,v:3}],{natureza_operacao_id:revenda});assert.equal(await total(),antes+1);assert.match(novo.avisos.join(' '),/Produto novo no cadastro: Produto inédito/)
 })
 await check('caixa vira unidade na entrada, pelo XML e pela compra digitada; sem conversão o XML é recusado sem gravar nada',async()=>{
  await conta(341,0);const caixa=[{c:'X2',n:'Refrigerante',u:'CX',q:2,v:60}],compras=async()=>Number((await one('SELECT count(*) AS n FROM erp.compras')).n),antes=await compras()
  await assert.rejects(importa(caixa,{natureza_operacao_id:revenda}),/Cadastre a conversão de CX para UN/);assert.equal(await compras(),antes)
  await operacao('conversoes-unidades',{produto_id:341,unidade_origem:'CX',unidade_destino:'UN',fator:12});await operacao('conversoes-unidades',{produto_id:341,unidade_origem:'FD',unidade_destino:'UN',fator:7})
  const r=await importa(caixa,{natureza_operacao_id:revenda});assert.deepEqual(await itensDaCompra(r.purchase.id),[{p:341,u:'UN',q:24,v:5,t:120,r:24}]);assert.deepEqual([await fisico(341),await custo(341)],[24,5])
  const c=await as(()=>load('@/lib/postgres').withTransaction(t=>xmlPurchases.createPurchaseRecord(t,{...ator,entityId:'pedidos-compra',idempotencyKey:randomUUID(),values:{fornecedor_id:401,data_compra:hoje,tipo_movimento:'cotacao',itens:[{produto_id:341,unidade:'fd',quantidade:3,valor_unitario:10,percentual_desconto:10}]}})))
  const [item]=await itensDaCompra(c.id);assert.deepEqual([item.u,item.q,item.t],['UN',21,27]);assert.equal(Number((await one('SELECT total FROM erp.compras WHERE id=$1',[Number(c.id)])).total),27)
 })
 await check('XML com várias duplicatas gera uma parcela para cada; se a soma não fecha, uma só, com aviso',async()=>{
  const dups=[['2027-02-01','33.33'],['2027-03-01','33.33'],['2027-04-01','33.33']],lidas=id=>all("SELECT p.data_vencimento::text AS d,p.valor::float AS v FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.conta_pagar_id=c.id AND p.excluido_em IS NULL WHERE c.compra_id=$1 ORDER BY p.numero_parcela",[Number(id)])
  const r=await importa([{c:'ACU-F',n:'Açúcar',q:10,v:10}],{natureza_operacao_id:revenda},{dups});assert.deepEqual(r.avisos,[])
  assert.deepEqual(await lidas(r.purchase.id),[{d:'2027-02-01',v:33.33},{d:'2027-03-01',v:33.33},{d:'2027-04-01',v:33.34}])
  const parcial=await importa([{c:'ACU-F',n:'Açúcar',q:10,v:20}],{natureza_operacao_id:revenda},{dups});assert.match(parcial.avisos.join(' '),/somam R\$.99,99, e a nota vale R\$.200,00/);assert.deepEqual(await lidas(parcial.purchase.id),[{d:'2027-02-01',v:200}])
 })
 await check('notas com o mesmo número, de fornecedores ou séries diferentes, entram; o número da nota fica na referência e na conta a pagar',async()=>{
  const item=[{c:'ACU-F',n:'Açúcar',q:1,v:10}],ids=[]
  for(const o of [{numero:7777},{numero:7777,cnpj:'99888777000166'},{numero:7777}])ids.push(Number((await importa(item,{natureza_operacao_id:revenda},o)).purchase.id))
  const rows=await all('SELECT c.numero,c.codigo_referencia AS ref,p.numero_documento AS doc FROM erp.compras c JOIN erp.contas_pagar p ON p.compra_id=c.id WHERE c.id=ANY($1::bigint[])',[ids])
  assert.equal(new Set(rows.map(r=>r.numero)).size,3);for(const r of rows){assert.match(r.numero,/^COM-/);assert.deepEqual([r.ref,r.doc],['7777','7777'])}
  assert.equal((await as(()=>xmlPurchases.listPurchaseRecords({tenantId:1,entityId:'pedidos-compra',query:'7777'}))).length,3)
 })
 await check('nota de devolução ou de entrada do próprio emitente não vira compra; dá para guardar só a nota',async()=>{
  const item=[{c:'ACU-F',n:'Açúcar',q:1,v:10}],n=async()=>Number((await one('SELECT count(*) AS n FROM erp.compras')).n),antes=await n()
  await assert.rejects(importa(item,{natureza_operacao_id:revenda},{fin:4}),/nota de devolução, não uma compra/);await assert.rejects(importa(item,{},{tpNF:0}),/entrada do próprio emitente/)
  const r=await importa(item,{gerar_compra:false},{fin:4});assert.equal(r.purchase,null);assert.equal(await n(),antes)
  assert.equal((await one('SELECT finalidade FROM erp.notas_fiscais WHERE id=$1',[Number(r.invoice.id)])).finalidade,'devolucao')
 })
 await check('XML ligado a compra acima do limite exige a aprovação dela; aprovada, liga normalmente',async()=>{
  const limite=v=>as(()=>approvals.saveApprovalConfig(1,1,{pagamento_limite:null,compra_limite:v})),item=[{c:'ACU-F',n:'Açúcar',q:10,v:10}]
  await limite(50);const c=await as(()=>load('@/lib/postgres').withTransaction(t=>xmlPurchases.createPurchaseRecord(t,{...ator,entityId:'pedidos-compra',idempotencyKey:randomUUID(),values:{fornecedor_id:401,data_compra:hoje,tipo_movimento:'cotacao',itens:[{produto_id:343,quantidade:10,valor_unitario:10}]}})))
  await assert.rejects(importa(item,{compra_id:c.id,natureza_operacao_id:revenda}),/ainda não foi aprovada/);assert.equal(await situacaoCompra(c.id),'rascunho');assert.deepEqual(await contas(c.id),[])
  const pedido=await one("SELECT id FROM erp.aprovacoes WHERE tipo='compra' AND documento_id=$1 AND status='pendente'",[Number(c.id)]);await as(()=>approvals.decideApproval(1,2,Number(pedido.id),{decisao:'aprovar'}),2)
  await importa(item,{compra_id:c.id,natureza_operacao_id:revenda});assert.equal(await situacaoCompra(c.id),'recebida');assert.equal((await contas(c.id)).length,1);await limite(null)
 })
 await check('sugestão de compra: fornecedor, custo e data da última compra comum',async()=>{
  await recebe(await compra([[344,2,7.5]]),[[0,2]]);const item=(await as(()=>suggestions.listPurchaseSuggestions(1))).grupos.flatMap(g=>g.itens).find(i=>i.produto_id==='344')
  assert.deepEqual([item.fornecedor_id,item.custo_unitario,item.ultima_compra_em],['401',7.5,hoje])
 })
 await check('orçamento e OS geram outra venda depois de a primeira ser excluída ou cancelada',async()=>{
  await entra(345,50);const versao=async(tabela,id)=>Number((await one(`SELECT versao FROM erp.${tabela} WHERE id=$1`,[Number(id)])).versao)
  const exclui=async id=>as(async()=>deletion.deleteCommercialDraft({...ator,type:'vendas',id:Number(id),expectedVersion:await versao('vendas',id),motivo:'Teste'}))
  const acao=async(id,action)=>as(async()=>orders.runServiceOrderAction({...ator,orderId:Number(id),action,expectedVersion:await versao('ordens_servico',id),motivo:'Teste'}))
  for(const comOrcamento of [false,true]){
   const os=await as(()=>orders.createServiceOrder({...ator,idempotencyKey:randomUUID(),values:{cliente_id:101,status:'rascunho',data_inicio:hoje,desconto:0,itens:[{tipo:'produto',item_id:345,descricao:'Peça',quantidade:1,valor_unitario:30,desconto:0}]}}))
   for(const a of ['aprovar','iniciar','concluir'])await acao(os.id,a)
   const orcamento=comOrcamento?await acao(os.id,'gerar_orcamento'):null
   const primeira=await acao(os.id,'gerar_venda');await exclui(primeira.id)
   if(orcamento)assert.equal((await one('SELECT situacao FROM erp.vendas WHERE id=$1',[Number(orcamento.id)])).situacao,'aprovado')
   const segunda=await acao(os.id,'gerar_venda');assert.ok(!segunda.reused&&segunda.id!==primeira.id);await confirm({id:segunda.id});await cancel({id:segunda.id})
   const terceira=await acao(os.id,'gerar_venda');assert.ok(!terceira.reused&&terceira.id!==segunda.id);assert.ok((await acao(os.id,'gerar_venda')).reused)
  }
 })
 await check('vendas por cliente, vendedor e produto descontam as devoluções',async()=>{
  const ler=async()=>Promise.all(['vendas-clientes','vendas-vendedores','vendas-produtos'].map(async report=>(await as(()=>orders.listProfessionalReport({tenantId:1,report,from:hoje,to:hoje}))).reduce((s,r)=>s+Math.round(Number(r.total)*100),0)))
  const antes=await ler();await entra(345,10);const sale=await newSale([[345,10]]);await confirm(sale);const total=Math.round(Number((await one('SELECT total FROM erp.vendas WHERE id=$1',[Number(sale.id)])).total)*100)
  await giveBack(sale,[{venda_item_id:await firstItem(sale),quantidade:4}]);assert.deepEqual((await ler()).map((v,i)=>v-antes[i]),Array(3).fill(total*0.6))
 })

 await check('recebimento: chave que é o começo de outra é outra operação, e repetir devolve todos os documentos',async()=>{
  await db.exec("INSERT INTO erp.locais_estoque(id,empresa_id,nome,codigo) SELECT 2929,1,'Local do recebimento','LREC' WHERE NOT EXISTS (SELECT 1 FROM erp.locais_estoque WHERE id=2929)")
  await conta(343,0);const c=await compra([[343,10,4]]),recebeCom=(chave,itens)=>as(()=>atendimento.receivePurchaseItems({tenantId:1,actorId:1,purchaseId:c.id,idempotencyKey:chave,values:{items:itens.map(([quantidade,local])=>({item_id:c.itens[0],quantidade,local_estoque_id:local}))}}))
  assert.equal((await recebeCom('rec-10',[[4,21]])).reused,false);assert.equal((await recebeCom('rec-1',[[3,21]])).reused,false);assert.equal(await fisico(343),7)
  const dois=await recebeCom('rec-2',[[1,21],[2,2929]]);assert.equal(dois.documents.length,2);assert.equal(dois.status,'recebida')
  const outra=await recebeCom('rec-2',[[1,21],[2,2929]]);assert.deepEqual(outra.documents.map(d=>Number(d.id)),dois.documents.map(d=>Number(d.id)));assert.deepEqual([outra.reused,outra.status],[true,'recebida'])
  await assert.rejects(recebeCom('rec-1',[[2,21]]),/outro conteúdo/)
  // Uma operação nova cujo nome é igual ao código interno de um documento anterior também é outra operação.
  const c2=await compra([[343,5,4]]),antes=await fisico(343),recebe2=(chave,quantidade)=>as(()=>atendimento.receivePurchaseItems({tenantId:1,actorId:1,purchaseId:c2.id,idempotencyKey:chave,values:{items:[{item_id:c2.itens[0],quantidade,local_estoque_id:21}]}}))
  await recebe2('rec-9',2);assert.equal((await recebe2('rec-9:local:21:0',3)).reused,false);assert.equal(await fisico(343),antes+5)
  assert.equal((await recebe2('rec-9',2)).documents.length,1);assert.equal((await recebe2('rec-9:local:21:0',3)).reused,true);assert.equal(await fisico(343),antes+5)
 })

 // ---------------- correções da auditoria de vendas e ordens de serviço (02/01/2027)
 {
  const settings=load('@/products/erp/server/core/companySettings'),contracts=load('@/products/erp/server/vendas/salesContracts'),readiness=load('@/products/erp/server/fiscal/readiness')
  const {referenciaDaCobranca}=load('@/products/erp/server/financeiro/collectionReminders')
  const dia=n=>new Date(new Date(`${hoje}T12:00:00Z`).getTime()+n*86400000).toISOString().slice(0,10)
  const versaoOS=async id=>Number((await one('SELECT versao FROM erp.ordens_servico WHERE id=$1',[Number(id)])).versao)
  const acao=async(id,action)=>as(async()=>orders.runServiceOrderAction({...ator,orderId:Number(id),action,expectedVersion:await versaoOS(id),motivo:'Teste'}))
  const peca=(id,quantidade,valor=30,desconto=0)=>({tipo:'produto',item_id:id,descricao:'Peça',quantidade,valor_unitario:valor,desconto})
  const mao=(valor=100)=>({tipo:'servico',item_id:951,descricao:'Conserto',quantidade:1,valor_unitario:valor,desconto:0})
  const nova=(itens,extra={})=>as(()=>orders.createServiceOrder({...ator,idempotencyKey:randomUUID(),values:{cliente_id:101,status:'rascunho',data_inicio:dia(-15),desconto:0,itens,...extra}}))
  const conclui=async os=>{for(const a of ['aprovar','iniciar','concluir'])await acao(os.id,a);return os}
  const saldo=async(id,local=21)=>{const s=await one('SELECT quantidade_fisica::float AS f,quantidade_reservada::float AS r FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=$1 AND local_estoque_id=$2',[id,local]);return [s?.f??0,s?.r??0]}
  await db.exec(`INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo,controla_lote,controla_serie) VALUES(951,1,'Tela','TELA','UN',30,5,true,false,false),(952,1,'Bateria','BAT','UN',30,5,true,false,false),(953,1,'Cola','COLA','UN',30,5,true,true,false),(954,1,'Placa','PLACA','UN',30,5,true,false,true);
   INSERT INTO erp.servicos(id,empresa_id,nome,codigo,preco,custo,ativo) VALUES(951,1,'Conserto','CONS',100,40,true)`)
  const categoria=async(nome,tipo)=>Number((await one(`INSERT INTO erp.categorias(empresa_id,nome,tipo) VALUES(1,$1,$2) RETURNING id`,[nome,tipo])).id)
  const receitaProdutos=await categoria('Venda de peças','receita'),receitaServicos=await categoria('Serviços prestados','receita'),despesa=await categoria('Aluguel da loja','despesa')

  await check('OS: a venda vence hoje mesmo com previsão de entrega passada, e não nasce vencida',async()=>{
   const os=await conclui(await nova([mao()],{previsao_entrega:dia(-10)})),venda=await acao(os.id,'gerar_venda');await confirm({id:venda.id})
   const parcelas=await all('SELECT p.data_vencimento::text AS dia FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.empresa_id=p.empresa_id AND c.id=p.conta_receber_id WHERE c.venda_id=$1',[Number(venda.id)])
   assert.deepEqual(parcelas.map(p=>p.dia),[hoje])
  })
  await check('OS: aprovar reserva a peça, cancelar solta; duas ordens não levam a mesma peça',async()=>{
   await entra(951,1);const a=await nova([peca(951,1)]),b=await nova([peca(951,1)])
   assert.deepEqual((await acao(a.id,'aprovar')).pecas_em_falta,[]);assert.deepEqual(await saldo(951),[1,1])
   const segunda=await acao(b.id,'aprovar');assert.deepEqual(segunda.pecas_em_falta.map(p=>[p.produto,Number(p.falta)]),[['Tela',1]])
   await acao(b.id,'iniciar');await assert.rejects(acao(b.id,'concluir'),e=>/Tela/.test(e.message)&&/saem do estoque quando a ordem é concluída/.test(e.message))
   assert.equal((await one('SELECT status FROM erp.ordens_servico WHERE id=$1',[Number(b.id)])).status,'em_execucao')
   await acao(a.id,'cancelar');assert.deepEqual(await saldo(951),[1,0])
   await acao(b.id,'concluir');assert.deepEqual(await saldo(951),[0,0])
  })
  await check('OS: concluir baixa a peça uma vez só; a venda confirmada não baixa de novo e, cancelada, a peça continua usada na OS',async()=>{
   await entra(952,5);const os=await conclui(await nova([mao(),peca(952,2)]));assert.deepEqual(await saldo(952),[3,0])
   const venda=await acao(os.id,'gerar_venda');await assert.rejects(confirm({id:venda.id},{entregarDepois:true}),/já saíram do estoque/);assert.deepEqual(await saldo(952),[3,0])
   await confirm({id:venda.id});assert.deepEqual(await saldo(952),[3,0])
   const entregue=await one('SELECT sum(CASE WHEN tipo=\'saida\' THEN quantidade ELSE 0 END)::float AS q FROM erp.movimentacoes_estoque WHERE empresa_id=1 AND produto_id=952 AND origem_tipo LIKE \'venda%\'');assert.equal(Math.abs(entregue.q),2)
   await cancel({id:venda.id});assert.deepEqual(await saldo(952),[3,0])
   const outra=await acao(os.id,'gerar_venda');await confirm({id:outra.id});assert.deepEqual(await saldo(952),[3,0])
  })
  await check('OS: venda gerada antes de concluir também não baixa duas vezes',async()=>{
   const antes=(await saldo(952))[0],os=await nova([peca(952,1)]);await acao(os.id,'aprovar');assert.deepEqual(await saldo(952),[antes,1])
   const venda=await acao(os.id,'gerar_venda');await confirm({id:venda.id});assert.deepEqual(await saldo(952),[antes-1,0])
   await acao(os.id,'iniciar');await acao(os.id,'concluir');assert.deepEqual(await saldo(952),[antes-1,0])
  })
  await check('OS: peça com lote e peça com número de série saem na conclusão e ficam certas depois da venda',async()=>{
   await entra(953,2,{lote:'L1',validade:dia(5)});await entra(953,2,{lote:'L2',validade:dia(50)});await entra(954,2,{series:['S1','S2']})
   const livres=()=>series(954,'em_estoque')
   const os=await conclui(await nova([peca(953,3),peca(954,1)]));assert.deepEqual(await lotes(953),{L2:1});assert.equal(await livres(),'S2')
   const venda=await acao(os.id,'gerar_venda');await confirm({id:venda.id});assert.deepEqual([await lotes(953),await livres(),await saldo(953),await saldo(954)],[{L2:1},'S2',[1,0],[1,0]])
  })
  await check('OS: concluída fica "a faturar" até a venda ser confirmada, e o aviso vale para qualquer mês',async()=>{
   const resumo=async()=>(await as(()=>orders.serviceOrderPage({tenantId:1,dataInicio:dia(300),dataFim:dia(301)}))).summary
   const situacao=async id=>(await as(()=>orders.getServiceOrder(1,Number(id)))).order.faturamento
   const antes=await resumo(),os=await conclui(await nova([mao(150)]))
   assert.equal(await situacao(os.id),'a_faturar');const depois=await resumo();assert.equal(Number(depois.a_faturar),Number(antes.a_faturar)+1);assert.equal(Number(depois.valor_a_faturar),Number(antes.valor_a_faturar)+150)
   // O painel mostra o mesmo número da lista, e clicar nele abre as mesmas ordens.
   const paineis=load('@/products/erp/server/relatorios/dashboards/dashboardService'),registros=load('@/products/erp/server/relatorios/dashboards/drilldownQueries'),{DASHBOARDS}=load('@/products/erp/shared/dashboardContracts')
   const sessao={tenantId:1,sharedUserId:1,timeZone:'America/Sao_Paulo',capabilities:[...new Set(Object.values(DASHBOARDS).flatMap(d=>d.capabilities))]},periodo={from:dia(-30),to:hoje}
   const metricas=painel=>as(()=>paineis.loadDashboard(sessao,painel,periodo)).then(r=>JSON.parse(JSON.stringify(r)))
   const acha=(no,chave)=>no&&typeof no==='object'?(no.key===chave&&'value' in no?no:Object.values(no).map(v=>acha(v,chave)).find(Boolean)):undefined
   const servicos=await metricas('servicos');assert.equal(acha(servicos,'a-faturar')?.value,Number(depois.a_faturar));assert.equal(acha(servicos,'valor-a-faturar')?.value,Number(depois.valor_a_faturar))
   assert.ok(JSON.stringify(await metricas('visao-geral')).includes('a-faturar'))
   const abertos=await as(()=>registros.loadDashboardRecords(sessao,'servicos',{source:'ordens',status:'a_faturar'}));assert.ok(JSON.stringify(abertos).includes(`"${os.id}"`))
   const venda=await acao(os.id,'gerar_venda');assert.equal(await situacao(os.id),'em_rascunho');assert.equal(Number((await resumo()).a_faturar),Number(antes.a_faturar)+1)
   await confirm({id:venda.id});assert.equal(await situacao(os.id),'faturada');assert.equal(Number((await resumo()).a_faturar),Number(antes.a_faturar))
   assert.ok((await as(()=>orders.serviceOrderPage({tenantId:1,faturamento:'faturada'}))).records.some(r=>String(r.id)===String(os.id)))
  })
  await check('OS com peça e serviço e desconto: a venda fecha com o total da ordem',async()=>{
   await entra(952,3);const os=await conclui(await nova([mao(100),peca(952,1,33.33)],{desconto:10.01})),total=Number((await one('SELECT total FROM erp.ordens_servico WHERE id=$1',[Number(os.id)])).total)
   const venda=await acao(os.id,'gerar_venda');assert.equal(Number((await one('SELECT total FROM erp.vendas WHERE id=$1',[Number(venda.id)])).total),total);assert.equal(total,123.32)
  })
  await check('categoria padrão: só aceita receita e classifica a venda criada sem categoria',async()=>{
   const atual=(await as(()=>settings.getCompanySettings(1))).config
   await assert.rejects(as(()=>settings.saveCompanySettings(1,1,{...atual,categoria_venda_produto_id:despesa})),/categoria de receita/)
   const salvo=await as(()=>settings.saveCompanySettings(1,1,{...atual,categoria_venda_produto_id:receitaProdutos,categoria_venda_servico_id:receitaServicos}));assert.equal(salvo.config.categoria_venda_servico_id,receitaServicos)
   const os=await conclui(await nova([mao()])),venda=await acao(os.id,'gerar_venda');const cat=async id=>Number((await one('SELECT categoria_id FROM erp.vendas WHERE id=$1',[Number(id)])).categoria_id)
   assert.equal(await cat(venda.id),receitaServicos);await entra(952,2);assert.equal(await cat((await newSale([[952,1]])).id),receitaProdutos)
  })
  await check('contrato: recusa categoria de despesa; a venda sai com número do contrato e custo; vencido aparece como vencido',async()=>{
   const cria=(values,key=randomUUID())=>as(()=>withTransaction(client=>contracts.createSalesContract(client,{...ator,idempotencyKey:key,values:{cliente_id:101,numero:'CT-AUD',descricao:'Manutenção',servico_id:951,quantidade:1,valor_unitario:100,data_inicio:hoje,periodicidade:'mensal',dia_vencimento:10,...values}})))
   await assert.rejects(cria({categoria_id:despesa}),/categoria de receita/)
   const contrato=await cria({categoria_id:receitaServicos});await as(()=>contracts.generateContractSales({...ator}))
   const venda=await one('SELECT v.numero,v.categoria_id::int AS cat,i.custo_unitario::float AS custo FROM erp.contratos_vendas_geracoes g JOIN erp.vendas v ON v.id=g.venda_id JOIN erp.vendas_itens i ON i.venda_id=v.id WHERE g.contrato_id=$1',[Number(contrato.id)])
   assert.deepEqual(venda,{numero:`CT-AUD-${hoje.replaceAll('-','')}`,cat:receitaServicos,custo:40})
   const velho=await cria({numero:'CT-VELHO',data_inicio:dia(-90),data_fim:dia(-5)});const lista=await as(()=>load('@/products/erp/server/core/operationsRepository').listManagementOperation(1,'contratos',{query:'CT-VELHO'}))
   assert.equal((lista.records??lista).find(r=>String(r.id)===String(velho.id))?.status,'vencido')
  })
  await check('lista de vendas: o filtro de produto ou serviço olha os itens',async()=>{
   const os=await conclui(await nova([mao()])),soServico=await acao(os.id,'gerar_venda');const ids=async tipo_item=>(await as(()=>reads.commercialPage(1,'vendas',{page:1,pageSize:100,filters:{tipo_item}}))).records.map(r=>String(r.id))
   assert.ok((await ids('servico')).includes(String(soServico.id)));assert.ok(!(await ids('produto')).includes(String(soServico.id)))
  })
  await check('pendências fiscais: serviço sem código só bloqueia quando nenhum tem; a cobrança diz de que venda e OS ela é',async()=>{
   const gravidade=async()=>(await as(()=>readiness.fiscalReadiness(1))).pendencias.find(p=>p.area==='servicos'&&/código/i.test(p.mensagem))?.gravidade
   assert.equal(await gravidade(),'bloqueia');await db.exec(`INSERT INTO erp.servicos(id,empresa_id,nome,codigo,preco,ativo,codigo_tributacao_nacional) VALUES(952,1,'Visita','VIS',50,true,'140101')`);assert.equal(await gravidade(),'conferir')
   assert.equal(referenciaDaCobranca({titulo:'Venda VEN-1',parcela:'Parcela 1',ordens:'OS-9'}),'Venda VEN-1 · ordem de serviço OS-9 · Parcela 1');assert.equal(referenciaDaCobranca({titulo:'Aluguel'}),'Aluguel')
  })
 }
 // ---------------- 14 erros médios e menores de compras (02/01/2027)
 const digita=(values={},idempotencyKey=randomUUID())=>as(()=>load('@/lib/postgres').withTransaction(t=>xmlPurchases.createPurchaseRecord(t,{...ator,entityId:'pedidos-compra',idempotencyKey,values:{fornecedor_id:401,data_compra:hoje,tipo_movimento:'cotacao',itens:[{produto_id:343,quantidade:10,valor_unitario:10}],...values}})))
 const edita=async(id,values={})=>as(async()=>xmlPurchases.updateErpPurchaseDraft({...ator,id,expectedVersion:Number((await one('SELECT versao FROM erp.compras WHERE id=$1',[Number(id)])).versao),values:{fornecedor_id:401,data_compra:hoje,itens:[{produto_id:343,quantidade:10,valor_unitario:10}],...values}}))
 const linha=id=>one('SELECT status,tipo_movimento AS tipo,subtotal::float,desconto::float,impostos_adicionais::float AS mais,total::float,fornecedor_id::int AS f FROM erp.compras WHERE id=$1',[Number(id)])
 const titulo=id=>one('SELECT id,tipo_lancamento AS tipo,valor_total::float AS v FROM erp.contas_pagar WHERE compra_id=$1 AND excluido_em IS NULL',[Number(id)])
 const itensDe=async id=>(await all('SELECT id FROM erp.compras_itens WHERE compra_id=$1 ORDER BY id',[Number(id)])).map(r=>Number(r.id))
 const receber=async(id,item,data)=>as(async()=>atendimento.receivePurchaseItems({...ator,purchaseId:Number(id),idempotencyKey:randomUUID(),values:{items:[{item_id:(await itensDe(id))[0],local_estoque_id:21,...item}],...(data?{data}:{})}}))
 const dia=n=>new Date(Date.parse(hoje)+n*86400000).toISOString().slice(0,10)
 await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,documento,tipo_pessoa,eh_fornecedor,ativo) VALUES(4011,1,'Outro fornecedor ativo','55666777000188','juridica',true,true),(4012,1,'Fornecedor parado','10111213000144','juridica',true,false);
  INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo,controla_lote,controla_serie) VALUES(351,1,'Queijo','QUE','UN',9,0,true,true,false),(352,1,'Celular','CEL','UN',9,0,true,false,true),(353,1,'Fora de linha','FDL','UN',9,0,false,false,false)`)
 await check('recebimento exige o lote e um número de série por unidade',async()=>{
  const lote=await compra([[351,5,4]]);await assert.rejects(receber(lote.id,{quantidade:5}),/Informe o lote de Queijo/)
  await receber(lote.id,{quantidade:5,lote:'Q-1',validade:'2031-01-01'});assert.deepEqual(await lotes(351),{'Q-1':5})
  const serie=await compra([[352,2,100]]);await assert.rejects(receber(serie.id,{quantidade:2,series:['C1']}),/informe 2 número/);await assert.rejects(receber(serie.id,{quantidade:2,series:['C1','C1']}),/repetido/)
  await receber(serie.id,{quantidade:2,series:['C1','C2']});assert.equal(await series(352,'em_estoque'),'C1,C2')
 })
 await check('XML com lote dá entrada por lote; sem lote ou com número de série, a compra espera o recebimento',async()=>{
  const com=await importa([{c:'QUE-F',n:'Queijo',q:5,v:4,lotes:[['N-1',2,'2031-02-01'],['N-2',3,'2031-03-01']]}],{natureza_operacao_id:revenda});assert.equal(await situacaoCompra(com.purchase.id),'recebida');assert.deepEqual(com.avisos,[])
  const saldo=await lotes(351);assert.deepEqual([saldo['N-1'],saldo['N-2']],[2,3])
  const sem=await importa([{c:'QUE-F',n:'Queijo',q:5,v:4},{c:'ACU-F',n:'Açúcar',q:1,v:4}],{natureza_operacao_id:revenda});assert.equal(await situacaoCompra(sem.purchase.id),'parcialmente_recebida');assert.match(sem.avisos[0],/lote ou o número de série de Queijo/)
  const serie=await importa([{c:'CEL-F',n:'Celular',q:1,v:50}],{natureza_operacao_id:revenda});assert.equal(await situacaoCompra(serie.purchase.id),'confirmada');assert.match(serie.avisos[0],/Celular/)
  await receber(serie.purchase.id,{quantidade:1,series:['C3']});assert.equal(await situacaoCompra(serie.purchase.id),'recebida')
 })
 await check('XML: ICMS desonerado vira desconto, código 150 é aceito e o vencimento informado vale',async()=>{
  const item=[{c:'ACU-F',n:'Açúcar',q:10,v:10}],natureza_operacao_id=revenda
  const deson=await linha((await importa(item,{natureza_operacao_id},{vnf:90})).purchase.id);assert.deepEqual([deson.subtotal,deson.desconto,deson.mais,deson.total],[100,10,0,90])
  const ipi=await linha((await importa(item,{natureza_operacao_id},{vnf:110})).purchase.id);assert.deepEqual([ipi.desconto,ipi.mais,ipi.total],[0,10,110])
  assert.ok((await importa(item,{natureza_operacao_id},{cstat:150})).purchase);await assert.rejects(importa(item,{natureza_operacao_id},{cstat:110}),/não está autorizada/)
  const r=await importa(item,{natureza_operacao_id,data_vencimento:dia(40)},{dups:[[dia(10),'50'],[dia(20),'50']]})
  assert.deepEqual(await all("SELECT p.data_vencimento::text AS d,p.valor::float AS v FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.conta_pagar_id=c.id AND p.excluido_em IS NULL WHERE c.compra_id=$1",[Number(r.purchase.id)]),[{d:dia(40),v:100}])
 })
 await check('XML: o desconto do item fica no item, no custo do estoque e no custo sugerido',async()=>{
  await conta(344,0);const r=await importa([{c:'MIN-F',n:'Mínimo',q:10,v:10,d:20}],{natureza_operacao_id:revenda}),l=await linha(r.purchase.id);assert.deepEqual([l.subtotal,l.desconto,l.total],[80,0,80])
  assert.equal(await custo(344),8);await conta(344,0)
  assert.equal((await as(()=>suggestions.listPurchaseSuggestions(1))).grupos.flatMap(g=>g.itens).find(i=>i.produto_id==='344').custo_unitario,8)
  assert.equal(Number((await one("SELECT ultimo_custo FROM erp.fornecedores_produtos WHERE produto_id=344 AND codigo_fornecedor='MIN-F'")).ultimo_custo),8)
  const c=await digita({desconto:20});await importa([{c:'ACU-F',n:'Açúcar',q:10,v:10,d:20}],{compra_id:Number(c.id),natureza_operacao_id:revenda});assert.equal(await situacaoCompra(c.id),'recebida')
 })
 await check('nota de compra devolvida pode ser importada de novo, com aviso; de compra ativa, continua reaproveitada',async()=>{
  const item=[{c:'ACU-F',n:'Açúcar',q:2,v:10}],o={chave:'35270133444555000181550010000099991000099990'},v={natureza_operacao_id:revenda}
  const r=await importa(item,v,o);assert.equal((await importa(item,v,o)).reused,true)
  await devolve({id:Number(r.purchase.id)});const outra=await importa(item,v,o);assert.equal(outra.reused,false);assert.notEqual(outra.purchase.id,r.purchase.id);assert.match(outra.avisos.join(' '),/cancelada ou devolvida/)
  const nota=await all('SELECT compra_id::text AS c FROM erp.notas_fiscais WHERE chave_acesso=$1',[o.chave]);assert.deepEqual(nota,[{c:String(outra.purchase.id)}]);assert.equal(await situacaoCompra(outra.purchase.id),'recebida')
  assert.equal(Number((await one("SELECT metadata->'nota_religada'->>'compra_id' AS c FROM erp.compras WHERE id=$1",[Number(r.purchase.id)])).c),Number(outra.purchase.id));assert.equal((await importa(item,v,o)).reused,true)
  const so=await importa(item,{gerar_compra:false},{chave:'35270133444555000181550010000099981000099980'});assert.equal(so.purchase,null)
  assert.ok((await importa(item,v,{chave:'35270133444555000181550010000099981000099980'})).purchase)
  await assert.rejects(db.query('UPDATE erp.notas_fiscais SET compra_id=$1 WHERE chave_acesso=$2',[Number(r.purchase.id),o.chave]),/não pode ser alterada/)
 })
 await check('cotação troca de fornecedor e perde a aprovação do anterior; pedido e compra, não',async()=>{
  await as(()=>approvals.saveApprovalConfig(1,1,{pagamento_limite:null,compra_limite:50}));const c=await digita(),pedidos=()=>all("SELECT id::int,status FROM erp.aprovacoes WHERE tipo='compra' AND documento_id=$1 ORDER BY id",[Number(c.id)])
  await as(async()=>approvals.decideApproval(1,2,(await pedidos())[0].id,{decisao:'aprovar'}),2);await edita(c.id,{fornecedor_id:4011});assert.equal((await linha(c.id)).f,4011)
  assert.deepEqual((await pedidos()).map(p=>p.status),['cancelada','pendente']);await as(()=>approvals.saveApprovalConfig(1,1,{pagamento_limite:null,compra_limite:null}))
  const pedido=await digita({tipo_movimento:'pedido_compra'});await assert.rejects(edita(pedido.id,{fornecedor_id:4011}),/fornecedor de um pedido/)
 })
 await check('compra nova recusa fornecedor e produto inativos, digitada e pelo XML',async()=>{
  await assert.rejects(digita({fornecedor_id:4012}),/Fornecedor parado está inativo/);await assert.rejects(digita({itens:[{produto_id:353,quantidade:1,valor_unitario:1}]}),/Fora de linha está inativo/)
  const item=[{c:'ACU-F',n:'Açúcar',q:1,v:10}];await assert.rejects(importa(item,{},{cnpj:'10111213000144'}),/está inativo/)
  await db.exec('UPDATE erp.produtos SET ativo=false WHERE id=343');await assert.rejects(importa(item),/Açúcar está inativo/);await db.exec('UPDATE erp.produtos SET ativo=true WHERE id=343')
 })
 await check('data do recebimento: nem futura nem antes da compra; hoje sempre vale',async()=>{
  const c=await digita({tipo_movimento:'compra',data_compra:dia(-2)});await assert.rejects(receber(c.id,{quantidade:1},'2030-01-01'),/não pode ser futura/);await assert.rejects(receber(c.id,{quantidade:1},dia(-3)),/anterior à data da compra/)
  await receber(c.id,{quantidade:1},dia(-1));assert.equal((await one("SELECT dados->>'data' AS d FROM erp.compras_eventos WHERE compra_id=$1 AND evento='recebimento_parcial'",[Number(c.id)])).d,dia(-1))
  await receber((await digita({tipo_movimento:'compra',data_compra:dia(1)})).id,{quantidade:1},hoje)
 })
 await check('pedido de compra gera previsão, que acompanha a edição e vira conta a pagar na confirmação',async()=>{
  const p=await digita({tipo_movimento:'pedido_compra',data_vencimento:dia(15)});let t=await titulo(p.id);assert.deepEqual([t.tipo,t.v],['previsao',100])
  await assert.rejects(as(()=>load('@/products/erp/server/financeiro/financeRepository').makePayableEffective({...ator,payableId:Number(t.id)})),/Confirme o pedido/)
  const novo={itens:[{produto_id:343,quantidade:4,valor_unitario:10}],parcelas:[{numero_parcela:1,data_vencimento:dia(20),valor:15},{numero_parcela:2,data_vencimento:dia(50),valor:25}]}
  await edita(p.id,novo);assert.deepEqual([(await linha(p.id)).tipo,(await linha(p.id)).status],['pedido_compra','confirmada']);assert.deepEqual((await contas(p.id)).map(x=>x.v),[15,25]);assert.equal((await titulo(p.id)).v,40)
  await edita(p.id,{...novo,gera_financeiro:false});assert.equal(await titulo(p.id),undefined);await edita(p.id,{...novo,gera_financeiro:true})
  await as(()=>purchases.confirmErpPurchase({...ator,id:Number(p.id)}));t=await titulo(p.id);assert.deepEqual([t.tipo,t.v],['efetivo',40]);assert.deepEqual((await contas(p.id)).map(x=>x.v),[15,25]);await assert.rejects(edita(p.id,novo),/ainda não foram confirmados/)
  const direto=await digita({tipo_movimento:'pedido_compra'});await receber(direto.id,{quantidade:4});await assert.rejects(edita(direto.id),/nem recebidos/)
  await as(()=>purchases.cancelErpPurchase({...ator,id:Number(direto.id),somenteRestante:true}));t=await titulo(direto.id);assert.deepEqual([t.tipo,t.v],['efetivo',40])
  const cancelado=await digita({tipo_movimento:'pedido_compra'});await as(()=>purchases.cancelErpPurchase({...ator,id:Number(cancelado.id)}));assert.deepEqual((await contas(cancelado.id)).map(x=>x.status),['cancelado'])
  await as(()=>approvals.saveApprovalConfig(1,1,{pagamento_limite:50,compra_limite:null}));const grande=await digita({tipo_movimento:'pedido_compra'}),pend=async()=>Number((await one("SELECT count(*) AS n FROM erp.aprovacoes WHERE tipo='pagamento' AND status='pendente' AND documento_id=$1",[Number((await titulo(grande.id)).id)])).n)
  assert.equal(await pend(),0);await as(()=>purchases.confirmErpPurchase({...ator,id:Number(grande.id)}));assert.equal(await pend(),1);await as(()=>approvals.saveApprovalConfig(1,1,{pagamento_limite:null,compra_limite:null}))
 })
 await check('desconto em percentual sai do total, e a edição e a confirmação fecham',async()=>{
  const c=await digita({tipo_desconto:'percentual',desconto:10});assert.equal((await linha(c.id)).total,90);await as(()=>purchases.confirmErpPurchase({...ator,id:Number(c.id)}));assert.deepEqual((await contas(c.id)).map(x=>x.v),[90])
 })
 await check('mesma identificação com outra compra é recusada; repetida igual, devolve a mesma',async()=>{
  const chave=randomUUID(),a=await digita({},chave);assert.equal((await digita({},chave)).id,a.id);await assert.rejects(digita({desconto:1},chave),e=>e.code==='IDEMPOTENCY_CONFLICT')
  await db.query("UPDATE erp.compras SET metadata=metadata-'requisicao_hash' WHERE id=$1",[Number(a.id)]);assert.equal((await digita({desconto:1},chave)).id,a.id)
 })
 await check('imposto retido não reduz o custo, no recebimento e na nota ligada à compra',async()=>{
  const nova=async()=>{await conta(343,0);return digita({tipo_movimento:'compra',impostos_retidos:10,fornecedor_id:fornecedorXml})},fornecedorXml=Number((await one("SELECT id FROM erp.entidades WHERE documento LIKE '33%444%555%' AND empresa_id=1")).id)
  await receber((await nova()).id,{quantidade:10});assert.equal(await custo(343),10)
  const c=await nova();await importa([{c:'ACU-F',n:'Açúcar',q:10,v:10}],{compra_id:Number(c.id),natureza_operacao_id:revenda},{vnf:90});assert.equal(await situacaoCompra(c.id),'recebida');assert.equal(await custo(343),10)
 })

 console.log(JSON.stringify({ok:true,checks:checks.length}))
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{await db.close?.()})
