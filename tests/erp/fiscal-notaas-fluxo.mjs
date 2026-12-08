// NFS-e real pela Notaas, ponta a ponta, sobre a estrutura da produção (tests/base/erp-catalogo.json) num Postgres
// em memória com a migração nova por cima. A Notaas e o armazenamento são falsos e locais; nada sai da máquina.
// Cobre: chave cifrada e aviso cadastrado, criar → emitir (id gravado antes de tudo) → aviso assinado → emitida com
// número, chave, XML e PDF oficiais; envio incerto refeito com a mesma chave; recusa, correção e reenvio; cancelamento
// assíncrono (recusado, depois confirmado com estorno das retenções); consulta automática; travas do banco; simulador intacto.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {createRequire} from 'node:module'
import {createHmac,randomBytes} from 'node:crypto'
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
process.env.CLERK_SECRET_KEY='sk_test_local_only' // assina os links temporários de PDF/XML do conector

// ---------------- Notaas e armazenamento falsos
const stored=new Map(),notaas={invoices:new Map(),endpoints:new Map(),calls:[],nextEmit:null,nextCancel:null}
const realFetch=globalThis.fetch
const uuid=()=>crypto.randomUUID()
const CHAVE=(n)=>'2607901'+'2'+'2'+'12345678000199'+String(n).padStart(13,'0')+'2612'+'000000001'+'5'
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
 if(path==='/emitir'&&url.searchParams.get('dryRun')==='true')return Response.json({dryRun:true,valid:true,ambiente:'homologacao',sistemaNfse:'tinus',municipio:{codigoIbge:'2607901',nome:'Jaboatão dos Guararapes'},tributacao:{valorIssEstimadoCentavos:5000},certificateConfigured:false,readyToEmit:false,warnings:['Nenhum certificado A1 válido encontrado para o projeto.']})
 if(path==='/emitir'){
  const key=headers['idempotency-key'],existing=[...notaas.invoices.values()].find(i=>i.key===key)
  if(existing)return Response.json({queued:true,invoiceId:existing.id,status:existing.status,idempotentReplay:true},{status:202})
  const next=notaas.nextEmit;notaas.nextEmit=null
  if(next==='network'){const id=uuid();notaas.invoices.set(id,{id,key,status:'queued',body});throw new TypeError('fetch failed')}
  if(next==='400')return Response.json({error:'Campos obrigatórios ausentes.',campos:['servico.codigo']},{status:400})
  const id=uuid();notaas.invoices.set(id,{id,key,status:'queued',body});return Response.json({queued:true,invoiceId:id,status:'queued'},{status:202})
 }
 const status=path.match(/^\/invoices\/([0-9a-f-]{36})\/status$/)
 if(status){const inv=notaas.invoices.get(status[1]);return inv?Response.json({invoiceId:inv.id,referencia:inv.body.referencia,...inv.view}):Response.json({error:'not found'},{status:404})}
 const file=path.match(/^\/invoices\/([0-9a-f-]{36})\/(xml|pdf)$/)
 if(file){const inv=notaas.invoices.get(file[1]);if(!inv||!['issued','cancelled'].includes(inv.status))return new Response('',{status:409})
  return new Response(file[2]==='pdf'?`%PDF-1.7 DANFSe oficial ${inv.id} `.padEnd(400,'.'):`<?xml version="1.0"?><NFSe><nNFSe>${inv.numero}</nNFSe></NFSe>`,{status:200})}
 if(path==='/cancelar'){const inv=notaas.invoices.get(body.invoiceId);if(!inv||inv.status!=='issued')return Response.json({error:'Nota não emitida'},{status:409})
  inv.cancelPedido=body;return Response.json({queued:true,status:'cancelling'},{status:202})}
 return Response.json({error:'rota desconhecida'},{status:404})
}
const issue=(id,numero)=>{const inv=notaas.invoices.get(id);inv.status='issued';inv.numero=numero;inv.view={status:'issued',chNFSe:CHAVE(numero),numeroNfe:'NFS'+CHAVE(numero),ambiente:'homologacao'}}
const reject=(id)=>{const inv=notaas.invoices.get(id);inv.status='error';inv.view={status:'error',errorCode:'E0312',errorMessage:'Código de tributação não administrado pelo município.',errors:[{Codigo:'E0312',Descricao:'Código de tributação não administrado pelo município.',Complemento:'cTribNac'}]}}

