import {z} from 'zod'
import {runQuery,withTransaction} from '@/lib/postgres'
import {readFiscalConfig} from '../acesso'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {ErpDomainError} from '../../../shared/erpErrors'
import {PROVEDOR_GOVERNO,governoAtivo,rotaDaEmpresa} from '../nfse/rotaEmissao'

// "NFS-e pela API do governo" em Configurações › Fiscal e certificado: a escolha da rota (automática, sempre governo, sempre provedor), as
// séries, a inscrição municipal, o percentual de tributos, a situação (certificado, município, homologação) e quanto
// saiu pelo governo no mês. README desta pasta, "Ligar para uma empresa".

type Row=Record<string,unknown>
const serie=z.string().trim().regex(/^([1-9][0-9]{0,3}|[1-4][0-9]{4})$/,'Série de 1 a 49999.')
export const governoConfigSchema=z.object({
 nfse_rota:z.enum(['automatico','governo','provedor']),
 serie_dps_governo:serie.default('900'),
 serie_dps_governo_teste:serie.default('901'),
 governo_informar_im:z.boolean().default(false),
 percentual_tributos_aproximado:z.number().min(0).max(99.99).nullable().optional(),
 /** Consulta o município no governo agora (em vez de esperar o cache de 24 h). */
 verificar_municipio:z.boolean().optional(),
}).strict()

const COLUMNS='id,cnpj,regime_tributario,ambiente,provedor,endereco_codigo_municipio,endereco_municipio,endereco_uf,serie_dps,nfse_rota,serie_dps_governo,serie_dps_governo_teste,governo_informar_im,percentual_tributos_aproximado'
const SELECT=`SELECT ${COLUMNS} FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`

/** Custo por nota no provedor (R$), para estimar a economia. Sem a variável, a tela mostra só as contagens. */
export function custoNotaProvedor(env:Record<string,string|undefined>=process.env){
 const value=Number(String(env.ERP_NFSE_CUSTO_PROVEDOR??'').replace(',','.'))
 return Number.isFinite(value)&&value>0?value:null
}

export async function getGovernoConfig(company:number,opcoes:{verificarMunicipio?:boolean}={}){
 return withTransaction(async client=>{
  const config=(await readFiscalConfig(client,SELECT,[company]))[0] as Row|undefined
  if(!config)return {configurado:false as const,ativo:governoAtivo()}
  const rota=await rotaDaEmpresa(client,company,config,{forcarMunicipio:opcoes.verificarMunicipio})
  // Para mostrar a situação mesmo com a rota em "provedor", simula a decisão automática.
  const automatica=config.nfse_rota==='automatico'?rota:await rotaDaEmpresa(client,company,{...config,nfse_rota:'automatico'},{forcarMunicipio:opcoes.verificarMunicipio})
  const [mes]=(await client.query(`SELECT count(*) FILTER (WHERE provedor=$2)::int AS governo,count(*) FILTER (WHERE provedor<>$2)::int AS provedor
   FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo='nfse' AND direcao='saida' AND modo_operacao='real' AND ambiente='producao' AND status IN ('emitida','cancelada')
   AND autorizada_em>=date_trunc('month',now())`,[company,PROVEDOR_GOVERNO])).rows as Row[]
  const custo=custoNotaProvedor(),pelaApi=Number(mes?.governo||0)
  return {configurado:true as const,ativo:governoAtivo(),provedor_empresa:String(config.provedor),ambiente:String(config.ambiente),
   nfse_rota:String(config.nfse_rota),serie_dps_governo:String(config.serie_dps_governo),serie_dps_governo_teste:String(config.serie_dps_governo_teste),
   governo_informar_im:config.governo_informar_im===true,percentual_tributos_aproximado:config.percentual_tributos_aproximado==null?null:Number(config.percentual_tributos_aproximado),
   municipio:{codigo:String(config.endereco_codigo_municipio||''),nome:String(config.endereco_municipio||''),uf:String(config.endereco_uf||''),
    aderente_emissor_nacional:automatica.entrada.municipio?.aderente_emissor_nacional??null,verificado_em:automatica.entrada.municipio?.verificado_em??null},
   certificado:automatica.entrada.certificado,homologado_em:automatica.entrada.homologadoEm,
   decisao:{destino:rota.destino,motivo:rota.motivo},decisao_automatica:{destino:automatica.destino,motivo:automatica.motivo},
   mes:{pelo_governo:pelaApi,pelo_provedor:Number(mes?.provedor||0),custo_nota_provedor:custo,economia:custo===null?null:Math.round(pelaApi*custo*100)/100}}
 })
}

export async function saveGovernoConfig(company:number,actor:number,input:unknown){
 const ctx=getErpDatabaseContext()
 if(!ctx||ctx.readOnly||ctx.tenantId!==company||ctx.userId!==actor)throw new ErpDomainError('FORBIDDEN','Contexto fiscal autenticado inválido.',403)
 const data=governoConfigSchema.parse(input)
 const [config]=await runQuery<Row>(SELECT,[company])
 if(!config)throw new ErpDomainError('VALIDATION_ERROR','Cadastre os dados fiscais da empresa antes.',422)
 const series=[String(config.serie_dps),data.serie_dps_governo,data.serie_dps_governo_teste]
 if(new Set(series).size!==3)throw new ErpDomainError('VALIDATION_ERROR',`As séries precisam ser diferentes entre si e da série do provedor (${config.serie_dps}).`,422,
  {campos:[{campo:'serie_dps_governo',mensagem:'Série repetida.'}]})
 await withTransaction(async client=>{
  const updated=await client.query(`UPDATE erp.configuracoes_fiscais SET nfse_rota=$3,serie_dps_governo=$4,serie_dps_governo_teste=$5,governo_informar_im=$6,
   percentual_tributos_aproximado=$7,atualizado_por=$8 WHERE empresa_id=$1 AND id=$2 RETURNING id`,[company,config.id,data.nfse_rota,data.serie_dps_governo,data.serie_dps_governo_teste,
   data.governo_informar_im,data.percentual_tributos_aproximado??null,actor])
  if(!updated.rows.length)throw new ErpDomainError('FORBIDDEN','Só quem gerencia as configurações da empresa pode mudar a rota da NFS-e.',403)
 })
 return getGovernoConfig(company,{verificarMunicipio:data.verificar_municipio})
}
