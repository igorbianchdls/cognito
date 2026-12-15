// Notaas pela conta do Otto: a empresa liga a emissão real sem colar chave. Com NOTAAS_ORG_TOKEN, o ERP cria o projeto
// da empresa na organização do Otto, envia o certificado A1 que ela subiu, gera a chave do projeto e cadastra o aviso.
// Roda sobre a estrutura da produção (tests/base/erp-catalogo.json) num Postgres em memória; a Notaas e o armazenamento
// são falsos e nada sai da máquina. Cobre: dados do projeto (regime MEI, endereço, ambiente), certificado enviado uma
// vez só, troca de ambiente sem refazer nada, certificado novo reenviado, 409 de CNPJ já cadastrado, recusa da Notaas
// com mensagem clara e o que a tela recebe (conta_plataforma).
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import forge from 'node-forge'
import {db,restoreCatalog} from './evolution-fixture.mjs'

const root=resolve('.'),require=createRequire(import.meta.url),modules=new Map()
let tail=Promise.resolve()
process.env.SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnopqrst:local@127.0.0.1:5432/fictitious_only'
process.env.ERP_FISCAL_SUPABASE_URL='https://abcdefghijklmnopqrst.supabase.co';process.env.ERP_FISCAL_SUPABASE_SERVICE_ROLE_KEY='sb_secret_fixture'
process.env.ERP_FISCAL_CERT_KEY=randomBytes(32).toString('base64')
process.env.NOTAAS_API_URL='https://notaas.test/api/v1'
process.env.ERP_FISCAL_WEBHOOK_BASE_URL='https://app.test'
const ORG='ntaas_org_fixture_token',CNPJ='11444777000161'

function pfx(senha,serial){
 const keys=forge.pki.rsa.generateKeyPair(1024),cert=forge.pki.createCertificate()
 cert.publicKey=keys.publicKey;cert.serialNumber=serial
 cert.validity.notBefore=new Date(Date.now()-86400000);cert.validity.notAfter=new Date(Date.now()+365*86400000)
 cert.setSubject([{name:'commonName',value:`EMPRESA FICTICIA:${CNPJ}`},{name:'countryName',value:'BR'}]);cert.setIssuer([{name:'commonName',value:'AC TESTE'}])
 cert.sign(keys.privateKey,forge.md.sha256.create())
 return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert],senha,{algorithm:'3des'})).getBytes(),'binary')
}

