// Uso: npm run erp:pdv-telas (precisa do Chromium do Playwright).
// O PDV pelo navegador, com o servidor do ERP em modo de teste e banco em memória: o supervisor ativa e cadastra o caixa,
// o operador vende, pede autorização, faz sangria, devolve e fecha. Capturas em .cache/erp-ui/pdv/.
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createRequire} from 'node:module'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'

const ROOT=process.cwd(),OUT=process.argv[2]||ROOT+'/.cache/erp-ui/pdv'
mkdirSync(OUT,{recursive:true})
const require=createRequire(ROOT+'/package.json')
let chromium,launchOptions={}
try{({chromium}=require('playwright'))}catch{({chromium}=require('playwright-core'));if(process.env.ERP_UI_CHROMIUM)launchOptions={executablePath:process.env.ERP_UI_CHROMIUM}}

execFileSync(process.execPath,['tests/erp/telas-ui-build.mjs'],{cwd:ROOT,stdio:'inherit'})
const DADOS=OUT+'/dados.sql'
writeFileSync(DADOS,readFileSync('supabase/migrations/20270102110000_erp_pdv_permissoes.sql','utf8')+`INSERT INTO shared.usuarios_empresas(empresa_id,usuario_id,role,status,perfil_acesso_id,desconto_maximo_percentual) VALUES(1,10,'member','active','caixa',10);
INSERT INTO erp.configuracoes_empresa(empresa_id,pdv_liberado) VALUES(1,true) ON CONFLICT(empresa_id) DO UPDATE SET pdv_liberado=true;
INSERT INTO erp.entidades(id,empresa_id,nome,eh_vendedor,ativo) VALUES(950,1,'Vera Vendedora',true,true);
INSERT INTO erp.contas_financeiras(id,empresa_id,nome,tipo,saldo_inicial,ativo) VALUES(951,1,'Banco da loja','banco',0,true);
INSERT INTO erp.categorias(id,empresa_id,nome,tipo,ativo) VALUES(952,1,'Devoluções a clientes','despesa',true);
INSERT INTO erp.produtos(id,empresa_id,nome,sku,codigo_barras,unidade_medida,preco_venda,custo,ativo,controla_estoque) VALUES(901,1,'Camiseta lisa','CAM-1','7891000315507','UN',50,20,true,false),(902,1,'Caneca branca','CAN-1',NULL,'UN',30,10,true,false),(903,1,'Caneca preta','CAN-2',NULL,'UN',35,10,true,false);
SELECT setval(pg_get_serial_sequence('erp.produtos','id'),1000),setval(pg_get_serial_sequence('erp.entidades','id'),1000),setval(pg_get_serial_sequence('erp.contas_financeiras','id'),1000),setval(pg_get_serial_sequence('erp.categorias','id'),1000);`)
const env={...process.env}
for(const k of ['PGHOST','INBOX_TEST_DB_URL','WORKSPACE_TEST_DB_URL','NODE_USE_ENV_PROXY'])delete env[k]
const server=spawn(process.execPath,['tests/erp/api-http-smoke.mjs','--serve-ui','--dados',DADOS],{cwd:ROOT,env,stdio:['ignore','pipe','pipe']})
const serverLog=[];server.stderr.on('data',d=>serverLog.push(String(d)))
const base=await new Promise((done,fail)=>{const t=setTimeout(()=>fail(new Error('servidor não subiu')),180000)
 createInterface({input:server.stdout}).on('line',line=>{try{const d=JSON.parse(line);if(d.uiFixture){clearTimeout(t);done(d.uiFixture)}}catch{serverLog.push(line)}})
 server.once('exit',c=>fail(new Error('servidor saiu '+c+' '+serverLog.join('').slice(-1500))))})

