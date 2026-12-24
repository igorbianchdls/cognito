// NF-e (modelo 55) e NFC-e (65) reais pela Notaas, ponta a ponta, sobre a estrutura da produção (tests/base/erp-catalogo.json)
// num Postgres em memória. A Notaas e o armazenamento são falsos e locais; nada sai da máquina.
// Cobre: prévia com o que falta nos cadastros; rascunho da venda confirmada (um por venda); emitir (id gravado, venda
// "processando"); aviso nfe.issued → autorizada com número, série, chave e protocolo tirados da chave; DANFE e XML
// guardados; carta de correção; cancelamento assíncrono confirmado pela consulta; envio incerto refeito com a mesma
// chave; rejeição da SEFAZ e reenvio; NFC-e sem destinatário; simulador não emite NF-e.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {createRequire} from 'node:module'
import {createHmac,randomBytes,randomUUID} from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import {db,restoreCatalog} from './evolution-fixture.mjs'

const root=resolve('.'),require=createRequire(import.meta.url),modules=new Map()
let tail=Promise.resolve()
process.env.SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnopqrst:local@127.0.0.1:5432/fictitious_only'
process.env.ERP_FISCAL_SUPABASE_URL='https://abcdefghijklmnopqrst.supabase.co';process.env.ERP_FISCAL_SUPABASE_SERVICE_ROLE_KEY='sb_secret_fixture'
process.env.ERP_FISCAL_CERT_KEY=randomBytes(32).toString('base64')
process.env.NOTAAS_API_URL='https://notaas.test/api/v1'
process.env.ERP_FISCAL_WEBHOOK_BASE_URL='https://app.test'

// ---------------- Notaas e armazenamento falsos
const stored=new Map(),notaas={invoices:new Map(),endpoints:new Map(),calls:[],nextEmit:null}
const realFetch=globalThis.fetch
const uuid=()=>crypto.randomUUID()
const CHAVE=(n,modelo=55)=>'26'+'2612'+'11444777000161'+String(modelo)+'002'+String(n).padStart(9,'0')+'1'+'12345678'+'0'
globalThis.fetch=async(input,init={})=>{
 const url=new URL(String(input)),method=init.method||'GET'
 if(url.hostname==='abcdefghijklmnopqrst.supabase.co'){
  const path=url.pathname.replace(/^\/storage\/v1\/object\/(?:authenticated\/)?/,'')
  if(method==='POST'){stored.set(path,Buffer.from(init.body));return Response.json({Key:path})}
  const bytes=stored.get(path);return bytes?new Response(new Uint8Array(bytes),{status:200}):new Response(null,{status:404})
 }
 if(url.hostname!=='notaas.test')return realFetch(input,init)
 const headers=Object.fromEntries(Object.entries(init.headers||{}).map(([k,v])=>[k.toLowerCase(),v]))
 const body=init.body?JSON.parse(String(init.body)):undefined
 notaas.calls.push({method,path:url.pathname+url.search,headers,body})
 if(headers['x-api-key']!=='ntaas_chave_valida_123')return Response.json({error:'Invalid API key'},{status:401})
 const path=url.pathname.replace('/api/v1','')
 if(path==='/webhooks/endpoints'&&method==='POST'){const id='wh_'+notaas.endpoints.size;notaas.endpoints.set(id,body);return Response.json({id},{status:201})}
 if(path==='/nfe/emitir'&&url.searchParams.get('dryRun')==='true')return Response.json({dryRun:true,valid:true,tpAmb:2,certificateConfigured:false,readyToEmit:false,warnings:['Nenhum certificado A1 válido.']})
 if(path==='/nfe/emitir'){
  const key=headers['idempotency-key'],existing=[...notaas.invoices.values()].find(i=>i.key===key)
  if(existing)return Response.json({queued:true,invoiceId:existing.id,status:existing.status,idempotentReplay:true},{status:202})
  const next=notaas.nextEmit;notaas.nextEmit=null
 notaas.emitCount=(notaas.emitCount||0)+1
 if(notaas.failEmitAt===notaas.emitCount){notaas.failEmitAt=null;return Response.json({error:'Emitente sem certificado A1 válido'},{status:422})}
  if(next==='network'){const id=uuid();notaas.invoices.set(id,{id,key,status:'queued',body,view:{status:'queued'}});throw new TypeError('fetch failed')}
  const id=uuid();notaas.invoices.set(id,{id,key,status:'queued',body,view:{status:'queued'},correcoes:[]});return Response.json({queued:true,invoiceId:id,status:'queued'},{status:202})
 }
 const status=path.match(/^\/nfe\/invoices\/([0-9a-f-]{36})\/status$/)
 if(status){const inv=notaas.invoices.get(status[1]);return inv?Response.json({invoiceId:inv.id,...inv.view}):Response.json({error:'not found'},{status:404})}
 const correcao=path.match(/^\/nfe\/invoices\/([0-9a-f-]{36})\/correcao$/)
 if(correcao){const inv=notaas.invoices.get(correcao[1]);if(!inv||inv.status!=='issued')return Response.json({error:'Nota não autorizada'},{status:409})
  inv.correcoes.push(body.correcao);return Response.json({success:true,protocolo:'1352600000'+inv.correcoes.length,sequencial:inv.correcoes.length})}
 const file=path.match(/^\/nfe\/invoices\/([0-9a-f-]{36})\/(xml|danfe)$/)
 if(file){const inv=notaas.invoices.get(file[1]);if(!inv||!['issued','cancelled'].includes(inv.status))return new Response('',{status:409})
  const type=url.searchParams.get('type')
  return new Response(file[2]==='danfe'?`%PDF-1.4 DANFE ${inv.status} ${inv.id} `.padEnd(400,'.'):`<?xml version="1.0"?><nfeProc tipo="${type||'nfe'}" seq="${url.searchParams.get('seq')||''}"><nNF>${inv.numero}</nNF></nfeProc>`,{status:200})}
 if(path==='/nfe/cancelar'){const inv=notaas.invoices.get(body.invoiceId);if(!inv||inv.status!=='issued')return Response.json({error:'Nota não autorizada'},{status:409})
  inv.cancelPedido=body;return Response.json({queued:true,status:'cancelling'},{status:202})}
 if(path==='/nfe/inutilizar'){notaas.inutilizacoes=(notaas.inutilizacoes||[]);notaas.inutilizacoes.push(body)
  if(notaas.nextInut==='network'){notaas.nextInut=null;throw new TypeError('fetch failed')}
  const repeated=notaas.inutilizacoes.filter(i=>i.nNFIni===body.nNFIni).length>1
  return Response.json({inutilized:true,status:'inutilized',idInut:'ID26'+body.nNFIni,cStat:repeated?563:102,xMotivo:repeated?'Rejeição: já inutilizada':'Inutilização de número homologado',nProt:'126260000777',xml:'<procInutNFe><nProt>126260000777</nProt></procInutNFe>'})}
 if(path==='/recebidas'&&method==='GET'){
  if(notaas.nextRecebidas==='network'){notaas.nextRecebidas=null;throw new TypeError('fetch failed')}
  const all=notaas.recebidas||[],start=url.searchParams.get('cursor')?Number(url.searchParams.get('cursor').slice(1)):0,limit=2
  const view=all.slice(start,start+limit).map(r=>({...r.item,nivelDetalhe:r.ciencia?'completo':'resumo',eventos:r.eventos}))
  return Response.json({items:view,nextCursor:start+limit<all.length?'c'+(start+limit):null})
 }
 const received=path.match(/^\/recebidas\/(nfe)\/(\d{44})\/(xml|eventos)$/)
 if(received){const r=(notaas.recebidas||[]).find(x=>x.item.chaveAcesso===received[2]);if(!r)return Response.json({error:'not found'},{status:404})
  if(received[3]==='xml')return r.ciencia?new Response(r.xml,{status:200}):Response.json({error:'Apenas resumo'},{status:409})
  if(notaas.nextEvento==='network'){notaas.nextEvento=null;throw new TypeError('fetch failed')}
  const repeated=r.eventos.some(e=>e.tpEvento===body.tpEvento)
  if(body.tpEvento==='210240'&&!(body.detEvento?.xJust?.length>=15))return Response.json({error:'xJust obrigatório'},{status:400})
  if(!repeated)r.eventos.push({tpEvento:body.tpEvento});if(['210210','210200'].includes(body.tpEvento))r.ciencia=true
  return Response.json({success:true,cStat:repeated?'573':'135',xMotivo:repeated?'Duplicidade de evento':'Evento registrado e vinculado a NF-e',nProt:'1262600099'+body.tpEvento.slice(-2)})}
 return Response.json({error:'rota desconhecida'},{status:404})
}
const issue=(id,numero,modelo=55)=>{const inv=notaas.invoices.get(id);inv.status='issued';inv.numero=numero;inv.view={status:'issued',chaveAcesso:CHAVE(numero,modelo),protocolo:'12626000000'+numero,codigoStatus:'100',motivo:'Autorizado o uso da NF-e',tpAmb:2}}
const reject=(id)=>{const inv=notaas.invoices.get(id);inv.status='error';inv.view={status:'error',codigoStatus:'778',motivo:'Rejeição: Informado NCM inexistente',tpAmb:2}}

