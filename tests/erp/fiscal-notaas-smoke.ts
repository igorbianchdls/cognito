// Adaptador da Notaas contra uma Notaas falsa: montagem do pedido a partir do DPS, emissão assíncrona, erros (dados,
// chave, rede, 5xx), consulta de cada situação, cancelamento, validação sem emitir, aviso assinado, cadastro do aviso
// e download dos arquivos oficiais. Sem rede e sem banco.
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {createNotaasProvider,notaasIdempotencyKey,notaasNumber,notaasPayload,notaasStatus} from '../../src/products/erp/server/fiscal/providers/notaas'
import {findFiscalProvider,listFiscalProviders} from '../../src/products/erp/server/fiscal/providers/registry'
import {ibsCbsGroup} from '../../src/products/erp/server/fiscal/nfse/dps'

type Call={method:string;url:string;headers:Record<string,string>;body:unknown}
const ID='0b8f2c3e-1a2b-4c5d-8e9f-0123456789ab'
// Chave no leiaute nacional: município(7) ambiente(1) tipo(1) CNPJ(14) número(13) AAMM(4) código(9) DV(1); número 1234.
const CHAVE='41069022212345678000199000000000123426030000000015'
const dps={infDPS:{tpAmb:2,dCompet:'2026-12-08',cLocEmi:'2607901',serie:'1',nDPS:0,
 toma:{CNPJ:'11222333000181',xNome:'Cliente Teste Ltda',email:'cliente@exemplo.com',end:{endNac:{cMun:'2611606',CEP:'50010000'},xLgr:'Rua A',nro:'10',xBairro:'Centro'}},
 serv:{locPrest:{cLocPrestacao:'2607901'},cServ:{cTribNac:'170101',cTribMun:'0101',xDescServ:'Consultoria — 1 x 1500.00',cNBS:'113011000'}},
 valores:{vServPrest:{vServ:1500.5},trib:{tribMun:{tribISSQN:1,pAliq:5,tpRetISSQN:2},tribFed:{vRetIRRF:22.51,vRetCP:0,piscofins:{vPis:9.75,vCofins:45},vRetCSLL:15},totTrib:{indTotTrib:0}}}}}

function fake(routes:(call:Call)=>{status:number;body?:unknown;raw?:Uint8Array|string;headers?:Record<string,string>}|'network'){
 const calls:Call[]=[]
 const send=(async(url:string|URL,init:RequestInit={})=>{
  const headers=Object.fromEntries(Object.entries((init.headers||{}) as Record<string,string>).map(([k,v])=>[k.toLowerCase(),v]))
  const call={method:init.method||'GET',url:String(url),headers,body:init.body?JSON.parse(String(init.body)):undefined}
  calls.push(call)
  const out=routes(call)
  if(out==='network')throw new TypeError('fetch failed')
  if(out.raw!==undefined)return new Response(typeof out.raw==='string'?out.raw:new Blob([new Uint8Array(out.raw)]),{status:out.status,headers:out.headers})
  return new Response(out.body===undefined?'':JSON.stringify(out.body),{status:out.status,headers:{'content-type':'application/json'}})
 }) as typeof fetch
 return {calls,provider:createNotaasProvider({send,base:'https://notaas.test/api/v1'})}
}
const req=(extra:Record<string,unknown>={})=>({ambiente:'homologacao' as const,referencia_externa:'nfse-abc',payload:{dps,tomador:{cidade:'Recife',uf:'pe'}},token_secret_ref:'',credencial:'ntaas_teste_123456',...extra})
const checks:string[]=[]
const check=async(name:string,fn:()=>Promise<void>|void)=>{await fn();checks.push(name);console.log('PASS',name)}

