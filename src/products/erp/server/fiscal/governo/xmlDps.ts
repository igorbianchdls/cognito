// XML da DPS para a API do governo (Sefin Nacional), leiaute 1.02 (XSD em esquemas/, Anexo I v1.02). Parte do DPS
// que o ERP já monta e valida (nfse/dps.ts) e aplica as regras de negócio do governo para o emitente prestador
// (tpEmit = 1). Antes de mudar algo aqui, leia "Regras do leiaute" e "Atualizar o leiaute" no README desta pasta.
//
// Regras aplicadas (código de rejeição do governo entre parênteses):
// - prest sem xNome (E0121) e sem end (E0128); IM só se a empresa disse que a prefeitura a cadastrou no CNC (E0120).
// - regApTribSN só para ME/EPP (opSimpNac = 3): 1 no Simples, 2 no excesso de sublimite.
// - pAliq: nunca para MEI; nunca para não optante (E0617); ME/EPP só com ISS retido (E0621/E0625).
// - totTrib: MEI indTotTrib = 0; ME/EPP pTotTribSN (E0712); não optante pTotTrib (E0713).
// - MEI: sem retenção de ISS, sem tributos federais e sem código municipal.
// - IBS/CBS: obrigatório pela data (NS-35, regras/notas-servico.ts). Informado, exige NBS (E0322), indicador da operação
//   (E0860) e, quando o consumo é no domicílio do cliente, o endereço dele (E0239 e E0243).
// - ISS retido pelo cliente exige o endereço dele (E0237). Nos outros casos a falta do endereço só gera aviso.
// - A ordem dos elementos segue o XSD (sequence): não reordene.

import {exigenciaIbsCbs} from '../../../regras/notas-servico'
import {limparDocumento} from '../../../shared/cpfCnpj'
import {CST_SEM_INDICADOR,indicadorNfse} from '../../../shared/indicadorOperacao'

type Row=Record<string,unknown>
export type ProblemaDps={campo:string;mensagem:string}
export type OpcoesGoverno={
 /** Regime da configuração fiscal (simples_nacional, simples_nacional_excesso, mei, lucro_presumido, lucro_real). */
 regime:string
 /** Mandar a inscrição municipal (só se a prefeitura a cadastrou no CNC nacional). */
 informarIm:boolean
 /** Empresa do Simples que recolhe IBS e CBS pelo regime regular: muda a data em que o grupo passa a ser obrigatório. */
 regimeRegular?:boolean
 /** Lei 12.741: percentual aproximado dos tributos (no Simples ME/EPP, o percentual do Simples). */
 percentualTributos:number|null
}

export const NAMESPACE_NFSE='http://www.sped.fazenda.gov.br/nfse'
export const VERSAO_LEIAUTE='1.02'
export const VERSAO_APLICATIVO='cognito-erp-1'

const digits=(value:unknown)=>String(value??'').replace(/\D/g,'')
const escape=(value:unknown)=>String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
const dec=(value:unknown)=>{const n=Math.round(Number(value||0)*100)/100;return n===0?'0.00':n.toFixed(2)}
/** Nó do XML: [nome, conteúdo] — conteúdo texto, lista de filhos ou ausente (o elemento não vai). */
export type No=[string,string|number|No[]|null|undefined]
export function xml(nodes:No[]):string{
 return nodes.map(([name,value])=>value===null||value===undefined||value===''?'':Array.isArray(value)
  ?(value.length?`<${name}>${xml(value)}</${name}>`:''):`<${name}>${escape(value)}</${name}>`).join('')
}

/** opSimpNac do leiaute: 1 não optante, 2 MEI, 3 ME/EPP. */
export function opcaoSimples(regime:string){return regime==='mei'?2:['simples_nacional','simples_nacional_excesso'].includes(regime)?3:1}

/** Data e hora no fuso de Brasília (o leiaute aceita só ±hh:00, sem milissegundos). 30 s antes, porque o governo recusa
 * dhEmi depois da hora em que processa a DPS e os relógios não batem exatamente. */
