import {createHash} from 'node:crypto'
import {limparDocumento} from '../../../shared/cpfCnpj'
import {assinarNota,assinarTexto} from './assinatura'
import {codigoNumerico,montarChave} from './chave'
import type {Certificado} from './cliente'
import type {AmbienteSefaz,ModeloNota} from './enderecos'
import {ESTADO_INVALIDO,ESTADOS,estadoValido} from './estados'
import {calcularNota,totalComIbsCbs,type IbsCbsItem,type ItemCalculado,type Problema,type TotaisNota} from './impostos'
import {aliquota4,dataHora,decimal,el,escapar,grupo,limpar,valor2} from './xml'

// XML da NF-e/NFC-e no leiaute 4.00 (pacote de esquemas PL_010i, em esquemas/), a partir do pedido de ../nfe/nfePayload.ts.
// A ordem dos elementos é a do esquema: ao mexer, rode `npm run erp:fiscal-sefaz-smoke`, que valida tudo no XSD oficial.

type Row=Record<string,unknown>
const NS='http://www.portalfiscal.inf.br/nfe'
const digits=(value:unknown)=>String(value??'').replace(/\D/g,'')
const s=(value:unknown)=>String(value??'').trim()
const n=(value:unknown)=>Number(value??0)||0
export const AVISO_HOMOLOGACAO='NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'
const ITEM_HOMOLOGACAO_NFCE='NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'
const CRT:Record<string,1|2|3|4>={simples_nacional:1,simples_nacional_excesso:2,lucro_presumido:3,lucro_real:3,mei:4}
/** Data a partir da qual a SEFAZ exige os totais com IBS/CBS por item e na nota (vItem e vNFTot). */
const TOTAIS_IBSCBS_DESDE:Record<AmbienteSefaz,string>={homologacao:'2027-03-29',producao:'2027-04-26'}

/** Emitente como está nos dados fiscais da empresa (colunas de erp.configuracoes_fiscais). */
export type EmitenteNota=Row
export type ContingenciaNota={/** 6 e 7: servidor reserva da SEFAZ; 9: NFC-e emitida sem a SEFAZ e enviada depois. */tpEmis:6|7|9;desde:Date;motivo:string}
export type EntradaXml={payload:Row;emitente:EmitenteNota;ambiente:AmbienteSefaz;serie:number;numero:number;emissao:Date;contingencia?:ContingenciaNota|null;codigo?:string;responsavelTecnico?:ResponsavelTecnico|null;csrt?:Csrt|null}
export type ResponsavelTecnico={cnpj:string;contato:string;email:string;telefone:string}
/** Código de segurança do responsável técnico (CSRT), dado pela SEFAZ de cada estado que o usa. */
export type Csrt={id:string;codigo:string}
export type XmlMontado={chave:string;xml:string;totais:TotaisNota;itens:ItemCalculado[]}

/** Empresa que desenvolve o sistema (grupo infRespTec), exigida em parte dos estados (estados.ts). Vem do ambiente do servidor. */
export function responsavelTecnico(env:Record<string,string|undefined>=process.env):ResponsavelTecnico|null{
 const cnpj=limparDocumento(env.ERP_RESPONSAVEL_TECNICO_CNPJ),contato=limpar(env.ERP_RESPONSAVEL_TECNICO_CONTATO,60),email=s(env.ERP_RESPONSAVEL_TECNICO_EMAIL).slice(0,60),telefone=digits(env.ERP_RESPONSAVEL_TECNICO_TELEFONE).slice(0,14)
 return cnpj.length===14&&contato.length>=2&&email.length>=6&&telefone.length>=6?{cnpj,contato,email,telefone}:null
}

/** CSRT do estado, em ERP_CSRT_<UF>_ID (dois dígitos) e ERP_CSRT_<UF>. É segredo: no XML vai só o hash dele com a chave da nota. */
export function csrtDo(uf:string,env:Record<string,string|undefined>=process.env):Csrt|null{
 const id=digits(env[`ERP_CSRT_${uf}_ID`]).padStart(2,'0'),codigo=s(env[`ERP_CSRT_${uf}`])
 return ESTADOS[uf]?.csrt&&/^\d{2}$/.test(id)&&id!=='00'&&codigo?{id,codigo}:null
}

