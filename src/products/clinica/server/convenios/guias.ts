// Faturamento de convênio: guia (dos itens do atendimento), lote, XML, retorno da operadora e glosas.
import { diaLocal, horaLocal } from '../../shared/regras'
import { lerCampos, ref, texto, uuid, type Corpo } from '../core/campos'
import { ClinicaError, type Banco, type Consulta, type Sessao } from '../core/db'
import { alterar, inserir, ler } from '../core/registro'
import { faltasDoLote, xmlDoLote, type GuiaTiss, type LoteTiss } from './tiss'

const podeFaturar = (s: Sessao) => { if (s.papel === 'profissional' && !s.admin) throw new ClinicaError('O faturamento é feito pela recepção ou por um gestor.', 403, 'SEM_ACESSO') }
type Guia = { id: string; numero: number; tipo: 'consulta' | 'sp_sadt'; convenio_id: string; lote_id: string | null; status: string }

/** Atendimentos com itens de convênio ainda sem guia. */
export async function semGuia(b: Banco, s: Sessao) {
  podeFaturar(s)
  return b.em(s, async q => ({ itens: await q(`SELECT at.id AS atendimento_id, at.iniciado_em, at.paciente_id, p.nome AS paciente, pr.nome AS profissional, c.nome AS convenio, count(*)::int AS itens, sum(i.total) AS total
    FROM clinica.atendimento_itens i JOIN clinica.atendimentos at ON at.empresa_id = i.empresa_id AND at.id = i.atendimento_id AND at.status <> 'cancelado' JOIN clinica.pacientes p ON p.empresa_id = at.empresa_id AND p.id = at.paciente_id JOIN clinica.profissionais pr ON pr.empresa_id = at.empresa_id AND pr.id = at.profissional_id
      LEFT JOIN clinica.agendamentos ag ON ag.empresa_id = at.empresa_id AND ag.id = at.agendamento_id LEFT JOIN clinica.paciente_convenios pc ON pc.empresa_id = at.empresa_id AND pc.id = ag.paciente_convenio_id LEFT JOIN clinica.convenios c ON c.empresa_id = pc.empresa_id AND c.id = pc.convenio_id
    WHERE i.empresa_id = $1 AND i.ativo AND i.cobranca = 'convenio' AND NOT EXISTS (SELECT 1 FROM clinica.guia_itens g WHERE g.empresa_id = i.empresa_id AND g.atendimento_item_id = i.id AND g.ativo) GROUP BY at.id, at.iniciado_em, at.paciente_id, p.nome, pr.nome, c.nome ORDER BY at.iniciado_em LIMIT 500`, [s.empresaId]) }))
}
export async function gerarGuia(b: Banco, s: Sessao, corpo: Corpo) {
  podeFaturar(s)
  const v = lerCampos({ atendimento_id: ref('Atendimento', true), paciente_convenio_id: ref('Convênio'), senha: texto('Senha', 20), numero_operadora: texto('Número da guia na operadora', 20) }, corpo, true) as { atendimento_id: string; paciente_convenio_id?: string | null; senha?: string | null; numero_operadora?: string | null }
  return b.em(s, async q => {
    const at = await ler<{ id: string; paciente_id: string; profissional_id: string; agendamento_id: string | null; iniciado_em: Date; status: string }>(q, s, 'atendimentos', v.atendimento_id, true)
    if (at.status === 'cancelado') throw new ClinicaError('O atendimento foi cancelado.', 409)
    const [pc] = await q<{ id: string; convenio_id: string; carteirinha: string }>(`SELECT id, convenio_id, carteirinha FROM clinica.paciente_convenios WHERE empresa_id = $1 AND paciente_id = $2 AND id = coalesce($3::uuid, (SELECT paciente_convenio_id FROM clinica.agendamentos WHERE empresa_id = $1 AND id = $4))`, [s.empresaId, at.paciente_id, v.paciente_convenio_id ?? null, at.agendamento_id])
    if (!pc) throw new ClinicaError('Escolha o convênio do paciente.', 409, 'SEM_CONVENIO')
    // O preço combinado de hoje: um item marcado antes do preço existir entra na guia com o valor certo.
    const itens = await q<{ id: string; procedimento_id: string; descricao: string; quantidade: number; codigo: string | null; valor: number | null; autorizacao: boolean | null; tipo: string }>(`SELECT i.id, i.procedimento_id, i.descricao, i.quantidade, p.tipo, coalesce(pp.codigo_tuss, p.codigo_tuss) AS codigo, pp.valor, pp.exige_autorizacao AS autorizacao
      FROM clinica.atendimento_itens i JOIN clinica.procedimentos p ON p.empresa_id = i.empresa_id AND p.id = i.procedimento_id LEFT JOIN clinica.procedimento_precos pp ON pp.empresa_id = i.empresa_id AND pp.convenio_id = $3 AND pp.procedimento_id = i.procedimento_id AND pp.ativo
      WHERE i.empresa_id = $1 AND i.atendimento_id = $2 AND i.ativo AND i.cobranca = 'convenio' AND NOT EXISTS (SELECT 1 FROM clinica.guia_itens g WHERE g.empresa_id = i.empresa_id AND g.atendimento_item_id = i.id AND g.ativo) ORDER BY i.criado_em, i.id`, [s.empresaId, at.id, pc.convenio_id])
    if (!itens.length) throw new ClinicaError('Este atendimento não tem itens de convênio sem guia.', 409)
    const sem = itens.find(i => i.valor === null || !i.codigo)
    if (sem) throw new ClinicaError(`Cadastre o preço e o código TUSS de "${sem.descricao}" neste convênio (Convênios › Preços).`, 409, 'SEM_PRECO')
    if (!v.senha && itens.some(i => i.autorizacao)) throw new ClinicaError('Este procedimento exige autorização: informe a senha.', 409, 'SEM_SENHA')
    const g = await inserir<Guia>(q, s, 'guias', { tipo: itens.length === 1 && itens[0].quantidade === 1 && ['consulta', 'retorno'].includes(itens[0].tipo) ? 'consulta' : 'sp_sadt', convenio_id: pc.convenio_id, paciente_id: at.paciente_id, profissional_id: at.profissional_id, atendimento_id: at.id, carteirinha: pc.carteirinha, senha: v.senha ?? null, numero_operadora: v.numero_operadora ?? null, data_atendimento: diaLocal(at.iniciado_em, s.fuso) })
    for (const i of itens) {
      await inserir(q, s, 'guia_itens', { guia_id: g.id, atendimento_item_id: i.id, procedimento_id: i.procedimento_id, codigo_tuss: i.codigo, descricao: i.descricao.slice(0, 160), quantidade: i.quantidade, valor_unitario: i.valor })
      await alterar(q, s, 'atendimento_itens', i.id, { valor_unitario: i.valor })
    }
    return { id: g.id, numero: g.numero, tipo: g.tipo }
  })
}
export async function listarGuias(b: Banco, s: Sessao, query: URLSearchParams) {
  podeFaturar(s)
  const id = (k: string) => (query.get(k) ? uuid(query.get(k)) : null)
  return b.em(s, async q => ({ itens: await q(`SELECT g.*, c.nome AS convenio, p.nome AS paciente, pr.nome AS profissional, l.numero AS lote, x.total, x.pago, x.itens FROM clinica.guias g JOIN clinica.convenios c ON c.empresa_id = g.empresa_id AND c.id = g.convenio_id JOIN clinica.pacientes p ON p.empresa_id = g.empresa_id AND p.id = g.paciente_id
      JOIN clinica.profissionais pr ON pr.empresa_id = g.empresa_id AND pr.id = g.profissional_id LEFT JOIN clinica.lotes l ON l.empresa_id = g.empresa_id AND l.id = g.lote_id
      LEFT JOIN LATERAL (SELECT sum(i.total) AS total, sum(i.valor_pago) AS pago, jsonb_agg(jsonb_build_object('id', i.id, 'codigo_tuss', i.codigo_tuss, 'descricao', i.descricao, 'quantidade', i.quantidade, 'valor_unitario', i.valor_unitario, 'total', i.total, 'valor_pago', i.valor_pago) ORDER BY i.criado_em, i.id) AS itens FROM clinica.guia_itens i WHERE i.empresa_id = g.empresa_id AND i.guia_id = g.id AND i.ativo) x ON true
    WHERE g.empresa_id = $1 AND ($2::text IS NULL OR g.status = $2) AND ($3::uuid IS NULL OR g.convenio_id = $3) AND ($4::uuid IS NULL OR g.lote_id = $4) AND ($5::uuid IS NULL OR g.paciente_id = $5) ORDER BY g.numero DESC LIMIT 500`, [s.empresaId, query.get('status') || null, id('convenio_id'), id('lote_id'), id('paciente_id')]) }))
}
export async function cancelarGuia(b: Banco, s: Sessao, id: string) {
  podeFaturar(s)
  return b.em(s, async q => {
    const g = await ler<Guia>(q, s, 'guias', uuid(id), true)
    if (g.status !== 'pronta') throw new ClinicaError('Só dá para cancelar uma guia que ainda não está num lote.', 409, 'SITUACAO')
    await q('UPDATE clinica.guia_itens SET ativo = false WHERE empresa_id = $1 AND guia_id = $2', [s.empresaId, id])
    await alterar(q, s, 'guias', id, { status: 'cancelada' })
    return { id }
  })
}

