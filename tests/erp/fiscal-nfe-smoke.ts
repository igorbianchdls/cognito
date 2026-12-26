// NF-e/NFC-e, sem rede e sem banco: montagem da nota a partir da venda (destinatário, CFOP no estado e fora
// dele, ICMS por regime, desconto repartido, frete, duplicatas, IBS/CBS) e regras fiscais.
// O XML e a conversa com a SEFAZ ficam em fiscal-sefaz-smoke.ts.
import assert from 'node:assert/strict'
import {buildNfePayload,cfopFor,returnCfop,spreadDiscount,type NfeInput} from '../../src/products/erp/server/fiscal/nfe/nfePayload'
import {FISCAL_RULE_TEMPLATES,matchFiscalRule,ruleItemFields} from '../../src/products/erp/server/fiscal/nfe/fiscalRules'
import {fiscalRuleSchema} from '../../src/products/erp/shared/fiscalRuleContracts'
import {lineTotal} from '../../src/products/erp/shared/erpMoney'

const checks:string[]=[]
const check=async(name:string,fn:()=>Promise<void>|void)=>{await fn();checks.push(name);console.log('PASS',name)}
const config={cnpj:'11222333000181',inscricao_estadual:'0123456789',endereco_uf:'PE',regime_tributario:'lucro_presumido',natureza_operacao_padrao:null,serie_nfe:2}
const product={id:7,nome:'Cadeira',sku:'CAD-01',ncm:'9401.30.10',cfop:'5102',cst_icms:'00',aliquota_icms:18,origem:'0',unidade_medida:'un',codigo_barras:'7891234567895',
 cst_pis_cofins:'01',ibscbs_cst:'000',ibscbs_classificacao:'000001'}
const customer={nome:'Cliente Ltda',documento:'11.222.333/0001-81',indicador_inscricao_estadual:'contribuinte',inscricao_estadual:'99887766',email:'c@x.com',
 logradouro:'Rua A',numero:'10',bairro:'Centro',cidade:'Recife',uf:'PE',cep:'50010-000',codigo_municipio:'2611606'}
const base=(extra:Partial<NfeInput>={}):NfeInput=>({modelo:55,referencia:'nfe-abc',config,hoje:'2026-12-12',customer,carrier:null,
 sale:{numero:'V-10',total:290,frete:10,modalidade_frete:'emitente',volumes:2,especie_volumes:'CAIXA',peso_bruto:5,peso_liquido:4},
 items:[{descricao:'Cadeira',quantidade:2,valor_unitario:150,desconto:0,produto:product}],parcels:[{numero:1,vencimento:'2027-01-12',valor:290,metodo:'boleto'}],...extra})

