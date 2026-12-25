'use client'

// As peças comuns das telas do CRM e das Automações: página, cartão, aviso, botões e campos.
import type { ReactNode } from 'react'

export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#111]">{title}</h1>
          {subtitle ? <p className="mt-1 text-[14px] text-[#6b6b6b]">{subtitle}</p> : null}
        </div>
        {actions}
      </header>
      {children}
    </div>
  )
}

export function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-[#ececec] bg-white p-5 ${className}`}>
      {title ? <h2 className="mb-3 text-[14px] font-semibold text-[#111]">{title}</h2> : null}
      {children}
    </section>
  )
}

/** Property and period, in one row above the numbers. */
/** Aviso: nada para mostrar ainda, ou um erro. */
export function Notice({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'error' }) {
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-2xl border p-6 text-[14px] ${tone === 'error' ? 'border-[#f3d2d2] bg-[#fdf6f6] text-[#8a2b2b]' : 'border-[#ececec] bg-white text-[#555]'}`}>{children}</div>
}

export const botao = 'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors disabled:opacity-50'
export const primario = `${botao} bg-[#111] text-white hover:bg-[#333]`
export const secundario = `${botao} border border-[#e2e2e2] bg-white text-[#333] hover:bg-[#f5f5f5]`
export const perigo = `${botao} border border-[#f0d4d4] bg-white text-[#a33] hover:bg-[#fdf3f3]`
export const campoCls = 'h-9 rounded-lg border border-[#e2e2e2] bg-white px-2.5 text-[13px] text-[#111] outline-none focus:border-[#2a78d6] focus:ring-2 focus:ring-[#2a78d6]/15'
