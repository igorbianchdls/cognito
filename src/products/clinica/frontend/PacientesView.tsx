'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { mostrarCpf, mostrarTelefone } from '../shared/regras'
import { useClinica, useInicio, type Linha } from './api'
import { NovoPaciente } from './Paciente'
import { Aviso, Carregando, entrada, Janela, Pagina, primario, quando, secundario, Tabela, Vazio, dia } from './ui'

export function PacientesView() {
  const { inicio } = useInicio(), router = useRouter(), q = useSearchParams()
  const [texto, setTexto] = useState(''), [busca, setBusca] = useState(''), [pagina, setPagina] = useState(1), [novo, setNovo] = useState(Boolean(q.get('novo')))
  useEffect(() => { const t = setTimeout(() => { setBusca(texto.trim()); setPagina(1) }, 300); return () => clearTimeout(t) }, [texto])
  const { dados, erro } = useClinica(`pacientes?pagina=${pagina}&busca=${encodeURIComponent(busca)}`)
  return <Pagina titulo="Pacientes" sub={dados ? `${dados.total} ${dados.total === 1 ? 'paciente' : 'pacientes'}` : undefined} acoes={inicio.eu.somente_leitura ? null : <>{inicio.eu.papel === 'gestor' ? <Link href="/clinica/configuracoes?aba=importar" className={secundario}>Importar planilha</Link> : null}<button type="button" className={primario} onClick={() => setNovo(true)}>Novo paciente</button></>}>
    <input type="search" aria-label="Buscar paciente" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Nome, CPF, telefone ou número" className={entrada + ' mb-4 h-10 max-w-md'} />
    {erro ? <Aviso tom="erro">{erro}</Aviso> : !dados ? <Carregando /> : !dados.itens.length ? <Vazio>{busca ? 'Nenhum paciente encontrado.' : 'Nenhum paciente cadastrado ainda.'}</Vazio> : <Tabela colunas={['Nº', 'Paciente', 'Nascimento', 'Contato', 'Última consulta', 'Próxima']}>
      {dados.itens.map((p: Linha) => <tr key={p.id}><td className="text-[#777]">{p.numero}</td><td><Link className="font-medium text-[#111] hover:underline" href={`/clinica/pacientes/${p.id}`}>{p.nome_social || p.nome}</Link><div className="text-[12px] text-[#777]">{mostrarCpf(p.cpf)}</div></td><td>{p.nascimento ? dia(p.nascimento) : '—'}</td><td>{mostrarTelefone(p.telefone) || '—'}</td><td>{p.ultima ? dia(p.ultima, inicio.fuso) : '—'}</td><td>{p.proxima ? quando(p.proxima, inicio.fuso) : '—'}</td></tr>)}
    </Tabela>}
    {dados && dados.total > dados.limite ? <div className="mt-3 flex items-center justify-end gap-2 text-[13px]"><button type="button" className={secundario} disabled={pagina === 1} onClick={() => setPagina(pagina - 1)}>Anterior</button><span>{pagina} de {Math.ceil(dados.total / dados.limite)}</span><button type="button" className={secundario} disabled={pagina * dados.limite >= dados.total} onClick={() => setPagina(pagina + 1)}>Próxima</button></div> : null}
    {novo ? <Janela titulo="Novo paciente" aoFechar={() => setNovo(false)}><NovoPaciente aoCancelar={() => setNovo(false)} aoCriar={p => router.push(`/clinica/pacientes/${p.id}`)} /></Janela> : null}
  </Pagina>
}
