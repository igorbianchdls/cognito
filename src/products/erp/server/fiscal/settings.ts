import {z} from 'zod'
import {runQuery,withTransaction} from '@/lib/postgres'
import {readFiscalConfig} from './acesso'
import {ErpDomainError} from '../../shared/erpErrors'
import {limparDocumento,validCnpj} from '../../shared/cpfCnpj'
import {credentialStatus,PROVEDORES_REAIS} from './credenciais'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {findIbsCbsClassification} from '../../shared/ibsCbs'
import {lookupIbgeCode} from '../core/publicLookups'
import {notaasContaConfigurada,prepararEmpresaNaNotaas} from './notaasConta'

// Dados fiscais da empresa (prestador do DPS). Na simulação só o ambiente de homologação é usado.
type Row=Record<string,unknown>
const digits=(value:string)=>value.replace(/\D/g,'')
const rate=z.number().min(0).max(100).nullable().optional()
const RTC_COLUMNS=['codigo_atividade_simples_padrao','ibscbs_regime_regular','aliquota_cbs','aliquota_ibs_estadual','aliquota_ibs_municipal','aliquota_ibs_simples','aliquota_cbs_simples'] as const
const RATE_COLUMNS=['aliquota_cbs','aliquota_ibs_estadual','aliquota_ibs_municipal','aliquota_ibs_simples','aliquota_cbs_simples']
export const fiscalSettingsSchema=z.object({
 cnpj:z.string().trim().transform(limparDocumento).refine(validCnpj,'CNPJ inválido.'),
 razao_social:z.string().trim().min(2).max(150),
 nome_fantasia:z.string().trim().max(150).optional().default(''),
 // Opcional: MEI e muitas prefeituras não têm (a API do governo dispensa). Quem emite pelo provedor é cobrado na prontidão.
 inscricao_municipal:z.string().trim().transform(digits).pipe(z.string().max(20,'Inscrição municipal: até 20 dígitos.')).optional().default(''),
 regime_tributario:z.enum(['simples_nacional','simples_nacional_excesso','lucro_presumido','lucro_real','mei']),
 endereco_logradouro:z.string().trim().max(150).optional().default(''),
 endereco_numero:z.string().trim().max(20).optional().default(''),
 endereco_bairro:z.string().trim().max(80).optional().default(''),
 // Em branco, o código é achado pelo município e UF ao salvar.
 endereco_codigo_municipio:z.string().trim().regex(/^(\d{7})?$/,'Código IBGE do município tem 7 dígitos.').optional().default(''),
 endereco_municipio:z.string().trim().min(2).max(80),
 endereco_uf:z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/,'UF com 2 letras.'),
 endereco_cep:z.string().trim().transform(digits).pipe(z.string().regex(/^(\d{8})?$/,'CEP tem 8 dígitos.')),
 serie_dps:z.string().trim().regex(/^\d{1,5}$/,'Série do DPS: até 5 dígitos.').default('1'),
 aliquota_iss_padrao:z.number().min(2).max(5).nullable().optional(),
 // NF-e/NFC-e de produto: inscrição estadual do emitente, série da NF-e e natureza de operação padrão.
 inscricao_estadual:z.string().trim().transform(digits).pipe(z.string().max(14,'Inscrição estadual: até 14 dígitos.')).optional().default(''),
 serie_nfe:z.number().int().min(0).max(889).nullable().optional(),
 natureza_operacao_padrao:z.string().trim().max(60).optional().default(''),
 // IBS/CBS: classificação padrão (da tabela oficial; o CST são os 3 primeiros dígitos), atividade do Simples e alíquotas.
 ibscbs_classificacao_padrao:z.string().trim().regex(/^(\d{6})?$/,'Classificação do IBS/CBS: 6 dígitos.').refine(code=>!code||Boolean(findIbsCbsClassification(code)),'Classificação fora da tabela oficial do IBS/CBS.').optional().default(''),
 codigo_atividade_simples_padrao:z.enum(['','01','02','03','04','90']).optional().default(''),
 ibscbs_regime_regular:z.boolean().optional().default(false),
 aliquota_cbs:rate,aliquota_ibs_estadual:rate,aliquota_ibs_municipal:rate,aliquota_ibs_simples:rate,aliquota_cbs_simples:rate,
 // Emite a NF-e sozinha quando a venda com produtos é confirmada (o erro da nota não desfaz a venda).
 emitir_nota_ao_confirmar:z.boolean().optional(),
}).strict()
export type FiscalSettings=z.infer<typeof fiscalSettingsSchema>