async function main(){
 await check('montagem: venda no estado vira NF-e completa (destinatário contribuinte, ICMS, PIS/COFINS, IBS/CBS, frete, volumes, duplicata)',()=>{
  const built=buildNfePayload(base()),p=built.payload as Record<string,any> // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual(built.issues,[])
  assert.equal(p.modelo,55);assert.equal(p.serie,2);assert.equal(p.naturezaOperacao,'Venda de mercadoria');assert.equal(p.consumidorFinal,0)
  assert.deepEqual(p.dest,{cnpj:'11222333000181',nome:'Cliente Ltda',ie:'99887766',indicadorIE:1,email:'c@x.com',
   endereco:{logradouro:'Rua A',numero:'10',bairro:'Centro',codigoMunicipio:2611606,cidade:'Recife',uf:'PE',cep:'50010000'}})
  // Desconto do cabeçalho: 300 de itens + 10 de frete = 310; total 290 → 20 de desconto no item.
  assert.deepEqual(p.items[0],{codigo:'CAD-01',descricao:'Cadeira',ncm:'94013010',cfop:'5102',unidade:'UN',quantidade:2,valorUnitario:150,valorTotal:300,desconto:20,
   ean:'7891234567895',origem:0,cst:'00',aliquotaIcms:18,cstPis:'01',cstCofins:'01',ibscbs:{cst:'000',cClassTrib:'000001',aliquotaCbs:0.9,aliquotaIbsEstadual:0.1,aliquotaIbsMunicipal:0}})
  assert.equal(p.valorFrete,10);assert.deepEqual(p.pagamentos,[{tipoPagamento:'15',valor:290}])
  assert.deepEqual(p.cobranca,{fatura:{numero:'V-10',valorOriginal:290,desconto:0,valorLiquido:290},parcelas:[{numero:'001',vencimento:'2027-01-12',valor:290}]})
  assert.deepEqual(p.transporte,{modalidadeFrete:0,volumes:[{quantidade:2,especie:'CAIXA',pesoLiquido:4,pesoBruto:5}]})
  assert.equal(built.totais.total,290)
 })
 await check('montagem: preço unitário com 4 casas não gera desconto fantasma (total do item igual ao da venda)',()=>{
  // O total da venda vem do lineTotal, como na venda gravada: 1.000 × 1,2345 = 1.234,50; 3 × 0,335 = 1,01; 1 × 4,015 = 4,02.
  for(const [quantidade,valor_unitario,esperado] of [[1000,1.2345,1234.5],[3,0.335,1.01],[1,4.015,4.02]] as const){
   const total=lineTotal(quantidade,valor_unitario);assert.equal(total,esperado)
   const built=buildNfePayload(base({sale:{numero:'V-11',total,frete:0},items:[{descricao:'Cadeira',quantidade,valor_unitario,desconto:0,produto:product}],
    parcels:[{numero:1,vencimento:'2027-01-12',valor:total,metodo:'boleto'}]}))
   const item=(built.payload as {items:Record<string,unknown>[]}).items[0]
   assert.deepEqual(built.issues.filter(issue=>issue.gravidade==='erro'),[])
   assert.equal(item.valorTotal,total);assert.equal(item.desconto??0,0,'sem desconto que ninguém deu');assert.equal(built.totais.total,total)
  }
 })
 await check('montagem: outro estado troca o CFOP para 6xxx; não contribuinte é consumidor final',()=>{
  assert.equal(cfopFor('5102',true),'6102');assert.equal(cfopFor('6102',false),'5102');assert.equal(cfopFor('7101',true),'7101')
  const built=buildNfePayload(base({customer:{...customer,uf:'SP',codigo_municipio:'3550308',cidade:'São Paulo',documento:'52998224725',indicador_inscricao_estadual:''}}))
  const p=built.payload as Record<string,any> // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(p.items[0].cfop,'6102');assert.equal(p.consumidorFinal,1);assert.equal(p.dest.indicadorIE,9);assert.equal('ie' in p.dest,false);assert.equal(built.interestadual,true)
 })
 await check('montagem: contribuinte isento de IE em outro estado é recusado onde a SEFAZ não aceita (rejeição 805), com o que fazer',()=>{
  const isento=(uf:string,codigo_municipio:string)=>buildNfePayload(base({customer:{...customer,uf,codigo_municipio,indicador_inscricao_estadual:'contribuinte_isento',inscricao_estadual:''}})).issues.filter(issue=>issue.campo==='dest.indicadorIE')
  assert.match(isento('SP','3550308')[0].mensagem,/não contribuinte/);assert.deepEqual(isento('PR','4106902'),[]);assert.deepEqual(isento('PE','2611606'),[])
 })
 await check('montagem: Simples exige CSOSN e não destaca IBS/CBS antes de 2027; MEI idem',()=>{
  const simples=buildNfePayload(base({config:{...config,regime_tributario:'simples_nacional'}}))
  assert.ok(simples.issues.some(issue=>issue.campo==='itens[0].csosn'&&issue.gravidade==='erro'))
  const ok=buildNfePayload(base({config:{...config,regime_tributario:'simples_nacional'},items:[{descricao:'Cadeira',quantidade:1,valor_unitario:280,desconto:0,produto:{...product,csosn:'102'}}]}))
  const item=(ok.payload as {items:Record<string,unknown>[]}).items[0]
  assert.equal(item.csosn,'102');assert.equal('cst' in item,false);assert.equal('ibscbs' in item,false)
  assert.ok(ok.issues.every(issue=>issue.gravidade==='aviso'))
  const mei=buildNfePayload(base({config:{...config,regime_tributario:'mei'},items:[{descricao:'Cadeira',quantidade:1,valor_unitario:280,desconto:0,produto:{...product,csosn:'102'}}]}))
  assert.equal('ibscbs' in (mei.payload as {items:Record<string,unknown>[]}).items[0],false)
 })
 await check('montagem: Simples a partir de 2027 leva IBS/CBS, atividade do Simples e tributação do Simples (padrões da empresa)',()=>{
  const simplesItem={descricao:'Cadeira',quantidade:1,valor_unitario:280,desconto:0,produto:{...product,csosn:'102',ibscbs_cst:null,ibscbs_classificacao:null}}
  const sn={...config,regime_tributario:'simples_nacional',ibscbs_cst_padrao:'000',ibscbs_classificacao_padrao:'000001',codigo_atividade_simples_padrao:'01'}
  // 2027 sem alíquotas: a CBS do ano e os percentuais do Simples são da empresa; o ERP não inventa.
  const missing=buildNfePayload(base({hoje:'2027-01-04',config:sn,items:[simplesItem],sale:{numero:'V-12',total:280,frete:0}}))
  assert.ok(missing.issues.some(issue=>issue.campo==='ibscbs.aliquotas'&&issue.gravidade==='erro'))
  assert.equal(missing.issues.filter(issue=>issue.campo==='ibscbs.aliquotas').length,1,'erro repetido por item vira um só')
  const full={...sn,aliquota_cbs:'8.7',aliquota_ibs_simples:'0.05',aliquota_cbs_simples:'2.1'}
  const ok=buildNfePayload(base({hoje:'2027-01-04',config:full,items:[simplesItem],sale:{numero:'V-12',total:280,frete:0}}))
  assert.deepEqual(ok.issues,[])
  const p=ok.payload as Record<string,any> // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal('tipoRegimeIbsCbs' in p,false);assert.equal(p.items[0].codigoAtividadeSimples,'01')
  assert.deepEqual(p.items[0].ibscbs,{cst:'000',cClassTrib:'000001',aliquotaIbsEstadual:0.05,aliquotaIbsMunicipal:0.05,aliquotaCbs:8.7,tributacaoSimples:{aliquotaIbsSimples:0.05,aliquotaCbsSimples:2.1}})
  // Excesso de sublimite (CRT 2): CBS 0 e sem IBS do Simples. Regime regular: tipoRegimeIbsCbs 1, sem tributação do Simples.
  const crt2=buildNfePayload(base({hoje:'2027-01-04',config:{...full,regime_tributario:'simples_nacional_excesso'},items:[simplesItem],sale:{numero:'V-12',total:280,frete:0}}))
  assert.deepEqual((crt2.payload as any).items[0].ibscbs.tributacaoSimples,{aliquotaCbsSimples:2.1}) // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal((crt2.payload as any).items[0].ibscbs.aliquotaCbs,0) // eslint-disable-line @typescript-eslint/no-explicit-any
  const regular=buildNfePayload(base({hoje:'2027-01-04',config:{...sn,aliquota_cbs:8.7,ibscbs_regime_regular:true},items:[simplesItem],sale:{numero:'V-12',total:280,frete:0}}))
  assert.equal((regular.payload as any).tipoRegimeIbsCbs,'1');assert.equal('tributacaoSimples' in (regular.payload as any).items[0].ibscbs,false) // eslint-disable-line @typescript-eslint/no-explicit-any
  // Sem atividade nem classificação: erro claro; classificação fora da tabela oficial ou de outro CST: erro.
  const bare=buildNfePayload(base({hoje:'2027-01-04',config:{...config,regime_tributario:'simples_nacional',aliquota_cbs:8.7},items:[simplesItem],sale:{numero:'V-12',total:280,frete:0}}))
  for(const campo of ['itens[0].ibscbs','itens[0].codigoAtividadeSimples'])assert.ok(bare.issues.some(issue=>issue.campo===campo),campo)
  const wrong=buildNfePayload(base({items:[{...simplesItem,produto:{...product,ibscbs_cst:'200',ibscbs_classificacao:'000001'}}],sale:{numero:'V-12',total:280,frete:0}}))
  assert.match(wrong.issues.find(issue=>issue.campo==='itens[0].ibscbs')!.mensagem,/é do CST 000/)
  const unknown=buildNfePayload(base({items:[{...simplesItem,produto:{...product,ibscbs_cst:'000',ibscbs_classificacao:'000999'}}],sale:{numero:'V-12',total:280,frete:0}}))
  assert.match(unknown.issues.find(issue=>issue.campo==='itens[0].ibscbs')!.mensagem,/tabela oficial/)
  // Isenção/imunidade (CST 410) vai sem alíquotas; regime normal sem classificação no produto usa a padrão da empresa.
  const imune=buildNfePayload(base({items:[{...simplesItem,produto:{...product,ibscbs_cst:'410',ibscbs_classificacao:'410999'}}],sale:{numero:'V-12',total:280,frete:0}}))
  assert.deepEqual((imune.payload as any).items[0].ibscbs,{cst:'410',cClassTrib:'410999'}) // eslint-disable-line @typescript-eslint/no-explicit-any
  const fallback=buildNfePayload(base({config:{...config,ibscbs_cst_padrao:'000',ibscbs_classificacao_padrao:'000001'},items:[{...simplesItem,produto:{...product,ibscbs_cst:null,ibscbs_classificacao:null}}],sale:{numero:'V-12',total:280,frete:0}}))
  assert.equal((fallback.payload as any).items[0].ibscbs.cClassTrib,'000001') // eslint-disable-line @typescript-eslint/no-explicit-any
 })
 await check('devolução: CFOP da devolução de venda (1201/1202/1411, 2xxx fora do estado) e de compra (5202/5411); NFC-e não serve de devolução',()=>{
  assert.deepEqual([returnCfop('venda','5102',false,false),returnCfop('venda','5101',false,false),returnCfop('venda','5405',false,true),returnCfop('venda','6102',true,false)],['1202','1201','1411','2202'])
  assert.deepEqual([returnCfop('compra','5102',false,false),returnCfop('compra','5102',true,true)],['5202','6411'])
  const built=buildNfePayload(base({modelo:65,devolucao:{tipo:'venda',chaves:[],referencias:[null]}}))
  for(const campo of ['modelo','nfeReferenciada','itens[0].nfeReferenciada'])assert.ok(built.issues.some(issue=>issue.campo===campo),campo)
 })
 await check('montagem: problemas de cadastro viram lista por campo (NCM, CFOP, alíquota, endereço, IE, serviços na venda)',()=>{
  const built=buildNfePayload(base({config:{...config,inscricao_estadual:''},customer:{...customer,codigo_municipio:'',cidade:'Cidade Inventada'},
   items:[{descricao:'Sem fiscal',quantidade:1,valor_unitario:10,desconto:0,produto:{id:1,nome:'Sem fiscal',cst_icms:'00'}},{descricao:'Instalação',quantidade:1,valor_unitario:5,desconto:0,produto:null,servico:true}]}))
  const campos=built.issues.map(issue=>issue.campo)
  for(const campo of ['emitente.ie','dest.endereco','itens[0].ncm','itens[0].cfop','itens[0].aliquotaIcms','itens'])assert.ok(campos.includes(campo),campo)
  assert.match(built.issues.find(issue=>issue.campo==='dest.endereco')!.mensagem,/código do município/)
  assert.ok(!buildNfePayload(base({customer:{...customer,codigo_municipio:''}})).issues.some(issue=>issue.campo==='dest.endereco'),'cidade e UF dão o código do IBGE')
 })
 await check('montagem: NFC-e sem destinatário, presencial, sem duplicata nem transporte; CSOSN fora da lista é recusado',()=>{
  const built=buildNfePayload(base({modelo:65,customer:{nome:'Consumidor'},config:{...config,regime_tributario:'simples_nacional'},
   items:[{descricao:'Cadeira',quantidade:1,valor_unitario:280,desconto:0,produto:{...product,csosn:'101'}}],parcels:[],paymentMethod:'pix',sale:{numero:'V-11',total:280,frete:0}}))
  const p=built.payload as Record<string,any> // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(p.modelo,65);assert.equal('dest' in p,false);assert.equal(p.presencaComprador,1);assert.equal('cobranca' in p,false);assert.equal('serie' in p,false)
  assert.deepEqual(p.pagamentos,[{tipoPagamento:'17',valor:280}]);assert.deepEqual(p.transporte,{modalidadeFrete:9})
  assert.ok(built.issues.some(issue=>issue.campo==='itens[0].csosn'))
 })
 await check('desconto repartido proporcional ao bruto, sobra no último',()=>{
  assert.deepEqual(spreadDiscount([100,200,100],10),[2.5,5,2.5]);assert.deepEqual(spreadDiscount([1,1,1],0.1),[0.03,0.03,0.04]);assert.deepEqual(spreadDiscount([10],0),[0])
 })
 await check('regras fiscais: a mais específica vence (produto > NCM > UF > destino), empate pela prioridade; operação separa venda de devolução',()=>{
  const ctx={operacao:'venda' as const,interestadual:true,uf:'SP',contribuinte:false,ncm:'94013010',produtoId:7}
  const rules=[{id:1,nome:'Geral',operacao:'venda',prioridade:100},{id:2,nome:'Fora',operacao:'venda',destino:'outro_estado',prioridade:100},
   {id:3,nome:'SP',operacao:'venda',uf_destino:'SP',prioridade:100},{id:4,nome:'NCM 9401',operacao:'venda',ncm_prefixo:'9401',prioridade:100},
   {id:5,nome:'Produto 7',operacao:'venda',produto_id:7,prioridade:100},{id:6,nome:'Devolução',operacao:'devolucao_venda'},{id:7,nome:'Inativa',operacao:'venda',produto_id:7,ativo:false}]
  assert.equal(matchFiscalRule(rules,ctx)?.nome,'Produto 7')
  assert.equal(matchFiscalRule(rules.filter(rule=>rule.id!==5),ctx)?.nome,'NCM 9401')
  assert.equal(matchFiscalRule(rules.filter(rule=>![4,5].includes(rule.id)),ctx)?.nome,'SP')
  assert.equal(matchFiscalRule(rules.filter(rule=>![3,4,5].includes(rule.id)),ctx)?.nome,'Fora')
  assert.equal(matchFiscalRule(rules.filter(rule=>![3,4,5].includes(rule.id)),{...ctx,interestadual:false,uf:'PE'})?.nome,'Geral')
  assert.equal(matchFiscalRule([{id:9,nome:'B',operacao:'venda',prioridade:50},{id:8,nome:'A',operacao:'venda',prioridade:100}],ctx)?.nome,'B')
  assert.equal(matchFiscalRule(rules,{...ctx,operacao:'devolucao_venda'})?.nome,'Devolução')
  assert.equal(matchFiscalRule([{id:1,nome:'NCM 85',operacao:'venda',ncm_prefixo:'85'}],ctx),null)
 })
 await check('regras fiscais: ST calculada ((valor+IPI)×(1+MVA)×alíq. − ICMS próprio), IPI, PIS/COFINS e DIFAL só para consumidor final de outro estado',()=>{
  const rule={nome:'ST',st_mva:40,st_aliquota:18,ipi_cst:'50',ipi_aliquota:10,cst_pis:'01',aliquota_pis:0.65,cst_cofins:'01',aliquota_cofins:3,difal:true,aliquota_icms_uf_destino:18,aliquota_interestadual:12}
  const out=ruleItemFields(rule,{net:100,cst:'10',csosn:'',aliquotaIcms:18,nfce:false,difalAplicavel:true,label:'"Cadeira"'})
  assert.deepEqual(out.errors,[])
  assert.deepEqual(out.fields.ipi,{cst:'50',codigoEnquadramento:'999',baseCalculo:100,aliquota:10,valor:10})
  assert.equal(out.fields.baseCalculoIcmsSt,154);assert.equal(out.fields.valorIcmsSt,9.72) // 154×18% − 18
  assert.equal(out.extra,19.72);assert.equal(out.fields.gerarDifal,true);assert.equal(out.fields.aliquotaInterestadual,12)
  assert.equal(out.fields.cstPis,'01');assert.equal(out.fields.aliquotaCofins,3)
  assert.equal(ruleItemFields(rule,{net:100,cst:'10',csosn:'',aliquotaIcms:18,nfce:false,difalAplicavel:false,label:'x'}).fields.gerarDifal,undefined)
  const bad=ruleItemFields(rule,{net:100,cst:'00',csosn:'',aliquotaIcms:18,nfce:true,difalAplicavel:false,label:'"Cadeira"'})
  assert.ok(bad.errors.some(message=>message.includes('NFC-e')));assert.ok(bad.errors.some(message=>message.includes('substituição tributária')))
  assert.equal(ruleItemFields(null,{net:100,cst:'00',csosn:'',aliquotaIcms:18,nfce:false,difalAplicavel:false,label:'x'}).extra,0)
 })
 await check('regras fiscais na NF-e: CFOP, natureza e observação da regra, IPI somado ao total, e cadastro da regra validado (DIFAL, ST, IBS/CBS, modelos)',()=>{
  const rules=[{id:11,nome:'Industrial',operacao:'venda',ncm_prefixo:'9401',cfop:'5101',natureza_operacao:'Venda de produção',ipi_cst:'50',ipi_aliquota:5,informacoes_complementares:'Regra industrial'}]
  const built=buildNfePayload(base({rules})),p=built.payload as Record<string,any> // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual(built.issues.filter(issue=>issue.gravidade==='erro'),[])
  assert.equal(p.items[0].cfop,'5101');assert.equal(p.items[0].ipi.valor,14);assert.equal(p.naturezaOperacao,'Venda de produção')
  assert.ok(String(p.informacoesComplementares??p.infCpl??JSON.stringify(p)).includes('Regra industrial'))
  assert.deepEqual(built.regras,[{item:0,regra_id:'11',nome:'Industrial'}]);assert.equal(built.totais.impostos,14);assert.equal(built.totais.total,304)
  assert.ok(built.issues.some(issue=>issue.campo==='totais'))
  const ok={nome:'Regra'}
  assert.equal(fiscalRuleSchema.safeParse({...ok,difal:true}).success,false)
  assert.equal(fiscalRuleSchema.safeParse({...ok,st_mva:40}).success,false)
  assert.equal(fiscalRuleSchema.safeParse({...ok,ibscbs_classificacao:'999999'}).success,false)
  assert.equal(fiscalRuleSchema.safeParse({...ok,ncm_prefixo:'94.01'}).data?.ncm_prefixo,'9401')
  for(const template of FISCAL_RULE_TEMPLATES)assert.equal(fiscalRuleSchema.safeParse(template.regra).success,true,template.id)
 })
 console.log(JSON.stringify({status:'passed',checks:checks.length}))
}
main().catch(error=>{console.error(error);process.exit(1)})
