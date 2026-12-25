'use client'
// Busca de paciente e o formulário do cadastro, usados na agenda, na lista e na ficha.
import { useEffect, useState } from 'react'
import { mostrarCpf, mostrarTelefone } from '../shared/regras'
import { clinica, ErroClinica, type Linha } from './api'
import { Aviso, entrada, Formulario, secundario, type CampoForm } from './ui'

export const CAMPOS_PACIENTE: CampoForm[] = [
  { k: 'nome', r: 'Nome completo', ob: true }, { k: 'nome_social', r: 'Nome social', meia: true }, { k: 'nascimento', r: 'Nascimento', t: 'data', meia: true }, { k: 'cpf', r: 'CPF', meia: true }, { k: 'telefone', r: 'Celular (com DDD)', t: 'tel', meia: true },
  { k: 'email', r: 'E-mail', t: 'email', meia: true }, { k: 'sexo', r: 'Sexo', t: 'opcao', opcoes: [['feminino', 'Feminino'], ['masculino', 'Masculino'], ['intersexo', 'Intersexo']], meia: true },
  { k: 'aceita_mensagens', r: 'Aceita receber lembretes por WhatsApp', t: 'sim_nao' },
]
export const CAMPOS_COMPLETOS: CampoForm[] = [...CAMPOS_PACIENTE.slice(0, -1), { k: 'genero', r: 'Gênero', meia: true }, { k: 'telefone2', r: 'Telefone 2', t: 'tel', meia: true }, { k: 'rg', r: 'RG', meia: true }, { k: 'cns', r: 'Cartão SUS (CNS)', meia: true }, { k: 'nome_mae', r: 'Nome da mãe' },
  { k: 'cep', r: 'CEP', meia: true }, { k: 'logradouro', r: 'Endereço', meia: true }, { k: 'numero_endereco', r: 'Número', meia: true }, { k: 'complemento', r: 'Complemento', meia: true }, { k: 'bairro', r: 'Bairro', meia: true }, { k: 'cidade', r: 'Cidade', meia: true }, { k: 'uf', r: 'UF', meia: true }, { k: 'profissao', r: 'Profissão', meia: true }, { k: 'como_conheceu', r: 'Como conheceu a clínica' },
  { k: 'observacoes', r: 'Observações da recepção', t: 'longo', dica: 'A recepção vê este texto. Nada clínico aqui.' }, CAMPOS_PACIENTE[CAMPOS_PACIENTE.length - 1], { k: 'ativo', r: 'Cadastro ativo', t: 'sim_nao' }]
/** Os telefones vêm com o 55; no formulário aparecem como a pessoa escreve. */
export const paraFormulario = (p: Linha) => ({ ...p, cpf: mostrarCpf(p.cpf), telefone: mostrarTelefone(p.telefone), telefone2: mostrarTelefone(p.telefone2) })

export function NovoPaciente({ aoCriar, aoCancelar, nome }: { aoCriar: (p: Linha) => void; aoCancelar: () => void; nome?: string }) {
  const [parecido, setParecido] = useState(false)
  return <Formulario campos={CAMPOS_PACIENTE} inicial={{ nome }} botao={parecido ? 'Criar mesmo assim' : 'Criar paciente'} aoCancelar={aoCancelar} aoSalvar={async v => {
    try { aoCriar(await clinica('POST', 'pacientes', { ...v, confirmar_repetido: parecido })) } catch (e) { if (e instanceof ErroClinica && e.codigo === 'PARECIDO') setParecido(true); throw e }
  }} />
}
export function BuscaPaciente({ aoEscolher, aoCriar }: { aoEscolher: (p: Linha) => void; aoCriar: (nome: string) => void }) {
  const [busca, setBusca] = useState(''), [r, setR] = useState<{ busca: string; itens: Linha[]; erro?: string } | null>(null)
  useEffect(() => {
    if (busca.trim().length < 2) return
    let vivo = true
    const t = setTimeout(() => clinica('GET', `pacientes?limite=8&busca=${encodeURIComponent(busca.trim())}`).then(d => { if (vivo) setR({ busca, itens: d.itens }) }, (e: Error) => { if (vivo) setR({ busca, itens: [], erro: e.message }) }), 250)
    return () => { vivo = false; clearTimeout(t) }
  }, [busca])
  return <div><label className="mb-1 block text-[13px] text-[#555]" htmlFor="busca-paciente">Paciente *</label>
    <input id="busca-paciente" autoFocus autoComplete="off" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Nome, CPF, telefone ou número" className={entrada + ' h-9'} />
    {r?.erro ? <Aviso tom="erro">{r.erro}</Aviso> : null}
    {busca.trim().length >= 2 && r?.busca === busca ? <ul className="mt-1 overflow-hidden rounded-lg border border-[#e6e6e6]">
      {r.itens.map(p => <li key={p.id}><button type="button" onClick={() => aoEscolher(p)} className="flex w-full justify-between gap-3 px-3 py-2 text-left text-[14px] hover:bg-[#f6f6f6]"><span>{p.nome_social || p.nome}</span><span className="text-[12px] text-[#777]">{[p.nascimento?.split('-').reverse().join('/'), mostrarTelefone(p.telefone)].filter(Boolean).join(' · ')}</span></button></li>)}
      <li className="border-t border-[#eee] p-2"><button type="button" className={secundario} onClick={() => aoCriar(/\d{4}/.test(busca) ? '' : busca)}>Cadastrar novo paciente</button></li>
    </ul> : null}
  </div>
}
