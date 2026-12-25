// Página pública de agendamento de uma clínica.
import { cache } from 'react'
import { notFound } from 'next/navigation'
import { AgendarView } from '@/products/clinica/frontend/AgendarView'
import { banco, ClinicaError } from '@/products/clinica/server/core/db'
import { paginaPublica } from '@/products/clinica/server/online/publico'
import { diaLocal } from '@/products/clinica/shared/regras'

export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ slug: string }> }
const ler = cache(async (slug: string) => paginaPublica(banco, slug).catch(e => { if (e instanceof ClinicaError) return null; throw e }))
export async function generateMetadata({ params }: Props) {
  const p = await ler((await params).slug)
  return p ? { title: `Agendar · ${p.titulo}`, description: p.descricao ?? undefined } : { robots: { index: false } }
}
export default async function AgendarPage({ params }: Props) {
  const { slug } = await params, pagina = await ler(slug)
  if (!pagina) notFound()
  return <AgendarView slug={slug} pagina={JSON.parse(JSON.stringify(pagina))} hoje={diaLocal(new Date(), 'America/Sao_Paulo')} />
}
