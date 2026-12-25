'use client'
// A moldura das telas da Clínica: carrega quem é a pessoa e as listas, e guia o primeiro uso.
import { useState, type ReactNode } from 'react'
import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'
import { clinica, ContextoClinica, useClinica, type Inicio } from './api'
import { Aviso, Carregando, Cartao, Formulario, Pagina, type CampoForm } from './ui'

export function Casca({ children }: { children: ReactNode }) {
  return <AppShell insetClassName="bg-[#fafafa]"><Conteudo>{children}</Conteudo></AppShell>
}
export function Conteudo({ children }: { children: ReactNode }) {
  const { dados, erro, recarregar } = useClinica<Inicio>('inicio')
  if (!dados) return <Pagina titulo="Clínica">{erro ? <Aviso tom="erro">{erro}</Aviso> : <Carregando />}</Pagina>
  if (!dados.configurada) return <PrimeirosPassos inicio={dados} pronto={recarregar} />
  return <ContextoClinica.Provider value={{ inicio: dados, recarregar }}>{children}</ContextoClinica.Provider>
}
export const CONSELHOS: [string, string][] = [['CRM', 'CRM (medicina)'], ['CRO', 'CRO (odontologia)'], ['CRP', 'CRP (psicologia)'], ['CRN', 'CRN (nutrição)'], ['CREFITO', 'CREFITO (fisioterapia)'], ['COREN', 'COREN (enfermagem)'], ['CRFa', 'CRFa (fonoaudiologia)'], ['CRBM', 'CRBM (biomedicina)'], ['CREF', 'CREF (educação física)'], ['CRESS', 'CRESS (serviço social)'], ['OUTRO', 'Outro']]
function PrimeirosPassos({ inicio, pronto }: { inicio: Inicio; pronto: () => void }) {
  const [atendo, setAtendo] = useState(false)
  if (inicio.eu.papel !== 'gestor') return <Pagina titulo="Clínica"><Aviso>A clínica ainda não foi configurada. Peça ao gestor para começar.</Aviso></Pagina>
  const campos: CampoForm[] = [{ k: 'unidade', r: 'Nome da unidade', ob: true, dica: 'O local de atendimento. Dá para cadastrar outras depois.' }, ...(atendo ? [{ k: 'conselho', r: 'Conselho', t: 'opcao' as const, opcoes: CONSELHOS, meia: true }, { k: 'registro', r: 'Número do registro', meia: true }, { k: 'especialidade', r: 'Especialidade' }] : [])]
  return <Pagina titulo="Vamos preparar a sua clínica" sub="Leva um minuto. Tudo pode ser mudado depois em Configurações."><Cartao className="max-w-xl">
    <label className="mb-4 flex items-start gap-2 text-[14px]"><input type="checkbox" className="mt-0.5 size-4" checked={atendo} onChange={e => setAtendo(e.target.checked)} /><span>Eu atendo pacientes<small className="block text-[12px] text-[#777]">Cria o seu cadastro de profissional, com acesso ao prontuário e horários de segunda a sexta. Sem marcar, você administra a clínica sem ver o prontuário.</small></span></label>
    <Formulario key={String(atendo)} campos={campos} inicial={{ unidade: inicio.empresa }} botao="Começar" aoSalvar={async v => { await clinica('POST', 'comecar', { ...v, atendo }); pronto() }} />
  </Cartao></Pagina>
}
