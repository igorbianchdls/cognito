'use client'

import { useAuth } from '@clerk/nextjs'
import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'

import { ERP_CAPABILITIES, type ErpCapability } from '@/products/erp/shared/professionalContracts'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'
import { setErpTimeZone } from '@/products/erp/frontend/services/erpTimeZone'

const accessSchema = z.object({ capabilities: z.array(z.enum(ERP_CAPABILITIES)), fuso_horario: z.string().optional() })
type AccessState = { key: string; capabilities: ErpCapability[]; error: string | null }

type AccessBody = { capabilities: ErpCapability[]; fuso_horario?: string }
// Uma busca só por pessoa/empresa/sessão: o menu, as abas e a página usam o mesmo resultado (antes cada componente
// buscava de novo — 3 chamadas ao abrir o ERP) e a troca de página já começa com as permissões na mão.
const accessRequests = new Map<string, Promise<AccessBody>>()

function loadAccess(key: string, getToken: (options?: { skipCache?: boolean }) => Promise<string | null>, fresh: boolean) {
  const cached = accessRequests.get(key)
  if (cached) return cached
  const request = (async () => {
    const token = await getToken(fresh ? { skipCache: true } : undefined)
    if (!token) throw new Error('Sua sessão expirou. Entre novamente para carregar o menu.')
    const response = await fetch('/api/erp/acesso', { cache: 'no-store', credentials: 'same-origin', headers: { Authorization: `Bearer ${token}` } })
    return parseErpResponse<AccessBody>(response, accessSchema)
  })()
  accessRequests.set(key, request)
  // Falhou: a próxima tentativa busca de novo.
  request.catch(() => { if (accessRequests.get(key) === request) accessRequests.delete(key) })
  return request
}

export function useErpAccess() {
  const { isLoaded, isSignedIn, userId, orgId, sessionId, getToken } = useAuth()
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<AccessState | null>(null)
  const key = JSON.stringify([userId, orgId, sessionId, revision])
  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return
    let alive = true
    loadAccess(key, getToken, revision > 0).then((body) => {
      // Datas padrão das telas passam a usar o fuso da empresa ativa.
      setErpTimeZone(body.fuso_horario)
      if (alive) setState({ key, capabilities: body.capabilities, error: null })
    }).catch((error: unknown) => {
      if (alive) setState({ key, capabilities: [], error: error instanceof Error ? error.message : 'Não foi possível carregar suas permissões.' })
    })
    return () => { alive = false }
  }, [isLoaded, isSignedIn, key, getToken, revision])

  // Never expose permissions from the previous user, session or company.
  const current = isLoaded && isSignedIn && state?.key === key ? state : null
  const capabilities = current?.capabilities ?? []
  return {
    loading: !isLoaded || Boolean(isSignedIn && !current),
    error: isLoaded && !isSignedIn ? 'Entre novamente para carregar o menu.' : current?.error ?? null,
    capabilities,
    refresh,
    can: (capability: ErpCapability) => capabilities.includes(capability),
  }
}
