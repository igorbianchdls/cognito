// NFS-e pela API do governo, ponta a ponta, sobre a estrutura da produção (tests/base/erp-catalogo.json) num Postgres em
// memória com as migrações novas por cima. O governo (Sefin e ADN) é um servidor HTTP falso e local; o armazenamento
// também; nada sai da máquina. Cobre: quem pode emitir (e por que não), certificado,
// município pelo ADN, emissão síncrona com DPS assinada (série de teste, número do ERP), XML oficial e DANFSe gerado do XML, governo fora do
// ar (fica aguardando e a consulta acha a nota sem reenviar), recusa e reenvio, cancelamento, chave geral desligada,
// rascunho do simulador que passa ao governo e as pendências do conector.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import forge from 'node-forge'
import {db,restoreCatalog} from './evolution-fixture.mjs'
import {governoFalso} from './governo-falso.mjs'

const root=resolve('.'),require=createRequire(import.meta.url),modules=new Map()
let tail=Promise.resolve()
process.env.SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnopqrst:local@127.0.0.1:5432/fictitious_only'
process.env.ERP_FISCAL_SUPABASE_URL='https://abcdefghijklmnopqrst.supabase.co';process.env.ERP_FISCAL_SUPABASE_SERVICE_ROLE_KEY='sb_secret_fixture'
process.env.ERP_FISCAL_CERT_KEY=randomBytes(32).toString('base64')
const CNPJ='11444777000161',MUNICIPIO='2611606'

// ---------------- certificado A1 de teste (do CNPJ da empresa)
function pfx(senha){
 const keys=forge.pki.rsa.generateKeyPair(2048),cert=forge.pki.createCertificate()
 cert.publicKey=keys.publicKey;cert.serialNumber='0a1b2c3d'
 cert.validity.notBefore=new Date(Date.now()-86400000);cert.validity.notAfter=new Date(Date.now()+365*86400000)
 cert.setSubject([{name:'commonName',value:`EMPRESA FICTICIA LTDA:${CNPJ}`},{name:'countryName',value:'BR'}]);cert.setIssuer([{name:'commonName',value:'AC TESTE'}])
 cert.sign(keys.privateKey,forge.md.sha256.create())
 return {bytes:Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert],senha,{algorithm:'3des'})).getBytes(),'binary'),pem:forge.pki.certificateToPem(cert)}
}
const certificado=pfx('senha-teste')

// ---------------- governo falso (governo-falso.mjs), que confere a assinatura de cada pedido
let conferirAssinatura
const gov=await governoFalso({municipio:MUNICIPIO,cnpj:CNPJ,conferir:xml=>assert.equal(conferirAssinatura(xml,certificado.pem),true,'o governo recebe tudo assinado pelo certificado da empresa')})
process.env.ERP_NFSE_GOVERNO_URL=gov.url

// ---------------- armazenamento falso
const stored=new Map()
const realFetch=globalThis.fetch
globalThis.fetch=async(input,init={})=>{
 const url=new URL(String(input)),method=init.method||'GET'
 if(url.hostname==='abcdefghijklmnopqrst.supabase.co'){
  const path=url.pathname.replace(/^\/storage\/v1\/object\/(?:authenticated\/)?/,'')
  if(method==='POST'){stored.set(path,Buffer.from(init.body));return Response.json({Key:path})}
  const bytes=stored.get(path);return bytes?new Response(new Uint8Array(bytes),{status:200}):new Response(null,{status:404})
 }
 return realFetch(input,init)
}

// ---------------- código do ERP carregado sobre o Postgres em memória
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

