'use client'
import { useState } from 'react'
import { mostrarTelefone } from '../shared/regras'
import { NovoAgendamento } from './AgendaView'
import { clinica, useClinica, useInicio, type Linha } from './api'
import { BuscaPaciente, NovoPaciente } from './Paciente'
import { Acao, Aviso, Carregando, dia, Formulario, Janela, opcoes, Pagina, primario, secundario, Selo, Tabela, Vazio } from './ui'

const PERIODO: Record<string, string> = { qualquer: 'Qualquer', manha: 'Manhã', tarde: 'Tarde', noite: 'Noite' }
export function EsperaView() {
  const { inicio } = useInicio(), { dados, erro, recarregar } = useClinica('espera'), [novo, setNovo] = useState(false), [paciente, setPaciente] = useState<Linha | null>(null), [criando, setCriando] = useState<string | null>(null), [agendar, setAgendar] = useState<Linha | null>(null)
  const nome = (l: { id: string; nome: string }[], id: string | null) => l.find(x => x.id === id)?.nome ?? 'Qualquer', fechar = () => { setNovo(false); setPaciente(null); setCriando(null) }
  return <Pagina titulo="Lista de espera" sub="Quem quer ser avisado quando abrir um horário." acoes={inicio.eu.somente_leitura ? null : <button type="button" className={primario} onClick={() => setNovo(true)}>Adicionar</button>}>
    {erro ? <Aviso tom="erro">{erro}</Aviso> : !dados ? <Carregando /> : !dados.itens.length ? <Vazio>Ninguém na espera.</Vazio> : <Tabela colunas={['Paciente', 'Desde', 'Procedimento', 'Profissional', 'Período', '']}>{dados.itens.map((e: Linha) => <tr key={e.id}><td><b className="font-medium">{e.paciente}</b> {e.situacao === 'avisado' ? <Selo tom="amarelo">Avisado</Selo> : null}<div className="text-[12px] text-[#777]">{[mostrarTelefone(e.telefone), e.observacoes].filter(Boolean).join(' · ')}</div></td><td>{dia(e.criado_em, inicio.fuso)}</td><td>{nome(inicio.procedimentos, e.procedimento_id)}</td><td>{nome(inicio.profissionais, e.profissional_id)}</td><td>{PERIODO[e.periodo]}</td>
      <td>{inicio.eu.somente_leitura ? null : <div className="flex justify-end gap-2"><button type="button" className={secundario} onClick={() => setAgendar(e)}>Agendar</button>{e.situacao === 'aguardando' ? <Acao fazer={async () => { await clinica('PATCH', `lista-espera/${e.id}`, { situacao: 'avisado' }); recarregar() }}>Marcar avisado</Acao> : null}<Acao confirmar="Tirar da lista de espera?" fazer={async () => { await clinica('PATCH', `lista-espera/${e.id}`, { situacao: 'desistiu' }); recarregar() }}>Tirar</Acao></div>}</td></tr>)}</Tabela>}
    {novo ? <Janela titulo="Adicionar à espera" aoFechar={fechar}>{criando !== null ? <NovoPaciente nome={criando} aoCancelar={() => setCriando(null)} aoCriar={p => { setPaciente(p); setCriando(null) }} /> : !paciente ? <BuscaPaciente aoEscolher={setPaciente} aoCriar={setCriando} /> : <><p className="text-[14px]"><b>{paciente.nome}</b></p><Formulario campos={[{ k: 'procedimento_id', r: 'Procedimento', t: 'opcao', opcoes: opcoes(inicio.procedimentos) }, { k: 'profissional_id', r: 'Profissional', t: 'opcao', opcoes: opcoes(inicio.profissionais) }, { k: 'periodo', r: 'Período', t: 'opcao', ob: true, opcoes: Object.entries(PERIODO) }, { k: 'observacoes', r: 'Observações' }]} inicial={{ periodo: 'qualquer' }} aoCancelar={fechar} aoSalvar={async v => { await clinica('POST', 'lista-espera', { ...v, paciente_id: paciente.id }); fechar(); recarregar() }} /></>}</Janela> : null}
    {agendar ? <NovoAgendamento inicial={{ paciente: { id: agendar.paciente_id, nome: agendar.paciente, telefone: agendar.telefone }, profissional_id: agendar.profissional_id, procedimento_id: agendar.procedimento_id, lista_espera_id: agendar.id }} fuso={inicio.unidades[0]?.fuso ?? inicio.fuso} aoFechar={() => setAgendar(null)} pronto={() => { setAgendar(null); recarregar() }} /> : null}
  </Pagina>
}
