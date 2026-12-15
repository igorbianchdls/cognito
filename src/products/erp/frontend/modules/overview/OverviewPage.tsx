'use client'
import { VisaoGeralDashboard } from '../dashboards/visao-geral/VisaoGeralDashboard'
import { CertificateAlert } from './CertificateAlert'

export function OverviewPage() {
  return <><CertificateAlert /><VisaoGeralDashboard /></>
}
