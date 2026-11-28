'use client'

// Exportar o que está na tela: CSV (abre no Excel, com acentos) de qualquer tabela.
export function baixarCsv(nome: string, linhas: Record<string, unknown>[] | null | undefined) {
  if (!linhas?.length) return
  const colunas = [...new Set(linhas.flatMap(l => Object.keys(l)))]
  const celula = (v: unknown) => { const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[";\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const texto = '﻿' + [colunas.join(';'), ...linhas.map(l => colunas.map(c => celula(l[c])).join(';'))].join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }))
  a.download = `${nome.replace(/[^\w\- ]+/g, '').trim() || 'relatorio'}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
