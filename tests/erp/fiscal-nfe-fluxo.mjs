// NF-e (modelo 55) e NFC-e (65) reais direto na SEFAZ, ponta a ponta, sobre a estrutura da produção (tests/base/erp-catalogo.json)
// num Postgres em memória. A SEFAZ (sefaz-falsa.mjs) e o armazenamento são falsos e locais; nada sai da máquina.
// Cobre: prévia com o que falta nos cadastros; rascunho da venda confirmada (um por venda); numeração do ERP; emissão com
// XML e DANFE guardados; carta de correção; cancelamento; resposta perdida resolvida pela chave, sem nota duplicada;
// rejeição e reenvio com o mesmo número; número já usado; contingência da NF-e (servidor reserva) e da NFC-e (offline);
// inutilização; notas recebidas com a espera de uma hora; perfis de acesso.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {createRequire} from 'node:module'
import {randomBytes,randomUUID} from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import {db,restoreCatalog} from './evolution-fixture.mjs'
import {notaDeFornecedor,sefazFalsa} from './sefaz-falsa.mjs'

const root=resolve('.'),require=createRequire(import.meta.url),modules=new Map()
let tail=Promise.resolve()
process.env.SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnopqrst:local@127.0.0.1:5432/fictitious_only'
process.env.ERP_FISCAL_SUPABASE_URL='https://abcdefghijklmnopqrst.supabase.co';process.env.ERP_FISCAL_SUPABASE_SERVICE_ROLE_KEY='sb_secret_fixture'
process.env.ERP_FISCAL_CERT_KEY=randomBytes(32).toString('base64')
Object.assign(process.env,{ERP_RESPONSAVEL_TECNICO_CNPJ:'11222333000181',ERP_RESPONSAVEL_TECNICO_CONTATO:'Suporte',ERP_RESPONSAVEL_TECNICO_EMAIL:'suporte@example.invalid',ERP_RESPONSAVEL_TECNICO_TELEFONE:'8133334444'})