export function dataHoraBrasilia(iso:string){
 const at=new Date(new Date(iso).getTime()-30_000-3*3600_000)
 return at.toISOString().slice(0,19)+'-03:00'
}

/** Id da DPS: "DPS" + município emissor (7) + tipo de inscrição (1 CPF, 2 CNPJ) + inscrição (14) + série (5) + número (15). */
export function idDps(input:{cLocEmi:string;cnpj:string;serie:string|number;numero:string|number}){
 return 'DPS'+input.cLocEmi.padStart(7,'0')+'2'+limparDocumento(input.cnpj).padStart(14,'0')+String(input.serie).padStart(5,'0')+String(input.numero).padStart(15,'0')
}

/** Grupo PIS/COFINS/CSLL retidos: tpRetPisCofins pela combinação do que foi retido (tabela TSTipoRetPISCofins). */
export function tipoRetencaoPisCofins(pis:boolean,cofins:boolean,csll:boolean){
 if(pis&&cofins)return csll?'3':'4'
 if(pis)return csll?'9':'5'
 if(cofins)return csll?'7':'6'
 return csll?'8':'0'
}

/** Monta o XML (sem assinatura) a partir do DPS do ERP. Devolve também o que o governo recusaria (problemas) e o
 * que não impede a emissão, mas precisa ser visto (avisos). */
