import { AsyncLocalStorage } from 'node:async_hooks'
import type { ErpAccessContext } from '../../server/core/access'

export type ErpHttpContext = { correlationId: string; request: Request; session?: ErpAccessContext }
export const erpHttpContext = new AsyncLocalStorage<ErpHttpContext>()
