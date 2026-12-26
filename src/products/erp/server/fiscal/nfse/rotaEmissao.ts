import type {SQLClient} from '@/lib/postgres'
import {certificateSituation,type CertificateSituation} from '../certificados'
import {municipioNfse,type MunicipioNfse} from '../governo/municipios'

// A empresa pode emitir a NFS-e pela API do governo? Regra completa, com exemplos, em ../governo/README.md, "Quem pode
// emitir". MEI e ME/EPP do Simples emitem pelo Emissor Nacional em qualquer município (Resoluções CGSN 169/2022 e
// 191/2026, esta desde 1º/11/2026); o sistema próprio da prefeitura só impede o lucro presumido e o real.
// A nota guarda a resposta e o motivo (integracao_snapshot.rota).

export type DecisaoRota={destino:'governo'|'simulador'|'bloqueada';motivo:string}
export const PROVEDOR_GOVERNO='governo_nacional'
/** Regimes que emitem pelo Emissor Nacional em qualquer município, com ou sem sistema próprio da prefeitura. */
export const REGIMES_EMISSOR_NACIONAL=new Set(['mei','simples_nacional','simples_nacional_excesso'])

/** Chave geral (ERP_NFSE_GOVERNO_ATIVO=0 desliga): só para quando uma mudança do governo quebrar a integração. */
export function governoAtivo(env:Record<string,string|undefined>=process.env){
 return !['0','false','nao','não','off','desligado'].includes(String(env.ERP_NFSE_GOVERNO_ATIVO??'').trim().toLowerCase())
}

export type EntradaRota={
 ativo:boolean;provedorEmpresa:string;ambiente:'homologacao'|'producao';regime:string;percentualTributos:number|null
 /** Data da primeira NFS-e autorizada pelo governo em homologação (libera a produção). */
 homologadoEm:string|null
 certificado:{situacao:CertificateSituation;cnpj:string|null};cnpjEmpresa:string
 municipio:(Pick<MunicipioNfse,'aderente_emissor_nacional'|'regimes_permitidos'>&{verificado_em?:string})|null
}

/** Função pura: decide e explica. "bloqueada" quando a empresa emite pelo governo e algo impede: não há outro caminho. */
export function decidirRota(e:EntradaRota):DecisaoRota{
 const naoDa=(motivo:string):DecisaoRota=>({destino:'bloqueada',motivo:`${motivo} Ajuste em Configurações › Fiscal e certificado.`})
 if(e.provedorEmpresa!==PROVEDOR_GOVERNO)return {destino:'simulador',motivo:'Empresa no simulador: a nota é simulada.'}
 if(!e.ativo)return naoDa('A emissão pela API do governo está desligada no momento.')
 if(e.certificado.situacao==='ausente')return naoDa('Falta o certificado digital A1.')
 if(e.certificado.situacao==='vencido')return naoDa('O certificado digital da empresa venceu.')
 if(e.certificado.cnpj!==e.cnpjEmpresa)return naoDa('O certificado digital é de outro CNPJ.')
 const nacionalPorRegime=REGIMES_EMISSOR_NACIONAL.has(e.regime)
 if(!nacionalPorRegime){
  if(!e.municipio||e.municipio.aderente_emissor_nacional===null)return naoDa('O município da empresa ainda não foi verificado no Sistema Nacional NFS-e.')
  if(!e.municipio.aderente_emissor_nacional)return naoDa('O município da empresa tem sistema próprio de NFS-e, que o ERP não atende para lucro presumido ou real: emita pelo site da prefeitura.')
  if(e.municipio.regimes_permitidos&&!e.municipio.regimes_permitidos.includes(e.regime))return naoDa('Neste município, o regime tributário da empresa não emite pelo governo.')
 }
 if(e.regime!=='mei'&&e.percentualTributos===null)return naoDa('Falta o percentual aproximado de tributos (exigido pelo governo).')
 if(e.ambiente==='producao'&&!e.homologadoEm)return naoDa('Falta o primeiro teste em homologação pela API do governo (uma nota autorizada).')
 return {destino:'governo',motivo:nacionalPorRegime
  ?(e.regime==='mei'?'MEI emite pelo Emissor Nacional em qualquer município: emitida pela API do governo, sem custo.':'Empresa do Simples emite pelo Emissor Nacional em qualquer município: emitida pela API do governo, sem custo.')
  :'Município no Emissor Nacional e certificado válido: emitida pela API do governo, sem custo.'}
}

type Row=Record<string,unknown>
/** Junta o que a regra precisa (certificado, município, homologação) e decide. `config` é a configuração fiscal ativa. */
export async function rotaDaEmpresa(client:SQLClient,company:number,config:Row,opcoes:{forcarMunicipio?:boolean}={}){
 const [cert]=(await client.query(`SELECT cnpj,valido_ate FROM erp.certificados_fiscais WHERE empresa_id=$1 AND configuracao_fiscal_id=$2 AND ativo`,[company,config.id])).rows as Row[]
 const precisaMunicipio=config.provedor===PROVEDOR_GOVERNO&&governoAtivo()
  &&!REGIMES_EMISSOR_NACIONAL.has(String(config.regime_tributario||''))
 const municipio=precisaMunicipio?await municipioNfse(client,company,String(config.endereco_codigo_municipio||''),{forcar:opcoes.forcarMunicipio}):null
 const [homologacao]=(await client.query(`SELECT min(autorizada_em) AS em FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo='nfse' AND provedor=$2 AND ambiente='homologacao'
  AND status IN ('emitida','cancelada')`,[company,PROVEDOR_GOVERNO])).rows as Row[]
 const entrada:EntradaRota={ativo:governoAtivo(),provedorEmpresa:String(config.provedor||'simulador_local'),ambiente:config.ambiente==='producao'?'producao':'homologacao',
  regime:String(config.regime_tributario||''),percentualTributos:config.percentual_tributos_aproximado==null?null:Number(config.percentual_tributos_aproximado),
  homologadoEm:homologacao?.em?new Date(String(homologacao.em instanceof Date?homologacao.em.toISOString():homologacao.em)).toISOString():null,
  certificado:cert?{situacao:certificateSituation(cert.valido_ate instanceof Date?cert.valido_ate:new Date(String(cert.valido_ate))).situacao,cnpj:String(cert.cnpj)}:{situacao:'ausente',cnpj:null},
  cnpjEmpresa:String(config.cnpj||''),municipio}
 return {...decidirRota(entrada),entrada}
}