// ---------------- código do ERP carregado sobre o Postgres em memória
class LocalPool{constructor(config){assert.equal(new URL(config.connectionString).hostname,'127.0.0.1')}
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

async function main(){
 await restoreCatalog()
 await db.exec("CREATE SCHEMA IF NOT EXISTS storage;CREATE TABLE IF NOT EXISTS storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);CREATE TABLE IF NOT EXISTS storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text,owner uuid,metadata jsonb);ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY")
 // Migração nova por cima do catálogo enquanto ela não chega à produção (arquivos oficiais de NF-e e NFC-e).
 const fn=await one(`SELECT pg_get_functiondef('erp.registrar_documento_oficial'::regproc) AS d`)
 if(!fn.d.includes("'nfe'"))await db.exec(readFileSync('supabase/migrations/20261212110000_erp_nfe_documentos_oficiais.sql','utf8'))
 if(!(await one(`SELECT to_regclass('erp.notas_recebidas') AS t`)).t)await db.exec(readFileSync('supabase/migrations/20261212150000_erp_notas_recebidas.sql','utf8'))
 if(!(await one(`SELECT to_regclass('erp.regras_fiscais') AS t`)).t)await db.exec(readFileSync('supabase/migrations/20261212140000_erp_regras_fiscais.sql','utf8'))
 await db.exec(`BEGIN;
  INSERT INTO shared.empresas(id,name,slug) VALUES(1,'Empresa fictícia','nfe-a'),(2,'Outra empresa','nfe-b');
  INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(1,'dono@example.invalid','Dono','local_dono');
  INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,1,'owner','active','administrador'),(2,1,'owner','active','administrador');
  INSERT INTO erp.entidades(id,empresa_id,nome,documento,tipo_pessoa,eh_cliente,ativo,email,indicador_inscricao_estadual,inscricao_estadual) VALUES
   (101,1,'Loja Cliente Ltda','11222333000181','juridica',true,true,'cliente@example.invalid','contribuinte','0321418140'),
   (102,1,'Cliente Sem Endereço','22333444000181','juridica',true,true,null,null,null),(201,2,'Cliente B','11222333000181','juridica',true,true,null,null,null);
  INSERT INTO erp.entidades_enderecos(empresa_id,entidade_id,identificacao,logradouro,numero,bairro,cidade,uf,cep,codigo_municipio,ativo,finalidades,principais) VALUES(1,101,'Sede','Rua A','10','Centro','Recife','PE','50010000','2611606',true,ARRAY['comercial'],ARRAY['comercial']);
  INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,ativo,ncm,origem,cfop,csosn) VALUES(301,1,'Cadeira','CAD-1','UN',250,true,'94017100','0','5102','102'),(302,1,'Mesa sem NCM','MES-1','UN',500,true,null,'0',null,null);
  COMMIT;`)
 const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext')
 const settings=load('@/products/erp/server/fiscal/settings')
 const credenciais=load('@/products/erp/server/fiscal/credenciais')
 const repo=load('@/products/erp/server/fiscal/nfe/productInvoiceRepository')
 const webhooks=load('@/products/erp/server/fiscal/webhooks')
 const returns=load('@/products/erp/server/fiscal/nfse/providerReturns')
 const inut=load('@/products/erp/server/fiscal/nfe/numberDisableRepository')
 const salesRepo=load('@/products/erp/server/vendas/salesRepository')
 const rulesRepo=load('@/products/erp/server/fiscal/nfe/fiscalRulesRepository')
 const receivedRepo=load('@/products/erp/server/fiscal/nfe/receivedInvoicesRepository')
 const docsRepo=load('@/products/erp/server/fiscal/fiscalDocumentsRepository')
 const batchRepo=load('@/products/erp/server/fiscal/nfe/productInvoiceBatch')
 const as=(fn,user=1,company=1)=>runWithErpDatabaseContext({tenantId:company,userId:user,timeZone:'America/Recife'},fn)
 const fiscal={cnpj:'11444777000161',razao_social:'Empresa Fictícia Ltda',inscricao_municipal:'12345',regime_tributario:'simples_nacional',endereco_logradouro:'Av. B',endereco_numero:'1',
  endereco_bairro:'Centro',endereco_codigo_municipio:'2607901',endereco_municipio:'Jaboatão dos Guararapes',endereco_uf:'PE',endereco_cep:'54000000',serie_dps:'1',aliquota_iss_padrao:5,
  inscricao_estadual:'0123456789',serie_nfe:2,natureza_operacao_padrao:''}
 let saleSeq=0
 const sale=async(cliente=101,itens=[[301,2,250]],company=1)=>{
  saleSeq++
  const total=itens.reduce((s,[,q,v])=>s+q*v,0)
  await db.query('BEGIN')
  const v=await one(`INSERT INTO erp.vendas(empresa_id,cliente_id,numero,data_venda,status,tipo_documento,subtotal,total,frete,modalidade_frete) VALUES($1,$2,$3,current_date,'rascunho','venda',$4,$4,0,'sem_frete') RETURNING id`,[company,cliente,'V-'+saleSeq,total])
  for(const [produto,q,valor] of itens)await db.query(`INSERT INTO erp.vendas_itens(empresa_id,venda_id,produto_id,descricao,quantidade,valor_unitario,desconto,total) VALUES($1,$2,$3,$7,$4,$5,0,$6)`,[company,v.id,produto,q,valor,q*valor,'Item '+produto])
  // Venda a prazo: uma parcela em 30 dias (a NF-e leva a duplicata na cobrança).
  await db.query(`INSERT INTO erp.vendas_recebimentos_previstos(empresa_id,venda_id,numero_parcela,data_vencimento,valor) VALUES($1,$2,1,current_date+30,$3)`,[company,v.id,total])
  await db.query(`UPDATE erp.vendas SET status='confirmada',confirmada_em=now() WHERE id=$1`,[v.id])
  await db.query('COMMIT')
  return Number(v.id)
 }
 const act=(note,acao,extra={})=>as(()=>repo.actOnProductInvoice(1,1,Number(note.id),{acao,chave_operacao:randomBytes(8).toString('hex'),versao:Number(note.versao),...extra}))
 const create=(venda_id,modelo=55)=>as(()=>repo.createProductInvoice(1,1,{venda_id,modelo},randomBytes(8).toString('hex')))
 const sign=(secret,body)=>'sha256='+createHmac('sha256',secret).update(body).digest('hex')
 const secretOf=async()=>{const config=await one('SELECT id FROM erp.configuracoes_fiscais WHERE empresa_id=1');return (await as(()=>credenciais.providerCredential(null,1,config.id,'notaas'))).segredo}
 const post=async(event,data)=>{const body=JSON.stringify({event,deliveryId:randomBytes(6).toString('hex'),data});return webhooks.receiveFiscalWebhook({provedor:'notaas',empresa:1,headers:new Headers({'x-notaas-signature':sign(await secretOf(),body)}),body})}
 const docId=async(note)=>(await one('SELECT provedor_documento_id FROM erp.notas_fiscais WHERE id=$1',[note.id])).provedor_documento_id
 const fiscalStatus=async(id)=>(await one('SELECT fiscal_status FROM erp.vendas WHERE id=$1',[id])).fiscal_status

 const s1=await sale()
 await check('simulador: sem provedor real a prévia avisa e a NF-e não é criada',async()=>{
  await as(()=>settings.saveFiscalSettings(1,1,fiscal))
  const p=await as(()=>repo.previewProductInvoice(1,s1,55))
  assert.equal(p.pronta,false);assert.match(p.issues[0].mensagem,/provedor fiscal real/)
  await assert.rejects(create(s1),/provedor fiscal real/)
 })

 await check('configuração: chave da Notaas cadastra o aviso com os eventos de NF-e e NFC-e',async()=>{
  await as(()=>credenciais.saveProviderCredential(1,1,{provedor:'notaas',chave:'ntaas_chave_valida_123'}))
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'}))
  const events=notaas.endpoints.get('wh_0').events
  for(const e of ['nfe.issued','nfe.corrected','nfce.issued','nfse.issued'])assert(events.includes(e),e)
 })

 await check('prévia: itens com NCM, CFOP e CSOSN do cadastro; produto sem NCM e cliente sem endereço bloqueiam com mensagem clara',async()=>{
  const ok=await as(()=>repo.previewProductInvoice(1,s1,55))
  assert.equal(ok.pronta,true,JSON.stringify(ok.issues));assert.deepEqual([ok.itens[0].ncm,ok.itens[0].cfop,ok.itens[0].csosn,ok.totais.total],['94017100','5102','102',500])
  const s2=await sale(102,[[302,1,500]]);const bad=await as(()=>repo.previewProductInvoice(1,s2,55))
  assert.equal(bad.pronta,false);const text=bad.issues.map(i=>i.mensagem).join(' ')
  assert.match(text,/NCM/);assert.match(text,/endereço|IBGE|município/i)
 })

 let note,invoiceId
 await check('criar e emitir: rascunho com itens; um por venda; id da Notaas gravado; venda "processando"; série e emitente da configuração',async()=>{
  // NF-e simulada antiga (demonstração) na mesma venda: não aparece nem impede a nota real.
  await db.query(`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,venda_id,tipo,direcao,status,referencia_externa,provedor,ambiente,modelo_emissao,valor_total,numero,metadata)
   VALUES(1,101,$1,'nfe','saida','rascunho','demo-antiga','simulador_local','homologacao','nfe',500,'DEMO-1','{"simulado":true,"sem_validade_fiscal":true}')`,[s1])
  assert.equal((await as(()=>repo.previewProductInvoice(1,s1,55))).notas.length,0)
  note=(await create(s1)).record
  assert.deepEqual([note.tipo,note.status,note.provedor,note.ambiente],['nfe','rascunho','notaas','homologacao'])
  assert.equal(await fiscalStatus(s1),'pronta_emissao')
  await assert.rejects(create(s1),/já tem uma NF-e/)
  const items=(await db.query('SELECT ncm,cfop,csosn,quantidade FROM erp.notas_fiscais_itens WHERE nota_fiscal_id=$1',[note.id])).rows
  assert.deepEqual(items.map(i=>[i.ncm,i.cfop,i.csosn,Number(i.quantidade)]),[['94017100','5102','102',2]])
  note=(await act(note,'emitir')).record
  assert.equal(note.status,'aguardando_retorno');invoiceId=await docId(note);assert.match(invoiceId,/^[0-9a-f-]{36}$/)
  const sent=notaas.calls.findLast(c=>c.path==='/api/v1/nfe/emitir')
  assert.match(sent.headers['idempotency-key'],/^otto:nfe-/);assert.equal(sent.body.modelo,55);assert.equal(sent.body.serie,2)
  assert.equal(sent.body.dest.cnpj,'11222333000181');assert.equal(sent.body.items[0].ncm,'94017100')
  assert.equal(await fiscalStatus(s1),'processando')
 })

 await check('aviso nfe.issued assinado: autorizada com número, série, chave e protocolo; DANFE e XML guardados; venda "emitida"; aviso repetido não aplica',async()=>{
  issue(invoiceId,1234)
  const r=await post('nfe.issued',{invoiceId,...notaas.invoices.get(invoiceId).view})
  assert.equal(r.aplicado,true,JSON.stringify(r))
  note=(await as(()=>repo.getProductInvoice(1,Number(note.id)))).record
  assert.deepEqual([note.status,note.numero,note.serie,note.chave_acesso,note.protocolo],['emitida','1234','2',CHAVE(1234),'126260000001234'])
  assert.equal(await fiscalStatus(s1),'emitida')
  const danfe=await as(()=>repo.getProductInvoiceFile(1,Number(note.id),'danfe'));assert.equal(danfe.bytes.subarray(0,4).toString(),'%PDF')
  const xml=await as(()=>repo.getProductInvoiceFile(1,Number(note.id),'xml'));assert.match(Buffer.from(xml.bytes).toString(),/<nNF>1234<\/nNF>/)
  const frozen=await one('SELECT conteudo_bloqueado_em FROM erp.notas_fiscais WHERE id=$1',[note.id]);assert(frozen.conteudo_bloqueado_em)
  const body=JSON.stringify({event:'nfe.issued',deliveryId:'rep',data:{invoiceId}}),headers=new Headers({'x-notaas-signature':sign(await secretOf(),body)})
  await webhooks.receiveFiscalWebhook({provedor:'notaas',empresa:1,headers,body});assert.equal((await webhooks.receiveFiscalWebhook({provedor:'notaas',empresa:1,headers,body})).aplicado,false)
 })

 await check('carta de correção: texto curto recusado; registrada na hora com sequencial e protocolo; XML da carta guardado',async()=>{
  await assert.rejects(act(note,'corrigir',{correcao:'curto'}),/15 a 1.000/)
  note=(await act(note,'corrigir',{correcao:'Corrigir o complemento do endereço de entrega: sala 2'})).record
  assert.deepEqual(note.correcoes.map(c=>[c.sequencial,c.protocolo]),[[1,'13526000001']])
  const file=await as(()=>repo.getProductInvoiceFile(1,Number(note.id),'xml-correcao',1));assert.match(Buffer.from(file.bytes).toString(),/tipo="correcao" seq="1"/)
 })

 await check('cancelar: justificativa curta recusada; pedido fica pendente; consulta automática confirma; XML do cancelamento e DANFE cancelado guardados; venda "cancelada"',async()=>{
  await assert.rejects(act(note,'cancelar',{motivo:'curto'}),/15 caracteres/)
  note=(await act(note,'cancelar',{motivo:'Venda desfeita a pedido do cliente'})).record
  assert.deepEqual([note.status,note.cancelamento_pendente],['emitida',true])
  assert.deepEqual(notaas.invoices.get(invoiceId).cancelPedido,{invoiceId,motivo:'Venda desfeita a pedido do cliente'})
  await assert.rejects(act(note,'cancelar',{motivo:'Venda desfeita a pedido do cliente'}),/já está em andamento/)
  const inv=notaas.invoices.get(invoiceId);inv.status='cancelled';inv.view={...inv.view,status:'cancelled',cancelProt:'135260000099',cancelledAt:new Date().toISOString()}
  await db.exec('ALTER TABLE erp.notas_fiscais DISABLE TRIGGER set_atualizado_em')
  await db.query(`UPDATE erp.notas_fiscais SET atualizado_em=now()-interval '20 minutes' WHERE id=$1`,[note.id])
  await db.exec('ALTER TABLE erp.notas_fiscais ENABLE TRIGGER set_atualizado_em')
  const out=await as(()=>returns.consultPendingFiscalNotes(1,1))
  assert.deepEqual(out.resultados,[{nota_id:String(note.id),status:'cancelada'}])
  note=(await as(()=>repo.getProductInvoice(1,Number(note.id)))).record
  assert.deepEqual([note.status,note.numero,note.cancelamento_pendente],['cancelada','1234',false])
  assert.equal(await fiscalStatus(s1),'cancelada')
  const cancel=await as(()=>repo.getProductInvoiceFile(1,Number(note.id),'xml-cancelamento'));assert.match(Buffer.from(cancel.bytes).toString(),/tipo="cancel"/)
  const danfe=await as(()=>repo.getProductInvoiceFile(1,Number(note.id),'danfe'));assert.match(Buffer.from(danfe.bytes).toString(),/DANFE cancelled/)
 })

 await check('envio incerto: queda de rede deixa aguardando sem id; a consulta refaz com a mesma chave e acha a nota original',async()=>{
  const s=await sale();let n=(await create(s)).record
  notaas.nextEmit='network';n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,n.envio_incerto],['aguardando_retorno',true]);assert.equal(await docId(n),null)
  await assert.rejects(act(n,'emitir'),/ficou incerto|já foi enviada/)
  const before=notaas.invoices.size
  n=(await act(n,'consultar')).record
  assert.equal(notaas.invoices.size,before,'nenhuma nota nova no provedor');assert.equal(n.envio_incerto,false)
  issue(await docId(n),1235);n=(await act(n,'consultar')).record
  assert.deepEqual([n.status,n.numero],['emitida','1235'])
 })

 await check('rejeição da SEFAZ: falha com código e motivo; venda "falha"; corrigido o cadastro, reenvio ganha id novo e é autorizado',async()=>{
  const s=await sale();let n=(await create(s)).record
  n=(await act(n,'emitir')).record;const first=await docId(n)
  reject(first);n=(await act(n,'consultar')).record
  assert.equal(n.status,'falha');assert.equal(n.erro_codigo,'SEFAZ_778');assert.match(n.erro_mensagem,/NCM inexistente/)
  assert.equal(await fiscalStatus(s),'falha')
  await db.query(`UPDATE erp.produtos SET ncm='94036000' WHERE id=301`)
  n=(await act(n,'emitir')).record;const second=await docId(n)
  assert.equal(notaas.calls.findLast(c=>c.path==='/api/v1/nfe/emitir').body.items[0].ncm,'94036000','reenvio sai com o cadastro corrigido')
  assert.notEqual(second,first);issue(second,1236);n=(await act(n,'consultar')).record;assert.equal(n.status,'emitida')
 })

 await check('NFC-e: modelo 65 sem série nem cobrança; não aceita carta de correção; autorizada pelo aviso nfce.issued',async()=>{
  const s=await sale();let n=(await create(s,65)).record
  assert.equal(n.tipo,'nfce');n=(await act(n,'emitir')).record
  const sent=notaas.calls.findLast(c=>c.path==='/api/v1/nfe/emitir').body
  assert.equal(sent.modelo,65);assert.equal(sent.serie,undefined);assert.equal(sent.cobranca,undefined);assert.equal(sent.presencaComprador,1)
  const id=await docId(n);issue(id,77,65)
  assert.equal((await post('nfce.issued',{invoiceId:id,...notaas.invoices.get(id).view})).aplicado,true)
  n=(await as(()=>repo.getProductInvoice(1,Number(n.id)))).record;assert.deepEqual([n.status,n.numero],['emitida','77'])
  await assert.rejects(act(n,'corrigir',{correcao:'Corrigir o complemento do endereço'}),/NFC-e não aceita/)
 })

 await check('validar no provedor sem emitir e excluir rascunho; outra empresa não vê as notas',async()=>{
  const s=await sale(),before=notaas.invoices.size
  const v=await as(()=>repo.validateProductInvoiceAtProvider(1,s,55))
  assert.deepEqual([v.valida,v.certificado_configurado],[true,false]);assert.equal(notaas.invoices.size,before)
  await act((await create(s)).record,'excluir')
  assert.equal(await fiscalStatus(s),'nao_emitida')
  assert.equal((await as(()=>repo.listProductInvoices(2,{}),1,2)).total,0)
  assert((await as(()=>repo.listProductInvoices(1,{}))).total>=4)
 })

 await check('IBS/CBS: padrões da empresa gravados (CST vem da classificação), código fora da tabela recusado; Simples configurado já leva IBS/CBS na prévia',async()=>{
  await assert.rejects(as(()=>settings.saveFiscalSettings(1,1,{...fiscal,ibscbs_classificacao_padrao:'000999'})),/tabela oficial/)
  const saved=(await as(()=>settings.saveFiscalSettings(1,1,{...fiscal,ibscbs_classificacao_padrao:'000001',codigo_atividade_simples_padrao:'01',aliquota_ibs_simples:0.05,aliquota_cbs_simples:2.1}))).record
  assert.deepEqual([saved.ibscbs_cst_padrao,saved.ibscbs_classificacao_padrao,saved.codigo_atividade_simples_padrao,saved.aliquota_cbs_simples,saved.aliquota_cbs],['000','000001','01',2.1,null])
  const s=await sale(),preview=await as(()=>repo.previewProductInvoice(1,s,55))
  assert.equal(preview.pronta,true,JSON.stringify(preview.issues))
  assert.equal(preview.itens[0].atividade_simples,'01')
  assert.deepEqual(preview.itens[0].ibscbs,{cst:'000',cClassTrib:'000001',aliquotaIbsEstadual:0.1,aliquotaIbsMunicipal:0,aliquotaCbs:0.9,tributacaoSimples:{aliquotaIbsSimples:0.05,aliquotaCbsSimples:2.1}})
  await as(()=>settings.saveFiscalSettings(1,1,fiscal))
  assert.equal((await as(()=>settings.getFiscalSettings(1))).record.ibscbs_classificacao_padrao,null)
 })

 await check('devolução de venda: NF-e de entrada (finalidade 4) cita a nota da venda e o item; CFOP 1202; sem pagamento; não muda a situação fiscal da venda',async()=>{
  const s=await sale(101,[[301,3,250]]);let n=(await create(s)).record;n=(await act(n,'emitir')).record
  const id=await docId(n);issue(id,3001);await post('nfe.issued',{invoiceId:id,...notaas.invoices.get(id).view})
  const item=await one('SELECT id FROM erp.vendas_itens WHERE venda_id=$1',[s])
  const dev=await one(`INSERT INTO erp.devolucoes(empresa_id,venda_id,cliente_id,numero,data_devolucao,motivo,tratamento,valor_total,chave_idempotencia) VALUES(1,$1,101,'DEV-1',current_date,'Produto com defeito','abater',250,'dev-1') RETURNING id`,[s])
  await db.query('INSERT INTO erp.devolucoes_itens(empresa_id,devolucao_id,venda_item_id,quantidade,valor) VALUES(1,$1,$2,1,250)',[dev.id,item.id])
  const origem={tipo:'devolucao_venda',devolucao_id:Number(dev.id)}
  const preview=await as(()=>repo.previewReturnInvoice(1,origem))
  assert.equal(preview.pronta,true,JSON.stringify(preview.issues));assert.deepEqual(preview.referencias,[CHAVE(3001)])
  assert.deepEqual([preview.tipo_operacao,preview.itens[0].cfop,preview.itens[0].quantidade,preview.itens[0].nfe_referenciada],[0,'1202',1,{chaveAcesso:CHAVE(3001),nItem:1}])
  let r=(await as(()=>repo.createReturnInvoice(1,1,{origem},randomBytes(8).toString('hex')))).record
  assert.deepEqual([r.finalidade,r.status,r.venda_id],['devolucao','rascunho',String(s)])
  await assert.rejects(as(()=>repo.createReturnInvoice(1,1,{origem},randomBytes(8).toString('hex'))),/já tem uma NF-e/)
  r=(await act(r,'emitir')).record
  const sent=notaas.calls.findLast(c=>c.path==='/api/v1/nfe/emitir').body
  assert.deepEqual([sent.finalidade,sent.tipoOperacao,sent.nfesReferenciadas,sent.pagamentos,sent.naturezaOperacao],[4,0,[CHAVE(3001)],[{tipoPagamento:'90',valor:0}],'Devolução de venda'])
  assert.equal('cobranca' in sent,false);assert.match(sent.infCpl,/DEV-1, referente à nota/)
  const rid=await docId(r);issue(rid,3002);await post('nfe.issued',{invoiceId:rid,...notaas.invoices.get(rid).view})
  assert.equal((await as(()=>repo.getProductInvoice(1,Number(r.id)))).record.status,'emitida')
  assert.equal(await fiscalStatus(s),'emitida','a nota de devolução não troca a situação fiscal da venda')
  assert.equal((await as(()=>repo.previewProductInvoice(1,s,55))).notas.length,1,'a prévia da venda só lista a nota da venda')
  // Venda sem nota autorizada: a devolução não tem o que citar.
  const s2=await sale(),item2=await one('SELECT id FROM erp.vendas_itens WHERE venda_id=$1',[s2])
  const dev2=await one(`INSERT INTO erp.devolucoes(empresa_id,venda_id,cliente_id,numero,data_devolucao,motivo,tratamento,valor_total,chave_idempotencia) VALUES(1,$1,101,'DEV-2',current_date,'Arrependimento','abater',250,'dev-2') RETURNING id`,[s2])
  await db.query('INSERT INTO erp.devolucoes_itens(empresa_id,devolucao_id,venda_item_id,quantidade,valor) VALUES(1,$1,$2,1,250)',[dev2.id,item2.id])
  const none=await as(()=>repo.previewReturnInvoice(1,{tipo:'devolucao_venda',devolucao_id:Number(dev2.id)}))
  assert.equal(none.pronta,false);assert.match(none.issues.map(i=>i.mensagem).join(' '),/não tem NF-e ou NFC-e autorizada/)
 })

 await check('devolução de compra: NF-e de saída para o fornecedor cita a nota dele (item da nota original); CFOP 5202; exige a devolução registrada',async()=>{
  const c=await one(`INSERT INTO erp.compras(empresa_id,fornecedor_id,numero,data_compra,status,subtotal,total,metadata) VALUES(1,101,'C-9',current_date,'rascunho',500,500,'{}') RETURNING id`)
  const ci=await one(`INSERT INTO erp.compras_itens(empresa_id,compra_id,produto_id,descricao,quantidade,valor_unitario,total) VALUES(1,$1,301,'Cadeira',2,250,500) RETURNING id`,[c.id])
  const chave='26261299888777000166550010000004561000004567'
  const entry=await one(`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,compra_id,tipo,direcao,status,chave_acesso,valor_total,numero,serie) VALUES(1,101,$1,'nfe','entrada','rascunho',$2,500,'456','1') RETURNING id`,[c.id,chave])
  await db.query(`INSERT INTO erp.notas_fiscais_itens(empresa_id,nota_fiscal_id,compra_item_id,produto_id,tipo_item,descricao,quantidade,valor_unitario,valor_total,numero_item) VALUES(1,$1,$2,301,'produto','Cadeira',2,250,500,3)`,[entry.id,ci.id])
  await db.query(`UPDATE erp.notas_fiscais SET status='emitida' WHERE id=$1`,[entry.id])
  const origem={tipo:'devolucao_compra',compra_id:Number(c.id)}
  await assert.rejects(as(()=>repo.previewReturnInvoice(1,origem)),/Registre a devolução/)
  await db.query(`UPDATE erp.compras SET metadata=metadata||'{"devolucao_fornecedor":{"motivo":"Avaria"}}' WHERE id=$1`,[c.id])
  const preview=await as(()=>repo.previewReturnInvoice(1,origem))
  assert.equal(preview.pronta,true,JSON.stringify(preview.issues))
  assert.deepEqual([preview.tipo_operacao,preview.itens[0].cfop,preview.itens[0].nfe_referenciada,preview.destinatario],[1,'5202',{chaveAcesso:chave,nItem:3},'Loja Cliente Ltda'])
  assert.ok(preview.issues.some(i=>/CSOSN/.test(i.mensagem)&&i.gravidade==='aviso'))
  const r=(await as(()=>repo.createReturnInvoice(1,1,{origem},randomBytes(8).toString('hex')))).record
  assert.deepEqual([r.finalidade,r.compra_id,r.venda_id],['devolucao',String(c.id),null])
  assert.equal(String((await one('SELECT compra_item_id FROM erp.notas_fiscais_itens WHERE nota_fiscal_id=$1',[r.id])).compra_item_id),String(ci.id))
 })

 await check('inutilização: faixa recusada se tem nota emitida; homologada guarda protocolo e XML; sem resposta fica incerta e o repetir conclui (563)',async()=>{
  const ask=(dados,key=randomUUID())=>as(()=>inut.disableNumbers(1,1,dados,key))
  await assert.rejects(ask({modelo:55,numero_inicial:3000,numero_final:3001,justificativa:'Falha no sistema antes da autorização'}),/3001 dessa faixa já é de uma nota/)
  await assert.rejects(ask({modelo:55,numero_inicial:10,numero_final:5,justificativa:'Falha no sistema antes da autorização'}),/menor que o inicial/)
  await assert.rejects(ask({modelo:55,numero_inicial:10,justificativa:'curta'}),/15 caracteres/)
  const done=(await ask({modelo:55,numero_inicial:50,numero_final:52,justificativa:'Números pulados por falha no sistema'})).record
  assert.deepEqual([done.status,done.protocolo,done.codigo_status,done.serie,done.tem_xml],['concluida','126260000777','102',2,true])
  assert.deepEqual(notaas.inutilizacoes.at(-1),{nNFIni:50,nNFFin:52,justificativa:'Números pulados por falha no sistema',modelo:55,serie:2})
  assert.match((await as(()=>inut.getNumberDisableXml(1,Number(done.id)))).xml,/procInutNFe/)
  await assert.rejects(ask({modelo:55,numero_inicial:51,justificativa:'Números pulados por falha no sistema'}),/já foi inutilizada/)
  notaas.nextInut='network';const key=randomUUID()
  const uncertain=(await ask({modelo:65,numero_inicial:70,justificativa:'Números pulados por falha no sistema'},key)).record
  assert.equal(uncertain.status,'incerta')
  await db.query(`UPDATE erp.inutilizacoes_nfe SET atualizado_em=now()-interval '2 minutes' WHERE id=$1`,[uncertain.id])
  const retried=(await ask({modelo:65,numero_inicial:70,justificativa:'Números pulados por falha no sistema'},key)).record
  assert.deepEqual([retried.id,retried.status,retried.codigo_status,retried.tentativas],[uncertain.id,'concluida','563',2])
  assert.equal((await as(()=>inut.listNumberDisables(1))).items.length,2)
 })

 await check('cancelar venda com rascunho de NF-e: o rascunho não bloqueia e some junto; nota enviada continua bloqueando',async()=>{
  const s=await sale(),draft=(await create(s)).record
  const v=await one('SELECT versao FROM erp.vendas WHERE id=$1',[s])
  await as(()=>salesRepo.cancelErpSale({tenantId:1,actorId:1,id:s,expectedVersion:Number(v.versao),reason:'Cliente desistiu'}))
  assert.equal((await one('SELECT status FROM erp.vendas WHERE id=$1',[s])).status,'cancelada')
  assert((await one('SELECT excluido_em FROM erp.notas_fiscais WHERE id=$1',[draft.id])).excluido_em)
  const s2=await sale();await act((await create(s2)).record,'emitir')
  const v2=await one('SELECT versao FROM erp.vendas WHERE id=$1',[s2])
  await assert.rejects(as(()=>salesRepo.cancelErpSale({tenantId:1,actorId:1,id:s2,expectedVersion:Number(v2.versao),reason:'Cliente desistiu'})),/nota/i)
 })

 await check('regras fiscais: regra gravada muda CFOP, CSOSN, PIS/COFINS e natureza na prévia; a do produto vence a do NCM; versão conferida; excluída sai da nota',async()=>{
  await assert.rejects(as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Sem MVA',st_aliquota:18})),/MVA/)
  await assert.rejects(as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Produto de outra empresa',produto_id:999999})),/Produto da regra/)
  const ncm=(await as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Móveis',ncm_prefixo:'940',cfop:'5101',csosn:'101',cst_pis:'49',cst_cofins:'49',natureza_operacao:'Venda de produção própria'}))).record
  const s=await sale()
  let preview=await as(()=>repo.previewProductInvoice(1,s,55))
  assert.equal(preview.pronta,true,JSON.stringify(preview.issues))
  assert.deepEqual([preview.itens[0].cfop,preview.itens[0].csosn,preview.itens[0].regra,preview.natureza_operacao],['5101','101','Móveis','Venda de produção própria'])
  const product=(await as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Só a cadeira',produto_id:301,cfop:'5102',csosn:'500'}))).record
  preview=await as(()=>repo.previewProductInvoice(1,s,55))
  assert.deepEqual([preview.itens[0].cfop,preview.itens[0].csosn,preview.itens[0].regra],['5102','500','Só a cadeira'])
  await assert.rejects(as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Só a cadeira',produto_id:301},Number(product.id),99)),/mudou/)
  const updated=(await as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Só a cadeira',produto_id:301,cfop:'5102',csosn:'102',ativo:false},Number(product.id),Number(product.versao)))).record
  assert.equal(updated.versao,Number(product.versao)+1)
  const listed=await as(()=>rulesRepo.listFiscalRules(1))
  assert.equal(listed.records.length,2);assert.ok(listed.modelos.length>=5);assert.equal(listed.records.find(rule=>rule.id===product.id).produto_nome,'Cadeira')
  assert.equal((await as(()=>repo.previewProductInvoice(1,s,55))).itens[0].regra,'Móveis')
  await as(()=>rulesRepo.deleteFiscalRule(1,1,Number(ncm.id)));await as(()=>rulesRepo.deleteFiscalRule(1,1,Number(product.id)))
  preview=await as(()=>repo.previewProductInvoice(1,s,55))
  assert.deepEqual([preview.itens[0].cfop,preview.itens[0].regra],['5102',null])
  assert.equal((await as(()=>rulesRepo.listFiscalRules(2),1,2)).records.length,0)
 })

 await check('notas recebidas: sincroniza em páginas pelo cursor sem duplicar; ciência libera o XML; importa como compra uma vez; desconhecida não importa; sem resposta fica incerta e o repetir registra',async()=>{
  const key=(n)=>'26'+'2612'+'33000167000101'+'55'+'001'+String(n).padStart(9,'0')+'1'+'87654321'+'0'
  const xml=(k,n)=>`<nfeProc><NFe><infNFe Id="NFe${k}"><ide><nNF>${n}</nNF><serie>1</serie><tpAmb>2</tpAmb><dhEmi>2026-12-10T09:00:00-03:00</dhEmi></ide><emit><CNPJ>33000167000101</CNPJ><xNome>Fornecedor Teste SA</xNome><enderEmit><xMun>Recife</xMun></enderEmit></emit><dest><CNPJ>11444777000161</CNPJ><xNome>Empresa Fictícia Ltda</xNome></dest><det nItem="1"><prod><cProd>F-1</cProd><xProd>Parafuso</xProd><NCM>73181500</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10</qCom><vUnCom>12</vUnCom><vProd>120</vProd><vDesc>0</vDesc></prod><imposto><ICMS><ICMSSN102><CSOSN>102</CSOSN></ICMSSN102></ICMS></imposto></det><total><ICMSTot><vProd>120</vProd><vNF>120</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat><nProt>1</nProt><chNFe>${k}</chNFe></infProt></protNFe></nfeProc>`
  const item=(n,valor)=>({item:{tipo:'nfe',chaveAcesso:key(n),papelEmpresa:'destinatario',emitente:{documento:'33.000.167/0001-01',nome:'Fornecedor Teste SA'},serie:'1',numero:String(n),dhEmissao:'2026-12-10T09:00:00-03:00',valorTotal:valor,nsu:String(n),nfe:{tipoOperacao:'1',finalidade:'1'}},eventos:[],xml:xml(key(n),n)})
  notaas.recebidas=[item(501,120),item(502,80),item(503,45)]
  notaas.recebidas[2].eventos.push({tpEvento:'110111'})
  let sync=await as(()=>receivedRepo.syncReceivedInvoices(1,1))
  assert.deepEqual([sync.lidas,sync.paginas,sync.mensagem],[3,2,null])
  sync=await as(()=>receivedRepo.syncReceivedInvoices(1,1))
  assert.equal(sync.lidas,1) // relê só a última página guardada
  let list=await as(()=>receivedRepo.listReceivedInvoices(1))
  assert.equal(list.total,3);assert.ok(list.sincronizacao.sincronizada_em)
  const byNumber=Object.fromEntries(list.records.map(r=>[r.numero,r]))
  assert.deepEqual([byNumber['501'].emitente_documento,byNumber['501'].valor_total,byNumber['501'].nivel_detalhe,byNumber['503'].situacao],['33000167000101',120,'resumo','cancelada'])
  assert.equal((await as(()=>receivedRepo.listReceivedInvoices(1,{situacao:'pendentes'}))).total,2)
  const id=(n)=>Number(byNumber[n].id)
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'importar'})),/resumo/)
  const ciencia=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'manifestar',evento:'ciencia'}))
  assert.deepEqual([ciencia.record.manifestacao,ciencia.record.manifestacao_status,ciencia.record.manifestacao_protocolo],['ciencia','registrada','126260009910'])
  const imported=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'importar'}))
  assert.ok(imported.compra?.id);assert.equal(imported.record.nivel_detalhe,'completo')
  const purchase=await one('SELECT total,fornecedor_id FROM erp.compras WHERE id=$1',[imported.compra.id])
  assert.equal(Number(purchase.total),120)
  const again=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'importar'}))
  assert.equal(again.reaproveitada,true);assert.equal(again.compra.id,imported.compra.id)
  await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'manifestar',evento:'confirmada'}))
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'manifestar',evento:'desconhecida'})),/conclusiva/)
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('502'),{acao:'manifestar',evento:'nao_realizada',justificativa:'curta'})),/15 caracteres/)
  notaas.nextEvento='network'
  const uncertain=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('502'),{acao:'manifestar',evento:'desconhecida'}))
  assert.equal(uncertain.resultado,'incerta')
  const retried=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('502'),{acao:'manifestar',evento:'desconhecida'}))
  assert.equal(retried.record.manifestacao_status,'registrada')
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('502'),{acao:'importar'})),/negada/)
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('503'),{acao:'manifestar',evento:'confirmada'})),/cancelada/)
  // A sincronização seguinte não apaga a manifestação local nem duplica.
  await as(()=>receivedRepo.syncReceivedInvoices(1,1))
  list=await as(()=>receivedRepo.listReceivedInvoices(1))
  assert.equal(list.total,3);assert.equal(list.records.find(r=>r.numero==='501').manifestacao,'confirmada')
  assert.equal((await as(()=>receivedRepo.listReceivedInvoices(2),1,2)).total,0)
 })

 await check('todas as notas: lista única com filtros e resumo; NF-e em lote sem duplicar; e-mail com DANFE e XML; pacote do contador com XML e planilha',async()=>{
  const all=await as(()=>docsRepo.listFiscalDocuments(1,{}))
  assert.ok(all.total>0);assert.ok(all.records.some(r=>r.tipo==='nfe'&&r.direcao==='saida'));assert.ok(all.summary.emitidas>=1)
  const onlyEntradas=await as(()=>docsRepo.listFiscalDocuments(1,{direcao:'entrada'}))
  assert.ok(onlyEntradas.records.every(r=>r.direcao==='entrada'))
  assert.equal((await as(()=>docsRepo.listFiscalDocuments(2,{}),1,2)).records.some(r=>r.contraparte==='Loja Cliente Ltda'),false)
  // Lote: duas vendas novas elegíveis; repetir com a mesma chave não cria nem envia de novo.
  const a=await sale(),b=await sale()
  const eligible=(await as(()=>batchRepo.listBatchEligibleSales(1))).records.map(r=>Number(r.id))
  assert.ok(eligible.includes(a)&&eligible.includes(b))
  const key=randomUUID(),sent=notaas.calls.filter(c=>c.path.endsWith('/nfe/emitir')).length
  const out=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:key,venda_ids:[a,b,999999]}))
  assert.deepEqual([out.resumo.aguardando,out.resumo.falhas],[2,1],JSON.stringify(out))
  assert.equal(notaas.calls.filter(c=>c.path.endsWith('/nfe/emitir')).length,sent+2)
  const again=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:key,venda_ids:[a,b]}))
  assert.equal(notaas.calls.filter(c=>c.path.endsWith('/nfe/emitir')).length,sent+2);assert.equal(again.resumo.falhas,0)
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais WHERE venda_id=ANY($1) AND excluido_em IS NULL`,[[a,b]])).n,2)
  assert.ok(!(await as(()=>batchRepo.listBatchEligibleSales(1))).records.some(r=>Number(r.id)===a))
  await assert.rejects(as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:randomUUID(),venda_ids:[a,a]})),/repetida/)
  // E-mail: nota emitida com DANFE e XML guardados vai como MIME com dois anexos.
  const issued=await one(`SELECT id FROM erp.notas_fiscais WHERE empresa_id=1 AND tipo='nfe' AND status='emitida' AND direcao='saida' AND finalidade='normal' ORDER BY id LIMIT 1`)
  let mail=null
  const ses={region:'us-east-1',accessKeyId:'AKIATEST',secretAccessKey:'segredo',endpoint:'https://ses.test'}
  const fakeSend=async(url,init)=>{mail={url:String(url),body:JSON.parse(init.body),auth:init.headers.authorization};return Response.json({MessageId:'msg-1'})}
  await assert.rejects(as(()=>docsRepo.emailFiscalDocument(1,1,Number(issued.id),{},{send:fakeSend,ses:null,from:'notas@empresa.test'})),/não foi ligado/)
  const sentMail=await as(()=>docsRepo.emailFiscalDocument(1,1,Number(issued.id),{para:'cliente@example.invalid'},{send:fakeSend,ses,from:'notas@empresa.test'}))
  assert.equal(sentMail.para,'cliente@example.invalid');assert.equal(sentMail.anexos.length,2);assert.equal(sentMail.id_mensagem,'msg-1')
  const raw=Buffer.from(mail.body.Content.Raw.Data,'base64').toString()
  assert.match(raw,/To: cliente@example\.invalid/);assert.match(raw,/application\/pdf/);assert.match(raw,/application\/xml/);assert.match(mail.auth,/^AWS4-HMAC-SHA256 Credential=AKIATEST/)
  const draft=await one(`SELECT id FROM erp.notas_fiscais WHERE empresa_id=1 AND status<>'emitida' AND status<>'cancelada' AND tipo='nfe' AND excluido_em IS NULL LIMIT 1`)
  if(draft)await assert.rejects(as(()=>docsRepo.emailFiscalDocument(1,1,Number(draft.id),{para:'x@example.invalid'},{send:fakeSend,ses,from:'n@e.test'})),/emitidas/)
  // Pacote do contador do mês atual: XML oficiais das notas emitidas/canceladas, inutilizações e notas.csv.
  const {unzipSync,strFromU8}=await import('fflate')
  const month=(await one(`SELECT to_char(now() AT TIME ZONE 'America/Recife','YYYY-MM') AS m`)).m
  const pack=await as(()=>docsRepo.buildAccountantPackage(1,month))
  const zip=unzipSync(new Uint8Array(pack.bytes)),names=Object.keys(zip)
  assert.ok(names.includes('notas.csv')&&names.includes('LEIA-ME.txt'));assert.ok(names.some(n=>/^nfe-saida\/.*\.xml$/.test(n)),names.join(','))
  assert.ok(names.some(n=>n.startsWith('inutilizacoes/')),names.join(','))
  const csv=strFromU8(zip['notas.csv'])
  assert.equal(zip['notas.csv'][0],0xef);assert.match(csv,/^\uFEFF?tipo;direcao;finalidade/);assert.match(csv,/;\d{4}-\d{2}-\d{2};/);assert.equal(csv.trim().split('\r\n').length-1,pack.quantidade)
  await assert.rejects(as(()=>docsRepo.buildAccountantPackage(1,'2026-13')),/Mês inválido/)
 })

 await check('lote com falha no meio: a venda recusada pelo provedor vira falha com motivo e as outras seguem; repetir só tenta a que falhou; pacote do contador com NFS-e real e notas de compra',async()=>{
  const a=await sale(),b=await sale(),c=await sale(),key=randomUUID()
  notaas.failEmitAt=(notaas.emitCount||0)+2
  const out=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:key,venda_ids:[a,b,c]}))
  const by=Object.fromEntries(out.resultados.map(r=>[Number(r.venda_id),r]))
  assert.deepEqual([by[a].status,by[b].status,by[c].status],['aguardando','falha','aguardando'],JSON.stringify(out))
  assert.ok(by[b].mensagem&&by[b].mensagem.length>3,'falha com motivo');assert.deepEqual([out.resumo.aguardando,out.resumo.falhas],[2,1])
  const sent=notaas.calls.filter(x=>x.path.endsWith('/nfe/emitir')).length
  const again=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:key,venda_ids:[a,b,c]}))
  const by2=Object.fromEntries(again.resultados.map(r=>[Number(r.venda_id),r]))
  assert.equal(by2[b].status,'aguardando',JSON.stringify(again));assert.equal(notaas.calls.filter(x=>x.path.endsWith('/nfe/emitir')).length,sent+1,'só a que falhou foi reenviada')
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais WHERE venda_id=ANY($1) AND excluido_em IS NULL`,[[a,b,c]])).n,3,'uma nota por venda')
  // Lote novo: uma venda recusada é reenviada (a mesma nota); a que já está em andamento não ganha outra nota.
  const d=await sale();notaas.failEmitAt=(notaas.emitCount||0)+1
  const third=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:randomUUID(),venda_ids:[d]}));assert.equal(third.resultados[0].status,'falha')
  assert.ok((await as(()=>batchRepo.listBatchEligibleSales(1))).records.some(r=>Number(r.id)===d),'recusada volta para a lista do lote')
  const fourth=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:randomUUID(),venda_ids:[d,b]}))
  const by4=Object.fromEntries(fourth.resultados.map(r=>[Number(r.venda_id),r]))
  assert.equal(by4[d].status,'aguardando',JSON.stringify(fourth));assert.equal(by4[d].nota_id,third.resultados[0].nota_id,'reenvia a mesma nota')
  assert.equal(by4[b].status,'falha');assert.match(by4[b].mensagem,/já tem uma NF-e/)
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais WHERE venda_id=ANY($1) AND excluido_em IS NULL`,[[b,d]])).n,2)
  // NFS-e real emitida com XML guardado e uma nota de compra (entrada) entram no pacote do mês.
  const docs=load('@/products/erp/server/fiscal/documentosOficiais')
  const nfse=await one(`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,tipo,direcao,finalidade,provedor,ambiente,configuracao_fiscal_id,modelo_emissao,integracao_snapshot,emitente_snapshot,status,numero,serie,valor_total,emitida_em,natureza_operacao,destinatario_snapshot,provedor_documento_id,referencia_externa)
   SELECT 1,101,'nfse','saida','normal',c.provedor,c.ambiente,c.id,'nfse_nacional','{"numeracao":"provedor"}'::jsonb,'{"razao_social":"Empresa Teste"}'::jsonb,'emitida','9001','1',480,now(),'Prestação de serviço','{"nome":"Tomador Real Ltda"}'::jsonb,gen_random_uuid()::text,'teste-nfse-9001'
   FROM erp.configuracoes_fiscais c WHERE c.empresa_id=1 AND c.excluido_em IS NULL ORDER BY c.id DESC LIMIT 1 RETURNING id`)
  await as(()=>docs.storeOfficialFile({company:1,noteId:Number(nfse.id),finalidade:'xml_autorizado',nome:'NFSe-9001.xml',bytes:Buffer.from('<?xml version="1.0"?><NFSe><nNFSe>9001</nNFSe></NFSe>')}))
  const entrada=await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais WHERE empresa_id=1 AND direcao='entrada' AND status IN ('emitida','cancelada') AND excluido_em IS NULL
   AND COALESCE(emitida_em,autorizada_em,criado_em)>=date_trunc('month',now() AT TIME ZONE 'America/Sao_Paulo')`)
  const {unzipSync,strFromU8}=await import('fflate')
  const month=(await one(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS m`)).m
  const pack=await as(()=>docsRepo.buildAccountantPackage(1,month)),zip=unzipSync(new Uint8Array(pack.bytes)),names=Object.keys(zip),csv=strFromU8(zip['notas.csv'])
  assert.ok(names.includes('nfse-saida/NFSe-9001.xml'),names.join(','));assert.match(strFromU8(zip['nfse-saida/NFSe-9001.xml']),/9001/)
  assert.match(csv,/nfse;saida;normal;real;9001;1;emitida;\d{4}-\d{2}-\d{2};/);assert.ok(csv.includes((await one('SELECT nome FROM erp.entidades WHERE id=101')).nome),'contraparte na planilha');assert.match(csv,/;480,00\r\n/)
  if(entrada.n>0)assert.match(csv,/\r\nnfe;entrada;/,'nota de compra na planilha')
  else{const compra=await one(`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,tipo,direcao,finalidade,provedor,status,numero,serie,valor_total,emitida_em,emitente_snapshot)
    VALUES(1,101,'nfe','entrada','normal','notaas','emitida','555','1',150,now(),'{"razao_social":"Fornecedor Real"}'::jsonb) RETURNING id`)
   const again2=strFromU8(unzipSync(new Uint8Array((await as(()=>docsRepo.buildAccountantPackage(1,month))).bytes))['notas.csv']);assert.match(again2,/\r\nnfe;entrada;normal;real;555;/);void compra}
  // Outra empresa: o pacote dela não leva nada da empresa 1.
  const other=unzipSync(new Uint8Array((await as(()=>docsRepo.buildAccountantPackage(2,month),1,2)).bytes))
  assert.ok(!Object.keys(other).some(n=>n.includes('9001')));assert.doesNotMatch(strFromU8(other['notas.csv']),/;9001;/)
 })

 await check('perfil Vendas: emite, corrige e cancela a NF-e real, inutiliza e emite ao confirmar; quem só vê as próprias vendas não alcança a nota de outra pessoa',async()=>{
  await db.exec(`INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(5,'vendas@example.invalid','Vendas','local_vendas'),(6,'consulta@example.invalid','Consulta','local_consulta');
   INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,5,'member','active','vendas'),(1,6,'member','active','consulta');
   INSERT INTO erp.entidades(id,empresa_id,nome,eh_vendedor) VALUES(150,1,'Vendedor',true)`)
  const vendas=fn=>as(fn,5),key=()=>randomBytes(8).toString('hex')
  const agir=(n,acao,extra={})=>vendas(()=>repo.actOnProductInvoice(1,5,Number(n.id),{acao,chave_operacao:key(),versao:Number(n.versao),...extra})).then(r=>r.record)
  const ler=id=>vendas(()=>repo.getProductInvoice(1,Number(id))).then(r=>r.record)
  const s=await sale(),preview=await vendas(()=>repo.previewProductInvoice(1,s,55));assert.equal(preview.pronta,true,JSON.stringify(preview.issues))
  let n=(await vendas(()=>repo.createProductInvoice(1,5,{venda_id:s,modelo:55},key()))).record
  assert.equal(n.provedor,'notaas','o provedor da empresa, não o simulador')
  n=await agir(n,'emitir');assert.equal(n.status,'aguardando_retorno');assert.equal(await fiscalStatus(s),'processando')
  issue(await docId(n),7001);n=await agir(n,'consultar');assert.deepEqual([n.status,n.numero],['emitida','7001'])
  assert.equal((await vendas(()=>repo.getProductInvoiceFile(1,Number(n.id),'danfe'))).bytes.subarray(0,4).toString(),'%PDF')
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais_arquivos WHERE nota_fiscal_id=$1`,[n.id])).n,2,'XML e DANFE guardados')
  n=await agir(n,'corrigir',{correcao:'Corrigir o complemento do endereço de entrega: sala 3'});assert.equal(n.correcoes.length,1)
  assert((await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais_eventos WHERE nota_fiscal_id=$1 AND criado_por=5`,[n.id])).n>=4,'histórico em nome de quem fez')
  n=await agir(n,'cancelar',{motivo:'Venda desfeita a pedido do cliente'});assert.equal(n.cancelamento_pendente,true)
  const inv=notaas.invoices.get(await docId(n));inv.status='cancelled';inv.view={...inv.view,status:'cancelled',cancelProt:'1352600077',cancelledAt:new Date().toISOString()}
  n=await agir(n,'consultar');assert.equal(n.status,'cancelada');assert.equal(await fiscalStatus(s),'cancelada')
  // Inutilizar enxerga as notas da empresa inteira.
  await assert.rejects(vendas(()=>inut.disableNumbers(1,5,{modelo:55,serie:2,numero_inicial:1234,justificativa:'Salto de numeração no sistema'},randomUUID())),/já é de uma nota/)
  // Emissão automática ao confirmar: vale também quando quem confirma é de Vendas.
  const auto=load('@/products/erp/server/vendas/autoInvoice'),s2=await sale()
  await db.exec('UPDATE erp.configuracoes_fiscais SET emitir_nota_ao_confirmar=true WHERE empresa_id=1')
  assert.equal((await vendas(()=>auto.emitInvoiceAfterConfirm(1,5,s2))).status,'aguardando')
  await db.exec('UPDATE erp.configuracoes_fiscais SET emitir_nota_ao_confirmar=false WHERE empresa_id=1')
  // O PDF do orçamento feito por Vendas leva os dados da empresa, como o do administrador.
  const q=await one(`INSERT INTO erp.vendas(empresa_id,cliente_id,numero,data_venda,status,tipo_documento,situacao,subtotal,total,cliente_snapshot) VALUES(1,101,'ORC-1',current_date,'rascunho','orcamento','em_andamento',0,0,'{"nome":"Cliente"}') RETURNING id`)
  const comercial=load('@/products/erp/server/vendas/documentos/commercialDocumentRepository')
  const [dono,vende]=[await as(()=>comercial.currentCommercialDocument(1,'orcamento',Number(q.id))),await vendas(()=>comercial.currentCommercialDocument(1,'orcamento',Number(q.id)))]
  assert.equal(vende.snapshotHash,dono.snapshotHash);assert.match(JSON.stringify(vende.snapshot),/11444777000161/)
  // Os dados fiscais continuam só com quem administra; quem só consulta não emite.
  await assert.rejects(vendas(()=>settings.saveFiscalSettings(1,5,fiscal)))
  await assert.rejects(vendas(()=>settings.setFiscalProvider(1,5,{provedor:'simulador_local',ambiente:'homologacao'})))
  assert.equal((await one('SELECT provedor FROM erp.configuracoes_fiscais WHERE empresa_id=1')).provedor,'notaas')
  const s3=await sale();await assert.rejects(as(()=>repo.createProductInvoice(1,6,{venda_id:s3,modelo:55},key()),6))
  assert.equal((await one('SELECT count(*)::int AS n FROM erp.notas_fiscais WHERE venda_id=$1',[s3])).n,0)
  // Só as próprias vendas: vê, baixa, envia e age só nas notas delas.
  const alheia=(await create(s3)).record,propria=await sale()
  await db.query('UPDATE erp.vendas SET vendedor_id=150 WHERE id=$1',[propria])
  await db.exec(`UPDATE shared.usuarios_empresas SET escopo_vendas='proprias',vendedor_id=150 WHERE empresa_id=1 AND usuario_id=5`)
  const minha=(await vendas(()=>repo.createProductInvoice(1,5,{venda_id:propria,modelo:55},key()))).record
  assert.equal((await agir(minha,'emitir')).status,'aguardando_retorno')
  assert.deepEqual((await vendas(()=>repo.listProductInvoices(1,{}))).records.map(r=>String(r.id)),[String(minha.id)])
  assert.deepEqual((await vendas(()=>docsRepo.listFiscalDocuments(1,{}))).records.map(r=>String(r.id)),[String(minha.id)])
  const antes=notaas.calls.length
  for(const tentativa of [()=>ler(alheia.id),()=>agir(alheia,'emitir'),()=>agir(alheia,'excluir'),()=>agir(n,'cancelar',{motivo:'Tentativa em nota alheia'}),()=>vendas(()=>repo.getProductInvoiceFile(1,Number(n.id),'xml')),
   ()=>vendas(()=>docsRepo.emailFiscalDocument(1,5,Number(n.id),{para:'x@example.invalid'}))])await assert.rejects(tentativa(),e=>e.status===404,String(tentativa))
  await assert.rejects(vendas(()=>repo.createProductInvoice(1,5,{venda_id:s2,modelo:65},key())),e=>e.status===404)
  assert.equal(notaas.calls.length,antes,'nada chegou ao provedor');assert.equal((await one('SELECT status FROM erp.notas_fiscais WHERE id=$1',[alheia.id])).status,'rascunho')
 })

 console.log(JSON.stringify({status:'passed',checks:checks.length,database:'PGlite + catálogo da produção',rede:'nenhuma (Notaas e armazenamento falsos)'}))
}
main().catch(error=>{console.error(error);process.exit(1)})
