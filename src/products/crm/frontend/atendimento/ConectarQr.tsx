'use client'

import { useEffect, useRef, useState } from 'react'
import { Card } from '@/products/plataforma/frontend/ui'
import { post } from '../data'

type Estado = { id: string; situacao: 'conectando' | 'conectado'; qr: string | null; numero: string | null }
const campo = 'mt-1 h-9 w-full rounded-lg border border-[#e2e2e2] px-3 text-[14px] text-[#111]'
const botao = 'h-9 rounded-lg bg-[#111] px-4 text-[14px] font-medium text-white disabled:opacity-50'

/** Cartão "WhatsApp por QR Code": explica o risco, pede o aceite e abre o código. */
export function CartaoQr({ onAberto }: { onAberto: (e: Estado) => void }) {
  const [aberto, setAberto] = useState(false)
  const [nome, setNome] = useState('')
  const [aceite, setAceite] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  async function conectar() {
    setEnviando(true); setErro(null)
    try {
      const e = await post<Estado>('/api/crm/canais', { tipo: 'qrcode', nome, aceite })
      setAberto(false); setNome(''); setAceite(false); onAberto(e)
    } catch (e) { setErro((e as Error).message) } finally { setEnviando(false) }
  }
  return (
    <Card title="WhatsApp por QR Code">
      <p className="text-[13px] text-[#555]">Conecta em um minuto, lendo um código com o celular, como no WhatsApp Web. O número continua funcionando no aparelho.</p>
      {!aberto ? <button type="button" onClick={() => setAberto(true)} className={'mt-3 ' + botao}>Conectar por QR Code</button> : (
        <form className="mt-3 grid gap-3" onSubmit={e => { e.preventDefault(); void conectar() }}>
          <label className="text-[13px] text-[#555]">Nome no Otto<input value={nome} onChange={e => setNome(e.target.value)} maxLength={80} placeholder="Atendimento" className={campo} /></label>
          <div className="rounded-lg border border-[#f0dfb8] bg-[#fffaf0] p-3 text-[13px] text-[#6b4e12]">
            <p className="font-semibold">Leia antes de conectar</p>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              <li>Esta conexão não é oficial. O WhatsApp pode bloquear o número, até de vez.</li>
              <li>De preferência, não use o número principal da empresa.</li>
              <li>Não faz disparos em massa. As automações só respondem quem escreveu.</li>
              <li>Se a conexão cair, o Otto avisa e você lê o código de novo.</li>
            </ul>
          </div>
          <label className="flex items-start gap-2 text-[13px] text-[#333]">
            <input type="checkbox" checked={aceite} onChange={e => setAceite(e.target.checked)} className="mt-0.5 size-4" />
            <span>Entendi que o número pode ser bloqueado e quero conectar assim mesmo.</span>
          </label>
          {erro ? <p role="alert" className="text-[13px] text-[#8a2b2b]">{erro}</p> : null}
          <div className="flex gap-2">
            <button type="submit" disabled={!aceite || enviando} className={botao}>{enviando ? 'Gerando o código…' : 'Mostrar QR Code'}</button>
            <button type="button" onClick={() => setAberto(false)} className="h-9 rounded-lg border border-[#e2e2e2] px-4 text-[14px]">Cancelar</button>
          </div>
        </form>
      )}
      <p className="mt-3 text-[12px] text-[#777]">Esta conexão usa a <a href="https://github.com/evolution-foundation/evolution-api" target="_blank" rel="noreferrer" className="underline">Evolution API</a>.</p>
    </Card>
  )
}

const INTERVALO = 4000
/** O código muda sozinho; depois de tanto tempo aberto sem leitura, a tela para de perguntar. */
const LIMITE = 5 * 60 * 1000

/** Janela com o QR Code: atualiza sozinha até o celular ler. `inicial` nulo = religar um canal que já existe. */
export function JanelaQr({ canalId, inicial, onConectado, onFechar }: { canalId: string; inicial: Estado | null; onConectado: (numero: string | null) => void; onFechar: () => void }) {
  const [qr, setQr] = useState(inicial?.qr ?? null)
  const [erro, setErro] = useState<string | null>(null)
  const [parado, setParado] = useState(false)
  const [rodada, setRodada] = useState(0)
  const caixa = useRef<HTMLDivElement>(null)
  const conectado = useRef(onConectado), jaTemCodigo = useRef(!!inicial?.qr)
  useEffect(() => { conectado.current = onConectado })
  useEffect(() => {
    let vivo = true, espera: ReturnType<typeof setTimeout> | undefined, semCodigo = 0
    const comeco = Date.now()
    const perguntar = async (novo: boolean) => {
      try {
        const e = await post<Estado>(`/api/crm/canais/${canalId}/qrcode`, novo ? { novo: true } : {})
        if (!vivo) return
        if (e.situacao === 'conectado') return conectado.current(e.numero)
        setErro(null); setQr(e.qr)
        semCodigo = e.qr ? 0 : semCodigo + 1
      } catch (e) {
        if (!vivo) return
        setErro((e as Error).message); setQr(null); semCodigo++
      }
      if (semCodigo >= 5 || Date.now() - comeco > LIMITE) { setQr(null); return setParado(true) }
      espera = setTimeout(() => void perguntar(false), INTERVALO)
    }
    // Com o código na mão, espera um pouco; sem ele (religar ou "gerar outro"), pede um novo já.
    if (jaTemCodigo.current) { jaTemCodigo.current = false; espera = setTimeout(() => void perguntar(false), INTERVALO) } else void perguntar(true)
    return () => { vivo = false; clearTimeout(espera) }
  }, [canalId, rodada])
  useEffect(() => { caixa.current?.focus() }, [])

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onKeyDown={e => { if (e.key === 'Escape') onFechar() }}>
      <div ref={caixa} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="titulo-qr" className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 outline-none">
        <h2 id="titulo-qr" className="text-[17px] font-semibold text-[#111]">Leia o código com o celular</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-[#555]">
          <li>Abra o WhatsApp no celular do número que vai atender.</li>
          <li>Toque em <b>Configurações</b> (ou nos três pontinhos) e em <b>Aparelhos conectados</b>.</li>
          <li>Toque em <b>Conectar aparelho</b> e aponte para o código.</li>
        </ol>
        <div className="mx-auto mt-4 grid size-64 place-items-center rounded-xl border border-[#ececec] bg-white p-2 text-center text-[13px] text-[#777]">
          {qr ? <img src={qr} alt="QR Code para conectar o WhatsApp" className="size-full" />
            : parado ? <button type="button" onClick={() => { setParado(false); setErro(null); setRodada(r => r + 1) }} className={botao}>Gerar outro código</button>
              : <span role="status">Aguarde…</span>}
        </div>
        {erro ? <p role="alert" className="mt-3 text-[13px] text-[#8a2b2b]">{erro}</p> : <p className="mt-3 text-center text-[12px] text-[#777]">O código se renova sozinho. Esta janela fecha quando o celular conectar.</p>}
        <div className="mt-4 flex justify-end"><button type="button" onClick={onFechar} className="h-9 rounded-lg border border-[#e2e2e2] px-4 text-[14px]">Fechar</button></div>
      </div>
    </div>
  )
}
