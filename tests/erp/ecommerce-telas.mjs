// Uso: npm run erp:ecommerce-telas (precisa do Chromium do Playwright).
// As telas do Ecommerce (Lojas, Anúncios, Pedidos, Expedição e Repasses) com o servidor do ERP em modo de teste e banco em
// memória. As lojas estão pausadas: nada é chamado fora. Capturas em .cache/erp-ui/ecommerce/.
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createRequire} from 'node:module'
import {mkdirSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

const ROOT=process.cwd(),OUT=process.argv[2]||ROOT+'/.cache/erp-ui/ecommerce'
mkdirSync(OUT,{recursive:true})
const require=createRequire(ROOT+'/package.json')
let chromium,launchOptions={}
try{({chromium}=require('playwright'))}catch{({chromium}=require('playwright-core'));if(process.env.ERP_UI_CHROMIUM)launchOptions={executablePath:process.env.ERP_UI_CHROMIUM}}
const hoje=new Date(Date.now()-3*3600e3).toISOString().slice(0,10)

execFileSync(process.execPath,['tests/erp/telas-ui-build.mjs'],{cwd:ROOT,stdio:'inherit'})
// Duas lojas pausadas (nada é chamado fora) com pedidos parados: a própria tela os transforma em venda.
const pedido=(canal,externo,numero,comprador,total,frete,sku,titulo,extra={})=>({externo_id:externo,numero,situacao:'pago',pedido_em:new Date().toISOString(),total,frete,desconto:0,
 comprador:{nome:comprador,documento:null,email:`${externo}@exemplo.test`,telefone:null},entrega:{destinatario:comprador,logradouro:'Rua das Flores',numero:'10',bairro:'Centro',cidade:'Recife',uf:'PE',cep:'50010000'},
 itens:[{externo_id:'SEM',variacao_id:'',sku,titulo,quantidade:1,valor_unitario:total-frete,desconto:0}],envio:{pelo_canal:canal===2,estoque_do_canal:false,rastreio:null,link:null},dados:{},...extra})
const sqlPedido=(id,canal,p,erro,aviso)=>`(${id},1,${canal},'${p.externo_id}','${p.numero}','pago','novo','${p.comprador.nome}',${p.total},now(),'${JSON.stringify(p)}'::jsonb,${erro?`'${erro}'`:'NULL'},${aviso?`'${aviso}'`:'NULL'},now()+interval '1 day')`
const DADOS=OUT+'/dados.sql'
writeFileSync(DADOS,`INSERT INTO erp.produtos(id,empresa_id,nome,sku,unidade_medida,preco_venda,custo,ativo,controla_estoque) VALUES(901,1,'Camiseta lisa','LOJA-1','UN',50,20,true,false),(902,1,'Boné','BONE','UN',40,10,true,true);
INSERT INTO erp.canais_venda(id,empresa_id,plataforma,nome,conta_externa,situacao,erro) VALUES(1,1,'nuvemshop','Loja da Ana','123','pausado',NULL),(2,1,'mercado_livre','ANASTORE','5005','pausado',NULL),(3,1,'shopee','Ana na Shopee','321','reconectar','A Shopee recusou o acesso. Conecte a loja de novo.');
INSERT INTO erp.canais_anuncios(empresa_id,canal_id,externo_id,variacao_id,titulo,sku,situacao,produto_id) VALUES(1,1,'7','71','Camiseta - Azul','LOJA-1','ativo',901),(1,2,'MLB1','','Camiseta lisa unissex','LOJA-1','ativo',901),(1,2,'MLB2','','Boné aba reta','OUTRO','ativo',NULL);
INSERT INTO erp.canais_pedidos(id,empresa_id,canal_id,externo_id,numero,situacao_canal,situacao,comprador,total,pedido_em,dados,erro,aviso,proxima_tentativa_em) VALUES
 ${[sqlPedido(1,1,pedido(1,'a1','1001','Ana Souza',60,10,'LOJA-1','Camiseta'),null,null),sqlPedido(2,2,pedido(2,'b2','2000009','Beto Lima',140,20,'LOJA-1','Camiseta'),'Ligue o item "Camiseta" (SKU LOJA-1) a um produto, em Anúncios.','Faltam R$ 5,00 de nota complementar.'),
  sqlPedido(3,2,pedido(2,'b3','2000010','Caio Reis',50,0,'NAO-HA','Chaveiro'),null,null)].join(',\n ')};
INSERT INTO erp.canais_repasses(empresa_id,pedido_id,bruto,comissao,frete,outros,liberado_em) VALUES(1,2,140,18,22,0,current_date+7);
SELECT setval(pg_get_serial_sequence('erp.produtos','id'),1000);`)
const env={...process.env,INBOX_CREDENTIAL_KEY:Buffer.alloc(32,7).toString('base64')}
for(const k of ['PGHOST','INBOX_TEST_DB_URL','WORKSPACE_TEST_DB_URL','NODE_USE_ENV_PROXY'])delete env[k]
const server=spawn(process.execPath,['tests/erp/api-http-smoke.mjs','--serve-ui','--dados',DADOS],{cwd:ROOT,env,stdio:['ignore','pipe','pipe']})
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
 const menu=texto=>page.getByRole('menuitem',{name:texto})
 const acao=async(l,texto)=>{await linha(l).getByRole('button').last().click();await menu(texto).click()}
 await passo('lojas: as três ligadas, quem falta configurar no servidor e o ajuste de uma loja',async()=>{
  await abrir('/erp/ecommerce/lojas','Lojas');await page.getByText('Loja da Ana').first().waitFor({timeout:15000});await page.getByText('Conecte a loja de novo').first().waitFor();await shot('lojas')
  if(await page.getByRole('button',{name:'Conectar Amazon'}).isEnabled())throw new Error('Amazon sem as chaves no servidor não pode conectar')
  await page.getByRole('button',{name:'Ações',exact:true}).first().click();await menu('Configurar').click()
  await dialog().getByLabel('Reserva de segurança (unidades)').fill('2');await shot('loja-configurar');await dialog().getByRole('button',{name:'Salvar'}).click();await dialog().waitFor({state:'hidden',timeout:15000})
  const r=ok(await api('/api/erp/ecommerce/canais'),'lojas');if(r.records.some(l=>JSON.stringify(l).includes('segredo')))throw new Error('credencial na resposta')
  if(!r.records.some(l=>l.configuracao.estoque_seguranca===2))throw new Error('a reserva não foi salva')
 })
 await passo('lojas: a que pede endereço e chaves abre a janela, e a recusa aparece nela',async()=>{
  await abrir('/erp/ecommerce/lojas','Lojas');if(await page.getByRole('button',{name:'Conectar Shopify'}).isEnabled())throw new Error('Shopify sem as chaves no servidor não pode conectar')
  await page.getByRole('button',{name:'Conectar VTEX'}).click();await dialog().getByLabel('Nome da conta').waitFor();await shot('conectar-vtex');await dialog().getByRole('button',{name:'Cancelar'}).click();await dialog().waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Conectar WooCommerce'}).click();const botao=dialog().getByRole('button',{name:'Conectar'});if(await botao.isEnabled())throw new Error('não pode conectar sem as chaves')
  // Endereço interno: o servidor recusa antes de chamar qualquer site.
  await dialog().getByLabel('Endereço da loja').fill('https://192.168.0.1');await dialog().getByLabel('Chave do cliente (consumer key)').fill('ck_1');await dialog().getByLabel('Segredo do cliente (consumer secret)').fill('cs_1');await botao.click()
  await dialog().getByText(/endereço público da loja/).waitFor({timeout:15000});await shot('conectar-woocommerce');await dialog().getByRole('button',{name:'Cancelar'}).click();await dialog().waitFor({state:'hidden'})
 })
 await passo('anúncios: um sem produto é ligado pela tela',async()=>{
  await abrir('/erp/ecommerce/anuncios','Anúncios');await linha('Boné aba reta').getByText('Sem produto').waitFor({timeout:15000});await shot('anuncios')
  await acao('Boné aba reta','Ligar a um produto');await dialog().getByLabel('Pesquisar Produto do ERP').fill('Bon')
  const opcao=dialog().locator('option',{hasText:'Boné'});await opcao.waitFor({state:'attached',timeout:15000});await dialog().getByLabel('Produto do ERP',{exact:true}).selectOption(await opcao.getAttribute('value'))
  await dialog().getByRole('button',{name:'Salvar'}).click();await linha('Boné aba reta').getByText('BONE').waitFor({timeout:15000})
 })
 await passo('pedidos: motivo do que parou, virar venda, conferir o aviso e ignorar',async()=>{
  await abrir('/erp/ecommerce/pedidos-loja','Pedidos das lojas');await linha('2000009').getByText(/Ligue o item/).waitFor({timeout:15000});await shot('pedidos')
  await acao('2000009','Tentar de novo');await linha('2000009').getByRole('link',{name:/Venda/}).waitFor({timeout:20000});await acao('1001','Atualizar');await linha('1001').getByRole('link',{name:/Venda/}).waitFor({timeout:20000})
  await acao('2000009','Já conferi');await linha('2000009').getByText(/nota complementar/).waitFor({state:'detached',timeout:15000})
  await acao('2000010','Ignorar');await page.getByRole('button',{name:'Ignorar'}).click();await linha('2000010').getByText('Ignorado').first().waitFor({timeout:15000});await shot('pedidos-importados')
  await linha('1001').getByRole('link',{name:/Venda/}).click();await dialog().getByText('Ana Souza').first().waitFor({timeout:20000});await shot('venda-do-pedido')
 })
 await passo('expedição: separar e despachar com rastreio',async()=>{
  await abrir('/erp/ecommerce/expedicao','Expedição');await linha('Ana Souza').getByText(/Rua das Flores/).waitFor({timeout:15000});await linha('Beto Lima').getByText('Transporte da loja').waitFor();await shot('expedicao')
  await acao('Ana Souza','Despachar');await dialog().getByLabel('Código de rastreio').fill('BR123');await dialog().getByRole('button',{name:'Despachar'}).click();await dialog().waitFor({state:'hidden',timeout:20000})
  const r=ok(await api('/api/erp/ecommerce/expedicao?situacao=despachado'),'expedição');if(r.records[0]?.codigo_rastreio!=='BR123')throw new Error('rastreio não salvo')
 })
 await passo('repasses: recebe pelo líquido',async()=>{
  await abrir('/erp/ecommerce/repasses','Repasses');await page.getByLabel('Selecionar pedido 2000009').check({timeout:15000});await shot('repasses');await page.getByRole('button',{name:'Receber',exact:true}).click()
  await dialog().getByLabel('Conta que recebeu').selectOption({index:1});await shot('repasse-receber');await dialog().getByRole('button',{name:'Receber',exact:true}).click();await dialog().waitFor({state:'hidden',timeout:20000})
  const r=ok(await api('/api/erp/ecommerce/repasses?situacao=recebido'),'repasses');if(r.records.length!==1||r.records[0].liquido!==100)throw new Error('recebido errado: '+JSON.stringify(r).slice(0,300))
 })
 await passo('produto: gerar variações pela ficha',async()=>{
  await page.goto(base+'/erp/cadastros/produtos');await page.waitForLoadState('networkidle');await linha('Boné').waitFor({timeout:20000})
  await acao('Boné',/Editar/);await page.getByText('A primeira é a capa').scrollIntoViewIfNeeded({timeout:20000});await page.getByRole('button',{name:/^Variações/}).click()
  await page.getByLabel('Opções de Cor').fill('Azul, Preto');await page.getByLabel('Opções de Tamanho').fill('P, M');await page.getByText('4 combinação(ões)').waitFor();await page.getByRole('button',{name:'Gerar variações'}).click()
  await page.getByText('Azul / P').waitFor({timeout:20000});await page.getByText('BONE-PRETO-M').waitFor();await shot('produto-variacoes')
 })
 await passo('celular: as telas cabem',async()=>{
  await page.setViewportSize({width:390,height:844})
  for(const [u,t] of [['pedidos-loja','Pedidos das lojas'],['expedicao','Expedição'],['anuncios','Anúncios'],['repasses','Repasses'],['lojas','Lojas']]){await abrir('/erp/ecommerce/'+u,t);await page.waitForTimeout(300)
   const sobra=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);await shot('celular-'+u);if(sobra>1)throw new Error(`${t}: ${sobra}px para fora`)}
 })

}catch(e){console.log('ERRO',e.message.split('\n')[0]);process.exitCode=1}
console.log(JSON.stringify({passos:passos.length,problemas}))
if(problemas.length){process.exitCode=1;console.log(serverLog.join('').slice(-2000))}
await browser.close();server.kill('SIGTERM')
