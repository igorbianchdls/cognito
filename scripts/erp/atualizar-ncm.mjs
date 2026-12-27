// Baixa a tabela oficial de NCM (Portal Único Siscomex) e regrava src/products/erp/server/fiscal/nfe/ncmTabela.ts.
// Uso: npm run erp:atualizar-ncm. A tabela muda algumas vezes por ano (resoluções Gecex).
import { writeFileSync } from 'node:fs'

const URL_TABELA = 'https://portalunico.siscomex.gov.br/classif/api/publico/nomenclatura/download/json?perfil=PUBLICO'
const resposta = await fetch(URL_TABELA)
if (!resposta.ok) throw new Error(`O Siscomex respondeu ${resposta.status}.`)
const tabela = await resposta.json()
const codigos = [...new Set(tabela.Nomenclaturas.map(item => String(item.Codigo).replace(/\D/g, '')).filter(codigo => codigo.length === 8))].sort()
const vigencia = String(tabela.Data_Ultima_Atualizacao_NCM).match(/\d{2}\/\d{2}\/\d{4}/)?.[0]
if (codigos.length < 9000 || !vigencia) throw new Error('A tabela veio incompleta ou em outro formato: nada foi gravado.')

const grupos = new Map()
for (const codigo of codigos) grupos.set(codigo.slice(0, 4), (grupos.get(codigo.slice(0, 4)) ?? '') + codigo.slice(4))
const dados = [...grupos].map(([posicao, finais]) => posicao + finais).join('|')
writeFileSync(new URL('../../src/products/erp/server/fiscal/nfe/ncmTabela.ts', import.meta.url), `// Gerado por scripts/erp/atualizar-ncm.mjs: não edite à mão. Fonte: Portal Único Siscomex.
/** Data da tabela oficial guardada aqui. */
export const NCM_VIGENCIA = '${vigencia}'
// Por posição: os 4 primeiros números e, em seguida, os 4 finais de cada código dela.
const DADOS = '${dados}'

let codigos: Set<string> | null = null
/** O NCM de 8 números está na tabela oficial guardada. Código criado depois da data dela aparece como falso. */
export function ncmExiste(value: unknown) {
  codigos ??= new Set(DADOS.split('|').flatMap((grupo) => (grupo.slice(4).match(/\\d{4}/g) ?? []).map((final) => grupo.slice(0, 4) + final)))
  return codigos.has(String(value ?? '').replace(/\\D/g, ''))
}
`)
console.log(`${codigos.length} códigos, tabela de ${vigencia}.`)
