'use client'
// Regras de envio (limite por pessoa e horário), marca e domínio do e-mail, e a situação do SMS.
import { useState } from 'react'
import { Card, Notice, campoCls, primario, secundario } from '@/products/analytics/frontend/ui'
import { chamar, useApi } from './api'

type Registro = { tipo: string; nome: string; valor: string; para: string; ok: boolean }
type Dominio = { dominio: string; spf: boolean; dmarc: boolean; dkim: boolean | null; pronto: boolean; registros: Registro[]; aviso: string | null }
export type Config = {
  email_ligado: boolean; sms_provedor: string | null; pode_editar: boolean
  regras: { daily_limit: number; send_from: string; send_until: string; timezone: string; sms_sender: string | null }
  email: { from_email: string | null; logo_url: string | null; brand_color: string | null; domain: string | null; domain_status: Partial<Dominio>; domain_checked_at: string | null; suspended_at: string | null; suspended_reason: string | null } | null
}
const campo = `${campoCls} mt-1 w-full`

export function useConfig() { return useApi<Config>('/api/marketing/automacoes/config') }

export function RegrasEnvio({ comSms = false }: { comSms?: boolean }) {
  const { dados, erro } = useConfig()
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  return <RegrasForm dados={dados} comSms={comSms} />
}

function RegrasForm({ dados, comSms }: { dados: Config; comSms: boolean }) {
  const [f, setF] = useState({ limite: dados.regras.daily_limit, de: dados.regras.send_from, ate: dados.regras.send_until, sms: dados.regras.sms_sender ?? '' })
  const [msg, setMsg] = useState<string | null>(null)
  async function salvar() {
    const r = await chamar('PUT', '/api/marketing/automacoes/config', { limite_diario: f.limite, de: f.de, ate: f.ate, remetente_sms: f.sms })
    setMsg(r.ok ? 'Regras salvas.' : r.erro)
  }
  return (
    <Card title="Regras de envio" className="h-fit">
      <div className="grid gap-3 text-[13px] text-[#555]">
        <p>Valem para jornadas e campanhas de e-mail, SMS e WhatsApp. Fora do horário, a jornada espera; quem passou do limite do dia fica de fora.</p>
        <label>Mensagens por pessoa a cada 24 h<input type="number" min={1} max={20} value={f.limite} onChange={e => setF({ ...f, limite: Number(e.target.value) })} className={campo} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label>Enviar a partir de<input type="time" value={f.de} onChange={e => setF({ ...f, de: e.target.value })} className={campo} /></label>
          <label>Até<input type="time" value={f.ate} onChange={e => setF({ ...f, ate: e.target.value })} className={campo} /></label>
        </div>
        {comSms ? <label>Nome no início do SMS (opcional)<input value={f.sms} maxLength={30} onChange={e => setF({ ...f, sms: e.target.value })} placeholder="Ex.: Loja X" className={campo} /></label> : null}
        {msg ? <p role="status">{msg}</p> : null}
        <button type="button" disabled={!dados.pode_editar} onClick={() => void salvar()} className={`${primario} w-fit`}>Salvar regras</button>
      </div>
    </Card>
  )
}

/** Marca (logo e cor) e domínio de envio, com a conferência de SPF, DKIM e DMARC. */
export function EmailMarca() {
  const { dados, erro, recarregar } = useConfig()
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  return <MarcaForm dados={dados} recarregar={recarregar} />
}

