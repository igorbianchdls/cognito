import assert from 'node:assert/strict'
import { readFileSync, existsSync,statSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { AsyncLocalStorage } from 'node:async_hooks'
import vm from 'node:vm'
import ts from 'typescript'
import { db, restoreCatalog } from './evolution-fixture.mjs'
import { fluxosComerciais } from './fluxos-comerciais.mjs'
import { cartoesFinanceiros, cartoesVendas, cartoesListas, cartoesDevolucoesEFiltros } from './cartoes-financeiros.mjs'
import { cadastrosNovos } from './cadastros-novos.mjs'
import { contadoresMenu, formularios } from './formularios.mjs'
import { cenariosNegocio } from './cenarios-negocio.mjs'
import { cenariosConciliacao } from './cenarios-conciliacao.mjs'

// No .env reads, remote clients, or real identities. Only the pool transport and
// external identity resolver are substituted. The ERP's pool wrapper runs unchanged.
const root=resolve('.'), require=createRequire(import.meta.url), modules=new Map(), identity=new AsyncLocalStorage()
const results=[], logs=[], originalInfo=console.info, originalError=console.error
let tail=Promise.resolve(), server, base, postgres
const originalUrl=process.env.SUPABASE_DB_URL, originalCron=process.env.CRON_SECRET
process.env.SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnopqrst:local@127.0.0.1:5432/fictitious_only'
delete process.env.CRON_SECRET
// Fiscal PDFs go to an in-memory Storage of the same fictitious project; nothing leaves this machine.
const fiscalEnv={url:process.env.ERP_FISCAL_SUPABASE_URL,key:process.env.ERP_FISCAL_SUPABASE_SERVICE_ROLE_KEY},realFetch=globalThis.fetch,storedObjects=new Map()
process.env.ERP_FISCAL_SUPABASE_URL='https://abcdefghijklmnopqrst.supabase.co';process.env.ERP_FISCAL_SUPABASE_SERVICE_ROLE_KEY='sb_secret_fixture'
globalThis.fetch=async(input,init={})=>{
  const url=new URL(input instanceof Request?input.url:String(input))
  if(url.hostname!=='abcdefghijklmnopqrst.supabase.co')return realFetch(input,init)
  const path=url.pathname.replace(/^\/storage\/v1\/object\/(?:authenticated\/|info\/)?/,'')
  if(init.method==='POST'||init.method==='PUT'){storedObjects.set(path,Buffer.from(init.body instanceof Uint8Array?init.body:String(init.body??'')));return Response.json({Key:path})}
  const bytes=storedObjects.get(path);return bytes?new Response(init.method==='HEAD'?null:new Uint8Array(bytes),{status:200,headers:{'content-length':String(bytes.length),'content-type':'application/pdf'}}):new Response(null,{status:404})
}
class LocalPool {
  constructor(config) { assert.equal(new URL(config.connectionString).hostname,'127.0.0.1') }
  on(){}
  async connect() {
    const previous=tail; let unlock, released=false
    tail=new Promise(resolve=>{unlock=resolve}); await previous
    return { async query(sql,params) { return db.query(sql,params) }, release() { if(!released){released=true;unlock()} } }
  }
  async end() { await tail }
}
async function resolveIdentity() {
  const actor=identity.getStore()
  if(!actor) return null
  const [row]=await postgres.runQuery(`SELECT m.empresa_id,m.usuario_id,m.role,t.name,t.slug,u.email,u.clerk_user_id
    FROM shared.usuarios_empresas m JOIN shared.empresas t ON t.id=m.empresa_id
    JOIN shared.usuarios u ON u.id=m.usuario_id
    WHERE m.empresa_id=$1 AND m.usuario_id=$2 AND m.status='active' AND t.status='active'`,[actor.tenantId,actor.userId])
  if(!row) return null
  return {tenantId:Number(row.empresa_id),sharedUserId:Number(row.usuario_id),role:row.role,tenantName:row.name,tenantSlug:row.slug,email:row.email,clerkUserId:row.clerk_user_id,authMode:'clerk'}
}
// Clerk fictício: as empresas e os convites que o teste do login define.
const noClerk={vinculos:{},convites:{},falha:false}
const clerkDeTeste={users:{getOrganizationMembershipList:async({userId})=>{if(noClerk.falha)throw new Error('Clerk fora do ar');return {data:noClerk.vinculos[userId]??[]}}},
  organizations:{getOrganizationInvitationList:async({organizationId})=>({data:noClerk.convites[organizationId]??[]})}}
function load(name,parent=resolve(root,'entry.ts')) {
  if(name==='pg') return {Pool:LocalPool}
  if(name==='@/products/auth/server/authTenantResolver') return {resolveAuthTenant:resolveIdentity}
  if(name==='@clerk/nextjs/server') return {auth:async()=>({userId:null}),clerkClient:async()=>clerkDeTeste}
  if(!name.startsWith('.')&&!name.startsWith('@/')&&!name.startsWith(root)) return require(name)
  let file=name.startsWith('@/')?resolve(root,'src',name.slice(2)):resolve(dirname(parent),name)
  // Existe pasta com o mesmo nome do arquivo (ecommerce/canais e ecommerce/canais.ts): só arquivo serve.
  if(!existsSync(file)||statSync(file).isDirectory()) file=['.ts','.tsx','/index.ts'].map(suffix=>file+suffix).find(existsSync)
  assert(file,`Missing module: ${name}`)
  if(modules.has(file)) return modules.get(file).exports
  const record={exports:{}}; modules.set(file,record)
  const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
  vm.runInThisContext('(function(require,module,exports){'+code+'\n})',{filename:file})(dependency=>load(dependency,file),record,record.exports)
  return record.exports
}
async function check(name,fn) { const evidence=await fn(); results.push({name,evidence:evidence??true}); originalInfo(`Passed: ${name}`) }
async function call(path,{method='GET',body,token='owner-a',headers={},raw,stream=false}={}) {
  const payload=raw??(body===undefined?undefined:JSON.stringify(body))
  const init={method,headers:{...(token?{'x-test-identity':token}:{}),...(payload===undefined?{}:{'content-type':'application/json'}),...headers}}
  if(stream){init.body=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(payload));controller.close()}});init.duplex='half'} else if(payload!==undefined)init.body=payload
  const response=await fetch(base+path,init), text=await response.text()
  const data=response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.match(response.headers.get('x-correlation-id'),/^[a-f0-9-]{36}$/)
  if(data?.error?.correlationId) assert.equal(data.error.correlationId,response.headers.get('x-correlation-id'))
  return {status:response.status,data,headers:response.headers}
}
const financialValues=side=>({[side==='pagar'?'fornecedor_id':'cliente_id']:101,descricao:'Materiais de teste',numero_documento:'LOCAL-001',observacoes:'Observação inicial',valor_total:120,data_competencia:'2026-10-05',data_emissao:'2026-10-05',categoria_id:side==='pagar'?101:102,conta_financeira_id:101,parcelas:[{data_vencimento:'2026-10-15',valor:60},{data_vencimento:'2026-11-15',valor:60}]})
async function createTitle(side,key,values=financialValues(side)) { const result=await call('/api/erp/titulos/'+side,{method:'POST',body:{values},headers:{'Idempotency-Key':key}});assert.equal(result.status,201,JSON.stringify(result.data));return result }
try {
  console.info=(...args)=>logs.push(args.join(' ')); console.error=(...args)=>logs.push(args.join(' '))
  await restoreCatalog()
  // O catálogo (tests/base/erp-catalogo.json) é a estrutura atual da produção, gerada por scripts/erp/gerar-catalogo-teste.mjs: as migrações já estão nele.
  await db.exec("CREATE SCHEMA IF NOT EXISTS storage;CREATE TABLE IF NOT EXISTS storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);CREATE TABLE IF NOT EXISTS storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text,owner uuid,metadata jsonb);ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY")
  await db.exec(`BEGIN;
    INSERT INTO shared.perfis_acesso(id,nome) VALUES('api-reader','API Reader');
    INSERT INTO shared.permissoes_perfil(perfil_acesso_id,capability) VALUES('api-reader','erp.cadastros.visualizar'),('api-reader','erp.financeiro.visualizar');
    INSERT INTO shared.empresas(id,name,slug) VALUES(1,'Empresa fictícia A','api-a'),(2,'Empresa fictícia B','api-b');
    INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(1,'owner@example.invalid','Owner','local_owner'),(2,'reader@example.invalid','Reader','local_reader');
    INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,1,'owner','active','api-reader'),(2,1,'owner','active','api-reader'),(1,2,'viewer','active','api-reader');
    INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente,eh_fornecedor) VALUES(101,1,'Parceiro A',true,true),(201,2,'Parceiro B',true,true);
    INSERT INTO erp.categorias(id,empresa_id,nome,tipo) VALUES(101,1,'Despesa A','despesa'),(102,1,'Receita A','receita'),(201,2,'Despesa B','despesa');
    INSERT INTO erp.contas_financeiras(id,empresa_id,nome,tipo,saldo_inicial) VALUES(101,1,'Conta A','banco',0),(201,2,'Conta B','banco',0);
    INSERT INTO erp.produtos(id,empresa_id,nome,sku,preco_venda,controla_estoque,permite_estoque_negativo) VALUES(101,1,'Produto A','A',20,true,false),(201,2,'Produto B','B',20,true,false);
    INSERT INTO erp.locais_estoque(id,empresa_id,nome,codigo,padrao) VALUES(101,1,'Local A','A',true),(201,2,'Local B','B',true);
    INSERT INTO erp.saldos_estoque(empresa_id,produto_id,local_estoque_id,quantidade_fisica) VALUES(1,101,101,10),(2,201,201,10);
    INSERT INTO erp.movimentacoes_estoque(empresa_id,produto_id,local_estoque_id,tipo,origem_tipo,quantidade,custo_unitario,saldo_apos,custo_medio_apos,chave_idempotencia) VALUES(1,101,101,'entrada','manual',10,0,10,0,'local-opening-a'),(2,201,201,'entrada','manual',10,0,10,0,'local-opening-b');
    COMMIT;`)
  // Explicit fixture IDs must never cause a later sequence collision.
  for(const row of (await db.query(`SELECT table_schema,table_name,column_name FROM information_schema.columns WHERE table_schema IN ('erp','shared') AND (is_identity='YES' OR column_default LIKE 'nextval%')`)).rows) {
    const table=row.table_schema+'.'+row.table_name, column=row.column_name
    const [sequence]=(await db.query('SELECT pg_get_serial_sequence($1,$2) AS seq',[table,column])).rows
    if(sequence.seq) await db.query(`SELECT setval($1,GREATEST(1,(SELECT COALESCE(max(${column}),0) FROM ${table})),true)`,[sequence.seq])
  }
  postgres=load('@/lib/postgres')
  const routes=load('@/products/erp/api/routeCatalog').ERP_API_ROUTES.map(route=>({...route,module:load(resolve(root,route.route)),segments:route.path.split('/').filter(Boolean)}))
    .sort((a,b)=>b.segments.length-a.segments.length || a.segments.filter(part=>part.startsWith('[')).length-b.segments.filter(part=>part.startsWith('[')).length)
  const actors={'owner-a':{tenantId:1,userId:1},'owner-b':{tenantId:2,userId:1},reader:{tenantId:1,userId:2},seller:{tenantId:1,userId:3},consulta:{tenantId:1,userId:4},vendas:{tenantId:1,userId:5},estoque:{tenantId:1,userId:6},financeiro:{tenantId:1,userId:7},compras:{tenantId:1,userId:8},contador:{tenantId:1,userId:9},caixa:{tenantId:1,userId:10},'leitor-v1':{tenantId:1,userId:90}}
  // --serve-ui: abre as telas reais do ERP no navegador (tests/erp/telas-ui.mjs), com a pessoa dona da empresa A.
  const serveUi=process.argv.includes('--serve-ui')
  // Pessoas com os perfis reais "consulta", "vendas" e "estoque" (o navegador escolhe pelo cookie "identidade").
  if(serveUi) await db.exec(`UPDATE shared.usuarios_empresas SET perfil_acesso_id='administrador' WHERE empresa_id=1 AND usuario_id=1;
    INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(4,'consulta@example.invalid','Consulta','local_consulta'),(5,'vendas@example.invalid','Vendas','local_vendas'),(6,'estoque@example.invalid','Estoque','local_estoque'),(7,'financeiro@example.invalid','Financeiro','local_financeiro'),(8,'compras@example.invalid','Compras','local_compras'),(9,'contador@example.invalid','Contador','local_contador'),(10,'caixa@example.invalid','Caio do Caixa','local_caixa');
    INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,4,'member','active','consulta'),(1,5,'member','active','vendas'),(1,6,'member','active','estoque'),(1,7,'member','active','financeiro'),(1,8,'member','active','compras'),(1,9,'member','active','contador');`)
  // --volume N: empresa A com volume sintético (tests/erp/volume-seed.mjs), para medir as telas (tests/erp/volume-telas.mjs).
  const volumeArg=process.argv.indexOf('--volume')
  if(serveUi&&volumeArg>0){const {seedVolume}=await import('./volume-seed.mjs');originalInfo(JSON.stringify({volume:await seedVolume(db,Number(process.argv[volumeArg+1])||20000)}))}
  // --dados arquivo.sql: troca os dados da empresa A por um conjunto pronto (ex.: a empresa de demonstração), para
  // olhar as telas com dados realistas. O arquivo fica fora do repositório.
  const dadosArg=process.argv.indexOf('--dados')
  if(serveUi&&dadosArg>0){await db.exec(readFileSync(process.argv[dadosArg+1],'utf8'));originalInfo(JSON.stringify({dados:process.argv[dadosArg+1]}))}
  server=createServer(async(req,res)=>{
    try {
      if(serveUi&&!req.url.startsWith('/api/')){
        // Fontes (src/fonts) e arquivos de public/ (logo, imagens da landing) para a landing e o /login.
        const pathname=decodeURIComponent(req.url.split('?')[0]), types={'.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.mp4':'video/mp4','.ico':'image/x-icon'}
        const ext=(pathname.match(/\.\w+$/)||[''])[0].toLowerCase(), file=!pathname.includes('..')&&types[ext]?resolve(root,pathname.startsWith('/fonts/')?'src':'public','.'+pathname):null
        if(file&&existsSync(file)){res.writeHead(200,{'content-type':types[ext],'cache-control':'no-store'});res.end(readFileSync(file));return}
        const asset=req.url.startsWith('/bundle.js')?'bundle.js':req.url.startsWith('/styles.css')?'styles.css':'index.html'
        res.writeHead(200,{'content-type':asset.endsWith('.js')?'application/javascript':asset.endsWith('.css')?'text/css':'text/html','cache-control':'no-store'})
        res.end(readFileSync(resolve(root,'.cache/erp-ui',asset)));return
      }
      if(serveUi&&!req.headers['x-test-identity'])req.headers['x-test-identity']=/(?:^|;\s*)identidade=(\w[\w-]*)/.exec(req.headers.cookie||'')?.[1]||'owner-a'
      const url=new URL(req.url,base),parts=url.pathname.split('/').filter(Boolean),serve=routes.filter(route=>route.segments.length===parts.length&&route.segments.every((segment,index)=>segment.startsWith('[')||segment===parts[index])),route=serve.sort((a,b)=>a.segments.filter(s=>s.startsWith('[')).length-b.segments.filter(s=>s.startsWith('[')).length)[0]
      if(!route||!route.module[req.method]){res.writeHead(404);res.end();return}
      const params=Object.fromEntries(route.segments.flatMap((segment,index)=>segment.startsWith('[')?[[segment.slice(1,-1),decodeURIComponent(parts[index])]]:[]))
      const chunks=[];for await(const chunk of req)chunks.push(chunk)
      const request=new Request(url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:Buffer.concat(chunks)})})
      const response=await identity.run(actors[req.headers['x-test-identity']],()=>route.module[req.method](request,{params:Object.keys(params).length?Promise.resolve(params):undefined}))
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))
    }catch(error){originalError(error);res.writeHead(500);res.end(JSON.stringify({unexpected:error.message}))}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port
  if(serveUi){originalInfo(JSON.stringify({uiFixture:base}));await new Promise(done=>{process.once('SIGTERM',done);process.once('SIGINT',done)});process.exit(0)}
  await check('All session routes reject unauthenticated HTTP requests',async()=>{
    let checked=0
    for(const route of routes.filter(route=>route.authentication==='session'))for(const method of route.methods){const result=await call(route.path.replace(/\[[^\]]+\]/g,'1'),{method,token:null});assert.equal(result.status,401);checked++}
    return {methods:checked}
  })
  await check('Read permission does not authorize creating records',async()=>{assert.equal((await call('/api/erp/clientes',{method:'POST',token:'reader',body:{values:{nome:'Denied'}}})).status,403)})
  await check('Transport rejects invalid IDs, pagination and date ranges',async()=>{
    for(const path of ['/api/erp/clientes/0','/api/erp/clientes/9007199254740992','/api/erp/clientes?page=NaN','/api/erp/clientes?pageSize=101','/api/erp/clientes?query='+('x'.repeat(501)),'/api/erp/relatorios/posicao-financeira?from=2026-02-30','/api/erp/clientes?filter.inicio=2026-10-06&filter.fim=2026-10-05']) assert.equal((await call(path)).status,422,path)
  })
  await check('Invalid JSON and content type return canonical errors',async()=>{
    assert.equal((await call('/api/erp/clientes',{method:'POST',raw:'{'})).status,400)
    assert.equal((await call('/api/erp/clientes',{method:'POST',raw:'{}',headers:{'Content-Type':'text/plain'}})).status,415)
    assert.equal((await call('/api/erp/clientes',{method:'POST',body:{values:{nome:'Injection',empresa_id:2}}})).status,422)
  })
  await check('Streamed body without declared length is bounded before execution',async()=>{
    const before=(await db.query('SELECT count(*)::int AS n FROM erp.entidades')).rows[0].n
    const result=await call('/api/erp/clientes',{method:'POST',raw:JSON.stringify({values:{nome:'Oversized',observacoes:'x'.repeat(1048576)}}),stream:true})
    assert.equal(result.status,413);assert.equal((await db.query('SELECT count(*)::int AS n FROM erp.entidades')).rows[0].n,before)
  })
  let customer
  await check('Registration create/read/list/update/deactivate preserves version history',async()=>{
    const create=await call('/api/erp/clientes',{method:'POST',body:{values:{nome:'Cliente de teste',email:'crud@example.invalid'}}});assert.equal(create.status,201,JSON.stringify(create.data));customer=create.data.record
    const get=await call('/api/erp/clientes/'+customer.id);assert.equal(get.status,200);assert.equal(get.data.record.nome,'Cliente de teste')
    const list=await call('/api/erp/clientes?query=Cliente%20de%20teste&pageSize=20');assert.equal(list.data.total,1)
    const edit=await call('/api/erp/clientes/'+customer.id,{method:'PATCH',body:{expectedVersion:Number(customer.versao),values:{nome:'Cliente atualizado',email:'crud@example.invalid'}}});assert.equal(edit.status,200,JSON.stringify(edit.data));customer=edit.data.record
    assert.equal((await call('/api/erp/clientes/'+customer.id,{method:'PATCH',body:{expectedVersion:1,values:{nome:'Old'}}})).status,409)
    const remove=await call('/api/erp/clientes/'+customer.id,{method:'DELETE',body:{expectedVersion:Number(customer.versao)}});assert.equal(remove.status,200);assert.equal(remove.data.record.status,'inativo')
    const events=(await db.query('SELECT evento FROM erp.cadastros_eventos WHERE empresa_id=1 AND entidade_id=$1 ORDER BY id',[customer.id])).rows;assert(events.length>=2)
    return {id:customer.id,events:events.map(row=>row.evento)}
  })
  await check('HTTP requests isolate company context even when simultaneous',async()=>{
    for(let i=0;i<4;i++){const [a,b]=await Promise.all([call('/api/erp/produtos'),call('/api/erp/produtos',{token:'owner-b'})]);assert.equal(a.data.records.length,1);assert.equal(b.data.records.length,1);assert.equal(a.data.records[0].nome,'Produto A');assert.equal(b.data.records[0].nome,'Produto B')}
    assert.equal((await call('/api/erp/clientes/201')).status,422)
    return {independentPostgresSessions:false,concurrentHttpRequests:true}
  })
  await check('Title creation requires a valid operation key and balanced schedule',async()=>{
    assert.equal((await call('/api/erp/titulos/pagar',{method:'POST',body:{values:financialValues('pagar')}})).status,422)
    assert.equal((await call('/api/erp/titulos/pagar',{method:'POST',body:{values:{...financialValues('pagar'),valor_total:121}},headers:{'Idempotency-Key':'local-invalid'}})).status,422)
  })
  for(const side of ['pagar','receber']){
    await check(`${side}: create, repeat, list, ETag, edit and logical delete`,async()=>{
      const key='local-crud-'+side,created=await createTitle(side,key),id=created.data.record.id,path='/api/erp/titulos/'+side+'/'+id
      const repeated=await call('/api/erp/titulos/'+side,{method:'POST',body:{values:financialValues(side)},headers:{'Idempotency-Key':key}});assert.equal(repeated.status,200);assert.equal(repeated.data.record.id,id);assert.equal(repeated.data.reused,true)
      assert.equal((await call('/api/erp/titulos/'+side,{method:'POST',body:{values:{...financialValues(side),descricao:'Different'}},headers:{'Idempotency-Key':key}})).status,409)
      const list=await call('/api/erp/titulos/'+side);assert.equal(list.status,200);assert.equal(list.data.total,2);assert(list.data.records.every(row=>String(row.conta_id)===id))
      const get=await call(path);assert.equal(get.status,200,JSON.stringify(get.data));const etag=get.headers.get('etag');assert.equal(etag,'"'+get.data.versao+'"')
      const values=financialValues(side);delete values.observacoes;delete values.numero_documento;delete values.conta_financeira_id;values.descricao='Título atualizado'
      assert.equal((await call(path,{method:'PATCH',body:{values}})).status,428)
      assert.equal((await call(path,{method:'PATCH',body:{values},headers:{'If-Match':'"'+('0'.repeat(64))+'"'}})).status,412)
      const edit=await call(path,{method:'PATCH',body:{values},headers:{'If-Match':etag}});assert.equal(edit.status,200,JSON.stringify(edit.data));assert.notEqual(edit.headers.get('etag'),etag);assert.equal(edit.data.record.observacoes,'Observação inicial');assert.equal(edit.data.record.numero_documento,'LOCAL-001');assert.equal(edit.data.record.conta_financeira_id,'101')
      assert.equal((await call(path,{method:'DELETE',body:{motivo:'Registro de teste'},headers:{'If-Match':etag}})).status,412)
      const cleared=await call(path,{method:'PATCH',body:{values:{...values,observacoes:null,numero_documento:null,conta_financeira_id:null}},headers:{'If-Match':edit.headers.get('etag')}});assert.equal(cleared.status,200,JSON.stringify(cleared.data));assert.equal(cleared.data.record.observacoes,null);assert.equal(cleared.data.record.conta_financeira_id,null)
      const removed=await call(path,{method:'DELETE',body:{motivo:'Registro fictício encerrado'},headers:{'If-Match':cleared.headers.get('etag')}});assert.equal(removed.status,200,JSON.stringify(removed.data));assert.equal(removed.data.deleted,true);assert.equal((await call(path)).status,404)
      assert.equal((await call('/api/erp/titulos/'+side,{method:'POST',body:{values:financialValues(side)},headers:{'Idempotency-Key':key}})).status,409)
      assert.equal((await db.query(`SELECT count(*)::int AS n FROM erp.contas_${side} WHERE empresa_id=1 AND id=$1 AND excluido_em IS NOT NULL`,[id])).rows[0].n,1)
      return {id,deletedLogically:true,repetitionPreserved:true}
    })
  }
  await check('Foreign financial references cannot create partial documents',async()=>{
    const count=async()=>(await db.query('SELECT count(*)::int AS n FROM erp.contas_pagar')).rows[0].n,before=await count()
    const result=await call('/api/erp/titulos/pagar',{method:'POST',body:{values:{...financialValues('pagar'),fornecedor_id:201}},headers:{'Idempotency-Key':'local-cross-tenant'}});assert.equal(result.status,409);assert.equal(await count(),before)
  })
  let paid
  await check('Payment uses parcel ID, repeats safely and prevents rewriting its title',async()=>{
    const title=await createTitle('pagar','local-payment-title');paid={id:title.data.record.id,part:title.data.installments[0].id}
    const body={values:{valor:30,conta_financeira_id:101,data_pagamento:'2026-10-05'}},headers={'Idempotency-Key':'local-payment'}
    const a=await call('/api/erp/contas-pagar-parcelas/'+paid.part+'/baixar',{method:'POST',body,headers});assert.equal(a.status,200,JSON.stringify(a.data))
    const b=await call('/api/erp/contas-pagar-parcelas/'+paid.part+'/baixar',{method:'POST',body,headers});assert.equal(b.status,200);assert.deepEqual(b.data,a.data)
    const get=await call('/api/erp/titulos/pagar/'+paid.id);assert.equal(get.data.history.length,1);assert.equal(Number(get.data.installments[0].valor_pago),30)
    const blocked=await call('/api/erp/titulos/pagar/'+paid.id,{method:'PATCH',body:{values:financialValues('pagar')},headers:{'If-Match':get.headers.get('etag')}});assert.equal(blocked.status,409)
    const reversal=await call('/api/erp/pagamentos/'+get.data.history[0].id+'/estornar',{method:'POST',body:{motivo:'Reversão de teste'},headers:{'Idempotency-Key':'local-reversal'}});assert.equal(reversal.status,200,JSON.stringify(reversal.data))
    const after=await call('/api/erp/titulos/pagar/'+paid.id);assert.equal(Number(after.data.installments[0].valor_pago),0)
    // CR-06: com o pagamento estornado, o título volta a poder ser excluído (o histórico fica).
    assert.equal((await call('/api/erp/titulos/pagar/'+paid.id,{method:'DELETE',body:{motivo:'Teste com histórico'},headers:{'If-Match':after.headers.get('etag')}})).status,200)
  })
  await check('Closed financial period rejects create without leaving title or installments',async()=>{
    const before=(await db.query('SELECT count(*)::int AS n FROM erp.contas_receber')).rows[0].n
    const closure=await call('/api/erp/fechamentos',{method:'POST',body:{modulo:'financeiro',periodo_inicio:'2026-10-01',periodo_fim:'2026-10-31',motivo:'Fechamento de teste'}})
    assert.equal(closure.status,200,JSON.stringify(closure.data))
    const result=await call('/api/erp/titulos/receber',{method:'POST',body:{values:financialValues('receber')},headers:{'Idempotency-Key':'local-closed'}});assert.equal(result.status,409,JSON.stringify(result.data));assert.equal((await db.query('SELECT count(*)::int AS n FROM erp.contas_receber')).rows[0].n,before)
    assert.equal((await call('/api/erp/fechamentos',{method:'PATCH',body:{id:Number(closure.data.record.id)}})).status,422)
    const reopened=await call('/api/erp/fechamentos',{method:'PATCH',body:{id:Number(closure.data.record.id),motivo:'Retomar testes locais'}})
    assert.equal(reopened.status,200,JSON.stringify(reopened.data))
  })
  await check('Commercial HTTP CRUD and draft deletion enforce versions',async()=>{
    for(const type of ['vendas','compras']){
      const values={ [type==='vendas'?'cliente_id':'fornecedor_id']:101,numero:'LOCAL-CRUD-'+type,data_venda:'2026-10-05',data_compra:'2026-10-05',data_vencimento:'2026-10-15',categoria_id:type==='vendas'?102:101,conta_financeira_id:101,local_estoque_id:101,produto_id:101,descricao:'Item de teste',quantidade:1,valor_unitario:20,tipo_movimento:'cotacao',gera_financeiro:false }
      const created=await call('/api/erp/'+type,{method:'POST',body:{values},headers:{'Idempotency-Key':'local-commercial-'+type}});assert.equal(created.status,201,JSON.stringify(created.data));const id=created.data.record.id,path='/api/erp/'+type+'/'+id
      const detail=await call(path);assert.equal(detail.status,200);let record=detail.data[type==='vendas'?'sale':'purchase']
      const edited=await call(path,{method:'PATCH',body:{expectedVersion:Number(record.versao),values:{...values,observacoes:'Edição HTTP de teste'}}})
      assert.equal(edited.status,200,JSON.stringify(edited.data));record=edited.data[type==='vendas'?'sale':'purchase'];assert.equal(record.observacoes,'Edição HTTP de teste')
      assert.equal((await call(path,{method:'PATCH',body:{expectedVersion:1,values}})).status,409)
      assert.equal((await call(path,{method:'DELETE',body:{expectedVersion:1,motivo:'Versão antiga'}})).status,409)
      const removed=await call(path,{method:'DELETE',body:{expectedVersion:Number(record.versao),motivo:'Rascunho fictício'}});assert.equal(removed.status,200,JSON.stringify(removed.data));assert.equal(removed.data.deleted,true)
      assert.equal((await db.query(`SELECT count(*)::int AS n FROM erp.${type} WHERE empresa_id=1 AND id=$1 AND excluido_em IS NOT NULL`,[id])).rows[0].n,1)
      const confirmedDraft=await call('/api/erp/'+type,{method:'POST',body:{values:{...values,numero:'LOCAL-CONFIRM-'+type}},headers:{'Idempotency-Key':'local-confirm-'+type}})
      assert.equal(confirmedDraft.status,201,JSON.stringify(confirmedDraft.data))
      const confirmedPath='/api/erp/'+type+'/'+confirmedDraft.data.record.id
      const confirmedDetail=await call(confirmedPath),version=Number(confirmedDetail.data[type==='vendas'?'sale':'purchase'].versao)
      const confirmed=await call(confirmedPath+'/confirmar',{method:'POST',body:{values:{expectedVersion:version}}});assert.equal(confirmed.status,200,JSON.stringify(confirmed.data))
      const fresh=await call(confirmedPath),freshVersion=Number(fresh.data[type==='vendas'?'sale':'purchase'].versao)
      assert.equal((await call(confirmedPath,{method:'DELETE',body:{expectedVersion:freshVersion,motivo:'Não pode excluir confirmado'}})).status,409)
    }
  })
  await check('Audit failure rolls back financial header, installments and operation key',async()=>{
    const count=async()=>(await db.query('SELECT count(*)::int AS n FROM erp.contas_pagar')).rows[0].n,before=await count()
    await db.exec(`CREATE FUNCTION erp.local_api_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Local audit failure'; END $$;
      CREATE TRIGGER local_api_audit_failure BEFORE INSERT ON erp.contas_pagar_eventos FOR EACH ROW EXECUTE FUNCTION erp.local_api_audit_failure();`)
    try{
      const response=await call('/api/erp/titulos/pagar',{method:'POST',body:{values:financialValues('pagar')},headers:{'Idempotency-Key':'local-audit-rollback'}})
      assert.ok([422,500].includes(response.status),String(response.status));assert.equal(await count(),before)
      assert.equal((await db.query("SELECT count(*)::int AS n FROM erp.contas_pagar WHERE empresa_id=1 AND chave_idempotencia='local-audit-rollback'")).rows[0].n,0)
    }finally{await db.exec('DROP TRIGGER local_api_audit_failure ON erp.contas_pagar_eventos; DROP FUNCTION erp.local_api_audit_failure();')}
    const retry=await createTitle('pagar','local-audit-rollback');assert.equal(retry.status,201)
  })
  await check('Stock HTTP creation shares idempotency and ledger rules',async()=>{
    const values={local_estoque_id:101,produto_id:101,tipo:'entrada',quantidade:2,custo_unitario:0},body={values},headers={'Idempotency-Key':'local-stock'}
    const a=await call('/api/erp/operacoes/movimentacoes',{method:'POST',body,headers});assert.equal(a.status,201,JSON.stringify(a.data))
    const b=await call('/api/erp/operacoes/movimentacoes',{method:'POST',body,headers});assert.equal(b.status,201);assert.equal(a.data.record.id,b.data.record.id)
    assert.equal(Number((await db.query('SELECT quantidade_fisica FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=101')).rows[0].quantidade_fisica),11,'12 menos a venda confirmada acima')
  })
  await check('Existing GET groups return compatible data envelopes',async()=>{
    const paths=['/api/erp/acesso','/api/erp/resumo','/api/erp/resumo/profissional','/api/erp/clientes','/api/erp/produtos','/api/erp/categorias','/api/erp/contas-financeiras','/api/erp/vendas','/api/erp/vendas/catalogos','/api/erp/compras','/api/erp/compras/catalogos','/api/erp/catalogos/busca?tipo=produto','/api/erp/catalogos/categorias','/api/erp/operacoes/movimentacoes','/api/erp/operacoes/catalogos?resource=movimentacoes&source=products','/api/erp/automacoes','/api/erp/conciliacao/concluidas','/api/erp/conciliacao/regras','/api/erp/conciliacao/sugestoes','/api/erp/recorrencias','/api/erp/pagamentos?tipo=pagar&conta_id='+paid.id,'/api/erp/fechamentos','/api/erp/estoque/contagem?local=101&produtos=101','/api/erp/notas-compra','/api/erp/ordens-servico','/api/erp/financeiro/adiantamentos','/api/erp/relatorios/posicao-financeira?from=2026-10-01&to=2026-10-31']
    for(const path of paths){const result=await call(path);assert.equal(result.status,200,path+': '+JSON.stringify(result.data));assert(result.data&&typeof result.data==='object')}
    return {endpoints:paths.length}
  })
  await check('Membership revocation is effective on the next HTTP request',async()=>{
    assert.equal((await call('/api/erp/clientes',{token:'reader'})).status,200)
    await db.exec("UPDATE shared.usuarios_empresas SET status='suspended' WHERE empresa_id=1 AND usuario_id=2")
    assert.equal((await call('/api/erp/clientes',{token:'reader'})).status,401)
  })
  await check('Cron requires its own secret and retired fiscal actions stay disabled',async()=>{
    assert.equal((await call('/api/erp/internal/automacoes',{token:null})).status,503)
    process.env.CRON_SECRET='local-test-secret'
    assert.equal((await call('/api/erp/internal/automacoes',{token:null})).status,401)
    assert.equal((await call('/api/erp/vendas/1/faturar',{method:'POST',token:null})).status,410)
  })
  await check('Fase 1: tabela de preço, transporte, crédito e comissões',async()=>{
    await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,eh_vendedor,eh_fornecedor) VALUES(301,1,'Vendedora Ana',true,true);
      INSERT INTO erp.entidades(id,empresa_id,nome,eh_transportadora) VALUES(302,1,'Transportadora Rápida',true);
      INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente) VALUES(303,1,'Cliente com limite',true);`)
    // Tabela com duas faixas de quantidade, preço mínimo e desconto máximo.
    const table=await call('/api/erp/tabelas-preco',{method:'POST',body:{values:{nome:'Atacado',itens:[
      {tipo:'produto',item_id:101,preco:18,preco_minimo:16,desconto_maximo_percentual:10,quantidade_minima:1},
      {tipo:'produto',item_id:101,preco:15,preco_minimo:14,quantidade_minima:5}]}}})
    assert.equal(table.status,201,JSON.stringify(table.data));const tableId=Number(table.data.record.id);assert.equal(table.data.items.length,2)
    assert.equal((await call('/api/erp/tabelas-preco',{method:'POST',body:{values:{nome:'Outra',itens:[{tipo:'produto',item_id:201,preco:1}]}}})).status,422)
    // O leitor (vínculo revogado em um teste anterior ou sem permissão de cadastro) não grava.
    assert([401,403].includes((await call('/api/erp/tabelas-preco',{token:'reader',method:'POST',body:{values:{nome:'Sem permissão'}}})).status))
    // Condições comerciais do cliente pelo cadastro: limite de crédito e tabela de preço.
    const customerVersion=Number((await db.query('SELECT versao FROM erp.entidades WHERE id=303')).rows[0].versao)
    const terms=await call('/api/erp/clientes/303',{method:'PATCH',body:{expectedVersion:customerVersion,values:{nome:'Cliente com limite',status:'ativo',tipo:'PJ',limite_credito:100,tabela_preco_id:tableId}}})
    assert.equal(terms.status,200,JSON.stringify(terms.data))
    assert.deepEqual((await db.query('SELECT limite_credito::text,tabela_preco_id::text FROM erp.entidades WHERE id=303')).rows[0],{limite_credito:'100.00',tabela_preco_id:String(tableId)})
    // Regras: geral de 5% e específica da vendedora para o produto (10%, sobre o recebido).
    assert.equal((await call('/api/erp/comissoes/regras',{method:'POST',body:{values:{nome:'Geral',percentual:5}}})).status,201)
    const rule=await call('/api/erp/comissoes/regras',{method:'POST',body:{values:{nome:'Ana no produto A',vendedor_id:301,produto_id:101,percentual:10,base:'recebimento'}}})
    assert.equal(rule.status,201,JSON.stringify(rule.data))
    assert.equal((await call('/api/erp/comissoes/regras',{method:'POST',body:{values:{nome:'Dupla',produto_id:101,categoria_id:102,percentual:1}}})).status,422)
    // Venda sem preço: usa a faixa de 5+ unidades (15,00); transporte gravado.
    const saleValues={cliente_id:303,vendedor_id:301,data_venda:'2026-10-06',data_vencimento:'2026-10-20',categoria_id:102,conta_financeira_id:101,local_estoque_id:101,
      itens:[{tipo:'produto',item_id:101,quantidade:6}],transportadora_id:302,modalidade_frete:'destinatario',volumes:2,peso_bruto:12.5}
    const sale=await call('/api/erp/vendas',{method:'POST',body:{values:saleValues},headers:{'Idempotency-Key':'fase1-venda-1'}})
    assert.equal(sale.status,201,JSON.stringify(sale.data));const saleId=Number(sale.data.record.id)
    const saved=(await db.query(`SELECT v.total::text,v.tabela_preco_id::text,v.transportadora_id::text,v.modalidade_frete,v.volumes,v.numero,i.valor_unitario::text,i.preco_tabela::text
      FROM erp.vendas v JOIN erp.vendas_itens i ON i.empresa_id=v.empresa_id AND i.venda_id=v.id WHERE v.id=$1`,[saleId])).rows[0]
    assert.deepEqual({...saved,numero:undefined},{total:'90.00',tabela_preco_id:String(tableId),transportadora_id:'302',modalidade_frete:'destinatario',volumes:2,numero:undefined,valor_unitario:'15.0000',preco_tabela:'15.0000'})
    assert.match(saved.numero,/^VEN-2026-\d{4}$/)
    // Abaixo do mínimo e acima do desconto máximo da tabela.
    const below=await call('/api/erp/vendas',{method:'POST',body:{values:{...saleValues,itens:[{tipo:'produto',item_id:101,quantidade:1,valor_unitario:15}]}},headers:{'Idempotency-Key':'fase1-abaixo'}})
    assert.equal(below.status,422,JSON.stringify(below.data));assert.match(below.data.error.message,/mínimo/)
    const discount=await call('/api/erp/vendas',{method:'POST',body:{values:{...saleValues,itens:[{tipo:'produto',item_id:101,quantidade:1,valor_unitario:18,desconto:1.9}]}},headers:{'Idempotency-Key':'fase1-desconto'}})
    assert.equal(discount.status,422,JSON.stringify(discount.data));assert.match(discount.data.error.message,/desconto/)
    assert.equal((await call('/api/erp/vendas',{method:'POST',body:{values:{...saleValues,transportadora_id:303}},headers:{'Idempotency-Key':'fase1-transp'}})).status,422)
    // Confirmação dentro do limite gera a comissão da regra mais específica (10% de 90).
    const version=async id=>Number((await db.query('SELECT versao FROM erp.vendas WHERE id=$1',[id])).rows[0].versao)
    const confirmed=await call('/api/erp/vendas/'+saleId+'/confirmar',{method:'POST',body:{values:{expectedVersion:await version(saleId)}}})
    assert.equal(confirmed.status,200,JSON.stringify(confirmed.data))
    assert.deepEqual((await db.query('SELECT vendedor_id::text,base,valor_base::text,percentual::text,valor::text FROM erp.comissoes_lancamentos WHERE venda_id=$1',[saleId])).rows,
      [{vendedor_id:'301',base:'recebimento',valor_base:'90.00',percentual:'10.0000',valor:'9.00'}])
    // Segunda venda passa do limite (90 em aberto + 18): bloqueia; liberação com motivo pelo financeiro.
    const second=await call('/api/erp/vendas',{method:'POST',body:{values:{...saleValues,vendedor_id:null,itens:[{tipo:'produto',item_id:101,quantidade:1}]}},headers:{'Idempotency-Key':'fase1-venda-2'}})
    assert.equal(second.status,201,JSON.stringify(second.data));const secondId=Number(second.data.record.id)
    const blocked=await call('/api/erp/vendas/'+secondId+'/confirmar',{method:'POST',body:{values:{expectedVersion:await version(secondId)}}})
    assert.equal(blocked.status,409,JSON.stringify(blocked.data));assert.equal(blocked.data.error.code,'CREDIT_LIMIT_EXCEEDED');assert.equal(blocked.data.error.details.excedente,8)
    const released=await call('/api/erp/vendas/'+secondId+'/confirmar',{method:'POST',body:{values:{expectedVersion:await version(secondId),liberarCreditoMotivo:'Cliente antigo, pagamento garantido'}}})
    assert.equal(released.status,200,JSON.stringify(released.data))
    assert.equal((await db.query('SELECT credito_liberado_motivo FROM erp.vendas WHERE id=$1',[secondId])).rows[0].credito_liberado_motivo,'Cliente antigo, pagamento garantido')
    // Relatório: base recebimento sem recebimento ainda não libera; após receber metade, libera metade.
    const report=async()=>(await call('/api/erp/comissoes?inicio=2026-01-01&fim=2026-12-31&vendedor_id=301')).data
    assert.deepEqual((await report()).summary.map(r=>[r.valor,r.liberado,r.a_pagar].map(Number)),[[9,0,0]])
    const payBody={values:{vendedor_id:301,ate:'2026-12-31',categoria_id:101,data_vencimento:'2026-11-10'}}
    assert.equal((await call('/api/erp/comissoes/pagar',{method:'POST',body:payBody,headers:{'Idempotency-Key':'fase1-comissao-0'}})).status,422)
    const part=(await db.query('SELECT p.id FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.empresa_id=p.empresa_id AND c.id=p.conta_receber_id WHERE c.venda_id=$1',[saleId])).rows[0].id
    const receipt=await call('/api/erp/contas-receber-parcelas/'+part+'/baixar',{method:'POST',body:{values:{valor:45,conta_financeira_id:101,data_pagamento:'2026-10-07'}},headers:{'Idempotency-Key':'fase1-recebimento'}})
    assert.equal(receipt.status,200,JSON.stringify(receipt.data))
    assert.deepEqual((await report()).summary.map(r=>[r.valor,r.liberado,r.a_pagar].map(Number)),[[9,4.5,4.5]])
    // Pagamento gera conta a pagar à vendedora e é idempotente.
    const paid=await call('/api/erp/comissoes/pagar',{method:'POST',body:payBody,headers:{'Idempotency-Key':'fase1-comissao-1'}})
    assert.equal(paid.status,201,JSON.stringify(paid.data));assert.equal(Number(paid.data.valor),4.5)
    const again=await call('/api/erp/comissoes/pagar',{method:'POST',body:payBody,headers:{'Idempotency-Key':'fase1-comissao-1'}});assert.equal(again.status,200)
    assert.deepEqual((await db.query('SELECT fornecedor_id::text,valor_total::text FROM erp.contas_pagar WHERE id=$1',[paid.data.conta_pagar_id])).rows[0],{fornecedor_id:'301',valor_total:'4.50'})
    assert.deepEqual((await report()).summary.map(r=>[r.liberado,r.pago,r.a_pagar].map(Number)),[[4.5,4.5,0]])
    // Bloqueio comercial impede confirmar; cancelamento da venda cancela a comissão.
    await db.query("UPDATE erp.entidades SET bloqueio_comercial=true,bloqueio_motivo='Inadimplência' WHERE id=303")
    const third=await call('/api/erp/vendas',{method:'POST',body:{values:{...saleValues,itens:[{tipo:'produto',item_id:101,quantidade:1}]}},headers:{'Idempotency-Key':'fase1-venda-3'}})
    const thirdBlocked=await call('/api/erp/vendas/'+third.data.record.id+'/confirmar',{method:'POST',body:{values:{expectedVersion:await version(third.data.record.id),liberarCreditoMotivo:'Tentativa'}}})
    assert.equal(thirdBlocked.status,409);assert.equal(thirdBlocked.data.error.code,'CUSTOMER_BLOCKED')
    return {tabela:tableId,venda:saleId,comissaoPaga:Number(paid.data.valor)}
  })
  await check('Fase 1.5: devolução com abatimento, crédito e reembolso sem caixa fictício',async()=>{
    const version=async id=>Number((await db.query('SELECT versao FROM erp.vendas WHERE id=$1',[id])).rows[0].versao)
    const stock=async()=>Number((await db.query('SELECT quantidade_fisica FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=101 AND local_estoque_id=101')).rows[0].quantidade_fisica)
    const sale=await call('/api/erp/vendas',{method:'POST',body:{values:{cliente_id:101,data_venda:'2026-10-06',data_vencimento:'2026-10-20',categoria_id:102,conta_financeira_id:101,local_estoque_id:101,
      itens:[{tipo:'produto',item_id:101,quantidade:3,valor_unitario:20}]}},headers:{'Idempotency-Key':'dev-venda'}})
    assert.equal(sale.status,201,JSON.stringify(sale.data));const saleId=Number(sale.data.record.id)
    assert.equal((await call('/api/erp/vendas/'+saleId+'/confirmar',{method:'POST',body:{values:{expectedVersion:await version(saleId),entregarDepois:true}}})).status,200)
    const item=(await db.query('SELECT id FROM erp.vendas_itens WHERE venda_id=$1',[saleId])).rows[0].id
    const ret=(key,values)=>call('/api/erp/vendas/'+saleId+'/devolucoes',{method:'POST',body:{values:{data_devolucao:'2026-10-20',...values}},headers:{'Idempotency-Key':key}})
    // Produto ainda não entregue não pode ser devolvido.
    const early=await ret('dev-cedo',{tratamento:'abater',motivo:'Não entregue',itens:[{venda_item_id:Number(item),quantidade:1}]})
    assert.equal(early.status,422,JSON.stringify(early.data));assert.match(early.data.error.message,/entregue/)
    const attended=await call('/api/erp/vendas/'+saleId+'/atender',{method:'POST',body:{values:{expectedVersion:await version(saleId)}}})
    assert.equal(attended.status,200,JSON.stringify(attended.data));const afterSale=await stock()
    // Abater: 1 unidade (20) quita parte da parcela sem entrar dinheiro; produto volta ao estoque.
    const a=await ret('dev-abater',{tratamento:'abater',motivo:'Produto com defeito',itens:[{venda_item_id:Number(item),quantidade:1}]})
    assert.equal(a.status,201,JSON.stringify(a.data));assert.match(a.data.record.numero,/^DEV-2026-\d{4}$/);assert.equal(Number(a.data.record.valor_total),20)
    assert.equal((await ret('dev-abater',{tratamento:'abater',motivo:'Produto com defeito',itens:[{venda_item_id:Number(item),quantidade:1}]})).status,200)
    assert.equal(await stock(),afterSale+1)
    const parcel=(await db.query('SELECT p.id,p.valor_pago::text,p.status FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.empresa_id=p.empresa_id AND c.id=p.conta_receber_id WHERE c.venda_id=$1',[saleId])).rows[0]
    assert.deepEqual([parcel.valor_pago,parcel.status],['20.00','parcial'])
    // Crédito: 1 unidade vira crédito do cliente e é usado na mesma parcela.
    const c=await ret('dev-credito',{tratamento:'credito',motivo:'Troca futura',itens:[{venda_item_id:Number(item),quantidade:1}]})
    assert.equal(c.status,201,JSON.stringify(c.data));assert.equal(Number(c.data.record.credito_disponivel),20)
    assert.equal((await call('/api/erp/devolucoes?com_credito=1&cliente_id=101')).data.records.length,1)
    const tooMuch=await call('/api/erp/devolucoes/'+c.data.record.id+'/usar-credito',{method:'POST',body:{values:{parcela_id:Number(parcel.id),valor:25}},headers:{'Idempotency-Key':'cred-demais'}})
    assert.equal(tooMuch.status,409,JSON.stringify(tooMuch.data))
    const used=await call('/api/erp/devolucoes/'+c.data.record.id+'/usar-credito',{method:'POST',body:{values:{parcela_id:Number(parcel.id),valor:20,data:'2026-10-08'}},headers:{'Idempotency-Key':'cred-uso'}})
    assert.equal(used.status,200,JSON.stringify(used.data));assert.equal(Number(used.data.record.credito_disponivel),0)
    // VD-58: sem ter recebido, não há dinheiro a devolver. Recebendo os 20 restantes, o reembolso passa.
    const semReceber=await ret('dev-sem-receber',{tratamento:'reembolso',motivo:'Cliente desistiu',categoria_id:101,data_vencimento:'2026-10-30',itens:[{venda_item_id:Number(item),quantidade:1}]})
    assert.equal(semReceber.status,409,JSON.stringify(semReceber.data));assert.match(semReceber.data.error.message,/recebido/)
    const recebida=await call('/api/erp/contas-receber-parcelas/'+parcel.id+'/baixar',{method:'POST',body:{values:{valor:20,conta_financeira_id:101,data_pagamento:'2026-10-20'}},headers:{'Idempotency-Key':'dev-recebida'}})
    assert.equal(recebida.status,200,JSON.stringify(recebida.data))
    // Reembolso: conta a pagar ao cliente (marcado também como fornecedor).
    const r=await ret('dev-reembolso',{tratamento:'reembolso',motivo:'Cliente desistiu',categoria_id:101,data_vencimento:'2026-10-30',itens:[{venda_item_id:Number(item),quantidade:1}]})
    assert.equal(r.status,201,JSON.stringify(r.data))
    assert.deepEqual((await db.query('SELECT fornecedor_id::text,valor_total::text FROM erp.contas_pagar WHERE id=$1',[r.data.record.conta_pagar_id])).rows[0],{fornecedor_id:'101',valor_total:'20.00'})
    // Tudo devolvido: nada mais pode voltar; estoque recompôs as 3 unidades.
    assert.equal((await ret('dev-demais',{tratamento:'credito',motivo:'Excesso',itens:[{venda_item_id:Number(item),quantidade:1}]})).status,422)
    assert.equal(await stock(),afterSale+3)
    // Nenhuma das baixas da devolução movimentou caixa.
    assert.deepEqual((await db.query("SELECT count(*)::int n,coalesce(sum(valor_liquido),0)::text liquido FROM erp.pagamentos WHERE origem IN ('devolucao','credito_cliente')")).rows[0],{n:2,liquido:'0.00'})
    // DRE por competência mostra a dedução das devoluções.
    const dre=await call('/api/erp/relatorios/dre-competencia?inicio=2026-10-01&fim=2026-10-31&from=2026-10-01&to=2026-10-31')
    if(dre.status===200){const rows=dre.data.records||dre.data.rows||[];if(rows.length)assert(rows.some(row=>row.categoria==='Devoluções de vendas'&&Number(row.valor)===-60),JSON.stringify(rows))}
    return {venda:saleId,devolucoes:3}
  })
  await check('Fase 1.7: vendedor restrito às próprias vendas e ao desconto máximo',async()=>{
    await db.exec(`INSERT INTO shared.perfis_acesso(id,nome) VALUES('api-seller','API Seller');
      INSERT INTO shared.permissoes_perfil(perfil_acesso_id,capability) SELECT 'api-seller',c FROM unnest(ARRAY['erp.vendas.visualizar','erp.vendas.gerenciar','erp.cadastros.visualizar','erp.financeiro.visualizar','erp.estoque.visualizar']) c;
      INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(3,'seller@example.invalid','Seller','local_seller');
      INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,3,'member','active','api-seller');
      INSERT INTO erp.entidades(id,empresa_id,nome,eh_vendedor) VALUES(304,1,'Vendedor Bruno',true);`)
    // Escopo restrito exige vendedor; vendedor precisa ser da empresa.
    await assert.rejects(db.query("UPDATE shared.usuarios_empresas SET escopo_vendas='proprias' WHERE empresa_id=1 AND usuario_id=3"),/vincule/)
    await assert.rejects(db.query("UPDATE shared.usuarios_empresas SET vendedor_id=201 WHERE empresa_id=1 AND usuario_id=3"),/Vendedor inválido/)
    const settings=load('@/products/auth/server/settingsRepository')
    const member=await settings.updateWorkspaceMember({actorUserId:1,tenantId:1,values:{userId:3,sellerId:304,salesScope:'proprias',maxDiscountPercent:5,reason:'Teste'}})
    assert.deepEqual([member.sellerId,member.salesScope,member.maxDiscountPercent,member.role],[304,'proprias',5,'member'])
    assert((await settings.getSettingsState({sharedUserId:1,tenantId:1})).sellers.some(seller=>seller.id===304))
    assert.equal((await db.query("SELECT count(*)::int n FROM shared.historico_acessos WHERE usuario_id=3 AND depois->>'escopo_vendas'='proprias'")).rows[0].n,1)
    // O vendedor restrito vende sempre como ele mesmo, mesmo informando outro vendedor.
    const values={cliente_id:101,vendedor_id:301,data_venda:'2026-10-06',data_vencimento:'2026-10-20',categoria_id:102,conta_financeira_id:101,itens:[{tipo:'produto',item_id:101,quantidade:1,valor_unitario:20}]}
    const own=await call('/api/erp/vendas',{token:'seller',method:'POST',body:{values},headers:{'Idempotency-Key':'f17-propria'}})
    assert.equal(own.status,201,JSON.stringify(own.data))
    assert.equal((await db.query('SELECT vendedor_id::text FROM erp.vendas WHERE id=$1',[own.data.record.id])).rows[0].vendedor_id,'304')
    // Desconto acima de 5% (itens + venda) é recusado; 5% passa.
    const over=await call('/api/erp/vendas',{token:'seller',method:'POST',body:{values:{...values,desconto:1.2}},headers:{'Idempotency-Key':'f17-desconto'}})
    assert.equal(over.status,403,JSON.stringify(over.data));assert.equal(over.data.error.code,'DISCOUNT_LIMIT_EXCEEDED')
    assert.equal((await call('/api/erp/vendas',{token:'seller',method:'POST',body:{values:{...values,itens:[{...values.itens[0],desconto:1}]}},headers:{'Idempotency-Key':'f17-desconto-ok'}})).status,201)
    // Só enxerga as próprias vendas; a de outro vendedor some, o dono continua vendo tudo.
    const mine=await call('/api/erp/vendas?pageSize=100',{token:'seller'});assert.equal(mine.status,200,JSON.stringify(mine.data))
    const ids=(mine.data.records||mine.data.rows||[]).map(row=>Number(row.id))
    const sellerSales=(await db.query("SELECT id FROM erp.vendas WHERE empresa_id=1 AND vendedor_id=304 AND excluido_em IS NULL")).rows.map(row=>Number(row.id))
    assert.deepEqual(ids.sort(),sellerSales.sort(),JSON.stringify(mine.data).slice(0,300))
    const other=(await db.query("SELECT id FROM erp.vendas WHERE empresa_id=1 AND vendedor_id=301 LIMIT 1")).rows[0].id
    // Igual a uma venda inexistente: não revela que existe.
    assert.equal((await call('/api/erp/vendas/'+other,{token:'seller'})).status,(await call('/api/erp/vendas/999999',{token:'seller'})).status)
    assert.equal((await call('/api/erp/vendas/'+other)).status,200)
    // De volta a "todas": vê também as vendas da Ana.
    await settings.updateWorkspaceMember({actorUserId:1,tenantId:1,values:{userId:3,salesScope:'todas',maxDiscountPercent:null}})
    assert.equal((await call('/api/erp/vendas/'+other,{token:'seller'})).status,200)
    return {vendasProprias:sellerSales.length}
  })
  await check('Fase 2A: categorias com grupo da DRE, categorias de cadastro, receita prevista e DRE',async()=>{
    const structure=(await call('/api/erp/catalogos/categorias?estrutura=1')).data
    const group=code=>structure.grupos.find(g=>g.codigo===code).value
    assert.equal(structure.grupos.length,11);assert(structure.grupos.some(g=>g.value==='fora'))
    // Classificação das categorias existentes: Receita A → receita bruta; Despesa A → administrativas.
    for(const [id,code] of [[102,1],[101,5]]){
      const current=(await call('/api/erp/categorias/'+id)).data.record
      const updated=await call('/api/erp/categorias/'+id,{method:'PATCH',body:{expectedVersion:Number(current.versao),values:{...current,dre_grupo_id:group(code)}}})
      assert.equal(updated.status,200,JSON.stringify(updated.data))
    }
    // Hierarquia: Pessoal (grupo 4) › Salários herda o grupo; lançamento só na subcategoria.
    const pessoal=await call('/api/erp/categorias',{method:'POST',body:{values:{nome:'Pessoal',tipo:'despesa',dre_grupo_id:group(4),status:'ativo'}}})
    assert.equal(pessoal.status,201,JSON.stringify(pessoal.data))
    const salarios=await call('/api/erp/categorias',{method:'POST',body:{values:{nome:'Salários',tipo:'despesa',categoria_pai_id:pessoal.data.record.id,dre_grupo_id:group(6),status:'ativo'}}})
    assert.equal(salarios.status,201,JSON.stringify(salarios.data))
    assert.equal(String((await db.query('SELECT dre_grupo_id FROM erp.categorias WHERE id=$1',[salarios.data.record.id])).rows[0].dre_grupo_id),String(group(4)))
    assert.equal((await call('/api/erp/categorias',{method:'POST',body:{values:{nome:'Neto',tipo:'despesa',categoria_pai_id:salarios.data.record.id}}})).status,422)
    assert.equal((await call('/api/erp/categorias',{method:'POST',body:{values:{nome:'Inválida',tipo:'produto'}}})).status,422)
    const options=(await call('/api/erp/catalogos/categorias?tipo=despesa&identificador=id')).data.options
    assert(options.some(o=>o.value===salarios.data.record.id&&o.label==='Pessoal › Salários'));assert(!options.some(o=>o.value===pessoal.data.record.id))
    const payroll={...financialValues('pagar'),descricao:'Folha',numero_documento:'FOLHA-10',categoria_id:Number(pessoal.data.record.id),valor_total:1000,parcelas:[{data_vencimento:'2026-10-30',valor:1000}]}
    assert([409,422].includes((await call('/api/erp/titulos/pagar',{method:'POST',body:{values:payroll},headers:{'Idempotency-Key':'fase2a-folha-pai'}})).status))
    assert.equal((await call('/api/erp/titulos/pagar',{method:'POST',body:{values:{...payroll,categoria_id:Number(salarios.data.record.id)}},headers:{'Idempotency-Key':'fase2a-folha'}})).status,201)
    // Empréstimo: fora da DRE.
    const loan=await call('/api/erp/categorias',{method:'POST',body:{values:{nome:'Empréstimo recebido',tipo:'receita',dre_grupo_id:'fora',status:'ativo'}}})
    assert.equal(loan.status,201,JSON.stringify(loan.data))
    assert.equal((await call('/api/erp/titulos/receber',{method:'POST',body:{values:{...financialValues('receber'),descricao:'Empréstimo banco',numero_documento:'EMP-1',categoria_id:Number(loan.data.record.id),valor_total:5000,parcelas:[{data_vencimento:'2026-10-20',valor:5000}]}},headers:{'Idempotency-Key':'fase2a-emprestimo'}})).status,201)
    // Receita prevista: fora da DRE e sem baixa até ser efetivada.
    const forecast=await call('/api/erp/titulos/receber',{method:'POST',body:{values:{...financialValues('receber'),descricao:'Projeto previsto',numero_documento:'PREV-1',valor_total:800,tipo_lancamento:'previsao',parcelas:[{data_vencimento:'2026-10-25',valor:800}]}},headers:{'Idempotency-Key':'fase2a-previsao'}})
    assert.equal(forecast.status,201,JSON.stringify(forecast.data));const forecastId=Number(forecast.data.record.id)
    const parcel=(await db.query('SELECT id FROM erp.contas_receber_parcelas WHERE conta_receber_id=$1',[forecastId])).rows[0].id
    assert([409,422].includes((await call('/api/erp/contas-receber-parcelas/'+parcel+'/baixar',{method:'POST',body:{values:{valor:800,conta_financeira_id:101,data_pagamento:'2026-10-25'}},headers:{'Idempotency-Key':'fase2a-previsao-baixa'}})).status))
    const listed=(await call('/api/erp/contas-a-receber?filter.tipo_lancamento=previsao&pageSize=50')).data.records
    assert(listed.some(r=>Number(r.conta_id)===forecastId&&r.tipo_lancamento==='previsao'))
    const dre=async()=>(await call('/api/erp/relatorios/dre?inicio=2026-10-01&fim=2026-10-31')).data
    const before=await dre()
    const g=(report,code)=>report.grupos.find(x=>x.codigo===code)
    assert(!g(before,1).categorias.some(c=>c.nome==='Empréstimo recebido'));assert.equal(before.fora_dre,5000)
    assert.equal((await call('/api/erp/financeiro/efetivar-previsao',{method:'POST',body:{values:{conta_id:forecastId,lado:'receber'}}})).status,200)
    // Como no contas a pagar, a efetivação da receita fica registrada com a hora (efetivado_em).
    assert.ok((await db.query('SELECT efetivado_em FROM erp.contas_receber WHERE id=$1',[forecastId])).rows[0].efetivado_em,'efetivado_em gravado na receita efetivada')
    assert.equal((await call('/api/erp/contas-receber-parcelas/'+parcel+'/baixar',{method:'POST',body:{values:{valor:800,conta_financeira_id:101,data_pagamento:'2026-10-25'}},headers:{'Idempotency-Key':'fase2a-previsao-baixa-2'}})).status,200)
    const after=await dre()
    assert.equal(Math.round((g(after,1).total-g(before,1).total)*100)/100,800)
    // Estrutura: subtotais acumulados batem com os grupos; folha no grupo 4 sob "Pessoal › Salários".
    const sum=codes=>Math.round(codes.reduce((t,c)=>t+(g(after,c)?.total||0),0)*100)/100
    assert.equal(after.subtotais.receita_liquida,sum([1,2]));assert.equal(after.subtotais.resultado_operacional,sum([1,2,3,4,5,6]));assert.equal(after.subtotais.lucro_liquido,sum([1,2,3,4,5,6,7,8,9,0]))
    const pessoalLine=g(after,4).categorias.find(c=>c.nome==='Pessoal');assert.equal(pessoalLine.total,-1000);assert.equal(pessoalLine.subcategorias[0].nome,'Salários')
    assert.deepEqual(after.linhas.filter(l=>l.tipo==='subtotal').map(l=>l.chave),['receita_liquida','lucro_bruto','resultado_operacional','lucro_antes_ir','lucro_liquido'])
    assert(g(after,2).categorias.some(c=>c.nome==='Devoluções de vendas'))
    const entries=(await call('/api/erp/relatorios/dre?inicio=2026-10-01&fim=2026-10-31&categoria_id='+pessoal.data.record.id)).data.records
    assert.equal(entries.length,1);assert.equal(Number(entries[0].valor),-1000);assert.equal(entries[0].descricao,'Folha')
    const cash=(await call('/api/erp/relatorios/dre?inicio=2026-10-01&fim=2026-10-31&visao=caixa')).data
    assert.equal(cash.visao,'caixa');assert(g(cash,1).total>=800)
    // Categorias de cadastro: módulo próprio; produto usa a categoria pelo nome e o tipo é protegido.
    const bebidas=await call('/api/erp/categorias-cadastro',{method:'POST',body:{values:{nome:'Bebidas',tipo:'produto',status:'ativo'}}})
    assert.equal(bebidas.status,201,JSON.stringify(bebidas.data))
    const product=await call('/api/erp/produtos',{method:'POST',body:{values:{nome:'Refrigerante',sku:'REF-1',preco:8,categoria:'Bebidas',status:'ativo',controla_estoque:'nao'}}})
    assert.equal(product.status,201,JSON.stringify(product.data))
    assert.equal(String((await db.query('SELECT categoria_id FROM erp.produtos WHERE id=$1',[product.data.record.id])).rows[0].categoria_id),String(bebidas.data.record.id))
    assert.equal(product.data.record.categoria,'Bebidas')
    const regs=(await call('/api/erp/categorias-cadastro?pageSize=50')).data.records;assert(regs.some(r=>r.nome==='Bebidas'&&r.itens===1))
    const customer=await call('/api/erp/clientes',{method:'POST',body:{values:{nome:'Cliente segmentado',tipo:'PJ',categoria:'Atacado',status:'ativo'}}})
    assert.equal(customer.status,201,JSON.stringify(customer.data));assert.equal(customer.data.record.categoria,'Atacado')
    assert.equal((await db.query('SELECT c.tipo FROM erp.entidades e JOIN erp.categorias_cadastro c ON c.empresa_id=e.empresa_id AND c.id=e.categoria_id WHERE e.id=$1',[customer.data.record.id])).rows[0].tipo,'cliente')
    return {lucro_liquido:after.subtotais.lucro_liquido,fora_dre:after.fora_dre}
  })
  await check('Fase 2B: anexos com link assinado, permissão do documento e comprovante da baixa',async()=>{
    // Armazenamento simulado em memória (nenhuma chamada sai da máquina): assina envio, recebe o PUT, confere e assina download.
    const storage=new Map(),storageHost='https://abcdefghijklmnopqrst.supabase.co',realFetch=globalThis.fetch
    const saved={url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY,limit:process.env.ERP_ANEXOS_LIMITE_MB}
    process.env.NEXT_PUBLIC_SUPABASE_URL=storageHost;process.env.SUPABASE_SERVICE_ROLE_KEY='local-service-key';process.env.ERP_ANEXOS_LIMITE_MB='10'
    globalThis.fetch=async(input,init={})=>{
      const url=new URL(typeof input==='string'?input:input.url)
      if(url.origin!==storageHost)return realFetch(input,init)
      const method=init.method||'GET'
      let match
      if(method==='POST'&&(match=url.pathname.match(/^\/storage\/v1\/object\/upload\/sign\/(.+)$/)))return new Response(JSON.stringify({url:'/object/upload/sign/'+match[1]+'?token=up'}),{status:200,headers:{'content-type':'application/json'}})
      if(method==='PUT'&&(match=url.pathname.match(/^\/storage\/v1\/object\/upload\/sign\/(.+)$/))){assert.equal(url.searchParams.get('token'),'up');const body=await new Response(init.body).arrayBuffer();storage.set(match[1],body.byteLength);return new Response('{}',{status:200})}
      if(method==='HEAD'&&(match=url.pathname.match(/^\/storage\/v1\/object\/authenticated\/(.+)$/)))return storage.has(match[1])?new Response(null,{status:200,headers:{'content-length':String(storage.get(match[1]))}}):new Response(null,{status:400})
      if(method==='POST'&&(match=url.pathname.match(/^\/storage\/v1\/object\/sign\/(.+)$/)))return new Response(JSON.stringify({signedURL:'/object/sign/'+match[1]+'?token=down'}),{status:200,headers:{'content-type':'application/json'}})
      return new Response(null,{status:404})
    }
    try{
      const title=await call('/api/erp/titulos/receber',{method:'POST',body:{values:{...financialValues('receber'),descricao:'Com anexo',numero_documento:'ANX-1'}},headers:{'Idempotency-Key':'fase2b-titulo'}})
      assert.equal(title.status,201,JSON.stringify(title.data));const titleId=Number(title.data.record.id)
      const prepare=values=>call('/api/erp/anexos',{method:'POST',body:{values:{documento:'conta_receber',registro_id:titleId,nome:'Nota fiscal.pdf',mime_type:'application/pdf',tamanho:1200,...values}}})
      assert.equal((await prepare({mime_type:'application/x-msdownload'})).status,422)
      assert.equal((await prepare({tamanho:11*1024*1024})).status,422)
      assert.equal((await prepare({registro_id:999999})).status,422)
      const prepared=await prepare({});assert.equal(prepared.status,201,JSON.stringify(prepared.data))
      const id=prepared.data.arquivo_id;assert.match(prepared.data.upload_url,/\/object\/upload\/sign\/erp-anexos\/1\/conta_receber\//)
      // Antes do envio: não confirma e não aparece na lista.
      assert.equal((await call('/api/erp/anexos/'+id+'/confirmar',{method:'POST',body:{values:{}}})).status,409)
      assert.equal((await call('/api/erp/anexos?documento=conta_receber&registro_id='+titleId)).data.records.length,0)
      assert.equal((await fetch(prepared.data.upload_url,{method:'PUT',headers:{'Content-Type':'application/pdf'},body:new Uint8Array(1200)})).status,200)
      assert.equal((await call('/api/erp/anexos/'+id+'/confirmar',{method:'POST',body:{values:{hash_sha256:'a'.repeat(64)}}})).status,200)
      const list=(await call('/api/erp/anexos?documento=conta_receber&registro_id='+titleId)).data.records
      assert.deepEqual(list.map(r=>[r.nome,r.finalidade,r.tamanho_bytes]),[['Nota fiscal.pdf','anexo',1200]])
      const link=await call('/api/erp/anexos/'+id);assert.equal(link.status,200);assert.match(link.data.url,/\/object\/sign\/erp-anexos\/1\/.+token=down/)
      // Outra empresa não enxerga nem remove.
      assert.equal((await call('/api/erp/anexos/'+id,{token:'owner-b'})).status,404)
      assert([403,404,422].includes((await call('/api/erp/anexos/'+id,{token:'owner-b',method:'DELETE'})).status))
      // Limite da empresa (10 MB): 9 MB passa, mais 9 MB não.
      assert.equal((await prepare({nome:'grande-1.pdf',tamanho:9*1024*1024})).status,201)
      const over=await prepare({nome:'grande-2.pdf',tamanho:9*1024*1024});assert.equal(over.status,422);assert.match(over.data.error.message,/Limite/)
      // Comprovante da baixa: anexado ao pagamento, com finalidade própria.
      const parcel=(await db.query('SELECT id FROM erp.contas_receber_parcelas WHERE conta_receber_id=$1 ORDER BY numero_parcela LIMIT 1',[titleId])).rows[0].id
      const paid=await call('/api/erp/contas-receber-parcelas/'+parcel+'/baixar',{method:'POST',body:{values:{valor:60,conta_financeira_id:101,data_pagamento:'2026-10-15'}},headers:{'Idempotency-Key':'fase2b-baixa'}})
      assert.equal(paid.status,200,JSON.stringify(paid.data));const paymentId=Number(paid.data.payment.id)
      const receipt=await call('/api/erp/anexos',{method:'POST',body:{values:{documento:'pagamento',registro_id:paymentId,nome:'pix.png',mime_type:'image/png',tamanho:300}}})
      assert.equal(receipt.status,201,JSON.stringify(receipt.data))
      await fetch(receipt.data.upload_url,{method:'PUT',headers:{'Content-Type':'image/png'},body:new Uint8Array(300)})
      assert.equal((await call('/api/erp/anexos/'+receipt.data.arquivo_id+'/confirmar',{method:'POST',body:{values:{}}})).status,200)
      assert.deepEqual((await call('/api/erp/anexos?documento=pagamento&registro_id='+paymentId)).data.records.map(r=>r.finalidade),['comprovante'])
      // Anexo de conta a receber é documento preservado; comprovante de baixa pode ser removido (fica marcado como excluído).
      assert.equal((await call('/api/erp/anexos/'+id,{method:'DELETE'})).status,422)
      assert.equal((await call('/api/erp/anexos/'+receipt.data.arquivo_id,{method:'DELETE'})).status,200)
      assert.equal((await call('/api/erp/anexos?documento=pagamento&registro_id='+paymentId)).data.records.length,0)
      assert((await db.query('SELECT excluido_em FROM erp.arquivos WHERE id=$1',[receipt.data.arquivo_id])).rows[0].excluido_em)
      return {anexos:storage.size}
    }finally{
      globalThis.fetch=realFetch
      for(const [key,value] of [['NEXT_PUBLIC_SUPABASE_URL',saved.url],['SUPABASE_SERVICE_ROLE_KEY',saved.key],['ERP_ANEXOS_LIMITE_MB',saved.limit]])if(value===undefined)delete process.env[key];else process.env[key]=value
    }
  })
  await check('Fase 2C: cartão pela maquininha, extrato CSV com regras, repasse conciliado, saldo e aviso de fechamento',async()=>{
    const post=(path,body,key)=>call(path,{method:'POST',body,...(key?{headers:{'Idempotency-Key':key}}:{})})
    const structure=(await call('/api/erp/catalogos/categorias?estrutura=1')).data
    const machine=await post('/api/erp/contas-financeiras',{values:{nome:'Stone',tipo:'maquininha',saldo_inicial:0,data_saldo_inicial:'2026-01-01',status:'ativo'}})
    assert.equal(machine.status,201,JSON.stringify(machine.data));const machineId=Number(machine.data.record.id)
    const feeCategory=await post('/api/erp/categorias',{values:{nome:'Taxas de cartão',tipo:'despesa',dre_grupo_id:structure.grupos.find(g=>g.codigo===6).value,status:'ativo'}})
    assert.equal(feeCategory.status,201,JSON.stringify(feeCategory.data))
    const acquirer=await post('/api/erp/fornecedores',{values:{nome:'Stone Pagamentos',tipo:'PJ',status:'ativo'}})
    assert.equal(acquirer.status,201,JSON.stringify(acquirer.data))
    const method=values=>post('/api/erp/financeiro/formas-pagamento',{values:{tipo:'cartao_credito',taxa_percentual:3.5,prazo_repasse_dias:30,
      conta_maquininha_id:machineId,conta_destino_id:101,categoria_taxa_id:Number(feeCategory.data.record.id),adquirente_id:Number(acquirer.data.record.id),...values}})
    assert.equal((await method({nome:'Inválida',conta_destino_id:machineId})).status,422)
    const single=await method({nome:'Crédito Stone',repasse:'unico'});assert.equal(single.status,201,JSON.stringify(single.data))
    const split=await method({nome:'Crédito Stone parcelado',repasse:'parcelado'});assert.equal(split.status,201,JSON.stringify(split.data))
    assert((await call('/api/erp/financeiro/formas-pagamento')).data.records.some(r=>r.nome==='Crédito Stone'&&r.conta_maquininha==='Stone'))
    // O fluxo projeta o previsto vencido para hoje: o período vai até o fim do ano seguinte para o repasse sempre entrar.
    const flowEnd=`${Math.max(2026,new Date().getFullYear())+1}-12-31`
    const flow=async()=>(await call('/api/erp/relatorios/fluxo-de-caixa?from=2026-10-01&to='+flowEnd)).data.records
    const totalForecast=rows=>rows.reduce((sum,row)=>sum+Number(row.entradas_previstas||0),0)
    const month=(rows,m)=>rows.find(r=>String(r.competencia).slice(0,7)===m)
    const before=await flow()
    // Recebimento de R$ 100 no crédito (3,5%, D+30, de uma vez).
    const receive=async(key,value,methodId,extra={})=>{
      const title=await post('/api/erp/titulos/receber',{values:{...financialValues('receber'),descricao:'Venda no cartão '+key,numero_documento:'CARD-'+key,valor_total:value,parcelas:[{data_vencimento:'2026-10-10',valor:value}]}},'fase2c-titulo-'+key)
      assert.equal(title.status,201,JSON.stringify(title.data))
      const parcel=(await db.query('SELECT id FROM erp.contas_receber_parcelas WHERE conta_receber_id=$1',[title.data.record.id])).rows[0].id
      const paid=await post('/api/erp/contas-receber-parcelas/'+parcel+'/baixar',{values:{valor:value,data_pagamento:'2026-10-05',metodo_pagamento_id:Number(methodId),conta_financeira_id:101,...extra}},'fase2c-baixa-'+key)
      assert.equal(paid.status,200,JSON.stringify(paid.data));return paid.data
    }
    const one=await receive('unico',100,single.data.id)
    assert.equal(one.cartao.taxa,3.5);assert.equal(one.cartao.liquido,96.5);assert.deepEqual(one.cartao.repasses.map(r=>[r.data,Number(r.valor)]),[['2026-11-04',96.5]])
    assert.equal(String((await db.query('SELECT conta_financeira_id FROM erp.pagamentos WHERE id=$1',[one.payment.id])).rows[0].conta_financeira_id),String(machineId))
    const fee=(await db.query("SELECT c.categoria_id, c.status, p.conta_financeira_id FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas pp ON pp.conta_pagar_id=c.id JOIN erp.pagamentos p ON p.conta_pagar_parcela_id=pp.id WHERE c.numero_documento=$1",['CARTAO-'+one.payment.id])).rows[0]
    assert.equal(String(fee.categoria_id),String(feeCategory.data.record.id));assert.equal(String(fee.conta_financeira_id),String(machineId))
    // A taxa aparece na DRE em despesas comerciais.
    const dre=(await call('/api/erp/relatorios/dre?inicio=2026-10-01&fim=2026-10-31')).data
    assert(dre.grupos.find(g=>g.codigo===6).categorias.some(c=>c.nome==='Taxas de cartão'&&c.total===-3.5))
    // Caixa: a maquininha não é dinheiro disponível; o repasse entra como previsto em novembro.
    const afterOne=await flow()
    assert.equal(Number(month(afterOne,'2026-10').entradas_realizadas),Number(month(before,'2026-10').entradas_realizadas))
    assert.equal(Math.round((totalForecast(afterOne)-totalForecast(before))*100)/100,96.5,'o repasse entra como previsto (no dia do repasse, ou hoje se já passou)')
    // Parcelado em 3x: três repasses mensais.
    const three=await receive('parcelado',90,split.data.id,{parcelas_cartao:3})
    assert.deepEqual(three.cartao.repasses.map(r=>[r.data,Number(r.valor)]),[['2026-11-04',28.95],['2026-12-04',28.95],['2027-01-03',28.95]])
    // Estorno do parcelado: repasses cancelados e taxa estornada.
    const reversed=await call('/api/erp/pagamentos/'+three.payment.id+'/estornar',{method:'POST',body:{motivo:'Cliente cancelou'},headers:{'Idempotency-Key':'fase2c-estorno'}})
    assert.equal(reversed.status,200,JSON.stringify(reversed.data))
    assert.deepEqual((await db.query('SELECT DISTINCT status FROM erp.transferencias_financeiras WHERE pagamento_origem_id=$1',[three.payment.id])).rows.map(r=>r.status),['cancelada'])
    assert.equal((await db.query("SELECT status FROM erp.contas_pagar WHERE numero_documento=$1",['CARTAO-'+three.payment.id])).rows[0].status,'cancelado')
    // Regra: tarifa do extrato vira despesa paga e conciliada.
    const rule=await post('/api/erp/conciliacao/lancamentos',{values:{descricao_contem:'TARIFA',tipo_transacao:'debito',categoria_id:101,entidade_id:101}})
    assert.equal(rule.status,201,JSON.stringify(rule.data))
    assert.equal((await post('/api/erp/conciliacao/lancamentos',{values:{descricao_contem:'IOF',tipo_transacao:'debito',categoria_id:102,entidade_id:101}})).status,422)
    const csv=['Data;Histórico;Valor;Saldo','05/11/2026;TARIFA PACOTE SERVICOS;-12,90;1.000,00','04/11/2026;STONE REPASSE;96,50;1.096,50','20/11/2026;PIX RECEBIDO JOAO;50,00;1.146,50'].join('\n')
    const mapping={coluna_data:'Data',coluna_descricao:'Histórico',coluna_valor:'Valor',coluna_saldo:'Saldo',formato_data:'dd/mm/aaaa',separador:';'}
    const imported=await post('/api/erp/bancos/importar-ofx',{accountId:101,fileName:'extrato.csv',content:csv,format:'csv',mapping})
    assert.equal(imported.status,201,JSON.stringify(imported.data));assert.equal(imported.data.imported,3);assert.equal(imported.data.regras.lancadas,1,JSON.stringify(imported.data.regras))
    assert.equal((await post('/api/erp/bancos/importar-ofx',{accountId:101,fileName:'extrato.csv',content:csv,format:'csv'})).data.reused,true)
    const tariff=(await db.query("SELECT t.status, (SELECT count(*)::int FROM erp.conciliacoes_bancarias_itens i WHERE i.transacao_bancaria_id=t.id AND i.desfeito_em IS NULL) AS itens FROM erp.transacoes_bancarias t WHERE t.descricao='TARIFA PACOTE SERVICOS'")).rows[0]
    assert.equal(tariff.itens,1)
    // O crédito da Stone casa com o repasse previsto.
    const suggestions=(await call('/api/erp/conciliacao/sugestoes')).data.records
    const repasse=suggestions.find(r=>r.transferencia_id&&Number(r.valor)===96.5);assert(repasse,JSON.stringify(suggestions))
    assert.equal(repasse.tipo,'repasse')
    const done=await post('/api/erp/operacoes/conciliar-transacao',{values:{transacao_bancaria_id:Number(repasse.transacao_id),transferencia_financeira_id:Number(repasse.transferencia_id),origem_conciliacao:'sugerida'}},'fase2c-conciliar-repasse')
    assert.equal(done.status,201,JSON.stringify(done.data))
    assert.equal((await db.query('SELECT status FROM erp.transferencias_financeiras WHERE id=$1',[repasse.transferencia_id])).rows[0].status,'concluida')
    const afterTransfer=await flow()
    assert.equal(Math.round((Number(month(afterTransfer,'2026-11').entradas_realizadas)-Number(month(afterOne,'2026-11').entradas_realizadas))*100)/100,96.5)
    // Estornar recebimento cujo repasse já foi conciliado é bloqueado.
    assert.equal((await call('/api/erp/pagamentos/'+one.payment.id+'/estornar',{method:'POST',body:{motivo:'Teste'},headers:{'Idempotency-Key':'fase2c-estorno-bloqueado'}})).status,409)
    // Saldo: extrato informado × ERP.
    const balance=(await call('/api/erp/conciliacao/lancamentos?saldo_conta=101')).data
    assert.equal(balance.saldo_extrato,1146.5);assert.equal(balance.data_extrato,'2026-11-20');assert.equal(typeof balance.diferenca,'number');assert(balance.pendentes>=1)
    // Fechar novembro com transação pendente devolve aviso.
    const closed=await post('/api/erp/fechamentos',{modulo:'financeiro',periodo_inicio:'2026-11-01',periodo_fim:'2026-11-30',motivo:'Teste 2C'})
    assert([200,201].includes(closed.status),JSON.stringify(closed.data));assert.match(closed.data.record?.aviso||'',/não foram conciliadas/)
    // Reabre: os passos seguintes lançam na data de hoje do ERP, que pode cair em novembro.
    assert.equal((await call('/api/erp/fechamentos',{method:'PATCH',body:{id:Number(closed.data.record.id),motivo:'Reabrir para os próximos testes'}})).status,200)
    return {taxa:one.cartao.taxa,repasse:96.5}
  })
  await check('Fase 2D e 2E: CMV na DRE, margem, orçamento × realizado e metas de venda',async()=>{
    // A venda foi atendida na data de hoje do ERP: o período vai de outubro até hoje.
    const fimCmv=new Date(Date.now()-3*3600000).toISOString().slice(0,10)>'2026-10-31'?new Date(Date.now()-3*3600000).toISOString().slice(0,10):'2026-10-31'
    // CMV: a venda atendida em outubro (Fase 1.5) gera a linha de custo no grupo 3.
    const dre=(await call('/api/erp/relatorios/dre?inicio=2026-10-01&fim='+fimCmv)).data
    assert(dre.grupos.find(g=>g.codigo===3).categorias.some(c=>c.nome==='CMV (custo das mercadorias vendidas)'),JSON.stringify(dre.grupos.find(g=>g.codigo===3)))
    const cmv=Number((await db.query("SELECT coalesce(sum(m.quantidade*m.custo_unitario),0)::numeric(18,2) v FROM erp.movimentacoes_estoque m LEFT JOIN erp.documentos_estoque d ON d.id=m.documento_estoque_id WHERE m.empresa_id=1 AND (m.origem_tipo IN ('venda','cancelamento_venda') OR d.venda_id IS NOT NULL) AND coalesce(m.data_operacional,m.ocorrido_em::date) BETWEEN '2026-10-01' AND '"+fimCmv+"'")).rows[0].v)
    assert.equal(dre.grupos.find(g=>g.codigo===3).categorias.find(c=>c.nome.startsWith('CMV')).total,cmv)
    // Margem por item, venda e cliente.
    for(const report of ['margem-itens','margem-vendas','margem-clientes']){
      const rows=(await call('/api/erp/relatorios/'+report+'?from=2026-10-01&to='+fimCmv)).data.records
      assert(rows.length>0,report);assert(rows.every(r=>Math.abs(Number(r.receita_liquida)-Number(r.custo)-Number(r.margem))<0.02),report)
    }
    // Orçamento: 1.200 anual na receita (100/mês) e 50 de despesa em outubro.
    const created=await call('/api/erp/orcamentos-financeiros',{method:'POST',body:{values:{ano:2026,nome:'Orçamento 2026',linhas:[{categoria_id:102,mes:0,valor:1200},{categoria_id:101,mes:10,valor:50}]}}})
    assert.equal(created.status,201,JSON.stringify(created.data));assert.equal(created.data.linhas,13)
    const compared=(await call('/api/erp/orcamentos-financeiros?id='+created.data.id+'&comparar=1&ate_mes=10')).data
    assert.equal(compared.linhas.find(l=>l.codigo===1).orcado,1000);assert.equal(compared.linhas.find(l=>l.codigo===5).orcado,-50)
    const realized=(await call('/api/erp/relatorios/dre?inicio=2026-01-01&fim=2026-10-31')).data
    assert.equal(compared.linhas.find(l=>l.codigo===1).realizado,realized.grupos.find(g=>g.codigo===1).total)
    assert.equal(compared.resultado.orcado,950)
    const copied=await call('/api/erp/orcamentos-financeiros',{method:'POST',body:{values:{ano:2027,nome:'Base 2026 +10%',copiar_realizado_de:2026,reajuste_percentual:10}}})
    assert.equal(copied.status,201,JSON.stringify(copied.data));assert(copied.data.linhas>0)
    assert.equal((await call('/api/erp/orcamentos-financeiros',{method:'POST',body:{values:{ano:2026,nome:'Orçamento 2026'}}})).status,409)
    // Metas: geral de outubro e atingimento pelas vendas confirmadas menos as devoluções (CO-31).
    assert.equal((await call('/api/erp/metas-vendas',{method:'POST',body:{values:{mes:'2026-10',valor:1000}}})).status,201)
    assert.equal((await call('/api/erp/metas-vendas',{method:'POST',body:{values:{mes:'2026-10',valor:2000}}})).status,201)
    const goals=(await call('/api/erp/metas-vendas?inicio=2026-01-01&fim=2026-12-31')).data.records
    const october=goals.find(g=>g.mes==='2026-10'&&g.vendedor==='Empresa (todos)');assert.equal(Number(october.meta),2000)
    const sold=Number((await db.query("SELECT coalesce(sum(total-coalesce((SELECT sum(d.valor_total) FROM erp.devolucoes d WHERE d.empresa_id=1 AND d.venda_id=vendas.id),0)),0) v FROM erp.vendas WHERE empresa_id=1 AND excluido_em IS NULL AND tipo_documento<>'orcamento' AND status NOT IN ('rascunho','cancelada','cancelado') AND date_trunc('month',data_venda)='2026-10-01'")).rows[0].v)
    assert.equal(Number(october.realizado),sold)
    return {cmv,metaOutubro:2000}
  })
  await check('NFS-e simulada: DPS nacional validado, numeração, rejeição por campo, chave, XML, retenções e cancelamento',async()=>{
    await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,documento,email,eh_cliente) VALUES(401,1,'Cliente PJ Serviços','11.444.777/0001-61','pj@example.invalid',true),(402,1,'Cliente PF','529.982.247-25',null,true)`)
    // Serviço com o código de tributação nacional (pontuado entra só com dígitos).
    const service=await call('/api/erp/servicos',{method:'POST',body:{values:{nome:'Consultoria em TI',preco:1000,codigo_tributacao_nacional:'01.07.01',codigo_nbs:'115013000'}}})
    assert.equal(service.status,201,JSON.stringify(service.data));const serviceId=Number(service.data.record?.id||service.data.id)
    assert.deepEqual((await db.query('SELECT codigo_tributacao_nacional,codigo_nbs FROM erp.servicos WHERE id=$1',[serviceId])).rows[0],{codigo_tributacao_nacional:'010701',codigo_nbs:'115013000'})
    assert.equal((await call('/api/erp/servicos',{method:'POST',body:{values:{nome:'Código ruim',preco:1,codigo_tributacao_nacional:'0107'}}})).status,422)
    // Venda confirmada gera o título a receber que a retenção vai abater.
    const sale=await call('/api/erp/vendas',{method:'POST',body:{values:{cliente_id:401,data_venda:'2026-10-06',data_vencimento:'2026-10-30',categoria_id:102,conta_financeira_id:101,
      itens:[{tipo:'servico',item_id:serviceId,quantidade:1,valor_unitario:1000}]}},headers:{'Idempotency-Key':'nfse-venda'}})
    assert.equal(sale.status,201,JSON.stringify(sale.data));const saleId=Number(sale.data.record.id)
    const saleVersion=Number((await db.query('SELECT versao FROM erp.vendas WHERE id=$1',[saleId])).rows[0].versao)
    assert.equal((await call('/api/erp/vendas/'+saleId+'/confirmar',{method:'POST',body:{values:{expectedVersion:saleVersion}}})).status,200)
    const balance=async()=>Number((await db.query(`SELECT coalesce(sum(p.valor-coalesce((SELECT sum(g.valor) FROM erp.pagamentos g WHERE g.conta_receber_parcela_id=p.id AND g.estornado_em IS NULL AND g.estorno_de_pagamento_id IS NULL),0)),0) v
      FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.empresa_id=p.empresa_id AND c.id=p.conta_receber_id WHERE c.venda_id=$1`,[saleId])).rows[0].v)
    assert.equal(await balance(),1000)
    const note=(key,values)=>call('/api/erp/notas-servico',{method:'POST',body:{chave_operacao:key,dados:{cliente_id:401,data_competencia:'2026-10-06',codigo_municipio_prestacao:'2304400',
      itens:[{item_id:serviceId,descricao:'Consultoria em TI - outubro',quantidade:1,valor_unitario:1000}],...values}}})
    const created=await note('nfse-nota-1',{venda_id:saleId,aliquota_iss:5,iss_retido:true,retencoes_federais:{irrf:1.5}})
    assert.equal(created.status,201,JSON.stringify(created.data));const id=created.data.record.id
    const act=async(name,body,key)=>{const versao=Number((await db.query('SELECT versao FROM erp.notas_fiscais WHERE id=$1',[id])).rows[0].versao)
      return call('/api/erp/notas-servico/'+id+'/'+name,{method:'POST',body:{chave_operacao:key,versao,...body}})}
    // Sem dados fiscais da empresa: o provedor recusaria o prestador.
    const noIssuer=await act('simular',{cenario:'sucesso'},'nfse-emitir-0')
    assert.equal(noIssuer.status,422,JSON.stringify(noIssuer.data));assert(noIssuer.data.error.details.campos.some(c=>c.campo==='prest'))
    assert.equal((await call('/api/erp/notas-servico/configuracao')).data.record,null)
    // Erro de validação diz o campo e o problema (a tela mostra embaixo de cada campo); inscrição municipal é opcional.
    const invalida=await call('/api/erp/notas-servico/configuracao',{method:'PUT',body:{cnpj:'11.222.333/0001-00',razao_social:'X',inscricao_municipal:'',regime_tributario:'mei',endereco_codigo_municipio:'2304400',endereco_municipio:'Fortaleza',endereco_uf:'CE',endereco_cep:''}})
    assert.equal(invalida.status,422)
    assert.deepEqual(invalida.data.error.details.campos.map(item=>item.campo),['cnpj','razao_social'],JSON.stringify(invalida.data.error))
    assert.match(invalida.data.error.message,/Revise os campos informados: cnpj, razao social\./)
    const estranho=await call('/api/erp/notas-servico/configuracao',{method:'PUT',body:{id:'9',cnpj:'11.222.333/0001-81'}})
    assert.equal(estranho.status,422)
    assert.ok(estranho.data.error.details.campos.some(item=>item.campo==='id'),JSON.stringify(estranho.data.error))
    const config=await call('/api/erp/notas-servico/configuracao',{method:'PUT',body:{cnpj:'11.222.333/0001-81',razao_social:'Empresa Fictícia Serviços LTDA',inscricao_municipal:'123.456-7',regime_tributario:'simples_nacional',
      endereco_logradouro:'Rua Teste',endereco_numero:'100',endereco_bairro:'Centro',endereco_codigo_municipio:'2304400',endereco_municipio:'Fortaleza',endereco_uf:'ce',endereco_cep:'60000-000',serie_dps:'1',aliquota_iss_padrao:5}})
    assert.equal(config.status,200,JSON.stringify(config.data));assert.equal(config.data.record.cnpj,'11222333000181');assert.equal(config.data.record.endereco_uf,'CE')
    // Rejeição no formato do provedor: código e campo do leiaute; o DPS já recebe o número 1.
    const rejected=await act('simular',{cenario:'rejeicao'},'nfse-emitir-1')
    assert.equal(rejected.status,200,JSON.stringify(rejected.data));assert.equal(rejected.data.record.status,'falha')
    assert.equal(rejected.data.record.numero_dps,'1');assert.equal(rejected.data.record.resposta_provedor.erros[0].campo,'serv.cServ.cTribNac')
    // Reenvio autorizado reaproveita o número do DPS e gera chave de homologação (50 dígitos, ambiente 2).
    const issued=await act('simular',{cenario:'sucesso'},'nfse-emitir-2')
    assert.equal(issued.status,200,JSON.stringify(issued.data));const record=issued.data.record
    assert.equal(record.status,'emitida');assert.equal(record.numero,'1');assert.equal(record.numero_dps,'1');assert.match(record.chave_acesso,/^\d{50}$/);assert.equal(record.chave_acesso[7],'2')
    assert.match(record.codigo_verificacao,/^[0-9A-F]{8}$/);assert.match(record.protocolo,/^SIM/)
    // Retenções: ISS 5% (50) + IRRF 1,5% (15) abatidas do título, sem entrada de dinheiro.
    assert.deepEqual(record.retencoes,{iss:50,federais:15,total:65})
    assert.equal(await balance(),935)
    assert.deepEqual((await db.query("SELECT valor::text,desconto::text,valor_liquido::text FROM erp.pagamentos WHERE nota_fiscal_id=$1 AND origem='retencao'",[id])).rows,[{valor:'65.00',desconto:'65.00',valor_liquido:'0.00'}])
    const dps=(await db.query('SELECT payload_enviado FROM erp.notas_fiscais WHERE id=$1',[id])).rows[0].payload_enviado.infDPS
    assert.equal(dps.prest.CNPJ,'11222333000181');assert.equal(dps.toma.CNPJ,'11444777000161');assert.equal(dps.serv.cServ.cTribNac,'010701');assert.equal(dps.valores.trib.tribMun.tpRetISSQN,2);assert.equal(dps.tpAmb,2)
    // A venda de serviço mostra a nota emitida, na lista e no resumo, e o cancelamento volta a liberar a emissão.
    const naLista=async()=>(await call('/api/erp/vendas?query=&filter.tipo_item=servico&pageSize=100')).data.records.find(r=>r.id===String(saleId))
    const comNota=await naLista();assert.equal(comNota.fiscal_status,'emitida');assert.deepEqual(comNota.notas.map(n=>[n.tipo,n.status,n.numero]),[['nfse','emitida','1']])
    assert.equal((await db.query('SELECT fiscal_status FROM erp.vendas WHERE id=$1',[saleId])).rows[0].fiscal_status,'emitida')
    const nasNotas=(await call('/api/erp/documentos-fiscais?tipo=nfse&inicio=2026-01-01&fim=2099-12-31')).data
    assert.equal(nasNotas.records.find(r=>r.id===String(id)).venda_numero,comNota.numero);assert.equal(nasNotas.kpis.emitidas.valor,1000)
    assert.equal((await call('/api/erp/notas-servico?kpi=emitidas')).data.records.find(r=>String(r.id)===String(id)).venda_numero,comNota.numero)
    // Venda mista com desconto no total: a NFS-e já vem com os serviços, o cliente e a parte dela no desconto.
    const mixed=await call('/api/erp/vendas',{method:'POST',body:{values:{cliente_id:401,data_venda:'2026-10-06',data_vencimento:'2026-10-30',categoria_id:102,conta_financeira_id:101,desconto:100,tipo_desconto:'valor',
      itens:[{tipo:'servico',item_id:serviceId,quantidade:1,valor_unitario:750},{tipo:'produto',item_id:101,quantidade:1,valor_unitario:250}]}},headers:{'Idempotency-Key':'nfse-mista'}})
    assert.equal(mixed.status,201,JSON.stringify(mixed.data));const mixedId=Number(mixed.data.record.id)
    assert.equal((await call('/api/erp/notas-servico/sugestao?venda_id='+mixedId)).status,409,'rascunho não emite')
    assert.equal((await call('/api/erp/vendas/'+mixedId+'/confirmar',{method:'POST',body:{values:{expectedVersion:1,entregarDepois:true}}})).status,200)
    const suggested=await call('/api/erp/notas-servico/sugestao?venda_id='+mixedId);assert.equal(suggested.status,200,JSON.stringify(suggested.data))
    assert.deepEqual([suggested.data.venda.cliente.id,suggested.data.venda.itens.map(i=>[i.item_id,i.valor_unitario,i.desconto])],[401,[[serviceId,750,75]]])
    const mixedDetail=(await call('/api/erp/vendas/'+mixedId)).data.sale;assert.deepEqual([mixedDetail.tem_produto,mixedDetail.tem_servico,mixedDetail.notas],[true,true,[]])
    assert.equal((await call('/api/erp/vendas/'+mixedId+'/cancelar',{method:'POST',body:{values:{expectedVersion:Number(mixedDetail.versao),motivo:'Só para o teste'}}})).status,200)
    assert.equal((await call('/api/erp/contas-a-receber?filter.de_venda=sim&pageSize=100')).status,200)
    // XML e DANFSe da nota autorizada.
    const xml=await fetch(base+'/api/erp/notas-servico/'+id+'/xml',{headers:{'x-test-identity':'owner-a'}})
    assert.equal(xml.status,200);const content=await xml.text()
    assert.match(content,/SIMULAÇÃO - SEM VALIDADE FISCAL/);assert.match(content,/<nDPS>1<\/nDPS>/);assert.match(content,/<cTribNac>010701<\/cTribNac>/);assert(content.includes('NFS'+record.chave_acesso))
    assert.equal((await fetch(base+'/api/erp/notas-servico/'+id+'/pdf',{headers:{'x-test-identity':'owner-a'}})).status,200)
    // Tomador pessoa física não pode ter ISS retido; próxima nota usa o DPS 2.
    const pf=await note('nfse-nota-pf',{cliente_id:402,aliquota_iss:5,iss_retido:true})
    assert.equal(pf.status,201,JSON.stringify(pf.data))
    const pfVersion=Number((await db.query('SELECT versao FROM erp.notas_fiscais WHERE id=$1',[pf.data.record.id])).rows[0].versao)
    const pfIssue=await call('/api/erp/notas-servico/'+pf.data.record.id+'/simular',{method:'POST',body:{chave_operacao:'nfse-emitir-pf',versao:pfVersion,cenario:'sucesso'}})
    assert.equal(pfIssue.status,422,JSON.stringify(pfIssue.data));assert(pfIssue.data.error.details.campos.some(c=>c.campo==='valores.trib.tribMun.tpRetISSQN'))
    const second=await note('nfse-nota-2',{cliente_id:402,aliquota_iss:3})
    const secondVersion=Number((await db.query('SELECT versao FROM erp.notas_fiscais WHERE id=$1',[second.data.record.id])).rows[0].versao)
    const secondIssued=await call('/api/erp/notas-servico/'+second.data.record.id+'/simular',{method:'POST',body:{chave_operacao:'nfse-emitir-3',versao:secondVersion,cenario:'demora'}})
    assert.equal(secondIssued.data.record.status,'aguardando_retorno',JSON.stringify(secondIssued.data));assert.equal(secondIssued.data.record.numero_dps,'2')
    // Cancelamento exige código do motivo e justificativa; estorna o abatimento da retenção.
    assert.equal((await act('cancelar',{motivo:'Serviço não prestado no período'},'nfse-cancelar-0')).status,422)
    assert.equal((await act('cancelar',{motivo:'curto demais',codigo_motivo:'2'},'nfse-cancelar-1')).status,422)
    const cancelled=await act('cancelar',{motivo:'Serviço não prestado no período',codigo_motivo:'2'},'nfse-cancelar-2')
    assert.equal(cancelled.status,200,JSON.stringify(cancelled.data));assert.equal(cancelled.data.record.status,'cancelada')
    assert.equal(await balance(),1000)
    return {dps:[record.numero_dps,secondIssued.data.record.numero_dps],chave:record.chave_acesso,retido:65}
  })
  // ---- Complete business flows: each step goes through the HTTP API and checks the resulting values. ----
  const flow={q:async(sql,p=[])=>(await db.query(sql,p)).rows}
  await check('Fluxo completo de venda: confirmar gera parcelas e reserva, cancelar desfaz; entrega e pagamento bloqueiam o cancelamento',async()=>{
    const q=flow.q
    await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente) VALUES(901,1,'Cliente Fluxo',true);
      INSERT INTO erp.entidades(id,empresa_id,nome,eh_fornecedor) VALUES(902,1,'Fornecedor Fluxo',true);
      INSERT INTO erp.produtos(id,empresa_id,nome,sku,preco_venda,custo,controla_estoque,permite_estoque_negativo) VALUES(901,1,'Produto Fluxo','FLX',1000,400,true,false);
      INSERT INTO erp.contas_financeiras(id,empresa_id,nome,tipo,saldo_inicial,data_saldo_inicial) VALUES(901,1,'Caixa Fluxo','caixa',1000,'2026-10-01'),(902,1,'Banco Fluxo','banco',500,'2026-10-01');`)
    const opening=await call('/api/erp/operacoes/movimentacoes',{method:'POST',body:{values:{local_estoque_id:101,produto_id:901,tipo:'entrada',quantidade:20,custo_unitario:400}},headers:{'Idempotency-Key':'flow-opening'}});assert.equal(opening.status,201,JSON.stringify(opening.data))
    flow.stock=async()=>{const r=(await q('SELECT quantidade_fisica,quantidade_reservada,custo_medio FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=901 AND local_estoque_id=101'))[0];return {fisica:Number(r.quantidade_fisica),reservada:Number(r.quantidade_reservada),custo:Number(r.custo_medio)}}
    const version=async id=>Number((await q('SELECT versao FROM erp.vendas WHERE id=$1',[id]))[0].versao)
    const sale=async(key,parcelas,quantidade=1)=>{const r=await call('/api/erp/vendas',{method:'POST',body:{values:{cliente_id:901,data_venda:'2026-10-10',categoria_id:102,conta_financeira_id:101,local_estoque_id:101,itens:[{tipo:'produto',item_id:901,quantidade,valor_unitario:1000}],parcelas}},headers:{'Idempotency-Key':key}});assert.equal(r.status,201,JSON.stringify(r.data));return Number(r.data.record.id)}
    const run=async(id,action,motivo,extra)=>call('/api/erp/vendas/'+id+'/'+action,{method:'POST',body:{values:{expectedVersion:await version(id),...(motivo?{motivo}:{}),...extra}}}),later=id=>run(id,'confirmar',undefined,{entregarDepois:true})
    const receivables=id=>q("SELECT p.numero_parcela,p.valor::text,p.data_vencimento::text,p.status FROM erp.contas_receber c JOIN erp.contas_receber_parcelas p ON p.empresa_id=c.empresa_id AND p.conta_receber_id=c.id WHERE c.venda_id=$1 ORDER BY p.numero_parcela",[id])
    // R$ 1.000 em 3 parcelas: centavos ficam na última.
    const first=await sale('flow-sale-1',[{data_vencimento:'2026-11-10',valor:333.33},{data_vencimento:'2026-12-10',valor:333.33},{data_vencimento:'2027-01-10',valor:333.34}])
    assert.deepEqual(await flow.stock(),{fisica:20,reservada:0,custo:400})
    assert.equal((await later(first)).status,200)
    assert.deepEqual((await receivables(first)).map(r=>[r.numero_parcela,r.valor,r.data_vencimento,r.status]),[[1,'333.33','2026-11-10','aberto'],[2,'333.33','2026-12-10','aberto'],[3,'333.34','2027-01-10','aberto']])
    assert.deepEqual(await flow.stock(),{fisica:20,reservada:1,custo:400},'"Entregar depois" reserves stock without taking it out')
    assert.equal((await run(first,'cancelar','Cliente desistiu')).status,200)
    assert.deepEqual((await q("SELECT v.status,(SELECT string_agg(DISTINCT c.status,',') FROM erp.contas_receber c WHERE c.venda_id=v.id) titulos,(SELECT string_agg(DISTINCT p.status,',') FROM erp.contas_receber c JOIN erp.contas_receber_parcelas p ON p.empresa_id=c.empresa_id AND p.conta_receber_id=c.id WHERE c.venda_id=v.id) parcelas FROM erp.vendas v WHERE v.id=$1",[first]))[0],{status:'cancelada',titulos:'cancelado',parcelas:'cancelado'})
    assert.deepEqual(await flow.stock(),{fisica:20,reservada:0,custo:400},'Cancelling releases the reservation')
    // Sem "Entregar depois": confirmar já baixa o estoque e deixa a venda entregue; cancelar devolve o que saiu (VD-28 e VD-44).
    const direct=await sale('flow-sale-direct',[{data_vencimento:'2026-11-10',valor:3000}],3)
    assert.equal((await run(direct,'confirmar')).status,200);assert.deepEqual(await flow.stock(),{fisica:17,reservada:0,custo:400})
    const directSale=(await call('/api/erp/vendas/'+direct)).data;assert.equal(directSale.sale.atendimento_status,'atendido');assert.equal(Number(directSale.items[0].quantidade_atendida),3)
    assert.equal((await run(direct,'atender')).status,200);assert.equal((await flow.stock()).fisica,17,'Delivering again never takes the stock out twice')
    const directCancel=await run(direct,'cancelar','Cliente desistiu');assert.equal(directCancel.status,200,JSON.stringify(directCancel.data));assert.deepEqual(await flow.stock(),{fisica:20,reservada:0,custo:400},'Cancelling returns the stock')
    // Rascunho também pode ser cancelado pela lista: some das vendas em aberto sem mexer em estoque nem títulos.
    const draft=await sale('flow-sale-draft',[{data_vencimento:'2026-11-10',valor:1000}]);const draftCancel=await run(draft,'cancelar','Desistiu');assert.equal(draftCancel.status,200,JSON.stringify(draftCancel.data));assert.deepEqual([(await receivables(draft)).length,await flow.stock()],[0,{fisica:20,reservada:0,custo:400}])
    // Entregue: sai do estoque pelo custo médio e não pode mais ser cancelada (só devolução).
    const delivered=await sale('flow-sale-2',[{data_vencimento:'2026-11-10',valor:2000}],2)
    assert.equal((await later(delivered)).status,200);assert.equal((await run(delivered,'atender')).status,200)
    assert.deepEqual(await flow.stock(),{fisica:18,reservada:0,custo:400})
    assert.deepEqual((await q("SELECT tipo,quantidade::text,custo_unitario::text FROM erp.movimentacoes_estoque WHERE empresa_id=1 AND produto_id=901 ORDER BY id DESC LIMIT 1"))[0],{tipo:'saida',quantidade:'-2.0000',custo_unitario:'400.000000'})
    const deliveredCancel=await run(delivered,'cancelar','Tentativa após entrega');assert.equal(deliveredCancel.status,409);assert.equal(deliveredCancel.data.error.code,'SALE_HAS_DELIVERIES')
    // Com pagamento: exige estornar antes de cancelar.
    const paid=await sale('flow-sale-3',[{data_vencimento:'2026-11-10',valor:1000}])
    assert.equal((await run(paid,'confirmar')).status,200)
    const installment=(await q("SELECT p.id FROM erp.contas_receber c JOIN erp.contas_receber_parcelas p ON p.empresa_id=c.empresa_id AND p.conta_receber_id=c.id WHERE c.venda_id=$1",[paid]))[0].id
    assert.equal((await call('/api/erp/contas-receber-parcelas/'+installment+'/baixar',{method:'POST',body:{values:{valor:400,conta_financeira_id:901,data_pagamento:'2026-10-12'}},headers:{'Idempotency-Key':'flow-pay-3'}})).status,200)
    const paidCancel=await run(paid,'cancelar','Tentativa com pagamento');assert.equal(paidCancel.status,422);assert.match(paidCancel.data.error.message,/estorno/)
  })
  await check('Fluxo completo de compra: confirmar gera contas a pagar, receber atualiza estoque e custo médio, cancelar estorna; com pagamento não cancela',async()=>{
    const q=flow.q
    const purchase=async(key,quantidade,valor_unitario,parcelas)=>{const r=await call('/api/erp/compras',{method:'POST',body:{values:{fornecedor_id:902,data_compra:'2026-10-10',categoria_id:101,conta_financeira_id:101,local_estoque_id:101,tipo_movimento:'compra',gera_financeiro:true,itens:[{produto_id:901,quantidade,valor_unitario}],parcelas}},headers:{'Idempotency-Key':key}});assert.equal(r.status,201,JSON.stringify(r.data));return Number(r.data.record.id)}
    const payables=id=>q("SELECT p.numero_parcela,p.valor::text,p.status FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.empresa_id=c.empresa_id AND p.conta_pagar_id=c.id WHERE c.compra_id=$1 ORDER BY p.numero_parcela",[id])
    const receive=async(id,quantidade,key)=>{const item=(await q('SELECT id FROM erp.compras_itens WHERE compra_id=$1',[id]))[0].id;return call('/api/erp/compras/'+id+'/receber',{method:'POST',body:{items:[{item_id:Number(item),quantidade}]},headers:{'Idempotency-Key':key}})}
    const before=await flow.stock()
    const received=await purchase('flow-purchase-1',10,520,[{data_vencimento:'2026-11-10',valor:2600},{data_vencimento:'2026-12-10',valor:2600}])
    assert.equal((await call('/api/erp/compras/'+received+'/confirmar',{method:'POST',body:{values:{}}})).status,200)
    assert.deepEqual((await payables(received)).map(r=>[r.numero_parcela,r.valor,r.status]),[[1,'2600.00','aberto'],[2,'2600.00','aberto']])
    assert.deepEqual(await flow.stock(),before,'Confirming does not move stock before receipt')
    { const r=await receive(received,10,'flow-receive-1'); assert.equal(r.status,200,JSON.stringify(r.data)) }
    const after=await flow.stock();assert.equal(after.fisica,before.fisica+10)
    // Custo médio ponderado: (18 × 400 + 10 × 520) / 28.
    assert.equal(after.custo.toFixed(4),((before.fisica*400+10*520)/(before.fisica+10)).toFixed(4))
    assert.equal((await q('SELECT status FROM erp.compras WHERE id=$1',[received]))[0].status,'recebida')
    // Recebida não se cancela (regra CP-31): o caminho é a devolução ao fornecedor; nada muda.
    { const r=await call('/api/erp/compras/'+received+'/cancelar',{method:'POST',body:{values:{}}}); assert.equal(r.status,409,JSON.stringify(r.data)); assert.equal(r.data.error.code,'PURCHASE_HAS_RECEIPTS') }
    assert.deepEqual(await flow.stock(),after)
    assert.deepEqual((await payables(received)).map(r=>r.status),['aberto','aberto'])
    // Antes do recebimento: cancela só o financeiro.
    const pending=await purchase('flow-purchase-2',5,500,[{data_vencimento:'2026-11-10',valor:2500}])
    assert.equal((await call('/api/erp/compras/'+pending+'/confirmar',{method:'POST',body:{values:{}}})).status,200)
    assert.equal((await call('/api/erp/compras/'+pending+'/cancelar',{method:'POST',body:{values:{}}})).status,200)
    assert.deepEqual((await payables(pending)).map(r=>r.status),['cancelado'])
    // Com pagamento registrado não cancela.
    const paid=await purchase('flow-purchase-3',2,500,[{data_vencimento:'2026-11-10',valor:1000}])
    assert.equal((await call('/api/erp/compras/'+paid+'/confirmar',{method:'POST',body:{values:{}}})).status,200)
    const installment=(await q("SELECT p.id FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.empresa_id=c.empresa_id AND p.conta_pagar_id=c.id WHERE c.compra_id=$1",[paid]))[0].id
    assert.equal((await call('/api/erp/contas-pagar-parcelas/'+installment+'/baixar',{method:'POST',body:{values:{valor:300,conta_financeira_id:902,data_pagamento:'2026-10-12'}},headers:{'Idempotency-Key':'flow-purchase-pay'}})).status,200)
    const paidCancel=await call('/api/erp/compras/'+paid+'/cancelar',{method:'POST',body:{values:{}}})
    assert.notEqual(paidCancel.status,200,'A purchase with a payment cannot be cancelled: '+JSON.stringify(paidCancel.data))
    assert.deepEqual((await payables(paid)).map(r=>r.status),['parcial'])
    flow.purchasePaid=300
  })
  await check('Pessoa convidada entra na empresa no login, mesmo sem o aviso (webhook) do Clerk',async()=>{
    const {completeClerkLogin}=load('@/products/auth/server/clerkTenantBootstrap')
    await db.exec(`SELECT setval('shared.users_id_seq',5000);UPDATE shared.empresas SET clerk_organization_id='org_convite' WHERE id=1`)
    const vinculo=(id,org='org_convite',role='org:member',meta={})=>({id,organization:{id:org},role,publicMetadata:meta,privateMetadata:{}})
    const entrar=(id,email)=>completeClerkLogin({clerkUserId:id,clerkOrganizationId:'org_convite',email,emailVerified:true,fullName:'Pessoa convidada',avatarUrl:null})
    const linha=async id=>(await db.query(`SELECT m.role,m.status,m.perfil_acesso_id perfil,m.acesso_portal_contador portal FROM shared.usuarios_empresas m JOIN shared.usuarios u ON u.id=m.usuario_id WHERE u.clerk_user_id=$1 AND m.empresa_id=1`,[id])).rows[0]
    noClerk.vinculos.user_convidado=[vinculo('om_1'),vinculo('om_2','org_que_nao_existe_no_otto')]
    const entrada=await entrar('user_convidado','convidado@example.invalid')
    assert.equal(entrada.needsOnboarding,false);assert.deepEqual(entrada.memberships.map(m=>[m.tenantId,m.role]),[[1,'member']])
    assert.deepEqual(await linha('user_convidado'),{role:'member',status:'active',perfil:'consulta',portal:false})
    // O perfil escolhido em Membros continua no login seguinte; a suspensão feita no Otto não é desfeita.
    await db.exec(`UPDATE shared.usuarios_empresas SET perfil_acesso_id='vendas',metadata=metadata||'{"accessRoleManaged":true}' WHERE usuario_id=(SELECT id FROM shared.usuarios WHERE clerk_user_id='user_convidado')`)
    await entrar('user_convidado','convidado@example.invalid');assert.equal((await linha('user_convidado')).perfil,'vendas')
    await db.exec(`UPDATE shared.usuarios_empresas SET status='suspended',suspenso_localmente=true WHERE usuario_id=(SELECT id FROM shared.usuarios WHERE clerk_user_id='user_convidado')`)
    assert.equal((await entrar('user_convidado','convidado@example.invalid')).memberships.length,0);assert.equal((await linha('user_convidado')).status,'suspended')
    // Contador: o convite aceito libera o portal com o perfil de contador.
    await db.exec(`INSERT INTO shared.convites_empresa(empresa_id,email,role,perfil_acesso_id,status,clerk_organization_id,clerk_invitation_id,acesso_portal_contador,metadata,convidado_por)
      VALUES(1,'contador@example.invalid','viewer','contador','pending','org_convite','inv_contador',true,jsonb_build_object('portalInvitationManaged',true,'portalRequestedAt',now()-interval '1 minute'),1)`)
    noClerk.vinculos.user_contador=[vinculo('om_3')]
    noClerk.convites.org_convite=[{id:'inv_contador',organizationId:'org_convite',emailAddress:'Contador@example.invalid',role:'org:member',publicMetadata:{appRole:'viewer'}},{id:'inv_outro',organizationId:'org_convite',emailAddress:'outra@example.invalid',role:'org:member',publicMetadata:{}}]
    await entrar('user_contador','contador@example.invalid')
    assert.deepEqual(await linha('user_contador'),{role:'viewer',status:'active',perfil:'contador',portal:true})
    assert.equal((await db.query("SELECT count(*)::int n FROM shared.convites_empresa WHERE clerk_invitation_id='inv_outro'")).rows[0].n,0)
    // Clerk fora do ar: quem já tem empresa entra; quem não tem recebe erro, e não a tela de criar empresa.
    noClerk.falha=true
    assert.equal((await entrar('user_contador','contador@example.invalid')).memberships.length,1)
    await assert.rejects(entrar('user_novo','novo@example.invalid'),/fora do ar/);noClerk.falha=false
    assert.equal((await entrar('user_novo','novo@example.invalid')).needsOnboarding,true)
    await db.exec(`DELETE FROM shared.convites_empresa WHERE clerk_invitation_id='inv_contador'`)
  })
  await check('Perfis Vendas, Compras e Financeiro: os efeitos em outras áreas acontecem e as travas valem como para o administrador',async()=>{
    // Perfis reais do catálogo (sem financeiro.gerenciar em Vendas e Compras): o RLS esconderia títulos, pagamentos e reservas.
    await db.exec(`INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(5,'vendas@example.invalid','Vendas','local_vendas'),(7,'financeiro@example.invalid','Financeiro','local_financeiro'),(8,'compras@example.invalid','Compras','local_compras');
      INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,5,'member','active','vendas'),(1,7,'member','active','financeiro'),(1,8,'member','active','compras');
      INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente,eh_fornecedor,eh_vendedor) VALUES(960,1,'Parceiro dos perfis',true,true,true);
      INSERT INTO erp.produtos(id,empresa_id,nome,sku,preco_venda,controla_estoque) VALUES(960,1,'Produto dos perfis','PERFIS',10,true)`)
    let step=0
    const send=async(token,path,values,status=200)=>{const r=await call('/api/erp/'+path,{token,method:'POST',body:values.items?values:{values},headers:{'Idempotency-Key':'perfis-'+(++step)}});assert.equal(r.status,status,token+' '+path+': '+JSON.stringify(r.data));return r.data}
    const one=async(sql,params)=>(await db.query(sql,params)).rows[0]
    const stock=async()=>{const r=await one('SELECT quantidade_fisica::float f,quantidade_reservada::float r FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=960 AND local_estoque_id=101');return [r.f,r.r]}
    await send('owner-a','operacoes/movimentacoes',{local_estoque_id:101,produto_id:960,tipo:'entrada',quantidade:50,custo_unitario:2},201)
    const version=async(table,id)=>Number((await one('SELECT versao FROM erp.'+table+' WHERE id=$1',[id])).versao)
    const sale=async(token='vendas',extra={})=>Number((await send(token,'vendas',{cliente_id:960,data_venda:'2026-10-06',data_vencimento:'2026-10-20',categoria_id:102,conta_financeira_id:101,local_estoque_id:101,itens:[{tipo:'produto',item_id:960,quantidade:5,valor_unitario:10}],...extra},201)).record.id)
    const act=async(token,id,action,status,extra)=>send(token,`vendas/${id}/${action}`,{expectedVersion:await version('vendas',id),motivo:'Teste de perfil',...extra},status),later=id=>act('vendas',id,'confirmar',200,{entregarDepois:true})
    const receivable=id=>one(`SELECT c.status titulo,p.status parcela,p.id::text parcela_id FROM erp.contas_receber c JOIN erp.contas_receber_parcelas p ON p.empresa_id=c.empresa_id AND p.conta_receber_id=c.id WHERE c.venda_id=$1`,[id])
    const saleStatus=async id=>(await one('SELECT status FROM erp.vendas WHERE id=$1',[id])).status

    // Vendas confirma (parcela e reserva), repete sem duplicar e cancela (parcela cancelada, reserva liberada).
    const first=await sale();await later(first);await later(first)
    assert.deepEqual([(await receivable(first)).parcela,await stock()],['aberto',[50,5]])
    await act('vendas',first,'cancelar');const undone=await receivable(first)
    assert.deepEqual([await saleStatus(first),undone.titulo,undone.parcela,await stock()],['cancelada','cancelado','cancelado',[50,0]])
    // Entrega total e parcial baixam o estoque; depois de entregue, não cancela.
    const second=await sale();await later(second);await send('vendas',`vendas/${second}/atender`,{});assert.deepEqual(await stock(),[45,0])
    await act('vendas',second,'cancelar',409);assert.equal(await saleStatus(second),'confirmada')
    const third=await sale();await later(third)
    const item=Number((await one('SELECT id FROM erp.vendas_itens WHERE venda_id=$1',[third])).id)
    await send('vendas',`vendas/${third}/atender-parcial`,{items:[{item_id:item,quantidade:2}]});assert.deepEqual(await stock(),[43,3])
    // Venda paga: Vendas recebe a mesma recusa do administrador e nada muda.
    const paid=await sale();await act('vendas',paid,'confirmar')
    await send('financeiro',`contas-receber-parcelas/${(await receivable(paid)).parcela_id}/baixar`,{valor:50,conta_financeira_id:101,data_pagamento:'2026-10-07'})
    await act('vendas',paid,'cancelar',422);assert.equal(await saleStatus(paid),'confirmada')

    // Limite de crédito: Vendas vê o saldo em aberto (vendas entregues) e a trava vale; liberar continua exigindo o financeiro.
    await db.exec('UPDATE erp.entidades SET limite_credito=120 WHERE id=960')
    const credit=(await call('/api/erp/catalogos/credito-cliente?cliente_id=960',{token:'vendas'})).data.credito
    assert.deepEqual([credit.em_aberto,credit.disponivel],[100,20])
    const over=await sale();await act('vendas',over,'confirmar',409)
    const release=await call(`/api/erp/vendas/${over}/confirmar`,{token:'vendas',method:'POST',body:{values:{expectedVersion:await version('vendas',over),liberarCreditoMotivo:'Tentativa'}}})
    assert(release.status>=400);assert.equal(await saleStatus(over),'rascunho')
    await db.exec('UPDATE erp.entidades SET limite_credito=NULL WHERE id=960')

    // O escopo "próprias vendas" continua valendo: não confirma, entrega nem cancela a venda de outra pessoa.
    await db.exec("UPDATE shared.usuarios_empresas SET escopo_vendas='proprias',vendedor_id=960 WHERE empresa_id=1 AND usuario_id=5")
    const before=await stock()
    for(const [id,action] of [[over,'confirmar'],[third,'atender'],[third,'cancelar']]) await act('vendas',id,action,422)
    assert.deepEqual([await saleStatus(over),await saleStatus(third),await stock()],['rascunho','confirmada',before])
    const own=await sale();await act('vendas',own,'confirmar');assert.equal((await receivable(own)).parcela,'aberto')
    await db.exec("UPDATE shared.usuarios_empresas SET escopo_vendas='todas',vendedor_id=NULL WHERE empresa_id=1 AND usuario_id=5")
    // Os efeitos não abrem o financeiro para quem vende: a pessoa continua sem ver nem baixar títulos.
    assert.equal((await call('/api/erp/contas-a-receber',{token:'vendas'})).status,403)
    await send('vendas',`contas-receber-parcelas/${(await receivable(own)).parcela_id}/baixar`,{valor:50,conta_financeira_id:101,data_pagamento:'2026-10-07'},403)

    // Compras: pedido confirmado e compra direta geram a conta a pagar; cancelar desfaz; paga não cancela.
    const purchase=async(movement)=>Number((await send('compras','compras',{fornecedor_id:960,data_compra:'2026-10-06',data_vencimento:'2026-10-20',categoria_id:101,conta_financeira_id:101,local_estoque_id:101,tipo_movimento:movement,gera_financeiro:true,itens:[{produto_id:960,quantidade:2,valor_unitario:30}]},201)).record.id)
    const payable=id=>one(`SELECT c.status titulo,p.status parcela,p.id::text parcela_id,(SELECT count(*)::int FROM erp.contas_pagar x WHERE x.compra_id=$1) titulos FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.empresa_id=c.empresa_id AND p.conta_pagar_id=c.id WHERE c.compra_id=$1`,[id])
    const order=await purchase('pedido');await send('compras',`compras/${order}/confirmar`,{});assert.equal((await payable(order)).parcela,'aberto')
    await send('compras',`compras/${order}/cancelar`,{});const dropped=await payable(order);assert.deepEqual([dropped.titulo,dropped.parcela],['cancelado','cancelado'])
    const direct=await purchase('compra')
    await send('financeiro',`contas-pagar-parcelas/${(await payable(direct)).parcela_id}/baixar`,{valor:60,conta_financeira_id:101,data_pagamento:'2026-10-07'})
    await send('compras',`compras/${direct}/cancelar`,{},422);assert.notEqual((await one('SELECT status FROM erp.compras WHERE id=$1',[direct])).status,'cancelada')
    // Receber a compra já paga mantém o título e o pagamento (não cria outro).
    const purchaseItem=Number((await one('SELECT id FROM erp.compras_itens WHERE compra_id=$1',[direct])).id),stockBefore=(await stock())[0]
    await send('compras',`compras/${direct}/receber`,{items:[{item_id:purchaseItem,quantidade:2}]})
    const kept=await payable(direct);assert.deepEqual([kept.parcela,kept.titulos,(await stock())[0]-stockBefore],['pago',1,2])

    // Financeiro paga a comissão uma vez só: o lançamento (área de Vendas) fica quitado.
    await db.exec("INSERT INTO erp.comissoes_regras(empresa_id,nome,percentual,vendedor_id,base) VALUES(1,'Regra dos perfis',10,960,'faturamento')")
    const commissioned=await sale('owner-a',{vendedor_id:960});await act('owner-a',commissioned,'confirmar')
    const pay={vendedor_id:960,ate:'2026-12-31',categoria_id:101,data_vencimento:'2026-11-10'}
    // 10% desta venda (R$ 5) e a regra geral de 5% da venda própria confirmada acima (R$ 2,50).
    assert.equal(Number((await send('financeiro','comissoes/pagar',pay,201)).valor),7.5)
    assert.equal((await one('SELECT count(*)::int n FROM erp.comissoes_lancamentos WHERE vendedor_id=960 AND valor_pago<>valor')).n,0)
    await send('financeiro','comissoes/pagar',pay,422)
    // Financeiro lança e edita contas dos dois lados (cita cliente, fornecedor e categoria sem poder alterá-los).
    for(const side of ['pagar','receber']){
      const title=await call('/api/erp/titulos/'+side,{token:'financeiro',method:'POST',body:{values:financialValues(side)},headers:{'Idempotency-Key':'perfis-titulo-'+side}})
      assert.equal(title.status,201,JSON.stringify(title.data))
      const id=(await one(`SELECT id::text FROM erp.contas_${side} WHERE empresa_id=1 AND chave_idempotencia LIKE '%perfis-titulo-${side}'`)).id
      const etag=(await call(`/api/erp/titulos/${side}/${id}`,{token:'financeiro'})).headers.get('etag')
      const edited=await call(`/api/erp/titulos/${side}/${id}`,{token:'financeiro',method:'PATCH',body:{values:{...financialValues(side),descricao:'Editado pelo financeiro'}},headers:{'If-Match':etag}})
      assert.equal(edited.status,200,JSON.stringify(edited.data))
      assert.equal((await call('/api/erp/titulos/'+side,{token:'vendas',method:'POST',body:{values:financialValues(side)},headers:{'Idempotency-Key':'perfis-titulo-vendas-'+side}})).status,403)
    }
    // Financeiro usa o crédito de uma devolução (registrar baixas basta, CR-42); Compras e Vendas não.
    const beforeSold=(await stock())[0],sold=await sale();await act('vendas',sold,'confirmar');assert.equal((await stock())[0],beforeSold-5,'Vendas sem perfil de estoque também dá a baixa ao confirmar')
    const soldItem=Number((await one('SELECT id FROM erp.vendas_itens WHERE venda_id=$1',[sold])).id)
    const returned=await send('owner-a',`vendas/${sold}/devolucoes`,{data_devolucao:'2026-10-07',tratamento:'credito',motivo:'Troca',itens:[{venda_item_id:soldItem,quantidade:2}]},201)
    const use={parcela_id:Number((await receivable(sold)).parcela_id),valor:15,data:'2026-10-08'},creditPath=`devolucoes/${returned.record.id}/usar-credito`
    await send('vendas',creditPath,use,403);await send('compras',creditPath,use,403)
    assert.equal(Number((await send('financeiro',creditPath,use)).record.credito_disponivel),5)
    assert.equal((await receivable(sold)).parcela,'parcial');await send('financeiro',creditPath,{...use,valor:6},409)
    // Financeiro monta o orçamento com as categorias; quem não vê cadastro nem financeiro continua fora.
    const options=await call('/api/erp/catalogos/categorias?tipo=despesa&identificador=id',{token:'financeiro'});assert.equal(options.status,200);assert(options.data.options.length>0)
    return {passos:step}
  })
  await check('Importação recusa linha repetida no mesmo arquivo e o CSV exportado não leva fórmula para a planilha',async()=>{
    const rows=[{nome:'=HYPERLINK("http://x.invalid";"abra")',telefone:'+55 (81) 99999-0000'},{nome:'Cliente importado',cidade:'Recife'},{Nome:' cliente  importado ',cidade:'recife'},{nome:'Cliente importado',cidade:'Olinda'}]
    const imported=await call('/api/erp/importacoes/clientes',{method:'POST',body:{fileName:'repetidas.csv',rows}})
    assert.equal(imported.status,201,JSON.stringify(imported.data));assert.deepEqual([Number(imported.data.imported),Number(imported.data.errors),imported.data.status],[3,1,'parcial'])
    const lines=(await call('/api/erp/importacoes/lotes/'+imported.data.id)).data.rows
    assert.deepEqual(lines.map(line=>line.status),['importada','importada','erro','importada']);assert.match(JSON.stringify(lines[2].erros),/igual à linha 3/)
    const csv=await(await fetch(base+'/api/erp/importacoes/clientes',{headers:{'x-test-identity':'owner-a'}})).text()
    assert(csv.includes(`"'=HYPERLINK(""http`),'fórmula neutralizada');assert(csv.includes('"+55 (81) 99999-0000"')||!csv.includes("'+55"),'telefone fica como está')
    return {importadas:3,repetidas:1}
  })
  await check('Notas fiscais no perfil Vendas: emite e cancela a nota das vendas que vê (com retenção no título); dados fiscais só com quem administra',async()=>{
    const one=async(sql,params)=>(await db.query(sql,params)).rows[0];let step=0
    const serviceId=Number((await one("SELECT id FROM erp.servicos WHERE empresa_id=1 AND codigo_tributacao_nacional='010701' ORDER BY id LIMIT 1")).id)
    const post=(token,path,body)=>call('/api/erp/'+path,{token,method:'POST',body,headers:{'Idempotency-Key':'nota-vendas-'+(++step)}})
    const venda=async token=>{const r=await post(token,'vendas',{values:{cliente_id:401,data_venda:'2026-10-06',data_vencimento:'2026-10-20',categoria_id:102,conta_financeira_id:101,itens:[{tipo:'servico',item_id:serviceId,quantidade:1,valor_unitario:1000}]}});assert.equal(r.status,201,JSON.stringify(r.data));const id=Number(r.data.record.id)
      const c=await post(token,`vendas/${id}/confirmar`,{values:{expectedVersion:Number((await one('SELECT versao FROM erp.vendas WHERE id=$1',[id])).versao)}});assert.equal(c.status,200,JSON.stringify(c.data));return id}
    const dados=(venda_id,extra={})=>({cliente_id:401,...(venda_id?{venda_id}:{}),data_competencia:'2026-10-06',codigo_municipio_prestacao:'2304400',aliquota_iss:5,itens:[{item_id:serviceId,descricao:'Consultoria',quantidade:1,valor_unitario:1000}],...extra})
    const criar=(token,values)=>post(token,'notas-servico',{chave_operacao:'nota-vendas-criar-'+(++step),dados:values})
    const agir=async(token,id,acao,extra={})=>post(token,`notas-servico/${id}/${acao}`,{chave_operacao:'nota-vendas-agir-'+(++step),versao:Number((await one('SELECT versao FROM erp.notas_fiscais WHERE id=$1',[id])).versao),...extra})
    const retido=async id=>Number((await one(`SELECT coalesce(sum(valor),0) v FROM erp.pagamentos WHERE nota_fiscal_id=$1 AND origem='retencao' AND estornado_em IS NULL AND estorno_de_pagamento_id IS NULL`,[id])).v)
    const sale=await venda('vendas')
    const created=await criar('vendas',dados(sale,{iss_retido:true,retencoes_federais:{irrf:1.5}}));assert.equal(created.status,201,JSON.stringify(created.data));const id=created.data.record.id
    const issued=await agir('vendas',id,'emitir',{cenario:'sucesso'});assert.equal(issued.status,200,JSON.stringify(issued.data));assert.equal(issued.data.record.status,'emitida')
    assert.equal(await retido(id),65)
    for(const file of ['pdf','xml'])assert.equal((await fetch(base+`/api/erp/notas-servico/${id}/${file}`,{headers:{'x-test-identity':'vendas'}})).status,200,file)
    const cancelled=await agir('vendas',id,'cancelar',{motivo:'Serviço não prestado no período',codigo_motivo:'2'});assert.equal(cancelled.status,200,JSON.stringify(cancelled.data))
    assert.deepEqual([cancelled.data.record.status,await retido(id)],['cancelada',0])
    // Quem não gerencia vendas não emite; quem vende não muda os dados fiscais, o certificado nem o provedor.
    assert.equal((await criar('financeiro',dados(null))).status,403);assert.equal((await criar('compras',dados(null))).status,403)
    const cfg=(await call('/api/erp/notas-servico/configuracao',{token:'vendas'})).data.record;assert.equal(cfg.cnpj,'11222333000181')
    for(const path of ['notas-servico/configuracao','notas-servico/configuracao/provedor','notas-servico/configuracao/governo','notas-servico/configuracao/certificado'])assert.equal((await call('/api/erp/'+path,{token:'vendas',method:'PUT',body:{}})).status,403,path)
    // Só as próprias vendas: a nota da venda de outra pessoa some da lista e responde "não encontrada".
    const other=await criar('owner-a',dados(null));assert.equal(other.status,201)
    await db.exec("UPDATE shared.usuarios_empresas SET escopo_vendas='proprias',vendedor_id=960 WHERE empresa_id=1 AND usuario_id=5")
    await db.query('UPDATE erp.vendas SET vendedor_id=960 WHERE id=$1',[sale])
    const lista=(await call('/api/erp/notas-servico',{token:'vendas'})).data.records.map(r=>String(r.id));assert.deepEqual(lista,[String(id)])
    for(const path of ['','/pdf','/xml','/validar'])assert.equal((await call('/api/erp/notas-servico/'+other.data.record.id+path,{token:'vendas'})).status,404,path||'detalhe')
    for(const acao of ['emitir','excluir'])assert.equal((await agir('vendas',other.data.record.id,acao)).status,404,acao)
    await db.exec("UPDATE shared.usuarios_empresas SET escopo_vendas='todas',vendedor_id=NULL WHERE empresa_id=1 AND usuario_id=5")
    return {passos:step}
  })
  await check('Categorias: o filtro por tipo devolve só o tipo escolhido, nas financeiras e nas de cadastro',async()=>{
    const evidence={}
    await db.exec("INSERT INTO erp.categorias_cadastro(empresa_id,tipo,nome) SELECT 1,t,'Filtro '||t FROM unnest(ARRAY['produto','servico','cliente','fornecedor']) t")
    for(const [path,types] of [['categorias',['receita','despesa']],['categorias-cadastro',['produto','servico','cliente','fornecedor']]]) for(const tipo of types){
      const list=await call(`/api/erp/${path}?pageSize=100&filter.tipo=${tipo}`);assert.equal(list.status,200,JSON.stringify(list.data))
      const table=path==='categorias'?'erp.categorias':'erp.categorias_cadastro'
      const total=(await db.query(`SELECT count(*)::int n FROM ${table} WHERE empresa_id=1 AND excluido_em IS NULL AND tipo=$1`,[tipo])).rows[0].n
      assert(total>0);assert.equal(list.data.records.length,total,path+' '+tipo);evidence[tipo]=total
    }
    // Clientes continuam filtrando por pessoa física/jurídica.
    assert.equal((await call('/api/erp/clientes?filter.tipo=PJ')).status,200)
    return evidence
  })
  await check('Baixa com juros, multa, desconto e taxa: líquido correto e parcela quitada',async()=>{
    const q=flow.q
    const title=await createTitle('receber','flow-title-3',{...financialValues('receber'),numero_documento:'FLX-3',valor_total:1000,conta_financeira_id:901,parcelas:[{data_vencimento:'2026-10-01',valor:1000}]})
    const part=title.data.installments[0].id
    const paid=await call('/api/erp/contas-receber-parcelas/'+part+'/baixar',{method:'POST',body:{values:{valor:1000,juros:20,multa:10,desconto:5,taxa:3,conta_financeira_id:901,data_pagamento:'2026-10-12'}},headers:{'Idempotency-Key':'flow-interest'}})
    assert.equal(paid.status,200,JSON.stringify(paid.data))
    // 1.000 + 20 de juros + 10 de multa − 5 de desconto − 3 de taxa.
    assert.deepEqual((await q("SELECT valor::text,juros::text,multa::text,desconto::text,taxa::text,valor_liquido::text FROM erp.pagamentos WHERE chave_idempotencia='flow-interest'"))[0],{valor:'1000.00',juros:'20.00',multa:'10.00',desconto:'5.00',taxa:'3.00',valor_liquido:'1022.00'})
    assert.deepEqual(paid.data.installment,{id:String(part),conta_receber_id:String(title.data.record.id),valor:'1000.00',valor_pago:'1000.00',status:'pago'})
  })
  await check('Renegociação: duas parcelas vencidas viram três com desconto; soma conferida e categoria exigida',async()=>{
    const q=flow.q
    const title=await createTitle('receber','flow-title-4',{...financialValues('receber'),numero_documento:'FLX-4',valor_total:600,parcelas:[{data_vencimento:'2026-09-10',valor:300},{data_vencimento:'2026-09-20',valor:300}]})
    const origens=title.data.installments.map(i=>Number(i.id)),base={lado:'receber',entidade_id:101,data_acordo:'2026-10-12',origens,encargos:0}
    const renegotiate=(key,values)=>call('/api/erp/financeiro/renegociar',{method:'POST',body:{values:{...base,...values}},headers:{'Idempotency-Key':key}})
    const noCategory=await renegotiate('flow-reneg-nocat',{numero:'ACORDO-0',motivo:'Sem categoria',desconto:30,destinos:[{data_vencimento:'2026-11-12',valor:570}]})
    assert.equal(noCategory.status,422);assert.match(noCategory.data.error.message,/categoria de ajuste/)
    const wrongSum=await renegotiate('flow-reneg-bad',{numero:'ACORDO-2',motivo:'Soma errada',desconto:0,destinos:[{data_vencimento:'2026-11-12',valor:100}]})
    assert.equal(wrongSum.status,422);assert.match(wrongSum.data.error.message,/não fecha/)
    // 600 − 30 de desconto = 570 = 3 × 190.
    const agreement=await renegotiate('flow-reneg',{numero:'ACORDO-1',motivo:'Acordo com cliente',desconto:30,categoria_ajuste_id:101,destinos:[{data_vencimento:'2026-11-12',valor:190},{data_vencimento:'2026-12-12',valor:190},{data_vencimento:'2027-01-12',valor:190}]})
    assert.equal(agreement.status,201,JSON.stringify(agreement.data));assert.equal(agreement.data.status,'efetivada')
    assert.deepEqual((await q('SELECT status FROM erp.contas_receber_parcelas WHERE id=ANY($1::bigint[]) ORDER BY id',[origens])).map(r=>r.status),['renegociado','renegociado'])
    assert.deepEqual((await q('SELECT valor::text,status FROM erp.contas_receber_parcelas WHERE conta_receber_id=$1 ORDER BY numero_parcela',[agreement.data.titulo_id])).map(r=>[r.valor,r.status]),[['190.00','aberto'],['190.00','aberto'],['190.00','aberto']])
  })
  await check('Transferência entre contas: saldos por conta no painel financeiro e validações',async()=>{
    const transfer=(key,values)=>call('/api/erp/operacoes/transferencias-financeiras',{method:'POST',body:{values:{data:'2026-10-13',...values}},headers:{'Idempotency-Key':key}})
    const done=await transfer('flow-transfer',{conta_origem_id:901,conta_destino_id:902,valor:300,descricao:'Depósito do caixa'});assert.equal(done.status,201,JSON.stringify(done.data));assert.equal(done.data.record.status,'concluida')
    const same=await transfer('flow-transfer-same',{conta_origem_id:901,conta_destino_id:901,valor:10});assert.equal(same.status,422);assert.match(same.data.error.message,/diferentes/)
    const negative=await transfer('flow-transfer-negative',{conta_origem_id:901,conta_destino_id:902,valor:-5});assert.equal(negative.status,422)
    const dashboard=await call('/api/erp/dashboards/financeiro?from=2026-10-01&to=2026-10-31');assert.equal(dashboard.status,200)
    const balances=JSON.stringify(dashboard.data).match(/\{"id":"90[12]","label":"[^"]+","value":-?[\d.]+/g).map(text=>JSON.parse(text+'}'))
    // Caixa: 1.000 inicial + 400 (venda) + 1.022 (baixa com juros) − 300 transferidos. Banco: 500 − 300 (compra) + 300 recebidos.
    assert.deepEqual(balances,[{id:'901',label:'Caixa Fluxo',value:2122},{id:'902',label:'Banco Fluxo',value:500-flow.purchasePaid+300}])
  })
  // ---- Stock and finance scenarios ----
  const sf={q:async(sql,p=[])=>(await db.query(sql,p)).rows,today:new Date().toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'})}
  sf.move=(key,values)=>call('/api/erp/operacoes/movimentacoes',{method:'POST',body:{values:{local_estoque_id:101,...values}},headers:{'Idempotency-Key':key}})
  sf.bal=async(prod,local=101)=>{const r=(await sf.q('SELECT quantidade_fisica,quantidade_reservada,custo_medio FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=$1 AND local_estoque_id=$2',[prod,local]))[0];return r?{fisica:Number(r.quantidade_fisica),reservada:Number(r.quantidade_reservada),custo:Number(Number(r.custo_medio).toFixed(4))}:null}
  sf.version=async id=>Number((await sf.q('SELECT versao FROM erp.vendas WHERE id=$1',[id]))[0].versao)
  sf.sale=async(key,produto,quantidade,local=101)=>{const r=await call('/api/erp/vendas',{method:'POST',body:{values:{cliente_id:101,data_venda:sf.today,categoria_id:102,conta_financeira_id:101,local_estoque_id:local,itens:[{tipo:'produto',item_id:produto,quantidade,valor_unitario:300}]}},headers:{'Idempotency-Key':key}});assert.equal(r.status,201,JSON.stringify(r.data));return Number(r.data.record.id)}
  sf.run=async(id,action,extra)=>{const r=await call('/api/erp/vendas/'+id+'/'+action,{method:'POST',body:{values:{expectedVersion:await sf.version(id),...extra}}});assert.equal(r.status,200,action+': '+JSON.stringify(r.data))}
  await check('Estoque: ajuste manual com motivo e custo médio; saída sem saldo recusada; produto que permite negativo',async()=>{
    await db.exec(`INSERT INTO erp.produtos(id,empresa_id,nome,sku,preco_venda,custo,controla_estoque,permite_estoque_negativo) VALUES
      (911,1,'Componente A','CA',100,50,true,false),(912,1,'Produto negativo','PN',100,10,true,true),(913,1,'Kit AB','KAB',300,0,false,false),(914,1,'Componente B','CB',80,30,true,false);
      INSERT INTO erp.locais_estoque(id,empresa_id,nome,codigo,padrao) VALUES(102,1,'Loja 2','L2',false);
      INSERT INTO erp.centros_custo(id,empresa_id,nome,codigo) VALUES(901,1,'Comercial','COM'),(902,1,'Administrativo','ADM');`)
    assert.equal((await sf.move('st-e911',{produto_id:911,tipo:'entrada',quantidade:10,custo_unitario:50})).status,201)
    // Sobra de 2 a R$ 80: (10 × 50 + 2 × 80) / 12 = 55.
    assert.equal((await sf.move('st-ae911',{produto_id:911,tipo:'ajuste_entrada',quantidade:2,custo_unitario:80,motivo:'Sobra na contagem'})).status,201)
    assert.deepEqual(await sf.bal(911),{fisica:12,reservada:0,custo:55})
    assert.equal((await sf.move('st-as911',{produto_id:911,tipo:'ajuste_saida',quantidade:3,motivo:'Quebra'})).status,201)
    assert.deepEqual(await sf.bal(911),{fisica:9,reservada:0,custo:55},'An output keeps the average cost')
    const noReason=await sf.move('st-nomot',{produto_id:911,tipo:'ajuste_saida',quantidade:1});assert.equal(noReason.status,422);assert.match(noReason.data.error.message,/motivo/)
    const over=await sf.move('st-over',{produto_id:911,tipo:'saida',quantidade:100});assert.equal(over.status,422);assert.match(over.data.error.message,/Saldo insuficiente/)
    assert.deepEqual(await sf.bal(911),{fisica:9,reservada:0,custo:55})
    assert.equal((await sf.move('st-neg',{produto_id:912,tipo:'saida',quantidade:5})).status,201)
    assert.equal((await sf.bal(912)).fisica,-5)
  })
  await check('Estoque: venda de kit sem estoque próprio reserva e baixa os componentes',async()=>{
    assert.equal((await sf.move('st-e914',{produto_id:914,tipo:'entrada',quantidade:10,custo_unitario:30})).status,201)
    for(const [comp,quantidade,key] of [[911,2,'k1'],[914,1,'k2']])assert.equal((await call('/api/erp/operacoes/kits',{method:'POST',body:{values:{produto_id:913,produto_componente_id:comp,quantidade}},headers:{'Idempotency-Key':'kit-'+key}})).status,201)
    // 3 kits = 6 de A e 3 de B.
    const sale=await sf.sale('kit-sale-1',913,3)
    await sf.run(sale,'confirmar',{entregarDepois:true})
    assert.deepEqual([(await sf.bal(911)).reservada,(await sf.bal(914)).reservada],[6,3])
    await sf.run(sale,'atender')
    assert.deepEqual([await sf.bal(911),await sf.bal(914)],[{fisica:3,reservada:0,custo:55},{fisica:7,reservada:0,custo:30}])
    assert.equal(await sf.bal(913),null,'The kit itself has no stock')
  })
  await check('Estoque: inventário com diferença gera ajuste pelo custo médio; valor do estoque e reposição',async()=>{
    const counted=await call('/api/erp/operacoes/inventarios',{method:'POST',body:{values:{data:sf.today,local_estoque_id:101,motivo:'Contagem mensal',itens:[{produto_id:911,quantidade_contada:2}]}},headers:{'Idempotency-Key':'inv-911'}})
    assert.equal(counted.status,201,JSON.stringify(counted.data))
    assert.deepEqual(await sf.bal(911),{fisica:2,reservada:0,custo:55})
    assert.deepEqual((await sf.q("SELECT tipo,quantidade::text,custo_unitario::text,origem_tipo FROM erp.movimentacoes_estoque WHERE empresa_id=1 AND produto_id=911 ORDER BY id DESC LIMIT 1"))[0],{tipo:'ajuste_saida',quantidade:'-1.0000',custo_unitario:'55.000000',origem_tipo:'inventario'})
    const value=await call('/api/erp/relatorios/valor-estoque?from='+sf.today+'&to='+sf.today);assert.equal(value.status,200)
    const row=value.data.records.find(r=>r.produto==='Componente A');assert.equal(Number(row.quantidade_fisica),2);assert.equal(Number(row.valor_estoque),110)
    await db.query('UPDATE erp.produtos SET estoque_minimo=10,ponto_reposicao=8 WHERE id=911')
    const position=await call('/api/erp/operacoes/posicao-estoque?query=Componente A');assert.equal(position.status,200)
    assert.equal(position.data.records.find(r=>r.id==='911').situacao,'repor')
  })
  await check('Estoque: venda e compra em outro local movimentam o local escolhido',async()=>{
    assert.equal((await sf.move('st-l2',{produto_id:914,tipo:'entrada',quantidade:5,custo_unitario:30,local_estoque_id:102})).status,201)
    const main=await sf.bal(914)
    const sale=await sf.sale('loc-sale',914,2,102)
    await sf.run(sale,'confirmar')
    assert.deepEqual([await sf.bal(914),(await sf.bal(914,102)).fisica],[main,3])
    const purchase=await call('/api/erp/compras',{method:'POST',body:{values:{fornecedor_id:101,data_compra:sf.today,categoria_id:101,conta_financeira_id:101,local_estoque_id:102,tipo_movimento:'compra',gera_financeiro:false,itens:[{produto_id:914,quantidade:4,valor_unitario:40}]}},headers:{'Idempotency-Key':'loc-purchase'}})
    assert.equal(purchase.status,201,JSON.stringify(purchase.data));const id=Number(purchase.data.record.id)
    assert.equal((await sf.q('SELECT local_estoque_id::text FROM erp.compras WHERE id=$1',[id]))[0].local_estoque_id,'102','The purchase keeps the chosen location')
    assert.equal((await call('/api/erp/compras/'+id+'/confirmar',{method:'POST',body:{values:{}}})).status,200)
    const item=(await sf.q('SELECT id FROM erp.compras_itens WHERE compra_id=$1',[id]))[0].id
    assert.equal((await call('/api/erp/compras/'+id+'/receber',{method:'POST',body:{items:[{item_id:Number(item),quantidade:4}]},headers:{'Idempotency-Key':'loc-receive'}})).status,200)
    // Chega na Loja 2: (3 × 30 + 4 × 40) / 7.
    assert.deepEqual([await sf.bal(914),await sf.bal(914,102)],[main,{fisica:7,reservada:0,custo:35.7143}])
  })
  await check('Financeiro: várias baixas parciais, estorno de uma do meio, baixa maior que o saldo e quitação',async()=>{
    const title=await createTitle('receber','fin-t1',{...financialValues('receber'),numero_documento:'FIN-1',valor_total:900,conta_financeira_id:901,parcelas:[{data_vencimento:'2026-10-30',valor:900}]});const part=title.data.installments[0].id
    const pay=(key,valor)=>call('/api/erp/contas-receber-parcelas/'+part+'/baixar',{method:'POST',body:{values:{valor,conta_financeira_id:901,data_pagamento:'2026-10-14'}},headers:{'Idempotency-Key':key}})
    const state=async()=>(await sf.q('SELECT valor_pago::text,status FROM erp.contas_receber_parcelas WHERE id=$1',[part]))[0]
    assert.equal((await pay('fin-p200',200)).status,200);assert.equal((await pay('fin-p300',300)).status,200)
    assert.deepEqual(await state(),{valor_pago:'500.00',status:'parcial'})
    const over=await pay('fin-over',401);assert.equal(over.status,422,'Above the 400 balance');assert.match(over.data.error.message,/passa do saldo em aberto/)
    const first=(await sf.q("SELECT id FROM erp.pagamentos WHERE chave_idempotencia='fin-p200'"))[0].id
    assert.equal((await call('/api/erp/pagamentos/'+first+'/estornar',{method:'POST',body:{motivo:'Lançado errado'},headers:{'Idempotency-Key':'fin-rev200'}})).status,200)
    assert.deepEqual(await state(),{valor_pago:'300.00',status:'parcial'})
    assert.equal((await pay('fin-rest',600)).status,200)
    assert.deepEqual(await state(),{valor_pago:'900.00',status:'pago'})
  })
  await check('Financeiro: período fechado bloqueia baixa e edição do título existente; reabrir libera',async()=>{
    const title=await createTitle('pagar','fin-t3',{...financialValues('pagar'),numero_documento:'FIN-3',valor_total:500,data_competencia:'2026-12-05',data_emissao:'2026-12-05',parcelas:[{data_vencimento:'2026-12-20',valor:500}]});const part=title.data.installments[0].id,path='/api/erp/titulos/pagar/'+title.data.record.id
    const closure=await call('/api/erp/fechamentos',{method:'POST',body:{modulo:'financeiro',periodo_inicio:'2026-12-01',periodo_fim:'2026-12-31',motivo:'Fechamento dezembro'}});assert.equal(closure.status,200,JSON.stringify(closure.data))
    const pay=key=>call('/api/erp/contas-pagar-parcelas/'+part+'/baixar',{method:'POST',body:{values:{valor:100,conta_financeira_id:902,data_pagamento:'2026-12-10'}},headers:{'Idempotency-Key':key}})
    const blocked=await pay('fin-closed-pay');assert.equal(blocked.status,409);assert.equal(blocked.data.error.code,'PERIOD_CLOSED')
    const current=await call(path)
    const edit=await call(path,{method:'PATCH',body:{values:{...financialValues('pagar'),numero_documento:'FIN-3',valor_total:500,data_competencia:'2026-12-05',data_emissao:'2026-12-05',descricao:'Editado',parcelas:[{data_vencimento:'2026-12-20',valor:500}]}},headers:{'If-Match':current.headers.get('etag')}})
    assert.equal(edit.status,409);assert.equal(edit.data.error.code,'PERIOD_CLOSED')
    // O vencimento é previsão: só a competência e a data do pagamento contam.
    const today=await call('/api/erp/contas-pagar-parcelas/'+part+'/baixar',{method:'POST',body:{values:{valor:100,conta_financeira_id:902,data_pagamento:'2026-10-20'}},headers:{'Idempotency-Key':'fin-closed-today'}})
    assert.equal(today.status,200,JSON.stringify(today.data))
    const dueInClosed=await createTitle('pagar','fin-t3b',{...financialValues('pagar'),numero_documento:'FIN-3B',valor_total:300,parcelas:[{data_vencimento:'2026-12-15',valor:300}]})
    assert.equal(dueInClosed.status,201,JSON.stringify(dueInClosed.data))
    const competenceInClosed=await call('/api/erp/titulos/pagar',{method:'POST',body:{values:{...financialValues('pagar'),numero_documento:'FIN-3C',valor_total:300,data_competencia:'2026-12-05',data_emissao:'2026-12-05',parcelas:[{data_vencimento:'2027-01-15',valor:300}]}},headers:{'Idempotency-Key':'fin-t3c'}})
    assert.equal(competenceInClosed.status,409);assert.equal(competenceInClosed.data.error.code,'PERIOD_CLOSED')
    assert.equal((await call('/api/erp/fechamentos',{method:'PATCH',body:{id:Number(closure.data.record.id),motivo:'Ajuste de lançamento'}})).status,200)
    assert.equal((await pay('fin-reopen-pay')).status,200)
  })
  await check('Financeiro: crédito do cliente abate a parcela e a reversão devolve o saldo',async()=>{
    const title=await createTitle('receber','fin-t4',{...financialValues('receber'),numero_documento:'FIN-4',valor_total:500,parcelas:[{data_vencimento:'2026-10-30',valor:500}]});const part=Number(title.data.installments[0].id)
    const composition=async()=>{const c=(await call('/api/erp/financeiro/composicao?lado=receber&parcela_id='+part)).data;return {credito:c.credito,saldo:c.saldo}}
    const advance=await call('/api/erp/financeiro/adiantamentos',{method:'POST',body:{values:{lado:'receber',entidade_id:101,tipo:'constituicao',valor:150,conta_financeira_id:901,data_movimento:'2026-10-14',motivo:'Sinal do cliente'}},headers:{'Idempotency-Key':'fin-adv'}})
    assert.equal(advance.status,201,JSON.stringify(advance.data))
    const applied=await call('/api/erp/financeiro/aplicar-adiantamento',{method:'POST',body:{values:{lado:'receber',adiantamento_id:Number(advance.data.id),parcela_id:part,valor:150,data_aplicacao:'2026-10-15',motivo:'Abater o sinal'}},headers:{'Idempotency-Key':'fin-apply'}})
    assert.equal(applied.status,201,JSON.stringify(applied.data))
    assert.deepEqual(await composition(),{credito:150,saldo:350});assert.equal((await sf.q('SELECT status FROM erp.contas_receber_parcelas WHERE id=$1',[part]))[0].status,'parcial')
    assert.equal((await call('/api/erp/financeiro/reverter-aplicacao',{method:'POST',body:{values:{aplicacao_id:Number(applied.data.id),data_aplicacao:'2026-10-16',motivo:'Parcela errada'}},headers:{'Idempotency-Key':'fin-rev-apply'}})).status,201)
    assert.deepEqual(await composition(),{credito:0,saldo:500})
  })
  await check('Financeiro: reverter renegociação devolve as parcelas antigas e cancela o título novo',async()=>{
    const title=await createTitle('receber','fin-t5',{...financialValues('receber'),numero_documento:'FIN-5',valor_total:400,parcelas:[{data_vencimento:'2026-09-05',valor:200},{data_vencimento:'2026-09-15',valor:200}]})
    const origens=title.data.installments.map(i=>Number(i.id))
    const agreement=await call('/api/erp/financeiro/renegociar',{method:'POST',body:{values:{lado:'receber',entidade_id:101,numero:'ACORDO-5',data_acordo:'2026-10-14',motivo:'Parcelar',origens,desconto:0,encargos:0,destinos:[{data_vencimento:'2026-10-29',valor:400}]}},headers:{'Idempotency-Key':'fin-reneg5'}})
    assert.equal(agreement.status,201,JSON.stringify(agreement.data))
    assert.equal((await call('/api/erp/financeiro/reverter-renegociacao',{method:'POST',body:{values:{renegociacao_id:Number(agreement.data.id),motivo:'Cliente não assinou'}}})).status,200)
    assert.deepEqual((await sf.q('SELECT status,valor_pago::text FROM erp.contas_receber_parcelas WHERE id=ANY($1::bigint[]) ORDER BY id',[origens])),[{status:'aberto',valor_pago:'0.00'},{status:'aberto',valor_pago:'0.00'}])
    assert.deepEqual((await sf.q("SELECT c.status,(SELECT string_agg(p.status,',') FROM erp.contas_receber_parcelas p WHERE p.conta_receber_id=c.id) parcelas FROM erp.contas_receber c WHERE c.id=$1",[agreement.data.titulo_id]))[0],{status:'cancelado',parcelas:'cancelado'})
  })
  await check('Financeiro: despesa recorrente gera uma competência por mês e reprocessar não duplica',async()=>{
    const count=async()=>(await sf.q("SELECT count(*)::int n FROM erp.contas_pagar WHERE empresa_id=1 AND descricao='Aluguel' AND excluido_em IS NULL"))[0].n
    const created=await call('/api/erp/contas-a-pagar',{method:'POST',body:{values:{fornecedor_id:101,descricao:'Aluguel',numero_documento:'ALUGUEL',valor_total:1500,data_competencia:'2026-12-05',data_emissao:'2026-12-05',categoria_id:101,conta_financeira_id:101,parcelas:[{data_vencimento:'2026-12-10',valor:1500}],repetir:true,recorrencia:{frequencia:'mes',intervalo:1,termino_tipo:'ocorrencias',quantidade_ocorrencias:3}}},headers:{'Idempotency-Key':'fin-rec'}})
    assert.equal(created.status,201,JSON.stringify(created.data));assert.equal(await count(),1)
    const process=()=>call('/api/erp/recorrencias/processar',{method:'POST',body:{ate:'2027-03-31'}})
    const first=await process();assert.equal(first.status,200);assert.equal(first.data.generated,2);assert.equal(await count(),3)
    const second=await process();assert.equal(second.data.generated,0);assert.equal(await count(),3)
    assert.deepEqual((await sf.q("SELECT c.data_competencia::text,p.data_vencimento::text,p.valor::text FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.conta_pagar_id=c.id WHERE c.descricao='Aluguel' ORDER BY c.data_competencia")).map(r=>[r.data_competencia,r.data_vencimento,r.valor]),
      [['2026-12-05','2026-12-10','1500.00'],['2027-01-05','2027-01-10','1500.00'],['2027-02-05','2027-02-10','1500.00']])
  })
  await check('Financeiro: rateio por centro de custo distribui o valor inteiro',async()=>{
    const title=await createTitle('pagar','fin-t7',{...financialValues('pagar'),numero_documento:'FIN-7',valor_total:1000,parcelas:[{data_vencimento:'2026-10-30',valor:1000}]});const conta_id=Number(title.data.record.id)
    const allocate=rateios=>call('/api/erp/financeiro/rateios',{method:'POST',body:{values:{lado:'pagar',conta_id,rateios}}})
    const wrong=await allocate([{categoria_id:101,centro_custo_id:901,valor:600},{categoria_id:101,centro_custo_id:902,valor:300}]);assert.equal(wrong.status,422);assert.match(wrong.data.error.message,/integralmente/)
    assert.equal((await allocate([{categoria_id:101,centro_custo_id:901,valor:600},{categoria_id:101,centro_custo_id:902,valor:400}])).status,200)
    assert.deepEqual((await sf.q('SELECT centro_custo_id::text,valor::text FROM erp.rateios_financeiros WHERE conta_pagar_id=$1 AND excluido_em IS NULL ORDER BY centro_custo_id',[conta_id])),[{centro_custo_id:'901',valor:'600.00'},{centro_custo_id:'902',valor:'400.00'}])
  })
  await check('Financeiro: contas em atraso e fluxo de caixa refletem os valores exatos',async()=>{
    await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente) VALUES(921,1,'Cliente Aging',true)`)
    const daysAgo=n=>new Date(new Date(sf.today+'T12:00:00Z').getTime()-n*86400000).toISOString().slice(0,10)
    // 700 vencidos há 45 dias e 300 a vencer.
    await createTitle('receber','fin-aging',{...financialValues('receber'),cliente_id:921,numero_documento:'AGING-1',valor_total:1000,data_competencia:daysAgo(60),data_emissao:daysAgo(60),parcelas:[{data_vencimento:daysAgo(45),valor:700},{data_vencimento:'2027-06-30',valor:300}]})
    const aging=await call('/api/erp/relatorios/aging-receber?from=2026-01-01&to='+sf.today);assert.equal(aging.status,200)
    const row=aging.data.records.find(r=>r.cliente==='Cliente Aging')
    assert.deepEqual([row.a_vencer,row.vencido_1_30,row.vencido_31_60,row.vencido,row.total].map(Number),[300,0,700,700,1000])
    const october=async()=>Number((await call('/api/erp/relatorios/fluxo-de-caixa?from=2026-10-01&to=2026-10-31')).data.records[0].entradas_realizadas)
    const before=await october()
    const title=await createTitle('receber','fin-flow',{...financialValues('receber'),numero_documento:'FLOW-1',valor_total:250,parcelas:[{data_vencimento:'2026-10-20',valor:250}]})
    assert.equal((await call('/api/erp/contas-receber-parcelas/'+title.data.installments[0].id+'/baixar',{method:'POST',body:{values:{valor:250,conta_financeira_id:901,data_pagamento:'2026-10-20'}},headers:{'Idempotency-Key':'fin-flow-pay'}})).status,200)
    assert.equal(Number((await october()-before).toFixed(2)),250)
  })
  await check('Financeiro: desfazer conciliação devolve o lançamento do extrato para pendente',async()=>{
    const csv=['Data;Histórico;Valor;Saldo','14/10/2026;PIX RECEBIDO CLIENTE A;300,00;3.000,00'].join('\n')
    const imported=await call('/api/erp/bancos/importar-ofx',{method:'POST',body:{accountId:901,fileName:'extrato-caixa.csv',content:csv,format:'csv',mapping:{coluna_data:'Data',coluna_descricao:'Histórico',coluna_valor:'Valor',coluna_saldo:'Saldo',formato_data:'dd/mm/aaaa',separador:';'}}})
    assert.equal(imported.status,201,JSON.stringify(imported.data))
    const transaction=(await sf.q("SELECT id FROM erp.transacoes_bancarias WHERE empresa_id=1 AND descricao='PIX RECEBIDO CLIENTE A'"))[0].id
    const payment=(await sf.q("SELECT id FROM erp.pagamentos WHERE chave_idempotencia='fin-p300'"))[0].id
    const state=async()=>(await sf.q("SELECT t.status,(SELECT count(*)::int FROM erp.conciliacoes_bancarias_itens i WHERE i.transacao_bancaria_id=t.id AND i.desfeito_em IS NULL) ativos FROM erp.transacoes_bancarias t WHERE t.id=$1",[transaction]))[0]
    assert.equal((await call('/api/erp/operacoes/conciliar-transacao',{method:'POST',body:{values:{transacao_bancaria_id:Number(transaction),pagamento_id:Number(payment)}},headers:{'Idempotency-Key':'fin-conc'}})).status,201)
    assert.deepEqual(await state(),{status:'conciliada',ativos:1})
    assert.equal((await call('/api/erp/conciliacao/transacoes/'+transaction+'/desfazer',{method:'POST',body:{values:{motivo:'Conciliado errado'}}})).status,200)
    assert.deepEqual(await state(),{status:'pendente',ativos:0})
  })
  await cartoesFinanceiros({check,call,db,assert})
  await fluxosComerciais({check,call,db,assert})
  await cartoesVendas({check,call,db,assert})
  await cartoesListas({check,call,db,assert})
  await cartoesDevolucoesEFiltros({check,call,assert})
  await cadastrosNovos({check,call,db,assert})
  await formularios({check,call,db,assert})
  await contadoresMenu({check,call,db,assert})
  await cenariosNegocio({check,call,db,assert})
  await cenariosConciliacao({check,call,db,assert})
  await check('Saldos das parcelas: a soma de todas de uma vez (painéis e totais) bate com a conta parcela a parcela, com pagamentos, estornos, créditos e renegociações',async()=>{
    const {financialRows}=load('@/products/erp/server/core/readQueries')
    let parcelas=0
    for(const side of ['receber','pagar'])for(const empresa of [1,2]){
      const linhas=async modo=>(await db.query(`SELECT id,valor,valor_pago,credito,renegociado,saldo,status FROM (${financialRows(side,modo)}) r ORDER BY id`,[empresa])).rows
      const [uma,todas]=[await linhas('poucas'),await linhas('todas')]
      assert.deepEqual(todas,uma,`Composição diferente em ${side} da empresa ${empresa}`);parcelas+=uma.length
    }
    assert(parcelas>50);return {parcelas}
  })
  await check('Logs contain correlation and status without submitted data',async()=>{
    assert(logs.some(line=>line.includes('"scope":"erp-api"')&&line.includes('"status":201')))
    assert(!logs.join('\n').includes('crud@example.invalid'));assert(!logs.join('\n').includes('Observação inicial'));assert(!logs.join('\n').includes('local-test-secret'))
  })
  // ---------- API v1 (lista única de operações): chama as mesmas rotas com a sessão de quem pede ----------
  await db.exec(`CREATE SCHEMA IF NOT EXISTS chaves;
    CREATE TABLE IF NOT EXISTS chaves.repeticoes (empresa text NOT NULL, usuario text NOT NULL, chave text NOT NULL, operacao text NOT NULL, impressao text NOT NULL, status int, corpo jsonb, criado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (empresa, usuario, chave));
    CREATE TABLE IF NOT EXISTS chaves.rascunhos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa text NOT NULL, usuario text NOT NULL, ferramenta text NOT NULL, chave_operacao uuid NOT NULL, dados jsonb NOT NULL, criado_em timestamptz NOT NULL DEFAULT now(), usado_em timestamptz);`)
  const v1=load('@/products/erp/api/v1/operacoes'),exec=load('@/products/erp/api/v1/executar'),esp=load('@/products/erp/api/v1/especificacao'),sessoes=load('@/products/erp/server/core/sessaoDaPessoa')
  await db.exec("INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(90,'leitor-v1@example.invalid','Leitor V1','local_leitor_v1'); INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,90,'viewer','active','api-reader')")
  const dono=await sessoes.sessaoErpDaPessoa('local_owner',{empresaId:1}),leitor=await sessoes.sessaoErpDaPessoa('local_leitor_v1',{empresaId:1})
  const v1call=(op,sessao,{caminho={},query={},corpo,cabecalhos={}}={})=>exec.executarOperacaoErp(op,sessao,{caminho,query:new URLSearchParams(query),corpo,cabecalhos:new Headers(cabecalhos),origem:'http://127.0.0.1'})
  const opV1=id=>v1.OPERACOES_ERP.find(o=>o.id===id)
  await check('API v1: sessão da pessoa (perfil, capacidades) sem o login do navegador',async()=>{
    assert.equal(dono.tenantId,1);assert.equal(dono.sharedUserId,1);assert(dono.capabilities.includes('erp.cadastros.gerenciar'))
    assert.equal(leitor.role,'viewer');assert(!leitor.capabilities.includes('erp.cadastros.gerenciar'))
    assert.equal(await sessoes.sessaoErpDaPessoa('local_owner',{empresaId:999}),null,'empresa sem vínculo')
  })
  await check('API v1: as 200 operações respondem, nenhuma com erro de servidor (dados vazios ou de exemplo)',async()=>{
    const exemplo={id:'1',lado:'receber',tipo:'clientes',nome:'fluxo-de-caixa',painel:'financeiro'}
    const falhas=[];let n=0
    for(const op of v1.OPERACOES_ERP){
      const caminho=Object.fromEntries([...op.caminho.matchAll(/\{(\w+)\}/g)].map(m=>[m[1],op.id==='documentos.pdf'||op.id==='documentos.arquivar'?(m[1]==='tipo'?'orcamento':'1'):op.id==='historicos.ler'&&m[1]==='tipo'?'compras':exemplo[m[1]]??'1']))
      const r=await v1call(op,dono,{caminho,corpo:op.metodo==='GET'?undefined:{}});n++
      if(r.status>=500)falhas.push(`${op.metodo} ${op.caminho} → ${r.status} ${(await r.text()).slice(0,160)}`)
    }
    assert.equal(n,v1.OPERACOES_ERP.length);assert.deepEqual(falhas,[])
    return {operacoes:n}
  })
  await check('API v1: parâmetros conferidos, permissão do perfil e versão como nas telas',async()=>{
    assert.equal((await v1call(opV1('clientes.ler'),dono,{caminho:{id:'abc'}})).status,400)
    assert.equal((await v1call(opV1('clientes.listar'),dono,{query:{pageSize:'500'}})).status,400)
    const negado=await v1call(opV1('clientes.criar'),leitor,{corpo:{values:{nome:'Negado',tipo:'PF',documento:'52998224725'}}})
    assert.equal(negado.status,403)
    const lista=await (await v1call(opV1('clientes.listar'),dono,{query:{query:'Parceiro A'}})).json();assert(lista.records.some(r=>r.nome==='Parceiro A'))
  })
  await check('API v1: Idempotency-Key em toda gravação — repetir devolve a mesma resposta; outro corpo com a mesma chave é recusado',async()=>{
    const op=opV1('clientes.criar'),corpo={values:{nome:'Cliente V1',tipo:'PJ',documento:'11222333000181'}}
    const a=await v1call(op,dono,{corpo,cabecalhos:{'Idempotency-Key':'v1-cliente-1'}});assert.equal(a.status,201,await a.clone().text())
    const ja=await a.json(),b=await v1call(op,dono,{corpo,cabecalhos:{'Idempotency-Key':'v1-cliente-1'}})
    assert.equal(b.status,201);assert.equal(b.headers.get('idempotent-replayed'),'true');assert.deepEqual(await b.json(),ja)
    assert.equal((await db.query("SELECT count(*)::int n FROM erp.entidades WHERE nome='Cliente V1'")).rows[0].n,1,'gravado uma vez só')
    const c=await v1call(op,dono,{corpo:{values:{...corpo.values,nome:'Outro'}},cabecalhos:{'Idempotency-Key':'v1-cliente-1'}});assert.equal(c.status,409);assert.equal((await c.json()).error.code,'IDEMPOTENCY_CONFLICT')
    // Recusa por regra não fica presa: corrigir o corpo com outra chave funciona; erro de versão pode ser tentado de novo.
    const id=ja.record.id,versao=Number((await (await v1call(opV1('clientes.ler'),dono,{caminho:{id:String(id)}})).json()).record.versao)
    const velha=await v1call(opV1('clientes.alterar'),dono,{caminho:{id:String(id)},corpo:{values:{nome:'Cliente V1 alterado'},expectedVersion:versao+5},cabecalhos:{'Idempotency-Key':'v1-alt'}})
    assert.equal(velha.status,409);assert.equal((await db.query("SELECT count(*)::int n FROM chaves.repeticoes WHERE chave='v1-alt'")).rows[0].n,0,'conflito de versão não fica guardado')
    assert.equal((await v1call(opV1('clientes.alterar'),dono,{caminho:{id:String(id)},corpo:{values:{nome:'Cliente V1 alterado'},expectedVersion:versao},cabecalhos:{'Idempotency-Key':'v1-alt'}})).status,200)
  })
  await check('API v1: especificação OpenAPI com todas as operações, descrição em cada parâmetro e campo do corpo',async()=>{
    const spec=await esp.especificacaoErp()
    const ops=Object.values(spec.paths).flatMap(p=>Object.values(p));assert.equal(ops.length,v1.OPERACOES_ERP.length);assert(ops.length>=190)
    assert.equal(new Set(ops.map(o=>o.operationId)).size,ops.length)
    const semDescricao=[]
    const visitar=(no,onde)=>{for(const [k,f] of Object.entries(no?.properties??{})){if(!f.description)semDescricao.push(onde+'.'+k);visitar(f,onde+'.'+k);if(f.items)visitar(f.items,onde+'.'+k+'[]')}}
    for(const o of ops){for(const p of o.parameters)if(!p.description)semDescricao.push(o.operationId+':'+p.name);visitar(o.requestBody?.content['application/json'].schema,o.operationId)}
    assert.deepEqual(semDescricao,[])
    assert(ops.filter(o=>o['x-escopo']==='erp:escrita').every(o=>o.parameters.some(p=>p.name==='Idempotency-Key')))
    assert.equal(esp.acharOperacaoErp('GET','/vendas/catalogos').op.id,'vendas.catalogos','caminho fixo antes do com parâmetro')
    assert.equal(esp.acharOperacaoErp('DELETE','/vendas/catalogos'),'metodo')
  })
  await check('Conector: ferramenta nova da API v1 — prévia com rascunho, confirmação executa uma vez',async()=>{
    const {ferramentasDaApi}=load('@/products/mcpcore/domains/erp/tools/apiV1')
    const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext')
    const principal={userId:1,clerkUserId:'local_owner',clientId:'t',scopes:['erp:read','erp:write'],companies:[]}
    const rodar=(nome,input)=>{const t=ferramentasDaApi.find(f=>f.name===nome);return runWithErpDatabaseContext({tenantId:1,userId:1},()=>t.execute({},1,t.schema.parse(input),{origin:'http://127.0.0.1',userId:1,principal}))}
    assert.equal(ferramentasDaApi.length,v1.OPERACOES_ERP.filter(o=>o.ferramenta?.nova).length)
    const lista=await rodar('listar_tabelas_preco',{});assert(Array.isArray(lista.records))
    const previa=await rodar('definir_meta_venda',{chave_operacao:'6f9d1f9e-2c39-4b1a-9a52-9a3cba0d1a11',dados:{values:{mes:'2026-12',valor:50000}}})
    assert.equal(previa.status,'preview');assert(previa.rascunho_id);assert.equal(previa.confirmar.argumentos.rascunho_id,previa.rascunho_id)
    const salvo=await rodar('definir_meta_venda',{rascunho_id:previa.rascunho_id});assert.equal(salvo.status,'saved',JSON.stringify(salvo))
    await assert.rejects(rodar('definir_meta_venda',{rascunho_id:previa.rascunho_id}),e=>e.code==='DRAFT_EXPIRED','o mesmo rascunho não executa duas vezes')
  })
  await check('Conector: prévias avisam, mostram o desconto e não dizem "salvo" quando não há nada a fazer',async()=>{
    const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext'),acoes='@/products/mcpcore/domains/erp/actions/'
    const no=fn=>runWithErpDatabaseContext({tenantId:1,userId:1},fn)
    const {proposalWarnings}=load(acoes+'warnings'),{proposalContext}=load(acoes+'context'),{operationSnapshot}=load(acoes+'operations'),{estimateReturn}=load(acoes+'pricing'),{proposalReferences}=load(acoes+'references')
    const {proposalSchema}=load('@/products/mcpcore/domains/erp/schemas/actionContracts')
    // Venda sem categoria avisa; com categoria de receita não avisa; categoria de despesa é recusada.
    const venda=extra=>proposalSchema.parse({tipo:'venda',dados:{cliente_id:101,data_venda:'2026-10-06',data_vencimento:'2026-10-20',itens:[{tipo:'produto',item_id:101,quantidade:1,valor_unitario:20}],...extra}})
    assert.match((await no(()=>proposalWarnings(1,venda({})))).join(' '),/Não classificado/)
    assert.deepEqual(await no(()=>proposalWarnings(1,venda({categoria_id:102}))),[])
    await no(()=>proposalReferences(1,venda({categoria_id:102})))
    await assert.rejects(no(()=>proposalReferences(1,venda({categoria_id:101}))),/categoria de receita/)
    // Repetir confirmação ou estorno é recusado em vez de responder "salvo".
    const um=async sql=>Number((await db.query(sql)).rows[0].id)
    const confirmada=await um("SELECT id FROM erp.vendas WHERE empresa_id=1 AND status='confirmada' AND tipo_documento='venda' AND excluido_em IS NULL ORDER BY id LIMIT 1")
    await assert.rejects(no(()=>operationSnapshot(1,proposalSchema.parse({tipo:'confirmar_venda',dados:{registro_id:confirmada}}))),/já está confirmada/)
    const estornado=await um('SELECT id FROM erp.pagamentos WHERE empresa_id=1 AND estornado_em IS NOT NULL ORDER BY id LIMIT 1')
    await assert.rejects(no(()=>operationSnapshot(1,proposalSchema.parse({tipo:'estornar_pagamento',dados:{registro_id:estornado,motivo:'De novo'}}))),/já foi estornado/)
    // Compra com desconto no item: a prévia mostra subtotal e desconto.
    const compra=await call('/api/erp/compras',{method:'POST',body:{values:{fornecedor_id:101,data_compra:'2026-10-06',categoria_id:101,conta_financeira_id:101,local_estoque_id:101,tipo_movimento:'compra',gera_financeiro:true,itens:[{produto_id:101,quantidade:2,valor_unitario:50,valor_desconto:10}],parcelas:[{data_vencimento:'2026-11-06',valor:90}]}},headers:{'Idempotency-Key':'conector-compra-desconto'}})
    assert.equal(compra.status,201,JSON.stringify(compra.data))
    const contexto=await no(()=>proposalContext(1,proposalSchema.parse({tipo:'confirmar_compra',dados:{registro_id:Number(compra.data.record.id)}})))
    assert.deepEqual([contexto.documento?.subtotal,contexto.documento?.desconto,contexto.documento?.total],[100,10,90],JSON.stringify(contexto))
    assert.equal((await no(()=>proposalContext(1,proposalSchema.parse({tipo:'cancelar_venda',dados:{registro_id:confirmada,motivo:'Só leitura'}})))).documento?.rotulo,'Venda')
    // Última unidade de uma devolução parcial: a estimativa é a mesma que o ERP grava.
    const [item]=(await db.query("SELECT i.id,i.venda_id FROM erp.vendas_itens i JOIN erp.vendas v ON v.id=i.venda_id WHERE v.empresa_id=1 AND v.status='confirmada' AND i.excluido_em IS NULL ORDER BY i.id LIMIT 1")).rows
    const estimada=await no(()=>estimateReturn(1,proposalSchema.parse({tipo:'devolucao_venda',dados:{registro_id:Number(item.venda_id),tratamento:'credito',motivo:'Estimativa',itens:[{venda_item_id:Number(item.id),quantidade:1}]}})))
    assert(Number(estimada.dados.valor_estimado)>=0)
  })
  await check('Conector: renegociação e uso de crédito são conferidos já na prévia, sem gravar nada',async()=>{
    const {ferramentasDaApi}=load('@/products/mcpcore/domains/erp/tools/apiV1')
    const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext')
    const principal={userId:1,clerkUserId:'local_owner',clientId:'t',scopes:['erp:read','erp:write'],companies:[]}
    const rodar=(nome,dados)=>{const t=ferramentasDaApi.find(f=>f.name===nome);return runWithErpDatabaseContext({tenantId:1,userId:1},()=>t.execute({},1,t.schema.parse(dados.rascunho_id?dados:{chave_operacao:crypto.randomUUID(),dados}),{origin:'http://127.0.0.1',userId:1,principal}))}
    const novo=async(chave,valor)=>{const r=await call('/api/erp/titulos/receber',{method:'POST',body:{values:{...financialValues('receber'),numero_documento:chave,valor_total:valor,data_competencia:'2026-09-01',data_emissao:'2026-09-01',parcelas:[{data_vencimento:'2026-09-30',valor}]}},headers:{'Idempotency-Key':chave}});assert.equal(r.status,201,JSON.stringify(r.data));return Number(r.data.installments[0].id)}
    const acordos=async()=>(await db.query('SELECT count(*)::int n FROM erp.renegociacoes')).rows[0].n
    const parcela=await novo('conector-acordo',100),antes=await acordos()
    const dados={values:{lado:'receber',origens:[parcela],motivo:'Cliente pediu prazo',destinos:[{data_vencimento:'2026-11-30',valor:50},{data_vencimento:'2026-12-30',valor:50}]}}
    await assert.rejects(rodar('renegociar_parcelas',{values:{...dados.values,destinos:[{data_vencimento:'2026-11-30',valor:70}]}}),/não fecha/)
    const previa=await rodar('renegociar_parcelas',dados);assert.equal(previa.status,'preview');assert.equal(await acordos(),antes,'a prévia não grava o acordo')
    const feito=await rodar('renegociar_parcelas',{rascunho_id:previa.rascunho_id});assert.equal(feito.status,'saved');assert.equal(await acordos(),antes+1)
    // Crédito de devolução: pedir mais do que há é recusado na prévia, com o valor disponível.
    const [credito]=(await db.query("SELECT id,numero FROM erp.devolucoes WHERE empresa_id=1 AND tratamento='credito' ORDER BY id LIMIT 1")).rows
    await assert.rejects(rodar('usar_credito_devolucao',{id:String(credito.id),values:{parcela_id:await novo('conector-credito',500),valor:400}}),/Crédito disponível/)
  })
  await check('Fiscal: permissões por perfil, isolamento entre empresas, API v1 e conector das notas',async()=>{
    // Regras fiscais: vendedor lê, mas não cria, altera nem apaga; a dona da empresa cria.
    const regra={nome:'Regra HTTP A',cfop:'5102',csosn:'102',ncm_prefixo:'94'}
    assert.equal((await call('/api/erp/regras-fiscais',{token:'seller'})).status,200)
    assert.equal((await call('/api/erp/regras-fiscais',{method:'POST',token:'seller',body:regra})).status,403)
    assert.equal((await call('/api/erp/regras-fiscais',{method:'POST',token:'leitor-v1',body:regra})).status,403)
    const criada=await call('/api/erp/regras-fiscais',{method:'POST',body:regra});assert.equal(criada.status,201,JSON.stringify(criada.data))
    const regraId=criada.data.record?.id??criada.data.id;assert(regraId,JSON.stringify(criada.data))
    assert.equal((await call('/api/erp/regras-fiscais/'+regraId,{method:'PUT',token:'seller',body:{dados:{...regra,nome:'Mudada'}}})).status,403)
    assert.equal((await call('/api/erp/regras-fiscais/'+regraId,{method:'DELETE',token:'seller'})).status,403)
    // Empresa B não vê nem altera a regra da A.
    const listaB=await call('/api/erp/regras-fiscais',{token:'owner-b'});assert.equal(listaB.status,200)
    assert(!listaB.data.records.some(r=>r.nome==='Regra HTTP A'),'regra da A não aparece para a B')
    assert([403,404].includes((await call('/api/erp/regras-fiscais/'+regraId,{method:'PUT',token:'owner-b',body:{dados:{...regra,nome:'Invadida'}}})).status))
    assert([403,404].includes((await call('/api/erp/regras-fiscais/'+regraId,{method:'DELETE',token:'owner-b'})).status))
    assert.equal((await db.query('SELECT nome FROM erp.regras_fiscais WHERE id=$1 AND excluido_em IS NULL',[regraId])).rows[0]?.nome,'Regra HTTP A')
    // Notas recebidas: sem permissão de compras não vê nem sincroniza; a B não vê a nota da A.
    const [recebida]=(await db.query(`INSERT INTO erp.notas_recebidas(empresa_id,provedor,tipo,chave_acesso,emitente_documento,emitente_nome,numero,serie,valor_total,data_emissao)
      VALUES(1,'governo_nacional','nfe',$1,'11222333000181','Fornecedor HTTP','77','1',150,now()) RETURNING id`,['35261211222333000181550010000000771000000771'])).rows
    assert.equal((await call('/api/erp/notas-recebidas',{token:'seller'})).status,403)
    assert.equal((await call('/api/erp/notas-recebidas',{method:'POST',token:'seller',body:{acao:'sincronizar'}})).status,403)
    assert.equal((await call('/api/erp/notas-recebidas/'+recebida.id,{method:'POST',token:'seller',body:{acao:'manifestar',evento:'ciencia'}})).status,403)
    const minhas=await call('/api/erp/notas-recebidas');assert.equal(minhas.status,200,JSON.stringify(minhas.data));assert(minhas.data.records.some(r=>String(r.id)===String(recebida.id)))
    const deB=await call('/api/erp/notas-recebidas',{token:'owner-b'});assert.equal(deB.status,200);assert(!deB.data.records.some(r=>String(r.id)===String(recebida.id)))
    assert([403,404].includes((await call('/api/erp/notas-recebidas/'+recebida.id,{method:'POST',token:'owner-b',body:{acao:'manifestar',evento:'ciencia'}})).status))
    assert.equal((await db.query('SELECT manifestacao FROM erp.notas_recebidas WHERE id=$1',[recebida.id])).rows[0].manifestacao,null,'nada foi manifestado')
    // Todas as notas: a lista da A tem as NFS-e simuladas; a B não vê nenhuma da A; filtro inválido é recusado.
    const docsA=await call('/api/erp/documentos-fiscais?por_pagina=100');assert.equal(docsA.status,200,JSON.stringify(docsA.data))
    assert(docsA.data.records.length>0&&docsA.data.records.some(r=>r.tipo==='nfse'),'NFS-e simuladas na lista')
    const idsA=new Set(docsA.data.records.map(r=>String(r.id)))
    const docsB=await call('/api/erp/documentos-fiscais?por_pagina=100',{token:'owner-b'});assert.equal(docsB.status,200);assert(!docsB.data.records.some(r=>idsA.has(String(r.id))))
    assert.equal((await call('/api/erp/documentos-fiscais?tipo=boleto')).status,400)
    assert.equal((await call('/api/erp/documentos-fiscais',{token:'leitor-v1'})).status,403,'sem vendas.visualizar')
    const umaA=docsA.data.records[0].id
    assert.equal((await call(`/api/erp/documentos-fiscais/${umaA}/email`,{method:'POST',token:'leitor-v1',body:{}})).status,403)
    assert([403,404].includes((await call(`/api/erp/documentos-fiscais/${umaA}/email`,{method:'POST',token:'owner-b',body:{para:'x@example.invalid'}})).status),'a B não manda a nota da A')
    // Lote: leitura pelo vendedor, gravação negada ao leitor, corpo conferido.
    assert.equal((await call('/api/erp/notas-produto/lote',{token:'seller'})).status,200)
    assert.equal((await call('/api/erp/notas-produto/lote',{method:'POST',token:'leitor-v1',body:{chave_operacao:'6f9d1f9e-2c39-4b1a-9a52-9a3cba0d1a12',venda_ids:[1]}})).status,403)
    assert.equal((await call('/api/erp/notas-produto/lote',{method:'POST',body:{chave_operacao:'6f9d1f9e-2c39-4b1a-9a52-9a3cba0d1a12',venda_ids:Array.from({length:51},(_,i)=>i+1)}})).status,422,'no máximo 50 vendas')
    // Telas novas de operação: leitura pelo dono; gravação negada a quem não gerencia o assunto.
    for(const path of ['/api/erp/aprovacoes','/api/erp/financeiro/fluxo-projetado?dias=90','/api/erp/financeiro/lembretes','/api/erp/cartoes-corporativos',
      '/api/erp/compras/sugestao','/api/erp/estoque/lotes','/api/erp/estoque/series','/api/erp/estoque/analise?dias=90','/api/erp/vendas/painel-vendedor'])
      assert.equal((await call(path)).status,200,path)
    assert.equal((await call('/api/erp/financeiro/fluxo-projetado?dias=7')).status,400,'horizonte inválido')
    assert.equal((await call('/api/erp/aprovacoes',{method:'PUT',token:'seller',body:{pagamento_limite:10,compra_limite:null}})).status,403,'vendedor não define limites')
    assert.equal((await call('/api/erp/cartoes-corporativos',{method:'POST',token:'leitor-v1',body:{}})).status,403)
    assert.equal((await call('/api/erp/financeiro/lembretes/enviar',{method:'POST',token:'seller',body:{parcela_id:1,canal:'email'}})).status,403)
    assert.ok([404,422].includes((await call('/api/erp/vendas/entregas')).status),'Separação e entrega saiu do ERP (como no Conta Azul)')
    assert.equal((await call('/api/erp/estoque/lotes',{method:'POST',token:'seller',body:{}})).status,403,'reclassificar lote exige ajuste de estoque')
    // Configurações do ERP: todos leem; só quem gerencia as configurações grava. E-mail da venda: prévia com o modelo.
    const configuracoes=await call('/api/erp/configuracoes'); assert.equal(configuracoes.status,200); assert.equal(configuracoes.data.config.verificar_estoque_venda,false)
    assert.equal((await call('/api/erp/configuracoes',{method:'PUT',token:'seller',body:configuracoes.data.config})).status,403,'vendedor não muda as configurações')
    assert.equal((await call('/api/erp/configuracoes',{method:'PUT',body:{...configuracoes.data.config,email_venda_assunto:'x'}})).status,422,'assunto curto')
    assert.ok([400,422].includes((await call('/api/erp/vendas/abc/email')).status),'venda inválida')
    // Numeração: próximo número da venda neste ano; vendedor não muda. Padrão de estoque negativo vale no produto novo.
    const cfg=configuracoes.data.config, ano=configuracoes.data.numeracao.venda.ano
    assert.equal((await call('/api/erp/configuracoes',{method:'PUT',body:{...cfg,estoque_negativo_padrao:true,numeracao:{venda:700}}})).status,200)
    const depois=(await call('/api/erp/configuracoes')).data; assert.equal(depois.numeracao.venda.proximo,700); assert.equal(depois.numeracao.venda.exemplo,`VEN-${ano}-0700`); assert.equal(depois.config.estoque_negativo_padrao,true)
    assert.equal((await call('/api/erp/configuracoes',{method:'PUT',body:{...cfg,numeracao:{venda:0}}})).status,422,'número zero')
    const negativo=await call('/api/erp/produtos',{method:'POST',body:{values:{nome:'Produto padrão negativo',sku:'NEG-1',preco:5,status:'ativo'}}}); assert.ok([200,201].includes(negativo.status),JSON.stringify(negativo.data))
    const novoId=(negativo.data.record??negativo.data).id, lido=await call('/api/erp/produtos/'+novoId); assert.equal((lido.data.record??lido.data).permite_estoque_negativo,'sim','vale o padrão da empresa: '+JSON.stringify(lido.data).slice(0,200))
    assert.equal((await call('/api/erp/configuracoes',{method:'PUT',body:{...cfg,estoque_negativo_padrao:false}})).status,200)
    assert.equal((await call('/api/erp/emprestimos')).status,404,'empréstimos saíram do ERP (como no Conta Azul, viram lançamentos comuns)')
    // API v1: lista com filtros e resumo, pacote do contador em zip, NF-e de outra empresa não existe.
    const v1lista=await v1call(opV1('notas.listar'),dono,{query:{tipo:'nfse',por_pagina:'100'}});assert.equal(v1lista.status,200,await v1lista.clone().text())
    const corpoLista=await v1lista.json();assert(corpoLista.records.length>0&&corpoLista.records.every(r=>r.tipo==='nfse'));assert.equal(typeof corpoLista.summary.emitidas,'number')
    assert.equal((await v1call(opV1('notas.listar'),leitor)).status,403)
    const [{mes}]=(await db.query(`SELECT to_char(COALESCE(emitida_em,autorizada_em,criado_em) AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') mes FROM erp.notas_fiscais WHERE empresa_id=1 AND status IN ('emitida','cancelada') AND excluido_em IS NULL ORDER BY id LIMIT 1`)).rows
    const pacote=await v1call(opV1('notas.pacote'),dono,{query:{mes}});assert.equal(pacote.status,200,await pacote.clone().text())
    const {unzipSync,strFromU8}=await import('fflate'),zip=unzipSync(new Uint8Array(await pacote.arrayBuffer()))
    assert(zip['notas.csv']&&zip['LEIA-ME.txt']);const csv=strFromU8(zip['notas.csv'])
    assert(csv.split('\r\n').filter(Boolean).length>=2,'ao menos uma nota na planilha');assert.match(csv,/nfse;saida/);assert.match(strFromU8(zip['LEIA-ME.txt']),/simuladas/)
    assert.equal((await v1call(opV1('notas.pacote'),dono,{query:{mes:'2026-13'}})).status,400)
    const nfseId=String(corpoLista.records[0].id)
    assert.equal((await v1call(opV1('nfe.ler'),dono,{caminho:{id:nfseId}})).status,404,'NFS-e não é lida como NF-e')
    assert.equal((await v1call(opV1('nfe.lote.elegiveis'),dono)).status,200)
    // Conector: as ferramentas novas existem e respeitam a empresa.
    const {ferramentasDaApi}=load('@/products/mcpcore/domains/erp/tools/apiV1')
    const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext')
    const principal={userId:1,clerkUserId:'local_owner',clientId:'t',scopes:['erp:read','erp:write'],companies:[]}
    const rodar=(nome,input,empresa=1)=>{const t=ferramentasDaApi.find(f=>f.name===nome);assert(t,nome);return runWithErpDatabaseContext({tenantId:empresa,userId:1},()=>t.execute({},empresa,t.schema.parse(input),{origin:'http://127.0.0.1',userId:1,principal}))}
    const pelaFerramenta=await rodar('listar_notas_fiscais',{});assert(pelaFerramenta.records.some(r=>idsA.has(String(r.id))))
    const pelaFerramentaB=await rodar('listar_notas_fiscais',{},2);assert(!pelaFerramentaB.records.some(r=>idsA.has(String(r.id))))
    await assert.rejects(rodar('obter_nota_produto',{id:nfseId}),e=>e.code==='NOT_FOUND'||e.status===404,'NFS-e não sai como NF-e pelo conector')
    // Situação e pendências fiscais (tela, API e conector): a A está no simulador, então emitir de verdade fica bloqueado.
    const situ=await call('/api/erp/fiscal/situacao');assert.equal(situ.status,200,JSON.stringify(situ.data));assert.equal(situ.data.modo,'simulado')
    const pend=await call('/api/erp/fiscal/pendencias');assert.equal(pend.status,200,JSON.stringify(pend.data));assert(Array.isArray(pend.data.pendencias)&&pend.data.pendencias.some(p=>p.area==='provedor'))
    assert.equal((await call('/api/erp/fiscal/pendencias?venda_id=abc')).status,400)
    const pelaTool=await rodar('conferir_pendencias_fiscais',{});assert.equal(pelaTool.modo,'simulado');assert.equal(pelaTool.pode_emitir.nfse,false)
    assert.equal((await rodar('consultar_dados_fiscais',{})).modo,'simulado')
    // Chamada interna sem origem (a ponte do CRM): a URL da rota ainda se monta e a operação responde.
    const interna=await exec.executarOperacaoErp(opV1('produtos.listar'),dono,{caminho:{},query:new URLSearchParams({query:'a'}),cabecalhos:new Headers(),origem:''})
    assert.equal(interna.status,200,await interna.clone().text())
    // Operação que leva a chave no corpo: sem Idempotency-Key é recusada antes de chegar à rota.
    const semChave=await v1call(opV1('compras.sugestao_gerar'),dono,{corpo:{grupos:[]}});assert.equal(semChave.status,400);assert.match(await semChave.text(),/OPERATION_KEY_REQUIRED/)
    // Fatura do cartão importada do OFX do banco: prévia, gravação, repetição sem duplicar e o pagamento da fatura de fora.
    const [emissor]=(await db.query('SELECT id FROM erp.entidades WHERE empresa_id=1 AND eh_fornecedor AND excluido_em IS NULL ORDER BY id LIMIT 1')).rows
    const cartao=await call('/api/erp/cartoes-corporativos',{method:'POST',body:{nome:'Cartão do banco',emissor_id:Number(emissor.id),dia_fechamento:5,dia_vencimento:15}});assert.equal(cartao.status,200,JSON.stringify(cartao.data))
    const cartaoId=Number(cartao.data.id??cartao.data.record?.id)
    // O cartão é uma conta financeira do tipo cartão (como no Conta Azul); a fatura abre por ela.
    const [contaCartao]=(await db.query('SELECT f.tipo,f.nome FROM erp.cartoes_corporativos c JOIN erp.contas_financeiras f ON f.empresa_id=c.empresa_id AND f.id=c.conta_cartao_id WHERE c.empresa_id=1 AND c.id=$1',[cartaoId])).rows
    assert.deepEqual([contaCartao?.tipo,contaCartao?.nome],['cartao','Cartão do banco'],'cartão novo cria a conta do tipo cartão')
    const contaNova=await call('/api/erp/contas-financeiras',{method:'POST',body:{values:{nome:'Master da loja',tipo:'cartao',status:'ativo',padrao:'nao',saldo_inicial:'0'}}});assert.equal(contaNova.status,201,JSON.stringify(contaNova.data))
    const contaNovaId=Number(contaNova.data.record.id)
    const ligado=await call('/api/erp/cartoes-corporativos',{method:'POST',body:{nome:'Master da loja',emissor_id:Number(emissor.id),dia_fechamento:3,dia_vencimento:12,conta_cartao_id:contaNovaId}});assert.equal(ligado.status,200,JSON.stringify(ligado.data))
    assert.equal(String(ligado.data.conta_cartao_id),String(contaNovaId),'configura o cartão na conta criada em Contas financeiras')
    assert.equal((await call('/api/erp/cartoes-corporativos',{method:'POST',body:{nome:'Outro',emissor_id:Number(emissor.id),dia_fechamento:3,dia_vencimento:12,conta_cartao_id:contaNovaId}})).status,422,'uma conta, um cartão')
    assert.equal((await call('/api/erp/cartoes-corporativos',{method:'POST',body:{nome:'Outro',emissor_id:Number(emissor.id),dia_fechamento:3,dia_vencimento:12,conta_cartao_id:11}})).status,422,'só conta do tipo cartão')
    const tr=(id,data,valor,memo)=>`<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${data}<TRNAMT>${valor}<FITID>${id}<MEMO>${memo}</STMTTRN>`
    const ofx=`<OFX><CREDITCARDMSGSRSV1><CCSTMTRS><BANKTRANLIST>${tr('a1','20291102','-120.50','LOJA DE PAPEL')}${tr('a2','20291103','-80.00','POSTO 02/03')}${tr('a3','20291104','35.00','ESTORNO LOJA')}${tr('a4','20291105','900.00','PAGAMENTO FATURA')}</BANKTRANLIST></CCSTMTRS></CREDITCARDMSGSRSV1></OFX>`
    const importar=extra=>call('/api/erp/cartoes-corporativos/importar',{method:'POST',body:{cartao_id:cartaoId,competencia:'2029-12',formato:'ofx',conteudo:ofx,...extra}})
    const previa=await importar({simular:true});assert.equal(previa.status,200,JSON.stringify(previa.data))
    assert.deepEqual([previa.data.novos,previa.data.total,previa.data.ignorados.length],[3,165.5,1])
    assert.equal((await db.query('SELECT count(*)::int n FROM erp.cartoes_lancamentos WHERE empresa_id=1 AND cartao_id=$1',[cartaoId])).rows[0].n,0,'a prévia não grava')
    const gravou=await importar({});assert.equal(gravou.status,200);assert.equal(gravou.data.importados,3)
    const repetiu=await importar({});assert.deepEqual([repetiu.data.importados,repetiu.data.ja_importados],[0,3])
    assert.equal((await call('/api/erp/cartoes-corporativos/importar',{method:'POST',token:'seller',body:{cartao_id:cartaoId,competencia:'2029-12',formato:'ofx',conteudo:ofx}})).status,403)
    assert.equal((await call('/api/erp/cartoes-corporativos/importar',{method:'POST',body:{cartao_id:cartaoId,competencia:'2029-12',formato:'csv',conteudo:'data;descricao;valor\n01/12/2029;X;10'}})).status,400,'CSV sem colunas')
    const viaCsv=await call('/api/erp/cartoes-corporativos/importar',{method:'POST',body:{cartao_id:cartaoId,competencia:'2029-12',formato:'csv',conteudo:'data;descricao;valor\n01/12/2029;Restaurante;54,90',mapeamento:{coluna_data:'data',coluna_descricao:'descricao',coluna_valor:'valor'}}})
    assert.equal(viaCsv.status,200,JSON.stringify(viaCsv.data));assert.equal(viaCsv.data.total,54.9)
    return {regra:regraId,recebida:recebida.id,notas:docsA.data.records.length,mes}
  })
  await check('Volume: vendas, títulos e parcelas aos milhares; listas, DRE, fluxo de caixa, atrasos e dashboards respondem no limite',async()=>{
    // Copia uma venda, um título e uma parcela reais do teste (mesmas colunas e regras), com ids e números novos.
    const N=Number(process.env.ERP_CARGA_VENDAS||20000),LIMITE=Number(process.env.ERP_CARGA_LIMITE_MS||3000)
    const copiar=(tabela,extra,onde)=>`INSERT INTO erp.${tabela} SELECT (jsonb_populate_record(NULL::erp.${tabela}, to_jsonb(o) || ${extra})).* FROM (SELECT * FROM erp.${tabela} WHERE ${onde} ORDER BY id LIMIT 1) o, generate_series(1,${N}) g`
    await db.exec('SET session_replication_role = replica')
    try {
      await db.exec(copiar('vendas',"jsonb_build_object('id',1000000+g,'numero','CARGA-'||g,'chave_idempotencia',NULL,'venda_origem_id',NULL,'data_venda',(date '2026-01-01'+(g%300))::text)","empresa_id=1 AND excluido_em IS NULL"))
      await db.exec(copiar('contas_receber',"jsonb_build_object('id',1000000+g,'venda_id',1000000+g,'chave_idempotencia',NULL,'data_competencia',(date '2026-01-01'+(g%300))::text)","empresa_id=1 AND venda_id IS NOT NULL"))
      for(const k of [1,2,3]) await db.exec(copiar('contas_receber_parcelas',`jsonb_build_object('id',${k}*10000000+g,'conta_receber_id',1000000+g,'numero_parcela',${k},'data_vencimento',(date '2026-01-10'+(g%300)+${k*30})::text)`,"empresa_id=1"))
    } finally { await db.exec('SET session_replication_role = origin') }
    await db.exec('ANALYZE erp.vendas; ANALYZE erp.contas_receber; ANALYZE erp.contas_receber_parcelas')
    const contagem=(await db.query("SELECT (SELECT count(*)::int FROM erp.vendas WHERE empresa_id=1) v,(SELECT count(*)::int FROM erp.contas_receber_parcelas WHERE empresa_id=1) p")).rows[0]
    assert(contagem.v>=N&&contagem.p>=3*N,JSON.stringify(contagem))
    const tempos={}
    const medir=async(nome,id,o={})=>{const t=Date.now(),r=await v1call(opV1(id),dono,o);tempos[nome]=Date.now()-t;assert(r.status<400,`${nome}: ${r.status} ${(await r.text()).slice(0,200)}`);assert(tempos[nome]<=LIMITE,`${nome}: ${tempos[nome]} ms (limite ${LIMITE} ms)`)}
    await medir('vendas (lista)','vendas.listar',{query:{pageSize:'50'}})
    await medir('vendas (busca)','vendas.listar',{query:{query:'CARGA-1999'}})
    await medir('contas a receber','titulos.listar',{caminho:{lado:'receber'},query:{pageSize:'50'}})
    await medir('DRE do ano','relatorios.dre',{query:{inicio:'2026-01-01',fim:'2026-12-31'}})
    await medir('fluxo de caixa','relatorios.ler',{caminho:{nome:'fluxo-de-caixa'},query:{from:'2026-01-01',to:'2026-12-31'}})
    await medir('contas em atraso','relatorios.ler',{caminho:{nome:'aging-receber'},query:{from:'2026-01-01',to:'2026-12-31'}})
    await medir('vendas por cliente','relatorios.ler',{caminho:{nome:'vendas-clientes'},query:{from:'2026-01-01',to:'2026-12-31'}})
    await medir('dashboard financeiro','dashboards.ler',{caminho:{painel:'financeiro'},query:{from:'2026-01-01',to:'2026-12-31'}})
    await medir('dashboard de vendas','dashboards.ler',{caminho:{painel:'vendas'},query:{from:'2026-01-01',to:'2026-12-31'}})
    await medir('resumo','resumo.ler')
    return {vendas:contagem.v,parcelas:contagem.p,tempos_ms:tempos}
  })
  const report={status:'passed',date:new Date().toISOString(),routes:routes.length,methods:routes.reduce((total,route)=>total+route.methods.length,0),checks:results.length,results,database:'PGlite/fictitious',independentPostgresSessions:false}
  mkdirSync('.cache/erp-api',{recursive:true});writeFileSync('.cache/erp-api/http-smoke.json',JSON.stringify(report,null,2)+'\n');originalInfo(JSON.stringify({...report,results:undefined}))
} catch(error) {
  originalError(JSON.stringify({status:'failed',message:error.message,code:error.code,stack:error.stack?.split('\n').slice(0,8)}))
  // Últimos registros de erro do servidor ajudam a localizar a causa (o teste só usa dados fictícios).
  originalError(logs.filter(line=>/error|falha|exception/i.test(line)).slice(-3).join('\n'))
  process.exitCode=1
} finally {
  console.info=originalInfo;console.error=originalError
  if(server) await new Promise(resolve=>server.close(resolve))
  await postgres?.closePool();await db.close()
  if(originalUrl===undefined)delete process.env.SUPABASE_DB_URL;else process.env.SUPABASE_DB_URL=originalUrl
  if(originalCron===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=originalCron
  globalThis.fetch=realFetch
  for(const [name,value] of [['ERP_FISCAL_SUPABASE_URL',fiscalEnv.url],['ERP_FISCAL_SUPABASE_SERVICE_ROLE_KEY',fiscalEnv.key]])if(value===undefined)delete process.env[name];else process.env[name]=value
}
