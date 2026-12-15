import type {SQLClient} from '@/lib/postgres'
import {certificateSituation,type CertificateSituation} from '../certificados'
import {municipioNfse,type MunicipioNfse} from '../governo/municipios'

// Rota de cada NFS-e real: pela API do governo (gratuita) ou pelo provedor da empresa (Notaas). A regra completa, com
// exemplos, está em ../governo/README.md, "Regra da rota". Resumo: a empresa que escolheu a API do governo como provedor
// emite sempre por ela (sem cair na Notaas); a que está na Notaas usa o governo quando tudo está pronto; na dúvida, Notaas.
// MEI e ME/EPP do Simples emitem pelo Emissor Nacional em qualquer município (Resoluções CGSN 169/2022 e 191/2026, esta
// desde 1º/11/2026); o sistema próprio da prefeitura só conta para o lucro presumido e o real.
// A nota guarda a rota e o motivo (integracao_snapshot.rota) e fica no mesmo caminho para consultar, cancelar e baixar.

export type RotaNfse='automatico'|'governo'|'provedor'
export type DecisaoRota={destino:'governo'|'provedor'|'bloqueada';motivo:string}
export const PROVEDOR_GOVERNO='governo_nacional'
/** Regimes que emitem pelo Emissor Nacional em qualquer município, com ou sem sistema próprio da prefeitura. */
export const REGIMES_EMISSOR_NACIONAL=new Set(['mei','simples_nacional','simples_nacional_excesso'])

/** Chave geral (ERP_NFSE_GOVERNO_ATIVO=0 desliga): só para quando uma mudança do governo quebrar a integração. */
export function governoAtivo(env:Record<string,string|undefined>=process.env){
 return !['0','false','nao','não','off','desligado'].includes(String(env.ERP_NFSE_GOVERNO_ATIVO??'').trim().toLowerCase())
}

export type EntradaRota={
 ativo:boolean;rota:RotaNfse;provedorEmpresa:string;ambiente:'homologacao'|'producao';regime:string;percentualTributos:number|null
 /** Data da primeira NFS-e autorizada pelo governo em homologação (libera a rota automática em produção). */
 homologadoEm:string|null
 certificado:{situacao:CertificateSituation;cnpj:string|null};cnpjEmpresa:string
 municipio:(Pick<MunicipioNfse,'aderente_emissor_nacional'|'regimes_permitidos'>&{verificado_em?:string})|null
}

/** Função pura: decide a rota e explica. "bloqueada" acontece quando a empresa emite só pelo governo (provedor
 * governo_nacional ou rota forçada) e algo impede: não há para onde cair. */
