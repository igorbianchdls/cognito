// Uso: npm run erp:fiscal-telas-novas (precisa do Chromium do Playwright).
// Abre as telas novas do fiscal de verdade (servidor do ERP em modo de teste, banco em memória) com uma Notaas falsa
// local: Notas recebidas (sincronizar, ciência, importar como compra), Todas as notas (filtros, pacote do contador,
// NF-e em lote com erro mostrado por venda) e Regras fiscais (modelo → salvar, alterar, excluir).
// Capturas em .cache/erp-ui/fiscal-novas/.
import {createServer} from 'node:http'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createRequire} from 'node:module'
import {mkdirSync} from 'node:fs'
import {randomBytes,randomUUID} from 'node:crypto'

const ROOT=process.cwd(),OUT=process.argv[2]||ROOT+'/.cache/erp-ui/fiscal-novas'
mkdirSync(OUT,{recursive:true})
const require=createRequire(ROOT+'/package.json')
// Playwright do ambiente ou o playwright-core do projeto (no CI, com o Chromium instalado por ele; ERP_UI_CHROMIUM aponta outro).
let chromium,launchOptions={}
try{({chromium}=require('playwright'))}catch{({chromium}=require('playwright-core'));if(process.env.ERP_UI_CHROMIUM)launchOptions={executablePath:process.env.ERP_UI_CHROMIUM}}

// ---------- Notaas falsa: aviso, NF-e (emitir) e notas recebidas com manifestação
const hoje=new Date(Date.now()-3*3600e3).toISOString().slice(0,10)
const chave=n=>'26'+hoje.slice(2,4)+hoje.slice(5,7)+'33000167000101'+'55'+'001'+String(n).padStart(9,'0')+'1'+'87654321'+'0'
const xml=n=>`<nfeProc><NFe><infNFe Id="NFe${chave(n)}"><ide><nNF>${n}</nNF><serie>1</serie><tpAmb>2</tpAmb><dhEmi>${hoje}T09:00:00-03:00</dhEmi></ide><emit><CNPJ>33000167000101</CNPJ><xNome>Fornecedor Tela SA</xNome><enderEmit><xMun>Recife</xMun></enderEmit></emit><dest><CNPJ>11444777000161</CNPJ><xNome>Empresa Teste Ltda</xNome></dest><det nItem="1"><prod><cProd>F-1</cProd><xProd>Parafuso</xProd><NCM>73181500</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10</qCom><vUnCom>12</vUnCom><vProd>120</vProd><vDesc>0</vDesc></prod><imposto><ICMS><ICMSSN102><CSOSN>102</CSOSN></ICMSSN102></ICMS></imposto></det><total><ICMSTot><vProd>120</vProd><vNF>120</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat><nProt>1</nProt><chNFe>${chave(n)}</chNFe></infProt></protNFe></nfeProc>`
const recebida=(n,valor)=>({item:{tipo:'nfe',chaveAcesso:chave(n),papelEmpresa:'destinatario',emitente:{documento:'33.000.167/0001-01',nome:'Fornecedor Tela SA'},serie:'1',numero:String(n),
 dhEmissao:`${hoje}T09:00:00-03:00`,valorTotal:valor,nsu:String(n),nfe:{tipoOperacao:'1',finalidade:'1'}},eventos:[],xml:xml(n),ciencia:false})
