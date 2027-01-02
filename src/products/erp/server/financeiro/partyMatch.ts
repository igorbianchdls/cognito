// O nome do cliente ou fornecedor aparece na descrição do extrato? Funções puras, usadas nas sugestões de conciliação.
const SMALL_WORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'ltda', 'me', 'sa', 'eireli', 'epp', 'mei', 'cia', 'ss'])
const COMMON_WORDS = new Set(['comercio', 'comercial', 'servicos', 'servico', 'industria', 'cliente', 'fornecedor', 'empresa', 'loja', 'banco', 'grupo', 'brasil', 'distribuidora', 'pagamento', 'recebimento', 'teste'])

const split = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\bs\/a\b/g, 'sa').split(/[^a-z0-9]+/).filter(Boolean)

// A mesma descrição é comparada com muitos nomes: guarda a separação em palavras.
const cache = new Map<string, string[]>()
function words(text: string) {
  let result = cache.get(text)
  if (!result) { if (cache.size > 5000) cache.clear(); cache.set(text, result = split(text)) }
  return result
}

/** 0: não aparece. Até 9: parte do nome aparece. Acima de 10: o nome aparece (quanto mais palavras, maior). */
export function partyMatch(description: string, party: string | null | undefined) {
  const name = words(party || '').filter(word => !SMALL_WORDS.has(word))
  if (!name.length) return 0
  const text = words(description)
  // O banco costuma cortar o fim da descrição: a última palavra vale pelo começo.
  const last = text[text.length - 1] || ''
  const found = name.map(word => text.includes(word) || (last.length >= 4 && word.startsWith(last)))
  const count = found.filter(Boolean).length
  const distinctive = name.filter((word, i) => found[i] && word.length >= 4 && !COMMON_WORDS.has(word) && !/^\d+$/.test(word)).length
  if (count === name.length && (distinctive || name.length > 1)) return 10 + count
  // Nome do meio omitido: o primeiro e o último bastam.
  if (name.length > 2 && found[0] && found[name.length - 1] && distinctive) return 10 + count
  return distinctive ? Math.min(9, count) : 0
}
