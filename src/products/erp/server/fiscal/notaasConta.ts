import {runQuery} from '@/lib/postgres'
import {ErpDomainError} from '../../shared/erpErrors'
import {openFiscalCertificate} from './certificados'
import {providerCredential,registerProviderCredential} from './credenciais'

// Notaas pela conta do Otto (https://docs.notaas.com.br/org-api). A empresa não cria conta nem cola chave na Notaas:
// com o token da organização do Otto (NOTAAS_ORG_TOKEN, só no servidor) o ERP cria um projeto por empresa (um CNPJ),
// envia o certificado A1 que a empresa já subiu no passo 2 e gera uma chave só daquele projeto. Essa chave é guardada
// cifrada como as outras (credenciais_fiscais) e é a que emite: na Notaas, quem emite é o projeto da chave.
// O ambiente (homologação ou produção) é do projeto, então muda junto com o da empresa.
// O certificado e a senha abertos só passam pela memória para o envio; nunca são gravados nem registrados.

type Row=Record<string,unknown>
type Send=typeof fetch
type Ambiente='homologacao'|'producao'
const BASE=()=>(process.env.NOTAAS_API_URL||'https://platform.notaas.com.br/api/v1').replace(/\/+$/,'')
const TIMEOUT_MS=20000
// regimeTributario da Notaas: "1" regime normal, "2" MEI, "3" Simples ME/EPP, "3e" Simples com excesso de sublimite.
const REGIMES:Record<string,string>={mei:'2',simples_nacional:'3',simples_nacional_excesso:'3e',lucro_presumido:'1',lucro_real:'1'}

export const notaasContaConfigurada=()=>Boolean(process.env.NOTAAS_ORG_TOKEN?.trim())

function mensagemNotaas(status:number,body:Row){
 const code=String(body.errorCode??'')
 if(status===402||code.startsWith('PAYWALL'))return 'O plano da conta Notaas do Otto não permite mais empresas neste ambiente. Fale com o suporte do Otto.'
 if(code==='SANDBOX_PROJECT_LIMIT_REACHED')return 'A conta Notaas do Otto chegou ao limite de empresas em homologação. Fale com o suporte do Otto.'
 if(code==='HOLDER_MISMATCH')return 'A Notaas recusou o certificado: ele é de outro CNPJ. Envie o certificado da empresa no passo 2.'
 if(status===401||status===403)return 'A conta Notaas do Otto recusou o acesso. Fale com o suporte do Otto.'
 const detail=typeof body.message==='string'?body.message:typeof body.error==='string'?body.error:''
 return `A Notaas recusou o cadastro da empresa${detail?`: ${detail}`:''}.`
}

async function org(path:string,init:{method?:string;json?:unknown;form?:FormData}={},send:Send=fetch){
 const token=process.env.NOTAAS_ORG_TOKEN?.trim()
 if(!token)throw new ErpDomainError('PROVIDER_UNAVAILABLE','A emissão real ainda não está disponível: a conta Notaas do Otto não foi configurada.',503)
 let response:Response
 try{
  response=await send(BASE()+path,{method:init.method??'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(TIMEOUT_MS),
   headers:{'x-api-key':token,accept:'application/json',...(init.json!==undefined?{'content-type':'application/json'}:{})},
   body:init.form??(init.json!==undefined?JSON.stringify(init.json):undefined)})
 }catch{throw new ErpDomainError('PROVIDER_UNAVAILABLE','A Notaas não respondeu. Tente de novo em alguns minutos.',503)}
 const body=await response.json().catch(()=>({})) as Row
 return {status:response.status,ok:response.ok,body}
}

/** Corpo do projeto na Notaas a partir dos dados fiscais da empresa (passo 1). */
export function notaasProjectBody(config:Row,ambiente:Ambiente){
 const texto=(value:unknown)=>value==null?'':String(value).trim()
 return {
  name:texto(config.razao_social).slice(0,120)||texto(config.cnpj),razaoSocial:texto(config.razao_social),
  ...(texto(config.nome_fantasia)?{nomeFantasia:texto(config.nome_fantasia)}:{}),
  ...(texto(config.inscricao_municipal)?{inscricaoMunicipal:texto(config.inscricao_municipal)}:{}),
  ...(texto(config.inscricao_estadual)?{inscricaoEstadual:texto(config.inscricao_estadual)}:{}),
  regimeTributario:REGIMES[texto(config.regime_tributario)]??'1',
  codigoMunicipio:texto(config.endereco_codigo_municipio),
  endereco:{logradouro:texto(config.endereco_logradouro),numero:texto(config.endereco_numero)||'S/N',bairro:texto(config.endereco_bairro),
   cidade:texto(config.endereco_municipio),uf:texto(config.endereco_uf),cep:texto(config.endereco_cep)},
  ambiente:ambiente==='producao'?1:2,
 }
}

