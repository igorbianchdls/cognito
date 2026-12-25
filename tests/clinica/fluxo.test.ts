// A Clínica inteira contra um Postgres de verdade (tests/clinica/banco.mjs), pelas mesmas funções das rotas, com o ERP
// real: agenda, permissões, prontuário, cobrança, pacotes, agendamento online, lembretes, convênios e isolamento.
//   PGHOST=localhost PGUSER=postgres PGPASSWORD=… npm run clinica:banco
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { atender } from '../../src/products/clinica/server/api/rotas'
import { enviarLembretesClinica } from '../../src/products/clinica/server/agenda/lembretes'
import { banco, ClinicaError, fecharBanco, sessaoClinica, type Sessao } from '../../src/products/clinica/server/core/db'
import { agendarPublico, paginaPublica, responderConfirmacao, vagasPublicas, verConfirmacao } from '../../src/products/clinica/server/online/publico'
import { diaDaSemana, diaLocal, instante, somarDias } from '../../src/products/clinica/shared/regras'

type R = any // eslint-disable-line @typescript-eslint/no-explicit-any
const b = banco, SP = 'America/Sao_Paulo'
let dona: Sessao, medica: Sessao, recepcao: Sessao, donoB: Sessao
const ids: Record<string, string> = {}
async function api(s: Sessao, metodo: string, caminho: string, corpo: Record<string, unknown> = {}): Promise<R> {
  const u = new URL('http://x/' + caminho)
  return atender(metodo, u.pathname.slice(1).split('/'), { b, s, query: u.searchParams, corpo })
}
const falha = (p: Promise<unknown>, status: number, texto?: RegExp) => assert.rejects(p, (e: unknown) => { assert.ok(e instanceof ClinicaError, `esperava ClinicaError, veio ${(e as Error).stack}`); assert.equal(e.status, status, e.message); if (texto) assert.match(e.message, texto); return true })
let segunda = somarDias(diaLocal(new Date(), SP), 7); while (diaDaSemana(segunda) !== 1) segunda = somarDias(segunda, 1)
const as = (hora: string, dia = segunda) => instante(dia, hora, SP).toISOString()
const sql = (t: string, p: unknown[] = []) => b.servico<R>(t, p)

before(async () => {
  assert.match(process.env.SUPABASE_DB_URL ?? '', /\/clinica_[a-z0-9_]+$/, 'só roda no banco de teste')
  dona = await sessaoClinica(b, 'dona', 'org_a'); donoB = await sessaoClinica(b, 'dono_b', 'org_b')
})
after(() => fecharBanco())

test('primeiro uso: a dona é gestora sem prontuário até se cadastrar como quem atende', async () => {
  assert.equal(dona.papel, 'gestor'); assert.equal(dona.prontuario, false)
  await falha(sessaoClinica(b, 'recepcao', 'org_a'), 403); await falha(sessaoClinica(b, 'dona', 'org_b'), 403)
  await api(dona, 'POST', 'comecar', { unidade: 'Centro' }); await falha(api(dona, 'POST', 'comecar', { unidade: 'Outra' }), 409)
  await api(donoB, 'POST', 'comecar', { unidade: 'B', atendo: true, conselho: 'CRM', registro: '9' })
  donoB = await sessaoClinica(b, 'dono_b', 'org_b'); assert.equal(donoB.prontuario, true)
  await falha(api(dona, 'PUT', 'equipe', { usuario_id: 3, papel: 'recepcao', acesso_prontuario: true }), 400)
  await falha(api(dona, 'PUT', 'equipe', { usuario_id: 4, papel: 'gestor', acesso_prontuario: true }), 404)
  await api(dona, 'PUT', 'equipe', { usuario_id: 3, papel: 'recepcao', acesso_prontuario: false }); await api(dona, 'PUT', 'equipe', { usuario_id: 2, papel: 'profissional', acesso_prontuario: true })
  recepcao = await sessaoClinica(b, 'recepcao', 'org_a'); await falha(api(recepcao, 'PUT', 'equipe', { usuario_id: 3, papel: 'gestor', acesso_prontuario: true }), 403)
  const i = await api(dona, 'GET', 'inicio'); ids.unidade = i.unidades[0].id
  await falha(api(dona, 'POST', 'profissionais', { nome: 'Alheio', usuario_id: 4 }), 400)
  ids.prof = (await api(dona, 'POST', 'profissionais', { nome: 'Dra. Médica', usuario_id: 2, conselho: 'CRM', registro: '1234', registro_uf: 'sp', cbo: '225125', link_video: 'https://video.exemplo/sala' })).id
  ids.prof2 = (await api(dona, 'POST', 'profissionais', { nome: 'Dr. Outro' })).id
  medica = await sessaoClinica(b, 'medica', 'org_a'); assert.equal(medica.profissionalId, ids.prof)
  ids.sala = (await api(dona, 'POST', 'salas', { unidade_id: ids.unidade, nome: 'Sala 1' })).id
  for (const p of [ids.prof, ids.prof2]) await api(dona, 'POST', 'horarios', { profissional_id: p, unidade_id: ids.unidade, dia_semana: 1, inicio: '09:00', fim: '12:00' })
  await falha(api(dona, 'POST', 'horarios', { profissional_id: ids.prof, unidade_id: ids.unidade, dia_semana: 1, inicio: '12:00', fim: '09:00' }), 400)
  ids.consulta = (await api(dona, 'POST', 'procedimentos', { nome: 'Consulta', tipo: 'consulta', duracao_min: 30, preco: 200, codigo_tuss: '10101012', agenda_online: true })).id
  ids.sessao = (await api(dona, 'POST', 'procedimentos', { nome: 'Fisioterapia', tipo: 'sessao', duracao_min: 60, preco: 80 })).id
  await falha(api(recepcao, 'POST', 'procedimentos', { nome: 'X1', tipo: 'consulta', duracao_min: 30, preco: 1 }), 403)
})