const COLUMNS='id,cnpj,razao_social,nome_fantasia,inscricao_municipal,regime_tributario,ambiente,provedor,endereco_logradouro,endereco_numero,endereco_bairro,endereco_codigo_municipio,endereco_municipio,endereco_uf,endereco_cep,serie_dps,aliquota_iss_padrao,inscricao_estadual,serie_nfe,natureza_operacao_padrao,ibscbs_cst_padrao,ibscbs_classificacao_padrao,codigo_atividade_simples_padrao,ibscbs_regime_regular,aliquota_cbs,aliquota_ibs_estadual,aliquota_ibs_municipal,aliquota_ibs_simples,aliquota_cbs_simples,emitir_nota_ao_confirmar'
const SELECT=`SELECT ${COLUMNS} FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`
const numberOrNull=(value:unknown)=>value==null?null:Number(value)
const publicSettings=(row:Row|undefined)=>row?{...row,id:String(row.id),aliquota_iss_padrao:numberOrNull(row.aliquota_iss_padrao),
 ...Object.fromEntries(RATE_COLUMNS.map(column=>[column,numberOrNull(row[column])]))}:null

export async function getFiscalSettings(company:number){
 return {record:publicSettings((await readFiscalConfig(null,SELECT,[company]))[0])}
}

async function ibgeCode(municipio:string,uf:string){
 const code=await lookupIbgeCode(municipio,uf).catch(()=>'')
 if(!code)throw new ErpDomainError('VALIDATION_ERROR',`Não achamos o código IBGE de ${municipio}/${uf}. Confira o município e a UF ou informe o código de 7 dígitos.`,422,
  {campos:[{campo:'endereco_codigo_municipio',mensagem:'Não encontrado pelo município; informe os 7 dígitos.'}]})
 return code
}

export async function saveFiscalSettings(company:number,actor:number,input:unknown){
 const data=fiscalSettingsSchema.parse(input)
 if(!data.endereco_codigo_municipio)data.endereco_codigo_municipio=await ibgeCode(data.endereco_municipio,data.endereco_uf)
 return withTransaction(async client=>{
  const current=(await client.query(SELECT+' FOR UPDATE',[company])).rows[0] as Row|undefined
  const values=[data.cnpj,data.razao_social,data.nome_fantasia||null,data.inscricao_municipal||null,data.regime_tributario,data.endereco_logradouro||null,data.endereco_numero||null,
   data.endereco_bairro||null,data.endereco_codigo_municipio,data.endereco_municipio,data.endereco_uf,data.endereco_cep||null,data.serie_dps,data.aliquota_iss_padrao??null,actor,data.inscricao_estadual||null,data.serie_nfe??null,data.natureza_operacao_padrao||null]
  try{
   const row=current
    ?(await client.query(`UPDATE erp.configuracoes_fiscais SET cnpj=$2,razao_social=$3,nome_fantasia=$4,inscricao_municipal=$5,regime_tributario=$6,endereco_logradouro=$7,endereco_numero=$8,
      endereco_bairro=$9,endereco_codigo_municipio=$10,endereco_municipio=$11,endereco_uf=$12,endereco_cep=$13,serie_dps=$14,aliquota_iss_padrao=$15,atualizado_por=$16,
      inscricao_estadual=$17,serie_nfe=$18,natureza_operacao_padrao=$19 WHERE empresa_id=$1 AND id=$20 RETURNING ${COLUMNS}`,[company,...values,current.id])).rows[0]
    :(await client.query(`INSERT INTO erp.configuracoes_fiscais(empresa_id,cnpj,razao_social,nome_fantasia,inscricao_municipal,regime_tributario,endereco_logradouro,endereco_numero,
      endereco_bairro,endereco_codigo_municipio,endereco_municipio,endereco_uf,endereco_cep,serie_dps,aliquota_iss_padrao,criado_por,atualizado_por,inscricao_estadual,serie_nfe,natureza_operacao_padrao,ambiente,provedor,padrao)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16,$17,$18,$19,'homologacao','simulador_local',true) RETURNING ${COLUMNS}`,[company,...values])).rows[0]
   // Reforma tributária: gravado à parte para não alongar os parâmetros acima.
   const classification=data.ibscbs_classificacao_padrao||null
   const rtc=(await client.query(`UPDATE erp.configuracoes_fiscais SET ibscbs_classificacao_padrao=$3,ibscbs_cst_padrao=left($3,3),
     ${RTC_COLUMNS.map((column,index)=>`${column}=$${index+4}`).join(',')} WHERE empresa_id=$1 AND id=$2 RETURNING ${COLUMNS}`,
    [company,row.id,classification,...RTC_COLUMNS.map(column=>column==='codigo_atividade_simples_padrao'?data[column]||null:data[column]??null)])).rows[0]
   if(data.emitir_nota_ao_confirmar===undefined)return {record:publicSettings(rtc)}
   const auto=(await client.query(`UPDATE erp.configuracoes_fiscais SET emitir_nota_ao_confirmar=$3 WHERE empresa_id=$1 AND id=$2 RETURNING ${COLUMNS}`,[company,row.id,data.emitir_nota_ao_confirmar])).rows[0]
   return {record:publicSettings(auto)}
  }catch(error){
   if((error as {code?:string}).code==='23505')throw new ErpDomainError('CONFLICT','Já existe uma configuração fiscal com esse CNPJ.',409)
   // A série do provedor não pode ser igual às séries da DPS no governo (governo/README.md, "Numeração").
   if((error as {constraint?:string}).constraint==='configuracoes_fiscais_series_governo_chk')throw new ErpDomainError('VALIDATION_ERROR','A série do DPS não pode ser igual às séries da NFS-e pela API do governo (900 e 901, por padrão).',422,{campos:[{campo:'serie_dps',mensagem:'Série reservada ao governo.'}]})
   throw error
  }
 })
}

