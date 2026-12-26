import {runQuery,type SQLClient} from '@/lib/postgres'
import type {FiscalNoteFile} from '../../../shared/fiscalContracts'

// XML oficiais das notas de produto (erp.notas_fiscais_xml): a tabela só recebe linhas, nunca muda nem apaga.

type Row=Record<string,unknown>
type Tipo='nfe_assinada'|FiscalNoteFile['tipo']

/** Nota assinada, gravada antes do envio. Uma nova tentativa com a mesma chave ganha outra linha. */
export async function guardarAssinada(client:SQLClient,company:number,actor:number,nota:unknown,chave:string,xml:string){
 await client.query(`INSERT INTO erp.notas_fiscais_xml(empresa_id,nota_fiscal_id,tipo,sequencial,chave_acesso,xml,criado_por)
  SELECT $1,$2,'nfe_assinada',coalesce(max(sequencial),0)+1,$3,$4,$5 FROM erp.notas_fiscais_xml WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND tipo='nfe_assinada' AND chave_acesso=$3`,[company,nota,chave,xml,actor])
}
/** Arquivos que a SEFAZ devolveu. O mesmo arquivo de novo (consulta repetida) é ignorado. */
export async function guardarArquivos(client:SQLClient,company:number,actor:number,nota:unknown,chave:string,arquivos:FiscalNoteFile[]|undefined){
 for(const arquivo of arquivos??[])await client.query(`INSERT INTO erp.notas_fiscais_xml(empresa_id,nota_fiscal_id,tipo,sequencial,chave_acesso,xml,criado_por) VALUES($1,$2,$3,$4,$5,$6,$7)
  ON CONFLICT(empresa_id,nota_fiscal_id,tipo,chave_acesso,sequencial) DO NOTHING`,[company,nota,arquivo.tipo,arquivo.sequencial??1,chave,arquivo.xml,actor])
}
export async function lerXmlGuardado(client:Pick<SQLClient,'query'>|null,company:number,nota:unknown,tipo:Tipo,chave:string,sequencial?:number){
 const sql=`SELECT xml FROM erp.notas_fiscais_xml WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND tipo=$3 AND chave_acesso=$4 AND ($5::int IS NULL OR sequencial=$5) ORDER BY sequencial DESC LIMIT 1`
 const params=[company,nota,tipo,chave,sequencial??null],[row]=client?(await client.query(sql,params)).rows as Row[]:await runQuery<Row>(sql,params)
 return row?String(row.xml):null
}
/** Todas as chaves que esta nota já usou em envios. */
export async function chavesEnviadas(client:SQLClient,company:number,nota:unknown){
 return ((await client.query(`SELECT DISTINCT chave_acesso FROM erp.notas_fiscais_xml WHERE empresa_id=$1 AND nota_fiscal_id=$2 AND tipo='nfe_assinada'`,[company,nota])).rows as Row[]).map(row=>String(row.chave_acesso))
}
