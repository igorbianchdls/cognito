// Quem pode importar quem entre CRM, Automações e Marketing (dezembro de 2026). As Automações usam o CRM (contatos,
// canais, envio); o CRM chama as Automações só pelos pontos de entrada; o Marketing (vídeo e anúncios) usa os dois. O CRM
// e as Automações nunca importam o Marketing. Dentro do CRM, o atendimento não importa vendas.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, normalize, dirname } from 'node:path'
import { test } from 'node:test'

const IMPORT = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g
function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? arquivos(p) : /\.(ts|tsx)$/.test(n) ? [p] : [] })
}
/** Cada import de um produto, como caminho a partir de src/ (só os do projeto). */
function importsDe(produto: string) {
  return arquivos(`src/products/${produto}`).flatMap(arquivo => [...readFileSync(arquivo, 'utf8').matchAll(IMPORT)].flatMap(([, spec]) => {
    if (spec.startsWith('@/')) return [{ arquivo, alvo: spec.slice(2) }]
    if (spec.startsWith('.')) return [{ arquivo, alvo: normalize(join(dirname(arquivo), spec)).replace(/^src\//, '') }]
    return []
  }))
}

test('CRM e Automações não importam o Marketing', () => {
  for (const produto of ['crm', 'automacoes']) {
    const errados = importsDe(produto).filter(i => i.alvo.startsWith('products/marketing/'))
    assert.deepEqual(errados, [], `${produto} importa o Marketing`)
  }
})

test('o CRM chama as Automações só pelos pontos de entrada', () => {
  const PERMITIDOS = ['products/automacoes/server/motor', 'products/automacoes/server/disparos', 'products/automacoes/server/gatilhos',
    'products/automacoes/server/email', 'products/automacoes/shared/fluxos']
  const errados = importsDe('crm').filter(i => i.alvo.startsWith('products/automacoes/') && !PERMITIDOS.includes(i.alvo.replace(/\.(ts|tsx)$/, '')))
  assert.deepEqual(errados, [], 'o CRM importa uma parte interna das Automações: exponha pelo motor, pelos disparos ou pelos gatilhos')
})

test('no CRM, o atendimento não depende de vendas e o core não depende de ninguém', () => {
  const crm = importsDe('crm')
  const doAtendimento = crm.filter(i => i.arquivo.startsWith('src/products/crm/server/atendimento/') && i.alvo.startsWith('products/crm/server/vendas/'))
  assert.deepEqual(doAtendimento, [], 'o atendimento importa vendas: quem só usa o atendimento não deve carregar o pacote de vendas')
  const doCore = crm.filter(i => i.arquivo.startsWith('src/products/crm/server/core/') && i.alvo.startsWith('products/crm/server/') && !i.alvo.startsWith('products/crm/server/core/'))
  assert.deepEqual(doCore, [], 'o core importa um domínio')
})

test('o Marketing não usa telas do CRM', () => {
  const errados = importsDe('marketing').filter(i => i.alvo.startsWith('products/crm/frontend/'))
  assert.deepEqual(errados, [])
})

test('ninguém importa a Clínica (só o relógio da plataforma), e ela não usa telas dos outros produtos de dados', () => {
  for (const produto of ['erp', 'crm', 'automacoes', 'marketing', 'analytics', 'notas']) {
    assert.deepEqual(importsDe(produto).filter(i => i.alvo.startsWith('products/clinica/')), [], `${produto} importa a Clínica`)
  }
  assert.deepEqual(importsDe('clinica').filter(i => /^products\/(erp|crm|automacoes|marketing|notas|analytics)\/frontend\//.test(i.alvo)), [])
})