// Provedor de emissão da empresa: simulador (sem validade fiscal) ou um provedor real (ex.: Notaas), em homologação ou
// produção. Notas já criadas ficam no provedor em que nasceram; só as novas usam a troca.
export const fiscalProviderSchema=z.object({
 // governo_nacional: NFS-e pela API do governo (Emissor Nacional), sem provedor pago; é o padrão recomendado.
 provedor:z.enum(['simulador_local','governo_nacional',...PROVEDORES_REAIS]),
 ambiente:z.enum(['homologacao','producao']).default('homologacao'),
 confirmar_producao:z.boolean().optional(),
}).strict()

export async function getFiscalProviderSettings(company:number){
 const [config]=await readFiscalConfig(null,`SELECT id,provedor,ambiente FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company])
 const credenciais=config?Object.fromEntries(await Promise.all(PROVEDORES_REAIS.map(async provedor=>[provedor,await credentialStatus(company,config.id,provedor)]))):{}
 return {configurado:Boolean(config),provedor:config?.provedor??'simulador_local',ambiente:config?.ambiente??'homologacao',
  provedores:[{id:'governo_nacional',nome:'API do governo (NFS-e, sem custo)'},{id:'notaas',nome:'Notaas'},{id:'simulador_local',nome:'Simulador (sem validade fiscal)'}],credenciais,
  // Com a conta do Otto na Notaas, a empresa não cola chave: o Otto cadastra a empresa e o certificado ao ligar.
  conta_plataforma:notaasContaConfigurada()}
}

export async function setFiscalProvider(company:number,actor:number,input:unknown){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.readOnly||ctx.tenantId!==company||ctx.userId!==actor)throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
 const data=fiscalProviderSchema.parse(input)
 if(data.provedor==='simulador_local'&&data.ambiente!=='homologacao')throw new ErpDomainError('VALIDATION_ERROR','O simulador só funciona em homologação.',422)
 if(data.ambiente==='producao'&&data.confirmar_producao!==true)throw new ErpDomainError('CONFIRMATION_REQUIRED','Emitir em produção gera notas com validade fiscal. Confirme para continuar.',409)
 // Conta do Otto na Notaas: cadastra (ou atualiza) a empresa, o certificado e o ambiente lá antes de trocar aqui.
 if(data.provedor==='notaas'&&notaasContaConfigurada())await prepararEmpresaNaNotaas(company,actor,data.ambiente)
 return withTransaction(async client=>{
  const config=(await client.query(SELECT+' FOR UPDATE',[company])).rows[0] as Row|undefined
  if(!config)throw new ErpDomainError('VALIDATION_ERROR','Cadastre os dados fiscais da empresa antes de escolher o provedor.',422)
  if(data.provedor==='governo_nacional'){
   // A API do governo assina com o certificado A1 da empresa: sem ele não há como emitir.
   const [cert]=(await client.query(`SELECT 1 FROM erp.certificados_fiscais WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND ativo AND valido_ate>now()`,[company,config.id])).rows
   if(!cert)throw new ErpDomainError('VALIDATION_ERROR','Envie um certificado digital A1 válido (passo 2) antes de ligar a emissão pela API do governo.',422)
  }else if(data.provedor!=='simulador_local'){
   const [credential]=(await client.query(`SELECT 1 FROM erp.credenciais_fiscais WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND provedor=$3 AND ativo`,[company,config.id,data.provedor])).rows
   if(!credential)throw new ErpDomainError('VALIDATION_ERROR','Cadastre a chave do provedor antes de ligá-lo.',422)
  }
  try{
   await client.query(`UPDATE erp.configuracoes_fiscais SET provedor=$3,ambiente=$4,atualizado_por=$5 WHERE empresa_id=$1 AND id=$2`,[company,config.id,data.provedor,data.ambiente,actor])
  }catch(error){
   if((error as {code?:string}).code==='23505')throw new ErpDomainError('CONFLICT','Já existe uma configuração fiscal com esse CNPJ, ambiente e provedor.',409)
   throw error
  }
  return {provedor:data.provedor,ambiente:data.ambiente}
 })
}
