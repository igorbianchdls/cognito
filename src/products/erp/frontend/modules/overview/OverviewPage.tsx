'use client'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { VisaoGeralDashboard } from '../dashboards/visao-geral/VisaoGeralDashboard'
import { CertificateAlert } from './CertificateAlert'
import { ProfileHome } from './ProfileHome'

export function OverviewPage() {
  const access = useErpAccess()
  // Espera as permissões: sem isso o painel piscaria o erro de permissão antes dos atalhos.
  if (access.loading) return null
  if (!access.error && !access.can('erp.relatorios.visualizar')) return <ProfileHome />
  return <><CertificateAlert /><VisaoGeralDashboard /></>
}