// ---------------- SEFAZ e armazenamento falsos
const stored=new Map(),realFetch=globalThis.fetch
let sefaz
globalThis.fetch=async(input,init={})=>{
 const url=new URL(String(input)),method=init.method||'GET'
 if(url.hostname==='abcdefghijklmnopqrst.supabase.co'){
  const path=url.pathname.replace(/^\/storage\/v1\/object\/(?:authenticated\/)?/,'')
  if(method==='POST'){stored.set(path,Buffer.from(init.body));return Response.json({Key:path})}
  const bytes=stored.get(path);return bytes?new Response(new Uint8Array(bytes),{status:200}):new Response(null,{status:404})
 }
 return realFetch(input,init)
}
const envios=()=>sefaz.pedidos.filter(p=>p.servico==='autorizacao')
const enviada=()=>envios().at(-1).corpo
const tag=(xml,nome)=>new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xml)?.[1]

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
 sefaz=await sefazFalsa();process.env.ERP_SEFAZ_URL=sefaz.url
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
 const certificados=load('@/products/erp/server/fiscal/certificados')
 const {pfxDeTeste}=load(resolve(root,'tests/erp/fiscal-certificado-teste.ts'))
 const arquivos=load('@/products/erp/server/fiscal/nfe/arquivosNota')
 const repo=load('@/products/erp/server/fiscal/nfe/productInvoiceRepository')
 const returns=load('@/products/erp/server/fiscal/notasPendentes')
 const {PENDING_FISCAL_COMPANIES_SQL}=returns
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
 const ler=async note=>(await as(()=>repo.getProductInvoice(1,Number(note.id)))).record
 const emitida=async(venda,modelo=55)=>{const n=(await act((await create(venda,modelo)).record,'emitir')).record;assert.equal(n.status,'emitida',JSON.stringify([n.erro_codigo,n.erro_mensagem]));return n}
 /** Faz a nota parecer parada há 20 minutos, para a consulta automática pegar. */
 const envelhecer=async note=>{await db.exec('ALTER TABLE erp.notas_fiscais DISABLE TRIGGER set_atualizado_em');await db.query(`UPDATE erp.notas_fiscais SET atualizado_em=now()-interval '20 minutes' WHERE id=$1`,[note.id]);await db.exec('ALTER TABLE erp.notas_fiscais ENABLE TRIGGER set_atualizado_em')}
 /** O pacote do contador só leva produção, e este teste emite em homologação: as notas viram de produção só durante `fn`. */
 const comoProducao=async fn=>{const trocar=async(de,para)=>{for(const tabela of ['notas_fiscais','inutilizacoes_nfe'])await db.exec(`ALTER TABLE erp.${tabela} DISABLE TRIGGER USER;UPDATE erp.${tabela} SET ambiente='${para}' WHERE ambiente='${de}' AND provedor<>'simulador_local';ALTER TABLE erp.${tabela} ENABLE TRIGGER USER`)}
  await trocar('homologacao','producao');try{return await fn()}finally{await trocar('producao','homologacao')}}
 const fiscalStatus=async(id)=>(await one('SELECT fiscal_status FROM erp.vendas WHERE id=$1',[id])).fiscal_status

 const s1=await sale()
 await check('simulador: sem a emissão pelo governo a prévia avisa e a NF-e não é criada',async()=>{
  await as(()=>settings.saveFiscalSettings(1,1,fiscal))
  const p=await as(()=>repo.previewProductInvoice(1,s1,55))
  assert.equal(p.pronta,false);assert.match(p.issues[0].mensagem,/ligue a emissão pelo governo/)
  await assert.rejects(create(s1),/ligue a emissão pelo governo/)
 })

 await check('configuração: ligar a emissão pelo governo exige o certificado A1; número inicial e série da NFC-e gravados',async()=>{
  await assert.rejects(as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'homologacao'})),/certificado digital A1/)
  await as(()=>certificados.saveFiscalCertificate(1,1,{arquivo_base64:pfxDeTeste('11444777000161').toString('base64'),senha:'segredo'}))
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'homologacao'}))
  const saved=(await as(()=>settings.saveFiscalSettings(1,1,{...fiscal,proximo_numero_nfe:1234,serie_nfce:3}))).record
  assert.deepEqual([saved.proximo_numero_nfe,saved.serie_nfce,saved.proximo_numero_nfce],[1234,3,null])
  // Contador: grava sem pontuação, recusa documento errado e limpa quando vem vazio.
  const contador=async documento_contador=>(await as(()=>settings.saveFiscalSettings(1,1,{...fiscal,proximo_numero_nfe:1234,serie_nfce:3,documento_contador}))).record.documento_contador
  assert.equal(await contador('11.222.333/0001-81'),'11222333000181');await assert.rejects(contador('11.222.333/0001-82'),error=>/contador inv/i.test(JSON.stringify(error)+error.message));assert.equal(await contador(''),null)
 })

 await check('prévia: itens com NCM, CFOP e CSOSN do cadastro; produto sem NCM e cliente sem endereço bloqueiam com mensagem clara',async()=>{
  const ok=await as(()=>repo.previewProductInvoice(1,s1,55))
  assert.equal(ok.pronta,true,JSON.stringify(ok.issues));assert.deepEqual([ok.itens[0].ncm,ok.itens[0].cfop,ok.itens[0].csosn,ok.totais.total],['94017100','5102','102',500])
  const s2=await sale(102,[[302,1,500]]);const bad=await as(()=>repo.previewProductInvoice(1,s2,55))
  assert.equal(bad.pronta,false);const text=bad.issues.map(i=>i.mensagem).join(' ')
  assert.match(text,/NCM/);assert.match(text,/endereço|IBGE|município/i)
 })

 let note
 await check('criar e emitir: um rascunho por venda; número inicial e série da configuração; autorizada na hora; XML e DANFE guardados; venda "emitida"',async()=>{
  // NF-e simulada antiga (demonstração) na mesma venda: não aparece nem impede a nota real.
  await db.query(`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,venda_id,tipo,direcao,status,referencia_externa,provedor,ambiente,modelo_emissao,valor_total,numero,metadata)
   VALUES(1,101,$1,'nfe','saida','rascunho','demo-antiga','simulador_local','homologacao','nfe',500,'DEMO-1','{"simulado":true,"sem_validade_fiscal":true}')`,[s1])
  assert.equal((await as(()=>repo.previewProductInvoice(1,s1,55))).notas.length,0)
  note=(await create(s1)).record
  assert.deepEqual([note.tipo,note.status,note.provedor,note.ambiente,note.numero],['nfe','rascunho','governo_nacional','homologacao',null])
  assert.equal(await fiscalStatus(s1),'pronta_emissao')
  await assert.rejects(create(s1),/já tem uma NF-e/)
  const items=(await db.query('SELECT ncm,cfop,csosn,quantidade FROM erp.notas_fiscais_itens WHERE nota_fiscal_id=$1',[note.id])).rows
  assert.deepEqual(items.map(i=>[i.ncm,i.cfop,i.csosn,Number(i.quantidade)]),[['94017100','5102','102',2]])
  const chave=randomBytes(8).toString('hex'),pedido={acao:'emitir',chave_operacao:chave,versao:Number(note.versao)}
  note=(await as(()=>repo.actOnProductInvoice(1,1,Number(note.id),pedido))).record
  assert.deepEqual([note.status,note.numero,note.serie,note.envio_incerto],['emitida','1234','2',false],JSON.stringify([note.erro_codigo,note.erro_mensagem]))
  const xml=enviada();assert.deepEqual([tag(xml,'mod'),tag(xml,'serie'),tag(xml,'nNF'),tag(xml,'NCM'),tag(xml,'vNF')],['55','2','1234','94017100','500.00'])
  assert.equal(note.chave_acesso,[...sefaz.notas.keys()][0]);assert.equal(note.protocolo,sefaz.notas.get(note.chave_acesso).protocolo)
  assert.equal(await fiscalStatus(s1),'emitida')
  assert((await one('SELECT conteudo_bloqueado_em FROM erp.notas_fiscais WHERE id=$1',[note.id])).conteudo_bloqueado_em)
  // Repetir a mesma operação devolve a mesma nota, sem outro envio.
  assert.equal((await as(()=>repo.actOnProductInvoice(1,1,Number(note.id),pedido))).reused,true);assert.equal(envios().length,1)
  assert.deepEqual((await db.query('SELECT tipo FROM erp.notas_fiscais_xml WHERE nota_fiscal_id=$1 ORDER BY id',[note.id])).rows.map(r=>r.tipo),['nfe_assinada','nfe_autorizada'])
  assert.equal((await one('SELECT count(*)::int AS n FROM erp.notas_fiscais_arquivos WHERE nota_fiscal_id=$1',[note.id])).n,2,'XML e DANFE no armazenamento')
  const danfe=await as(()=>arquivos.getProductInvoiceFile(1,Number(note.id),'danfe'));assert.equal(danfe.bytes.subarray(0,4).toString(),'%PDF')
  const arquivo=Buffer.from((await as(()=>arquivos.getProductInvoiceFile(1,Number(note.id),'xml'))).bytes).toString();assert.match(arquivo,/<nfeProc[\s\S]*<nNF>1234<\/nNF>[\s\S]*<protNFe/)
 })

 await check('armazenamento fora do ar: a nota continua autorizada e os arquivos saem do XML guardado no banco',async()=>{
  const copia=new Map(stored);stored.clear()
  assert.match(Buffer.from((await as(()=>arquivos.getProductInvoiceFile(1,Number(note.id),'xml'))).bytes).toString(),/<nNF>1234</)
  assert.equal((await as(()=>arquivos.getProductInvoiceFile(1,Number(note.id),'danfe'))).bytes.subarray(0,4).toString(),'%PDF')
  for(const [k,v] of copia)stored.set(k,v)
 })

 await check('carta de correção: texto curto recusado; registrada na hora; sem resposta fica pendente e a consulta resolve; XML das cartas',async()=>{
  await assert.rejects(act(note,'corrigir',{correcao:'curto'}),/15 a 1.000/)
  note=(await act(note,'corrigir',{correcao:'Corrigir o complemento do endereço de entrega: sala 2'})).record
  assert.equal(note.correcoes.length,1);assert.equal(note.correcoes[0].sequencial,1);assert.match(note.correcoes[0].protocolo,/^\d{15}$/)
  sefaz.proxima.evento='queda';note=(await act(note,'corrigir',{correcao:'Corrigir o nome do transportador na nota'})).record
  assert.deepEqual([note.correcao_pendente,note.correcoes.length],[true,1])
  await assert.rejects(act(note,'corrigir',{correcao:'Outra carta enquanto a primeira não resolve'}),/em processamento/)
  note=(await act(note,'consultar')).record;assert.deepEqual([note.correcao_pendente,note.correcoes.map(c=>c.sequencial)],[false,[1,2]])
  // Carta que não chegou: a consulta avisa e libera o reenvio com o mesmo sequencial.
  sefaz.proxima.evento='perdida';note=(await act(note,'corrigir',{correcao:'Corrigir o peso bruto do volume'})).record;note=(await act(note,'consultar')).record
  assert.deepEqual([note.correcao_pendente,note.correcoes.length],[false,2]);assert.match(note.mensagem,/não recebeu a carta/)
  for(const seq of [1,2])assert.match(Buffer.from((await as(()=>arquivos.getProductInvoiceFile(1,Number(note.id),'xml-correcao',seq))).bytes).toString(),new RegExp(`<nSeqEvento>${seq}<`))
 })

 await check('cancelar: justificativa curta recusada; resposta perdida fica pendente e a consulta automática confirma; XML e DANFE cancelados; venda "cancelada"',async()=>{
  await assert.rejects(act(note,'cancelar',{motivo:'curto'}),/15 caracteres/)
  sefaz.proxima.evento='perdida';note=(await act(note,'cancelar',{motivo:'Venda desfeita a pedido do cliente'})).record
  assert.deepEqual([note.status,note.cancelamento_pendente],['emitida',true]);await assert.rejects(act(note,'cancelar',{motivo:'Venda desfeita a pedido do cliente'}),/já foi pedido/)
  note=(await act(note,'consultar')).record;assert.equal(note.cancelamento_pendente,false);assert.match(note.cancelamento_mensagem,/cancele de novo/)
  sefaz.proxima.evento='queda';note=(await act(note,'cancelar',{motivo:'Venda desfeita a pedido do cliente'})).record;assert.equal(note.cancelamento_pendente,true)
  await envelhecer(note)
  assert.deepEqual((await as(()=>returns.consultPendingFiscalNotes(1,1))).resultados,[{nota_id:String(note.id),status:'cancelada'}])
  note=await ler(note);assert.deepEqual([note.status,note.numero,note.cancelamento_pendente],['cancelada','1234',false]);assert.equal(await fiscalStatus(s1),'cancelada')
  assert.match(Buffer.from((await as(()=>arquivos.getProductInvoiceFile(1,Number(note.id),'xml-cancelamento'))).bytes).toString(),/<tpEvento>110111</)
  assert.match(Buffer.from((await as(()=>arquivos.getProductInvoiceFile(1,Number(note.id),'danfe'))).bytes).toString('latin1'),/CANCELADA/)
 })

 await check('resposta perdida: a nota fica aguardando com o XML guardado; a consulta acha a nota pela chave, sem duplicar',async()=>{
  const s=await sale();let n=(await create(s)).record;sefaz.proxima.autorizacao='queda'
  n=(await act(n,'emitir')).record;assert.deepEqual([n.status,n.envio_incerto,n.numero],['aguardando_retorno',true,'1235']);assert.equal(await fiscalStatus(s),'processando')
  await assert.rejects(act(n,'emitir'),/já foi enviada/);const antes=envios().length
  n=(await act(n,'consultar')).record;assert.deepEqual([n.status,n.numero],['emitida','1235']);assert.equal(envios().length,antes,'só consultou')
 })

 await check('envio que não chegou: a consulta confirma que a SEFAZ não tem a nota e reenvia o mesmo XML, com a mesma chave',async()=>{
  let n=(await create(await sale())).record;sefaz.proxima.autorizacao='perdida';n=(await act(n,'emitir')).record;assert.equal(n.status,'aguardando_retorno')
  const chave=tag(envios().at(-1)?.corpo??'','cNF');sefaz.proxima.consulta='fora';n=(await act(n,'consultar')).record;assert.equal(n.status,'aguardando_retorno','SEFAZ fora do ar na consulta não vira recusa')
  await envelhecer(n);assert.equal((await db.query(PENDING_FISCAL_COMPANIES_SQL)).rows.length,1,'o relógio acha a NF-e parada')
  await as(()=>returns.consultPendingFiscalNotes(1,1));n=await ler(n);assert.deepEqual([n.status,n.numero],['emitida','1236']);assert.equal(tag(enviada(),'cNF'),chave)
 })

 await check('número já usado fora do ERP (539): vira falha que explica; a próxima emissão pega o número seguinte',async()=>{
  const base='11444777000161'+'55'+'002';sefaz.numeros.set(base+'000001237','2'.repeat(44))
  let n=(await create(await sale())).record;n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,n.erro_codigo],['falha','SEFAZ_539'],JSON.stringify(n.erro_mensagem))
  n=(await act(n,'emitir')).record;assert.deepEqual([n.status,n.numero],['emitida','1238'])
 })

 await check('SEFAZ do estado fora do ar: a NF-e sai pelo servidor reserva com o mesmo número; sem reserva, fica como falha e nada se perde',async()=>{
  sefaz.fora=new Set(['pe']);let n=await emitida(await sale());assert.equal(n.numero,'1239');assert.equal(sefaz.notas.get(n.chave_acesso).onde,'svcRs')
  assert.deepEqual([tag(enviada(),'tpEmis'),/<xJust>[^<]{15,}/.test(enviada())],['7',true])
  sefaz.semReserva=true;n=(await create(await sale())).record;n=(await act(n,'emitir')).record;assert.equal(n.status,'falha');assert.match(n.erro_mensagem,/fora do ar/i)
  sefaz.semReserva=false;sefaz.fora=new Set();n=(await act(n,'emitir')).record;assert.deepEqual([n.status,n.numero],['emitida','1240'])
 })

 await check('rejeição da SEFAZ: falha com código e motivo; venda "falha"; corrigido o cadastro, reenvio sai com o mesmo número',async()=>{
  const s=await sale();let n=(await create(s)).record;sefaz.proxima.autorizacao={cStat:'778',xMotivo:'Rejeição: Informado NCM inexistente'}
  n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,n.erro_codigo,n.numero],['falha','SEFAZ_778','1241']);assert.match(n.erro_mensagem,/NCM inexistente/);assert.equal(await fiscalStatus(s),'falha')
  await db.query(`UPDATE erp.produtos SET ncm='94036000' WHERE id=301`)
  n=(await act(n,'emitir')).record;assert.deepEqual([n.status,n.numero],['emitida','1241']);assert.equal(tag(enviada(),'NCM'),'94036000','reenvio sai com o cadastro corrigido')
 })

 await check('NFC-e: série própria, sem cobrança, com QR Code; não aceita carta de correção',async()=>{
  const n=await emitida(await sale(),65),xml=enviada()
  assert.deepEqual([n.tipo,n.numero,n.serie],['nfce','1','3']);assert.equal(tag(xml,'mod'),'65');assert.doesNotMatch(xml,/<cobr>/);assert.equal(tag(xml,'indPres'),'1');assert.match(n.qr_code,/\?p=/)
  assert.equal((await as(()=>arquivos.getProductInvoiceFile(1,Number(n.id),'danfe'))).bytes.subarray(0,4).toString(),'%PDF')
  await assert.rejects(act(n,'corrigir',{correcao:'Corrigir o complemento do endereço'}),/NFC-e não aceita/)
 })

 await check('NFC-e sem SEFAZ: sai em contingência com cupom na hora; enviada sozinha quando a SEFAZ volta; rejeitada, é corrigida com a mesma data',async()=>{
  const s=await sale(),s2=await sale();sefaz.fora=new Set(['svrsNfce'])
  let n=(await create(s,65)).record;n=(await act(n,'emitir')).record
  assert.deepEqual([n.status,n.contingencia,n.envio_incerto,n.numero],['aguardando_retorno',true,false,'2']);assert.match(n.danfe_url,/danfe/)
  const cupom=await as(()=>arquivos.getProductInvoiceFile(1,Number(n.id),'danfe'));assert.match(cupom.bytes.toString('latin1'),/CONTING\xCANCIA/);assert.match(cupom.bytes.toString('latin1'),/Pendente de autoriza/)
  await assert.rejects(act(n,'cancelar',{motivo:'Venda desfeita a pedido do cliente'}),/não chegou à SEFAZ/)
  n=(await act(n,'consultar')).record;assert.equal(n.contingencia,true,'continua esperando')
  let n2=(await create(s2,65)).record;n2=(await act(n2,'emitir')).record;assert.equal(n2.contingencia,true)
  sefaz.fora=new Set();assert.deepEqual((await db.query(PENDING_FISCAL_COMPANIES_SQL)).rows,[],'recente: o relógio espera 10 minutos');await envelhecer(n)
  // O relógio de minuto tem de achar a empresa pelo cupom em contingência, e parar quando o tempo dele acaba.
  assert.deepEqual((await db.query(PENDING_FISCAL_COMPANIES_SQL)).rows.map(r=>Number(r.empresa_id)),[1])
  assert.equal((await as(()=>returns.consultPendingFiscalNotes(1,1,{ate:0}))).consultadas,0)
  await as(()=>returns.consultPendingFiscalNotes(1,1));n=await ler(n)
  assert.deepEqual([n.status,n.numero,n.contingencia],['emitida','2',false]);assert.equal(tag(enviada(),'tpEmis'),'9');assert.equal(await fiscalStatus(s),'emitida')
  sefaz.proxima.autorizacao={cStat:'778',xMotivo:'Rejeição: Informado NCM inexistente'};n2=(await act(n2,'consultar')).record;assert.equal(n2.status,'falha');const primeira=enviada()
  n2=(await act(n2,'emitir')).record;assert.deepEqual([n2.status,n2.numero],['emitida','3']);for(const campo of ['dhEmi','dhCont','tpEmis','cNF'])assert.equal(tag(enviada(),campo),tag(primeira,campo),campo)
 })

 await check('empresa sem estado válido bloqueia na prévia e na criação; nada é enviado',async()=>{
  const s=await sale(),antes=envios().length
  await db.query(`UPDATE erp.configuracoes_fiscais SET endereco_uf='XX' WHERE empresa_id=1`)
  const p=await as(()=>repo.previewProductInvoice(1,s,55));assert.equal(p.pronta,false);assert.match(p.issues.map(i=>i.mensagem).join(' '),/Informe o estado/);await assert.rejects(create(s),/Informe o estado/)
  await db.query(`UPDATE erp.configuracoes_fiscais SET endereco_uf='PE' WHERE empresa_id=1`);assert.equal(envios().length,antes)
 })

 await check('outros estados: cada nota vai ao servidor do estado da empresa, com base reduzida e código de benefício da regra fiscal',async()=>{
  const antes=(await db.query('SELECT endereco_uf,endereco_codigo_municipio,regime_tributario FROM erp.configuracoes_fiscais WHERE empresa_id=1')).rows[0]
  const regra=(await as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Base reduzida',cst_icms:'20',aliquota_icms:18,reducao_base_icms:33.33,codigo_beneficio_fiscal:'sp010101',cst_pis:'01',cst_cofins:'01'}))).record
  assert.deepEqual([regra.reducao_base_icms,regra.codigo_beneficio_fiscal],[33.33,'SP010101'])
  await assert.rejects(as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Código errado',codigo_beneficio_fiscal:'SP01'})),/benefício/);await assert.rejects(as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Redução errada',reducao_base_icms:100})),/100/)
  for(const [uf,municipio,onde] of [['SP','3550308','sp'],['MG','3106200','mg'],['MA','2111300','svan'],['MT','5103403','mt'],['SC','4205407','svrs']]){
   await db.query(`UPDATE erp.configuracoes_fiscais SET endereco_uf=$1,endereco_codigo_municipio=$2,regime_tributario='lucro_presumido' WHERE empresa_id=1`,[uf,municipio])
   const n=(await act((await create(await sale())).record,'emitir')).record;assert.equal(n.status,'emitida',uf);assert.equal(envios().at(-1).onde,onde)
   assert.match(enviada(),/<cBenef>SP010101<\/cBenef>.*<ICMS20>.*<pRedBC>33.3300<\/pRedBC>/)
  }
  await as(()=>rulesRepo.deleteFiscalRule(1,1,Number(regra.id)))
  await db.query(`UPDATE erp.configuracoes_fiscais SET endereco_uf=$1,endereco_codigo_municipio=$2,regime_tributario=$3 WHERE empresa_id=1`,[antes.endereco_uf,antes.endereco_codigo_municipio,antes.regime_tributario])
 })

 await check('excluir rascunho; outra empresa não vê as notas nem os XML',async()=>{
  const s=await sale(),before=envios().length
  await act((await create(s)).record,'excluir');assert.equal(envios().length,before)
  assert.equal(await fiscalStatus(s),'nao_emitida')
  assert.equal((await as(()=>repo.listProductInvoices(2,{}),1,2)).total,0)
  assert((await as(()=>repo.listProductInvoices(1,{}))).total>=4)
  await db.exec('BEGIN;SET LOCAL ROLE erp_runtime')
  await assert.rejects(db.query('DELETE FROM erp.notas_fiscais_xml'),/permission denied/);await db.exec('ROLLBACK')
 })

 await check('IBS/CBS: padrões da empresa gravados (CST vem da classificação), código fora da tabela recusado; Simples configurado já leva IBS/CBS na prévia',async()=>{
  await assert.rejects(as(()=>settings.saveFiscalSettings(1,1,{...fiscal,ibscbs_classificacao_padrao:'000999'})),/tabela oficial/)
  const saved=(await as(()=>settings.saveFiscalSettings(1,1,{...fiscal,ibscbs_classificacao_padrao:'000001',codigo_atividade_simples_padrao:'01',aliquota_ibs_simples:0.05,aliquota_cbs_simples:2.1}))).record
  assert.deepEqual([saved.ibscbs_cst_padrao,saved.ibscbs_classificacao_padrao,saved.codigo_atividade_simples_padrao,saved.aliquota_cbs_simples,saved.aliquota_cbs],['000','000001','01',2.1,null])
  const s=await sale(),preview=await as(()=>repo.previewProductInvoice(1,s,55))
  assert.equal(preview.pronta,true,JSON.stringify(preview.issues))
  assert.equal(preview.itens[0].atividade_simples,'01')
  assert.deepEqual(preview.itens[0].ibscbs,{cst:'000',cClassTrib:'000001',aliquotaIbsEstadual:0.1,aliquotaIbsMunicipal:0,aliquotaCbs:0.9,tributacaoSimples:{aliquotaIbsSimples:0.05,aliquotaCbsSimples:2.1}})
  await as(()=>settings.saveFiscalSettings(1,1,{...fiscal,serie_nfce:3}))
  assert.equal((await as(()=>settings.getFiscalSettings(1))).record.ibscbs_classificacao_padrao,null)
 })

 await check('devolução de venda: NF-e de entrada (finalidade 4) cita a nota da venda e o item; CFOP 1202; sem pagamento; não muda a situação fiscal da venda',async()=>{
  const s=await sale(101,[[301,3,250]]),n=await emitida(s),chaveVenda=n.chave_acesso
  const item=await one('SELECT id FROM erp.vendas_itens WHERE venda_id=$1',[s])
  const dev=await one(`INSERT INTO erp.devolucoes(empresa_id,venda_id,cliente_id,numero,data_devolucao,motivo,tratamento,valor_total,chave_idempotencia) VALUES(1,$1,101,'DEV-1',current_date,'Produto com defeito','abater',250,'dev-1') RETURNING id`,[s])
  await db.query('INSERT INTO erp.devolucoes_itens(empresa_id,devolucao_id,venda_item_id,quantidade,valor) VALUES(1,$1,$2,1,250)',[dev.id,item.id])
  const origem={tipo:'devolucao_venda',devolucao_id:Number(dev.id)}
  const preview=await as(()=>repo.previewReturnInvoice(1,origem))
  assert.equal(preview.pronta,true,JSON.stringify(preview.issues));assert.deepEqual(preview.referencias,[chaveVenda])
  assert.deepEqual([preview.tipo_operacao,preview.itens[0].cfop,preview.itens[0].quantidade,preview.itens[0].nfe_referenciada],[0,'1202',1,{chaveAcesso:chaveVenda,nItem:1}])
  let r=(await as(()=>repo.createReturnInvoice(1,1,{origem},randomBytes(8).toString('hex')))).record
  assert.deepEqual([r.finalidade,r.status,r.venda_id],['devolucao','rascunho',String(s)])
  await assert.rejects(as(()=>repo.createReturnInvoice(1,1,{origem},randomBytes(8).toString('hex'))),/já tem uma NF-e/)
  r=(await act(r,'emitir')).record
  const xml=enviada();assert.equal(r.status,'emitida',r.erro_mensagem)
  assert.deepEqual(['finNFe','tpNF','refNFe','tPag','natOp'].map(campo=>tag(xml,campo)),['4','0',chaveVenda,'90','Devolução de venda'])
  assert.doesNotMatch(xml,/<cobr>/);assert.match(xml,/DEV-1, referente à nota/)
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
  const chave='26261299888777000166550010000004561000004560'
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
  // CP-40: cada devolução de parte tem a sua nota, só com a quantidade dela, mesmo de item que saiu da compra.
  await db.query(`UPDATE erp.compras SET metadata='{"devolucoes_parciais":[{"n":1,"itens":[{"compra_item_id":${ci.id},"quantidade":0.5}]},{"n":2,"itens":[{"compra_item_id":${ci.id},"quantidade":1}]}]}' WHERE id=$1`,[c.id])
  await assert.rejects(as(()=>repo.previewReturnInvoice(1,origem)),/Registre a devolução/);await assert.rejects(as(()=>repo.previewReturnInvoice(1,{...origem,parcial:3})),/Registre a devolução/)
  const parte=await as(()=>repo.previewReturnInvoice(1,{...origem,parcial:2}));assert.deepEqual([parte.itens.length,parte.itens[0].quantidade,parte.totais.total,parte.notas.length],[1,1,250,0])
  const nota=(await as(()=>repo.createReturnInvoice(1,1,{origem:{...origem,parcial:2}},randomBytes(8).toString('hex')))).record;assert.notEqual(nota.id,r.id);assert.equal(Number(nota.valor_total),250)
 })

 await check('inutilização: faixa recusada se tem nota emitida; homologada guarda protocolo e XML; sem resposta fica incerta e o repetir conclui (563)',async()=>{
  const ask=(dados,key=randomUUID())=>as(()=>inut.disableNumbers(1,1,dados,key))
  await assert.rejects(ask({modelo:55,numero_inicial:1230,numero_final:1235,justificativa:'Falha no sistema antes da autorização'}),/dessa faixa já é de uma nota/)
  await assert.rejects(ask({modelo:55,numero_inicial:10,numero_final:5,justificativa:'Falha no sistema antes da autorização'}),/menor que o inicial/)
  await assert.rejects(ask({modelo:55,numero_inicial:10,justificativa:'curta'}),/15 caracteres/)
  const done=(await ask({modelo:55,numero_inicial:50,numero_final:52,justificativa:'Números pulados por falha no sistema'})).record
  assert.deepEqual([done.status,done.codigo_status,done.serie,done.tem_xml],['concluida','102',2,true])
  assert.match(done.protocolo,/^\d{15}$/);assert.equal(sefaz.inutilizadas.size,3)
  assert.match((await as(()=>inut.getNumberDisableXml(1,Number(done.id)))).xml,/ProcInutNFe/)
  await assert.rejects(ask({modelo:55,numero_inicial:51,justificativa:'Números pulados por falha no sistema'}),/já foi inutilizada/)
  sefaz.proxima.inutilizacao='queda';const key=randomUUID()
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
  const s2=await sale();sefaz.proxima.autorizacao='queda';await act((await create(s2)).record,'emitir')
  const v2=await one('SELECT versao FROM erp.vendas WHERE id=$1',[s2])
  await assert.rejects(as(()=>salesRepo.cancelErpSale({tenantId:1,actorId:1,id:s2,expectedVersion:Number(v2.versao),reason:'Cliente desistiu'})),/nota/i)
 })

 await check('regras fiscais: regra gravada muda CFOP, CSOSN, PIS/COFINS e natureza na prévia; a do produto vence a do NCM; versão conferida; excluída sai da nota',async()=>{
  await assert.rejects(as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Sem MVA',st_aliquota:18})),/MVA/)
  await assert.rejects(as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Produto de outra empresa',produto_id:999999})),/Produto da regra/)
  const ncm=(await as(()=>rulesRepo.saveFiscalRule(1,1,{nome:'Móveis',ncm_prefixo:'940',cfop:'5101',csosn:'101',aliquota_icms:1.25,cst_pis:'49',cst_cofins:'49',natureza_operacao:'Venda de produção própria'}))).record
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

 await check('notas recebidas: lê os lotes pelo cursor sem duplicar e espera uma hora; ciência libera o XML; importa como compra uma vez; desconhecida não importa; sem resposta fica incerta e o repetir registra',async()=>{
  const key=(n)=>'26'+'2612'+'33000167000101'+'55'+'001'+String(n).padStart(9,'0')+'1'+'87654321'+'0'
  const itens='<det nItem="1"><prod><cProd>F-1</cProd><xProd>Parafuso</xProd><NCM>73181500</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10</qCom><vUnCom>12</vUnCom><vProd>120</vProd><vDesc>0</vDesc></prod><imposto><ICMS><ICMSSN102><CSOSN>102</CSOSN></ICMSSN102></ICMS></imposto></det>'
  const nota=(n,valor)=>{const doc=notaDeFornecedor({chave:key(n),emitente:'33000167000101',destinatario:'11444777000161',nome:'Fornecedor Teste SA',numero:n,valor,itens});sefaz.completas.set(key(n),doc);return {esquema:'resNFe_v1.01.xsd',xml:doc.resumo}}
  sefaz.distribuicao=[nota(501,120),nota(502,80),nota(503,45),{esquema:'resEvento_v1.01.xsd',xml:`<resEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><cOrgao>26</cOrgao><CNPJ>33000167000101</CNPJ><chNFe>${key(503)}</chNFe><dhEvento>2026-12-10T10:00:00-03:00</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><xEvento>Cancelamento</xEvento><dhRecbto>2026-12-10T10:00:00-03:00</dhRecbto><nProt>1</nProt></resEvento>`}]
  const liberar=()=>db.query('UPDATE erp.notas_recebidas_sincronizacoes SET aguardar_ate=NULL WHERE empresa_id=1'),leituras=()=>sefaz.pedidos.filter(p=>p.servico==='distribuicao').length
  let sync=await as(()=>receivedRepo.syncReceivedInvoices(1,1))
  assert.deepEqual([sync.lidas,sync.paginas,sync.mensagem],[3,2,null])
  // Lido tudo: a consulta seguinte espera uma hora sem chamar a SEFAZ.
  const lidas=leituras();sync=await as(()=>receivedRepo.syncReceivedInvoices(1,1));assert.deepEqual([sync.lidas,sync.paginas],[0,0]);assert.match(sync.mensagem,/uma consulta por hora/);assert.equal(leituras(),lidas)
  await liberar();sefaz.proxima.distribuicao={cStat:'656',xMotivo:'Rejeição: Consumo Indevido'};sync=await as(()=>receivedRepo.syncReceivedInvoices(1,1));assert.ok(sync.mensagem)
  assert.ok((await one('SELECT aguardar_ate>now() AS espera FROM erp.notas_recebidas_sincronizacoes WHERE empresa_id=1')).espera,'656 também espera')
  let list=await as(()=>receivedRepo.listReceivedInvoices(1))
  assert.equal(list.total,3);assert.ok(list.sincronizacao.sincronizada_em)
  const byNumber=Object.fromEntries(list.records.map(r=>[r.numero,r]))
  assert.deepEqual([byNumber['501'].emitente_documento,byNumber['501'].valor_total,byNumber['501'].nivel_detalhe,byNumber['503'].situacao],['33000167000101',120,'resumo','cancelada'])
  assert.equal((await as(()=>receivedRepo.listReceivedInvoices(1,{situacao:'pendentes'}))).total,2)
  const id=(n)=>Number(byNumber[n].id)
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'importar'})),/resumo/)
  const ciencia=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'manifestar',evento:'ciencia'}))
  assert.deepEqual([ciencia.record.manifestacao,ciencia.record.manifestacao_status],['ciencia','registrada'])
  const imported=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'importar'}))
  assert.ok(imported.compra?.id);assert.equal(imported.record.nivel_detalhe,'completo')
  const purchase=await one('SELECT total,fornecedor_id FROM erp.compras WHERE id=$1',[imported.compra.id])
  assert.equal(Number(purchase.total),120)
  const again=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'importar'}))
  assert.equal(again.reaproveitada,true);assert.equal(again.compra.id,imported.compra.id)
  await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'manifestar',evento:'confirmada'}))
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('501'),{acao:'manifestar',evento:'desconhecida'})),/conclusiva/)
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('502'),{acao:'manifestar',evento:'nao_realizada',justificativa:'curta'})),/15 caracteres/)
  sefaz.proxima.evento='queda'
  const uncertain=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('502'),{acao:'manifestar',evento:'desconhecida'}))
  assert.equal(uncertain.resultado,'incerta')
  const retried=await as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('502'),{acao:'manifestar',evento:'desconhecida'}))
  assert.equal(retried.record.manifestacao_status,'registrada')
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('502'),{acao:'importar'})),/negada/)
  await assert.rejects(as(()=>receivedRepo.actOnReceivedInvoice(1,1,id('503'),{acao:'manifestar',evento:'confirmada'})),/cancelada/)
  // A sincronização seguinte não apaga a manifestação local nem duplica.
  await liberar();sefaz.distribuicao.push(nota(501,120));await as(()=>receivedRepo.syncReceivedInvoices(1,1))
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
  const key=randomUUID(),sent=envios().length
  const out=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:key,venda_ids:[a,b,999999]}))
  assert.deepEqual([out.resumo.emitidas,out.resumo.falhas],[2,1],JSON.stringify(out))
  assert.equal(envios().length,sent+2)
  const again=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:key,venda_ids:[a,b]}))
  assert.equal(envios().length,sent+2);assert.equal(again.resumo.falhas,0)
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
  // Nota e inutilização de homologação são teste: ficam fora do pacote, e o LEIA-ME diz quantas.
  const teste=unzipSync(new Uint8Array((await as(()=>docsRepo.buildAccountantPackage(1,month))).bytes))
  assert.ok(!Object.keys(teste).some(n=>/^(nfe|nfce)-saida|^inutilizacoes/.test(n)),Object.keys(teste).join(','));assert.match(strFromU8(teste['LEIA-ME.txt']),/nota\(s\) de teste \(homologação/);assert.doesNotMatch(strFromU8(teste['notas.csv']),/saida;normal;real/)
  const pack=await comoProducao(()=>as(()=>docsRepo.buildAccountantPackage(1,month)))
  const zip=unzipSync(new Uint8Array(pack.bytes)),names=Object.keys(zip)
  assert.ok(names.includes('notas.csv')&&names.includes('LEIA-ME.txt'));assert.ok(names.some(n=>/^nfe-saida\/.*\.xml$/.test(n)),names.join(','))
  assert.ok(names.some(n=>n.startsWith('inutilizacoes/')),names.join(','))
  const csv=strFromU8(zip['notas.csv'])
  assert.equal(zip['notas.csv'][0],0xef);assert.match(csv,/^\uFEFF?tipo;direcao;finalidade/);assert.match(csv,/;\d{4}-\d{2}-\d{2};/);assert.equal(csv.trim().split('\r\n').length-1,pack.quantidade)
  await assert.rejects(as(()=>docsRepo.buildAccountantPackage(1,'2026-13')),/Mês inválido/)
 })

 await check('lote com falha no meio: a venda recusada pela SEFAZ vira falha com motivo e as outras seguem; repetir só tenta a que falhou; pacote do contador com NFS-e real e notas de compra',async()=>{
  // A venda b tem um produto com NCM que a SEFAZ recusa.
  await db.query(`INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,ativo,ncm,origem,cfop,csosn) VALUES(303,1,'Recusado','REC-1','UN',250,true,'94017100','0','5102','102')`)
  const recusar=xml=>/Item 303/.test(xml)?{cStat:'778',xMotivo:'Rejeição: Informado NCM inexistente'}:null
  const a=await sale(),b=await sale(101,[[303,1,250]]),c=await sale(),key=randomUUID();sefaz.recusar=recusar
  const out=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:key,venda_ids:[a,b,c]}))
  const by=Object.fromEntries(out.resultados.map(r=>[Number(r.venda_id),r]))
  assert.deepEqual([by[a].status,by[b].status,by[c].status],['emitida','falha','emitida'],JSON.stringify(out))
  assert.ok(by[b].mensagem&&by[b].mensagem.length>3,'falha com motivo');assert.deepEqual([out.resumo.emitidas,out.resumo.falhas],[2,1])
  sefaz.recusar=null
  const sent=envios().length
  const again=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:key,venda_ids:[a,b,c]}))
  const by2=Object.fromEntries(again.resultados.map(r=>[Number(r.venda_id),r]))
  assert.equal(by2[b].status,'emitida',JSON.stringify(again));assert.equal(envios().length,sent+1,'só a que falhou foi reenviada')
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais WHERE venda_id=ANY($1) AND excluido_em IS NULL`,[[a,b,c]])).n,3,'uma nota por venda')
  // Lote novo: uma venda recusada é reenviada (a mesma nota); a que já está em andamento não ganha outra nota.
  const d=await sale();sefaz.proxima.autorizacao={cStat:'778',xMotivo:'Rejeição: Informado NCM inexistente'}
  const third=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:randomUUID(),venda_ids:[d]}));assert.equal(third.resultados[0].status,'falha')
  assert.ok((await as(()=>batchRepo.listBatchEligibleSales(1))).records.some(r=>Number(r.id)===d),'recusada volta para a lista do lote')
  const fourth=await as(()=>batchRepo.emitProductInvoiceBatch(1,1,{chave_operacao:randomUUID(),venda_ids:[d,b]}))
  const by4=Object.fromEntries(fourth.resultados.map(r=>[Number(r.venda_id),r]))
  assert.equal(by4[d].status,'emitida',JSON.stringify(fourth));assert.equal(by4[d].nota_id,third.resultados[0].nota_id,'reenvia a mesma nota')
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
  const pack=await comoProducao(()=>as(()=>docsRepo.buildAccountantPackage(1,month))),zip=unzipSync(new Uint8Array(pack.bytes)),names=Object.keys(zip),csv=strFromU8(zip['notas.csv'])
  assert.ok(names.includes('nfse-saida/NFSe-9001.xml'),names.join(','));assert.match(strFromU8(zip['nfse-saida/NFSe-9001.xml']),/9001/)
  assert.match(csv,/nfse;saida;normal;real;9001;1;emitida;\d{4}-\d{2}-\d{2};/);assert.ok(csv.includes((await one('SELECT nome FROM erp.entidades WHERE id=101')).nome),'contraparte na planilha');assert.match(csv,/;480,00\r\n/)
  if(entrada.n>0)assert.match(csv,/\r\nnfe;entrada;/,'nota de compra na planilha')
  else{const compra=await one(`INSERT INTO erp.notas_fiscais(empresa_id,entidade_id,tipo,direcao,finalidade,provedor,status,numero,serie,valor_total,emitida_em,emitente_snapshot)
    VALUES(1,101,'nfe','entrada','normal','governo_nacional','emitida','555','1',150,now(),'{"razao_social":"Fornecedor Real"}'::jsonb) RETURNING id`)
   const again2=strFromU8(unzipSync(new Uint8Array((await as(()=>docsRepo.buildAccountantPackage(1,month))).bytes))['notas.csv']);assert.match(again2,/\r\nnfe;entrada;normal;real;555;/);void compra}
  // Outra empresa: o pacote dela não leva nada da empresa 1.
  const other=unzipSync(new Uint8Array((await as(()=>docsRepo.buildAccountantPackage(2,month),1,2)).bytes))
  assert.ok(!Object.keys(other).some(n=>n.includes('9001')));assert.doesNotMatch(strFromU8(other['notas.csv']),/;9001;/)
 })

 await check('uma nota de produto por venda: NFC-e recusada se já há NF-e (e o contrário), também entre dois rascunhos antigos; a recusada pode trocar de modelo',async()=>{
  const v=await sale(),nfe=await emitida(v)
  await assert.rejects(create(v,65),e=>/já tem uma NF-e \(emitida\).*não as duas/.test(e.message)&&String(e.details?.nota_id)===String(nfe.id))
  await assert.rejects(create(await sale().then(async id=>{await create(id,65);return id}),55),/já tem uma NFC-e \(rascunho\)/)
  // Dois rascunhos de antes desta regra: o primeiro sai, o segundo não chega à SEFAZ.
  const w=await sale(),a=(await create(w)).record
  await db.exec('ALTER TABLE erp.notas_fiscais DISABLE TRIGGER USER');await db.query(`UPDATE erp.notas_fiscais SET status='cancelada' WHERE id=$1`,[a.id])
  const b=(await create(w,65)).record;await db.query(`UPDATE erp.notas_fiscais SET status='rascunho' WHERE id=$1`,[a.id]);await db.exec('ALTER TABLE erp.notas_fiscais ENABLE TRIGGER USER')
  assert.equal((await act(a,'emitir')).record.status,'emitida');const enviadas=envios().length
  await assert.rejects(act(b,'emitir'),/já tem uma NF-e/);assert.equal(envios().length,enviadas,'nada foi à SEFAZ')
  // NF-e recusada: a venda pode sair com NFC-e, e aí a NF-e não pode mais ser reenviada.
  const x=await sale(),rec=(await create(x)).record;sefaz.proxima.autorizacao={cStat:'778',xMotivo:'Rejeição: Informado NCM inexistente'}
  const falhou=(await act(rec,'emitir')).record;assert.equal(falhou.status,'falha')
  await emitida(x,65);await assert.rejects(act(falhou,'emitir'),/já tem uma NFC-e/)
 })

 await check('pacote do contador: mesmo número em séries diferentes não se sobrescreve; armazenamento fora do ar usa o XML do banco; falta é avisada mesmo com XML de cancelamento',async()=>{
  const {unzipSync,strFromU8}=await import('fflate'),month=(await one(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS m`)).m
  const serie=async(serie_nfe,proximo_numero_nfe)=>as(()=>settings.saveFiscalSettings(1,1,{...fiscal,serie_nfe,proximo_numero_nfe,serie_nfce:3}))
  await serie(71,5000);const a=await emitida(await sale());await serie(72,5000);const b=await emitida(await sale())
  assert.deepEqual([a.numero,b.numero],['5000','5000'])
  const pacote=()=>comoProducao(async()=>{const p=await as(()=>docsRepo.buildAccountantPackage(1,month)),zip=unzipSync(new Uint8Array(p.bytes));return {p,zip,leia:strFromU8(zip['LEIA-ME.txt'])}})
  const chaves=zip=>Object.entries(zip).filter(([n])=>/\/NFe-5000(-\d{44})?\.xml$/.test(n)).map(([,x])=>/Id="NFe(\d{44})"/.exec(strFromU8(x))[1]).sort()
  const um=await pacote();assert.deepEqual(chaves(um.zip),[a.chave_acesso,b.chave_acesso].sort())
  const copia=new Map(stored);stored.clear()
  const dois=await pacote();assert.deepEqual(chaves(dois.zip),[a.chave_acesso,b.chave_acesso].sort(),'sem o armazenamento, o XML vem do banco')
  for(const [k,v] of copia)stored.set(k,v)
  // Só o XML do evento: a autorização que falta precisa aparecer no LEIA-ME.
  const c=(await act(a,'cancelar',{motivo:'Venda desfeita a pedido do cliente'})).record;assert.equal(c.status,'cancelada')
  const arq=(await db.query(`SELECT a.caminho FROM erp.notas_fiscais_arquivos f JOIN erp.arquivos a ON a.id=f.arquivo_id WHERE f.nota_fiscal_id=$1 AND f.finalidade='xml_autorizado'`,[a.id])).rows
  for(const k of [...stored.keys()])if(arq.some(x=>k.endsWith(x.caminho)))stored.delete(k)
  await db.exec('ALTER TABLE erp.notas_fiscais_xml DISABLE TRIGGER USER');await db.query('DELETE FROM erp.notas_fiscais_xml WHERE nota_fiscal_id=$1 AND tipo IN ($2,$3)',[a.id,'nfe_autorizada','nfe_assinada']);await db.exec('ALTER TABLE erp.notas_fiscais_xml ENABLE TRIGGER USER')
  const tres=await pacote();assert.match(tres.leia,/Sem XML oficial[^\n]*NFE 5000-71/);assert.equal(tres.p.sem_xml,um.p.sem_xml+1);assert.ok(Object.keys(tres.zip).some(n=>/NFe-5000-cancelamento/.test(n)))
  await serie(2,1234)
 })

 await check('empresa em produção: a nota de teste não impede a de verdade, some da venda e o rascunho de teste não é enviado; no lote também',async()=>{
  const v=await sale(),teste=await emitida(v),w=await sale(),rascunho=(await create(w)).record
  await as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'producao',confirmar_producao:true}))
  try{
   const enviadas=envios().length
   await assert.rejects(act(rascunho,'emitir'),/configuração fiscal mudou/);assert.equal(envios().length,enviadas)
   assert.ok((await as(()=>batchRepo.listBatchEligibleSales(1))).records.some(r=>Number(r.id)===v),'volta para a lista do lote')
   const resumo=(await as(()=>salesRepo.getErpSaleDetails(1,v))).sale;assert.deepEqual([resumo.notas.length,resumo.fiscal_status],[0,'nao_emitida'])
   const nova=(await create(v)).record;assert.equal(nova.ambiente,'producao');assert.notEqual(nova.id,teste.id)
   assert.deepEqual((await as(()=>salesRepo.getErpSaleDetails(1,v))).sale.notas.map(n=>n.id),[String(nova.id)])
   await assert.rejects(create(v),/já tem uma NF-e \(rascunho\)/)
  }finally{await as(()=>settings.setFiscalProvider(1,1,{provedor:'governo_nacional',ambiente:'homologacao'}))}
 })

 await check('perfil Vendas: emite, corrige e cancela a NF-e real, inutiliza e emite ao confirmar; quem só vê as próprias vendas não alcança a nota de outra pessoa',async()=>{
  await db.exec(`INSERT INTO shared.usuarios(id,email,full_name,clerk_user_id) VALUES(5,'vendas@example.invalid','Vendas','local_vendas'),(6,'consulta@example.invalid','Consulta','local_consulta');
   INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id) VALUES(1,5,'member','active','vendas'),(1,6,'member','active','consulta');
   INSERT INTO erp.entidades(id,empresa_id,nome,eh_vendedor) VALUES(150,1,'Vendedor',true)`)
  const vendas=fn=>as(fn,5),key=()=>randomBytes(8).toString('hex')
  const agir=(n,acao,extra={})=>vendas(()=>repo.actOnProductInvoice(1,5,Number(n.id),{acao,chave_operacao:key(),versao:Number(n.versao),...extra})).then(r=>r.record)
  const lerVendas=id=>vendas(()=>repo.getProductInvoice(1,Number(id))).then(r=>r.record)
  const s=await sale(),preview=await vendas(()=>repo.previewProductInvoice(1,s,55));assert.equal(preview.pronta,true,JSON.stringify(preview.issues))
  let n=(await vendas(()=>repo.createProductInvoice(1,5,{venda_id:s,modelo:55},key()))).record
  assert.equal(n.provedor,'governo_nacional','o provedor da empresa, não o simulador')
  sefaz.proxima.autorizacao='queda';n=await agir(n,'emitir');assert.equal(n.status,'aguardando_retorno');assert.equal(await fiscalStatus(s),'processando')
  n=await agir(n,'consultar');assert.equal(n.status,'emitida')
  assert.equal((await vendas(()=>arquivos.getProductInvoiceFile(1,Number(n.id),'danfe'))).bytes.subarray(0,4).toString(),'%PDF')
  assert.equal((await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais_arquivos WHERE nota_fiscal_id=$1`,[n.id])).n,2,'XML e DANFE guardados')
  n=await agir(n,'corrigir',{correcao:'Corrigir o complemento do endereço de entrega: sala 3'});assert.equal(n.correcoes.length,1)
  assert((await one(`SELECT count(*)::int AS n FROM erp.notas_fiscais_eventos WHERE nota_fiscal_id=$1 AND criado_por=5`,[n.id])).n>=4,'histórico em nome de quem fez')
  n=await agir(n,'cancelar',{motivo:'Venda desfeita a pedido do cliente'});assert.equal(n.status,'cancelada');assert.equal(await fiscalStatus(s),'cancelada')
  // Inutilizar enxerga as notas da empresa inteira.
  await assert.rejects(vendas(()=>inut.disableNumbers(1,5,{modelo:55,serie:2,numero_inicial:1234,justificativa:'Salto de numeração no sistema'},randomUUID())),/já é de uma nota/)
  // Emissão automática ao confirmar: vale também quando quem confirma é de Vendas.
  const auto=load('@/products/erp/server/vendas/autoInvoice'),s2=await sale()
  await db.exec('UPDATE erp.configuracoes_fiscais SET emitir_nota_ao_confirmar=true WHERE empresa_id=1')
  assert.equal((await vendas(()=>auto.emitInvoiceAfterConfirm(1,5,s2))).status,'emitida')
  await db.exec('UPDATE erp.configuracoes_fiscais SET emitir_nota_ao_confirmar=false WHERE empresa_id=1')
  // O PDF do orçamento feito por Vendas leva os dados da empresa, como o do administrador.
  const q=await one(`INSERT INTO erp.vendas(empresa_id,cliente_id,numero,data_venda,status,tipo_documento,situacao,subtotal,total,cliente_snapshot) VALUES(1,101,'ORC-1',current_date,'rascunho','orcamento','em_andamento',0,0,'{"nome":"Cliente"}') RETURNING id`)
  const comercial=load('@/products/erp/server/vendas/documentos/commercialDocumentRepository')
  const [dono,vende]=[await as(()=>comercial.currentCommercialDocument(1,'orcamento',Number(q.id))),await vendas(()=>comercial.currentCommercialDocument(1,'orcamento',Number(q.id)))]
  assert.equal(vende.snapshotHash,dono.snapshotHash);assert.match(JSON.stringify(vende.snapshot),/11444777000161/)
  // Os dados fiscais continuam só com quem administra; quem só consulta não emite.
  await assert.rejects(vendas(()=>settings.saveFiscalSettings(1,5,fiscal)))
  await assert.rejects(vendas(()=>settings.setFiscalProvider(1,5,{provedor:'simulador_local',ambiente:'homologacao'})))
  assert.equal((await one('SELECT provedor FROM erp.configuracoes_fiscais WHERE empresa_id=1')).provedor,'governo_nacional')
  const s3=await sale();await assert.rejects(as(()=>repo.createProductInvoice(1,6,{venda_id:s3,modelo:55},key()),6))
  assert.equal((await one('SELECT count(*)::int AS n FROM erp.notas_fiscais WHERE venda_id=$1',[s3])).n,0)
  // Só as próprias vendas: vê, baixa, envia e age só nas notas delas.
  const alheia=(await create(s3)).record,propria=await sale()
  await db.query('UPDATE erp.vendas SET vendedor_id=150 WHERE id=$1',[propria])
  await db.exec(`UPDATE shared.usuarios_empresas SET escopo_vendas='proprias',vendedor_id=150 WHERE empresa_id=1 AND usuario_id=5`)
  const minha=(await vendas(()=>repo.createProductInvoice(1,5,{venda_id:propria,modelo:55},key()))).record
  assert.equal((await agir(minha,'emitir')).status,'emitida')
  assert.deepEqual((await vendas(()=>repo.listProductInvoices(1,{}))).records.map(r=>String(r.id)),[String(minha.id)])
  assert.deepEqual((await vendas(()=>docsRepo.listFiscalDocuments(1,{}))).records.map(r=>String(r.id)),[String(minha.id)])
  const antes=sefaz.pedidos.length
  for(const tentativa of [()=>lerVendas(alheia.id),()=>agir(alheia,'emitir'),()=>agir(alheia,'excluir'),()=>agir(n,'cancelar',{motivo:'Tentativa em nota alheia'}),()=>vendas(()=>arquivos.getProductInvoiceFile(1,Number(n.id),'xml')),
   ()=>vendas(()=>docsRepo.emailFiscalDocument(1,5,Number(n.id),{para:'x@example.invalid'}))])await assert.rejects(tentativa(),e=>e.status===404,String(tentativa))
  await assert.rejects(vendas(()=>repo.createProductInvoice(1,5,{venda_id:s2,modelo:65},key())),e=>e.status===404)
  assert.equal(sefaz.pedidos.length,antes,'nada chegou à SEFAZ');assert.equal((await one('SELECT status FROM erp.notas_fiscais WHERE id=$1',[alheia.id])).status,'rascunho')
 })

 console.log(JSON.stringify({status:'passed',checks:checks.length,database:'PGlite + catálogo da produção',rede:'nenhuma (SEFAZ e armazenamento falsos)'}))
 await sefaz.fechar()
}
main().catch(error=>{console.error(error);process.exit(1)})
