'use client'

import type { ReactNode } from 'react'
import { Busca } from './Busca'
import { useNotas } from './NotasProvider'
import { saidaAviso } from './saida'
import x from './notas.module.css'

function Aviso() {
  const { aviso, avisar } = useNotas()
  if (!aviso) return null
  return <div key={aviso.n} ref={saidaAviso} className={x.toast} role="status">
    {aviso.texto}
    {aviso.acao && <button type="button" className={x.toastAcao} onClick={() => { const fazer = aviso.acao!.fazer; avisar(''); fazer() }}>{aviso.acao.rotulo}</button>}
  </div>
}

/** Banco ainda sem as tabelas das Notas: aviso amigável no lugar da tela. */
function Conteudo({ children }: { children: ReactNode }) {
  const { preparacao } = useNotas()
  if (!preparacao) return <>{children}</>
  return <div className={x.main}><div className={x.home} style={{ textAlign: 'center', paddingTop: '18vh' }}>
    <div style={{ fontSize: 48 }}>🛠️</div>
    <h1>Notas em preparação</h1>
    <p className={x.muted}>Estamos terminando de preparar as Notas para a sua empresa. Volte em breve.</p>
  </div></div>
}

/**
 * Moldura das Notas dentro do Otto: a página, a busca e os avisos. As páginas ficam no menu do Otto (aba Notas) e o
 * estado (NotasProvider) vem do AppShell com notas, para o menu e a página usarem a mesma árvore.
 */
export function NotasApp({ children }: { children: ReactNode }) {
  return <div className={x.app}>
    <Conteudo>{children}</Conteudo>
    <Busca />
    <Aviso />
  </div>
}