export function montarXmlDps(dps:{infDPS:Row},opcoes:OpcoesGoverno){
 const inf=dps.infDPS,prest=(inf.prest||{}) as Row,toma=(inf.toma||{}) as Row,serv=(inf.serv||{}) as Row,valores=(inf.valores||{}) as Row
 const trib=(valores.trib||{}) as Row,tribMun=(trib.tribMun||{}) as Row,tribFed=(trib.tribFed||null) as Row|null
 const cServ=(serv.cServ||{}) as Row,locPrest=(serv.locPrest||{}) as Row
 const problemas:ProblemaDps[]=[],avisos:string[]=[]
 const op=opcaoSimples(opcoes.regime),mei=op===2,meEpp=op===3
 const retido=Number(tribMun.tpRetISSQN)===2
 const cLocEmi=String(inf.cLocEmi||'')
 const id=idDps({cLocEmi,cnpj:String(prest.CNPJ||''),serie:String(inf.serie),numero:String(inf.nDPS)})

 // Prestador.
 const regApTribSN=meEpp?(opcoes.regime==='simples_nacional_excesso'?2:1):null
 const prestador:No[]=[['CNPJ',limparDocumento(prest.CNPJ)],['IM',opcoes.informarIm&&!mei?digits(prest.IM):null],
  ['regTrib',[['opSimpNac',op],['regApTribSN',regApTribSN],['regEspTrib',0]]]]
 // Tomador (endereço nacional quando o ERP tem o endereço completo).
 const end=(toma.end||null) as Row|null,endNac=(end?.endNac||{}) as Row
 const tomador:No[]=[[toma.CNPJ?'CNPJ':'CPF',limparDocumento(toma.CNPJ||toma.CPF)],['xNome',String(toma.xNome||'').trim().slice(0,300)],
  ['end',end?[['endNac',[['cMun',String(endNac.cMun||'')],['CEP',digits(endNac.CEP)]]],['xLgr',end.xLgr as string],['nro',end.nro as string],['xCpl',end.xCpl as string],['xBairro',end.xBairro as string]]:null],
  ['email',typeof toma.email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toma.email)&&toma.email.length<=80?toma.email:null]]

 // Serviço. Código municipal só com 3 dígitos (padrão do leiaute) e nunca no MEI.
 const cTribMun=!mei&&/^\d{3}$/.test(String(cServ.cTribMun||''))?String(cServ.cTribMun):null
 const cNBS=/^\d{9}$/.test(digits(cServ.cNBS))?digits(cServ.cNBS):null
 const servico:No[]=[['locPrest',[['cLocPrestacao',String(locPrest.cLocPrestacao||'')]]],
  ['cServ',[['cTribNac',String(cServ.cTribNac||'')],['cTribMun',cTribMun],['cNBS',cNBS],['xDescServ',String(cServ.xDescServ||'').trim().slice(0,2000)]]]]

 // ISS.
 if(mei&&retido)problemas.push({campo:'valores.trib.tribMun.tpRetISSQN',mensagem:'MEI não tem retenção de ISS na NFS-e nacional.'})
 const pAliq=!mei&&meEpp&&retido?Number(tribMun.pAliq):null
 if(pAliq!==null&&(pAliq<1.8||pAliq>5))problemas.push({campo:'valores.trib.tribMun.pAliq',mensagem:'Com ISS retido no Simples, a alíquota precisa estar entre 1,80% e 5%.'})
 const municipal:No[]=[['tribISSQN',1],['tpRetISSQN',retido?2:1],['pAliq',pAliq===null?null:dec(pAliq)]]

 // Tributos federais retidos (nunca no MEI).
 let federal:No[]|null=null
 if(tribFed){
  const pisCofins=(tribFed.piscofins||{}) as Row,vPis=Number(pisCofins.vPis||0),vCofins=Number(pisCofins.vCofins||0)
  const vRetCSLL=Number(tribFed.vRetCSLL||0),vRetCP=Number(tribFed.vRetCP||0),vRetIRRF=Number(tribFed.vRetIRRF||0)
  if(mei&&(vPis||vCofins||vRetCSLL||vRetCP||vRetIRRF))problemas.push({campo:'valores.trib.tribFed',mensagem:'MEI não informa tributos federais retidos na NFS-e nacional.'})
  else{
   const base=Number(((valores.vServPrest||{}) as Row).vServ||0),percent=(value:number)=>base>0?Math.round(value/base*10000)/100:0
   const grupoPisCofins:No[]|null=vPis||vCofins||vRetCSLL?[['CST','01'],['vBCPisCofins',dec(base)],['pAliqPis',vPis?dec(percent(vPis)):null],['pAliqCofins',vCofins?dec(percent(vCofins)):null],
    ['vPis',vPis?dec(vPis):null],['vCofins',vCofins?dec(vCofins):null],['tpRetPisCofins',tipoRetencaoPisCofins(vPis>0,vCofins>0,vRetCSLL>0)]]:null
   federal=[['piscofins',grupoPisCofins],['vRetCP',vRetCP?dec(vRetCP):null],['vRetIRRF',vRetIRRF?dec(vRetIRRF):null],['vRetCSLL',vRetCSLL?dec(vRetCSLL):null]]
   if(federal.every(([,value])=>value===null))federal=null
  }
 }

 // Total aproximado de tributos (Lei 12.741).
 let total:No[]
 const percentual=opcoes.percentualTributos
 if(mei)total=[['indTotTrib',0]]
 else if(percentual===null||!Number.isFinite(percentual)){
  problemas.push({campo:'valores.trib.totTrib',mensagem:'Informe em Configurações › Fiscal e certificado o percentual aproximado de tributos (Lei 12.741); o governo exige esse dado.'})
  total=[['indTotTrib',0]]
 }else if(meEpp)total=[['pTotTribSN',dec(percentual)]]
 else total=[['pTotTrib',[['pTotTribFed',dec(percentual)],['pTotTribEst','0.00'],['pTotTribMun',dec(tribMun.pAliq)]]]]

 // IBS/CBS (NT-009): o ERP monta o grupo como {indFinal, cIndOp?, valores.trib.gIBSCBS{CST,cClassTrib}}; no leiaute
 // 1.02 o CST e a classificação ficam direto em valores.trib.
 let ibs=(inf.IBSCBS||null) as Row|null
 const ibsTrib=(((ibs?.valores as Row|undefined)?.trib as Row|undefined)?.gIBSCBS||{}) as Row
 const cIndOp=String(ibs?.cIndOp||''),indicador=indicadorNfse(cIndOp),{exigencia,desde}=exigenciaIbsCbs({regime:opcoes.regime,regimeRegular:opcoes.regimeRegular,codigoTributacao:String(cServ.cTribNac||''),competencia:String(inf.dCompet).slice(0,10)})
 const dataDesde=desde.split('-').reverse().join('/')
 if(ibs){
  const falta:ProblemaDps[]=[]
  if(!cNBS)falta.push({campo:'serv.cServ.cNBS',mensagem:'Informe o código NBS (9 dígitos) no cadastro do serviço: com IBS/CBS na nota, o governo exige.'})
  if(!cIndOp&&!CST_SEM_INDICADOR.includes(String(ibsTrib.CST||'')))falta.push({campo:'IBSCBS.cIndOp',mensagem:'Escolha o indicador da operação do IBS/CBS no cadastro do serviço: o governo exige com esta classificação.'})
  else if(cIndOp&&!indicador)falta.push({campo:'IBSCBS.cIndOp',mensagem:`O indicador da operação ${cIndOp} não é aceito na NFS-e. Escolha outro no cadastro do serviço.`})
  if(indicador?.local==='cliente'&&!end)falta.push({campo:'toma.end',mensagem:'Complete o endereço do cliente (CEP, logradouro, cidade e UF) e edite a nota: o IBS/CBS deste serviço é do município do cliente.'})
  // MEI: a obrigação ainda não está confirmada, então a falta de um dado não impede a nota; ela sai sem o grupo.
  if(mei&&falta.length){avisos.push(`A nota sai sem IBS/CBS, porque falta: ${falta.map(f=>f.mensagem).join(' ')}`);ibs=null}
  else problemas.push(...falta)
 }else if(exigencia==='obrigatorio')problemas.push({campo:'IBSCBS',mensagem:`Informe a classificação do IBS/CBS, o indicador da operação e o código NBS no cadastro do serviço: obrigatórios nesta nota desde ${dataDesde}.`})
 else avisos.push(mei?'A nota sai sem IBS/CBS. Confirme com o contador se o MEI precisa informar a partir de 01/03/2027.'
  :`A nota sai sem IBS/CBS${meEpp?'':' (o regime normal já deve informar, embora o governo ainda não recuse)'}. A partir de ${dataDesde} o serviço precisa da classificação do IBS/CBS, do indicador da operação e do código NBS.`)
 // Endereço do cliente: obrigatório com ISS retido por ele; no resto a nota sai sem o endereço, e isso é avisado.
 if(!end){
  if(retido)problemas.push({campo:'toma.end',mensagem:'Complete o endereço do cliente (CEP, logradouro, cidade e UF) e edite a nota: o governo exige quando o cliente retém o ISS.'})
  else if(!problemas.some(p=>p.campo==='toma.end'))avisos.push('A nota sai sem o endereço do cliente: complete CEP, logradouro, cidade e UF no cadastro e edite a nota para incluir.')
 }
 const ibsCbs:No[]|null=ibs?[['indFinal',Number(ibs.indFinal)===1?1:0],['cIndOp',ibs.cIndOp as string],['valores',[['trib',[['CST',String(ibsTrib.CST||'')],['cClassTrib',String(ibsTrib.cClassTrib||'')]]]]]]:null

 const corpo:No[]=[['tpAmb',Number(inf.tpAmb)===1?1:2],['dhEmi',dataHoraBrasilia(String(inf.dhEmi))],['verAplic',VERSAO_APLICATIVO],['serie',String(inf.serie)],
  ['nDPS',String(inf.nDPS)],['dCompet',String(inf.dCompet).slice(0,10)],['tpEmit',1],['finNFSe',0],['cLocEmi',cLocEmi],['prest',prestador],['toma',tomador],['indDest',0],
  ['serv',servico],['valores',[['vServPrest',[['vServ',dec(((valores.vServPrest||{}) as Row).vServ)]]],['trib',[['tribMun',municipal],['tribFed',federal],['totTrib',total]]]]],
  ['IBSCBS',ibsCbs]]
 const documento=`<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="${NAMESPACE_NFSE}" versao="${VERSAO_LEIAUTE}"><infDPS Id="${id}">${xml(corpo)}</infDPS></DPS>`
 return {xml:documento,id,problemas,avisos}
}