test('pacientes: CPF, parecidos, busca e isolamento entre empresas', async () => {
  await falha(api(recepcao, 'POST', 'pacientes', { nome: 'Ana Souza', cpf: '11111111111' }), 400)
  const ana = await api(recepcao, 'POST', 'pacientes', { nome: 'Ana Souza', cpf: '529.982.247-25', nascimento: '1990-05-10', telefone: '(11) 98765-4321', aceita_mensagens: true }); ids.ana = ana.id
  assert.equal(ana.numero, 1); assert.equal(ana.nascimento, '1990-05-10')
  await falha(api(recepcao, 'POST', 'pacientes', { nome: 'ana souza' }), 409, /parecido/)
  await falha(api(recepcao, 'POST', 'pacientes', { nome: 'Outra', cpf: '52998224725' }), 409, /CPF/)
  ids.bia = (await api(recepcao, 'POST', 'pacientes', { nome: 'Beatriz Lima', nascimento: '2015-01-02' })).id
  const pB = await api(donoB, 'POST', 'pacientes', { nome: 'Ana Souza', cpf: '52998224725' }); assert.equal(pB.numero, 1); ids.pB = pB.id
  assert.equal((await api(recepcao, 'GET', 'pacientes?busca=souza')).total, 1); assert.equal((await api(recepcao, 'GET', 'pacientes?busca=98765-4321')).total, 1); assert.equal((await api(recepcao, 'GET', 'pacientes?busca=%25')).total, 0)
  await falha(api(recepcao, 'GET', `pacientes/${pB.id}`), 404); await falha(api(recepcao, 'PATCH', `pacientes/${pB.id}`, { nome: 'Invasão' }), 404); await falha(api(medica, 'GET', `pacientes/${pB.id}/prontuario`), 404)
  await falha(api(recepcao, 'POST', 'agendamentos', { unidade_id: ids.unidade, paciente_id: pB.id, profissional_id: ids.prof, inicio: as('09:00') }), 400)
  // O banco segura mesmo uma consulta sem filtro de empresa, e nada aparece sem contexto.
  assert.equal((await b.em(recepcao, q => q<R>('SELECT count(*)::int AS n FROM clinica.pacientes')))[0].n, 2)
  assert.equal((await b.em({ empresaId: 0, usuarioId: null, prontuario: false }, q => q<R>('SELECT count(*)::int AS n FROM clinica.pacientes')))[0].n, 0)
  await assert.rejects(b.em(recepcao, q => q(`INSERT INTO clinica.pacientes (empresa_id, numero, nome) VALUES (2, 1, 'Invasão')`)))
})