export async function fecharLote(b: Banco, s: Sessao, corpo: Corpo) {
  podeFaturar(s)
  const ids = Array.isArray(corpo.guias) ? [...new Set(corpo.guias.map(g => uuid(g, 'Guia')))] : []
  if (!ids.length || ids.length > 100) throw new ClinicaError('Um lote tem de 1 a 100 guias.')
  return b.em(s, async q => {
    const guias = await q<Guia>('SELECT * FROM clinica.guias WHERE empresa_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE', [s.empresaId, ids])
    if (guias.length !== ids.length || guias.some(g => g.status !== 'pronta')) throw new ClinicaError('Uma das guias já está em outro lote ou foi cancelada. Atualize a tela.', 409, 'SITUACAO')
    if (new Set(guias.map(g => g.convenio_id + g.tipo)).size > 1) throw new ClinicaError('O lote só pode ter guias do mesmo convênio e do mesmo tipo.')
    const l = await inserir<{ id: string; numero: number }>(q, s, 'lotes', { convenio_id: guias[0].convenio_id, tipo: guias[0].tipo })
    await q(`UPDATE clinica.guias SET lote_id = $3, status = 'em_lote' WHERE empresa_id = $1 AND id = ANY($2::uuid[])`, [s.empresaId, ids, l.id])
    return { id: l.id, numero: l.numero }
  })
}
export async function listarLotes(b: Banco, s: Sessao) {
  podeFaturar(s)
  return b.em(s, async q => ({ itens: await q(`SELECT l.*, c.nome AS convenio, count(DISTINCT g.id)::int AS guias, coalesce(sum(i.total), 0) AS total, sum(i.valor_pago) AS pago FROM clinica.lotes l JOIN clinica.convenios c ON c.empresa_id = l.empresa_id AND c.id = l.convenio_id LEFT JOIN clinica.guias g ON g.empresa_id = l.empresa_id AND g.lote_id = l.id
    LEFT JOIN clinica.guia_itens i ON i.empresa_id = g.empresa_id AND i.guia_id = g.id AND i.ativo WHERE l.empresa_id = $1 GROUP BY l.id, c.nome ORDER BY l.numero DESC LIMIT 200`, [s.empresaId]) }))
}
export async function marcarLote(b: Banco, s: Sessao, id: string, corpo: Corpo) {
  podeFaturar(s)
  return b.em(s, async q => {
    const l = await ler<{ id: string; status: string }>(q, s, 'lotes', uuid(id), true)
    if (l.status !== 'fechado') throw new ClinicaError('Este lote já foi enviado ou cancelado.', 409, 'SITUACAO')
    if (corpo.acao === 'enviado') {
      await alterar(q, s, 'lotes', id, { status: 'enviado', enviado_em: new Date(), protocolo: String(corpo.protocolo ?? '').trim().slice(0, 60) || null })
      await q(`UPDATE clinica.guias SET status = 'enviada' WHERE empresa_id = $1 AND lote_id = $2`, [s.empresaId, id])
    } else if (corpo.acao === 'cancelar') {
      await q(`UPDATE clinica.guias SET status = 'pronta', lote_id = NULL WHERE empresa_id = $1 AND lote_id = $2`, [s.empresaId, id])
      await alterar(q, s, 'lotes', id, { status: 'cancelado' })
    } else throw new ClinicaError('Ação inválida.')
    return { id }
  })
}
async function loteTiss(q: Consulta, s: Sessao, id: string): Promise<LoteTiss> {
  const l = await ler<{ id: string; numero: number; tipo: 'consulta' | 'sp_sadt'; convenio_id: string; status: string }>(q, s, 'lotes', uuid(id))
  if (l.status === 'cancelado') throw new ClinicaError('Este lote foi cancelado.', 409, 'SITUACAO')
  const c = await ler<{ id: string; registro_ans: string | null; codigo_prestador: string | null }>(q, s, 'convenios', l.convenio_id)
  const [u] = await q<{ cnes: string | null }>('SELECT cnes FROM clinica.unidades WHERE empresa_id = $1 AND ativo ORDER BY cnes NULLS LAST, criado_em LIMIT 1', [s.empresaId])
  const guias = await q<GuiaTiss>(`SELECT g.numero, g.tipo, g.carteirinha, g.numero_operadora, g.senha, g.data_atendimento, coalesce(ag.teleconsulta, false) AS teleconsulta, bool_or(pc.tipo = 'retorno') AS retorno, jsonb_build_object('nome', p.nome, 'conselho', p.conselho, 'registro', p.registro, 'uf', p.registro_uf, 'cbo', p.cbo) AS profissional,
      jsonb_agg(jsonb_build_object('codigo_tuss', i.codigo_tuss, 'descricao', i.descricao, 'quantidade', i.quantidade, 'valor_unitario', i.valor_unitario) ORDER BY i.criado_em, i.id) AS itens
    FROM clinica.guias g JOIN clinica.profissionais p ON p.empresa_id = g.empresa_id AND p.id = g.profissional_id JOIN clinica.guia_itens i ON i.empresa_id = g.empresa_id AND i.guia_id = g.id AND i.ativo JOIN clinica.procedimentos pc ON pc.empresa_id = i.empresa_id AND pc.id = i.procedimento_id
      JOIN clinica.atendimentos at ON at.empresa_id = g.empresa_id AND at.id = g.atendimento_id LEFT JOIN clinica.agendamentos ag ON ag.empresa_id = at.empresa_id AND ag.id = at.agendamento_id WHERE g.empresa_id = $1 AND g.lote_id = $2 GROUP BY g.id, p.id, ag.teleconsulta ORDER BY g.numero`, [s.empresaId, id])
  return { numero: l.numero, tipo: l.tipo, registro_ans: c.registro_ans ?? '', codigo_prestador: c.codigo_prestador ?? '', nome_prestador: s.empresa, cnes: u?.cnes ?? null, guias }
}
export async function xmlLote(b: Banco, s: Sessao, id: string) {
  podeFaturar(s)
  const l = await b.em(s, q => loteTiss(q, s, id)), faltas = faltasDoLote(l)
  if (faltas.length) throw new ClinicaError(`Complete o cadastro para gerar o XML: ${faltas.join('; ')}.`, 409, 'CADASTRO')
  const agora = new Date()
  return { arquivo: `lote-tiss-${String(l.numero).padStart(6, '0')}.xml`, xml: xmlDoLote(l, { data: diaLocal(agora, s.fuso), hora: horaLocal(agora, s.fuso) + ':00' }) }
}