/** O que falta no emitente para a SEFAZ aceitar a nota. */
export function conferirEmitente(emitente:EmitenteNota):Problema[]{
 const problemas:Problema[]=[],falta=(campo:string,mensagem:string)=>problemas.push({campo:`emitente.${campo}`,mensagem})
 if(!estadoValido(emitente.endereco_uf))falta('uf',ESTADO_INVALIDO)
 if(limpar(emitente.razao_social).length<2)falta('razao_social','Informe a razão social da empresa nos dados fiscais.')
 if(limpar(emitente.endereco_logradouro).length<2)falta('logradouro','Informe a rua do endereço da empresa nos dados fiscais.')
 if(limpar(emitente.endereco_bairro).length<2)falta('bairro','Informe o bairro da empresa nos dados fiscais.')
 if(!/^\d{7}$/.test(digits(emitente.endereco_codigo_municipio)))falta('municipio','Informe o município da empresa nos dados fiscais (código IBGE de 7 dígitos).')
 if(digits(emitente.endereco_cep).length!==8)falta('cep','Informe o CEP da empresa nos dados fiscais.')
 return problemas
}
export const diaNoEstado=(quando:Date,uf:string)=>dataHora(quando,ESTADOS[uf]?.fuso??'-03:00').slice(0,10)
/** Problemas de imposto e de cadastro que só aparecem no cálculo (prévia e emissão usam a mesma conta). */
export function conferirNota(payload:Row,emitente:EmitenteNota,emissao:Date){
 const uf=s(emitente.endereco_uf).toUpperCase()
 const conta=calcularNota(payload,{regime:s(emitente.regime_tributario),dia:diaNoEstado(emissao,uf),percentualTributos:emitente.percentual_tributos_aproximado==null?null:n(emitente.percentual_tributos_aproximado)})
 return {...conta,problemas:[...conferirEmitente(emitente),...conta.problemas]}
}

