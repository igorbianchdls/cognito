'use client'

import PageContainer from '@/components/layout/PageContainer'
import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'
import SettingsPanel from '@/products/auth/frontend/components/SettingsPanel'
import type { SettingsSection, SettingsState } from '@/products/auth/shared/settingsContracts'

type SettingsPageProps = {
  initialState: SettingsState
  initialSection?: SettingsSection
}

export default function SettingsPage({ initialState, initialSection }: SettingsPageProps) {
  return (
    <AppShell insetClassName="h-svh overflow-hidden bg-slate-100">
      <PageContainer className="h-auto min-h-0 flex-1 overflow-y-auto bg-slate-100">
        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
          <header className="mb-5">
            <p className="text-sm text-slate-500">{initialState.workspace.name}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-950">Configurações</h1>
          </header>
          <SettingsPanel initialState={initialState} initialSection={initialSection} variant="page" />
        </main>
      </PageContainer>
    </AppShell>
  )
}