test('agenda: conflito, encaixe, bloqueio, sala, remarcação, versão e histórico', async () => {
  const base = { unidade_id: ids.unidade, paciente_id: ids.ana, profissional_id: ids.prof, procedimento_id: ids.consulta }
  const a = await api(recepcao, 'POST', 'agendamentos', { ...base, inicio: as('09:00'), sala_id: ids.sala }); ids.ag = a.id; assert.equal(a.aviso, null)
  await falha(api(recepcao, 'POST', 'agendamentos', { ...base, inicio: as('09:15') }), 409, /encaixe/)
  await falha(api(recepcao, 'POST', 'agendamentos', { ...base, profissional_id: ids.prof2, sala_id: ids.sala, inicio: as('09:00') }), 409, /sala/)
  const e = await api(recepcao, 'POST', 'agendamentos', { ...base, paciente_id: ids.bia, inicio: as('09:15'), encaixe: true })
  assert.match((await api(recepcao, 'POST', 'agendamentos', { ...base, paciente_id: ids.bia, inicio: as('18:00') })).aviso, /grade/)
  await api(recepcao, 'POST', 'bloqueios', { profissional_id: ids.prof, inicio: as('11:00'), fim: as('12:00'), motivo: 'Reunião' })
  await falha(api(recepcao, 'POST', 'agendamentos', { ...base, inicio: as('11:30') }), 409, /bloqueada/)
  const livres = (await api(recepcao, 'GET', `agenda/livres?profissional_id=${ids.prof}&unidade_id=${ids.unidade}&procedimento_id=${ids.consulta}&dia=${segunda}`)).dias[0].horarios
  assert.deepEqual(livres, [as('09:45'), as('10:15')])
  await falha(api(recepcao, 'PATCH', `agendamentos/${e.id}`, { versao: 99, status: 'cancelado' }), 409, /mudou/)
  const c = await api(recepcao, 'PATCH', `agendamentos/${e.id}`, { versao: e.versao, status: 'cancelado', motivo: 'Desistiu' }); assert.equal(c.status, 'cancelado')
  await falha(api(recepcao, 'PATCH', `agendamentos/${a.id}`, { versao: a.versao, status: 'faltou' }), 409, /depois/)
  const conf = await api(recepcao, 'PATCH', `agendamentos/${a.id}`, { versao: a.versao, status: 'confirmado' })
  const rem = await api(recepcao, 'PATCH', `agendamentos/${a.id}`, { versao: conf.versao, inicio: as('10:00') }); assert.equal(rem.status, 'agendado', 'a confirmação valia para o horário antigo')
  const v = await api(recepcao, 'GET', `agendamentos/${a.id}`); assert.deepEqual(v.eventos.map((x: R) => x.evento), ['criado', 'status', 'status', 'remarcado']); assert.equal(v.eventos[0].criado_por, 3)
  await assert.rejects(sql('DELETE FROM clinica.agendamento_eventos'))
  // Dois pedidos ao mesmo tempo para o mesmo horário: um só entra.
  const dois = await Promise.allSettled([0, 1].map(() => api(recepcao, 'POST', 'agendamentos', { ...base, profissional_id: ids.prof2, inicio: as('10:30') }))); assert.equal(dois.filter(d => d.status === 'fulfilled').length, 1)
  const ag = await api(recepcao, 'GET', `agenda?de=${as('00:00')}&ate=${as('23:59')}`); assert.ok(ag.agendamentos.length >= 4); assert.ok(!('token' in ag.agendamentos[0]))
  assert.equal((await api(donoB, 'GET', `agenda?de=${as('00:00')}&ate=${as('23:59')}`)).agendamentos.length, 0)
})