export function montarXmlNfe(e:EntradaXml):XmlMontado{
 const {payload,emitente,ambiente}=e,uf=s(emitente.endereco_uf).toUpperCase(),estado=ESTADOS[uf]
 const conta=conferirNota(payload,emitente,e.emissao)
 if(conta.problemas.length||!estado)throw new Error(conta.problemas.map(p=>p.mensagem).join(' ')||ESTADO_INVALIDO)
 const {itens,totais}=conta,modelo=(n(payload.modelo)===65?65:55) as ModeloNota,nfce=modelo===65
 const dhEmi=dataHora(e.emissao,estado.fuso),dia=dhEmi.slice(0,10),cnpj=limparDocumento(emitente.cnpj),tpEmis=e.contingencia?.tpEmis??1
 const codigo=e.codigo??codigoNumerico(e.numero)
 const chave=montarChave({codigoUf:estado.codigo,anoMes:dia.slice(2,4)+dia.slice(5,7),cnpj,modelo,serie:e.serie,numero:e.numero,tpEmis,codigo})
 const crt=CRT[s(emitente.regime_tributario)]??3,teste=ambiente==='homologacao'
 const dest=payload.dest as Row|undefined,ufDestino=s((dest?.endereco as Row|undefined)?.uf).toUpperCase()
 const interestadual=!nfce&&Boolean(ufDestino)&&ufDestino!==uf
 const exigeTotaisIbs=dia>=TOTAIS_IBSCBS_DESDE[ambiente]
 // Nota citada na devolução: por item quando a nota leva IBS/CBS, senão no cabeçalho (a SEFAZ não aceita os dois).
 const citadas=(payload.nfesReferenciadas as string[]|undefined)??[],porItem=citadas.length>0&&totais.ibscbs!==null&&itens.every(item=>item.dados.nfeReferenciada)

 const ide=grupo('ide',el('cUF',estado.codigo),el('cNF',codigo),el('natOp',limpar(payload.naturezaOperacao,60)),el('mod',modelo),el('serie',e.serie),el('nNF',e.numero),el('dhEmi',dhEmi),
  el('tpNF',n(payload.tipoOperacao)===0&&payload.tipoOperacao!==undefined?0:1),el('idDest',interestadual?2:1),el('cMunFG',digits(emitente.endereco_codigo_municipio)),el('tpImp',nfce?4:1),el('tpEmis',tpEmis),el('cDV',chave[43]),
  el('tpAmb',teste?2:1),el('finNFe',n(payload.finalidade)||1),el('indFinal',n(payload.consumidorFinal)),el('indPres',n(payload.presencaComprador)),
  [2,3,4,9].includes(n(payload.presencaComprador))?el('indIntermed',n(payload.indicadorIntermediador)):'',el('procEmi',0),el('verProc','Otto ERP'),
  e.contingencia?el('dhCont',dataHora(e.contingencia.desde,estado.fuso))+el('xJust',limpar(e.contingencia.motivo,256)):'',
  porItem?'':citadas.map(ref=>grupo('NFref',el('refNFe',ref))).join(''))

 const emit=grupo('emit',el('CNPJ',cnpj),el('xNome',limpar(emitente.razao_social,60)),el('xFant',limpar(emitente.nome_fantasia,60)),
  grupo('enderEmit',el('xLgr',limpar(emitente.endereco_logradouro,60)),el('nro',limpar(emitente.endereco_numero,60)||'SN'),el('xBairro',limpar(emitente.endereco_bairro,60)),el('cMun',digits(emitente.endereco_codigo_municipio)),
   el('xMun',limpar(emitente.endereco_municipio,60)),el('UF',uf),el('CEP',digits(emitente.endereco_cep)),el('cPais','1058'),el('xPais','BRASIL')),
  el('IE',digits(emitente.inscricao_estadual)),el('CRT',crt),s(payload.tipoRegimeIbsCbs)==='1'?el('tpRegimeIBSCBS',1):'')

 const end=dest?.endereco as Row|undefined
 const destinatario=dest?grupo('dest',dest.cnpj?el('CNPJ',s(dest.cnpj)):el('CPF',s(dest.cpf)),teste?el('xNome',AVISO_HOMOLOGACAO):el('xNome',limpar(dest.nome,60)),
  end?grupo('enderDest',el('xLgr',limpar(end.logradouro,60)),el('nro',limpar(end.numero,60)||'SN'),el('xCpl',limpar(end.complemento,60)),el('xBairro',limpar(end.bairro,60)),el('cMun',digits(end.codigoMunicipio)),
   el('xMun',limpar(end.cidade,60)),el('UF',s(end.uf)),el('CEP',digits(end.cep)),el('cPais','1058'),el('xPais','BRASIL'),el('fone',digits(dest.telefone))):'',
  el('indIEDest',nfce?9:n(dest.indicadorIE)||9),!nfce&&n(dest.indicadorIE)===1?el('IE',digits(dest.ie)):'',el('email',limpar(dest.email,60))):''

 // Entrega em outro endereço (só NF-e).
 const ent=nfce?undefined:payload.entrega as Row|undefined
 const entrega=ent?grupo('entrega',ent.cnpj?el('CNPJ',s(ent.cnpj)):el('CPF',s(ent.cpf)),el('xNome',limpar(ent.nome,60)),el('xLgr',limpar(ent.logradouro,60)),el('nro',limpar(ent.numero,60)||'SN'),el('xCpl',limpar(ent.complemento,60)),
  el('xBairro',limpar(ent.bairro,60)),el('cMun',digits(ent.codigoMunicipio)),el('xMun',limpar(ent.cidade,60)),el('UF',s(ent.uf)),el('CEP',digits(ent.cep)),el('cPais','1058'),el('xPais','BRASIL'),el('fone',digits(ent.telefone))):''
 // Marketplace que intermediou a venda (indIntermed 1).
 const inter=payload.intermediador as Row|undefined,infIntermed=inter&&n(payload.indicadorIntermediador)===1?grupo('infIntermed',el('CNPJ',s(inter.cnpj)),el('idCadIntTran',limpar(inter.cadastro,60))):''

 // Contador autorizado a baixar o XML: só na NF-e, quando a empresa informou ou o estado exige.
 const contador=nfce?'':limparDocumento(emitente.documento_contador)||estado.contador||''
 const autorizado=contador?grupo('autXML',contador.length===14?el('CNPJ',contador):el('CPF',contador)):''

 const det=itens.map(item=>{
  const d=item.dados,ean=s(d.ean)||'SEM GTIN',referencia=d.nfeReferenciada as Row|undefined
  const quantidade=decimal(n(d.quantidade),4),unitario=decimal(n(d.valorUnitario),10),unidade=limpar(d.unidade,6)||'UN'
  return `<det nItem="${item.numero}">`+grupo('prod',el('cProd',limpar(d.codigo,60)||String(item.numero)),el('cEAN',ean),el('xProd',teste&&nfce&&item.numero===1?ITEM_HOMOLOGACAO_NFCE:limpar(d.descricao,120)),el('NCM',s(d.ncm)),el('CEST',s(d.cest)),el('cBenef',s(d.codigoBeneficio)),
    el('CFOP',s(d.cfop)),el('uCom',unidade),el('qCom',quantidade),el('vUnCom',unitario),el('vProd',valor2(n(d.valorTotal))),el('cEANTrib',ean),el('uTrib',unidade),el('qTrib',quantidade),el('vUnTrib',unitario),
    item.frete>0?el('vFrete',valor2(item.frete)):'',item.desconto>0?el('vDesc',valor2(item.desconto)):'',item.outros>0?el('vOutro',valor2(item.outros)):'',el('indTot',1),el('cAtivSN',s(d.codigoAtividadeSimples)))
   +grupo('imposto',item.tributos!==null?el('vTotTrib',valor2(item.tributos)):'',xmlIcms(item),xmlIpi(item),xmlContribuicao('PIS',item.pis),xmlContribuicao('COFINS',item.cofins),xmlDifal(item),xmlIbsCbs(item.ibscbs))
   +(exigeTotaisIbs&&!nfce?el('vItem',valor2(totalComIbsCbs(item,dia))):'')
   +(porItem&&referencia?grupo('DFeReferenciado',el('chaveAcesso',s(referencia.chaveAcesso)),el('nItem',n(referencia.nItem))):'')+'</det>'
 }).join('')

 const t=totais
 const total=grupo('total',grupo('ICMSTot',el('vBC',valor2(t.baseIcms)),el('vICMS',valor2(t.icms)),el('vICMSDeson','0.00'),itens.some(i=>i.difal)?el('vFCPUFDest',valor2(t.fcpDestino))+el('vICMSUFDest',valor2(t.icmsDestino))+el('vICMSUFRemet','0.00'):'',
   el('vFCP','0.00'),el('vBCST',valor2(t.baseSt)),el('vST',valor2(t.st)),el('vFCPST','0.00'),el('vFCPSTRet','0.00'),el('vProd',valor2(t.produtos)),el('vFrete',valor2(t.frete)),el('vSeg','0.00'),el('vDesc',valor2(t.desconto)),el('vII','0.00'),
   el('vIPI',valor2(t.ipi)),el('vIPIDevol','0.00'),el('vPIS',valor2(t.pis)),el('vCOFINS',valor2(t.cofins)),el('vOutro',valor2(t.outros)),el('vNF',valor2(t.nota)),t.tributos!==null?el('vTotTrib',valor2(t.tributos)):''),
  xmlTotalIbsCbs(t),exigeTotaisIbs&&!nfce?el('vNFTot',valor2(t.notaComIbsCbs)):'')

 const tr=(payload.transporte??{}) as Row,transportadora=tr.transportadora as Row|undefined
 const transp=grupo('transp',el('modFrete',tr.modalidadeFrete==null?9:n(tr.modalidadeFrete)),
  transportadora?grupo('transporta',transportadora.cnpj?el('CNPJ',s(transportadora.cnpj)):el('CPF',s(transportadora.cpf)),el('xNome',limpar(transportadora.nome,60)),transportadora.uf?el('IE',digits(transportadora.ie)):'',
   el('xEnder',limpar(transportadora.endereco,60)),el('xMun',limpar(transportadora.cidade,60)),el('UF',s(transportadora.uf))):'',
  ((tr.volumes as Row[]|undefined)??[]).map(v=>grupo('vol',el('qVol',Math.round(n(v.quantidade))),el('esp',limpar(v.especie,60)),n(v.pesoLiquido)>0?el('pesoL',n(v.pesoLiquido).toFixed(3)):'',n(v.pesoBruto)>0?el('pesoB',n(v.pesoBruto).toFixed(3)):'')).join(''))

 // A soma das duplicatas tem de bater com o valor líquido da fatura (rejeição 851).
 const cobranca=payload.cobranca as Row|undefined,fat=cobranca?.fatura as Row|undefined,somaParcelas=((cobranca?.parcelas as Row[]|undefined)??[]).reduce((soma,p)=>soma+n(p.valor),0)
 const cobr=cobranca?grupo('cobr',fat?grupo('fat',el('nFat',limpar(fat.numero,60)),el('vOrig',valor2(somaParcelas)),el('vDesc','0.00'),el('vLiq',valor2(somaParcelas))):'',
  ((cobranca.parcelas as Row[])??[]).map(p=>grupo('dup',el('nDup',s(p.numero)),el('dVenc',s(p.vencimento)),el('vDup',valor2(n(p.valor))))).join('')):''
 // Cartão e Pix sem integração com a maquininha: tpIntegra 2. No PDV, cada pagamento leva o próprio valor e o troco vai no fim.
 const pag=grupo('pag',((payload.pagamentos as Row[])??[]).map(p=>{const tipo=s(p.tipoPagamento);return grupo('detPag',tipo!=='90'?el('indPag',cobranca||tipo==='05'||tipo==='14'?1:0):'',el('tPag',tipo),tipo==='99'?el('xPag',limpar(p.descricaoPagamento,60)||'Outros'):'',
  el('vPag',valor2(tipo==='90'?0:p.valorInformado?n(p.valor):t.nota)),['03','04','17'].includes(tipo)?grupo('card',el('tpIntegra',2),p.bandeira?el('tBand',s(p.bandeira)):'',p.autorizacao?el('cAut',limpar(p.autorizacao,20)):''):'')}).join(''),
  n(payload.troco)>0?el('vTroco',valor2(n(payload.troco))):'')

 const infCpl=limpar(payload.infCpl,5000),tecnico=e.responsavelTecnico===undefined?responsavelTecnico():e.responsavelTecnico,csrt=e.csrt===undefined?csrtDo(uf):e.csrt
 const xml=`<NFe xmlns="${NS}"><infNFe versao="4.00" Id="NFe${chave}">${ide}${emit}${destinatario}${entrega}${autorizado}${det}${total}${transp}${cobr}${pag}${infIntermed}`
  +(infCpl?grupo('infAdic',el('infCpl',infCpl)):'')+(tecnico?grupo('infRespTec',el('CNPJ',tecnico.cnpj),el('xContato',tecnico.contato),el('email',tecnico.email),el('fone',tecnico.telefone),
   csrt?el('idCSRT',csrt.id)+el('hashCSRT',createHash('sha1').update(csrt.codigo+chave).digest('base64')):''):'')+'</infNFe></NFe>'
 return {chave,xml,totais,itens}
}

