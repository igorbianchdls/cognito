import { redirect } from 'next/navigation'
import { auth } from '@clerk/nextjs/server'
import { empresasDaPessoa } from '@/products/plataforma/server/empresa'
import { inicioPorCategoria } from '@/products/plataforma/shared/categorias'

/** Entrada do sistema ("Abrir o sistema" da landing): abre onde a categoria da empresa ativa começa
 *  (as Automações para Marketing, o ERP para Gestão e Completo). A raiz "/" é a landing page. */
export default async function Inicio() {
  const { userId, orgId } = await auth()
  let destino = '/erp'
  if (userId) {
    const empresas = await empresasDaPessoa(userId).catch(() => [])
    const ativa = empresas.find(e => e.organizacao === orgId) ?? (orgId ? undefined : empresas[0])
    if (ativa) destino = inicioPorCategoria[ativa.categoria]
  }
  redirect(destino)
}