test('prontuário: só quem pode, assinatura imutável, adendo e registro de acesso', async () => {
  await falha(api(recepcao, 'GET', `pacientes/${ids.ana}/prontuario`), 403); await falha(api(dona, 'GET', `pacientes/${ids.ana}/prontuario`), 403)
  await falha(api(recepcao, 'POST', 'alergias', { paciente_id: ids.ana, substancia: 'Dipirona' }), 403); await falha(api(recepcao, 'GET', `alergias?paciente_id=${ids.ana}`), 403); await falha(api(recepcao, 'POST', `agendamentos/${ids.ag}/atender`), 403)
  const at = await api(medica, 'POST', `agendamentos/${ids.ag}/atender`); ids.at = at.id; assert.equal((await api(medica, 'POST', `agendamentos/${ids.ag}/atender`)).id, at.id)
  await api(medica, 'POST', 'alergias', { paciente_id: ids.ana, substancia: 'Dipirona', gravidade: 'grave' })
  assert.equal(Number((await api(medica, 'POST', 'medidas', { paciente_id: ids.ana, atendimento_id: at.id, peso_kg: 70, altura_cm: 175 })).imc), 22.9)
  const ev = await api(medica, 'POST', 'registros/evolucoes', { paciente_id: ids.ana, atendimento_id: at.id, queixa: 'Dor de cabeça', cid: ['r51'] })
  await api(medica, 'PATCH', `registros/evolucoes/${ev.id}`, { conduta: 'Hidratação' })
  await falha(api(medica, 'POST', `atendimentos/${at.id}/finalizar`), 409, /rascunhos/)
  assert.equal((await b.em(recepcao, q => q<R>('SELECT count(*)::int AS n FROM clinica.evolucoes')))[0].n, 0, 'o banco esconde o prontuário da recepção')
  await api(medica, 'POST', `registros/evolucoes/${ev.id}/assinar`); await falha(api(medica, 'PATCH', `registros/evolucoes/${ev.id}`, { conduta: 'Outra' }), 409, /adendo/)
  await assert.rejects(sql(`UPDATE clinica.evolucoes SET conduta = 'x' WHERE id = $1`, [ev.id]), /assinado/); await assert.rejects(sql('DELETE FROM clinica.evolucoes WHERE id = $1', [ev.id]), /assinado/); await assert.rejects(sql(`UPDATE clinica.assinaturas SET metodo = 'icp_brasil'`), /histórico/)
  await falha(api(medica, 'POST', 'registros/evolucoes', { paciente_id: ids.bia, adendo_de: ev.id, queixa: 'x' }), 409)
  const ad = await api(medica, 'POST', 'registros/evolucoes', { paciente_id: ids.ana, adendo_de: ev.id, conduta: 'Retorno em 30 dias' }); await api(medica, 'POST', `registros/evolucoes/${ad.id}/assinar`)
  const mod = await api(dona, 'POST', 'ficha-modelos', { nome: 'Anamnese', campos: [{ rotulo: 'Fuma?', tipo: 'sim_nao', obrigatorio: true }] })
  const f = await api(medica, 'POST', 'registros/fichas', { paciente_id: ids.ana, modelo_id: mod.id, respostas: {} }); await falha(api(medica, 'POST', `registros/fichas/${f.id}/assinar`), 400, /Fuma/)
  await api(medica, 'PATCH', `registros/fichas/${f.id}`, { respostas: { c1: true } }); await api(dona, 'PATCH', `ficha-modelos/${mod.id}`, { campos: [{ rotulo: 'Outra pergunta', tipo: 'texto' }] }); await api(medica, 'POST', `registros/fichas/${f.id}/assinar`)
  const dm = await api(dona, 'POST', 'documento-modelos', { tipo: 'atestado', nome: 'Atestado', conteudo: 'Atesto que {{paciente}}, CPF {{cpf}}, esteve em consulta em {{data}}.' })
  const pre = await api(medica, 'GET', `documento-modelos/${dm.id}/preencher?paciente_id=${ids.ana}`); assert.match(pre.conteudo, /Ana Souza, CPF 529\.982\.247-25/)
  const d = await api(medica, 'POST', 'registros/documentos', { paciente_id: ids.ana, ...pre }); await api(medica, 'POST', `registros/documentos/${d.id}/assinar`)
  const rx = await api(medica, 'POST', 'registros/prescricoes', { paciente_id: ids.ana, itens: [{ medicamento: 'Paracetamol 500 mg', posologia: '1 comprimido de 6 em 6 horas', quantidade: '1 caixa' }] }); await api(medica, 'POST', `registros/prescricoes/${rx.id}/assinar`)
  assert.equal((await api(medica, 'GET', `registros/prescricoes/${rx.id}`)).cabecalho.registro, '1234')
  const p = await api(medica, 'GET', `pacientes/${ids.ana}/prontuario`)
  assert.equal(p.evolucoes.length, 2); assert.equal(p.fichas[0].campos[0].rotulo, 'Fuma?'); assert.equal(p.alergias.length, 1); for (const t of ['evolucoes', 'fichas', 'documentos', 'prescricoes']) assert.ok(p[t].every((x: R) => x.integro === true), t)
  // Rascunho é só de quem escreve.
  await api(medica, 'POST', 'registros/evolucoes', { paciente_id: ids.bia, queixa: 'Rascunho' }); await api(dona, 'PUT', 'equipe', { usuario_id: 1, papel: 'gestor', acesso_prontuario: true })
  dona = await sessaoClinica(b, 'dona', 'org_a'); assert.equal((await api(dona, 'GET', `pacientes/${ids.bia}/prontuario`)).evolucoes.length, 0); await falha(api(dona, 'POST', 'registros/evolucoes', { paciente_id: ids.ana, queixa: 'x' }), 403, /profissional/)
  const ac = await api(dona, 'GET', `acessos?paciente_id=${ids.ana}`); assert.ok(ac.itens.some((x: R) => x.acao === 'abriu' && x.recurso === 'prontuario' && x.pessoa === 'Dra. Médica')); assert.ok(ac.itens.some((x: R) => x.acao === 'imprimiu')); await falha(api(recepcao, 'GET', 'acessos'), 403)
  await assert.rejects(sql('DELETE FROM clinica.acessos_prontuario'), /histórico/)
  await api(medica, 'POST', `atendimentos/${at.id}/finalizar`); assert.equal((await api(recepcao, 'GET', `agendamentos/${ids.ag}`)).status, 'concluido')
})

