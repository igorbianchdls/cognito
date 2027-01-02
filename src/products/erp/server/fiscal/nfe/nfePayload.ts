// NF-e (modelo 55) e NFC-e (65) de venda de produtos, montada a partir da venda e dos cadastros. Função pura: recebe o
// que o repositório leu do banco e devolve o pedido da nota (nomes próprios do ERP) e a lista do que falta. A conta dos
// impostos e o XML são de ../sefaz, que lê este pedido.

import {saleHeaderDiscount} from '../../../shared/saleNotes'
import {codigoInterno,gtinValido} from '../../../shared/codigoBarras'
import {limparDocumento,validCnpj,validCpf} from '../../../shared/cpfCnpj'
import {inscricaoEstadualValida} from '../../../shared/inscricaoEstadual'
import {COBRANCA_IBSCBS_DESDE,findIbsCbsClassification,ibsCbsRates,IBSCBS_TAXED_CST} from '../../../shared/ibsCbs'
import {codigoMunicipioIbge} from '../governo/municipiosIbge'
import {ESTADOS} from '../sefaz/estados'
import {NCM_VIGENCIA,ncmExiste} from './ncmTabela'
import {matchFiscalRule,productWithRule,ruleItemFields} from './fiscalRules'
import {dinheiro} from '../sefaz/impostos'

type Row=Record<string,unknown>
export type NfeIssue={campo:string;mensagem:string;gravidade:'erro'|'aviso'}
export type NfeModel=55|65

const digits=(value:unknown)=>String(value??'').replace(/\D/g,'')
// Mesmo arredondamento do total do item na venda (lineTotal) e dos impostos: meio centavo para cima, sem erro de ponto flutuante.
const money=dinheiro
const str=(value:unknown)=>String(value??'').trim()
const SIMPLES=['simples_nacional','simples_nacional_excesso']
const NFCE_CSOSN=['102','103','300','400','500']
// CST do ICMS em que a alíquota é obrigatória.
const CST_COM_ALIQUOTA=['00','10','20','70']
// CST e CSOSN isentos ou não tributados: a SEFAZ não pede o DIFAL (exceção da rejeição 694).
const SEM_DIFAL=['40','41','103','300','400']
// CST com isenção, redução ou diferimento: parte dos estados pede o código de benefício fiscal (rejeição 930).
const CST_COM_BENEFICIO=['20','30','40','41','50','51','70']
/** NFC-e a partir deste valor precisa do CPF ou CNPJ do cliente (rejeição 750). */
const NFCE_LIMITE_SEM_CLIENTE=10_000
const SIMPLES_ACTIVITY=['01','02','03','04','90']
const PAYMENT:Record<string,string>={dinheiro:'01',cheque:'02',cartao_credito:'03',cartao_debito:'04',boleto:'15',deposito:'16',pix:'17',transferencia:'18'}
const FREIGHT:Record<string,number>={emitente:0,destinatario:1,terceiros:2,proprio_remetente:3,proprio_destinatario:4,sem_frete:9}
// Estados cuja SEFAZ não aceita "contribuinte isento de IE" como destinatário de fora (rejeição 805).
const SEM_ISENTO_DE_IE=['AL','AM','BA','CE','DF','ES','GO','MG','MS','MT','PB','PE','RJ','RN','RS','SE','SP']
const IE_INDICATOR:Record<string,number>={contribuinte:1,contribuinte_isento:2,nao_contribuinte:9}

/** `valor` é o que o cliente entregou; `troco`, o que voltou (só em dinheiro). `codigo` troca o tPag padrão do tipo (Pix por chave fixa: 20). */
export type PagamentoDaNota={tipo:string;valor:number;troco?:number;codigo?:string|null;bandeira?:string|null;autorizacao?:string|null}
/** Formas do PDV que não são um método de pagamento comum. */
const TPAG_PDV:Record<string,string>={crediario:'05',outro:'99'}
export type NfeInput={
 modelo:NfeModel;referencia:string;config:Row|null
 sale:{numero:unknown;total:number;frete:number
  /** Parte do frete da venda que é outra cobrança ao comprador (juros do parcelamento no marketplace): sai como outras despesas. */
  acrescimo?:number;modalidade_frete?:unknown;volumes?:unknown;especie_volumes?:unknown;peso_bruto?:unknown;peso_liquido?:unknown;observacoes?:unknown
  /** Venda pela internet: endereço de entrega, indPres e o marketplace (CNPJ e o cadastro do vendedor nele). */
  entrega_endereco?:unknown;presenca_comprador?:unknown;intermediador_cnpj?:unknown;intermediador_id?:unknown}
 customer:Row;carrier?:Row|null
 items:Array<{descricao:string;quantidade:number;valor_unitario:number;desconto:number;produto:Row|null;servico?:boolean}>
 parcels:Array<{numero:number;vencimento:string;valor:number;metodo?:string|null}>
 paymentMethod?:string|null
 /** Como o cliente pagou de fato (PDV). Sem isto, a nota leva um pagamento só, pelo método ou pelas parcelas da venda. */
 pagamentos?:PagamentoDaNota[]|null
 naturezaOperacao?:string;observacoes?:string;hoje:string
 /** NF-e de devolução (finalidade 4): de venda (entrada, tipoOperacao 0) ou de compra (saída, 1), citando a nota original. */
 devolucao?:{tipo:'venda'|'compra';chaves:string[];referencias:Array<{chaveAcesso:string;nItem:number}|null>}
 /** Regras fiscais ativas da empresa (cenários); cada item usa a mais específica que combina. */
 rules?:Row[]
}

