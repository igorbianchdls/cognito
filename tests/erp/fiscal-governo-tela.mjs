// Uso: npm run erp:fiscal-governo-tela (precisa do Chromium do Playwright).
// Abre a tela de Notas de serviço de verdade (servidor do ERP em modo de teste, banco em memória) com um governo falso
// local, e faz o caminho: atalho → Configurações › Fiscal e certificado → dados fiscais → certificado → emissão pelo
// governo em homologação → percentual de tributos → nota → conferir → emitir → cancelar. Capturas em .cache/erp-ui/governo/.
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createRequire} from 'node:module'
import {mkdirSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {certificadoDeTeste,governoFalso} from './governo-falso.mjs'

const ROOT=process.cwd(),OUT=process.argv[2]||ROOT+'/.cache/erp-ui/governo'
mkdirSync(OUT,{recursive:true})
const require=createRequire(ROOT+'/package.json')
// Playwright do ambiente ou o playwright-core do projeto (no CI, com o Chromium instalado por ele; ERP_UI_CHROMIUM aponta outro).
let chromium,launchOptions={}
try{({chromium}=require('playwright'))}catch{({chromium}=require('playwright-core'));if(process.env.ERP_UI_CHROMIUM)launchOptions={executablePath:process.env.ERP_UI_CHROMIUM}}

// ---------- governo falso
const gov=await governoFalso({municipio:'2607901',cnpj:'11444777000161'})

// ---------- servidor do ERP em modo de teste com as telas reais
execFileSync(process.execPath,['tests/erp/telas-ui-build.mjs'],{cwd:ROOT,stdio:'inherit'})
const env={...process.env,ERP_NFSE_GOVERNO_URL:gov.url,ERP_FISCAL_CERT_KEY:randomBytes(32).toString('base64')}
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
const certificado=certificadoDeTeste('11444777000161')
const dialog=()=>page.getByRole('dialog')
try{
 // Cadastros mínimos: cliente com CNPJ e serviço com código de tributação.
 const cliente=await api('/api/erp/clientes',{method:'POST',body:JSON.stringify({values:{nome:'Cliente Tomador Ltda',documento:'11222333000181',tipo_pessoa:'juridica',email:'cliente@example.invalid'}})})
 const servico=await api('/api/erp/servicos',{method:'POST',body:JSON.stringify({values:{nome:'Consultoria mensal',preco:1500,codigo_tributacao_nacional:'170101',codigo_nbs:'114011100',ibscbs_cst:'000',ibscbs_classificacao:'000001',ibscbs_indicador_operacao:'050102'}})})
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
  await page.locator('#passo-4').getByLabel('CNPJ ou CPF do contador',{exact:true}).fill('11.222.333/0001-81');await shot('contador')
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
 await passo('emissão: começa no simulador e, sem certificado, não liga',async()=>{
  await passo3().getByText('Agora: simulador').waitFor();await page.locator('#passo-2').getByText('Nenhum certificado enviado').waitFor()
  await passo3().getByRole('button',{name:'Usar esta emissão'}).click()
  await passo3().getByRole('alert').getByText(/certificado digital A1/).waitFor();await shot('sem-certificado')
 })
 await passo('certificado: senha errada é recusada; o certo é guardado',async()=>{
  const d=page.locator('#passo-2'),enviar=async senha=>{await d.getByLabel('Arquivo .pfx').setInputFiles({name:'empresa.pfx',mimeType:'application/x-pkcs12',buffer:certificado});await d.getByLabel('Senha do certificado').fill(senha);await d.getByRole('button',{name:'Enviar certificado'}).click()}
  await enviar('errada');await d.getByRole('alert').waitFor()
  await enviar('segredo');await d.getByText('Certificado salvo').waitFor({timeout:15000});await shot('certificado')
 })
 await passo('ligar o governo em homologação e informar o percentual de tributos',async()=>{
  await passo3().getByRole('button',{name:'Usar esta emissão'}).click()
  await passo3().getByText(/Agora: Governo.* em homologação/).waitFor({timeout:15000})
  await page.getByText('As notas de serviço ainda não podem sair.').waitFor();await page.getByLabel(/Percentual aproximado de tributos/).fill('6,00')
  await page.getByRole('button',{name:'Salvar ajustes da NFS-e'}).click();await page.getByText('Ajustes salvos.').waitFor({timeout:15000})
  await page.getByText('Pronto para emitir notas reais').waitFor();await passo3().scrollIntoViewIfNeeded();await shot('governo-ligado')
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
 await passo('detalhe: conferir antes de emitir',async()=>{
  await dialog().getByRole('button',{name:'Conferir antes de emitir'}).click()
  await dialog().getByText('Pronta para emitir').waitFor({timeout:15000});await shot('validacao')
 })
 await passo('emitir nota: autorizada na hora',async()=>{
  await dialog().getByRole('button',{name:'Emitir nota'}).click()
  await page.getByRole('dialog').filter({hasText:'Confirmar operação no governo'}).waitFor();await shot('confirmar-emissao')
  await page.getByRole('button',{name:'Confirmar',exact:true}).click()
  await page.getByText(/NFS-e autorizada/).waitFor({timeout:15000});await shot('emitida')
  if(gov.posts.length!==1)throw new Error('envios ao governo: '+gov.posts.length)
 })
 await passo('PDF e XML oficiais abrem',async()=>{
  const pdf=await api(`/api/erp/notas-servico/${(await api('/api/erp/notas-servico')).data.records[0].id}/pdf`).catch(()=>null)
  const id=(await api('/api/erp/notas-servico')).data.records[0].id
  const r=await fetch(`${base}/api/erp/notas-servico/${id}/pdf`,{headers:{'x-test-identity':'owner-a'}});const x=await fetch(`${base}/api/erp/notas-servico/${id}/xml`,{headers:{'x-test-identity':'owner-a'}})
  console.log('   pdf',r.status,r.headers.get('x-fiscal-mode'),'xml',x.status,(await x.text()).slice(0,60));void pdf
  if(r.status!==200||x.status!==200)throw new Error('arquivos oficiais indisponíveis')
 })
 await passo('cancelar: confirmado na hora',async()=>{
  await dialog().getByRole('button',{name:'Cancelar nota'}).click()
  const c=page.getByRole('dialog').filter({hasText:'Confirmar operação no governo'})
  await c.getByLabel(/Justificativa/).fill('Serviço não foi prestado ao cliente');await shot('confirmar-cancelamento')
  await c.getByRole('button',{name:'Confirmar',exact:true}).click()
  await page.getByText('Cancelamento confirmado.',{exact:true}).waitFor({timeout:15000});await shot('cancelada')
 })
 await passo('celular',async()=>{
  await page.keyboard.press('Escape');await page.setViewportSize({width:390,height:844});await page.reload();await page.waitForLoadState('networkidle')
  await page.getByRole('button',{name:'Mais ações'}).click();await page.getByRole('menuitem',{name:'Configurar notas fiscais'}).click();await page.waitForURL(/secao=notas/);await page.getByRole('link',{name:/Dados fiscais e certificado/}).click();await page.waitForURL(/dados-fiscais/);await page.waitForLoadState('networkidle')
  await passo3().getByText('Como as notas saem').scrollIntoViewIfNeeded();await shot('celular-provedor')
  const w=await page.evaluate(()=>document.documentElement.scrollWidth);if(w>395)throw new Error('rolagem lateral '+w)
 })
}catch{process.exitCode=1}
console.log(JSON.stringify({problemas,enviosAoGoverno:gov.posts.length}))
if(problemas.length){process.exitCode=1;console.log(serverLog.join('').slice(-2000))}
await browser.close();server.kill('SIGTERM');await gov.fechar()