test('teleconsulta só começa com o consentimento', async () => {
  const hoje = new Date(Date.now() + 5 * 60_000)
  await falha(api(recepcao, 'POST', 'agendamentos', { unidade_id: ids.unidade, paciente_id: ids.bia, profissional_id: ids.prof2, inicio: as('09:00', somarDias(segunda, 1)), teleconsulta: true }), 409, /vídeo/)
  const t = await api(recepcao, 'POST', 'agendamentos', { unidade_id: ids.unidade, paciente_id: ids.bia, profissional_id: ids.prof, inicio: hoje.toISOString(), teleconsulta: true }); await falha(api(medica, 'POST', `agendamentos/${t.id}/atender`), 409, /consentimento/)
  const c = await api(recepcao, 'POST', `pacientes/${ids.bia}/consentimentos`, { tipo: 'teleconsulta', aceito_por: 'Mãe da Beatriz' }); const at = await api(medica, 'POST', `agendamentos/${t.id}/atender`); await api(medica, 'POST', `atendimentos/${at.id}/finalizar`)
  await api(recepcao, 'POST', `consentimentos/${c.id}/revogar`); await falha(api(recepcao, 'POST', `consentimentos/${c.id}/revogar`), 409); await assert.rejects(sql(`UPDATE clinica.consentimentos SET texto = 'x'`), /revogado/)
})

test('cobrança: uma venda no ERP, sem dado clínico, uma vez só', async () => {
  const [item] = (await api(recepcao, 'GET', 'itens')).itens; assert.equal(Number(item.total), 200); assert.equal(item.descricao, 'Consulta')
  await falha(api(medica, 'POST', 'cobrancas', { itens: [item.id] }), 403); await falha(api(recepcao, 'POST', 'cobrancas', { itens: [item.id] }), 409, /serviço do ERP/)
  assert.equal((await api(dona, 'POST', 'erp/servico-padrao')).ligados, 2)
  const c = await api(recepcao, 'POST', 'cobrancas', { itens: [item.id], vencimento: segunda })
  // O perfil de vendas do ERP cria a venda, mas não gera conta a receber: fica em rascunho até quem pode confirmar.
  assert.equal(c.confirmada, false); assert.match(c.aviso, /rascunho/); await falha(api(donoB, 'POST', `cobrancas/${c.venda_id}/confirmar`), 404)
  const conf = await api(dona, 'POST', `cobrancas/${c.venda_id}/confirmar`); assert.equal(conf.confirmada, true, conf.aviso)
  const [v] = await sql(`SELECT v.*, e.documento, (SELECT jsonb_agg(to_jsonb(i)) FROM erp.vendas_itens i WHERE i.venda_id = v.id) AS itens FROM erp.vendas v JOIN erp.entidades e ON e.id = v.cliente_id WHERE v.id = $1`, [c.venda_id])
  assert.equal(v.status, 'confirmada'); assert.equal(Number(v.total), 200); assert.equal(v.documento.replace(/\D/g, ''), '52998224725'); assert.doesNotMatch(JSON.stringify(v), /Consulta/); assert.match(v.itens[0].descricao, /Serviços de saúde/)
  const [cr] = await sql('SELECT p.data_vencimento::text AS venc, p.valor FROM erp.contas_receber c JOIN erp.contas_receber_parcelas p ON p.conta_receber_id = c.id WHERE c.venda_id = $1', [c.venda_id]); assert.equal(cr.venc, segunda); assert.equal(Number(cr.valor), 200)
  await falha(api(recepcao, 'POST', 'cobrancas', { itens: [item.id] }), 409, /cobrado/); await falha(api(recepcao, 'DELETE', `itens/${item.id}`), 409); await falha(api(recepcao, 'DELETE', `cobrancas/${c.venda_id}`), 409, /Cancele/)
  const cob = (await api(recepcao, 'GET', 'itens?situacao=cobrados')).itens; assert.equal(cob[0].venda.status, 'confirmada')
  await sql(`UPDATE erp.vendas SET status = 'cancelada', cancelada_em = now() WHERE id = $1`, [c.venda_id]).catch(() => null)
  if ((await sql('SELECT status FROM erp.vendas WHERE id = $1', [c.venda_id]))[0].status === 'cancelada') {
    await api(recepcao, 'DELETE', `cobrancas/${c.venda_id}`); const c2 = await api(recepcao, 'POST', 'cobrancas', { itens: [item.id] }); assert.notEqual(c2.venda_id, c.venda_id)
  } else assert.fail('o teste não conseguiu cancelar a venda')
})

