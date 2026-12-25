import { Suspense } from 'react'
import { Casca } from '@/products/clinica/frontend/Casca'

export const metadata = { title: 'Clínica · Otto' }

/** Clínica: agenda, pacientes, prontuário, cobranças e convênios. */
export default function ClinicaLayout({ children }: { children: React.ReactNode }) {
  return <Casca><Suspense>{children}</Suspense></Casca>
}
