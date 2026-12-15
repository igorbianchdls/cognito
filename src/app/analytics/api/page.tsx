import { redirect } from 'next/navigation'

/** A tela de chaves foi para Configurações › Tokens (vale para todos os produtos). */
export default function Page() { redirect('/configuracoes/api?produto=analytics') }
