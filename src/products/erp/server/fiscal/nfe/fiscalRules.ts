// Regras fiscais (cenários) da NF-e. Função pura: dada a lista de regras ativas da empresa e o contexto do item, escolhe a
// regra mais específica e diz o que muda no item. O que a regra deixa vazio vem do cadastro do produto.
// Especificidade: produto > NCM (quanto mais dígitos, mais específica) > UF de destino > destino/contribuinte. Empate:
// menor prioridade, depois a regra mais antiga.

type Row=Record<string,unknown>
export type FiscalRuleContext={operacao:'venda'|'devolucao_venda'|'devolucao_compra';interestadual:boolean;uf:string;contribuinte:boolean;ncm:string;produtoId:unknown}

const str=(value:unknown)=>String(value??'').trim()
const num=(value:unknown)=>value===null||value===undefined||value===''?null:Number(value)
const money=(value:number)=>Math.round(value*100)/100
// CST/CSOSN em que a nota leva ICMS-ST.
export const ST_CST=['10','30','70','90'],ST_CSOSN=['201','202','203','900']

export function matchFiscalRule(rules:Row[],ctx:FiscalRuleContext):Row|null{
 const candidates=rules.filter(rule=>rule.ativo!==false&&!rule.excluido_em&&str(rule.operacao||'venda')===ctx.operacao
  &&(!rule.destino||rule.destino===(ctx.interestadual?'outro_estado':'mesmo_estado'))
  &&(!rule.uf_destino||str(rule.uf_destino)===ctx.uf)
  &&(!rule.contribuinte||rule.contribuinte===(ctx.contribuinte?'contribuinte':'nao_contribuinte'))
  &&(!rule.ncm_prefixo||ctx.ncm.startsWith(str(rule.ncm_prefixo)))
  &&(!rule.produto_id||String(rule.produto_id)===String(ctx.produtoId)))
 const score=(rule:Row)=>(rule.produto_id?1000:0)+(rule.ncm_prefixo?str(rule.ncm_prefixo).length*10:0)+(rule.uf_destino?5:0)+(rule.destino?3:0)+(rule.contribuinte?3:0)
 return candidates.sort((a,b)=>score(b)-score(a)||Number(a.prioridade??100)-Number(b.prioridade??100)||Number(a.id)-Number(b.id))[0]??null
}

/** Produto com o que a regra define por cima do cadastro (CFOP, ICMS, PIS/COFINS, IBS/CBS). */
export function productWithRule(product:Row,rule:Row|null):Row{
 if(!rule)return product
 const pick=(key:string,from=key)=>rule[from]!=null&&rule[from]!==''?{[key]:rule[from]}:{}
 return {...product,...pick('cfop'),...pick('cst_icms'),...pick('csosn'),...pick('aliquota_icms'),...pick('reducao_base_icms'),...pick('codigo_beneficio_fiscal'),
  ...(rule.ibscbs_classificacao?{ibscbs_cst:rule.ibscbs_cst,ibscbs_classificacao:rule.ibscbs_classificacao}:{})}
}

/**
 * Campos do item que só a regra traz: ICMS-ST (base e valor calculados: (valor + IPI) × (1 + MVA) × (1 − redução) ×
 * alíquota ST − ICMS próprio), DIFAL (o provedor calcula com as alíquotas), IPI e PIS/COFINS com alíquota.
 */
export function ruleItemFields(rule:Row|null,item:{net:number;cst:string;csosn:string;aliquotaIcms:number|null;reducaoIcms?:number;nfce:boolean;difalAplicavel:boolean;label:string}){
 const fields:Row={},errors:string[]=[]
 let extra=0
 if(!rule)return {fields,errors,extra}
 const name=`a regra "${str(rule.nome)}"`
 let ipiValue=0
 if(rule.ipi_cst){
  if(item.nfce)errors.push(`IPI não vai na NFC-e (${name}, produto ${item.label}). Use a NF-e.`)
  const aliquota=num(rule.ipi_aliquota)??0
  ipiValue=money(item.net*aliquota/100)
  fields.ipi={cst:str(rule.ipi_cst),codigoEnquadramento:str(rule.ipi_enquadramento)||'999',baseCalculo:money(item.net),aliquota,valor:ipiValue}
  extra+=ipiValue
 }
 const mva=num(rule.st_mva),aliqSt=num(rule.st_aliquota)
 if(mva!=null&&aliqSt!=null){
  if(!ST_CST.includes(item.cst)&&!ST_CSOSN.includes(item.csosn))errors.push(`${name} tem ICMS-ST, mas o produto ${item.label} está com ${item.csosn?`CSOSN ${item.csosn}`:`CST ${item.cst}`}, que não é de substituição tributária (use CST 10/30/70/90 ou CSOSN 201/202/203/900).`)
  const reducao=num(rule.st_reducao_bc)??0
  const base=money((item.net+ipiValue)*(1+mva/100)*(1-reducao/100))
  const own=money(money(item.net*(1-(item.reducaoIcms??0)/100))*(item.aliquotaIcms??0)/100)
  const valor=Math.max(0,money(base*aliqSt/100-own))
  Object.assign(fields,{modalidadeBcSt:4,percentualMvaSt:mva,aliquotaIcmsSt:aliqSt,baseCalculoIcmsSt:base,valorIcmsSt:valor,...(reducao>0?{percentualReducaoBcSt:reducao}:{})})
  extra+=valor
 }
 if(rule.difal===true&&item.difalAplicavel)Object.assign(fields,{gerarDifal:true,aliquotaIcmsUfDest:num(rule.aliquota_icms_uf_destino),aliquotaInterestadual:num(rule.aliquota_interestadual),
  ...(num(rule.fcp_uf_destino)?{percentualFcpUfDest:num(rule.fcp_uf_destino)}:{})})
 if(rule.cst_pis)Object.assign(fields,{cstPis:str(rule.cst_pis),...(num(rule.aliquota_pis)!=null?{aliquotaPis:num(rule.aliquota_pis)}:{})})
 if(rule.cst_cofins)Object.assign(fields,{cstCofins:str(rule.cst_cofins),...(num(rule.aliquota_cofins)!=null?{aliquotaCofins:num(rule.aliquota_cofins)}:{})})
 return {fields,errors,extra:money(extra)}
}

