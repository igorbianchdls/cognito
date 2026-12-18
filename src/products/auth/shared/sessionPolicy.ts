// Política da sessão (dezembro de 2026): sai depois de 2 horas sem uso, com aviso 1 minuto antes, e pede o login de
// novo 7 dias depois da entrada, mesmo com uso contínuo. Funções puras: SessionGuard aplica no navegador.
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000
export const SESSION_WARNING_MS = 60 * 1000
export const SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000

export type SessionState = { estado: 'ok' } | { estado: 'aviso'; restanteMs: number } | { estado: 'inatividade' } | { estado: 'expirada' }

/** Situação da sessão agora: ultimaAtividade e criadaEm em milissegundos (Date.now()). */
export function sessionState(input: { agora: number; ultimaAtividade: number; criadaEm: number | null }): SessionState {
  if (input.criadaEm !== null && input.agora - input.criadaEm >= SESSION_MAX_MS) return { estado: 'expirada' }
  const parado = input.agora - input.ultimaAtividade
  if (parado >= SESSION_IDLE_MS) return { estado: 'inatividade' }
  if (parado >= SESSION_IDLE_MS - SESSION_WARNING_MS) return { estado: 'aviso', restanteMs: SESSION_IDLE_MS - parado }
  return { estado: 'ok' }
}

/** Endereço do login depois de encerrar: diz o motivo e volta para a página em que a pessoa estava. */
export function loginAfterExit(motivo: 'inatividade' | 'expirada', paginaAtual: string) {
  const volta = /^\/(?!\/)/.test(paginaAtual) && paginaAtual !== '/' ? `&redirect_url=${encodeURIComponent(paginaAtual)}` : ''
  return `/login?motivo=${motivo}${volta}`
}
