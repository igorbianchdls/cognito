// Página pública de um formulário de captura do CRM: os campos escolhidos, envio sem JavaScript (o servidor responde
// com esta mesma página e a mensagem de sucesso) e as UTMs do link repassadas no envio.
import { notFound } from 'next/navigation'
import { appDb } from '@/products/crm/server/core/db'
import { lerFormulario } from '@/products/crm/server/vendas/formularios'

export const dynamic = 'force-dynamic'
export const metadata = { robots: { index: false } }

const UTMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']

export default async function FormularioPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params, q = await searchParams
  const f = await lerFormulario(appDb.service, token).catch(() => null)
  if (!f) notFound()
  const campo = 'mt-1 w-full rounded-lg border border-[#d9d9de] bg-white px-3 py-2 text-[15px] text-[#111] outline-none focus:border-[#2563eb]'
  return <main className="min-h-dvh bg-[#f6f6f8] px-4 py-10 text-[#111]">
    <div className="mx-auto w-full max-w-md rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.08)]">
      <h1 className="text-[22px] font-semibold">{f.title || f.name}</h1>
      {q.enviado ? <p role="status" className="mt-4 rounded-lg bg-[#e9f7ec] px-3 py-3 text-[15px] text-[#22743a]">{f.success_message ?? 'Recebemos seus dados. Obrigado!'}</p> :
        <form method="post" action={`/api/crm/formulario/${token}`} className="mt-4 grid gap-3">
          {f.fields.map(c => <label key={c.chave} className="text-[14px] text-[#444]">{c.rotulo}{c.obrigatorio ? ' *' : ''}
            {c.tipo === 'texto_longo' ? <textarea name={c.chave} required={c.obrigatorio} rows={4} maxLength={2000} className={campo} />
              : <input name={c.chave} required={c.obrigatorio} maxLength={200} type={c.tipo === 'email' ? 'email' : c.tipo === 'telefone' ? 'tel' : 'text'} autoComplete={c.chave === 'nome' ? 'name' : c.tipo === 'email' ? 'email' : c.tipo === 'telefone' ? 'tel' : undefined} className={campo} />}
          </label>)}
          <input name="site" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute left-[-9999px] h-0 w-0 opacity-0" />
          {UTMS.filter(k => q[k]).map(k => <input key={k} type="hidden" name={k} value={String(q[k]).slice(0, 200)} />)}
          <button type="submit" className="mt-1 h-11 rounded-lg bg-[#111] text-[15px] font-medium text-white">Enviar</button>
        </form>}
    </div>
  </main>
}
