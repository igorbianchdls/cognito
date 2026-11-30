// Migrações do Supabase: nome no formato certo, versão única (duas com a mesma versão fazem a segunda ser pulada
// em produção, como aconteceu com "acesso" em dezembro de 2026) e o banco de teste usando só nomes que existem.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const pasta = 'supabase/migrations'
const arquivos = readdirSync(pasta).filter(f => f.endsWith('.sql')).sort()

test('toda migração se chama <versão de 14 dígitos>_<nome>.sql', () => {
  assert.deepEqual(arquivos.filter(f => !/^\d{14}_[a-z0-9_]+\.sql$/.test(f)), [])
})

test('nenhuma versão se repete', () => {
  const vistas = new Map<string, string>()
  const repetidas: string[] = []
  for (const f of arquivos) {
    const v = f.slice(0, 14)
    if (vistas.has(v)) repetidas.push(`${vistas.get(v)} e ${f}`)
    vistas.set(v, f)
  }
  assert.deepEqual(repetidas, [])
})

test('nenhum nome se repete (o banco de teste acha a migração pelo nome)', () => {
  const nomes = arquivos.map(f => f.slice(15, -4))
  assert.deepEqual(nomes.filter((n, i) => nomes.indexOf(n) !== i), [])
})

test('as migrações do banco de teste existem', () => {
  const script = readFileSync('tests/base/test-db.sh', 'utf8')
  const lista = /nomes="([^"]+)"/.exec(script)?.[1].split(/\s+/).filter(Boolean) ?? []
  assert.ok(lista.length > 10)
  const nomes = new Set(arquivos.map(f => f.slice(15, -4)))
  assert.deepEqual(lista.filter(n => !nomes.has(n)), [])
})

test('nenhuma migração cita o schema editor depois que ele foi apagado', () => {
  const fim = arquivos.findIndex(f => f.endsWith('_editor_para_marketing.sql'))
  assert.ok(fim >= 0)
  const depois = arquivos.slice(fim + 1).filter(f => /\beditor\.[a-z_]+/.test(readFileSync(`${pasta}/${f}`, 'utf8')))
  assert.deepEqual(depois, [])
})
