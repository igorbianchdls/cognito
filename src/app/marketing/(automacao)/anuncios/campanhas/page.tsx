import { Suspense } from 'react'
import { Campanhas } from '@/products/marketing/frontend/anuncios/Campanhas'

export const metadata = { title: 'Campanhas · Anúncios · Otto' }

export default function CampanhasPage() { return <Suspense><Campanhas /></Suspense> }
