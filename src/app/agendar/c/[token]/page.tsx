// O link da consulta: o paciente vê, confirma ou cancela.
import { notFound } from 'next/navigation'
import { ConfirmarView } from '@/products/clinica/frontend/ConfirmarView'
import { banco, ClinicaError } from '@/products/clinica/server/core/db'
import { verConfirmacao } from '@/products/clinica/server/online/publico'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Sua consulta', robots: { index: false }, referrer: 'no-referrer' as const }
export default async function ConfirmarPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const a = await verConfirmacao(banco, token).catch(e => { if (e instanceof ClinicaError) return null; throw e })
  if (!a) notFound()
  return <ConfirmarView token={token} inicial={JSON.parse(JSON.stringify(a))} />
}