const notaas={recebidas:[recebida(701,120),recebida(702,80)],invoices:new Map(),log:[]}
const fake=createServer(async(req,res)=>{
 let raw='';for await(const c of req)raw+=c
 const body=raw?JSON.parse(raw):undefined,url=new URL(req.url,'http://x'),path=url.pathname.replace('/api/v1','')
 notaas.log.push(`${req.method} ${path}`)
 const send=(status,data,type='application/json')=>{res.writeHead(status,{'content-type':type});res.end(type==='application/json'?JSON.stringify(data):data)}
 if(req.headers['x-api-key']!=='ntaas_chave_valida_123')return send(401,{error:'Invalid API key'})
 if(path==='/webhooks/endpoints'&&req.method==='POST')return send(201,{id:'wh_'+notaas.log.length})
 if(path==='/nfe/emitir'){const id=randomUUID();notaas.invoices.set(id,{id,status:'queued'});return send(202,{queued:true,invoiceId:id,status:'queued'})}
 if(path==='/recebidas'&&req.method==='GET')return send(200,{items:notaas.recebidas.map(r=>({...r.item,nivelDetalhe:r.ciencia?'completo':'resumo',eventos:r.eventos})),nextCursor:null})
 const m=path.match(/^\/recebidas\/nfe\/(\d{44})\/(xml|eventos)$/)
 if(m){const r=notaas.recebidas.find(x=>x.item.chaveAcesso===m[1]);if(!r)return send(404,{error:'not found'})
  if(m[2]==='xml')return r.ciencia?send(200,r.xml,'application/xml'):send(409,{error:'Apenas resumo'})
  r.eventos.push({tpEvento:body.tpEvento});if(['210210','210200'].includes(body.tpEvento))r.ciencia=true
  return send(200,{success:true,cStat:'135',xMotivo:'Evento registrado e vinculado a NF-e',nProt:'1262600099'+body.tpEvento.slice(-2)})}
 send(404,{error:'rota'})
})
await new Promise(r=>fake.listen(0,'127.0.0.1',r))
const NOTAAS=`http://127.0.0.1:${fake.address().port}/api/v1`

// ---------- servidor do ERP em modo de teste com as telas reais
execFileSync(process.execPath,['tests/erp/telas-ui-build.mjs'],{cwd:ROOT,stdio:'inherit'})
const env={...process.env,NOTAAS_API_URL:NOTAAS,ERP_FISCAL_CERT_KEY:randomBytes(32).toString('base64'),ERP_FISCAL_WEBHOOK_BASE_URL:'https://app.test'}
for(const k of ['PGHOST','INBOX_TEST_DB_URL','WORKSPACE_TEST_DB_URL','NODE_USE_ENV_PROXY'])delete env[k]
const server=spawn(process.execPath,['tests/erp/api-http-smoke.mjs','--serve-ui'],{cwd:ROOT,env,stdio:['ignore','pipe','pipe']})
const serverLog=[];server.stderr.on('data',d=>serverLog.push(String(d)))
const base=await new Promise((done,fail)=>{const t=setTimeout(()=>fail(new Error('servidor não subiu')),180000)
 createInterface({input:server.stdout}).on('line',line=>{try{const d=JSON.parse(line);if(d.uiFixture){clearTimeout(t);done(d.uiFixture)}}catch{serverLog.push(line)}})
 server.once('exit',c=>fail(new Error('servidor saiu '+c)))})