function MarcaForm({ dados, recarregar }: { dados: Config; recarregar: () => void }) {
  const [f, setF] = useState({ logo: dados.email?.logo_url ?? '', cor: dados.email?.brand_color ?? '#111111', dominio: dados.email?.domain ?? dados.email?.from_email?.split('@')[1] ?? '' })
  const [dom, setDom] = useState<Dominio | null>(dados.email?.domain_status?.registros ? dados.email.domain_status as Dominio : null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function salvar() {
    const r = await chamar('PUT', '/api/marketing/automacoes/email/marca', { logo_url: f.logo, cor: f.cor, dominio: f.dominio })
    setMsg(r.ok ? 'Marca salva.' : r.erro); if (r.ok) recarregar()
  }
  async function verificar() {
    setBusy(true)
    const s = await chamar('PUT', '/api/marketing/automacoes/email/marca', { logo_url: f.logo, cor: f.cor, dominio: f.dominio })
    const r = s.ok ? await chamar<Dominio>('POST', '/api/marketing/automacoes/email/dominio') : s
    setBusy(false)
    if (r.ok) { setDom(r.dados as Dominio); setMsg((r.dados as Dominio).pronto ? 'Domínio pronto para enviar.' : 'Faltam registros no DNS: veja a lista.') } else setMsg(r.erro)
  }
  return (
    <div className="mb-4 grid gap-4 lg:grid-cols-2">
      {dados.email?.suspended_at ? <div role="alert" className="rounded-xl border border-[#f3d2d2] bg-[#fdf6f6] p-4 text-[13px] text-[#8a2b2b] lg:col-span-2"><b>Envio de e-mail suspenso.</b> {dados.email.suspended_reason} Limpe a lista (tire endereços inválidos e quem não pediu para receber) e fale com o suporte para reativar.</div> : null}
      <Card title="Marca dos e-mails" className="h-fit">
        <div className="grid gap-3 text-[13px] text-[#555]">
          <label>Logo (endereço https da imagem)<input value={f.logo} onChange={e => setF({ ...f, logo: e.target.value })} placeholder="https://…/logo.png" className={campo} /></label>
          <label className="flex items-center gap-2">Cor principal<input type="color" value={f.cor} onChange={e => setF({ ...f, cor: e.target.value })} className="h-9 w-14 rounded border border-[#e2e2e2]" aria-label="Cor principal" /><span className="font-mono text-[12px]">{f.cor}</span></label>
          <button type="button" disabled={!dados.pode_editar} onClick={() => void salvar()} className={`${primario} w-fit`}>Salvar marca</button>
        </div>
      </Card>
      <Card title="Domínio de envio" className="h-fit">
        <div className="grid gap-3 text-[13px] text-[#555]">
          {!dados.email_ligado ? <p className="rounded-lg bg-[#fff7e6] p-3 text-[#8a5a00]">O envio de e-mail (Amazon SES) ainda não foi ligado no servidor. Dá para preparar o domínio e os modelos agora.</p> : null}
          <label>Domínio<input value={f.dominio} onChange={e => setF({ ...f, dominio: e.target.value.trim().toLowerCase() })} placeholder="minhaloja.com.br" className={campo} /></label>
          <button type="button" disabled={busy || !dados.pode_editar || !f.dominio} onClick={() => void verificar()} className={`${secundario} w-fit`}>{busy ? 'Conferindo…' : 'Conferir DNS (SPF, DKIM, DMARC)'}</button>
          {msg ? <p role="status">{msg}</p> : null}
          {dom ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="text-[#888]"><tr><th className="py-1 pr-2 font-medium">Registro</th><th className="py-1 pr-2 font-medium">Nome</th><th className="py-1 pr-2 font-medium">Valor esperado</th><th className="py-1 font-medium">Situação</th></tr></thead>
                <tbody>{dom.registros.map(r => (
                  <tr key={r.nome + r.tipo} className="border-t border-[#f2f2f4] align-top">
                    <td className="py-1.5 pr-2">{r.tipo}</td><td className="break-all py-1.5 pr-2 font-mono">{r.nome}</td><td className="break-all py-1.5 pr-2 font-mono">{r.para}</td>
                    <td className={`py-1.5 font-medium ${r.ok ? 'text-[#16a34a]' : 'text-[#b45309]'}`}>{r.ok ? 'OK' : 'Falta'}</td>
                  </tr>))}</tbody>
              </table>
              {dom.aviso ? <p className="mt-2 text-[12px] text-[#888]">{dom.aviso}</p> : null}
            </div>
          ) : <p className="text-[12px] text-[#888]">SPF autoriza o Amazon SES a enviar pelo seu domínio; DKIM assina os e-mails; DMARC diz aos provedores o que fazer com e-mails falsos. Sem eles, os e-mails caem no spam.</p>}
        </div>
      </Card>
    </div>
  )
}

/** SMS: provedor (plugável, ligado depois) e as regras com o nome no início da mensagem. */
export function SmsConfig() {
  const { dados } = useConfig()
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Provedor de SMS" className="h-fit">
        {!dados ? <Notice>Carregando…</Notice> : dados.sms_provedor
          ? <p className="text-[13px] text-[#166534]">Ligado: {dados.sms_provedor}.</p>
          : <div className="grid gap-2 text-[13px] text-[#555]"><p className="rounded-lg bg-[#fff7e6] p-3 text-[#8a5a00]"><b>Aguardando provedor.</b> Tudo está pronto (campanhas, blocos nas jornadas, saída por SAIR); falta contratar o provedor e ligar as credenciais no servidor.</p>
            <p>Enquanto isso, campanhas de SMS não podem ser iniciadas e os blocos de SMS das jornadas registram “Aguardando provedor de SMS”.</p></div>}
      </Card>
      <RegrasEnvio comSms />
    </div>
  )
}