const st=(item:ItemCalculado)=>item.st?el('modBCST',4)+(item.st.mva>0?el('pMVAST',aliquota4(item.st.mva)):'')+(item.st.reducao>0?el('pRedBCST',aliquota4(item.st.reducao)):'')+el('vBCST',valor2(item.st.base))+el('pICMSST',aliquota4(item.st.aliquota))+el('vICMSST',valor2(item.st.valor)):''
function xmlIcms(item:ItemCalculado){
 const orig=el('orig',n(item.dados.origem)),cst=s(item.dados.cst),csosn=s(item.dados.csosn),icms=item.icms
 const reduz=icms&&icms.reducao>0?el('pRedBC',aliquota4(icms.reducao)):''
 const reduzida=['20','70'].includes(cst) // nesses grupos o percentual de redução vem antes da base
 const proprio=icms?el('modBC',3)+(reduzida?reduz:'')+el('vBC',valor2(icms.base))+(reduzida?'':reduz)+el('pICMS',aliquota4(icms.aliquota))+el('vICMS',valor2(icms.valor)):''
 const credito=()=>el('pCredSN',aliquota4(n(item.dados.aliquotaIcms)))+el('vCredICMSSN',valor2(Math.round(item.valor*n(item.dados.aliquotaIcms))/100))
 if(csosn){
  const c=el('CSOSN',csosn)
  if(csosn==='101')return grupo('ICMS',grupo('ICMSSN101',orig,c,credito()))
  if(['102','103','300','400'].includes(csosn))return grupo('ICMS',grupo('ICMSSN102',orig,c))
  if(csosn==='201')return grupo('ICMS',grupo('ICMSSN201',orig,c,st(item),credito()))
  if(csosn==='202'||csosn==='203')return grupo('ICMS',grupo('ICMSSN202',orig,c,st(item)))
  if(csosn==='500')return grupo('ICMS',grupo('ICMSSN500',orig,c))
  return grupo('ICMS',grupo('ICMSSN900',orig,c,proprio,st(item)))
 }
 const c=el('CST',cst)
 if(cst==='00')return grupo('ICMS',grupo('ICMS00',orig,c,proprio))
 if(cst==='10')return grupo('ICMS',grupo('ICMS10',orig,c,proprio,st(item)))
 if(cst==='20')return grupo('ICMS',grupo('ICMS20',orig,c,proprio))
 if(cst==='70')return grupo('ICMS',grupo('ICMS70',orig,c,proprio,st(item)))
 if(cst==='30')return grupo('ICMS',grupo('ICMS30',orig,c,st(item)))
 if(['40','41','50'].includes(cst))return grupo('ICMS',grupo('ICMS40',orig,c))
 if(cst==='51')return grupo('ICMS',grupo('ICMS51',orig,c,item.diferido?el('modBC',3)+el('vBC',valor2(item.diferido.base))+el('pICMS',aliquota4(item.diferido.aliquota))+el('vICMSOp',valor2(item.diferido.valor))+el('pDif','100.0000')+el('vICMSDif',valor2(item.diferido.valor))+el('vICMS','0.00'):''))
 if(cst==='60')return grupo('ICMS',grupo('ICMS60',orig,c))
 return grupo('ICMS',grupo('ICMS90',orig,c,proprio,st(item)))
}
function xmlIpi(item:ItemCalculado){
 const ipi=item.ipi
 if(!ipi)return ''
 return grupo('IPI',el('cEnq',ipi.enquadramento),['00','49','50','99'].includes(ipi.cst)?grupo('IPITrib',el('CST',ipi.cst),el('vBC',valor2(ipi.base)),el('pIPI',aliquota4(ipi.aliquota)),el('vIPI',valor2(ipi.valor))):grupo('IPINT',el('CST',ipi.cst)))
}
function xmlContribuicao(tag:'PIS'|'COFINS',c:ItemCalculado['pis']){
 if(!c)return ''
 const codigo=Number(c.cst),valores=el('vBC',valor2(c.base))+el(`p${tag}`,aliquota4(c.aliquota))+el(`v${tag}`,valor2(c.valor))
 return grupo(tag,codigo<=2?grupo(`${tag}Aliq`,el('CST',c.cst),valores):codigo<=9?grupo(`${tag}NT`,el('CST',c.cst)):grupo(`${tag}Outr`,el('CST',c.cst),valores))
}
function xmlDifal(item:ItemCalculado){
 const d=item.difal
 return d?grupo('ICMSUFDest',el('vBCUFDest',valor2(d.base)),el('vBCFCPUFDest',valor2(d.base)),el('pFCPUFDest',aliquota4(d.fcp)),el('pICMSUFDest',aliquota4(d.aliquotaDestino)),el('pICMSInter',d.interestadual.toFixed(2)),el('pICMSInterPart','100.0000'),
  el('vFCPUFDest',valor2(d.valorFcp)),el('vICMSUFDest',valor2(d.valorDestino)),el('vICMSUFRemet','0.00')):''
}
function xmlIbsCbs(i:IbsCbsItem|null){
 if(!i)return ''
 const r=i.regular,reduz=(efetiva:number)=>r&&r.reducao>0?grupo('gRed',el('pRedAliq',aliquota4(r.reducao)),el('pAliqEfet',aliquota4(efetiva))):''
 return grupo('IBSCBS',el('CST',i.cst),el('cClassTrib',i.classe),
  r?grupo('gIBSCBS',el('vBC',valor2(r.base)),grupo('gIBSUF',el('pIBSUF',aliquota4(r.pUf)),reduz(r.pUfEfet),el('vIBSUF',valor2(r.vUf))),grupo('gIBSMun',el('pIBSMun',aliquota4(r.pMun)),reduz(r.pMunEfet),el('vIBSMun',valor2(r.vMun))),el('vIBS',valor2(r.vIbs)),
   grupo('gCBS',el('pCBS',aliquota4(r.pCbs)),reduz(r.pCbsEfet),el('vCBS',valor2(r.vCbs)))):'',
  i.simples?grupo('gTribSN',i.simples.pIbs!==null?grupo('gIBSSN',el('pIBSSN',aliquota4(i.simples.pIbs)),el('vIBSSN',valor2(i.simples.vIbs!))):'',grupo('gCBSSN',el('pCBSSN',aliquota4(i.simples.pCbs)),el('vCBSSN',valor2(i.simples.vCbs)))):'')
}
function xmlTotalIbsCbs(t:TotaisNota){
 const i=t.ibscbs
 if(!i)return ''
 const zero='0.00'
 return grupo('IBSCBSTot',el('vBCIBSCBS',valor2(i.base)),
  i.temRegular?grupo('gIBS',grupo('gIBSUF',el('vDif',zero),el('vDevTrib',zero),el('vIBSUF',valor2(i.uf))),grupo('gIBSMun',el('vDif',zero),el('vDevTrib',zero),el('vIBSMun',valor2(i.mun))),el('vIBS',valor2(i.ibs)),el('vCredPres',zero),el('vCredPresCondSus',zero))
   +grupo('gCBS',el('vDif',zero),el('vDevTrib',zero),el('vCBS',valor2(i.cbs)),el('vCredPres',zero),el('vCredPresCondSus',zero)):'',
  i.simples?grupo('gTribSN',el('vIBSSN',valor2(i.simples.ibs??0)),el('vCBSSN',valor2(i.simples.cbs))):'')
}

