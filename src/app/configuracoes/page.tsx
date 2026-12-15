import { redirect } from 'next/navigation'

import { getSettingsState } from '@/products/auth/server/settingsRepository'
import { getClerkTenantBootstrapState } from '@/products/auth/server/authTenantResolver'
import SettingsPage from '@/products/auth/frontend/pages/SettingsPage'
import { SETTINGS_SECTIONS, type SettingsSection } from '@/products/auth/shared/settingsContracts'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function ConfiguracoesPage({ searchParams }: { searchParams: Promise<{ secao?: string }> }) {
  const { secao } = await searchParams
  const initialSection = SETTINGS_SECTIONS.includes(secao as SettingsSection) ? (secao as SettingsSection) : undefined
  const bootstrap = await getClerkTenantBootstrapState()
  if (!bootstrap) redirect('/sign-in')
  if (bootstrap.needsOnboarding || !bootstrap.activeTenant) redirect('/onboarding')

  const settings = await getSettingsState({
    sharedUserId: bootstrap.sharedUserId,
    tenantId: bootstrap.activeTenant.tenantId,
  })

  return <SettingsPage initialState={settings} initialSection={initialSection} />
}
