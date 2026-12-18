// Uso: npm run erp:fiscal-notaas-tela (precisa do Chromium do Playwright).
// Abre a tela de Notas de serviço de verdade (servidor do ERP em modo de teste, banco em memória) com uma Notaas falsa
// local, e faz o caminho: atalho → Configurações › Fiscal e certificado → dados fiscais → chave → Notaas em homologação → nota → validar → emitir →
// retorno → cancelar. Capturas em scratchpad/telas-notaas/.
import {createServer} from 'node:http'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createRequire} from 'node:module'
import {mkdirSync} from 'node:fs'
import {randomBytes,randomUUID} from 'node:crypto'

const ROOT=process.cwd(),OUT=process.argv[2]||ROOT+'/.cache/erp-ui/notaas'
mkdirSync(OUT,{recursive:true})
const require=createRequire(ROOT+'/package.json')
// Playwright do ambiente ou o playwright-core do projeto (no CI, com o Chromium instalado por ele; ERP_UI_CHROMIUM aponta outro).
let chromium,launchOptions={}
try{({chromium}=require('playwright'))}catch{({chromium}=require('playwright-core'));if(process.env.ERP_UI_CHROMIUM)launchOptions={executablePath:process.env.ERP_UI_CHROMIUM}}

// ---------- Notaas falsa
const notaas={invoices:new Map(),endpoints:new Map(),log:[]}
const CHAVE=n=>'2607901'+'2'+'2'+'11444777000161'+String(n).padStart(13,'0')+'2612'+'000000001'+'5'
const fake=createServer(async(req,res)=>{
 let raw='';for await(const c of req)raw+=c
 const body=raw?JSON.parse(raw):undefined,url=new URL(req.url,'http://x'),path=url.pathname.replace('/api/v1','')
 notaas.log.push(`${req.method} ${path}${url.search}`)
 const send=(status,data,type='application/json')=>{res.writeHead(status,{'content-type':type});res.end(type==='application/json'?JSON.stringify(data):data)}
 if(req.headers['x-api-key']!=='ntaas_chave_valida_123')return send(401,{error:'Invalid API key'})
 if(path==='/webhooks/endpoints'&&req.method==='POST'){const id='wh_'+notaas.endpoints.size;notaas.endpoints.set(id,body);return send(201,{id})}
 if(path==='/emitir'&&url.searchParams.get('dryRun')==='true')return send(200,{dryRun:true,valid:true,ambiente:'homologacao',sistemaNfse:'tinus',municipio:{codigoIbge:'2607901',nome:'Jaboatão dos Guararapes'},tributacao:{valorIssEstimadoCentavos:Math.round(body.valores.total*body.valores.aliquotaIss)},certificateConfigured:true,readyToEmit:true,warnings:[]})
 if(path==='/emitir'){const id=randomUUID();notaas.invoices.set(id,{id,status:'queued'});return send(202,{queued:true,invoiceId:id,status:'queued'})}
 const st=path.match(/^\/invoices\/([0-9a-f-]{36})\/status$/)
 if(st){const inv=notaas.invoices.get(st[1]);return inv?send(200,{invoiceId:inv.id,...(inv.view||{status:inv.status})}):send(404,{error:'not found'})}
 const file=path.match(/^\/invoices\/([0-9a-f-]{36})\/(xml|pdf)$/)
 if(file){const inv=notaas.invoices.get(file[1]);return file[2]==='pdf'?send(200,`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<<>> >>endobj 4 0 obj<</Length 44>>stream\nBT /F1 12 Tf 20 60 Td (DANFSe teste) Tj ET\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF`.padEnd(500,' '),'application/pdf')
  :send(200,`<?xml version="1.0"?><NFSe><nNFSe>${inv.numero}</nNFSe></NFSe>`,'application/xml')}
 if(path==='/cancelar'){const inv=notaas.invoices.get(body.invoiceId);inv.cancel=body;return send(202,{queued:true,status:'cancelling'})}
 send(404,{error:'rota'})
})
await new Promise(r=>fake.listen(0,'127.0.0.1',r))
const NOTAAS=`http://127.0.0.1:${fake.address().port}/api/v1`
const issue=n=>{for(const inv of notaas.invoices.values())if(inv.status==='queued'){inv.status='issued';inv.numero=n;inv.view={status:'issued',chNFSe:CHAVE(n),numeroNfe:'NFS'+CHAVE(n),ambiente:'homologacao'}}}
const cancelAll=()=>{for(const inv of notaas.invoices.values())if(inv.cancel){inv.status='cancelled';inv.view={status:'cancelled',chNFSe:CHAVE(inv.numero)}}}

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

