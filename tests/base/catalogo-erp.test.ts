// O catálogo do ERP (tests/base/erp-catalogo.json) é a estrutura da produção da qual os testes do ERP montam o banco.
// Se uma migração nova mexe no ERP ou no shared e o catálogo não foi gerado de novo, os testes passariam contra uma
// estrutura velha: este teste pede para gerar de novo (node scripts/erp/gerar-catalogo-teste.mjs, depois de aplicar).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const catalogo = JSON.parse(readFileSync('tests/base/erp-catalogo.json', 'utf8')) as {
  date: string; scope: string; migracoes?: { version: string }[]; perfis: unknown[]; rls: unknown[]
}

test('o catálogo do ERP é só estrutura, sem dados de empresas', () => {
  assert.match(catalogo.scope, /sem dados comerciais/)
  assert.ok(catalogo.rls.length > 50)
  const texto = readFileSync('tests/base/erp-catalogo.json', 'utf8')
  assert.doesNotMatch(texto, /postgres(ql)?:\/\/[^"\s]+@|sb_secret_[A-Za-z0-9]{10}|sk_live_/, 'nada de conexão ou chave no catálogo')
})

/** Migrações de propósito ainda não aplicadas em produção (com o motivo). */
const PENDENTES: Record<string, string> = {
  // Apaga os bytes dos PDFs fiscais do banco depois de conferir que todos estão no Storage; roda só pelo
  // scripts/erp/fiscal-pdf-storage.mjs (verificação byte a byte). Em 30/11/2026: 43 PDFs com arquivo, 28 ainda com bytes.
  '20261010110100': 'finalização dos PDFs fiscais no Storage (apaga dados; decisão manual)',
}

test('o catálogo do ERP está em dia com as migrações do ERP e do shared', () => {
  assert.ok(catalogo.migracoes?.length, 'catálogo sem a lista de migrações: gere de novo')
  const aplicadas = new Set(catalogo.migracoes!.map(m => m.version))
  const faltam = readdirSync('supabase/migrations').filter(f => f.endsWith('.sql')).sort()
    .filter(f => !aplicadas.has(f.slice(0, 14)) && !PENDENTES[f.slice(0, 14)])
    .filter(f => /\b(erp|shared)\.[a-z_]+/.test(readFileSync(`supabase/migrations/${f}`, 'utf8')))
  assert.deepEqual(faltam, [], 'aplique a migração em produção e rode: node scripts/erp/gerar-catalogo-teste.mjs')
})