test('responsável financeiro paga; sem CPF não cobra; pacotes têm limite de sessões', async () => {
  const pac = await api(dona, 'POST', 'pacotes', { nome: '3 sessões', preco: 200, validade_dias: 90, itens: [{ procedimento_id: ids.sessao, sessoes: 3 }] }), chave = crypto.randomUUID()
  await falha(api(recepcao, 'POST', `pacientes/${ids.bia}/pacotes`, { pacote_id: pac.id, chave }), 409, /CPF/)
  await api(recepcao, 'POST', 'responsaveis', { paciente_id: ids.bia, nome: 'Carla Lima', cpf: '390.533.447-05', financeiro: true })
  await falha(api(recepcao, 'POST', 'responsaveis', { paciente_id: ids.bia, nome: 'Outro Pai', financeiro: true }), 409)
  const v = await api(dona, 'POST', `pacientes/${ids.bia}/pacotes`, { pacote_id: pac.id, chave }); assert.equal(v.confirmada, true, v.aviso); assert.equal((await api(dona, 'POST', `pacientes/${ids.bia}/pacotes`, { pacote_id: pac.id, chave })).venda_id, v.venda_id)
  const [cli] = await sql('SELECT e.nome, v.total FROM erp.vendas v JOIN erp.entidades e ON e.id = v.cliente_id WHERE v.id = $1', [v.venda_id]); assert.equal(cli.nome, 'Carla Lima'); assert.equal(Number(cli.total), 200)
  const [at] = await sql('SELECT id FROM clinica.atendimentos WHERE paciente_id = $1', [ids.bia]); const usar = () => api(recepcao, 'POST', 'itens', { atendimento_id: at.id, procedimento_id: ids.sessao, paciente_pacote_id: v.id })
  const usos = await Promise.allSettled([1, 2, 3, 4].map(usar)); assert.equal(usos.filter(u => u.status === 'fulfilled').length, 3); const um = usos.find(u => u.status === 'fulfilled') as PromiseFulfilledResult<R>
  await api(recepcao, 'DELETE', `itens/${um.value.id}`); await usar(); await falha(usar(), 409, /sessões/)
  await falha(api(recepcao, 'POST', 'itens', { atendimento_id: ids.at, procedimento_id: ids.sessao, paciente_pacote_id: v.id }), 409, /outro paciente/); assert.equal((await api(recepcao, 'GET', `pacientes/${ids.bia}/pacotes`)).itens[0].usadas[ids.sessao], 3)
})

test('agendamento online: vagas, cadastro sem revelar nada, limite e confirmação', async () => {
  await api(dona, 'POST', 'profissional-procedimentos', { profissional_id: ids.prof, procedimento_id: ids.consulta })
  const pg = await api(dona, 'POST', 'paginas-agendamento', { slug: 'clinica-a', unidade_id: ids.unidade, titulo: 'Agende sua consulta', ativo: false }); await falha(paginaPublica(b, 'clinica-a'), 404); await api(dona, 'PATCH', `paginas-agendamento/${pg.id}`, { ativo: true })
  await falha(api(donoB, 'POST', 'paginas-agendamento', { slug: 'clinica-a', unidade_id: ids.unidade, titulo: 'Roubo' }), 409)
  const pub = await paginaPublica(b, 'clinica-a') as R; assert.deepEqual(pub.oferta.map((o: R) => o.procedimento), ['Consulta']); assert.doesNotMatch(JSON.stringify(pub), /empresa_id|preco|video/)
  const dia = somarDias(segunda, 7), vagas = async () => (await vagasPublicas(b, 'clinica-a', new URLSearchParams({ profissional_id: ids.prof, procedimento_id: ids.consulta, dia }))).dias[0].horarios; const h = await vagas(); assert.equal(h.length, 6)
  const dados = { profissional_id: ids.prof, procedimento_id: ids.consulta, nome: 'Ana S.', cpf: '52998224725', nascimento: '1990-05-10', telefone: '11911112222', aceita_dados: true }
  await falha(agendarPublico(b, 'clinica-a', { ...dados, inicio: h[0], aceita_dados: false }), 400); await falha(agendarPublico(b, 'clinica-a', { ...dados, inicio: as('15:00', dia) }), 409); await falha(agendarPublico(b, 'clinica-a', { ...dados, inicio: h[0], site: 'x' }), 400)
  const t = await agendarPublico(b, 'clinica-a', { ...dados, inicio: h[0] }); assert.deepEqual(Object.keys(t), ['token']); await falha(agendarPublico(b, 'clinica-a', { ...dados, inicio: h[0] }), 409); assert.equal((await vagas()).length, 5)
  const [a] = await sql('SELECT a.paciente_id, p.telefone FROM clinica.agendamentos a JOIN clinica.pacientes p ON p.id = a.paciente_id WHERE token = $1', [t.token]); assert.equal(a.paciente_id, ids.ana); assert.equal(a.telefone, '5511987654321', 'o cadastro não muda por fora')
  // CPF de alguém com outro nascimento: cadastro novo, sem CPF, e a mesma resposta.
  const t2 = await agendarPublico(b, 'clinica-a', { ...dados, nascimento: '1991-01-01', inicio: h[1] }); const [n] = await sql('SELECT p.id, p.cpf, p.observacoes FROM clinica.agendamentos a JOIN clinica.pacientes p ON p.id = a.paciente_id WHERE token = $1', [t2.token]); assert.notEqual(n.id, ids.ana); assert.equal(n.cpf, null); assert.match(n.observacoes, /Confira/)
  await agendarPublico(b, 'clinica-a', { ...dados, inicio: h[2] }); await falha(agendarPublico(b, 'clinica-a', { ...dados, inicio: h[4] }), 409, /máximo/)
  const c = await verConfirmacao(b, t.token); assert.equal(c.nome, 'Ana'); assert.doesNotMatch(JSON.stringify(c), /529|Souza|empresa_id/); assert.equal((await responderConfirmacao(b, t.token, { acao: 'confirmar' })).status, 'confirmado'); assert.equal((await responderConfirmacao(b, t.token, { acao: 'cancelar' })).status, 'cancelado'); await falha(responderConfirmacao(b, t.token, { acao: 'confirmar' }), 409); await falha(verConfirmacao(b, crypto.randomUUID()), 404)
})