/**
 * CFOP da devolução a partir do CFOP da operação original (sem o primeiro dígito, que vira 1/2 na entrada e 5/6 na saída).
 * Venda devolvida: 5101→1201 (produção), 5102→1202 (revenda), 5401→1410 e 5403/5405/6404→1411 (com ST).
 * Compra devolvida: 5202 (revenda) ou 5411 (mercadoria com ST); para outro estado, 6xxx.
 */
export function returnCfop(kind:'venda'|'compra',original:string,interestadual:boolean,st:boolean){
 if(kind==='compra')return (interestadual?'6':'5')+(st?'411':'202')
 const tail=original.slice(1)
 const mapped=tail==='101'?'201':tail==='401'?'410':['403','404','405'].includes(tail)||st?'411':'202'
 return (interestadual?'2':'1')+mapped
}

/** CFOP do cadastro é o da venda no estado (5xxx); para outro estado a nota usa 6xxx. O par do 5405 é o 6404: 6405 e 5404 não existem. */
export function cfopFor(cfop:string,interestadual:boolean){
 if(!/^[5-7]\d{3}$/.test(cfop))return cfop
 if(cfop==='5405'||cfop==='6404')return interestadual?'6404':'5405'
 return interestadual&&cfop.startsWith('5')?'6'+cfop.slice(1):!interestadual&&cfop.startsWith('6')?'5'+cfop.slice(1):cfop
}

/** Desconto do cabeçalho da venda repartido pelos itens, proporcional ao valor bruto (o último leva a sobra). */
export function spreadDiscount(gross:number[],discount:number){
 const total=gross.reduce((sum,value)=>sum+value,0)
 if(total<=0||discount<=0)return gross.map(()=>0)
 // A sobra dos centavos fica no último item com valor: um item a R$ 0 não pode levar desconto.
 let left=money(discount)
 const last=gross.findLastIndex(value=>value>0)
 return gross.map((value,index)=>{
  if(index>last)return 0
  if(index===last)return money(left)
  const part=money(discount*value/total);left=money(left-part);return part
 })
}

/** Grupo de entrega da nota, só quando o endereço é outro que não o do cliente. */
function enderecoEntrega(row:Row,customer:Row,documentoCliente:string,warn:(campo:string,mensagem:string)=>void){
 const igual=(a:unknown,b:unknown)=>str(a).normalize('NFD').replace(/[^a-zA-Z0-9]/g,'').toLowerCase()===str(b).normalize('NFD').replace(/[^a-zA-Z0-9]/g,'').toLowerCase()
 if(digits(row.cep)===digits(customer.cep)&&igual(row.logradouro,customer.logradouro)&&igual(row.numero,customer.numero)&&igual(row.complemento,customer.complemento))return null
 const uf=str(row.uf).toUpperCase(),municipio=digits(row.codigo_municipio)||codigoMunicipioIbge(str(row.cidade),uf)
 if(!str(row.logradouro)||!str(row.bairro)||!/^\d{7}$/.test(municipio)){warn('entrega.endereco','O endereço de entrega está incompleto (rua, bairro, cidade e estado): a nota sai só com o endereço do cliente.');return null}
 const documento=limparDocumento(row.documento),valido=documento.length===14?validCnpj(documento):validCpf(documento),usado=valido?documento:documentoCliente
 return {...(usado.length===14?{cnpj:usado}:{cpf:usado}),nome:(str(row.destinatario)||str(customer.nome)).slice(0,60),logradouro:str(row.logradouro).slice(0,60),numero:str(row.numero).slice(0,60)||'SN',
  ...(str(row.complemento)?{complemento:str(row.complemento).slice(0,60)}:{}),bairro:str(row.bairro).slice(0,60),codigoMunicipio:Number(municipio),cidade:str(row.cidade).slice(0,60),uf,
  ...(digits(row.cep).length===8?{cep:digits(row.cep)}:{}),...(digits(row.telefone).length>=6?{telefone:digits(row.telefone).slice(0,14)}:{})}
}

