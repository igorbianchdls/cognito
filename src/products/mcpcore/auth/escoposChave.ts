// Conector MCP com chave de API (Authorization: Bearer otto_sk_…): o agente vê as mesmas ferramentas do Claude e do
// ChatGPT, filtradas pelos escopos da chave (produto × leitura/escrita). Com OAuth nada muda: todas continuam visíveis.
import { PluginError, type PluginPrincipal } from '../shared/contracts'

export type ProdutoChave = 'erp' | 'crm' | 'notas' | 'analytics'

/** Produto cujo escopo libera a ferramenta; null = sempre liberada (meu_acesso); 'indisponivel' = não vale para chaves. */
export function produtoDaFerramenta(name: string): ProdutoChave | null | 'indisponivel' {
  if (name === 'meu_acesso') return null
  if (/^(crm|anuncios)_/.test(name)) return 'crm'
  if (name.startsWith('notas_')) return 'notas'
  if (name.startsWith('analytics_')) return 'analytics'
  // Drive e Editor de vídeo ainda não têm escopo de chave: ficam só no conector com login.
  if (/^(drive|video)_/.test(name)) return 'indisponivel'
  return 'erp'
}

export function ferramentaPermitida(principal: PluginPrincipal, name: string, write: boolean): boolean {
  if (!principal.chave) return true
  const produto = produtoDaFerramenta(name)
  if (produto === null) return true
  if (produto === 'indisponivel') return false
  return principal.chave.escopos.includes(`${produto}:${write ? 'escrita' : 'leitura'}`)
}

export function exigirEscopoDaChave(principal: PluginPrincipal, name: string, write: boolean) {
  if (ferramentaPermitida(principal, name, write)) return
  const produto = produtoDaFerramenta(name)
  throw new PluginError('INSUFFICIENT_SCOPE', produto === 'indisponivel' ? 'Esta ferramenta não está disponível com chave de API.'
    : `Esta chave não tem o escopo ${produto}:${write ? 'escrita' : 'leitura'}. Crie uma chave com esse escopo em Configurações › API e chaves.`, 403)
}