const browser=await chromium.launch(launchOptions),problemas=[]
const abrirComo=async identidade=>{const c=await browser.newContext({viewport:{width:1366,height:800},locale:'pt-BR'});await c.addCookies([{name:'identidade',value:identidade,url:base}]);const p=await c.newPage()
 // A impressão de verdade abriria a janela do sistema: conta quantas vezes a tela pediu.
 await p.addInitScript(()=>{window.__impressoes=0;const nativo=document.body?.appendChild;new MutationObserver(l=>l.forEach(m=>m.addedNodes.forEach(n=>{if(n.tagName==='IFRAME'){window.__impressoes++;n.onload=null}}))).observe(document,{childList:true,subtree:true});void nativo})
 p.on('pageerror',e=>problemas.push(`${identidade}: erro na tela: ${e.message}`));p.on('response',r=>{if(r.status()>=500)problemas.push(`${r.status()} ${new URL(r.url()).pathname}`)});return p}
const dono=await abrirComo('owner-a'),page=await abrirComo('caixa')
let n=0;const shot=async(name,p=page)=>p.screenshot({path:`${OUT}/${String(++n).padStart(2,'0')}-${name}.png`})
const passos=[],passo=async(name,fn)=>{try{await fn();passos.push(name);console.log('OK',name)}catch(e){console.log('FALHOU',name,'—',e.message.split('\n').slice(0,3).join(' '));await shot('falha-operador');await shot('falha-supervisor',dono);throw e}}
const dialogo=(p=page)=>p.getByRole('dialog'),busca=()=>page.getByLabel('Produto: código de barras, código ou nome')
const lancar=async texto=>{await busca().fill(texto);await busca().press('Enter')}
const total=async valor=>page.getByLabel('Total da venda').getByText(valor).waitFor({timeout:10000})
const novaVenda=async()=>{await page.getByRole('button',{name:/Nova venda/}).click();await page.getByText('Caixa livre').waitFor()}
try{
 await passo('supervisor ativa o PDV e cadastra o caixa',async()=>{
  await dono.goto(base+'/erp/pdv/caixas');const ativar=dono.getByRole('region',{name:'Ativar a frente de caixa'});await ativar.waitFor({timeout:20000});await shot('ativacao',dono)
  if(await ativar.getByLabel('Estado da empresa').count())await ativar.getByLabel('Estado da empresa').selectOption('RJ')
  await ativar.getByRole('checkbox').check();await ativar.getByRole('button',{name:'Ativar a frente de caixa'}).click();await ativar.waitFor({state:'hidden',timeout:15000})
  await dono.getByRole('button',{name:'Novo caixa'}).click();await dialogo(dono).getByLabel('Nome',{exact:true}).fill('Caixa 1');await dialogo(dono).getByLabel('Conta de cartão e Pix').selectOption('951')
  await dialogo(dono).getByLabel('Categoria das devoluções em dinheiro').selectOption('952');await dialogo(dono).getByLabel('Sugerir sangria acima de (R$)').fill('200');await shot('caixa-novo',dono)
  await dialogo(dono).getByRole('button',{name:'Salvar'}).click();await dono.getByRole('cell',{name:'Caixa 1'}).waitFor({timeout:15000})
 })
 await passo('operador: o ERP leva direto ao caixa, que abre com o valor da gaveta',async()=>{
  await page.goto(base+'/erp');await page.waitForURL('**/pdv',{timeout:20000});await page.getByRole('heading',{name:'Abrir o caixa'}).waitFor()
  await page.getByLabel('Dinheiro na gaveta agora (R$)').fill('100,00');await page.getByRole('button',{name:'Abrir o caixa'}).click()
  await page.getByText('O valor é diferente do contado').waitFor({timeout:15000});await page.getByLabel('Dinheiro na gaveta agora (R$)').fill('0');if(!await page.getByRole('button',{name:'Abrir o caixa'}).isEnabled())throw new Error('corrigir o valor não liberou a abertura');
  await page.getByLabel('Dinheiro na gaveta agora (R$)').fill('100,00');await page.getByRole('button',{name:'Abrir o caixa'}).click();await page.getByLabel('Motivo da diferença').fill('Troco inicial');await shot('abertura');await page.getByRole('button',{name:'Abrir o caixa'}).click();await busca().waitFor({timeout:15000})
 })
 await passo('venda: leitor, quantidade com asterisco, busca pelo nome e venda em espera',async()=>{
  await lancar('7891000315507');await total('R$ 50,00');await lancar('2*CAN-1');await total('R$ 110,00')
  await busca().fill('caneca');await page.getByRole('option').nth(1).waitFor({timeout:10000});await shot('busca');await busca().press('ArrowDown');await busca().press('Enter');await total('R$ 145,00')
  await page.getByRole('button',{name:'Retirar Caneca preta'}).click();await total('R$ 110,00');await shot('venda')
  await page.keyboard.press('F6');await dialogo().getByRole('button',{name:'Guardar a venda atual'}).click();await page.getByText('Caixa livre').waitFor();await page.reload();await page.keyboard.press('F2')
  await busca().waitFor();await page.keyboard.press('F6');await dialogo().getByRole('button',{name:'Recuperar'}).click();await total('R$ 110,00')
 })
 await passo('receber: dinheiro com troco e Pix na mesma venda',async()=>{
  await page.keyboard.press('F3');await dialogo().getByLabel('CPF ou CNPJ na nota (opcional)').fill('529.982.247-25');await dialogo().getByRole('button',{name:'Confirmar'}).click();await page.getByText(/52998224725/).waitFor()
  if((await page.evaluate(()=>JSON.stringify(localStorage))).includes('52998224725'))throw new Error('o CPF ficou guardado no navegador')
  await page.keyboard.press('F9');await dialogo().getByRole('radio',{name:'Pix'}).click();await dialogo().getByLabel('Valor em Pix (R$)').fill('60');await dialogo().getByRole('button',{name:'Lançar e continuar'}).click()
  await dialogo().getByRole('radio',{name:'Dinheiro'}).click();await dialogo().getByLabel('Quanto o cliente entregou (R$)').fill('1,000.50');await dialogo().getByRole('alert').filter({hasText:'Não entendi este número'}).waitFor();await dialogo().getByLabel('Quanto o cliente entregou (R$)').fill('100');await dialogo().getByLabel('Troco').getByText('R$ 50,00').waitFor();await shot('receber')
  await page.keyboard.press('Enter');await page.getByRole('heading',{name:/concluída/}).waitFor({timeout:20000});await page.getByText('R$ 50,00').waitFor();await page.getByText('Emitindo a nota').waitFor({state:'detached',timeout:30000});await shot('concluida');await novaVenda()
 })
 await passo('desconto acima do limite: o supervisor autoriza da tela dele',async()=>{
  await lancar('CAM-1');await total('R$ 50,00');await page.keyboard.press('F4');await dialogo().getByLabel('Desconto (%)').fill('20');await dialogo().getByText(/Acima do seu limite/).waitFor();await dialogo().getByRole('button',{name:'Aplicar'}).click();await total('R$ 40,00')
  await page.keyboard.press('F9');await dialogo().getByRole('button',{name:'Pedir autorização'}).click();await dialogo().getByText('Aguardando o supervisor').waitFor({timeout:10000});await shot('autorizacao')
  await dono.goto(base+'/erp/pdv/autorizacoes');await dono.getByText('Desconto acima do limite').first().waitFor({timeout:20000});await shot('autorizacoes',dono);await dono.getByRole('button',{name:'Autorizar',exact:true}).click()
  await dialogo().getByRole('radio',{name:'Cartão de débito'}).click({timeout:15000});await dialogo().getByLabel('Bandeira').selectOption('02');await dialogo().getByRole('button',{name:'Concluir venda'}).click();await page.getByRole('heading',{name:/concluída/}).waitFor({timeout:20000});await novaVenda()
 })
 await passo('sangria, aviso de muito dinheiro e item descartado',async()=>{
  await lancar('5*CAM-1');await total('R$ 250,00');await page.keyboard.press('F9');await page.keyboard.press('Enter');await page.getByRole('heading',{name:/concluída/}).waitFor({timeout:20000});await novaVenda();await page.getByText('Há bastante dinheiro na gaveta').waitFor({timeout:10000})
  await page.keyboard.press('F8');await dialogo().getByLabel('Valor (R$)').fill('300');await dialogo().getByLabel('Motivo').fill('Depósito no banco');await dialogo().getByRole('button',{name:'Registrar'}).click();await page.getByText('Sangria de R$ 300,00 registrada.').waitFor({timeout:15000});await page.getByText('Há bastante dinheiro na gaveta').waitFor({state:'detached',timeout:10000})
  await lancar('CAM-1');await total('R$ 50,00');await page.getByRole('button',{name:'Descartar venda'}).click();await page.getByRole('button',{name:'Descartar',exact:true}).click();await page.getByText('Caixa livre').waitFor()
 })
 await passo('últimas vendas: devolver um item, com autorização, e comprovante',async()=>{
  await page.getByRole('button',{name:'Últimas vendas'}).click();await dialogo().getByRole('button',{name:/R\$ 110,00/}).click();await dialogo().getByRole('button',{name:'Devolver itens'}).waitFor({timeout:15000});await shot('venda-detalhes')
  await dialogo().getByRole('button',{name:'Comprovante sem valor fiscal'}).click();await page.waitForFunction(()=>window.__impressoes>0,null,{timeout:10000})
  await dialogo().getByRole('button',{name:'Devolver itens'}).click();await dialogo().getByLabel('Quantidade a devolver de Caneca branca').fill('1');await dialogo().getByLabel('Como devolver o valor').selectOption('pix');await dialogo().getByLabel('Motivo').fill('Veio lascada')
  await dialogo().getByRole('button',{name:'Registrar devolução'}).click();await dialogo().getByRole('button',{name:'Pedir autorização'}).click();await dono.getByText(/Veio lascada/).first().waitFor({timeout:20000});await dono.getByRole('button',{name:'Autorizar',exact:true}).click()
  await dialogo().getByText(/Devolução .* registrada/).waitFor({timeout:20000});await dialogo().getByRole('button',{name:'Já devolvi'}).click();await dialogo().getByText('Estorno confirmado.').waitFor({timeout:15000});await shot('devolucao');await page.keyboard.press('Escape');await page.keyboard.press('Escape')
 })
 await passo('supervisor cancela uma venda pela gestão, com o dinheiro saindo do turno aberto',async()=>{
  await dono.goto(base+'/erp/pdv/vendas-caixa');await dono.getByRole('row').filter({hasText:'R$ 40,00'}).getByRole('button').click({timeout:20000});await dialogo(dono).getByRole('button',{name:'Cancelar a venda'}).click();await dialogo(dono).getByLabel(/^Motivo/).fill('Cliente desistiu da compra');await shot('cancelar',dono)
  await dialogo(dono).getByRole('region',{name:'Cancelar a venda'}).getByRole('button',{name:'Cancelar a venda'}).click();await dialogo(dono).getByText('Estorno a confirmar').waitFor({timeout:20000});await dialogo(dono).getByRole('button',{name:'Já devolvi'}).click();await dialogo(dono).getByText('Estorno confirmado.').waitFor({timeout:15000});await dono.keyboard.press('Escape')
 })
 await passo('fechamento às cegas: a diferença pede motivo e o supervisor vê e lança',async()=>{
  await page.getByRole('button',{name:'Fechar o caixa'}).click();await dialogo().getByLabel('Dinheiro na gaveta (R$)').fill('95');await dialogo().getByLabel('Total em Pix (R$)').fill('30');const debito=dialogo().getByLabel('Total em Cartão de débito (R$)');if(await debito.count())await debito.fill('0')
  if(await dialogo().getByText('R$ 100,00').count())throw new Error('o esperado apareceu antes de fechar')
  await dialogo().getByRole('button',{name:'Fechar o caixa'}).click();const motivo=dialogo().getByLabel(/^Faltam/);await motivo.waitFor({timeout:15000});await motivo.fill('Troco errado');await shot('fechar');await dialogo().getByRole('button',{name:'Fechar o caixa'}).click()
  await dialogo().getByText('Esperado',{exact:true}).waitFor({timeout:15000});await shot('fechado')
  await dialogo().getByRole('button',{name:'Imprimir resumo'}).click();const papel=page.frameLocator('iframe[title="Impressão"]').last().locator('body');await papel.getByText('Fechamento de caixa').waitFor({state:'attached',timeout:15000});const resumo=(await papel.innerText()).replace(/\s+/g,' ')
  for(const t of ['Caixa 1','Esperado R$ 100,00','Contado R$ 95,00','Diferença -R$ 5,00','Motivo: Troco errado'])if(!resumo.includes(t))throw new Error(`resumo impresso sem "${t}": ${resumo}`)
  writeFileSync('.cache/erp-ui/pdv/resumo.html',await page.locator('iframe[title="Impressão"]').last().getAttribute('srcdoc'))
  await dialogo().getByRole('button',{name:'Concluir'}).click();await page.getByRole('heading',{name:'Abrir o caixa'}).waitFor({timeout:15000})
  if((await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('otto:pdv')).length)))throw new Error('o carrinho não foi apagado')
  await dono.goto(base+'/erp/pdv/turnos');await dono.getByRole('button',{name:'Caixa 1'}).click({timeout:20000});await dialogo(dono).getByLabel('Pesquisar Categoria do lançamento').fill('Devolu');await dialogo(dono).locator('option',{hasText:'Devoluções a clientes'}).waitFor({state:'attached',timeout:15000});await dialogo(dono).getByLabel('Categoria do lançamento',{exact:true}).selectOption('952')
  await dialogo(dono).getByRole('button',{name:'Lançar no financeiro'}).click();await dialogo(dono).getByText('já foi lançada no financeiro').waitFor({timeout:15000});await shot('turno',dono);await dono.keyboard.press('Escape')
 })
 await passo('vendas de produtos: aparece "Frente de caixa" e a venda se desfaz pela lista, sem PDV',async()=>{
  await dono.goto(base+'/erp/vendas/pedidos');const linha=dono.getByRole('row').filter({hasText:'R$ 250,00'});await linha.getByText('Frente de caixa').waitFor({timeout:20000});await linha.getByRole('button',{name:'Ações'}).click();await dono.getByRole('menuitem',{name:'Desfazer venda'}).click()
  await dialogo(dono).getByLabel(/^Motivo/).fill('Cliente desistiu da compra');await shot('desfazer',dono);await dialogo(dono).getByRole('button',{name:'Desfazer a venda'}).click();await dono.getByText(/^Venda .*: /).waitFor({timeout:20000});await linha.getByText('Cancelada').first().waitFor({timeout:15000});await shot('vendas',dono)
 })
 await passo('celular e tablet: as telas cabem',async()=>{
  for(const [p,w,h] of [[dono,390,844],[page,820,1180],[page,390,844]]){await p.setViewportSize({width:w,height:h})
   for(const u of p===dono?['/erp/pdv/turnos','/erp/pdv/vendas-caixa','/erp/pdv/autorizacoes','/erp/pdv/caixas']:['/pdv']){await p.goto(base+u);await p.waitForLoadState('networkidle');const sobra=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);if(sobra>1)throw new Error(`${u} em ${w}px: ${sobra}px para fora`);await shot(`tela-${w}-${u.split('/').pop()}`,p)}}
  await page.getByLabel('Dinheiro na gaveta agora (R$)').fill('95');await page.getByRole('button',{name:'Abrir o caixa'}).click();await busca().waitFor({timeout:15000});await lancar('CAM-1');await total('R$ 50,00');await shot('venda-celular');const sobra=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);if(sobra>1)throw new Error(`venda no celular: ${sobra}px para fora`)
 })
}catch(e){console.log('ERRO',e.message.split('\n')[0]);process.exitCode=1}
console.log(JSON.stringify({passos:passos.length,problemas}))
if(problemas.length||process.exitCode){process.exitCode=1;console.log(serverLog.join('').slice(-2500))}
await browser.close();server.kill('SIGTERM')
