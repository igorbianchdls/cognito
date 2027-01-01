// Uso: npm run erp:operacoes-telas (precisa do Chromium do Playwright).
// Abre as telas novas de operação de verdade (servidor do ERP em modo de teste, banco em memória): Aprovações,
// Fluxo de caixa projetado, Lembretes de cobrança, Cartão de crédito, Sugestão de compra, Análise de
// estoque, Lotes, Números de série (o Painel do vendedor foi para o CRM). Capturas em .cache/erp-ui/operacoes/.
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
 // Dados pela API: cartão com uma compra, venda confirmada (entrega) e conta a receber vencida (lembrete).
 const card=ok(await api('/api/erp/cartoes-corporativos',{method:'POST',body:JSON.stringify({nome:'Visa Teste',final:'4321',emissor_id:101,dia_fechamento:28,dia_vencimento:10})}),'cartão')
 // Dia 1º, e não hoje: depois do dia 28 a compra cairia na fatura do mês seguinte.
 ok(await api('/api/erp/cartoes-corporativos/lancamentos',{method:'POST',body:JSON.stringify({cartao_id:Number(card.id),data:hoje.slice(0,8)+'01',descricao:'Hotel do teste',valor:450,parcelas:1})}),'lançamento')
 const venda=ok(await api('/api/erp/vendas',{method:'POST',headers:{'Idempotency-Key':randomUUID()},body:JSON.stringify({values:{cliente_id:101,data_venda:hoje,data_vencimento:hoje,categoria_id:102,conta_financeira_id:101,
  itens:[{tipo:'produto',item_id:101,quantidade:1,valor_unitario:20}]}})}),'venda').record
 ok(await api(`/api/erp/vendas/${venda.id}/confirmar`,{method:'POST',body:JSON.stringify({values:{expectedVersion:Number(venda.versao)}})}),'confirmar venda')

 await passo('compra recebida em parte: devolve uma quantidade pelo diálogo e cancela o que falta',async()=>{
  const compra=ok(await api('/api/erp/compras',{method:'POST',headers:{'Idempotency-Key':randomUUID()},body:JSON.stringify({values:{fornecedor_id:101,data_compra:hoje,data_vencimento:hoje,categoria_id:101,conta_financeira_id:101,local_estoque_id:101,tipo_movimento:'compra',
   itens:[{produto_id:101,quantidade:10,valor_unitario:5}]}})}),'compra').record
  ok(await api(`/api/erp/compras/${compra.id}/confirmar`,{method:'POST',body:JSON.stringify({values:{}})}),'confirmar compra')
  const itens=ok(await api(`/api/erp/compras/${compra.id}`),'compra').items
  ok(await api(`/api/erp/compras/${compra.id}/receber`,{method:'POST',headers:{'Idempotency-Key':randomUUID()},body:JSON.stringify({items:[{item_id:Number(itens[0].id),quantidade:6,local_estoque_id:101}]})}),'receber')
  const acao=async nome=>{await linha(String(compra.numero)).getByRole('button',{name:/Ações/}).click();await page.getByRole('menuitem',{name:nome}).click()}
  const ler=async()=>{const c=ok(await api(`/api/erp/compras/${compra.id}`),'compra').purchase;return `${c.status} ${Number(c.total)}`}
  await abrir('/erp/compras/pedidos-compra','Compras');await acao('Devolver ao fornecedor')
  const campo=dialog().getByRole('spinbutton');if(await campo.inputValue()!=='6')throw new Error('o diálogo deve começar com o que chegou')
  await campo.fill('7');await dialog().getByLabel('Motivo').fill('Com defeito');if(await dialog().getByRole('button',{name:/Registrar devolução/}).isEnabled())throw new Error('aceitou mais do que chegou')
  await campo.fill('2');await shot('compra-devolver-parte');await dialog().getByRole('button',{name:'Registrar devolução'}).click();await dialog().waitFor({state:'detached'})
  await linha(String(compra.numero)).getByText('Devolvida em parte').waitFor();if(await ler()!=='parcialmente_recebida 40')throw new Error(await ler())
  await acao('Cancelar o que falta receber');await shot('compra-cancelar-restante');await page.getByRole('button',{name:'Cancelar o que falta',exact:true}).click()
  await page.waitForFunction(async id=>(await(await fetch('/api/erp/compras/'+id)).json()).purchase?.status==='recebida',String(compra.id));if(await ler()!=='recebida 20')throw new Error(await ler())
 })
 await passo('venda entregue em parte: cancela o que falta entregar pela lista',async()=>{
  const v=ok(await api('/api/erp/vendas',{method:'POST',headers:{'Idempotency-Key':randomUUID()},body:JSON.stringify({values:{cliente_id:101,data_venda:hoje,data_vencimento:hoje,categoria_id:102,conta_financeira_id:101,itens:[{tipo:'produto',item_id:101,quantidade:3,valor_unitario:20}]}})}),'venda').record
  ok(await api(`/api/erp/vendas/${v.id}/confirmar`,{method:'POST',body:JSON.stringify({values:{expectedVersion:Number(v.versao),entregarDepois:true}})}),'confirmar')
  const item=ok(await api(`/api/erp/vendas/${v.id}`),'venda').items[0]
  ok(await api(`/api/erp/vendas/${v.id}/atender-parcial`,{method:'POST',headers:{'Idempotency-Key':randomUUID()},body:JSON.stringify({items:[{item_id:Number(item.id),quantidade:1}]})}),'entregar parte')
  await abrir('/erp/vendas/pedidos','Vendas');await linha(String(v.numero)).getByRole('button',{name:/Ações/}).click();await page.getByRole('menuitem',{name:'Cancelar o que falta entregar'}).click()
  await shot('venda-cancelar-restante');await page.getByRole('button',{name:'Cancelar o que falta',exact:true}).click()
  await page.waitForFunction(async id=>(await(await fetch('/api/erp/vendas/'+id)).json()).sale?.atendimento_status==='atendido',String(v.id))
  const s=ok(await api(`/api/erp/vendas/${v.id}`),'venda').sale;if(Number(s.total)!==20)throw new Error('total '+s.total)
 })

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
  await page.getByRole('button',{name:'Lançamentos'}).click();await page.getByRole('row').nth(1).waitFor({timeout:15000})
 })
 await passo('cartões: cartão, compra lançada e fechamento da fatura',async()=>{
  // O cartão é uma conta financeira do tipo cartão: a fatura abre pela linha dele em Contas bancárias.
  await page.goto(base+'/erp/financeiro/contas-financeiras');await page.waitForLoadState('networkidle')
  const contaCartao=linha('Visa Teste');await contaCartao.waitFor({timeout:20000})
  await contaCartao.getByRole('button',{name:/Ações/}).click();await page.getByRole('menuitem',{name:'Abrir fatura do cartão'}).click()
  await page.waitForURL(/cartoes-corporativos\?conta=/);await page.getByRole('heading',{name:/Cartão de crédito · Visa Teste/}).first().waitFor({timeout:20000})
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
 await passo('lembretes: fila e configuração ligada',async()=>{
  await abrir('/erp/financeiro/lembretes-cobranca','Lembretes de cobrança');await shot('lembretes')
  await page.getByRole('button',{name:'Configurar lembretes'}).click()
  await dialog().getByLabel('Enviar lembretes automaticamente todo dia').check();await dialog().getByRole('button',{name:'Salvar'}).click()
  await page.getByText(/^Ligado:/).waitFor({timeout:15000})
 })
 for(const [path,titulo,nome] of [['/erp/compras/sugestao-compra','Sugestão de compra','sugestao'],
  ['/erp/estoque/analise-estoque','Curva ABC e giro','analise'],['/erp/estoque/lotes','Lotes e validade','lotes'],['/erp/estoque/numeros-serie','Números de série','series']]){
  await passo(`${nome}: tela abre sem erro`,async()=>{await abrir(path,titulo);await page.waitForTimeout(300);await shot(nome)})
 }
}catch(e){console.log('ERRO',e.message.split('\n')[0]);process.exitCode=1}
console.log(JSON.stringify({passos:passos.length,problemas}))
if(problemas.length){process.exitCode=1;console.log(serverLog.join('').slice(-2000))}
await browser.close();server.kill('SIGTERM')
