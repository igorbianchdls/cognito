// Uso: npm run erp:operacoes-telas (precisa do Chromium do Playwright).
// Abre as telas novas de operação de verdade (servidor do ERP em modo de teste, banco em memória): Aprovações,
// Fluxo de caixa projetado, Lembretes de cobrança, Fatura do cartão de crédito, Empréstimos, Sugestão de compra, Análise de
// estoque, Lotes, Números de série, Separação e entrega (o Painel do vendedor foi para o CRM). Capturas em .cache/erp-ui/operacoes/.
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createRequire} from 'node:module'
import {mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

const ROOT=process.cwd(),OUT=process.argv[2]||ROOT+'/.cache/erp-ui/operacoes'
mkdirSync(OUT,{recursive:true})
const require=createRequire(ROOT+'/package.json')
let chromium,launchOptions={}
try{({chromium}=require('playwright'))}catch{({chromium}=require('playwright-core'));if(process.env.ERP_UI_CHROMIUM)launchOptions={executablePath:process.env.ERP_UI_CHROMIUM}}
const hoje=new Date(Date.now()-3*3600e3).toISOString().slice(0,10)

execFileSync(process.execPath,['tests/erp/telas-ui-build.mjs'],{cwd:ROOT,stdio:'inherit'})
const env={...process.env}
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
const abrir=async(path,titulo)=>{await page.goto(base+path);await page.waitForLoadState('networkidle');await page.getByRole('heading',{name:titulo}).first().waitFor({timeout:20000})}
try{
 // Dados pela API: cartão com uma compra, empréstimo, venda confirmada (entrega) e conta a receber vencida (lembrete).
 const card=ok(await api('/api/erp/cartoes-corporativos',{method:'POST',body:JSON.stringify({nome:'Visa Teste',final:'4321',emissor_id:101,dia_fechamento:28,dia_vencimento:10})}),'cartão')
 ok(await api('/api/erp/cartoes-corporativos/lancamentos',{method:'POST',body:JSON.stringify({cartao_id:Number(card.id),data:hoje,descricao:'Hotel do teste',valor:450,parcelas:1})}),'lançamento')
 ok(await api('/api/erp/emprestimos',{method:'POST',body:JSON.stringify({chave_operacao:randomUUID(),descricao:'Capital de giro teste',credor_id:101,valor_principal:12000,taxa_mensal:1.2,parcelas:12,sistema:'price',data_contratacao:hoje,primeiro_vencimento:hoje.slice(0,8)+'28'})}),'empréstimo')
 const venda=ok(await api('/api/erp/vendas',{method:'POST',headers:{'Idempotency-Key':randomUUID()},body:JSON.stringify({values:{cliente_id:101,data_venda:hoje,data_vencimento:hoje,categoria_id:102,conta_financeira_id:101,
  itens:[{tipo:'produto',item_id:101,quantidade:1,valor_unitario:20}]}})}),'venda').record
 ok(await api(`/api/erp/vendas/${venda.id}/confirmar`,{method:'POST',body:JSON.stringify({values:{expectedVersion:Number(venda.versao)}})}),'confirmar venda')

 await passo('aprovações: tela abre e os limites são salvos pelo diálogo',async()=>{
  await abrir('/erp/financeiro/aprovacoes','Aprovações');await shot('aprovacoes')
  await page.getByRole('button',{name:'Limites de aprovação'}).click()
  await dialog().getByLabel('Pagamentos a partir de (R$)').fill('50000');await dialog().getByRole('button',{name:'Salvar limites'}).click()
  await page.getByText(/Pagamentos a partir de R\$\s?50\.000,00/).waitFor({timeout:15000})
 })
 await passo('fluxo projetado: saldo, gráfico e cenário pessimista',async()=>{
  await abrir('/erp/financeiro/fluxo-projetado','Fluxo de caixa projetado')
  await page.getByText('Saldo hoje').waitFor();await page.getByLabel('Saldo projetado por dia').waitFor({timeout:15000});await shot('fluxo')
  await page.getByRole('combobox',{name:'Cenário'}).click();await page.getByRole('option',{name:'Pessimista'}).click()
  await page.getByLabel('Inadimplência (%)').and(page.locator('input')).first().waitFor()
  if(await page.getByLabel('Inadimplência (%)').inputValue()!=='8')throw new Error('cenário pessimista não aplicou 8%')
  await page.getByRole('button',{name:'Lançamentos'}).click();await linha('Capital de giro teste').waitFor({timeout:15000})
 })
 await passo('cartões: cartão, compra lançada e fechamento da fatura',async()=>{
  await abrir('/erp/financeiro/cartoes-corporativos','Fatura do cartão de crédito')
  await linha('Hotel do teste').waitFor({timeout:15000});await shot('cartoes')
  await page.getByRole('button',{name:'Fechar fatura'}).click()
  await dialog().getByText(/impedem o fechamento|categoria/).first().waitFor()
  await page.keyboard.press('Escape')
  // Importar a fatura do banco: o OFX mostra o que entra antes de gravar e deixa o pagamento da fatura de fora.
  await page.getByRole('button',{name:'Importar fatura (OFX/CSV)'}).click()
  const ofx='<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261201<TRNAMT>-42.90<FITID>t1<MEMO>PADARIA DO TESTE</STMTTRN><STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>500.00<FITID>t2<MEMO>PAGAMENTO FATURA</STMTTRN></BANKTRANLIST></OFX>'
  await dialog().getByLabel('Arquivo da fatura').setInputFiles({name:'fatura.ofx',mimeType:'application/x-ofx',buffer:Buffer.from(ofx)})
  await dialog().getByRole('button',{name:'Ver o que entra'}).click()
  await dialog().getByText(/1 ignorado/).waitFor({timeout:10000});await dialog().getByText(/PADARIA DO TESTE/).waitFor();await shot('cartao-importar')
  await dialog().getByRole('button',{name:/Importar 1 lançamento/}).click()
  await linha('PADARIA DO TESTE').waitFor({timeout:15000})
 })
 await passo('empréstimos: contrato listado com saldo devedor e cronograma',async()=>{
  await abrir('/erp/financeiro/emprestimos','Empréstimos e financiamentos')
  await linha('Capital de giro teste').click();await page.getByText('Saldo depois').waitFor({timeout:10000});await shot('emprestimos')
  await page.getByRole('button',{name:'Novo empréstimo'}).click()
  await dialog().getByLabel('Valor contratado (R$)').fill('10000');await dialog().getByLabel('Juros ao mês (%)').fill('2');await dialog().getByLabel('Número de parcelas').fill('10')
  await dialog().getByText('Total de juros:').waitFor({timeout:10000});await shot('emprestimo-simulacao')
  await page.keyboard.press('Escape')
 })
 await passo('lembretes: fila e configuração ligada',async()=>{
  await abrir('/erp/financeiro/lembretes-cobranca','Lembretes de cobrança');await shot('lembretes')
  await page.getByRole('button',{name:'Configurar lembretes'}).click()
  await dialog().getByLabel('Enviar lembretes automaticamente todo dia').check();await dialog().getByRole('button',{name:'Salvar'}).click()
  await page.getByText(/^Ligado:/).waitFor({timeout:15000})
 })
 await passo('entregas: venda a separar, separada e despachada com rastreio',async()=>{
  await abrir('/erp/vendas/entregas','Separação e entrega')
  await linha(venda.numero).waitFor({timeout:15000});await shot('entregas')
  await linha(venda.numero).getByRole('button',{name:'Ações'}).click();await page.getByRole('menuitem',{name:'Marcar como separado'}).click()
  await linha(venda.numero).getByText('Separado').waitFor({timeout:10000})
  await linha(venda.numero).getByRole('button',{name:'Ações'}).click();await page.getByRole('menuitem',{name:'Despachar'}).click()
  await dialog().getByLabel('Código de rastreio').fill('BR123TESTE');await dialog().getByRole('button',{name:'Despachar'}).click()
  await linha(venda.numero).getByText('BR123TESTE').waitFor({timeout:10000})
 })
 for(const [path,titulo,nome] of [['/erp/compras/sugestao-compra','Sugestão de compra','sugestao'],
  ['/erp/estoque/analise-estoque','Curva ABC e giro','analise'],['/erp/estoque/lotes','Lotes e validade','lotes'],['/erp/estoque/numeros-serie','Números de série','series']]){
  await passo(`${nome}: tela abre sem erro`,async()=>{await abrir(path,titulo);await page.waitForTimeout(300);await shot(nome)})
 }
}catch(e){console.log('ERRO',e.message.split('\n')[0]);process.exitCode=1}
console.log(JSON.stringify({passos:passos.length,problemas}))
if(problemas.length){process.exitCode=1;console.log(serverLog.join('').slice(-2000))}
await browser.close();server.kill('SIGTERM')