// ---------------- código do ERP carregado sobre o Postgres em memória
class LocalPool{constructor(config){assert.equal(new URL(config.connectionString).hostname,'127.0.0.1')}
 async connect(){const previous=tail;let unlock,released=false;tail=new Promise(r=>{unlock=r});await previous
  return {async query(sql,params){return db.query(sql,params)},release(){if(!released){released=true;unlock()}}}}
 // Pool do conector (auditoria e rascunhos): consulta direta, fora da fila das transações do ERP.
 async query(sql,params){return db.query(sql,params)}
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
 // O catálogo já traz a migração depois que ela chega à produção; antes disso, ela é aplicada aqui por cima.
 const migration=readFileSync('supabase/migrations/20261208100000_erp_fiscal_provedores.sql','utf8')
 if(!(await one(`SELECT to_regclass('erp.credenciais_fiscais') AS t`)).t)await db.exec(migration)
 await db.exec(`BEGIN;
  INSERT INTO shared.empresas(id,name,slug) VALUES(1,'Empresa fictícia','fiscal-a'),(2,'Outra empresa','fiscal-b');
  INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(1,'dono@example.invalid','Dono','local_dono'),(2,'vendas@example.invalid','Vendas','local_vendas');
  INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,1,'owner','active','administrador'),(1,2,'member','active','vendas'),(2,1,'owner','active','administrador');
  INSERT INTO erp.entidades(id,empresa_id,nome,documento,tipo_pessoa,eh_cliente,ativo,email) VALUES(101,1,'Cliente Tomador Ltda','11222333000181','juridica',true,true,'cliente@example.invalid'),(201,2,'Cliente B','11222333000181','juridica',true,true,null);
  INSERT INTO erp.entidades_enderecos(empresa_id,entidade_id,identificacao,logradouro,numero,bairro,cidade,uf,cep,codigo_municipio,ativo,principais) VALUES(1,101,'Sede','Rua A','10','Centro','Recife','PE','50010000','2611606',true,ARRAY['comercial']);
  INSERT INTO erp.servicos(id,empresa_id,nome,codigo,preco,ativo,codigo_tributacao_nacional) VALUES(301,1,'Consultoria','CONS',1000,true,'170101'),(401,2,'Consultoria B','CB',100,true,'170101');
  COMMIT;`)
 const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext')
 const settings=load('@/products/erp/server/fiscal/settings')
 const credenciais=load('@/products/erp/server/fiscal/credenciais')
 const repo=load('@/products/erp/server/fiscal/nfse/serviceInvoiceRepository')
 const webhooks=load('@/products/erp/server/fiscal/webhooks')
 const returns=load('@/products/erp/server/fiscal/nfse/providerReturns')
 const as=(fn,user=1,company=1)=>runWithErpDatabaseContext({tenantId:company,userId:user,timeZone:'America/Recife'},fn)
 const fiscal={cnpj:'11444777000161',razao_social:'Empresa Fictícia Ltda',inscricao_municipal:'12345',regime_tributario:'simples_nacional',endereco_logradouro:'Av. B',endereco_numero:'1',
  endereco_bairro:'Centro',endereco_codigo_municipio:'2607901',endereco_municipio:'Jaboatão dos Guararapes',endereco_uf:'PE',endereco_cep:'54000000',serie_dps:'1',aliquota_iss_padrao:5}
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Recife'}).format(new Date())
 const input=(extra={})=>({cliente_id:101,data_competencia:today,codigo_municipio_prestacao:'2607901',modelo_emissao:'nfse_nacional',aliquota_iss:5,iss_retido:false,retencoes_federais:{},observacoes:'',
  itens:[{tipo:'servico',item_id:301,descricao:'Consultoria mensal',quantidade:1,valor_unitario:1000,desconto:0}],...extra})
 const act=(note,acao,extra={})=>as(()=>repo.actOnServiceInvoice(1,1,Number(note.id),{acao,chave_operacao:randomBytes(8).toString('hex'),versao:Number(note.versao),...extra}))
 const sign=(secret,body)=>'sha256='+createHmac('sha256',secret).update(body).digest('hex')
 const secretOf=async()=>{const config=await one('SELECT id FROM erp.configuracoes_fiscais WHERE empresa_id=1');return (await as(()=>credenciais.providerCredential(null,1,config.id,'notaas'))).segredo}
 const post=async(event,data)=>{const body=JSON.stringify({event,deliveryId:randomBytes(6).toString('hex'),data});return webhooks.receiveFiscalWebhook({provedor:'notaas',empresa:1,headers:new Headers({'x-notaas-signature':sign(await secretOf(),body)}),body})}