export function buildNfePayload(input:NfeInput){
 const issues:NfeIssue[]=[]
 const error=(campo:string,mensagem:string)=>{if(!issues.some(issue=>issue.campo===campo&&issue.mensagem===mensagem))issues.push({campo,mensagem,gravidade:'erro'})}
 const warn=(campo:string,mensagem:string)=>issues.push({campo,mensagem,gravidade:'aviso'})
 const nfce=input.modelo===65,devolucao=input.devolucao
 if(devolucao&&nfce)error('modelo','A devolução sai em NF-e (modelo 55), mesmo quando a venda foi com NFC-e.')
 if(devolucao&&!devolucao.chaves.length)error('nfeReferenciada',devolucao.tipo==='venda'?'A venda não tem NF-e ou NFC-e autorizada para a devolução citar.':'A compra não tem a NF-e do fornecedor importada para a devolução citar.')
 const config=input.config||{}
 const regime=str(config.regime_tributario),simples=SIMPLES.includes(regime),mei=regime==='mei'

 // Emitente: o provedor tem o cadastro completo; conferimos o que muda a nota.
 if(!input.config)error('emitente','Cadastre os dados fiscais da empresa (CNPJ, inscrição estadual, regime e endereço).')
 else{
  if(!validCnpj(config.cnpj))error('emitente.cnpj','CNPJ da empresa ausente ou inválido nos dados fiscais.')
  const ie=digits(config.inscricao_estadual),uf=str(config.endereco_uf).toUpperCase()
  if(!ie)error('emitente.ie','Informe a inscrição estadual da empresa nos dados fiscais (obrigatória na NF-e).')
  else if(ESTADOS[uf]&&!inscricaoEstadualValida(ie,uf))warn('emitente.ie',`A inscrição estadual da empresa (${ie}) não confere com o formato de ${uf}. Confira nos dados fiscais: se estiver errada, a SEFAZ recusa a nota.`)
  if(!/^[A-Z]{2}$/.test(uf))error('emitente.uf','Informe a UF da empresa nos dados fiscais.')
  if(!regime||regime==='outro')error('emitente.regime','Informe o regime tributário da empresa.')
 }
 const emitterUf=str(config.endereco_uf).toUpperCase()

 // Destinatário. Na NFC-e é opcional (consumidor sem identificação); se houver documento, vai.
 const customer=input.customer,document=limparDocumento(customer.documento),isCompany=document.length===14
 const docOk=isCompany?validCnpj(document):validCpf(document)
 const address=customer,uf=str(address.uf).toUpperCase()
 // Sem código IBGE no cadastro, vale a cidade e a UF.
 const cMun=digits(address.codigo_municipio)||codigoMunicipioIbge(str(address.cidade),uf)
 const fullAddress=Boolean(str(address.logradouro)&&str(address.bairro)&&/^\d{7}$/.test(cMun)&&str(address.cidade)&&/^[A-Z]{2}$/.test(uf))
 if(!nfce){
  if(!docOk)error('dest.documento',document?'O CPF ou CNPJ do cliente está errado: confira os números no cadastro.':'O cliente precisa de CPF ou CNPJ no cadastro.')
  if(!str(customer.nome))error('dest.nome','Informe o nome do cliente.')
  if(!fullAddress)error('dest.endereco',str(address.cidade)&&!/^\d{7}$/.test(cMun)?'O endereço do cliente está sem o código do município: confira a cidade, a UF e o CEP no cadastro.':'Complete o endereço do cliente (logradouro, bairro, cidade, UF e CEP).')
 }else if(document&&!docOk)error('dest.documento','O CPF ou CNPJ do cliente está errado: confira os números no cadastro.')
 const indicator=isCompany?(IE_INDICATOR[str(customer.indicador_inscricao_estadual)]??(digits(customer.inscricao_estadual)?1:9)):9
 if(!nfce&&indicator===1&&!digits(customer.inscricao_estadual))error('dest.ie','O cliente é contribuinte do ICMS, mas está sem inscrição estadual no cadastro.')
 else if(!nfce&&indicator===1&&ESTADOS[uf]&&!inscricaoEstadualValida(customer.inscricao_estadual,uf))warn('dest.ie',`A inscrição estadual do cliente (${str(customer.inscricao_estadual)}) não confere com o formato de ${uf}. Confira no cadastro: se estiver errada, a SEFAZ recusa a nota.`)
 const interestadual=!nfce&&Boolean(uf&&emitterUf&&uf!==emitterUf)
 if(interestadual&&indicator===2&&SEM_ISENTO_DE_IE.includes(uf))error('dest.indicadorIE',`A SEFAZ de ${uf} não aceita cliente "contribuinte isento de IE" em venda de outro estado: marque o cliente como não contribuinte (ou informe a inscrição estadual) no cadastro.`)
 if(nfce&&uf&&emitterUf&&uf!==emitterUf)warn('dest.uf','A NFC-e é só para venda presencial no estado; para outro estado use a NF-e.')
 const consumidorFinal=nfce||indicator===9?1:0

 // IBS/CBS. Regime normal: obrigatório por lei desde 03/08/2026, mas a SEFAZ só recusa a falta em homologação (rejeição
 // 1115). Simples (CRT 1 = simples_nacional, CRT 2 = excesso de sublimite): a partir de 01/03/2027, por item com código
 // de atividade do Simples; com regime regular (tipoRegimeIbsCbs 1) vai como no normal.
 // MEI nunca leva esses campos. Produto sem classificação usa a padrão da empresa.
 const crt2=regime==='simples_nacional_excesso',regular=simples&&config.ibscbs_regime_regular===true
 const simplesConfigured=regular||(config.aliquota_cbs_simples!=null&&(crt2||config.aliquota_ibs_simples!=null))
 const simplesRtc=simples&&(input.hoje>=COBRANCA_IBSCBS_DESDE||simplesConfigured)
 const rates=ibsCbsRates(input.hoje,{cbs:config.aliquota_cbs,ibsEstadual:config.aliquota_ibs_estadual,ibsMunicipal:config.aliquota_ibs_municipal})
 const pct=(value:unknown)=>Math.round(Number(value)*10000)/10000
 const semIbsCbs:string[]=[]
 const ibsCbsFor=(product:Row,label:string,index:number)=>{
  if(mei||(simples&&!simplesRtc))return null
  const own=digits(product.ibscbs_classificacao)
  const cClassTrib=own||digits(config.ibscbs_classificacao_padrao),cst=own?digits(product.ibscbs_cst):digits(config.ibscbs_cst_padrao)
  if(!cClassTrib&&!cst){
   if(simplesRtc)error(`itens[${index}].ibscbs`,`Informe a classificação do IBS/CBS no produto ${label} ou a padrão nos dados fiscais (${regular?'obrigatória para quem recolhe pelo regime regular':'obrigatória para o Simples a partir de 01/03/2027'}).`)
   else if(!simples)semIbsCbs.push(label)
   return null
  }
  if(cst.length!==3||cClassTrib.length!==6){error(`itens[${index}].ibscbs`,`Complete o CST (3 dígitos) e a classificação (6 dígitos) do IBS/CBS no produto ${label}.`);return null}
  const official=findIbsCbsClassification(cClassTrib)
  if(!official)error(`itens[${index}].ibscbs`,`A classificação ${cClassTrib} do produto ${label} não está na tabela oficial do IBS/CBS.`)
  else if(official.cst!==cst)error(`itens[${index}].ibscbs`,`A classificação ${cClassTrib} do produto ${label} é do CST ${official.cst}, não ${cst}.`)
  else if(!official.nfe)error(`itens[${index}].ibscbs`,`A classificação ${cClassTrib} do produto ${label} não é aceita na NF-e/NFC-e.`)
  if(!IBSCBS_TAXED_CST.includes(cst))return {cst,cClassTrib}
  if(rates.cbs==null||rates.ibsEstadual==null||rates.ibsMunicipal==null){
   error('ibscbs.aliquotas','Informe nos dados fiscais as alíquotas do IBS e da CBS deste ano (a lei não fixa um valor único).');return {cst,cClassTrib}
  }
  const cbs=simples&&crt2&&!regular?0:rates.cbs
  const group:Row={cst,cClassTrib,aliquotaIbsEstadual:pct(rates.ibsEstadual),aliquotaIbsMunicipal:pct(rates.ibsMunicipal),aliquotaCbs:pct(cbs)}
  if(simples&&!regular){
   if(config.aliquota_cbs_simples==null||(!crt2&&config.aliquota_ibs_simples==null))
    error('ibscbs.simples',`Informe nos dados fiscais ${crt2?'o percentual da CBS':'os percentuais do IBS e da CBS'} dentro do Simples (conforme a faixa do anexo).`)
   else group.tributacaoSimples={...(crt2?{}:{aliquotaIbsSimples:pct(config.aliquota_ibs_simples)}),aliquotaCbsSimples:pct(config.aliquota_cbs_simples)}
  }
  return group
 }

 // DIFAL: consumidor final não contribuinte de outro estado. Não vale para o Simples (CRT 1) e o MEI; no excesso de
 // sublimite (CRT 2) vale. Só a regra fiscal traz as alíquotas, então sem ela a nota sairia sem o imposto.
 const exigeDifal=!devolucao&&interestadual&&indicator===9&&!mei&&regime!=='simples_nacional'
 // Itens: só produtos. Serviços da mesma venda saem na nota de serviço.
 const products=input.items.filter(item=>item.produto&&!item.servico)
 if(products.length<input.items.length)warn('itens','A venda também tem serviços: eles ficam fora desta nota e saem na nota de serviço.')
 if(!products.length)error('itens','A venda não tem produtos para a nota.')
 const gross=products.map(item=>money(item.quantidade*item.valor_unitario))
 const ownDiscount=products.reduce((sum,item)=>sum+Number(item.desconto||0),0)
 const productsTarget=money(input.sale.total-Number(input.sale.frete||0))
 const headerDiscount=money(gross.reduce((a,b)=>a+b,0)-ownDiscount-productsTarget)
 if(headerDiscount<-0.01&&products.length===input.items.length)error('valores','O total da venda é maior que a soma dos itens. Confira a venda.')
 const applied:Array<{item:number;regra_id:string;nome:string}>=[]
 let taxExtra=0
 const semDifal:string[]=[]
 // Venda mista: o desconto da venda inteira se divide por todos os itens, e a nota leva só a parte dos produtos.
 const mixed=products.length<input.items.length
 const mixedShares=mixed?spreadDiscount(input.items.map(item=>money(item.quantidade*item.valor_unitario)),saleHeaderDiscount(input.items,input.sale.total,Number(input.sale.frete||0))):[]
 const shares=mixed?mixedShares.filter((_,index)=>input.items[index].produto&&!input.items[index].servico):spreadDiscount(gross,Math.max(0,headerDiscount))
 const items=products.map((item,index)=>{
  const rule=matchFiscalRule(input.rules??[],{operacao:devolucao?(devolucao.tipo==='venda'?'devolucao_venda':'devolucao_compra'):'venda',interestadual,uf,
   contribuinte:indicator===1,ncm:digits(item.produto?.ncm),produtoId:item.produto?.id})
  if(rule)applied.push({item:index,regra_id:String(rule.id),nome:str(rule.nome)})
  const product=productWithRule(item.produto||{},rule),name=str(product.nome)||item.descricao,label=`"${name}"`
  const ncm=digits(product.ncm),cfop=digits(product.cfop),cst=digits(product.cst_icms),csosn=digits(product.csosn),cest=digits(product.cest)
  if(ncm.length!==8)error(`itens[${index}].ncm`,`Informe o NCM (8 dígitos) no produto ${label}.`)
  else if(!ncmExiste(ncm))warn(`itens[${index}].ncm`,`O NCM ${ncm} do produto ${label} não está na tabela oficial de ${NCM_VIGENCIA}. Confira o código: se não existir, a SEFAZ recusa a nota.`)
  if(!devolucao&&!/^[5-7]\d{3}$/.test(cfop))error(`itens[${index}].cfop`,`Informe o CFOP de venda (ex.: 5102) no produto ${label}.`)
  const st=csosn==='500'||cst==='60'||['5401','5403','5405','6401','6403','6404'].includes(cfop)
  const ref=devolucao?.referencias[index]??null
  if(devolucao&&!ref)error(`itens[${index}].nfeReferenciada`,`O produto ${label} não está na nota original: não dá para devolvê-lo nesta nota.`)
  if(simples||mei){
   if(!/^\d{3}$/.test(csosn))error(`itens[${index}].csosn`,`Informe o CSOSN (ex.: 102) no produto ${label}: a empresa é do ${mei?'MEI':'Simples Nacional'}.`)
   else if(nfce&&!NFCE_CSOSN.includes(csosn))error(`itens[${index}].csosn`,`O CSOSN ${csosn} do produto ${label} não é aceito na NFC-e (use 102, 103, 300, 400 ou 500).`)
  }else{
   if(!/^\d{2}$/.test(cst))error(`itens[${index}].cst`,`Informe o CST do ICMS (ex.: 00) no produto ${label}: a empresa é do regime normal.`)
   else if(CST_COM_ALIQUOTA.includes(cst)&&product.aliquota_icms==null)error(`itens[${index}].aliquotaIcms`,`Informe a alíquota de ICMS no produto ${label} (exigida no CST ${cst}).`)
  }
  // Tributado por inteiro (CST 00) não leva código de benefício nem redução (rejeição 928).
  const beneficio=cst==='00'&&!simples&&!mei?'':str(product.codigo_beneficio_fiscal).toUpperCase(),reducao=product.reducao_base_icms==null?null:Number(product.reducao_base_icms)
  if(!simples&&!mei&&cst==='00'&&(str(product.codigo_beneficio_fiscal)||reducao))warn(`itens[${index}].cst`,`O produto ${label} tem redução da base ou código de benefício fiscal, mas o CST 00 é de tributação integral: a nota sai sem eles. Se há benefício, confira o CST com o contador.`)
  if(!simples&&!mei&&!beneficio&&CST_COM_BENEFICIO.includes(cst)&&ESTADOS[emitterUf]?.beneficioFiscal)warn(`itens[${index}].codigoBeneficio`,`O produto ${label} está com CST ${cst} e sem código de benefício fiscal: a SEFAZ de ${emitterUf} pode recusar a nota. Peça o código ao contador.`)
  const ibscbs=ibsCbsFor(product,label,index)
  const atividade=simplesRtc?(digits(product.codigo_atividade_simples)||digits(config.codigo_atividade_simples_padrao)):''
  if(simplesRtc&&!SIMPLES_ACTIVITY.includes(atividade))error(`itens[${index}].codigoAtividadeSimples`,`Informe o código de atividade do Simples no produto ${label} ou o padrão nos dados fiscais (ex.: 01 para revenda).`)
  const codigoBarras=digits(product.codigo_barras),ean=gtinValido(codigoBarras)&&!codigoInterno(codigoBarras)?codigoBarras:''
  if(codigoBarras&&!ean)warn(`itens[${index}].ean`,`O código de barras do produto ${label} (${codigoBarras}) ${codigoInterno(codigoBarras)?'é de uso interno da loja':'está errado'}: a nota sai como "SEM GTIN".`)
  const unit=str(product.unidade_medida).toUpperCase().slice(0,6)||'UN'
  const pisCofins=digits(product.cst_pis_cofins)
  const discount=money(Number(item.desconto||0)+shares[index])
  const ruled=ruleItemFields(rule,{net:money(gross[index]-discount),cst,csosn:simples||mei?csosn:'',aliquotaIcms:product.aliquota_icms==null?null:Number(product.aliquota_icms),reducaoIcms:['20','70','90'].includes(cst)||csosn==='900'?reducao??0:0,nfce,
   difalAplicavel:interestadual&&consumidorFinal===1&&indicator===9,label})
  for(const message of ruled.errors)error(`itens[${index}].regra`,message)
  taxExtra+=ruled.extra
  if(exigeDifal&&!ruled.fields.gerarDifal&&!SEM_DIFAL.includes(simples?csosn:cst))semDifal.push(label)
  return {codigo:str(product.sku)||str(product.codigo)||String(product.id??index+1),descricao:item.descricao.slice(0,120)||name.slice(0,120),ncm,cfop:devolucao?returnCfop(devolucao.tipo,cfop||'5102',interestadual,st):cfopFor(cfop,interestadual),
   unidade:unit,quantidade:item.quantidade,valorUnitario:item.valor_unitario,valorTotal:gross[index],...(discount>0?{desconto:discount}:{}),
   ...(ean?{ean}:{}),origem:Number(/^[0-8]$/.test(str(product.origem))?product.origem:0),
   ...(simples||mei?{csosn}:{cst}),...(product.aliquota_icms!=null?{aliquotaIcms:Number(product.aliquota_icms)}:{}),
   ...(beneficio?{codigoBeneficio:beneficio}:{}),...(reducao?{percentualReducaoBc:reducao}:{}),...(cest.length===7?{cest}:{}),...(pisCofins.length===2?{cstPis:pisCofins,cstCofins:pisCofins}:{}),...(ibscbs?{ibscbs}:{}),...(simplesRtc&&atividade?{codigoAtividadeSimples:atividade}:{}),...(ref?{nfeReferenciada:ref}:{}),
   ...ruled.fields,...(devolucao&&rule?.cfop?{cfop:str(rule.cfop)}:{})}
 })
 if(devolucao?.tipo==='compra'&&(simples||mei))warn('itens.csosn','Devolução de compra no Simples: confira com o contador o CSOSN (em geral 900) e o ICMS destacado na nota do fornecedor.')
 if(simples&&!simplesRtc&&products.length)warn('ibscbs','Empresa do Simples: o IBS e a CBS passam a ser obrigatórios na nota em 01/03/2027. Configure nos dados fiscais a classificação padrão e as alíquotas do Simples para já emitir com eles.')
 if(semIbsCbs.length)warn('ibscbs',`A nota sai sem IBS/CBS, que a lei já exige do regime normal: falta a classificação em ${semIbsCbs.slice(0,5).join(', ')}${semIbsCbs.length>5?` e mais ${semIbsCbs.length-5}`:''}. Informe no produto ou a padrão nos dados fiscais (em homologação a SEFAZ recusa a nota sem ela).`)

 // Pagamento e cobrança. Parcelas futuras de uma venda a prazo viram a duplicata da NF-e.
 const productsTotal=money(gross.reduce((a,b)=>a+b,0)-items.reduce((sum,item)=>sum+Number(item.desconto||0),0))
 const noteTotal=money(productsTotal+Number(input.sale.frete||0)+taxExtra)
 if(nfce&&!document&&noteTotal>=NFCE_LIMITE_SEM_CLIENTE)error('dest.documento','NFC-e a partir de R$ 10.000,00 precisa do CPF ou CNPJ do cliente. Identifique o cliente na venda.')
 if(taxExtra>0&&!devolucao)warn('totais',`O IPI e o ICMS-ST das regras fiscais somam ${taxExtra.toFixed(2).replace('.',',')} ao total da nota, que fica maior que o total da venda. Confira o preço com o contador.`)
 const future=input.parcels.filter(parcel=>parcel.vencimento>input.hoje)
 const method=input.paymentMethod||input.parcels.find(parcel=>parcel.metodo)?.metodo||null
 const tipo=method&&PAYMENT[method]?PAYMENT[method]:future.length?'14':'99'
 const recebidos=devolucao?null:input.pagamentos?.length?input.pagamentos:null,troco=money((recebidos??[]).reduce((sum,item)=>sum+(item.troco||0),0))
 if(recebidos){const pago=money(recebidos.reduce((sum,item)=>sum+item.valor,0)-troco)
  if(Math.abs(pago-noteTotal)>=0.005)error('pagamentos',`Os pagamentos da venda (R$ ${pago.toFixed(2).replace('.',',')}) não fecham com o total da nota (R$ ${noteTotal.toFixed(2).replace('.',',')}). Se há IPI ou ICMS-ST, inclua-os no preço.`)}
 const pagamentos=recebidos?recebidos.map(item=>{const codigo=item.codigo||TPAG_PDV[item.tipo]||PAYMENT[item.tipo]||'99'
  return {tipoPagamento:codigo,valor:money(item.valor),valorInformado:true,...(codigo==='99'?{descricaoPagamento:'Outros'}:{}),...(item.bandeira?{bandeira:item.bandeira}:{}),...(item.autorizacao?{autorizacao:item.autorizacao}:{})}})
  :devolucao?[{tipoPagamento:'90',valor:0}]:[{tipoPagamento:nfce&&tipo==='14'?'05':tipo,valor:noteTotal,...((nfce&&tipo==='14'?'05':tipo)==='99'?{descricaoPagamento:'A combinar'}:{})}]
 const parcelSum=money(input.parcels.reduce((sum,parcel)=>sum+parcel.valor,0))
 const cobranca=!devolucao&&!nfce&&!recebidos&&future.length&&Math.abs(parcelSum-noteTotal)<=0.05?{fatura:{numero:str(input.sale.numero).slice(0,60)||input.referencia.slice(-20),valorOriginal:noteTotal,desconto:0,valorLiquido:noteTotal},
  parcelas:input.parcels.map((parcel,index)=>({numero:String(index+1).padStart(3,'0'),vencimento:parcel.vencimento,valor:parcel.valor}))}:null

 // Transporte (só NF-e).
 const freightMode=FREIGHT[str(input.sale.modalidade_frete)]??(Number(input.sale.frete||0)>0?0:9)
 const carrier=input.carrier,carrierDoc=limparDocumento(carrier?.documento)
 if(!nfce&&carrier&&carrierDoc&&!validCpf(carrierDoc)&&!validCnpj(carrierDoc))warn('transportadora','O CPF ou CNPJ da transportadora está errado: a nota sai sem ela. Confira o cadastro.')
 const volumes=Number(input.sale.volumes||0)
 const transporte={modalidadeFrete:nfce?9:freightMode,
  ...(!nfce&&carrier&&(validCpf(carrierDoc)||validCnpj(carrierDoc))?{transportadora:{...(carrierDoc.length===14?{cnpj:carrierDoc}:{cpf:carrierDoc}),nome:str(carrier.nome).slice(0,60),
   ...(digits(carrier.inscricao_estadual)?{ie:digits(carrier.inscricao_estadual)}:{}),...(str(carrier.logradouro)?{endereco:str(carrier.logradouro).slice(0,60)}:{}),
   ...(str(carrier.cidade)?{cidade:str(carrier.cidade).slice(0,60)}:{}),...(/^[A-Z]{2}$/.test(str(carrier.uf).toUpperCase())?{uf:str(carrier.uf).toUpperCase()}:{})}}:{}),
  ...(!nfce&&volumes>0?{volumes:[{quantidade:volumes,...(str(input.sale.especie_volumes)?{especie:str(input.sale.especie_volumes).slice(0,60)}:{}),
   ...(Number(input.sale.peso_liquido)>0?{pesoLiquido:Number(input.sale.peso_liquido)}:{}),...(Number(input.sale.peso_bruto)>0?{pesoBruto:Number(input.sale.peso_bruto)}:{})}]}:{})}

 const dest=docOk&&(fullAddress||nfce)?{...(isCompany?{cnpj:document}:{cpf:document}),...(str(customer.nome)?{nome:str(customer.nome).slice(0,60)}:{}),
  ...(indicator===1&&digits(customer.inscricao_estadual)?{ie:digits(customer.inscricao_estadual)}:{}),indicadorIE:indicator,
  ...(str(customer.email)?{email:str(customer.email).slice(0,60)}:{}),...(digits(customer.telefone).length>=6?{telefone:digits(customer.telefone).slice(0,14)}:{}),
  ...(fullAddress?{endereco:{logradouro:str(address.logradouro).slice(0,60),numero:str(address.numero).slice(0,60)||'SN',...(str(address.complemento)?{complemento:str(address.complemento).slice(0,60)}:{}),
   bairro:str(address.bairro).slice(0,60),codigoMunicipio:Number(cMun),cidade:str(address.cidade).slice(0,60),uf,...(digits(address.cep).length===8?{cep:digits(address.cep)}:{})}}:{})}:null

 const outros=money(Math.min(Number(input.sale.acrescimo||0),Number(input.sale.frete||0))),frete=money(Number(input.sale.frete||0)-outros)
 // Venda pela internet. Na devolução, a nota volta ao padrão (não presencial, sem intermediador).
 const presencaVenda=Number(input.sale.presenca_comprador),presenca=nfce?1:!devolucao&&[1,2,3,4,5,9].includes(presencaVenda)?presencaVenda:9
 const cnpjIntermediador=limparDocumento(input.sale.intermediador_cnpj),cadastroIntermediador=str(input.sale.intermediador_id).slice(0,60)
 const intermediador=!devolucao&&[2,3,4,9].includes(presenca)&&!nfce&&validCnpj(cnpjIntermediador)&&cadastroIntermediador.length>=2?{cnpj:cnpjIntermediador,cadastro:cadastroIntermediador}:null
 const entregaRow=(input.sale.entrega_endereco&&typeof input.sale.entrega_endereco==='object'?input.sale.entrega_endereco:null) as Row|null
 const entrega=!nfce&&!devolucao&&entregaRow&&docOk?enderecoEntrega(entregaRow,customer,document,warn):null

 // Entrega no próprio estado da empresa: a SEFAZ não pede o DIFAL.
 if(semDifal.length&&entrega?.uf!==emitterUf)warn('difal',`Venda a consumidor final de ${uf} sem o DIFAL (diferença do ICMS entre os estados) em ${semDifal.slice(0,5).join(', ')}${semDifal.length>5?` e mais ${semDifal.length-5}`:''}: a SEFAZ pode recusar a nota. Crie a regra em Configurações › Fiscal e certificado › Regras fiscais, com as alíquotas conferidas pelo contador.`)

 const ruleNature=(input.rules??[]).find(rule=>applied.some(entry=>entry.regra_id===String(rule.id))&&str(rule.natureza_operacao))?.natureza_operacao
 const natureza=(input.naturezaOperacao||str(ruleNature)||(devolucao?(devolucao.tipo==='venda'?'Devolução de venda':'Devolução de compra'):str(config.natureza_operacao_padrao))||'Venda de mercadoria').slice(0,60)
 const infCpl=[devolucao?`${str(input.sale.numero)}, referente à nota ${devolucao.chaves.join(', ')}`:`Pedido ${str(input.sale.numero)}`,input.observacoes,
  ...[...new Set((input.rules??[]).filter(rule=>applied.some(entry=>entry.regra_id===String(rule.id))).map(rule=>str(rule.informacoes_complementares)).filter(Boolean))]].filter(Boolean).join(' | ').slice(0,2000)
 const payload={modelo:input.modelo,...(!nfce&&config.serie_nfe!=null?{serie:Number(config.serie_nfe)}:{}),naturezaOperacao:natureza,tipoOperacao:devolucao?.tipo==='venda'?0:1,finalidade:devolucao?4:1,
  ...(devolucao?{nfesReferenciadas:devolucao.chaves}:{}),...(regular&&simplesRtc?{tipoRegimeIbsCbs:'1'}:{}),
  consumidorFinal,presencaComprador:presenca,...(nfce?{}:{indicadorIntermediador:intermediador?1:0}),...(intermediador?{intermediador}:{}),...(dest?{dest}:{}),...(entrega?{entrega}:{}),items,
  ...(frete>0?{valorFrete:frete}:{}),...(outros>0?{valorOutros:outros}:{}),pagamentos,...(troco>0?{troco}:{}),transporte,...(cobranca?{cobranca}:{}),infCpl}
 return {payload,issues,totais:{produtos:productsTotal,frete:money(Number(input.sale.frete||0)),impostos:money(taxExtra),total:noteTotal},interestadual,regras:applied}
}