// ---------------------------------------------------------------- NFC-e: QR Code versão 3 (NT 2025.001), sem CSC
/** Endereço do QR Code. Emitida com a SEFAZ no ar: chave e ambiente. Sem a SEFAZ (tpEmis 9): leva dia, valor, cliente e assinatura. */
export function montarQrCode(input:{uf:string;chave:string;ambiente:AmbienteSefaz;certificado:Pick<Certificado,'chavePem'>;dia:string;valor:number;dest?:Row}){
 const base=`${input.chave}|3|${input.ambiente==='producao'?1:2}`,endereco=ESTADOS[input.uf].cupom.qr[input.ambiente]
 if(input.chave[34]!=='9')return `${endereco}?p=${base}`
 const documento=s(input.dest?.cnpj)||s(input.dest?.cpf),tipo=input.dest?.cnpj?'1':input.dest?.cpf?'2':''
 const parametros=`${base}|${input.dia.slice(8,10)}|${valor2(input.valor)}|${tipo}|${documento}`
 return `${endereco}?p=${parametros}|${assinarTexto(parametros,input.certificado)}`
}

/** Monta, assina e (na NFC-e) põe o QR Code: o XML pronto para transmitir. */
export function prepararNota(e:EntradaXml,certificado:Certificado):XmlMontado&{qrCode:string|null}{
 const montado=montarXmlNfe(e),uf=s(e.emitente.endereco_uf).toUpperCase()
 let xml=assinarNota(montado.xml,'infNFe',certificado),qrCode:string|null=null
 if(n(e.payload.modelo)===65){
  qrCode=montarQrCode({uf,chave:montado.chave,ambiente:e.ambiente,certificado,dia:diaNoEstado(e.emissao,uf),valor:montado.totais.nota,dest:e.payload.dest as Row|undefined})
  // infNFeSupl fica fora da assinatura, entre infNFe e Signature.
  xml=xml.replace('</infNFe>',`</infNFe><infNFeSupl><qrCode>${escapar(qrCode)}</qrCode><urlChave>${escapar(ESTADOS[uf].cupom.consulta[e.ambiente])}</urlChave></infNFeSupl>`)
 }
 return {...montado,xml,qrCode}
}