/** O retorno da operadora para uma guia: quanto pagou de cada item; a diferença vira glosa. */
export async function registrarRetorno(b: Banco, s: Sessao, guiaId: string, corpo: Corpo) {
  podeFaturar(s)
  const entrada = new Map((Array.isArray(corpo.itens) ? corpo.itens as Corpo[] : []).map(i => { const v = lerCampos({ id: ref('Item', true), valor_pago: { tipo: 'numero', rotulo: 'Valor pago', min: 0, max: 9_999_999, obrigatorio: true }, codigo: texto('Código da glosa', 10), motivo: texto('Motivo da glosa', 500) }, i, true); return [v.id as string, v] }))
  return b.em(s, async q => {
    const g = await ler<Guia>(q, s, 'guias', uuid(guiaId), true)
    if (g.status !== 'enviada') throw new ClinicaError('O retorno é registrado uma vez, na guia enviada.', 409, 'SITUACAO')
    const itens = await q<{ id: string; total: number }>('SELECT id, total FROM clinica.guia_itens WHERE empresa_id = $1 AND guia_id = $2 AND ativo', [s.empresaId, g.id])
    let pago = 0, total = 0
    for (const i of itens) {
      const e = entrada.get(i.id)
      if (!e) throw new ClinicaError('Informe o valor pago de todos os itens.')
      const falta = Math.round((Number(i.total) - Number(e.valor_pago)) * 100) / 100
      if (falta < 0) throw new ClinicaError('O valor pago é maior que o da guia.')
      await alterar(q, s, 'guia_itens', i.id, { valor_pago: e.valor_pago })
      if (falta > 0) await inserir(q, s, 'glosas', { guia_id: g.id, guia_item_id: i.id, codigo: e.codigo ?? null, motivo: e.motivo ?? 'Não informado pela operadora', valor: falta })
      pago += Number(e.valor_pago); total += Number(i.total)
    }
    const status = pago >= total - 0.001 ? 'paga' : pago > 0 ? 'paga_parcial' : 'glosada'
    await alterar(q, s, 'guias', g.id, { status })
    await q(`UPDATE clinica.lotes l SET status = 'retornado' WHERE empresa_id = $1 AND id = $2 AND NOT EXISTS (SELECT 1 FROM clinica.guias WHERE empresa_id = $1 AND lote_id = $2 AND status = 'enviada')`, [s.empresaId, g.lote_id])
    return { id: g.id, status }
  })
}
export async function listarGlosas(b: Banco, s: Sessao) {
  podeFaturar(s)
  return b.em(s, async q => ({ itens: await q(`SELECT x.*, g.numero AS guia, c.nome AS convenio, p.nome AS paciente, i.descricao FROM clinica.glosas x JOIN clinica.guias g ON g.empresa_id = x.empresa_id AND g.id = x.guia_id JOIN clinica.convenios c ON c.empresa_id = g.empresa_id AND c.id = g.convenio_id
    JOIN clinica.pacientes p ON p.empresa_id = g.empresa_id AND p.id = g.paciente_id JOIN clinica.guia_itens i ON i.empresa_id = x.empresa_id AND i.id = x.guia_item_id WHERE x.empresa_id = $1 ORDER BY x.criado_em DESC LIMIT 500`, [s.empresaId]) }))
}
export async function alterarGlosa(b: Banco, s: Sessao, id: string, corpo: Corpo) {
  podeFaturar(s)
  const v = lerCampos({ status: { tipo: 'opcao', rotulo: 'Situação', valores: ['aberta', 'em_recurso', 'recuperada', 'aceita'], obrigatorio: true }, recurso: texto('Texto do recurso', 2000) }, corpo, false)
  return b.em(s, async q => {
    const x = await ler<{ id: string; status: string }>(q, s, 'glosas', uuid(id), true)
    if (['recuperada', 'aceita'].includes(x.status)) throw new ClinicaError('Esta glosa já foi encerrada.', 409, 'SITUACAO')
    return alterar(q, s, 'glosas', id, v)
  })
}