test('lembretes: só para quem aceitou, uma vez, com o link', async () => {
  await sql(`CREATE SCHEMA IF NOT EXISTS crm`); await sql(`CREATE TABLE IF NOT EXISTS crm.wa_templates (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id text, channel_id uuid DEFAULT gen_random_uuid(), name text, body text, variables jsonb, status text)`)
  await sql(`CREATE TABLE IF NOT EXISTS crm.contacts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id text, name text, phone text, source text, created_at timestamptz DEFAULT now())`); await sql(`CREATE TABLE IF NOT EXISTS crm.optouts (workspace_id text, contact_id uuid, kind text)`)
  const [m] = await sql(`INSERT INTO crm.wa_templates (workspace_id, name, body, variables, status) VALUES ('org_a', 'lembrete', 'Oi {{1}}', '["primeiro_nome"]', 'aprovado') RETURNING id`)
  await falha(api(donoB, 'PATCH', 'configuracao', { lembrete_modelo_id: m.id }), 400); await falha(api(dona, 'PATCH', 'configuracao', { lembrete_ativo: true }), 400); await api(dona, 'PATCH', 'configuracao', { lembrete_modelo_id: m.id, lembrete_ativo: true, lembrete_horas: 24 })
  const quando = new Date(Date.now() + 5 * 3600_000).toISOString(); const ids2: string[] = []
  for (const [p, prof] of [[ids.ana, ids.prof], [ids.bia, ids.prof2]]) ids2.push((await api(recepcao, 'POST', 'agendamentos', { unidade_id: ids.unidade, paciente_id: p, profissional_id: prof, inicio: quando })).id)
  const envios: R[] = [], enviar = (async (_d: unknown, _b: unknown, _t: unknown, c: R) => { envios.push(c) }) as never
  assert.deepEqual(await enviarLembretesClinica(b.servico as never, { enviar }), { enviados: 0, falhas: 0 }, 'acabou de marcar'); await sql(`UPDATE clinica.agendamentos SET criado_em = now() - interval '2 hours' WHERE id = ANY($1::uuid[])`, [ids2])
  const rs = await Promise.all([1, 2].map(() => enviarLembretesClinica(b.servico as never, { enviar, baseUrl: 'https://x.test/' }))); assert.equal(rs[0].enviados + rs[1].enviados, 1); assert.match(envios[0].fields.consulta_link, /^https:\/\/x\.test\/agendar\/c\/[0-9a-f-]{36}$/); assert.equal(envios[0].name, 'Ana Souza'); assert.equal((await sql('SELECT count(*)::int AS n FROM crm.contacts'))[0].n, 1)
})