export function decidirRota(e:EntradaRota):DecisaoRota{
 const soGoverno=e.provedorEmpresa===PROVEDOR_GOVERNO
 const forcada=soGoverno||e.rota==='governo'
 const naoDa=(motivo:string):DecisaoRota=>!forcada?{destino:'provedor',motivo}
  :{destino:'bloqueada',motivo:soGoverno?`${motivo} A empresa emite pela API do governo: resolva isso ou ligue a Notaas em Configurações › Fiscal e certificado, passo 3.`
   :`${motivo} A empresa escolheu emitir sempre pelo governo: ajuste em Configurações › Fiscal e certificado.`}
 if(e.provedorEmpresa==='simulador_local')return {destino:'provedor',motivo:'Empresa no simulador: a nota é simulada.'}
 if(!soGoverno&&e.rota==='provedor')return {destino:'provedor',motivo:'A empresa escolheu emitir sempre pelo provedor.'}
 if(!e.ativo)return naoDa('A emissão pela API do governo está desligada no momento.')
 if(e.certificado.situacao==='ausente')return naoDa('Sem certificado digital A1 em Configurações › Fiscal e certificado.')
 if(e.certificado.situacao==='vencido')return naoDa('O certificado digital da empresa venceu.')
 if(e.certificado.cnpj!==e.cnpjEmpresa)return naoDa('O certificado digital é de outro CNPJ.')
 if(!soGoverno&&forcada)return {destino:'governo',motivo:'A empresa escolheu emitir sempre pelo governo.'}
 const nacionalPorRegime=REGIMES_EMISSOR_NACIONAL.has(e.regime)
 if(!nacionalPorRegime){
  if(!e.municipio||e.municipio.aderente_emissor_nacional===null)return naoDa('O município da empresa ainda não foi verificado no Sistema Nacional NFS-e.')
  if(!e.municipio.aderente_emissor_nacional)return naoDa('O município da empresa não emite pelo Emissor Nacional (tem sistema próprio).')
  if(e.municipio.regimes_permitidos&&!e.municipio.regimes_permitidos.includes(e.regime))return naoDa('Neste município, o regime tributário da empresa não emite pelo governo.')
 }
 if(e.regime!=='mei'&&e.percentualTributos===null)return naoDa('Falta o percentual aproximado de tributos em Configurações › Fiscal e certificado (exigido pelo governo).')
 if(e.ambiente==='producao'&&!e.homologadoEm)return naoDa('Falta o primeiro teste em homologação pela API do governo (uma nota autorizada).')
 return {destino:'governo',motivo:nacionalPorRegime
  ?(e.regime==='mei'?'MEI emite pelo Emissor Nacional em qualquer município: emitida pela API do governo, sem custo.':'Empresa do Simples emite pelo Emissor Nacional em qualquer município: emitida pela API do governo, sem custo.')
  :'Município no Emissor Nacional e certificado válido: emitida pela API do governo, sem custo.'}
}

type Row=Record<string,unknown>
/** Junta o que a regra precisa (certificado, município, homologação) e decide. `config` é a configuração fiscal ativa. */
export async function rotaDaEmpresa(client:SQLClient,company:number,config:Row,opcoes:{forcarMunicipio?:boolean}={}){
 const [cert]=(await client.query(`SELECT cnpj,valido_ate FROM erp.certificados_fiscais WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND ativo`,[company,config.id])).rows as Row[]
 const rota=(['automatico','governo','provedor'].includes(String(config.nfse_rota))?config.nfse_rota:'provedor') as RotaNfse
 const precisaMunicipio=(rota==='automatico'||config.provedor===PROVEDOR_GOVERNO)&&config.provedor!=='simulador_local'&&governoAtivo()
  &&!REGIMES_EMISSOR_NACIONAL.has(String(config.regime_tributario||''))
 const municipio=precisaMunicipio?await municipioNfse(client,company,String(config.endereco_codigo_municipio||''),{forcar:opcoes.forcarMunicipio}):null
 const [homologacao]=(await client.query(`SELECT min(autorizada_em) AS em FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo='nfse' AND provedor=$2 AND ambiente='homologacao'
  AND status IN ('emitida','cancelada')`,[company,PROVEDOR_GOVERNO])).rows as Row[]
 const entrada:EntradaRota={ativo:governoAtivo(),rota,provedorEmpresa:String(config.provedor||'simulador_local'),ambiente:config.ambiente==='producao'?'producao':'homologacao',
  regime:String(config.regime_tributario||''),percentualTributos:config.percentual_tributos_aproximado==null?null:Number(config.percentual_tributos_aproximado),
  homologadoEm:homologacao?.em?new Date(String(homologacao.em instanceof Date?homologacao.em.toISOString():homologacao.em)).toISOString():null,
  certificado:cert?{situacao:certificateSituation(cert.valido_ate instanceof Date?cert.valido_ate:new Date(String(cert.valido_ate))).situacao,cnpj:String(cert.cnpj)}:{situacao:'ausente',cnpj:null},
  cnpjEmpresa:String(config.cnpj||''),municipio}
 return {...decidirRota(entrada),entrada}
}