/** Modelos prontos para a tela de regras (o usuário confere as alíquotas com o contador antes de salvar). */
export const FISCAL_RULE_TEMPLATES:Array<{id:string;nome:string;descricao:string;regra:Row}>=[
 {id:'simples-revenda-estado',nome:'Simples: revenda no estado',descricao:'CFOP 5102 e CSOSN 102 (sem crédito de ICMS).',
  regra:{nome:'Revenda no estado (Simples)',operacao:'venda',destino:'mesmo_estado',cfop:'5102',csosn:'102'}},
 {id:'simples-revenda-fora',nome:'Simples: revenda para outro estado',descricao:'CFOP 6102 e CSOSN 102.',
  regra:{nome:'Revenda para outro estado (Simples)',operacao:'venda',destino:'outro_estado',cfop:'6102',csosn:'102'}},
 {id:'difal-consumidor',nome:'Consumidor final de outro estado (DIFAL)',descricao:'Não contribuinte em outro estado: gera o DIFAL. Informe a alíquota interna do estado de destino.',
  regra:{nome:'Consumidor final de outro estado (DIFAL)',operacao:'venda',destino:'outro_estado',contribuinte:'nao_contribuinte',difal:true,aliquota_interestadual:12,aliquota_icms_uf_destino:18}},
 {id:'base-reduzida',nome:'ICMS com base reduzida (regime normal)',descricao:'CST 20: informe o percentual de redução, a alíquota e, nos estados que exigem, o código de benefício fiscal.',
  regra:{nome:'ICMS com base reduzida',operacao:'venda',destino:'mesmo_estado',cst_icms:'20',reducao_base_icms:33.33,aliquota_icms:18}},
 {id:'st-substituido',nome:'Mercadoria com ST já recolhida',descricao:'CFOP 5405 e CSOSN 500 (ICMS cobrado antes por substituição).',
  regra:{nome:'Mercadoria com ST já recolhida',operacao:'venda',destino:'mesmo_estado',cfop:'5405',csosn:'500'}},
 {id:'st-substituto',nome:'Venda com ICMS-ST (substituto)',descricao:'CFOP 5401/5403, CST 10 ou CSOSN 201: informe a MVA e a alíquota interna.',
  regra:{nome:'Venda com ICMS-ST',operacao:'venda',destino:'mesmo_estado',cfop:'5403',csosn:'202',st_mva:40,st_aliquota:18,aliquota_icms:18}},
 {id:'presumido-pis-cofins',nome:'Lucro presumido: PIS 0,65% e COFINS 3%',descricao:'Regime cumulativo, CST 01.',
  regra:{nome:'PIS/COFINS cumulativo',operacao:'venda',cst_pis:'01',aliquota_pis:0.65,cst_cofins:'01',aliquota_cofins:3}},
 {id:'real-pis-cofins',nome:'Lucro real: PIS 1,65% e COFINS 7,6%',descricao:'Regime não cumulativo, CST 01.',
  regra:{nome:'PIS/COFINS não cumulativo',operacao:'venda',cst_pis:'01',aliquota_pis:1.65,cst_cofins:'01',aliquota_cofins:7.6}},
 {id:'industria-ipi',nome:'Produção própria com IPI',descricao:'CFOP 5101, IPI tributado (CST 50). Informe a alíquota da TIPI do NCM.',
  regra:{nome:'Produção própria com IPI',operacao:'venda',cfop:'5101',ipi_cst:'50',ipi_enquadramento:'999',ipi_aliquota:5}},
]