test('convênio: guia, lote, XML, retorno e glosa', async () => {
  const cv = await api(dona, 'POST', 'convenios', { nome: 'Saúde Boa', registro_ans: '123456', codigo_prestador: '777' }); const pc = await api(recepcao, 'POST', 'paciente-convenios', { paciente_id: ids.ana, convenio_id: cv.id, carteirinha: '0001234' })
  await falha(api(recepcao, 'POST', 'agendamentos', { unidade_id: ids.unidade, paciente_id: ids.bia, profissional_id: ids.prof, inicio: as('09:00', somarDias(segunda, 2)), paciente_convenio_id: pc.id }), 400)
  const a = await api(recepcao, 'POST', 'agendamentos', { unidade_id: ids.unidade, paciente_id: ids.ana, profissional_id: ids.prof, procedimento_id: ids.consulta, inicio: as('09:00', somarDias(segunda, 2)), paciente_convenio_id: pc.id }); const at = await api(medica, 'POST', `agendamentos/${a.id}/atender`)
  assert.equal((await api(recepcao, 'GET', 'guias/pendentes')).itens.length, 1); assert.equal((await api(recepcao, 'GET', `itens?atendimento_id=${at.id}`)).itens.length, 0, 'convênio não vai para a cobrança particular')
  await falha(api(recepcao, 'POST', 'guias', { atendimento_id: at.id }), 409, /preço/); await api(dona, 'POST', 'procedimento-precos', { convenio_id: cv.id, procedimento_id: ids.consulta, valor: 120, exige_autorizacao: true }); await falha(api(recepcao, 'POST', 'guias', { atendimento_id: at.id }), 409, /senha/)
  const g = await api(recepcao, 'POST', 'guias', { atendimento_id: at.id, senha: 'ABC' }); assert.equal(g.tipo, 'consulta'); await falha(api(recepcao, 'POST', 'guias', { atendimento_id: at.id, senha: 'ABC' }), 409); await falha(api(donoB, 'POST', 'lotes', { guias: [g.id] }), 409)
  const l = await api(recepcao, 'POST', 'lotes', { guias: [g.id] }); assert.match((await api(recepcao, 'GET', `lotes/${l.id}/xml`)).xml, /<ans:codigoProcedimento>10101012</); await falha(api(recepcao, 'DELETE', `guias/${g.id}`), 409)
  await api(recepcao, 'PATCH', `lotes/${l.id}`, { acao: 'cancelar' }); const l2 = await api(recepcao, 'POST', 'lotes', { guias: [g.id] }); await api(recepcao, 'PATCH', `lotes/${l2.id}`, { acao: 'enviado', protocolo: 'P1' })
  const [gi] = (await api(recepcao, 'GET', `guias?lote_id=${l2.id}`)).itens; await falha(api(recepcao, 'POST', `guias/${g.id}/retorno`, { itens: [{ id: gi.itens[0].id, valor_pago: 121 }] }), 400)
  assert.equal((await api(recepcao, 'POST', `guias/${g.id}/retorno`, { itens: [{ id: gi.itens[0].id, valor_pago: 100, codigo: '1705', motivo: 'Valor acima do contratado' }] })).status, 'paga_parcial')
  const [gl] = (await api(recepcao, 'GET', 'glosas')).itens; assert.equal(Number(gl.valor), 20); await api(recepcao, 'PATCH', `glosas/${gl.id}`, { status: 'em_recurso', recurso: 'Valor conforme contrato' }); assert.equal((await api(recepcao, 'GET', 'lotes')).itens[0].status, 'retornado')
})

test('importação: entra o que está certo e diz o que ficou de fora', async () => {
  const conteudo = 'nome;nascimento;cpf;celular\nCarlos Dias;01/02/1980;;11 91234-5678\nAna Souza;10/05/1990;529.982.247-25;\nDaniel Reis;31/02/1980;;\n;;;\nEva Melo;;123;'
  await falha(api(recepcao, 'POST', 'importacoes', { conteudo }), 403); const r = await api(dona, 'POST', 'importacoes', { conteudo, arquivo: 'p.csv' }); assert.equal(r.importados, 1); assert.deepEqual(r.erros.map((e: R) => e.linha), [3, 4, 5]); assert.equal((await api(dona, 'GET', 'pacientes?busca=carlos')).itens[0].telefone, '5511912345678')
  assert.equal((await api(dona, 'POST', 'importacoes', { conteudo })).importados, 0)
})

test('banco: toda tabela tem regra de acesso por empresa e nada fica aberto ao navegador', async () => {
  const t = await sql(`SELECT c.relname, c.relrowsecurity AS rls, (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS regras, has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('authenticated', c.oid, 'SELECT') AS aberta, has_table_privilege('clinica_runtime', c.oid, 'DELETE') AS apaga FROM pg_class c WHERE c.relnamespace = 'clinica'::regnamespace AND c.relkind = 'r'`)
  assert.equal(t.length, 45); for (const x of t) assert.deepEqual([x.rls, x.regras, x.aberta, x.apaga], [true, 1, false, false], x.relname)
  const leitor = { ...recepcao, somenteLeitura: true }; await falha(api(leitor, 'POST', 'pacientes', { nome: 'Xis Ipsilon' }), 403); await falha(api(recepcao, 'GET', 'nada'), 404); await falha(api(recepcao, 'GET', '__proto__'), 404)
})
