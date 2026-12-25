// Importação de pacientes por planilha CSV (de outro sistema). Cada linha é independente: as que têm problema ficam de
// fora, com o motivo, e as outras entram. O registro da importação não guarda dados das pessoas.
import { acharColunas, cpfValido, dataDaPlanilha, digitos, lerCsv, telefone } from '../../shared/regras'
import { ClinicaError, exigirGestor, type Banco, type Sessao } from '../core/db'
import { lerPaciente } from './pacientes'

const MAX = 5000
export async function importarPacientes(b: Banco, s: Sessao, corpo: Record<string, unknown>) {
  exigirGestor(s)
  const conteudo = typeof corpo.conteudo === 'string' ? corpo.conteudo : ''
  const linhas = lerCsv(conteudo)
  if (linhas.length < 2) throw new ClinicaError('A planilha está vazia. A primeira linha precisa ter os nomes das colunas.')
  if (linhas.length - 1 > MAX) throw new ClinicaError(`Envie até ${MAX} pacientes por vez.`)
  const colunas = acharColunas(linhas[0])
  if (colunas.nome === undefined) throw new ClinicaError('Não encontrei a coluna "nome" na primeira linha da planilha.')
  const erros: { linha: number; motivo: string }[] = [], bons: { linha: number; v: Record<string, unknown> }[] = []
  for (const [i, l] of linhas.slice(1).entries()) {
    const linha = i + 2, pega = (c: string) => (colunas[c] === undefined ? '' : l[colunas[c]] ?? '')
    try {
      const nascimento = pega('nascimento')
      if (nascimento && !dataDaPlanilha(nascimento)) throw new ClinicaError('Data de nascimento inválida.')
      const cpf = digitos(pega('cpf')).padStart(pega('cpf') ? 11 : 0, '0')
      if (cpf && !cpfValido(cpf)) throw new ClinicaError('CPF inválido.')
      const sexo = pega('sexo').toLowerCase()
      const v = lerPaciente({ ...Object.fromEntries(['nome', 'rg', 'nome_mae', 'logradouro', 'numero_endereco', 'bairro', 'cidade', 'profissao', 'observacoes'].map(c => [c, pega(c)])),
        nascimento: nascimento ? dataDaPlanilha(nascimento) : null, cpf, email: pega('email').toLowerCase(), cep: digitos(pega('cep')).length === 8 ? pega('cep') : null, uf: /^[a-z]{2}$/i.test(pega('uf')) ? pega('uf') : null,
        // Telefone que não dá para entender não impede a entrada do paciente.
        telefone: telefone(pega('telefone')), telefone2: telefone(pega('telefone2')), sexo: sexo.startsWith('f') ? 'feminino' : sexo.startsWith('m') ? 'masculino' : null }, true)
      bons.push({ linha, v })
    } catch (e) { if (!(e instanceof ClinicaError)) throw e; erros.push({ linha, motivo: e.message }) }
  }
  return b.em(s, async q => {
    const jaTem = await q<{ cpf: string | null; chave: string }>(`SELECT cpf, lower(btrim(nome)) || '|' || coalesce(nascimento::text, '') AS chave FROM clinica.pacientes WHERE empresa_id = $1`, [s.empresaId])
    const cpfs = new Set(jaTem.map(r => r.cpf).filter(Boolean)), chaves = new Set(jaTem.map(r => r.chave))
    const novos = bons.filter(({ linha, v }) => {
      const chave = `${String(v.nome).toLowerCase()}|${v.nascimento ?? ''}`
      if ((v.cpf && cpfs.has(String(v.cpf))) || chaves.has(chave)) { erros.push({ linha, motivo: 'Paciente já cadastrado.' }); return false }
      if (v.cpf) cpfs.add(String(v.cpf)); chaves.add(chave)
      return true
    })
    const campos = ['nome', 'nascimento', 'sexo', 'cpf', 'rg', 'nome_mae', 'telefone', 'telefone2', 'email', 'cep', 'logradouro', 'numero_endereco', 'bairro', 'cidade', 'uf', 'profissao', 'observacoes']
    for (let i = 0; i < novos.length; i += 200) {
      const lote = novos.slice(i, i + 200).map(n => Object.fromEntries(campos.map(c => [c, n.v[c] ?? null])))
      await q(`INSERT INTO clinica.pacientes (empresa_id, origem, ${campos.join(', ')}) SELECT $1, 'importacao', ${campos.map(c => 'x.' + c).join(', ')}
        FROM jsonb_to_recordset($2::jsonb) AS x(${campos.map(c => `${c} ${c === 'nascimento' ? 'date' : 'text'}`).join(', ')})`, [s.empresaId, JSON.stringify(lote)])
    }
    erros.sort((x, y) => x.linha - y.linha)
    const total = linhas.length - 1
    await q('INSERT INTO clinica.importacoes (empresa_id, arquivo, total, importados, ignorados, erros) VALUES ($1, $2, $3, $4, $5, $6)',
      [s.empresaId, String(corpo.arquivo ?? 'planilha.csv').slice(0, 200), total, novos.length, total - novos.length, JSON.stringify(erros.slice(0, 500))])
    return { total, importados: novos.length, ignorados: total - novos.length, erros: erros.slice(0, 500) }
  })
}
export const listarImportacoes = (b: Banco, s: Sessao) => { exigirGestor(s); return b.em(s, async q => ({ itens: await q('SELECT * FROM clinica.importacoes WHERE empresa_id = $1 ORDER BY criado_em DESC LIMIT 50', [s.empresaId]) })) }
