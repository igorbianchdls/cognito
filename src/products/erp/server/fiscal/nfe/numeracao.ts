import type {SQLClient} from '@/lib/postgres'
import {limparDocumento} from '../../../shared/cpfCnpj'
import type {NfeModel} from './nfePayload'

// O número da NF-e e da NFC-e é dado pelo ERP: uma sequência por empresa, ambiente, modelo e série, sem buracos.
// A nota rejeitada fica com o número dela e o usa de novo quando é corrigida.

type Row=Record<string,unknown>
export const SERIE_PADRAO=1
export const serieDe=(config:Row,modelo:NfeModel)=>Number((modelo===65?config.serie_nfce:config.serie_nfe)??SERIE_PADRAO)

export async function reservarNumero(client:SQLClient,company:number,config:Row,nota:Row){
 const tipo=nota.tipo==='nfce'?'nfce':'nfe',modelo:NfeModel=tipo==='nfce'?65:55,serie=serieDe(config,modelo),ambiente=String(nota.ambiente),cnpj=limparDocumento(config.cnpj)
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`erp:numero-nota:${company}:${ambiente}:${modelo}:${serie}`])
 const atual=Number(nota.numero||0),perdido=(nota.integracao_snapshot as Row|null)?.numero_perdido===true
 if(atual>0&&!perdido&&Number(nota.serie)===serie){
  const [inutilizado]=(await client.query(`SELECT 1 FROM erp.inutilizacoes_nfe WHERE empresa_id=$1 AND ambiente=$2 AND modelo=$3 AND coalesce(serie,$6)=$4 AND status<>'falha' AND $5 BETWEEN numero_inicial AND numero_final LIMIT 1`,
   [company,ambiente,modelo,serie,atual,SERIE_PADRAO])).rows
  if(!inutilizado)return {serie,numero:atual}
 }
 // Conta também as notas canceladas e excluídas: número usado nunca volta.
 const [row]=(await client.query(`SELECT greatest(
   (SELECT max(numero::bigint) FROM erp.notas_fiscais WHERE empresa_id=$1 AND tipo=$2 AND direcao='saida' AND modo_operacao='real' AND ambiente=$3 AND serie=$4::text AND numero ~ '^[0-9]{1,9}$'
     AND upper(regexp_replace(coalesce(emitente_snapshot->>'cnpj',''),'[^0-9A-Za-z]','','g')) IN ('',$5)),
   (SELECT max(numero_final) FROM erp.inutilizacoes_nfe WHERE empresa_id=$1 AND ambiente=$3 AND modelo=$6 AND coalesce(serie,$7)=$4::int AND status<>'falha'),0)::bigint AS ultimo`,
  [company,tipo,ambiente,String(serie),cnpj,modelo,SERIE_PADRAO])).rows as Row[]
 const inicial=Number((modelo===65?config.proximo_numero_nfce:config.proximo_numero_nfe)??1)
 return {serie,numero:Math.max(Number(row.ultimo)+1,inicial)}
}