async function configuracao(company:number){
 const [config]=await runQuery<Row>(`SELECT id,cnpj,razao_social,nome_fantasia,inscricao_municipal,inscricao_estadual,regime_tributario,endereco_logradouro,
  endereco_numero,endereco_bairro,endereco_codigo_municipio,endereco_municipio,endereco_uf,endereco_cep,notaas_projeto_id,notaas_certificado_impressao
  FROM erp.configuracoes_fiscais WHERE empresa_id=$1 AND ativo AND excluido_em IS NULL ORDER BY padrao DESC,id LIMIT 1`,[company])
 if(!config)throw new ErpDomainError('VALIDATION_ERROR','Cadastre os dados fiscais da empresa (passo 1) antes de ligar a emissão real.',422)
 return config
}
async function certificadoAtivo(company:number,configId:unknown){
 const [row]=await runQuery<Row>(`SELECT impressao_digital,valido_ate FROM erp.certificados_fiscais WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND ativo`,[company,configId])
 if(!row)throw new ErpDomainError('VALIDATION_ERROR','Envie o certificado digital A1 (passo 2) antes de ligar a emissão real.',422)
 return String(row.impressao_digital)
}

/** Projeto da empresa na Notaas: cria na primeira vez (ou reaproveita o do mesmo CNPJ) e, nas seguintes, atualiza os
 * dados e o ambiente. Devolve o id. */
async function garantirProjeto(company:number,config:Row,ambiente:Ambiente,send?:Send){
 const corpo=notaasProjectBody(config,ambiente)
 let id=config.notaas_projeto_id?String(config.notaas_projeto_id):''
 if(id){
  const res=await org(`/org/projects/${encodeURIComponent(id)}`,{method:'PATCH',json:corpo},send)
  if(res.status===404)id=''
  else if(!res.ok)throw new ErpDomainError('PROVIDER_REJECTED',mensagemNotaas(res.status,res.body),422)
 }
 if(!id){
  const res=await org('/org/projects',{method:'POST',json:{...corpo,cnpj:String(config.cnpj)}},send)
  const existente=res.body.existingProjectId??(res.body.details as Row|undefined)?.existingProjectId
  if(res.status===409&&existente){
   id=String(existente)
   const patch=await org(`/org/projects/${encodeURIComponent(id)}`,{method:'PATCH',json:corpo},send)
   if(!patch.ok)throw new ErpDomainError('PROVIDER_REJECTED',mensagemNotaas(patch.status,patch.body),422)
  }else if(!res.ok||!res.body.id)throw new ErpDomainError('PROVIDER_REJECTED',mensagemNotaas(res.status,res.body),422)
  else id=String(res.body.id)
  await runQuery('UPDATE erp.configuracoes_fiscais SET notaas_projeto_id=$3,notaas_certificado_impressao=NULL WHERE empresa_id=$1 AND id=$2',[company,config.id,id])
  config.notaas_certificado_impressao=null
 }
 return id
}

/** Envia o certificado A1 ativo ao projeto, só se ainda não foi este. */
async function enviarCertificado(company:number,config:Row,projeto:string,impressao:string,send?:Send){
 if(config.notaas_certificado_impressao===impressao)return
 const {pfx,senha}=await openFiscalCertificate(company)
 const form=new FormData()
 form.append('file',new Blob([new Uint8Array(pfx)],{type:'application/x-pkcs12'}),'certificado.pfx')
 form.append('password',senha)
 const res=await org(`/org/projects/${encodeURIComponent(projeto)}/certificate`,{method:'POST',form},send)
 if(!res.ok)throw new ErpDomainError('PROVIDER_REJECTED',mensagemNotaas(res.status,res.body),422)
 await runQuery('UPDATE erp.configuracoes_fiscais SET notaas_certificado_impressao=$3 WHERE empresa_id=$1 AND id=$2',[company,config.id,impressao])
}

/** Deixa a empresa pronta para emitir pela Notaas do Otto no ambiente pedido: projeto, certificado e chave do projeto
 * (com o aviso de retorno cadastrado). Pode ser chamada de novo: só refaz o que mudou. */
export async function prepararEmpresaNaNotaas(company:number,actor:number,ambiente:Ambiente,send?:Send){
 const config=await configuracao(company)
 const impressao=await certificadoAtivo(company,config.id)
 const projeto=await garantirProjeto(company,config,ambiente,send)
 await enviarCertificado(company,config,projeto,impressao,send)
 // Chave do projeto: reaproveita a que já existe (é do projeto, vale nos dois ambientes); senão cria uma nova.
 if(await providerCredential(null,company,config.id,'notaas').catch(()=>null))return {projeto}
 const res=await org(`/org/projects/${encodeURIComponent(projeto)}/api-keys`,{method:'POST',json:{name:`Otto empresa ${company}`}},send)
 const chave=typeof res.body.key==='string'?res.body.key:''
 if(!res.ok||!chave)throw new ErpDomainError('PROVIDER_REJECTED',mensagemNotaas(res.status,res.body),422)
 await registerProviderCredential(company,actor,config.id,'notaas',chave)
 return {projeto}
}

/** Depois de um certificado novo no passo 2: se a empresa já está na Notaas do Otto, envia o novo. Falha aqui não
 * desfaz o envio no Otto; a próxima ativação tenta de novo, porque a impressão digital guardada continua a antiga. */
export async function sincronizarCertificadoNaNotaas(company:number,send?:Send){
 if(!notaasContaConfigurada())return
 const config=await configuracao(company)
 if(!config.notaas_projeto_id)return
 await enviarCertificado(company,config,String(config.notaas_projeto_id),await certificadoAtivo(company,config.id),send)
}
