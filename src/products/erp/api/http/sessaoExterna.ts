// Sessão do ERP montada fora do navegador: pela chave de API (age como quem a criou) ou pelo conector do Claude/ChatGPT
// (a pessoa da conexão na empresa escolhida). Com ela, as rotas de sempre rodam com as mesmas permissões e regras, sem
// procurar o login do Clerk.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { ErpAccessContext } from '../../server/core/access'

export const sessaoExterna = new AsyncLocalStorage<ErpAccessContext>()
