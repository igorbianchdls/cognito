// NF-e (modelo 55) e NFC-e (65) de venda de produtos, montada a partir da venda e dos cadastros. Função pura: recebe o
// que o repositório leu do banco e devolve o pedido do provedor e a lista do que a SEFAZ (ou o provedor) recusaria.
// O emitente (CNPJ, IE, endereço, certificado, CSC) fica na conta da empresa no provedor; aqui só se confere o mínimo.
// Os nomes dos campos são os do provedor atual (Notaas), mas o pedido só sai pelo adaptador.

type Row=Record<string,unknown>
export type NfeIssue={campo:string;mensagem:string;gravidade:'erro'|'aviso'}
export type NfeModel=55|65

const digits=(value:unknown)=>String(value??'').replace(/\D/g,'')
const money=(value:number)=>Math.round(value*100)/100
const str=(value:unknown)=>String(value??'').trim()
const SIMPLES=['simples_nacional','simples_nacional_excesso']
const NFCE_CSOSN=['102','103','300','400','500']
// CST do ICMS em que a alíquota é obrigatória.
const CST_COM_ALIQUOTA=['00','10','20']
// Alíquotas de teste do IBS/CBS em 2026 (LC 214/2025, arts. 343 a 346): CBS 0,9% e IBS 0,1% (estadual).
const IBSCBS_2026={aliquotaCbs:0.9,aliquotaIbsEstadual:0.1,aliquotaIbsMunicipal:0}
const PAYMENT:Record<string,string>={dinheiro:'01',cheque:'02',cartao_credito:'03',cartao_debito:'04',boleto:'15',deposito:'16',pix:'17',transferencia:'18'}
const FREIGHT:Record<string,number>={emitente:0,destinatario:1,terceiros:2,proprio_remetente:3,proprio_destinatario:4,sem_frete:9}
const IE_INDICATOR:Record<string,number>={contribuinte:1,contribuinte_isento:2,nao_contribuinte:9}

export type NfeInput={
 modelo:NfeModel;referencia:string;config:Row|null
 sale:{numero:unknown;total:number;frete:number;modalidade_frete?:unknown;volumes?:unknown;especie_volumes?:unknown;peso_bruto?:unknown;peso_liquido?:unknown;observacoes?:unknown}
 customer:Row;carrier?:Row|null
 items:Array<{descricao:string;quantidade:number;valor_unitario:number;desconto:number;produto:Row|null;servico?:boolean}>
 parcels:Array<{numero:number;vencimento:string;valor:number;metodo?:string|null}>
 paymentMethod?:string|null
 naturezaOperacao?:string;observacoes?:string;hoje:string
}

/** CFOP do cadastro é o da venda no estado (5xxx); para outro estado a nota usa 6xxx. */
export function cfopFor(cfop:string,interestadual:boolean){
 if(!/^[5-7]\d{3}$/.test(cfop))return cfop
 return interestadual&&cfop.startsWith('5')?'6'+cfop.slice(1):!interestadual&&cfop.startsWith('6')?'5'+cfop.slice(1):cfop
}

/** Desconto do cabeçalho da venda repartido pelos itens, proporcional ao valor bruto (o último leva a sobra). */
export function spreadDiscount(gross:number[],discount:number){
 const total=gross.reduce((sum,value)=>sum+value,0)
 if(total<=0||discount<=0)return gross.map(()=>0)
 let left=money(discount)
 return gross.map((value,index)=>{
  if(index===gross.length-1)return money(left)
  const part=money(discount*value/total);left=money(left-part);return part
 })
}