 await check('configuração: sem chave não liga a Notaas; chave recusada não é gravada; chave válida fica cifrada e o aviso é cadastrado',async()=>{
  await as(()=>settings.saveFiscalSettings(1,1,fiscal))
  await assert.rejects(as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'})),/chave do provedor/)
  await assert.rejects(as(()=>credenciais.saveProviderCredential(1,1,{provedor:'notaas',chave:'ntaas_chave_errada_99'})),/recusada/)
  assert.equal((await one('SELECT count(*)::int n FROM erp.credenciais_fiscais')).n,0)
  const saved=await as(()=>credenciais.saveProviderCredential(1,1,{provedor:'notaas',chave:'ntaas_chave_valida_123'}))
  assert.equal(saved.final,'_123')
  const row=await one('SELECT chave_cifrada,chave_final,webhook_id,webhook_segredo_cifrado FROM erp.credenciais_fiscais WHERE ativo')
  assert(!row.chave_cifrada.includes('ntaas'),'chave cifrada');assert.equal(row.webhook_id,'wh_0')
  assert.equal(notaas.endpoints.get('wh_0').url,'https://app.test/api/public/fiscal/webhooks/notaas/1');assert.deepEqual(notaas.endpoints.get('wh_0').events,['nfse.issued','nfse.error','nfse.cancelled'])
  await assert.rejects(as(()=>credenciais.saveProviderCredential(1,2,{provedor:'notaas',chave:'ntaas_chave_valida_123'}),2),e=>e.code==='FORBIDDEN','perfil vendas não grava a chave');assert.equal(notaas.endpoints.size,1,'e não chega a chamar o provedor')
  await assert.rejects(as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'producao'})),/Confirme/)
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'}))
  const status=await as(()=>settings.getFiscalProviderSettings(1))
  assert.deepEqual([status.provedor,status.ambiente,status.credenciais.notaas.configurada,status.credenciais.notaas.aviso_cadastrado,status.credenciais.notaas.final],['notaas','homologacao',true,true,'_123'])
  assert.equal(JSON.stringify(status).includes('ntaas_chave'),false,'a tela nunca vê a chave')
 })

 let note
 await check('criar: nota real nasce no provedor da empresa, sem número DEMO nem marcas de simulação; sem PDF antes da autorização',async()=>{
  note=(await as(()=>repo.createServiceInvoice(1,1,input(),randomBytes(8).toString('hex')))).record
  assert.deepEqual([note.modo_operacao,note.provedor,note.ambiente,note.status,note.aviso,note.pdf_url],['real','notaas','homologacao','rascunho',null,null])
  const row=await one('SELECT numero,metadata,integracao_snapshot,configuracao_fiscal_id FROM erp.notas_fiscais WHERE id=$1',[note.id])
  assert.equal(row.numero,null);assert.equal(row.metadata.simulado,undefined);assert.equal(row.integracao_snapshot.numeracao,'provedor');assert(row.configuracao_fiscal_id)
  await assert.rejects(as(()=>repo.getServiceInvoicePdf(1,Number(note.id))),/depois da autorização/)
 })

 await check('validar no provedor: dryRun com a nota do ERP mostra município, ISS e a falta do certificado (sem emitir)',async()=>{
  const before=notaas.invoices.size
  const v=await as(()=>repo.validateServiceInvoiceAtProvider(1,1,Number(note.id)))
  assert.deepEqual([v.valida,v.pronta_para_emitir,v.certificado_configurado,v.municipio.nome,v.iss_estimado],[true,false,false,'Jaboatão dos Guararapes',50])
  assert.equal(notaas.invoices.size,before,'nada foi emitido')
  const body=notaas.calls.at(-1).body;assert.equal(body.tomador.cnpj,'11222333000181');assert.equal(body.tomador.endereco.cidade,'Recife');assert.equal(body.servico.codigo,'170101')
 })

 let invoiceId
 await check('emitir: id da Notaas gravado na hora; fica aguardando; mesma chave de idempotência num reenvio',async()=>{
  note=(await act(note,'emitir')).record
  assert.equal(note.status,'aguardando_retorno')
  const row=await one('SELECT provedor_documento_id,protocolo,integracao_snapshot FROM erp.notas_fiscais WHERE id=$1',[note.id])
  invoiceId=row.provedor_documento_id;assert.match(invoiceId,/^[0-9a-f-]{36}$/);assert.equal(row.protocolo,invoiceId)
  assert.match(notaas.calls.findLast(c=>c.path==='/api/v1/emitir').headers['idempotency-key'],/^otto:nfse-/)
  assert.equal(row.integracao_snapshot.envio_incerto,false)
 })

 await check('aviso assinado: emitida com número e chave; XML e PDF oficiais guardados; aviso repetido não aplica de novo; assinatura errada é recusada',async()=>{
  issue(invoiceId,1234)
  const forged=JSON.stringify({event:'nfse.issued',deliveryId:'x',data:{invoiceId}})
  await assert.rejects(webhooks.receiveFiscalWebhook({provedor:'notaas',empresa:1,headers:new Headers({'x-notaas-signature':sign('outro-segredo',forged)}),body:forged}),/assinatura/)
  const body=JSON.stringify({event:'nfse.issued',deliveryId:'del_ok',data:{invoiceId,chNFSe:CHAVE(1234),nNFSe:'NFS'+CHAVE(1234)}})
  const headers=new Headers({'x-notaas-signature':sign(await secretOf(),body)})
  const r=await webhooks.receiveFiscalWebhook({provedor:'notaas',empresa:1,headers,body})
  assert.equal(r.aplicado,true)
  const again=await webhooks.receiveFiscalWebhook({provedor:'notaas',empresa:1,headers,body});assert.equal(again.aplicado,false)
  const detail=await as(()=>repo.getServiceInvoice(1,Number(note.id)));note=detail.record
  assert.deepEqual([note.status,note.numero,note.chave_acesso],['emitida','1234',CHAVE(1234)])
  const files=(await db.query(`SELECT f.finalidade,a.mime_type FROM erp.notas_fiscais_arquivos f JOIN erp.arquivos a ON a.id=f.arquivo_id WHERE f.nota_fiscal_id=$1 ORDER BY 1`,[note.id])).rows
  assert.deepEqual(files.map(f=>f.finalidade),['documento_auxiliar','xml_autorizado'])
  const pdf=await as(()=>repo.getServiceInvoicePdf(1,Number(note.id)));assert(pdf.bytes.subarray(0,4).toString()==='%PDF')
  const xml=await as(()=>repo.getServiceInvoiceXml(1,Number(note.id)));assert.match(xml.content,/<nNFSe>1234<\/nNFSe>/)
  const frozen=await one('SELECT conteudo_bloqueado_em FROM erp.notas_fiscais WHERE id=$1',[note.id]);assert(frozen.conteudo_bloqueado_em,'nota autorizada congelada')
 })

 await check('travas do banco: nota autorizada não muda número nem id do provedor; simulada não vira real',async()=>{
  await assert.rejects(db.query(`UPDATE erp.notas_fiscais SET numero='9' WHERE id=$1`,[note.id]),/não pode ser alterada/)
  await assert.rejects(db.query(`UPDATE erp.notas_fiscais SET provedor_documento_id='outro' WHERE id=$1`,[note.id]),/não pode/)
 })

 await check('cancelar: pedido vai à prefeitura, nota segue emitida; recusa fica visível; novo pedido confirmado pela consulta automática cancela',async()=>{
  await assert.rejects(act(note,'cancelar',{codigo_motivo:'1',motivo:'curto'}),/15 caracteres/)
  note=(await act(note,'cancelar',{codigo_motivo:'2',motivo:'Serviço não foi prestado ao cliente'})).record
  assert.deepEqual([note.status,note.cancelamento_pendente],['emitida',true])
  assert.deepEqual(notaas.invoices.get(invoiceId).cancelPedido,{invoiceId,codigoMotivo:2,motivo:'Serviço não foi prestado ao cliente'})
  await assert.rejects(act(note,'cancelar',{codigo_motivo:'2',motivo:'Serviço não foi prestado ao cliente'}),/já está em andamento/)
  // Prefeitura recusa: aviso nfse.error com cancelOutcome.
  await post('nfse.error',{invoiceId,cancelOutcome:'rejected',errorMessage:'Prazo de cancelamento encerrado.'})
  note=(await as(()=>repo.getServiceInvoice(1,Number(note.id)))).record
  assert.deepEqual([note.status,note.cancelamento_pendente,note.cancelamento_mensagem],['emitida',false,'Prazo de cancelamento encerrado.'])
  note=(await act(note,'cancelar',{codigo_motivo:'1',motivo:'Erro no valor informado na emissão'})).record
  notaas.invoices.get(invoiceId).status='cancelled';notaas.invoices.get(invoiceId).view={status:'cancelled',chNFSe:CHAVE(1234),cancelledAt:new Date().toISOString()}
  // Recém-pedida: a consulta automática ainda não mexe (espera 10 minutos pelo aviso).
  assert.equal((await as(()=>returns.consultPendingFiscalNotes(1,1))).consultadas,0)
  // "Parada há 20 minutos": o gatilho regrava atualizado_em em todo UPDATE, então ele fica desligado só aqui.
  await db.exec('ALTER TABLE erp.notas_fiscais DISABLE TRIGGER set_atualizado_em')
  await db.query(`UPDATE erp.notas_fiscais SET atualizado_em=now()-interval '20 minutes' WHERE id=$1`,[note.id])
  await db.exec('ALTER TABLE erp.notas_fiscais ENABLE TRIGGER set_atualizado_em')
  const out=await as(()=>returns.consultPendingFiscalNotes(1,1))
  assert.deepEqual(out.resultados,[{nota_id:String(note.id),status:'cancelada'}])
  note=(await as(()=>repo.getServiceInvoice(1,Number(note.id)))).record
  assert.deepEqual([note.status,note.cancelamento_pendente,note.numero],['cancelada',false,'1234'])
 })

 await check('envio incerto: queda de rede no envio fica aguardando sem id; a consulta refaz com a mesma chave e acha a nota original (sem duplicar)',async()=>{
  let n=(await as(()=>repo.createServiceInvoice(1,1,input(),randomBytes(8).toString('hex')))).record
  notaas.nextEmit='network'
  n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,n.envio_incerto],['aguardando_retorno',true])
  assert.equal((await one('SELECT provedor_documento_id FROM erp.notas_fiscais WHERE id=$1',[n.id])).provedor_documento_id,null)
  await assert.rejects(act(n,'emitir'),/ficou incerto|já foi enviada/)
  const before=notaas.invoices.size
  n=(await act(n,'consultar')).record
  assert.equal(notaas.invoices.size,before,'nenhuma nota nova no provedor');assert.equal(n.envio_incerto,false)
  const id=(await one('SELECT provedor_documento_id FROM erp.notas_fiscais WHERE id=$1',[n.id])).provedor_documento_id;assert(id)
  issue(id,1235);n=(await act(n,'consultar')).record
  assert.deepEqual([n.status,n.numero],['emitida','1235'])
 })

 await check('recusa: prefeitura recusa → falha com erro por campo; corrigida e reenviada ganha id novo e é emitida',async()=>{
  let n=(await as(()=>repo.createServiceInvoice(1,1,input(),randomBytes(8).toString('hex')))).record
  n=(await act(n,'emitir')).record
  const first=(await one('SELECT provedor_documento_id FROM erp.notas_fiscais WHERE id=$1',[n.id])).provedor_documento_id
  reject(first);n=(await act(n,'consultar')).record
  assert.equal(n.status,'falha');assert.equal(n.resposta_provedor.erros[0].campo,'cTribNac')
  n=(await as(()=>repo.editServiceInvoice(1,1,Number(n.id),input({observacoes:'Corrigida'}),randomBytes(8).toString('hex'),Number(n.versao)))).record
  n=(await act(n,'emitir')).record
  const second=(await one('SELECT provedor_documento_id FROM erp.notas_fiscais WHERE id=$1',[n.id])).provedor_documento_id
  assert.notEqual(second,first);issue(second,1236);n=(await act(n,'consultar')).record;assert.equal(n.status,'emitida')
 })

 await check('dados recusados na hora (400): falha com o campo, sem id; outra empresa e o simulador seguem como antes',async()=>{
  let n=(await as(()=>repo.createServiceInvoice(1,1,input(),randomBytes(8).toString('hex')))).record
  notaas.nextEmit='400';n=(await act(n,'emitir')).record
  assert.equal(n.status,'falha');assert.equal(n.resposta_provedor.erros[0].campo,'servico.codigo')
  // Empresa 2 sem configuração: nota simulada, como sempre.
  const sim=(await as(()=>repo.createServiceInvoice(2,1,{...input(),cliente_id:201,itens:[{tipo:'servico',item_id:401,descricao:'Consultoria B',quantidade:1,valor_unitario:100,desconto:0}]},randomBytes(8).toString('hex')),1,2)).record
  assert.deepEqual([sim.modo_operacao,sim.provedor],['simulacao','simulador_local']);assert.match(String(sim.numero),/^DEMO-/)
  await assert.rejects(db.query(`UPDATE erp.notas_fiscais SET provedor='notaas' WHERE id=$1`,[sim.id]),/simulada não pode ser convertida/)
  const list=await as(()=>repo.listServiceInvoices(1,{}));assert.equal(list.modo_operacao,'real');assert.equal(list.aviso,null)
 })

 // ---------------- conector (Claude/ChatGPT): as mesmas ferramentas de NFS-e com nota real
 await db.exec(`CREATE SCHEMA IF NOT EXISTS plugin;
  CREATE TABLE IF NOT EXISTS plugin.drafts(id uuid PRIMARY KEY,empresa_id bigint NOT NULL,user_id bigint NOT NULL,oauth_client_id text NOT NULL,operation_key uuid NOT NULL,proposal jsonb NOT NULL,
   status text NOT NULL DEFAULT 'pending',record_id text,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',decided_at timestamptz,
   target_snapshot jsonb,integration text NOT NULL DEFAULT 'chatgpt',domain text NOT NULL DEFAULT 'erp',operation_type text,result jsonb,UNIQUE(integration,domain,empresa_id,user_id,oauth_client_id,operation_key));
  CREATE TABLE IF NOT EXISTS plugin.executions(id uuid PRIMARY KEY,user_id bigint,empresa_id bigint,oauth_client_id text NOT NULL,tool_name text NOT NULL,status text NOT NULL,error_code text,duration_ms integer,
   started_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,integration text NOT NULL DEFAULT 'chatgpt');
  CREATE TABLE IF NOT EXISTS plugin.erp_workflows(id uuid PRIMARY KEY,empresa_id bigint NOT NULL,user_id bigint NOT NULL,oauth_client_id text NOT NULL,integration text NOT NULL,operation_key uuid NOT NULL,kind text NOT NULL,
   input_hash text NOT NULL,items jsonb NOT NULL,status text NOT NULL DEFAULT 'pending',created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',approved_at timestamptz,
   UNIQUE(integration,empresa_id,user_id,oauth_client_id,operation_key));`)
 const {executeTool}=load('@/products/mcpcore/domains/erp/executeTool')
 const {ERP_CAPABILITIES}=load('@/products/erp/shared/professionalContracts')
 const principal={userId:1,clerkUserId:'local_dono',clientId:'teste',scopes:['erp:read','erp:write'],companies:[{id:1,name:'Empresa fictícia',profile:'administrador',capabilities:[...ERP_CAPABILITIES],timeZone:'America/Recife'}]}
 const pluginConfig={integration:'claude',resource:'https://erp.example.invalid/api/claude/mcp',metadataUrl:'https://erp.example.invalid/.well-known/oauth-protected-resource/api/claude/mcp',issuer:'https://x.clerk.accounts.dev',scope:'erp:read',clientIds:['teste'],origins:[],toolTimeoutMs:30000,requestsPerMinute:600}
 const tool=async(name,args)=>{const origErr=console.error;const logs=[];console.error=(...a)=>logs.push(a.map(x=>x?.stack||String(x)).join(' '));const r=await executeTool(principal,name,{empresa_id:1,...args},pluginConfig);const body=JSON.parse(r.content[0].text);console.error=origErr;if(r.isError){if(process.env.DEBUG_CONECTOR)origErr(logs.join('\n'));throw Object.assign(new Error(name+': '+body.code+' '+body.message),{body})}return body.data}
 const previa=(name,dados)=>tool(name,{chave_operacao:crypto.randomUUID(),dados})
 const confirma=(name,p)=>tool(name,p.confirmar.argumentos)
 const servico={cliente_id:101,data_competencia:today,codigo_municipio_prestacao:'2607901',aliquota_iss:5,iss_retido:false,itens:[{item_id:301,descricao:'Consultoria pelo conector',quantidade:1,valor_unitario:1000}]}
 let viaConector
 await check('conector: criar_nota_servico numa empresa da Notaas faz rascunho de nota real, com o aviso e o ambiente na prévia',async()=>{
  const p=await previa('criar_nota_servico',servico)
  assert.equal(p.proposta.modo_operacao,'real');assert.deepEqual(p.fiscal,{modo:'real',provedor:'notaas',ambiente:'homologacao'})
  assert.match(p.avisos[0],/NOTA REAL: .*Notaas, ambiente de homologação/)
  const done=await confirma('criar_nota_servico',p);assert.equal(done.status,'saved')
  viaConector=await tool('obter_nota_servico',{nota_id:Number(done.registro_id)})
  assert.deepEqual([viaConector.record.modo_operacao,viaConector.record.status,viaConector.record.pdf_url],['real','rascunho',null])
 })
 await check('conector: prévia de emitir nota real não envia nada à prefeitura (só valida na Notaas); a confirmação envia uma vez',async()=>{
  const id=Number(viaConector.record.id),emitidas=notaas.invoices.size,validacoes=notaas.calls.filter(c=>c.path.includes('dryRun=true')).length
  const p=await previa('emitir_nota_servico',{registro_id:id})
  assert.equal(notaas.invoices.size,emitidas,'a prévia não emite');assert.equal(notaas.calls.filter(c=>c.path.includes('dryRun=true')).length,validacoes+1,'a prévia valida na Notaas')
  assert.equal((await one('SELECT status FROM erp.notas_fiscais WHERE id=$1',[id])).status,'rascunho','e não muda a nota')
  assert.match(p.avisos.join(' '),/ao confirmar, a nota é enviada à prefeitura/)
  const done=await confirma('emitir_nota_servico',p);assert.equal(done.status,'saved')
  assert.equal(notaas.invoices.size,emitidas+1,'a confirmação envia uma nota')
  const n=await tool('obter_nota_servico',{nota_id:id});assert.equal(n.record.status,'aguardando_retorno')
  const doc=(await one('SELECT provedor_documento_id FROM erp.notas_fiscais WHERE id=$1',[id])).provedor_documento_id
  issue(doc,1300)
  const c=await previa('consultar_nota_servico',{registro_id:id});await confirma('consultar_nota_servico',c)
  const final=await tool('obter_nota_servico',{nota_id:id});assert.deepEqual([final.record.status,final.record.numero],['emitida','1300'])
  assert.match(String(final.record.pdf_url),/\/api\/public\/nfse\//,'PDF oficial por link temporário')
 })
 await check('conector: prévia de cancelar nota real não pede nada à prefeitura; justificativa até 255; a confirmação pede o cancelamento',async()=>{
  const id=Number(viaConector.record.id),pedidos=notaas.calls.filter(c=>c.path.endsWith('/cancelar')).length
  await assert.rejects(previa('cancelar_nota_servico',{registro_id:id,codigo_motivo:'1',motivo:'x'.repeat(256)}),/INVALID_INPUT/)
  const p=await previa('cancelar_nota_servico',{registro_id:id,codigo_motivo:'1',motivo:'Valor do serviço lançado errado'})
  assert.equal(notaas.calls.filter(c=>c.path.endsWith('/cancelar')).length,pedidos,'a prévia não cancela');assert.match(p.avisos.join(' '),/pedido de cancelamento vai à prefeitura/)
  await confirma('cancelar_nota_servico',p);assert.equal(notaas.calls.filter(c=>c.path.endsWith('/cancelar')).length,pedidos+1)
  const n=await tool('obter_nota_servico',{nota_id:id});assert.deepEqual([n.record.status,n.record.cancelamento_pendente],['emitida',true])
 })
 await check('conector: lista mostra notas reais; lote de notas é recusado numa empresa que emite notas reais',async()=>{
  const list=await tool('listar_notas_servico',{});assert(list.records.some(r=>r.modo_operacao==='real'))
  await db.exec(`INSERT INTO erp.vendas(id,empresa_id,cliente_id,numero,tipo_documento,status,data_venda,subtotal,total,atendimento_status) VALUES(9001,1,101,'V9001','venda','confirmada','${today}',1000,1000,'nao_aplicavel');
   INSERT INTO erp.vendas_itens(empresa_id,venda_id,servico_id,descricao,quantidade,valor_unitario,total) VALUES(1,9001,301,'Consultoria',1,1000,1000)`).catch(()=>undefined)
  const emitidas=notaas.invoices.size
  const lote=await tool('emitir_notas_lote',{chave_operacao:crypto.randomUUID(),dados:{venda_ids:[9001]}}).catch(e=>e.body)
  assert.match(JSON.stringify(lote),/emite notas reais/);assert.equal(notaas.invoices.size,emitidas,'nada emitido em lote')
 })
 console.log(JSON.stringify({status:'passed',checks:checks.length,database:'PGlite + catálogo da produção + migração nova',rede:'nenhuma (Notaas e armazenamento falsos)'}))
}
main().catch(error=>{console.error(error);process.exit(1)})
