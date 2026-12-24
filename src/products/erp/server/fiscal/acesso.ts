import {runErpSystemEffects,withTransaction,type SQLClient} from '@/lib/postgres'

// Quem emite nota (perfil Vendas) usa os dados fiscais da empresa sem poder alterá-los, e quem só vê as próprias vendas
// só mexe nas notas delas (regras/permissoes.md, PE-08).

type Row=Record<string,unknown>

/**
 * Lê a configuração fiscal da empresa. No banco, a tabela só é visível para quem gerencia as configurações; sem isto,
 * quem emite pelo perfil Vendas veria "sem configuração" e a nota sairia no simulador, mesmo com provedor real ligado.
 * Vale para quem vê vendas; os demais continuam com o próprio acesso.
 */
export async function readFiscalConfig<T=Row>(client:Pick<SQLClient,'query'>|null,sql:string,params:unknown[]):Promise<T[]>{
 if(!client)return withTransaction(tx=>readFiscalConfig<T>(tx,sql,params))
 try{return (await runErpSystemEffects(client,'erp.vendas.visualizar',()=>client.query(sql,params))).rows as T[]}
 catch(error){
  // Sem a capacidade, a recusa vem antes de qualquer consulta à tabela: a transação segue válida.
  if((error as {code?:string}).code!=='42501')throw error
  return (await client.query(sql,params)).rows as T[]
 }
}

/** Condição (começa com AND) para quem só vê as próprias vendas: as notas delas e as avulsas que a pessoa criou. */
export const noteScope=(note:string)=>` AND ((SELECT shared.erp_vendedor_restrito()) IS NULL OR ${note}.direcao='entrada'
  OR (${note}.venda_id IS NULL AND ${note}.criado_por=(SELECT shared.current_user_id()))
  OR EXISTS(SELECT 1 FROM erp.vendas venda_da_nota WHERE venda_da_nota.empresa_id=${note}.empresa_id AND venda_da_nota.id=${note}.venda_id
   AND venda_da_nota.vendedor_id=(SELECT shared.erp_vendedor_restrito())))`