async function main(){
 await check('registro: Notaas real ao lado do simulador; numera os documentos',()=>{
  assert.deepEqual(listFiscalProviders().map(p=>p.id),['simulador_local','notaas','governo_nacional'])
  const p=findFiscalProvider('notaas')!;assert.equal(p.simulated,false);assert.equal(p.numbersDocuments,true)
 })

 await check('pedido: DPS do ERP vira o JSON da Notaas (tomador, serviço, ISS retido, retenções federais), sem série nem número',()=>{
  const body=notaasPayload({dps,referencia:'nfse-abc',tomador:{cidade:'Recife',uf:'pe'}}) as Record<string,any> // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual(body.tomador,{cnpj:'11222333000181',nome:'Cliente Teste Ltda',email:'cliente@exemplo.com',endereco:{logradouro:'Rua A',numero:'10',bairro:'Centro',cep:'50010000',cidade:'Recife',uf:'PE'}})
  assert.deepEqual(body.servico,{descricao:'Consultoria — 1 x 1500.00',codigo:'170101',codigoServico:'0101',nbs:'113011000'},'local da prestação igual ao do prestador não vai')
  assert.deepEqual(body.valores,{total:1500.5,aliquotaIss:5,issRetido:true,retencaoIrrf:22.51,retencaoCsll:15,retencaoPis:9.75,retencaoCofins:45})
  assert.equal(body.competencia,'2026-12-08');assert.equal(body.referencia,'nfse-abc');assert.equal('serie' in body,false)
  const fora=notaasPayload({dps:{infDPS:{...dps.infDPS,serv:{...dps.infDPS.serv,locPrest:{cLocPrestacao:'2611606'}}}},referencia:'x'}) as {servico:{localPrestacao?:string}}
  assert.equal(fora.servico.localPrestacao,'2611606')
  const cpf=notaasPayload({dps:{infDPS:{...dps.infDPS,toma:{CPF:'52998224725',xNome:'Pessoa'}}},referencia:'x'}) as {tomador:Record<string,unknown>}
  assert.deepEqual(cpf.tomador,{cpf:'52998224725',nome:'Pessoa'})
 })

 await check('IBS/CBS: classificação do serviço vira o grupo IBSCBS do DPS e valores.ibscbs da Notaas; MEI e serviço sem classificação ficam fora',()=>{
  const service={id:1,nome:'Consultoria',ibscbs_cst:'000',ibscbs_classificacao:'000001',ibscbs_indicador_operacao:'100301'}
  const built=ibsCbsGroup([service],'simples_nacional',false)
  assert.deepEqual(built.issues,[])
  assert.deepEqual(built.group,{finNFSe:0,indFinal:0,cIndOp:'100301',indDest:0,valores:{trib:{gIBSCBS:{CST:'000',cClassTrib:'000001'}}}})
  const body=notaasPayload({dps:{infDPS:{...dps.infDPS,IBSCBS:built.group}},referencia:'x'}) as {valores:Record<string,unknown>}
  assert.deepEqual(body.valores.ibscbs,{classificacaoTributaria:'000001',cst:'000',indicadorOperacao:'100301',nbs:'113011000',consumidorFinal:false,destinatarioPrincipal:'0'})
  // CST 410 (imunidade): o indicador da operação não vai (a Notaas recusa).
  const imune=ibsCbsGroup([{...service,ibscbs_cst:'410',ibscbs_classificacao:'410999'}],'lucro_presumido',true)
  assert.equal('cIndOp' in (imune.group as object),false);assert.equal((imune.group as {indFinal:number}).indFinal,1);assert.deepEqual(imune.issues,[])
  // Classificação de outro CST ou fora da tabela oficial: erro; serviço sem classificação usa a padrão da empresa.
  assert.ok(ibsCbsGroup([{...service,ibscbs_cst:'410'}],'lucro_presumido',true).issues.some(issue=>/é do CST 000/.test(issue.mensagem)))
  assert.ok(ibsCbsGroup([{...service,ibscbs_classificacao:'000999'}],'lucro_presumido',true).issues.some(issue=>/tabela oficial/.test(issue.mensagem)))
  const padrao=ibsCbsGroup([{id:2,nome:'Sem'}],'simples_nacional',false,{cst:'000',classificacao:'000001'})
  assert.deepEqual((padrao.group as {valores:unknown}).valores,{trib:{gIBSCBS:{CST:'000',cClassTrib:'000001'}}});assert.deepEqual(padrao.issues,[])
  assert.equal(ibsCbsGroup([service],'mei',false).group,null,'MEI não destaca IBS/CBS')
  assert.equal(ibsCbsGroup([{id:2,nome:'Sem'}],'simples_nacional',false).group,null,'sem classificação: padrão do provedor')
  assert.equal('ibscbs' in (notaasPayload({dps,referencia:'x'}) as {valores:object}).valores,false)
  const mixed=ibsCbsGroup([service,{id:2,nome:'Outro'}],'simples_nacional',false)
  assert.match(mixed.issues[0]?.mensagem??'',/mesma classificação/)
  assert.ok(ibsCbsGroup([{...service,ibscbs_classificacao:'12'}],'simples_nacional',false).issues.some(issue=>issue.campo.endsWith('cClassTrib')))
 })

 await check('chave de idempotência no formato da Notaas; número curto da NFS-e Nacional sai da chave',()=>{
  assert.match(notaasIdempotencyKey('nfse-abc:123'),/^[A-Za-z0-9_.:-]{8,255}$/)
  assert.match(notaasIdempotencyKey('ação/ç'),/^[A-Za-z0-9_.:-]{8,255}$/)
  assert.equal(notaasNumber('NFS4106902221234567800019901608000000000001234',CHAVE),'1234')
  assert.equal(notaasNumber('3021',null),'3021')
 })

 await check('emitir: 202 → aguardando retorno com o id; manda x-api-key e Idempotency-Key',async()=>{
  const {calls,provider}=fake(()=>({status:202,body:{queued:true,invoiceId:ID,status:'queued'}}))
  const r=await provider.emit(req({chave_idempotencia:'nfse-abc:hash'}))
  assert.equal(r.status,'aguardando_retorno');assert.equal(r.documento_provedor,ID);assert.equal(r.protocolo,ID)
  assert.equal(calls[0].url,'https://notaas.test/api/v1/emitir');assert.equal(calls[0].headers['x-api-key'],'ntaas_teste_123456');assert.equal(calls[0].headers['idempotency-key'],'otto:nfse-abc:hash')
  assert.equal((calls[0].body as {valores:{total:number}}).valores.total,1500.5)
 })

 await check('emitir: 400 com campos → falha com erro por campo; 401 → chave recusada; 409 → conflito; sem chave → não chama',async()=>{
  const bad=await fake(()=>({status:400,body:{error:'Campos obrigatórios ausentes.',campos:['servico.codigo']}})).provider.emit(req())
  assert.equal(bad.status,'falha');assert.equal(bad.codigo,'DADOS_INVALIDOS');assert.equal(bad.erros?.[0]?.campo,'servico.codigo')
  assert.equal((await fake(()=>({status:401,body:{error:'x'}})).provider.emit(req())).codigo,'CREDENCIAL_INVALIDA')
  assert.equal((await fake(()=>({status:409,body:{}})).provider.emit(req())).codigo,'IDEMPOTENCY_CONFLICT')
  const none=fake(()=>({status:202,body:{invoiceId:ID}}));assert.equal((await none.provider.emit(req({credencial:undefined}))).codigo,'SEM_CREDENCIAL');assert.equal(none.calls.length,0)
 })

 await check('emitir: queda de rede, 5xx, 429 e 202 sem id → resultado desconhecido (nunca falha): o ERP consulta antes de reenviar',async()=>{
  for(const route of ['network' as const,{status:502,body:{}},{status:429,body:{}},{status:202,body:{queued:true}}]){
   const r=await fake(()=>route).provider.emit(req());assert.equal(r.status,'resultado_desconhecido',JSON.stringify(route));assert.equal(r.documento_provedor,undefined)
  }
 })

 await check('consultar: cada situação da Notaas vira a do ERP (fila, emitida nacional e municipal, erro, cancelando, cancelada, recusa e análise do cancelamento)',async()=>{
  assert.equal(notaasStatus({status:'queued',invoiceId:ID}).status,'aguardando_retorno')
  assert.equal(notaasStatus({status:'processing',invoiceId:ID}).status,'aguardando_retorno')
  const nacional=notaasStatus({status:'issued',invoiceId:ID,chNFSe:CHAVE,numeroNfe:'NFS4106902221234567800019901608000000000001234',pdfUrl:'https://cdn/x.pdf'})
  assert.equal(nacional.status,'emitida');assert.deepEqual(nacional.autorizacao,{numero:'1234',chave_acesso:CHAVE});assert.equal(nacional.documentos?.pdf_url,'https://cdn/x.pdf')
  const sp=notaasStatus({status:'issued',invoiceId:ID,chNFSe:'ABCD1234',numeroNfe:'3021',codigoVerificacaoSp:'XYZ9'})
  assert.deepEqual(sp.autorizacao,{numero:'3021',chave_acesso:'ABCD1234',codigo_verificacao:'XYZ9'})
  const erro=notaasStatus({status:'error',invoiceId:ID,errorCode:'E0312',errorMessage:'Código não administrado',errors:[{Codigo:'E0312',Descricao:'Código não administrado',Complemento:'cTribNac'}]})
  assert.equal(erro.status,'falha');assert.equal(erro.codigo,'E0312');assert.deepEqual(erro.erros,[{codigo:'E0312',campo:'cTribNac',mensagem:'Código não administrado'}])
  assert.equal(notaasStatus({status:'cancelling',invoiceId:ID}).status,'aguardando_retorno')
  assert.equal(notaasStatus({status:'cancelled',invoiceId:ID}).status,'cancelada')
  const recusa=notaasStatus({status:'issued',invoiceId:ID,chNFSe:'K',numeroNfe:'1',cancelOutcome:'rejected',errorMessage:'Fora do prazo'})
  assert.equal(recusa.status,'emitida');assert.equal(recusa.codigo,'CANCELAMENTO_RECUSADO');assert.equal(recusa.mensagem,'Fora do prazo')
  assert.equal(notaasStatus({status:'issued',invoiceId:ID,chNFSe:'K',cancelOutcome:'pending_analysis'}).codigo,'CANCELAMENTO_EM_ANALISE')
  assert.equal(notaasStatus({status:'validated',invoiceId:ID}).status,'falha')
  assert.equal(notaasStatus({status:'outra'}).status,'resultado_desconhecido')
  const {calls,provider}=fake(()=>({status:200,body:{invoiceId:ID,status:'issued',chNFSe:'K1',numeroNfe:'77'}}))
  assert.equal((await provider.consult(req({documento_provedor:ID}))).status,'emitida');assert.equal(calls[0].url,`https://notaas.test/api/v1/invoices/${ID}/status`)
 })

 await check('consultar: id inválido nem chama (a Notaas responde 500 para id malformado); 404 → desconhecido',async()=>{
  const {calls,provider}=fake(()=>({status:500,body:{error:'invalid input syntax for type uuid'}}))
  assert.equal((await provider.consult(req({documento_provedor:'inv_naoexiste'}))).codigo,'SEM_DOCUMENTO_PROVEDOR');assert.equal(calls.length,0)
  assert.equal((await fake(()=>({status:404,body:{}})).provider.consult(req({documento_provedor:ID}))).status,'resultado_desconhecido')
 })

 await check('cancelar: manda id, código e motivo; 202 → aguardando; 409 → falha; motivo curto não vai',async()=>{
  const {calls,provider}=fake(()=>({status:202,body:{}}))
  const r=await provider.cancel(req({documento_provedor:ID,payload:{codigo_motivo:'2',motivo:'Serviço não foi prestado ao cliente'}}))
  assert.equal(r.status,'aguardando_retorno');assert.deepEqual(calls[0].body,{invoiceId:ID,codigoMotivo:2,motivo:'Serviço não foi prestado ao cliente'})
  assert.equal((await fake(()=>({status:409,body:{error:'Nota não emitida'}})).provider.cancel(req({documento_provedor:ID,payload:{codigo_motivo:'1'}}))).status,'falha')
  const short=fake(()=>({status:202,body:{}}));await short.provider.cancel(req({documento_provedor:ID,payload:{codigo_motivo:'1',motivo:'curto'}}));assert.deepEqual(short.calls[0].body,{invoiceId:ID,codigoMotivo:1})
 })

 await check('validar sem emitir: dryRun devolve município, sistema, ISS e falta de certificado; 400 vira lista de erros',async()=>{
  const {calls,provider}=fake(()=>({status:200,body:{dryRun:true,valid:true,ambiente:'homologacao',sistemaNfse:'tinus',municipio:{codigoIbge:'2607901',nome:'Jaboatão dos Guararapes'},
   tributacao:{valorIssEstimadoCentavos:7503},certificateConfigured:false,readyToEmit:false,warnings:['Nenhum certificado A1 válido encontrado para o projeto.']}}))
  const v=await provider.validate!(req())
  assert.deepEqual([v.valida,v.pronta_para_emitir,v.certificado_configurado,v.sistema,v.iss_estimado,v.municipio?.nome],[true,false,false,'tinus',75.03,'Jaboatão dos Guararapes'])
  assert.equal(calls[0].url,'https://notaas.test/api/v1/emitir?dryRun=true');assert.equal((calls[0].body as {dryRun:boolean}).dryRun,true);assert.equal(calls[0].headers['idempotency-key'],undefined)
  const bad=await fake(()=>({status:400,body:{error:'Campos obrigatórios ausentes.',campos:['servico.codigo']}})).provider.validate!(req())
  assert.equal(bad.valida,false);assert.equal(bad.erros[0].campo,'servico.codigo')
 })

 await check('aviso: assinatura HMAC confere (comparação segura); errada, ausente ou sem segredo → recusado; eventos viram situações',async()=>{
  const {provider}=fake(()=>({status:200,body:{}}))
  const segredo='segredo-de-teste-com-32-caracteres!!'
  const sign=(body:string)=>'sha256='+createHmac('sha256',segredo).update(body).digest('hex')
  const body=JSON.stringify({event:'nfse.issued',deliveryId:'del_1',data:{invoiceId:ID,chNFSe:CHAVE,nNFSe:'NFS4106902221234567800019901608000000000001234'}})
  const ok=await provider.verifyWebhook!({headers:new Headers({'x-notaas-signature':sign(body)}),body,segredo})
  assert(ok);assert.equal(ok.documento_provedor,ID);assert.equal(ok.referencia_externa,'');assert.equal(ok.evento_externo_id,'notaas:del_1');assert.equal(ok.resultado.status,'emitida');assert.equal(ok.resultado.autorizacao?.numero,'1234')
  assert.equal(await provider.verifyWebhook!({headers:new Headers({'x-notaas-signature':sign(body+' ')}),body,segredo}),null)
  assert.equal(await provider.verifyWebhook!({headers:new Headers(),body,segredo}),null)
  assert.equal(await provider.verifyWebhook!({headers:new Headers({'x-notaas-signature':sign(body)}),body}),null)
  const ev=async(event:string,data:Record<string,unknown>)=>{const b=JSON.stringify({event,deliveryId:'d',data:{invoiceId:ID,...data}});return (await provider.verifyWebhook!({headers:new Headers({'x-notaas-signature':sign(b)}),body:b,segredo}))!.resultado}
  assert.equal((await ev('nfse.error',{errorCode:'E1',errorMessage:'Recusada'})).status,'falha')
  assert.equal((await ev('nfse.cancelled',{cancelledAt:'2026-12-08T10:00:00Z'})).status,'cancelada')
  const recusa=await ev('nfse.error',{cancelOutcome:'rejected',errorMessage:'Prazo encerrado'});assert.equal(recusa.status,'emitida');assert.equal(recusa.codigo,'CANCELAMENTO_RECUSADO')
  assert.equal((await ev('nfse.documents_ready',{documentStatus:'complete'})).status,'resultado_desconhecido')
 })

 await check('cadastro do aviso: cria com eventos e segredo; atualiza o existente; id antigo sumido → cria de novo; chave recusada → erro claro',async()=>{
  const created=fake(()=>({status:201,body:{id:'wh_1'}}))
  assert.deepEqual(await created.provider.configureWebhook!({credencial:'k',url:'https://app/x',segredo:'s'}),{id:'wh_1'})
  assert.deepEqual(created.calls[0].body,{url:'https://app/x',events:['nfse.issued','nfse.error','nfse.cancelled','nfe.issued','nfe.error','nfe.cancelled','nfe.corrected','nfe.correction_error','nfce.issued','nfce.error','nfce.cancelled'],secret:'s'})
  const updated=fake(call=>call.method==='PATCH'?{status:200,body:{endpoint:{id:'wh_1'}}}:{status:500,body:{}})
  assert.deepEqual(await updated.provider.configureWebhook!({credencial:'k',url:'u',segredo:'s',id_existente:'wh_1'}),{id:'wh_1'});assert.equal(updated.calls[0].url,'https://notaas.test/api/v1/webhooks/endpoints/wh_1')
  const gone=fake(call=>call.method==='PATCH'?{status:404,body:{}}:{status:201,body:{id:'wh_2'}})
  assert.deepEqual(await gone.provider.configureWebhook!({credencial:'k',url:'u',segredo:'s',id_existente:'wh_1'}),{id:'wh_2'})
  await assert.rejects(fake(()=>({status:401,body:{}})).provider.configureWebhook!({credencial:'k',url:'u',segredo:'s'}),/recusada/)
 })

 await check('arquivos oficiais: PDF e XML conferidos pelo conteúdo; resposta errada é recusada',async()=>{
  const pdf=fake(()=>({status:200,raw:'%PDF-1.7 conteudo'}));const file=await pdf.provider.download!(req({documento_provedor:ID}),'pdf')
  assert.equal(file.content_type,'application/pdf');assert.equal(pdf.calls[0].url,`https://notaas.test/api/v1/invoices/${ID}/pdf`)
  assert.equal((await fake(()=>({status:200,raw:'<?xml version="1.0"?><NFSe/>'})).provider.download!(req({documento_provedor:ID}),'xml')).content_type,'application/xml')
  await assert.rejects(fake(()=>({status:200,raw:'<html>erro</html>'})).provider.download!(req({documento_provedor:ID}),'pdf'),/PDF/)
  await assert.rejects(fake(()=>({status:409,raw:''})).provider.download!(req({documento_provedor:ID}),'xml'),/409/)
 })

 console.log(JSON.stringify({status:'passed',checks:checks.length}))
}
main().catch(error=>{console.error(error);process.exit(1)})