const browser=await chromium.launch(launchOptions)
const page=await browser.newPage({viewport:{width:1366,height:900},locale:'pt-BR'})
const problemas=[];page.on('pageerror',e=>problemas.push('erro na tela: '+e.message));page.on('response',r=>{if(r.status()>=500)problemas.push(`${r.status()} ${new URL(r.url()).pathname}`)})
page.on('dialog',d=>d.accept())
let n=0;const shot=async name=>page.screenshot({path:`${OUT}/${String(++n).padStart(2,'0')}-${name}.png`,fullPage:false})
const passo=async(name,fn)=>{try{await fn();console.log('OK',name)}catch(e){console.log('FALHOU',name,'—',e.message.split('\n')[0]);await shot('falha-'+name.replace(/\W+/g,'-'));throw e}}
const dialog=()=>page.getByRole('dialog')
try{
 // Cadastros mínimos: cliente com CNPJ e serviço com código de tributação.
 const cliente=await api('/api/erp/clientes',{method:'POST',body:JSON.stringify({values:{nome:'Cliente Tomador Ltda',documento:'11222333000181',tipo_pessoa:'juridica',email:'cliente@example.invalid'}})})
 const servico=await api('/api/erp/servicos',{method:'POST',body:JSON.stringify({values:{nome:'Consultoria mensal',preco:1500,codigo_tributacao_nacional:'170101'}})})
 console.log('cadastros:',cliente.status,servico.status,cliente.status>=300?JSON.stringify(cliente.data).slice(0,200):'',servico.status>=300?JSON.stringify(servico.data).slice(0,300):'')

 await passo('abrir notas de serviço (simulador)',async()=>{
  await page.goto(base+'/erp/vendas/notas-fiscais');await page.waitForLoadState('networkidle')
  await page.getByText('SIMULAÇÃO - SEM VALIDADE FISCAL').first().waitFor();await shot('lista-simulador')
 })
 await passo('atalho: Ligar emissão real leva à página Fiscal e certificado',async()=>{
  await page.getByRole('link',{name:'Ligar emissão real →'}).click()
  await page.waitForURL(/\/erp\/vendas\/dados-fiscais/);await page.waitForLoadState('networkidle')
  await page.getByText('Faltam 3 passo(s) para emitir notas reais').waitFor();await shot('fiscal-vazio')
  await page.locator('#passo-2').getByText('Salve os dados fiscais para enviar o certificado digital.').waitFor()
 })
 await passo('dados fiscais',async()=>{
  const d=page.locator('#passo-1'),campo=async(rotulo,valor)=>d.getByLabel(rotulo,{exact:true}).fill(valor)
  await campo('CNPJ','11444777000161');await campo('Razão social','Empresa Teste Ltda');await campo('Inscrição municipal','12345')
  await campo('Código IBGE do município','2607901');await campo('Município','Jaboatão dos Guararapes');await campo('UF','PE')
  await campo('Logradouro','Av. B');await campo('Número','1');await campo('Bairro','Centro');await campo('CEP','54000000')
  await page.locator('#passo-4').getByLabel('Alíquota de ISS padrão (%)',{exact:true}).fill('5')
  await d.getByRole('button',{name:'Salvar dados fiscais'}).click()
  await d.getByText('Dados fiscais salvos').waitFor({timeout:15000})
  await page.getByText('Faltam 2 passo(s) para emitir notas reais').waitFor();await shot('fiscal-dados-salvos')
 })
 await passo('dados fiscais: salvar de novo com dados já gravados, sem inscrição municipal',async()=>{
  // O registro carregado traz id, ambiente e provedor; a tela não pode mandá-los (o servidor recusava sem dizer o campo).
  await page.reload();await page.waitForLoadState('networkidle')
  const d=page.locator('#passo-1');await d.getByLabel('Inscrição municipal',{exact:true}).fill('')
  await d.getByRole('button',{name:'Salvar dados fiscais'}).click()
  await d.getByText('Dados fiscais salvos. Eles valem para as próximas notas.').waitFor({timeout:15000})
  await d.getByLabel('Inscrição municipal',{exact:true}).fill('12345');await d.getByRole('button',{name:'Salvar dados fiscais'}).click()
  await d.getByText('Dados fiscais salvos. Eles valem para as próximas notas.').waitFor({timeout:15000})
 })
 const passo3=()=>page.locator('#passo-3')
 await passo('provedor: seção aparece com o simulador',async()=>{
  await passo3().getByText('Provedor de emissão').waitFor();await passo3().getByText('Agora: simulador').waitFor()
  await page.locator('#passo-2').getByText('Certificado digital A1').waitFor()
  await passo3().scrollIntoViewIfNeeded();await shot('dados-fiscais-provedor-simulador')
 })
 await passo('escolher Notaas: chave errada é recusada',async()=>{
  await passo3().getByRole('combobox',{name:'Provedor'}).click();await page.getByRole('option',{name:'Notaas'}).click()
  await passo3().getByText('Nenhuma chave cadastrada').waitFor()
  await passo3().getByLabel('Chave da API do provedor').fill('ntaas_chave_errada_999')
  await passo3().getByRole('button',{name:'Salvar chave'}).click()
  await passo3().getByRole('alert').waitFor();await shot('chave-recusada')
 })
 await passo('salvar chave válida e ligar Notaas em homologação',async()=>{
  await passo3().getByLabel('Chave da API do provedor').fill('ntaas_chave_valida_123')
  await passo3().getByRole('button',{name:'Salvar chave'}).click()
  await passo3().getByText('Chave configurada').waitFor({timeout:15000})
  await passo3().getByRole('button',{name:'Usar este provedor'}).click()
  await passo3().getByText('Agora: Notaas em homologação').waitFor({timeout:15000})
  await page.getByText('Faltam 1 passo(s) para emitir notas reais').waitFor()
  await passo3().scrollIntoViewIfNeeded();await shot('notaas-ligada')
  if(!notaas.endpoints.size)throw new Error('aviso não cadastrado na Notaas')
  await page.goto(base+'/erp/vendas/notas-fiscais')
 })
 await passo('lista mostra emissão real em homologação',async()=>{
  await page.reload();await page.waitForLoadState('networkidle')
  await page.getByText('Emissão real em homologação').waitFor();await shot('lista-homologacao')
 })
 await passo('criar nota',async()=>{
  await page.getByRole('button',{name:/Nova nota/}).first().click()
  const d=dialog();await d.waitFor()
  await shot('nova-nota-aberta')
  await d.getByRole('combobox',{name:'Cliente'}).click();await page.getByRole('option',{name:'Cliente Tomador Ltda'}).click()
  await d.getByRole('combobox',{name:'Adicionar serviço'}).click();await page.getByRole('option',{name:'Consultoria mensal'}).click()
  await d.getByRole('button',{name:'Adicionar',exact:true}).click()
  await shot('nova-nota-preenchida')
  await d.getByRole('button',{name:'Revisar nota'}).click()
  await d.getByRole('button',{name:'Salvar rascunho'}).click()
  await page.getByText('Rascunho salvo').waitFor({timeout:15000})
 })
 await passo('detalhe: validar no provedor',async()=>{
  await dialog().getByRole('button',{name:'Validar no provedor'}).click()
  await dialog().getByText('Pronta para emitir').waitFor({timeout:15000});await shot('validacao')
 })
 await passo('emitir nota',async()=>{
  await dialog().getByRole('button',{name:'Emitir nota'}).click()
  await page.getByRole('dialog').filter({hasText:'Confirmar operação na prefeitura'}).waitFor();await shot('confirmar-emissao')
  await page.getByRole('button',{name:'Confirmar',exact:true}).click()
  await page.getByText(/Nota enviada ao provedor/).waitFor({timeout:15000});await shot('aguardando')
 })
 await passo('consultar: prefeitura autorizou',async()=>{
  issue(1234)
  await dialog().getByRole('button',{name:'Consultar no provedor'}).click()
  await page.getByRole('button',{name:'Confirmar',exact:true}).click()
  await page.getByText(/NFS-e autorizada/).waitFor({timeout:15000})
  await dialog().getByText('1234').first().waitFor();await shot('emitida')
 })
 await passo('PDF e XML oficiais abrem',async()=>{
  const pdf=await api(`/api/erp/notas-servico/${(await api('/api/erp/notas-servico')).data.records[0].id}/pdf`).catch(()=>null)
  const id=(await api('/api/erp/notas-servico')).data.records[0].id
  const r=await fetch(`${base}/api/erp/notas-servico/${id}/pdf`,{headers:{'x-test-identity':'owner-a'}});const x=await fetch(`${base}/api/erp/notas-servico/${id}/xml`,{headers:{'x-test-identity':'owner-a'}})
  console.log('   pdf',r.status,r.headers.get('x-fiscal-mode'),'xml',x.status,(await x.text()).slice(0,60));void pdf
  if(r.status!==200||x.status!==200)throw new Error('arquivos oficiais indisponíveis')
 })
 await passo('cancelar: pedido e confirmação',async()=>{
  await dialog().getByRole('button',{name:'Cancelar nota'}).click()
  const c=page.getByRole('dialog').filter({hasText:'Confirmar operação na prefeitura'})
  await c.getByLabel(/Justificativa/).fill('Serviço não foi prestado ao cliente');await shot('confirmar-cancelamento')
  await c.getByRole('button',{name:'Confirmar',exact:true}).click()
  await page.getByText(/Cancelamento enviado à prefeitura/).waitFor({timeout:15000});await shot('cancelamento-pendente')
  cancelAll()
  await dialog().getByRole('button',{name:'Consultar no provedor'}).click()
  await page.getByRole('button',{name:'Confirmar',exact:true}).click()
  await page.getByText('Cancelamento confirmado.',{exact:true}).waitFor({timeout:15000});await shot('cancelada')
 })
 await passo('celular',async()=>{
  await page.keyboard.press('Escape');await page.setViewportSize({width:390,height:844});await page.reload();await page.waitForLoadState('networkidle')
  await page.getByRole('link',{name:'Configurar notas fiscais'}).click();await page.waitForURL(/secao=notas/);await page.getByRole('link',{name:/Dados fiscais e certificado/}).click();await page.waitForURL(/dados-fiscais/);await page.waitForLoadState('networkidle')
  await passo3().getByText('Provedor de emissão').scrollIntoViewIfNeeded();await shot('celular-provedor')
  const w=await page.evaluate(()=>document.documentElement.scrollWidth);if(w>395)throw new Error('rolagem lateral '+w)
 })
}catch{process.exitCode=1}
console.log(JSON.stringify({problemas,chamadasNotaas:notaas.log}))
if(problemas.length){process.exitCode=1;console.log(serverLog.join('').slice(-2000))}
await browser.close();server.kill('SIGTERM');fake.close()
