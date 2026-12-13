import {runQuery,runWithErpTransactionClient,type SQLClient} from '@/lib/postgres'
import {getErpDatabaseContext} from '@/lib/erpDatabaseContext'
import {openFiscalCertificate} from '../certificados'
import {abrirCertificado} from './assinatura'
import {chamarGoverno,FalhaRedeGoverno} from './cliente'

// Adesão do município ao Sistema Nacional NFS-e, em cache na tabela erp.nfse_municipios. A consulta é a parametrização
// pública do ADN (GET /parametrizacao/{codigo}/convenio, com mTLS do certificado da empresa). O que decide a rota pelo
// governo é aderente_emissor_nacional: o município aceita a DPS pela Sefin Nacional. Município aderente só ao ambiente
// nacional (sistema próprio que compartilha as notas com o ADN) não aceita a emissão pelo governo.
// Linhas com origem 'manual' (ajustadas por nós no banco) nunca são sobrescritas. README, "Municípios".

type Row=Record<string,unknown>
export const VALIDADE_CONSULTA_HORAS=24
export type MunicipioNfse={codigo_ibge:string;aderente_emissor_nacional:boolean|null;aderente_ambiente_nacional:boolean|null;regimes_permitidos:string[]|null;origem:string;verificado_em:string}

const sim=(value:unknown)=>value===true||value===1||value==='1'||String(value).toLowerCase()==='true'||String(value).toLowerCase()==='sim'
async function rows(client:SQLClient|null,sql:string,params:unknown[]){return client?(await client.query(sql,params)).rows as Row[]:await runQuery<Row>(sql,params)}
const publico=(row:Row|undefined):MunicipioNfse|null=>row?{codigo_ibge:String(row.codigo_ibge),aderente_emissor_nacional:row.aderente_emissor_nacional==null?null:Boolean(row.aderente_emissor_nacional),
 aderente_ambiente_nacional:row.aderente_ambiente_nacional==null?null:Boolean(row.aderente_ambiente_nacional),regimes_permitidos:(row.regimes_permitidos as string[]|null)??null,
 origem:String(row.origem),verificado_em:row.verificado_em instanceof Date?row.verificado_em.toISOString():String(row.verificado_em)}:null

/** Interpreta a resposta do ADN. 404 = município sem convênio (não emite pelo governo). */
export function lerConvenio(status:number,json:Record<string,unknown>|null){
 if(status===404)return {aderente_ambiente_nacional:false,aderente_emissor_nacional:false,parametros:{}}
 if(status<200||status>=300||!json)return null
 const p=((json.parametrosConvenio??json.ParametrosConvenio??json) as Row)
 return {aderente_ambiente_nacional:sim(p.aderenteAmbienteNacional),aderente_emissor_nacional:sim(p.aderenteEmissorNacional),parametros:p}
}

/** Situação do município. Consulta o ADN quando não há linha ou ela passou de 24 h (e a empresa tem certificado);
 * se a consulta falhar, fica a última conhecida. `forcar` consulta mesmo dentro das 24 h (botão "Verificar"). */
export async function municipioNfse(client:SQLClient|null,company:number,codigo:string,opcoes:{forcar?:boolean}={}):Promise<MunicipioNfse|null>{
 if(!/^\d{7}$/.test(codigo))return null
 // A tabela é global; o $1 da empresa só cumpre a regra de toda consulta do ERP ter o escopo explícito.
 const [atual]=await rows(client,'SELECT m.* FROM erp.nfse_municipios m,(SELECT $1::bigint AS empresa_id) contexto WHERE m.codigo_ibge=$2',[company,codigo])
 if(atual?.origem==='manual')return publico(atual)
 const recente=atual&&Date.now()-new Date(String(atual.verificado_em instanceof Date?atual.verificado_em.toISOString():atual.verificado_em)).getTime()<VALIDADE_CONSULTA_HORAS*3600_000
 if(recente&&!opcoes.forcar)return publico(atual)
 // Leitura (GET, conector) roda em transação só de leitura: consulta o ADN, mas não grava o cache (gravar abortaria a
 // transação). O cache é gravado na emissão, ao salvar a configuração e no botão "Verificar agora".
 const escrita=!getErpDatabaseContext()?.readOnly
 let certificado
 try{const aberto=await (client&&escrita?runWithErpTransactionClient(client,()=>openFiscalCertificate(company)):openFiscalCertificate(company));certificado=abrirCertificado(aberto.pfx,aberto.senha)}catch{return publico(atual)}
 try{
  // A adesão vem sempre do ambiente de produção (é ela que vale para a nota com validade fiscal).
  const resposta=await chamarGoverno({ambiente:'producao',servico:'adn',metodo:'GET',caminho:`/parametrizacao/${codigo}/convenio`,certificado,tempoLimiteMs:8000})
  const convenio=lerConvenio(resposta.status,resposta.json)
  if(!convenio)return publico(atual)
  if(!escrita)return {codigo_ibge:codigo,aderente_emissor_nacional:convenio.aderente_emissor_nacional,aderente_ambiente_nacional:convenio.aderente_ambiente_nacional,
   regimes_permitidos:null,origem:'api',verificado_em:new Date().toISOString()}
  const [gravado]=await rows(client,`INSERT INTO erp.nfse_municipios(codigo_ibge,aderente_ambiente_nacional,aderente_emissor_nacional,parametros,origem,verificado_em,atualizado_em)
   SELECT $2,$3,$4,$5::jsonb,'api',now(),now() FROM (SELECT $1::bigint AS empresa_id) contexto
   ON CONFLICT(codigo_ibge) DO UPDATE SET aderente_ambiente_nacional=EXCLUDED.aderente_ambiente_nacional,aderente_emissor_nacional=EXCLUDED.aderente_emissor_nacional,
    parametros=EXCLUDED.parametros,verificado_em=now(),atualizado_em=now() WHERE erp.nfse_municipios.origem='api' RETURNING *`,
   [company,codigo,convenio.aderente_ambiente_nacional,convenio.aderente_emissor_nacional,JSON.stringify(convenio.parametros)])
  return publico(gravado)??publico(atual)
 }catch(error){
  if(!(error instanceof FalhaRedeGoverno))console.error(JSON.stringify({scope:'erp.fiscal.governo.municipio',codigo,error:error instanceof Error?error.message.slice(0,200):'erro'}))
  return publico(atual)
 }
}
