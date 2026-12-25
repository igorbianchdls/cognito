'use client'

/** Fala com as rotas da plataforma (/api/plataforma/…); o erro do servidor vira a mensagem. */
export async function api<T>(caminho: string, init: { method?: string; json?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/plataforma/${caminho}`, { method: init.method ?? (init.json ? 'POST' : 'GET'), cache: 'no-store',
    ...(init.json !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.json) } : {}) })
  const corpo = await res.json().catch(() => ({})) as T & { erro?: string }
  if (!res.ok) throw new Error(corpo.erro ?? 'Não foi possível concluir.')
  return corpo
}