async function main(){
 await restoreCatalog()
 await db.exec("CREATE SCHEMA IF NOT EXISTS storage;CREATE TABLE IF NOT EXISTS storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);CREATE TABLE IF NOT EXISTS storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text,owner uuid,metadata jsonb);ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY")
 // O catálogo já traz as migrações depois que chegam à produção; antes disso, são aplicadas aqui por cima.
 if(!(await one(`SELECT to_regclass('erp.credenciais_fiscais') AS t`)).t)await db.exec(readFileSync('supabase/migrations/20261208100000_erp_fiscal_provedores.sql','utf8'))
 if(!(await one(`SELECT to_regclass('erp.nfse_municipios') AS t`)).t)await db.exec(readFileSync('supabase/migrations/20261214100000_erp_nfse_governo.sql','utf8'))
 await db.exec(`BEGIN;
  INSERT INTO shared.empresas(id,name,slug) VALUES(1,'Empresa fictícia','gov-a');
  INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(1,'dono@example.invalid','Dono','local_dono'),(2,'vendas@example.invalid','Vendas','local_vendas');
  INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,1,'owner','active','administrador'),(1,2,'member','active','vendas');
  INSERT INTO erp.entidades(id,empresa_id,nome,documento,tipo_pessoa,eh_cliente,ativo,email) VALUES(101,1,'Cliente Tomador Ltda','11222333000181','juridica',true,true,'cliente@example.invalid');
  INSERT INTO erp.entidades_enderecos(empresa_id,entidade_id,identificacao,logradouro,numero,bairro,cidade,uf,cep,codigo_municipio,ativo,principais) VALUES(1,101,'Sede','Rua A','10','Centro','Recife','PE','50010000','2611606',true,ARRAY['comercial']);
  INSERT INTO erp.servicos(id,empresa_id,nome,codigo,preco,ativo,codigo_tributacao_nacional,codigo_nbs,ibscbs_cst,ibscbs_classificacao,ibscbs_indicador_operacao)
   VALUES(301,1,'Manutenção de ar-condicionado','MAN',1000,true,'140101','120012000','000','000001','050102');
  COMMIT;`)
 const {runWithErpDatabaseContext}=load('@/lib/erpDatabaseContext')
 conferirAssinatura=load('@/products/erp/server/fiscal/governo/assinatura').conferirAssinatura
 const settings=load('@/products/erp/server/fiscal/settings')
 const certificados=load('@/products/erp/server/fiscal/certificados')
 const governo=load('@/products/erp/server/fiscal/governo/configuracao')
 const repo=load('@/products/erp/server/fiscal/nfse/serviceInvoiceRepository')
 const returns=load('@/products/erp/server/fiscal/notasPendentes')
 const as=(fn,user=1)=>runWithErpDatabaseContext({tenantId:1,userId:user,timeZone:'America/Recife'},fn)
 const fiscal={cnpj:CNPJ,razao_social:'Empresa Fictícia Ltda',inscricao_municipal:'12345',regime_tributario:'lucro_presumido',endereco_logradouro:'Av. B',endereco_numero:'1',
  endereco_bairro:'Centro',endereco_codigo_municipio:MUNICIPIO,endereco_municipio:'Recife',endereco_uf:'PE',endereco_cep:'50000000',serie_dps:'1',aliquota_iss_padrao:5}
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Recife'}).format(new Date())
 const input=(extra={})=>({cliente_id:101,data_competencia:today,codigo_municipio_prestacao:MUNICIPIO,modelo_emissao:'nfse_nacional',aliquota_iss:5,iss_retido:false,retencoes_federais:{},observacoes:'',
  itens:[{tipo:'servico',item_id:301,descricao:'Manutenção preventiva',quantidade:1,valor_unitario:1000,desconto:0}],...extra})
 const create=()=>as(()=>repo.createServiceInvoice(1,1,input(),randomBytes(8).toString('hex'))).then(r=>r.record)
 const act=(note,acao,extra={})=>as(()=>repo.actOnServiceInvoice(1,1,Number(note.id),{acao,chave_operacao:randomBytes(8).toString('hex'),versao:Number(note.versao),...extra}))
 const rota=(over={})=>as(()=>governo.saveGovernoConfig(1,1,{serie_dps_governo:'900',serie_dps_governo_teste:'901',governo_informar_im:false,percentual_tributos_aproximado:6,...over}))

 await check('empresa nova nasce no simulador; ligar o governo pede certificado; sem o percentual a nota não sai e a tela diz por quê',async()=>{
  await as(()=>settings.saveFiscalSettings(1,1,fiscal))
  let cfg=await as(()=>governo.getGovernoConfig(1));assert.equal(cfg.decisao.destino,'simulador')
  await assert.rejects(as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'homologacao'})),/certificado digital A1/)
  await as(()=>certificados.saveFiscalCertificate(1,1,{arquivo_base64:certificado.bytes.toString('base64'),senha:'senha-teste'}))
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'homologacao'}))
  cfg=await as(()=>governo.getGovernoConfig(1))
  assert.equal(gov.consultasAdn,1,'município consultado no ADN com o certificado');assert.equal(cfg.municipio.aderente_emissor_nacional,true)
  assert.equal(cfg.decisao.destino,'bloqueada');assert.match(cfg.decisao.motivo,/percentual aproximado de tributos/)
  // O perfil vendas nem enxerga a configuração fiscal (RLS); a rota HTTP já exige erp.configuracoes.gerenciar antes.
  await assert.rejects(as(()=>governo.saveGovernoConfig(1,2,{serie_dps_governo:'902'}),2),/Só quem gerencia|Cadastre os dados fiscais/,'perfil vendas não muda os ajustes')
  await assert.rejects(rota({serie_dps_governo:'1'}),/diferentes/)
  cfg=await rota()
  assert.deepEqual([cfg.decisao.destino,cfg.percentual_tributos_aproximado],['governo',6])
  assert.equal(gov.consultasAdn,1,'dentro de 24 h o município vem do cache')
 })

 let note
 await check('emitir pelo governo: DPS assinada na série de teste, autorizada na hora com número e chave; XML e PDF oficiais guardados',async()=>{
  note=await create()
  assert.deepEqual([note.provedor,note.pelo_governo,note.rota_emissao.destino],['governo_nacional',true,'governo'])
  note=(await act(note,'emitir')).record
  assert.deepEqual([note.status,note.numero,note.serie_dps,note.numero_dps],['emitida','1','901','1'])
  assert.match(note.chave_acesso,/^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$/,'chave no formato real, com letras')
  assert.equal(gov.posts.length,1);assert.match(gov.posts[0],/<serie>901<\/serie><nDPS>1<\/nDPS>/);assert.match(gov.posts[0],/<tpAmb>2<\/tpAmb>/)
  assert.doesNotMatch(gov.posts[0],/<xNome>Empresa Fictícia/,'sem nome do prestador (E0121)')
  const files=(await db.query(`SELECT f.finalidade FROM erp.notas_fiscais_arquivos f WHERE f.nota_fiscal_id=$1 ORDER BY 1`,[note.id])).rows
  assert.deepEqual(files.map(f=>f.finalidade),['documento_auxiliar','xml_autorizado'])
  const xml=await as(()=>repo.getServiceInvoiceXml(1,Number(note.id)));assert.match(xml.content,/<nNFSe>1<\/nNFSe>/)
  // DANFSe gerado pelo ERP a partir do XML autorizado (NT 008), sem chamar o ADN.
  const pdf=await as(()=>repo.getServiceInvoicePdf(1,Number(note.id))),texto=pdf.bytes.toString('latin1')
  assert.equal(pdf.name,'NFSe-1.pdf');assert.match(texto,/^%PDF/);assert.match(texto,/\(DANFSe v2\.0\)/);assert.match(texto,new RegExp(`\\(${note.chave_acesso}\\)`))
  assert.match(texto,/\(NFS-e SEM VALIDADE JUR.DICA\)/,'homologação');assert.equal((texto.match(/\/Type \/Page\b/g)||[]).length,1,'uma página')
  assert.equal(gov.chamadasDanfse,0,'o ADN não é chamado')
  const cfg=await as(()=>governo.getGovernoConfig(1));assert(cfg.homologado_em,'a primeira nota em homologação libera a produção')
 })

 await check('prévia do chat (dry run) de emitir, consultar e cancelar: nada vai ao governo e nada fica gravado',async()=>{
  // Mesmo caminho da prévia do chat (dryRunProposal): roda a operação de verdade e desfaz o banco.
  const {dryRunProposal}=load('@/products/mcpcore/domains/erp/actions/execution')
  const previa=proposal=>dryRunProposal({tenantId:1,sharedUserId:1,timeZone:'America/Recife'},proposal)
  const antes={posts:gov.posts.length,gets:gov.gets??0,eventos:gov.eventos.size}
  let rascunho=await create()
  await previa({tipo:'simular_nota_servico',dados:{registro_id:Number(rascunho.id),cenario:'sucesso'}})
  assert.equal(gov.posts.length,antes.posts,'a prévia da emissão não envia a DPS ao governo')
  rascunho=await as(()=>repo.getServiceInvoice(1,Number(rascunho.id))).then(r=>r.record)
  assert.deepEqual([rascunho.status,rascunho.numero_dps??null],['rascunho',null],'a nota continua rascunho e sem número de DPS')
  await previa({tipo:'cancelar_nota_servico',dados:{registro_id:Number(note.id),codigo_motivo:'1',motivo:'Erro no valor do serviço informado'}})
  assert.equal(gov.eventos.size,antes.eventos,'a prévia do cancelamento não manda o evento ao governo')
  assert.equal((await as(()=>repo.getServiceInvoice(1,Number(note.id)))).record.status,'emitida')
  // A prévia ainda barra o que a confirmação barraria (mesmas regras), sem chamar o governo.
  await assert.rejects(previa({tipo:'cancelar_nota_servico',dados:{registro_id:Number(rascunho.id),codigo_motivo:'1',motivo:'Erro no valor do serviço informado'}}),/Só notas emitidas/)
  // Confirmar de verdade depois da prévia: a emissão sai uma vez só.
  const emitida=(await act(rascunho,'emitir')).record
  assert.equal(emitida.status,'emitida');assert.equal(gov.posts.length,antes.posts+1)
 })

 await check('governo fora do ar: sem resposta, a nota fica aguardando; a consulta acha a nota pela DPS e não reenvia',async()=>{
  let n=await create()
  gov.next='queda'
  n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,n.envio_incerto],['aguardando_retorno',true])
  await assert.rejects(act(n,'emitir'),/ficou incerto|já foi enviada/)
  const posts=gov.posts.length
  // Prévia da consulta: com envio incerto a consulta reenviaria o pedido; na prévia nada sai e a nota segue incerta.
  await load('@/products/mcpcore/domains/erp/actions/execution').dryRunProposal({tenantId:1,sharedUserId:1,timeZone:'America/Recife'},{tipo:'consultar_resultado_nota_servico',dados:{registro_id:Number(n.id)}})
  assert.equal((await as(()=>repo.getServiceInvoice(1,Number(n.id)))).record.envio_incerto,true)
  n=(await act(n,'consultar')).record
  assert.equal(gov.posts.length,posts,'nenhum envio novo');assert.deepEqual([n.status,n.envio_incerto,n.numero],['emitida',false,'3'])
 })

 await check('recusa do governo: falha com o código; reenvio mantém o número da DPS e é autorizado',async()=>{
  let n=await create()
  gov.next='E0312';n=(await act(n,'emitir')).record
  assert.equal(n.status,'falha');assert.equal(n.erro_codigo,'E0312');assert.match(n.resposta_provedor.erros[0].mensagem,/não administrado/)
  const dps=n.numero_dps
  n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,n.numero_dps],['emitida',dps])
 })

 await check('endereço do cliente diferente do CNPJ: reenvia sem ele com o mesmo número; se é obrigatório, falha e diz o que corrigir',async()=>{
  const emitir=async extra=>{const n=(await as(()=>repo.createServiceInvoice(1,1,input(extra),randomBytes(8).toString('hex')))).record,antes=gov.posts.length
   return {n:(await act(n,'emitir')).record,posts:gov.posts.slice(antes)}}
  gov.enderecoDiverge=true
  let r=await emitir({})
  assert.equal(r.n.status,'emitida');assert.equal(r.posts.length,2)
  assert.match(r.posts[0],/<toma>[\s\S]*<end>[\s\S]*<\/toma>/);assert.doesNotMatch(r.posts[1],/<toma>[\s\S]*<end>[\s\S]*<\/toma>/)
  assert.equal(/<nDPS>\d+/.exec(r.posts[0])[0],/<nDPS>\d+/.exec(r.posts[1])[0])
  assert.equal(/<IBSCBS>[\s\S]*<\/IBSCBS>/.exec(r.posts[0])[0],/<IBSCBS>[\s\S]*<\/IBSCBS>/.exec(r.posts[1])[0])
  r=await emitir({iss_retido:true})
  assert.deepEqual([r.n.status,r.n.erro_codigo,r.posts.length],['falha','E0244',1]);assert.match(r.n.erro_mensagem,/constam na Receita/)
  gov.enderecoDiverge='exige';r=await emitir({})
  assert.deepEqual([r.n.status,r.n.erro_codigo,r.posts.length],['falha','E0244',2])
  gov.enderecoDiverge=false
 })

 await check('E0014 de uma DPS que o governo autorizou: o ERP confere a DPS e fica com a nota autorizada (sem falha, sem outro número)',async()=>{
  let n=await create();gov.next='autorizada_e0014'
  n=(await act(n,'emitir')).record
  assert.equal(n.status,'emitida');assert.equal(n.chave_acesso,gov.dps.get(`DPS${MUNICIPIO}2${CNPJ}${'901'.padStart(5,'0')}${String(n.numero_dps).padStart(15,'0')}`))
 })

 await check('número da DPS usado fora do ERP (outro sistema ou o emissor web): nada é enviado, a nota falha e a próxima emissão usa o número seguinte',async()=>{
  const proximo=Number((await one(`SELECT max(numero_dps::bigint)+1 AS n FROM erp.notas_fiscais WHERE serie_dps='901'`)).n)
  const idAlheio=`DPS${MUNICIPIO}2${CNPJ}${'901'.padStart(5,'0')}${String(proximo).padStart(15,'0')}`,chaveAlheia=MUNICIPIO+'22'+CNPJ+'9'.repeat(13)+'2612000000001'+'5'
  gov.dps.set(idAlheio,chaveAlheia)
  gov.nfse.set(chaveAlheia,`<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${chaveAlheia}"><nNFSe>99</nNFSe><DPS><infDPS Id="${idAlheio}"><dCompet>2026-11-01</dCompet>`+
   `<toma><CPF>12345678909</CPF></toma><serv><cServ><cTribNac>010101</cTribNac></cServ></serv><valores><vServPrest><vServ>10.00</vServ></vServPrest></valores></infDPS></DPS></infNFSe></NFSe>`)
  let n=await create();const posts=gov.posts.length
  n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,n.erro_codigo,Number(n.numero_dps)],['falha','DPS_NUMERO_EM_USO',proximo]);assert.equal(gov.posts.length,posts,'nada foi enviado')
  assert.match(n.erro_mensagem,new RegExp(`número ${proximo} da série 901`))
  n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,Number(n.numero_dps)],['emitida',proximo+1]);assert.notEqual(n.chave_acesso,chaveAlheia)
 })

 await check('cancelar pelo governo: evento 101101 assinado, cancelada na hora',async()=>{
  await assert.rejects(act(note,'cancelar',{codigo_motivo:'1',motivo:'curto'}),/15 caracteres/)
  note=(await act(note,'cancelar',{codigo_motivo:'1',motivo:'Erro no valor do serviço informado'})).record
  assert.equal(note.status,'cancelada');assert.equal(gov.eventos.size,1)
  // DANFSe da nota cancelada: gerado no cancelamento, outro arquivo com a marca CANCELADA; o primeiro continua guardado.
  const contar=async()=>(await db.query(`SELECT count(*)::int n FROM erp.notas_fiscais_arquivos WHERE nota_fiscal_id=$1 AND finalidade='documento_auxiliar'`,[note.id])).rows[0].n
  assert.equal(await contar(),2)
  const pdf=await as(()=>repo.getServiceInvoicePdf(1,Number(note.id)))
  assert.equal(pdf.name,'NFSe-1-cancelada.pdf');assert.match(pdf.bytes.toString('latin1'),/\(CANCELADA\) Tj/)
 })

 await check('rascunho de outro ambiente: com a empresa de volta à homologação, a NFS-e criada em produção não vai ao governo',async()=>{
  const para=ambiente=>as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente,confirmar_producao:true}))
  await para('producao');const n=await create();assert.equal(n.ambiente,'producao')
  await para('homologacao');const posts=gov.posts.length
  await assert.rejects(act(n,'emitir'),/criada para produção.*Nada foi enviado/);assert.equal(gov.posts.length,posts)
  const teste=await create();await para('producao');await assert.rejects(act(teste,'emitir'),/criada para homologação/);assert.equal(gov.posts.length,posts);await para('homologacao')
 })

 await check('número da DPS já usado por outro serviço com a mesma data, valor, código e cliente: a nota não assume a do outro',async()=>{
  const modelo=(await act(await create(),'emitir')).record,xml=gov.posts.at(-1),proximo=Number(modelo.numero_dps)+1
  const id=/<infDPS Id="([^"]+)"/.exec(xml)[1],outro=id.slice(0,-15)+String(proximo).padStart(15,'0'),chave=MUNICIPIO+'22'+CNPJ+'8'.repeat(13)+'2612000000001'+'5'
  gov.dps.set(outro,chave);gov.nfse.set(chave,`<NFSe><infNFSe><nNFSe>98</nNFSe>${xml.replaceAll(id,outro).replace(`<nDPS>${modelo.numero_dps}<`,`<nDPS>${proximo}<`).replace('Manutenção preventiva','Instalação de equipamento')}</infNFSe></NFSe>`)
  let n=(await act(await create(),'emitir')).record
  assert.deepEqual([n.status,n.erro_codigo,n.chave_acesso],['falha','DPS_NUMERO_EM_USO',null])
  n=(await act(n,'emitir')).record;assert.deepEqual([n.status,Number(n.numero_dps)],['emitida',proximo+1])
 })

 await check('a DPS é gravada antes do envio: se o ERP cair depois de o governo autorizar, a nota fica aguardando e a consulta a encontra, sem outra nota',async()=>{
  let n=await create();const notas=gov.nfse.size
  const gatilho=`CREATE OR REPLACE FUNCTION erp.cair_teste() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.status='emitida' THEN RAISE EXCEPTION 'queda simulada'; END IF; RETURN NEW; END$$;CREATE TRIGGER cair_teste BEFORE UPDATE ON erp.notas_fiscais FOR EACH ROW EXECUTE FUNCTION erp.cair_teste()`
  await db.exec(gatilho)
  try{await assert.rejects(act(n,'emitir'),/queda simulada/)}finally{await db.exec('DROP TRIGGER cair_teste ON erp.notas_fiscais;DROP FUNCTION erp.cair_teste()')}
  assert.equal(gov.nfse.size,notas+1,'o governo autorizou')
  n=(await as(()=>repo.getServiceInvoice(1,Number(n.id)))).record;assert.deepEqual([n.status,n.envio_incerto],['aguardando_retorno',true]);assert.ok(n.numero_dps)
  n=(await act(n,'consultar')).record;assert.equal(n.status,'emitida');assert.equal(gov.nfse.size,notas+1)
 })

 await check('NFS-e da venda: a mesma venda não gera duas; parte da quantidade vale até o vendido; a recusada pode ser trocada; em produção a de teste não conta',async()=>{
  const vender=async q=>{await db.query('BEGIN')
   const v=await one(`INSERT INTO erp.vendas(empresa_id,cliente_id,numero,data_venda,status,tipo_documento,subtotal,total,frete,modalidade_frete) VALUES(1,101,$1,current_date,'rascunho','venda',$2,$2,0,'sem_frete') RETURNING id`,['S-'+randomBytes(3).toString('hex'),q*1000])
   await db.query(`INSERT INTO erp.vendas_itens(empresa_id,venda_id,servico_id,descricao,quantidade,valor_unitario,desconto,total) VALUES(1,$1,301,'Manutenção',$2,1000,0,$3)`,[v.id,q,q*1000])
   await db.query(`INSERT INTO erp.vendas_recebimentos_previstos(empresa_id,venda_id,numero_parcela,data_vencimento,valor) VALUES(1,$1,1,current_date+30,$2)`,[v.id,q*1000])
   await db.query(`UPDATE erp.vendas SET status='confirmada',confirmada_em=now() WHERE id=$1`,[v.id]);await db.query('COMMIT');return Number(v.id)}
  const nota=(venda_id,quantidade=1)=>as(()=>repo.createServiceInvoice(1,1,input({venda_id,itens:[{tipo:'servico',item_id:301,descricao:'Manutenção',quantidade,valor_unitario:1000,desconto:0}]}),randomBytes(8).toString('hex'))).then(r=>r.record)
  const v=await vender(1),a=await nota(v);await assert.rejects(nota(v),/outra NFS-e \(rascunho\)/)
  const e=(await act(a,'emitir')).record;assert.equal(e.status,'emitida')
  await assert.rejects(nota(v),x=>/nº \S+, emitida/.test(x.message)&&String(x.details?.nota_id)===String(a.id))
  const p=await vender(2);await act(await nota(p),'emitir');await act(await nota(p),'emitir');await assert.rejects(nota(p),/outra NFS-e/)
  const r=await vender(1);let f=await nota(r);gov.next='E0312';f=(await act(f,'emitir')).record;assert.equal(f.status,'falha')
  const troca=(await act(await nota(r),'emitir')).record;assert.equal(troca.status,'emitida');const posts=gov.posts.length
  await assert.rejects(act(f,'emitir'),/outra NFS-e/);assert.equal(gov.posts.length,posts)
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'producao',confirmar_producao:true}))
  assert.equal((await nota(v)).ambiente,'producao');await as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'homologacao'}))
 })

 await check('pacote do contador: XML da NFS-e que falta no armazenamento é buscado de novo no governo',async()=>{
  const {buildAccountantPackage}=load('@/products/erp/server/fiscal/fiscalDocumentsRepository'),{unzipSync,strFromU8}=await import('fflate')
  const n=(await act(await create(),'emitir')).record,mes=(await one(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS m`)).m,copia=new Map(stored)
  const trocar=(de,para)=>db.exec(`ALTER TABLE erp.notas_fiscais DISABLE TRIGGER USER;UPDATE erp.notas_fiscais SET ambiente='${para}' WHERE ambiente='${de}';ALTER TABLE erp.notas_fiscais ENABLE TRIGGER USER`)
  for(const k of [...stored.keys()])if(k.includes(`/notas/${n.id}/`))stored.delete(k)
  await trocar('homologacao','producao')
  let pack;try{pack=await as(()=>buildAccountantPackage(1,mes))}finally{await trocar('producao','homologacao');for(const [k,v] of copia)stored.set(k,v)}
  const zip=unzipSync(new Uint8Array(pack.bytes));assert.match(strFromU8(zip[`nfse-saida/NFSe-${n.numero}.xml`]),new RegExp(`<nNFSe>${n.numero}</nNFSe>`))
  assert.doesNotMatch(strFromU8(zip['LEIA-ME.txt']),new RegExp(`NFSE ${n.numero}\\b`))
 })

 await check('chave geral desligada (ERP_NFSE_GOVERNO_ATIVO=0): a nota não é criada nem enviada, com o motivo',async()=>{
  const n=await create(),posts=gov.posts.length;process.env.ERP_NFSE_GOVERNO_ATIVO='0'
  try{await assert.rejects(create(),/desligada no momento/);await assert.rejects(act(n,'emitir'),/desligada no momento/)}
  finally{delete process.env.ERP_NFSE_GOVERNO_ATIVO}
  assert.equal(gov.posts.length,posts);assert.equal((await act(n,'emitir')).record.status,'emitida')
 })

 await check('município com sistema próprio: lucro presumido não emite e a tela diz por quê; o Simples emite',async()=>{
  await db.exec(`UPDATE erp.nfse_municipios SET aderente_emissor_nacional=false`);await assert.rejects(create(),/sistema próprio/)
  await as(()=>settings.saveFiscalSettings(1,1,{...fiscal,regime_tributario:'simples_nacional'}));assert.equal((await create()).provedor,'governo_nacional')
  await as(()=>settings.saveFiscalSettings(1,1,fiscal));await db.exec(`UPDATE erp.nfse_municipios SET aderente_emissor_nacional=true`)
 })

 await check('consulta automática: nota do governo parada (governo fora do ar) é resolvida sem reenviar',async()=>{
  let n=await create();gov.next='queda';n=(await act(n,'emitir')).record
  assert.equal(n.envio_incerto,true)
  await db.exec('ALTER TABLE erp.notas_fiscais DISABLE TRIGGER set_atualizado_em')
  await db.query(`UPDATE erp.notas_fiscais SET atualizado_em=now()-interval '20 minutes' WHERE id=$1`,[n.id])
  await db.exec('ALTER TABLE erp.notas_fiscais ENABLE TRIGGER set_atualizado_em')
  const posts=gov.posts.length
  const out=await as(()=>returns.consultPendingFiscalNotes(1,1))
  assert.deepEqual(out.resultados,[{nota_id:String(n.id),status:'emitida'}]);assert.equal(gov.posts.length,posts)
 })

 await check('pendências e situação (conector): mostra como a NFS-e sai e o que impede',async()=>{
  const readiness=load('@/products/erp/server/fiscal/readiness')
  const situacao=await as(()=>readiness.fiscalSituation(1))
  assert.equal(situacao.nfse_governo.notas_novas,'governo');assert.equal(typeof situacao.nfse_governo.notas_mes,'number')
  await rota({percentual_tributos_aproximado:null})
  const r=await as(()=>readiness.fiscalReadiness(1,{}))
  assert(r.pendencias.some(p=>/percentual aproximado de tributos/.test(p.mensagem)),JSON.stringify(r.pendencias));await rota()
 })

 await check('IBS/CBS e cadastro do cliente: pendência do serviço, nota barrada antes do envio, cidade sem código do IBGE e CNPJ com letras',async()=>{
  const readiness=load('@/products/erp/server/fiscal/readiness')
  const pendencias=async()=>(await as(()=>readiness.fiscalReadiness(1,{}))).pendencias.filter(p=>/IBS\/CBS faltando/.test(p.mensagem))
  assert.deepEqual(await pendencias(),[])
  await db.exec(`UPDATE erp.servicos SET codigo_nbs=NULL,ibscbs_indicador_operacao=NULL WHERE id=301`)
  const [p]=await pendencias();assert.equal(p.gravidade,'bloqueia');assert.match(p.mensagem,/id 301: NBS, indicador da operação/)
  const enviadas=gov.posts.length,n=await create()
  await assert.rejects(act(n,'emitir'),/código NBS.*indicador da operação/);assert.equal(gov.posts.length,enviadas,'nada vai ao governo')
  await db.exec(`UPDATE erp.servicos SET codigo_nbs='120012000',ibscbs_indicador_operacao='100301' WHERE id=301;
   UPDATE erp.entidades_enderecos SET codigo_municipio=NULL WHERE entidade_id=101;UPDATE erp.entidades SET documento='12.ABC.345/01DE-35' WHERE id=101`)
  const sugestao=await as(()=>repo.suggestServiceInvoiceFields(1,{clienteId:101}))
  assert.deepEqual([sugestao.municipio.codigo,sugestao.municipio.origem,sugestao.avisos],['2611606','cliente',[]])
  const letras=(await act(await create(),'emitir')).record
  assert.equal(letras.status,'emitida');assert.match(gov.posts.at(-1),/<toma><CNPJ>12ABC34501DE35<\/CNPJ>.*<cMun>2611606<\/cMun>.*<cIndOp>100301<\/cIndOp>/)
  await db.exec(`UPDATE erp.entidades_enderecos SET cep=NULL WHERE entidade_id=101`)
  assert.match((await as(()=>repo.suggestServiceInvoiceFields(1,{clienteId:101}))).avisos.join(' '),/incompleto/)
  await assert.rejects(act(await create(),'emitir'),/Complete o endereço do cliente/)
  await db.exec(`UPDATE erp.entidades_enderecos SET cep='50010000',codigo_municipio='2611606' WHERE entidade_id=101;UPDATE erp.entidades SET documento='11222333000181' WHERE id=101`)
 })

 await check('certificado de empresa com CNPJ de letras: a trava do banco aceita',async()=>{
  await db.exec(readFileSync('supabase/migrations/20261225100000_erp_certificado_cnpj_letras.sql','utf8'))
  await db.exec(`UPDATE erp.certificados_fiscais SET cnpj='12ABC34501DE35' WHERE ativo;UPDATE erp.certificados_fiscais SET cnpj='${CNPJ}' WHERE ativo`)
  await assert.rejects(db.exec(`UPDATE erp.certificados_fiscais SET cnpj='12ABC34501DEXX'`),/cnpj_check/)
 })

 await check('perfil Vendas: emite pelo governo com o certificado da empresa, sem repetir o número da DPS, consulta o município vencido e cancela',async()=>{
  await db.exec(`UPDATE erp.nfse_municipios SET verificado_em=now()-interval '3 days'`)
  const vendas=fn=>as(fn,2),key=()=>randomBytes(8).toString('hex')
  const agir=(n,acao,extra={})=>vendas(()=>repo.actOnServiceInvoice(1,2,Number(n.id),{acao,chave_operacao:key(),versao:Number(n.versao),...extra})).then(r=>r.record)
  const criar=()=>vendas(()=>repo.createServiceInvoice(1,2,input(),key())).then(r=>r.record)
  const maior=Number((await one(`SELECT max(numero_dps::bigint) AS n FROM erp.notas_fiscais WHERE serie_dps='901'`)).n)
  let a=await criar(),b=await criar();assert.equal(a.provedor,'governo_nacional')
  a=await agir(a,'emitir');b=await agir(b,'emitir')
  assert.deepEqual([a.status,b.status],['emitida','emitida']);assert.deepEqual([Number(a.numero_dps),Number(b.numero_dps)],[maior+1,maior+2])
  assert.match((await vendas(()=>repo.getServiceInvoiceXml(1,Number(a.id)))).content,/<nNFSe>/)
  a=await agir(a,'cancelar',{motivo:'Serviço não prestado no período',codigo_motivo:'2'});assert.equal(a.status,'cancelada')
 })

 await check('MEI: sem inscrição municipal nem consulta do município a nota sai pelo governo; sem certificado, fica bloqueada',async()=>{
  await as(()=>settings.saveFiscalSettings(1,1,{...fiscal,regime_tributario:'mei',inscricao_municipal:''}))
  const consultas=gov.consultasAdn
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'homologacao'}))
  const readiness=load('@/products/erp/server/fiscal/readiness')
  const r=await as(()=>readiness.fiscalReadiness(1,{}))
  assert(!r.pendencias.some(p=>/chave/i.test(p.mensagem)&&p.nivel==='bloqueia'),JSON.stringify(r.pendencias))
  let n=await create()
  assert.deepEqual([n.provedor,n.rota_emissao.destino],['governo_nacional','governo']);assert.match(n.rota_emissao.motivo,/MEI/)
  // MEI recolhe o ISS no DAS: a alíquota enviada (5%) é ignorada e a nota não destaca ISS.
  const salva=await as(()=>repo.getServiceInvoice(1,Number(n.id)))
  assert.deepEqual([salva.input.aliquota_iss,Number(salva.totals.valor_iss),Number(salva.totals.valor_liquido)],[0,0,Number(salva.record.valor_total)],'MEI sem ISS destacado')
  gov.consulta400=true;n=(await act(n,'emitir')).record
  assert.equal(n.status,'emitida','consulta da DPS recusada (400) não para o envio');assert.equal(gov.consultasAdn,consultas,'MEI não consulta o município')
  // Sem o DANFSe guardado (nota antiga) e sem certificado: o PDF sai do XML já guardado, sem chamar o governo.
  await db.exec('ALTER TABLE erp.notas_fiscais_arquivos DISABLE TRIGGER preservar_arquivo_fiscal')
  await db.query(`DELETE FROM erp.notas_fiscais_arquivos WHERE nota_fiscal_id=$1 AND finalidade='documento_auxiliar'`,[n.id])
  await db.exec('ALTER TABLE erp.notas_fiscais_arquivos ENABLE TRIGGER preservar_arquivo_fiscal')
  await db.query(`UPDATE erp.certificados_fiscais SET ativo=false,substituido_em=now() WHERE empresa_id=1`)
  // Consulta só de leitura (link público, conector): sai na hora do XML guardado, sem gravar; a leitura com escrita guarda.
  const contar=async()=>(await db.query(`SELECT count(*)::int n FROM erp.notas_fiscais_arquivos WHERE nota_fiscal_id=$1 AND finalidade='documento_auxiliar'`,[n.id])).rows[0].n
  // E-mail ao cliente: leva o DANFSe montado do XML mesmo sem o PDF guardado.
  let mail=null
  const docsRepo=load('@/products/erp/server/fiscal/fiscalDocumentsRepository')
  const enviado=await as(()=>docsRepo.emailFiscalDocument(1,1,Number(n.id),{para:'cliente@example.invalid'},{send:async(url,init)=>{mail=JSON.parse(init.body);return Response.json({MessageId:'m1'})},
   ses:{region:'us-east-1',accessKeyId:'AKIATEST',secretAccessKey:'segredo',endpoint:'https://ses.test'},from:'notas@empresa.test'}))
  assert.deepEqual(enviado.anexos,[`NFSe-${n.numero}.pdf`,`NFSe-${n.numero}.xml`]);assert.match(Buffer.from(mail.Content.Raw.Data,'base64').toString(),/application\/pdf/)
  const leitura=await runWithErpDatabaseContext({tenantId:1,userId:1,timeZone:'America/Recife',readOnly:true},()=>repo.getServiceInvoicePdf(1,Number(n.id)))
  assert.equal(leitura.name,`NFSe-${n.numero}.pdf`);assert.match(leitura.bytes.toString('latin1'),/\(DANFSe v2\.0\)/);assert.equal(await contar(),0,'só leitura: não grava')
  const regerado=await as(()=>repo.getServiceInvoicePdf(1,Number(n.id)))
  assert.equal(await contar(),1,'a leitura com escrita guarda');assert.equal(regerado.hash,leitura.hash,'o mesmo XML dá o mesmo DANFSe')
  assert.equal(regerado.name,`NFSe-${n.numero}.pdf`);assert.match(regerado.bytes.toString('latin1'),/\(DANFSe v2\.0\)/);assert.equal(gov.chamadasDanfse,0)
  await assert.rejects(create(),/certificado/i)
  await assert.rejects(as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'homologacao'})),/certificado digital A1/)
 })

 await gov.fechar()
 console.log(JSON.stringify({status:'passed',checks:checks.length,database:'PGlite + catálogo da produção + migrações novas',rede:'nenhuma (governo e armazenamento falsos)'}))
}
main().catch(error=>{console.error(error);process.exit(1)})