export function buildNfePayload(input:NfeInput){
 const issues:NfeIssue[]=[]
 const error=(campo:string,mensagem:string)=>issues.push({campo,mensagem,gravidade:'erro'})
 const warn=(campo:string,mensagem:string)=>issues.push({campo,mensagem,gravidade:'aviso'})
 const nfce=input.modelo===65
 const config=input.config||{}
 const regime=str(config.regime_tributario),simples=SIMPLES.includes(regime),mei=regime==='mei',normal=!simples&&!mei

 // Emitente: o provedor tem o cadastro completo; conferimos o que muda a nota.
 if(!input.config)error('emitente','Cadastre os dados fiscais da empresa (CNPJ, inscrição estadual, regime e endereço).')
 else{
  if(digits(config.cnpj).length!==14)error('emitente.cnpj','CNPJ da empresa ausente nos dados fiscais.')
  if(!digits(config.inscricao_estadual))error('emitente.ie','Informe a inscrição estadual da empresa nos dados fiscais (obrigatória na NF-e).')
  if(!/^[A-Z]{2}$/.test(str(config.endereco_uf).toUpperCase()))error('emitente.uf','Informe a UF da empresa nos dados fiscais.')
  if(!regime||regime==='outro')error('emitente.regime','Informe o regime tributário da empresa.')
 }
 const emitterUf=str(config.endereco_uf).toUpperCase()

 // Destinatário. Na NFC-e é opcional (consumidor sem identificação); se houver documento, vai.
 const customer=input.customer,document=digits(customer.documento),isCompany=document.length===14
 const docOk=document.length===11||document.length===14
 const address=customer,uf=str(address.uf).toUpperCase(),cMun=digits(address.codigo_municipio)
 const fullAddress=Boolean(str(address.logradouro)&&str(address.bairro)&&/^\d{7}$/.test(cMun)&&str(address.cidade)&&/^[A-Z]{2}$/.test(uf))
 if(!nfce){
  if(!docOk)error('dest.documento','O cliente precisa de CPF ou CNPJ no cadastro.')
  if(!str(customer.nome))error('dest.nome','Informe o nome do cliente.')
  if(!fullAddress)error('dest.endereco',str(address.cidade)&&!/^\d{7}$/.test(cMun)?'O endereço do cliente está sem o código do município: confira o CEP no cadastro.':'Complete o endereço do cliente (logradouro, bairro, cidade, UF e CEP).')
 }else if(document&&!docOk)error('dest.documento','O CPF/CNPJ do cliente está incompleto.')
 const indicator=isCompany?(IE_INDICATOR[str(customer.indicador_inscricao_estadual)]??(digits(customer.inscricao_estadual)?1:9)):9
 if(!nfce&&indicator===1&&!digits(customer.inscricao_estadual))error('dest.ie','O cliente é contribuinte do ICMS, mas está sem inscrição estadual no cadastro.')
 const interestadual=!nfce&&Boolean(uf&&emitterUf&&uf!==emitterUf)
 if(nfce&&uf&&emitterUf&&uf!==emitterUf)warn('dest.uf','A NFC-e é só para venda presencial no estado; para outro estado use a NF-e.')
 const consumidorFinal=nfce||indicator===9?1:0

 // Itens: só produtos. Serviços da mesma venda saem na nota de serviço.
 const products=input.items.filter(item=>item.produto&&!item.servico)
 if(products.length<input.items.length)warn('itens','A venda também tem serviços: eles ficam fora desta nota e saem na nota de serviço.')
 if(!products.length)error('itens','A venda não tem produtos para a nota.')
 const gross=products.map(item=>money(item.quantidade*item.valor_unitario))
 const ownDiscount=products.reduce((sum,item)=>sum+Number(item.desconto||0),0)
 const productsTarget=money(input.sale.total-Number(input.sale.frete||0))
 const headerDiscount=money(gross.reduce((a,b)=>a+b,0)-ownDiscount-productsTarget)
 if(headerDiscount<-0.01&&products.length===input.items.length)error('valores','O total da venda é maior que a soma dos itens. Confira a venda.')
 const shares=spreadDiscount(gross,products.length===input.items.length?Math.max(0,headerDiscount):0)
 const items=products.map((item,index)=>{
  const product=item.produto||{},name=str(product.nome)||item.descricao,label=`"${name}"`
  const ncm=digits(product.ncm),cfop=digits(product.cfop),cst=digits(product.cst_icms),csosn=digits(product.csosn),cest=digits(product.cest)
  if(ncm.length!==8)error(`itens[${index}].ncm`,`Informe o NCM (8 dígitos) no produto ${label}.`)
  if(!/^[5-7]\d{3}$/.test(cfop))error(`itens[${index}].cfop`,`Informe o CFOP de venda (ex.: 5102) no produto ${label}.`)
  if(simples||mei){
   if(!/^\d{3}$/.test(csosn))error(`itens[${index}].csosn`,`Informe o CSOSN (ex.: 102) no produto ${label}: a empresa é do ${mei?'MEI':'Simples Nacional'}.`)
   else if(nfce&&!NFCE_CSOSN.includes(csosn))error(`itens[${index}].csosn`,`O CSOSN ${csosn} do produto ${label} não é aceito na NFC-e (use 102, 103, 300, 400 ou 500).`)
  }else{
   if(!/^\d{2}$/.test(cst))error(`itens[${index}].cst`,`Informe o CST do ICMS (ex.: 00) no produto ${label}: a empresa é do regime normal.`)
   else if(CST_COM_ALIQUOTA.includes(cst)&&product.aliquota_icms==null)error(`itens[${index}].aliquotaIcms`,`Informe a alíquota de ICMS no produto ${label} (exigida no CST ${cst}).`)
  }
  const ibscbsCst=digits(product.ibscbs_cst),cClassTrib=digits(product.ibscbs_classificacao)
  // IBS/CBS: destacado no regime normal desde 2026; Simples e MEI só a partir de 2027 (MEI nunca no campo próprio).
  const ibscbs=normal&&ibscbsCst.length===3&&cClassTrib.length===6?{cst:ibscbsCst,cClassTrib,...(ibscbsCst==='000'?IBSCBS_2026:{})}:null
  if(normal&&!ibscbs&&(ibscbsCst||cClassTrib))error(`itens[${index}].ibscbs`,`Complete o CST (3 dígitos) e a classificação (6 dígitos) do IBS/CBS no produto ${label}.`)
  const ean=digits(product.codigo_barras),unit=str(product.unidade_medida).toUpperCase().slice(0,6)||'UN'
  const pisCofins=digits(product.cst_pis_cofins)
  const discount=money(Number(item.desconto||0)+shares[index])
  return {codigo:str(product.sku)||str(product.codigo)||String(product.id??index+1),descricao:item.descricao.slice(0,120)||name.slice(0,120),ncm,cfop:cfopFor(cfop,interestadual),
   unidade:unit,quantidade:item.quantidade,valorUnitario:item.valor_unitario,valorTotal:gross[index],...(discount>0?{desconto:discount}:{}),
   ...([8,12,13,14].includes(ean.length)?{ean}:{}),origem:Number(/^[0-8]$/.test(str(product.origem))?product.origem:0),
   ...(simples||mei?{csosn}:{cst,...(product.aliquota_icms!=null?{aliquotaIcms:Number(product.aliquota_icms)}:{})}),
   ...(cest.length===7?{cest}:{}),...(pisCofins.length===2?{cstPis:pisCofins,cstCofins:pisCofins}:{}),...(ibscbs?{ibscbs}:{})}
 })
 if(simples&&products.some(item=>item.produto?.ibscbs_classificacao))warn('ibscbs','Empresa do Simples: a classificação do IBS/CBS dos produtos fica guardada e passa a ir na nota em 2027.')

 // Pagamento e cobrança. Parcelas futuras de uma venda a prazo viram a duplicata da NF-e.
 const productsTotal=money(gross.reduce((a,b)=>a+b,0)-items.reduce((sum,item)=>sum+Number(item.desconto||0),0))
 const noteTotal=money(productsTotal+Number(input.sale.frete||0))
 const future=input.parcels.filter(parcel=>parcel.vencimento>input.hoje)
 const method=input.paymentMethod||input.parcels.find(parcel=>parcel.metodo)?.metodo||null
 const tipo=method&&PAYMENT[method]?PAYMENT[method]:future.length?'14':'99'
 const pagamentos=[{tipoPagamento:nfce&&tipo==='14'?'05':tipo,valor:noteTotal,...((nfce&&tipo==='14'?'05':tipo)==='99'?{descricaoPagamento:'A combinar'}:{})}]
 const parcelSum=money(input.parcels.reduce((sum,parcel)=>sum+parcel.valor,0))
 const cobranca=!nfce&&future.length&&Math.abs(parcelSum-noteTotal)<=0.05?{fatura:{numero:str(input.sale.numero).slice(0,60)||input.referencia.slice(-20),valorOriginal:noteTotal,desconto:0,valorLiquido:noteTotal},
  parcelas:input.parcels.map((parcel,index)=>({numero:String(index+1).padStart(3,'0'),vencimento:parcel.vencimento,valor:parcel.valor}))}:null

 // Transporte (só NF-e).
 const freightMode=FREIGHT[str(input.sale.modalidade_frete)]??(Number(input.sale.frete||0)>0?0:9)
 const carrier=input.carrier,carrierDoc=digits(carrier?.documento)
 const volumes=Number(input.sale.volumes||0)
 const transporte={modalidadeFrete:nfce?9:freightMode,
  ...(!nfce&&carrier&&(carrierDoc.length===11||carrierDoc.length===14)?{transportadora:{...(carrierDoc.length===14?{cnpj:carrierDoc}:{cpf:carrierDoc}),nome:str(carrier.nome).slice(0,60),
   ...(digits(carrier.inscricao_estadual)?{ie:digits(carrier.inscricao_estadual)}:{}),...(str(carrier.logradouro)?{endereco:str(carrier.logradouro).slice(0,60)}:{}),
   ...(str(carrier.cidade)?{cidade:str(carrier.cidade).slice(0,60)}:{}),...(/^[A-Z]{2}$/.test(str(carrier.uf).toUpperCase())?{uf:str(carrier.uf).toUpperCase()}:{})}}:{}),
  ...(!nfce&&volumes>0?{volumes:[{quantidade:volumes,...(str(input.sale.especie_volumes)?{especie:str(input.sale.especie_volumes).slice(0,60)}:{}),
   ...(Number(input.sale.peso_liquido)>0?{pesoLiquido:Number(input.sale.peso_liquido)}:{}),...(Number(input.sale.peso_bruto)>0?{pesoBruto:Number(input.sale.peso_bruto)}:{})}]}:{})}

 const dest=docOk&&(fullAddress||nfce)?{...(isCompany?{cnpj:document}:{cpf:document}),...(str(customer.nome)?{nome:str(customer.nome).slice(0,60)}:{}),
  ...(indicator===1&&digits(customer.inscricao_estadual)?{ie:digits(customer.inscricao_estadual)}:{}),indicadorIE:indicator,
  ...(str(customer.email)?{email:str(customer.email).slice(0,60)}:{}),...(digits(customer.telefone).length>=6?{telefone:digits(customer.telefone).slice(0,14)}:{}),
  ...(fullAddress?{endereco:{logradouro:str(address.logradouro).slice(0,60),numero:str(address.numero).slice(0,60)||'SN',...(str(address.complemento)?{complemento:str(address.complemento).slice(0,60)}:{}),
   bairro:str(address.bairro).slice(0,60),codigoMunicipio:Number(cMun),cidade:str(address.cidade).slice(0,60),uf,...(digits(address.cep).length===8?{cep:digits(address.cep)}:{})}}:{})}:null

 const natureza=(input.naturezaOperacao||str(config.natureza_operacao_padrao)||'Venda de mercadoria').slice(0,60)
 const infCpl=[`Pedido ${str(input.sale.numero)}`,input.observacoes].filter(Boolean).join(' | ').slice(0,2000)
 const payload={modelo:input.modelo,...(!nfce&&config.serie_nfe!=null?{serie:Number(config.serie_nfe)}:{}),naturezaOperacao:natureza,tipoOperacao:1,finalidade:1,
  consumidorFinal,presencaComprador:nfce?1:9,...(nfce?{}:{indicadorIntermediador:0}),...(dest?{dest}:{}),items,
  ...(Number(input.sale.frete||0)>0?{valorFrete:money(Number(input.sale.frete))}:{}),pagamentos,transporte,...(cobranca?{cobranca}:{}),infCpl}
 return {payload,issues,totais:{produtos:productsTotal,frete:money(Number(input.sale.frete||0)),total:noteTotal},interestadual}
}