const api=async(path,init={})=>{const r=await fetch(base+path,{...init,headers:{'content-type':'application/json','x-test-identity':'owner-a',...(init.headers||{})}});return {status:r.status,data:await r.json().catch(()=>null)}}
const ok=(r,what)=>{if(r.status>=300)throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data).slice(0,300)}`);return r.data}

const browser=await chromium.launch(launchOptions)
const page=await browser.newPage({viewport:{width:1366,height:900},locale:'pt-BR'})
const problemas=[];page.on('pageerror',e=>problemas.push('erro na tela: '+e.message));page.on('response',r=>{if(r.status()>=500)problemas.push(`${r.status()} ${new URL(r.url()).pathname}`)})
let n=0;const shot=async name=>page.screenshot({path:`${OUT}/${String(++n).padStart(2,'0')}-${name}.png`,fullPage:false})
const passos=[]
const passo=async(name,fn)=>{try{await fn();passos.push(name);console.log('OK',name)}catch(e){console.log('FALHOU',name,'—',e.message.split('\n')[0]);await shot('falha-'+name.replace(/\W+/g,'-'));throw e}}
const dialog=()=>page.getByRole('dialog')
const linha=texto=>page.getByRole('row').filter({hasText:texto}).first()
const acao=async(texto,item)=>{await linha(texto).getByRole('button',{name:'Ações'}).click();await page.getByRole('menuitem',{name:item}).click()}
const confirmar=async()=>{await page.getByRole('button',{name:/^(Confirmar|Excluir)$/}).last().click()}
try{
 // Empresa com dados fiscais, Notaas ligada (chave + homologação) e uma venda confirmada para o lote.
 ok(await api('/api/erp/notas-servico/configuracao',{method:'PUT',body:JSON.stringify({cnpj:'11444777000161',razao_social:'Empresa Teste Ltda',inscricao_municipal:'12345',regime_tributario:'simples_nacional',
  endereco_codigo_municipio:'2611606',endereco_municipio:'Recife',endereco_uf:'PE',endereco_cep:'50000000',endereco_logradouro:'Av. B',endereco_numero:'1',endereco_bairro:'Centro'})}),'dados fiscais')
 ok(await api('/api/erp/notas-servico/configuracao/provedor',{method:'POST',body:JSON.stringify({provedor:'notaas',chave:'ntaas_chave_valida_123'})}),'chave da Notaas')
 ok(await api('/api/erp/notas-servico/configuracao/provedor',{method:'PUT',body:JSON.stringify({provedor:'notaas',ambiente:'homologacao'})}),'provedor')
 const venda=ok(await api('/api/erp/vendas',{method:'POST',headers:{'Idempotency-Key':randomUUID()},body:JSON.stringify({values:{cliente_id:101,data_venda:hoje,data_vencimento:hoje,categoria_id:102,conta_financeira_id:101,
  itens:[{tipo:'produto',item_id:101,quantidade:1,valor_unitario:20}]}})}),'venda').record
 ok(await api(`/api/erp/vendas/${venda.id}/confirmar`,{method:'POST',body:JSON.stringify({values:{expectedVersion:Number(venda.versao)}})}),'confirmar venda')

 await passo('notas recebidas: abre e sincroniza sozinha com o provedor',async()=>{
  await page.goto(base+'/erp/compras/notas-recebidas');await page.waitForLoadState('networkidle')
  await linha('701').waitFor({timeout:20000});await linha('702').waitFor();await shot('recebidas-lista')
 })
 await passo('notas recebidas: ciência da operação registrada',async()=>{
  await acao('701','Ciência da operação');await confirmar()
  await page.getByText('Manifestação registrada.').waitFor({timeout:15000});await linha('701').getByText(/Ciência/).first().waitFor()
  if(!notaas.recebidas[0].eventos.some(e=>e.tpEvento==='210210'))throw new Error('evento 210210 não chegou ao provedor')
 })
 await passo('notas recebidas: importar como compra',async()=>{
  await acao('701','Importar como compra')
  await page.getByText('Compra criada a partir da nota.').waitFor({timeout:20000});await shot('recebidas-importada')
  await page.getByLabel('Mostrar').selectOption('importadas');await linha('702').waitFor({state:'detached',timeout:10000});await linha('701').waitFor()
 })
 await passo('todas as notas: a nota de compra aparece; filtros por direção e tipo',async()=>{
  await page.goto(base+'/erp/vendas/documentos-fiscais');await page.waitForLoadState('networkidle')
  await linha('Fornecedor Tela SA').waitFor({timeout:15000});await shot('todas-lista')
  await page.getByLabel('Direção').selectOption('saida');await page.getByText('Nenhuma nota neste mês').waitFor()
  await page.getByLabel('Direção').selectOption('entrada');await linha('Fornecedor Tela SA').waitFor()
  await page.getByLabel('Tipo').selectOption('nfse');await page.getByText('Nenhuma nota neste mês').waitFor()
  await page.getByLabel('Tipo').selectOption('');await page.getByLabel('Direção').selectOption('');await linha('Fornecedor Tela SA').waitFor()
 })
 await passo('todas as notas: pacote do contador baixa o zip do mês',async()=>{
  const resposta=page.context().waitForEvent('response',r=>r.url().includes('/documentos-fiscais/pacote-contador'),{timeout:20000})
  await page.getByRole('button',{name:'Pacote do contador'}).click()
  const r=await resposta;if(r.status()!==200)throw new Error('pacote: '+r.status())
  if(!/zip/.test(r.headers()['content-type']||''))throw new Error('pacote sem zip: '+r.headers()['content-type'])
  for(const p of page.context().pages())if(p!==page)await p.close().catch(()=>{})
 })
 await passo('todas as notas: NF-e em lote mostra o resultado de cada venda',async()=>{
  await page.getByRole('button',{name:'Emitir NF-e em lote'}).click()
  await dialog().getByRole('checkbox',{name:`Venda ${venda.numero}`}).click();await shot('lote-escolha')
  await dialog().getByRole('button',{name:'Emitir 1 nota(s)'}).click()
  await dialog().getByText(/1 com erro|aguardando a SEFAZ/).waitFor({timeout:20000});await shot('lote-resultado')
  const texto=await dialog().innerText();if(!new RegExp(`Venda ${venda.numero}`).test(texto))throw new Error('resultado sem a venda: '+texto.slice(0,300))
  await dialog().getByRole('button',{name:'Fechar'}).last().click()
 })
 await passo('regras fiscais: começar por um modelo e salvar',async()=>{
  await page.goto(base+'/erp/vendas/regras-fiscais');await page.waitForLoadState('networkidle')
  await page.getByText('Nenhuma regra fiscal').waitFor();await shot('regras-vazia')
  await page.getByRole('button',{name:'Usar um modelo'}).click()
  await dialog().getByRole('button',{name:/Simples: revenda no estado/}).click()
  await dialog().getByRole('button',{name:'Salvar regra'}).click()
  await linha('Revenda no estado (Simples)').waitFor({timeout:15000});await linha('Revenda no estado (Simples)').getByText(/5102/).first().waitFor();await shot('regras-salva')
 })
 await passo('regras fiscais: alterar o nome e o CFOP',async()=>{
  await acao('Revenda no estado (Simples)','Alterar')
  await dialog().getByLabel('Nome',{exact:true}).fill('Revenda alterada pelo teste');await dialog().getByLabel('CFOP',{exact:true}).fill('5405')
  await dialog().getByRole('button',{name:'Salvar regra'}).click()
  await linha('Revenda alterada pelo teste').getByText(/5405/).first().waitFor({timeout:15000})
  if(await linha('Revenda no estado (Simples)').count())throw new Error('o nome antigo continua na lista')
 })
 await passo('regras fiscais: regra inválida mostra o erro sem fechar',async()=>{
  await page.getByRole('button',{name:'Nova regra'}).click()
  await dialog().getByLabel('Nome',{exact:true}).fill('Regra com CFOP errado');await dialog().getByLabel('CFOP',{exact:true}).fill('99')
  await dialog().getByRole('button',{name:'Salvar regra'}).click()
  await dialog().getByText(/CFOP/).last().waitFor({timeout:10000});await shot('regras-erro')
  await page.keyboard.press('Escape')
 })
 await passo('regras fiscais: excluir com confirmação',async()=>{
  await acao('Revenda alterada pelo teste','Excluir');await confirmar()
  await page.getByText('Nenhuma regra fiscal').waitFor({timeout:15000})
 })
}catch{process.exitCode=1}
console.log(JSON.stringify({passos:passos.length,problemas,chamadasNotaas:notaas.log.length}))
if(problemas.length){process.exitCode=1;console.log(serverLog.join('').slice(-2000))}
await browser.close();server.kill('SIGTERM');fake.close()