// ---------------- Notaas (organização do Otto) e armazenamento falsos
const stored=new Map()
const notaas={projetos:new Map(),certificados:[],chaves:[],endpoints:[],log:[],recusarCertificado:false}
const realFetch=globalThis.fetch
globalThis.fetch=async(input,init={})=>{
 const url=new URL(String(input)),method=init.method||'GET'
 if(url.hostname==='abcdefghijklmnopqrst.supabase.co'){
  const path=url.pathname.replace(/^\/storage\/v1\/object\/(?:authenticated\/)?/,'')
  if(method==='POST'){stored.set(path,Buffer.from(init.body));return Response.json({Key:path})}
  const bytes=stored.get(path);return bytes?new Response(new Uint8Array(bytes),{status:200}):new Response(null,{status:404})
 }
 if(url.hostname!=='notaas.test')return realFetch(input,init)
 const path=url.pathname.replace('/api/v1',''),key=new Headers(init.headers).get('x-api-key')
 notaas.log.push(`${method} ${path}`)
 if(path.startsWith('/org/')){
  if(key!==ORG)return Response.json({error:'Token inválido para esta rota.'},{status:401})
  if(path==='/org/projects'&&method==='POST'){
   const body=JSON.parse(String(init.body))
   const existente=[...notaas.projetos.values()].find(p=>p.cnpj===body.cnpj)
   if(existente)return Response.json({error:'CNPJ já cadastrado',existingProjectId:existente.id},{status:409})
   const id=crypto.randomUUID();notaas.projetos.set(id,{id,...body});return Response.json({id,...body,active:true},{status:201})
  }
  const m=path.match(/^\/org\/projects\/([^/]+)(\/certificate|\/api-keys)?$/)
  const projeto=m&&notaas.projetos.get(m[1])
  if(!projeto)return Response.json({error:'Projeto não encontrado'},{status:404})
  if(!m[2]&&method==='PATCH'){Object.assign(projeto,JSON.parse(String(init.body)));return Response.json({updated:true,id:projeto.id})}
  if(m[2]==='/certificate'&&method==='POST'){
   const form=init.body;assert(form instanceof FormData,'certificado vai em multipart')
   if(notaas.recusarCertificado)return Response.json({error:'O CNPJ do certificado difere do projeto',errorCode:'HOLDER_MISMATCH'},{status:400})
   const file=form.get('file');notaas.certificados.push({projeto:projeto.id,bytes:Buffer.from(await file.arrayBuffer()),senha:form.get('password')})
   return Response.json({id:'cert-'+notaas.certificados.length,holderDocument:CNPJ,active:true},{status:201})
  }
  if(m[2]==='/api-keys'&&method==='POST'){const chave='ntaas_projeto_'+randomBytes(8).toString('hex');notaas.chaves.push({projeto:projeto.id,chave});return Response.json({id:'key-1',key:chave,keyPrefix:chave.slice(0,10)},{status:201})}
  return Response.json({error:'rota desconhecida'},{status:404})
 }
 if(!notaas.chaves.some(c=>c.chave===key))return Response.json({error:'Invalid API key'},{status:401})
 if(path==='/webhooks/endpoints'&&method==='POST'){notaas.endpoints.push({chave:key,...JSON.parse(String(init.body))});return Response.json({id:'wh_'+notaas.endpoints.length},{status:201})}
 return Response.json({error:'rota desconhecida'},{status:404})
}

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
 // Migrações que ainda não estão no catálogo da produção entram aqui por cima.
 if(!(await one(`SELECT to_regclass('erp.credenciais_fiscais') AS t`)).t)await db.exec(readFileSync('supabase/migrations/20261208100000_erp_fiscal_provedores.sql','utf8'))
 if(!(await one(`SELECT to_regclass('erp.nfse_municipios') AS t`)).t)await db.exec(readFileSync('supabase/migrations/20261214100000_erp_nfse_governo.sql','utf8'))
 if(!(await one(`SELECT 1 AS t FROM information_schema.columns WHERE table_schema='erp' AND table_name='configuracoes_fiscais' AND column_name='notaas_projeto_id'`))?.t)
  await db.exec(readFileSync('supabase/migrations/20261215120000_erp_notaas_conta_plataforma.sql','utf8'))
 await db.exec(`BEGIN;
  INSERT INTO shared.empresas(id,name,slug) VALUES(1,'Empresa fictícia','conta-a');
  INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(1,'dono@example.invalid','Dono','local_dono');
  INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,1,'owner','active','administrador');
  COMMIT;`)
 const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext')
 const settings=load('@/products/erp/server/fiscal/settings')
 const certificados=load('@/products/erp/server/fiscal/certificados')
 const credenciais=load('@/products/erp/server/fiscal/credenciais')
 const conta=load('@/products/erp/server/fiscal/notaasConta')
 const as=fn=>runWithErpDatabaseContext({tenantId:1,userId:1,timeZone:'America/Recife'},fn)
 const fiscal={cnpj:CNPJ,razao_social:'Empresa Fictícia MEI',inscricao_municipal:'',regime_tributario:'mei',endereco_logradouro:'Av. B',endereco_numero:'5001',
  endereco_bairro:'Candeias',endereco_codigo_municipio:'2607901',endereco_municipio:'Jaboatão dos Guararapes',endereco_uf:'PE',endereco_cep:'54450020',serie_dps:'1'}
 const projeto=async()=>(await one('SELECT notaas_projeto_id,notaas_certificado_impressao FROM erp.configuracoes_fiscais WHERE empresa_id=1'))

 await check('sem o token da organização, a tela segue pedindo a chave e o servidor não chama a Notaas',async()=>{
  delete process.env.NOTAAS_ORG_TOKEN
  await as(()=>settings.saveFiscalSettings(1,1,fiscal))
  assert.equal((await as(()=>settings.getFiscalProviderSettings(1))).conta_plataforma,false)
  await assert.rejects(as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'})),/Cadastre a chave do provedor/)
  assert.equal(notaas.log.length,0)
 })

 process.env.NOTAAS_ORG_TOKEN=ORG
 await check('com o token: sem certificado, ligar a Notaas diz para enviar o certificado e nada é criado lá',async()=>{
  assert.equal((await as(()=>settings.getFiscalProviderSettings(1))).conta_plataforma,true)
  await assert.rejects(as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'})),/Envie o certificado digital A1 \(passo 2\)/)
  assert.equal(notaas.projetos.size,0)
 })

 await check('ligar em homologação: cria o projeto (MEI, endereço, homologação), envia o certificado, gera a chave e cadastra o aviso',async()=>{
  await as(()=>certificados.saveFiscalCertificate(1,1,{arquivo_base64:pfx('senha-teste','0a01').toString('base64'),senha:'senha-teste'}))
  const result=await as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'}))
  assert.deepEqual(result,{provedor:'notaas',ambiente:'homologacao'})
  const [p]=[...notaas.projetos.values()]
  assert.equal(p.cnpj,CNPJ);assert.equal(p.regimeTributario,'2');assert.equal(p.ambiente,2);assert.equal(p.codigoMunicipio,'2607901')
  assert.equal(p.razaoSocial,'Empresa Fictícia MEI');assert.equal(p.inscricaoMunicipal,undefined,'MEI sem inscrição municipal não manda o campo')
  assert.deepEqual(p.endereco,{logradouro:'Av. B',numero:'5001',bairro:'Candeias',cidade:'Jaboatão dos Guararapes',uf:'PE',cep:'54450020'})
  assert.equal(notaas.certificados.length,1);assert.equal(notaas.certificados[0].senha,'senha-teste')
  assert.equal(notaas.chaves.length,1);assert.equal(notaas.endpoints.length,1);assert.equal(notaas.endpoints[0].chave,notaas.chaves[0].chave,'o aviso é cadastrado com a chave do projeto')
  const salvo=await projeto();assert.equal(salvo.notaas_projeto_id,p.id);assert.match(salvo.notaas_certificado_impressao,/^[a-f0-9]{64}$/)
  const configId=(await one('SELECT id FROM erp.configuracoes_fiscais WHERE empresa_id=1')).id
  const cred=await as(()=>credenciais.providerCredential(null,1,configId,'notaas'))
  assert.equal(cred.chave,notaas.chaves[0].chave,'a chave do projeto fica guardada cifrada para emitir')
  const tela=await as(()=>settings.getFiscalProviderSettings(1))
  assert.equal(tela.provedor,'notaas');assert.equal(tela.credenciais.notaas.configurada,true);assert.equal(JSON.stringify(tela).includes(notaas.chaves[0].chave),false,'a tela nunca vê a chave')
 })

 await check('passar para produção só atualiza o ambiente do projeto: sem projeto, certificado ou chave novos',async()=>{
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'producao',confirmar_producao:true}))
  assert.equal(notaas.projetos.size,1);assert.equal([...notaas.projetos.values()][0].ambiente,1)
  assert.equal(notaas.certificados.length,1);assert.equal(notaas.chaves.length,1)
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'}))
  assert.equal([...notaas.projetos.values()][0].ambiente,2)
 })

 await check('certificado novo no passo 2 vai para a Notaas; se ela recusa, a mensagem explica e a próxima ativação tenta de novo',async()=>{
  await as(()=>certificados.saveFiscalCertificate(1,1,{arquivo_base64:pfx('outra-senha','0a02').toString('base64'),senha:'outra-senha'}))
  await as(()=>conta.sincronizarCertificadoNaNotaas(1))
  assert.equal(notaas.certificados.length,2);assert.equal(notaas.certificados[1].senha,'outra-senha')
  await as(()=>certificados.saveFiscalCertificate(1,1,{arquivo_base64:pfx('terceira','0a03').toString('base64'),senha:'terceira'}))
  notaas.recusarCertificado=true
  await assert.rejects(as(()=>conta.sincronizarCertificadoNaNotaas(1)),/ele é de outro CNPJ/)
  notaas.recusarCertificado=false
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'}))
  assert.equal(notaas.certificados.length,3);assert.equal(notaas.certificados[2].senha,'terceira')
 })

 await check('projeto apagado aqui mas existente lá (409 do CNPJ): reaproveita o projeto da Notaas em vez de falhar',async()=>{
  await db.query('UPDATE erp.configuracoes_fiscais SET notaas_projeto_id=NULL WHERE empresa_id=1')
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'notaas',ambiente:'homologacao'}))
  assert.equal(notaas.projetos.size,1);assert.equal((await projeto()).notaas_projeto_id,[...notaas.projetos.keys()][0])
 })

 console.log(JSON.stringify({status:'passed',checks:checks.length,notaas:'fake',database:'PGlite/fictitious'}))
}
main().catch(error=>{console.error(error);process.exit(1)})
