// As rotas da Clínica (/api/clinica/…) numa tabela só: método, caminho e a função que atende. Quem pode o quê está nas
// funções e nas regras do banco; aqui só se barra a gravação de quem é somente leitura.
import * as agenda from '../agenda/agendamentos'
import * as guias from '../convenios/guias'
import { gravarCadastro, listarCadastro, temCadastro } from '../core/cadastros'
import * as config from '../core/configuracao'
import { ClinicaError, type Banco, type Sessao } from '../core/db'
import * as cobranca from '../financeiro/cobranca'
import * as importacao from '../pacientes/importacao'
import * as pacientes from '../pacientes/pacientes'
import * as anexos from '../prontuario/anexos'
import * as prontuario from '../prontuario/prontuario'

export type Pedido = { b: Banco; s: Sessao; id: string; tipo: string; query: URLSearchParams; corpo: Record<string, unknown> }
type Rota = [metodo: string, caminho: string, fn: (p: Pedido) => Promise<unknown>]
const registro = (t: string) => { if (!prontuario.ehRegistro(t)) throw new ClinicaError('Página não encontrada.', 404, 'NAO_ENCONTRADO'); return t }

export const ROTAS: Rota[] = [
  ['GET', 'inicio', p => config.inicio(p.b, p.s)],
  ['POST', 'comecar', p => config.comecar(p.b, p.s, p.corpo)],
  ['GET', 'configuracao', p => config.lerConfiguracao(p.b, p.s)],
  ['PATCH', 'configuracao', p => config.salvarConfiguracao(p.b, p.s, p.corpo)],
  ['GET', 'equipe', p => config.listarEquipe(p.b, p.s)],
  ['PUT', 'equipe', p => config.salvarMembro(p.b, p.s, p.corpo)],
  ['GET', 'erp', p => config.opcoesDoErp(p.b, p.s)],
  ['POST', 'erp/servico-padrao', p => config.ligarServicoPadrao(p.b, p.s)],

  ['GET', 'agenda', p => agenda.agenda(p.b, p.s, p.query)],
  ['GET', 'agenda/livres', p => agenda.consultarLivres(p.b, p.s, p.query)],
  ['GET', 'espera', p => agenda.listarEspera(p.b, p.s)],
  ['POST', 'agendamentos', p => agenda.criarAgendamento(p.b, p.s, p.corpo)],
  ['GET', 'agendamentos/:id', p => agenda.verAgendamento(p.b, p.s, p.id)],
  ['PATCH', 'agendamentos/:id', p => agenda.alterarAgendamento(p.b, p.s, p.id, p.corpo)],
  ['POST', 'agendamentos/:id/atender', p => agenda.iniciarAtendimento(p.b, p.s, p.id)],
  ['POST', 'atendimentos/:id/finalizar', p => agenda.finalizarAtendimento(p.b, p.s, p.id)],

  ['GET', 'pacientes', p => pacientes.listarPacientes(p.b, p.s, p.query)],
  ['POST', 'pacientes', p => pacientes.criarPaciente(p.b, p.s, p.corpo)],
  ['GET', 'pacientes/:id', p => pacientes.lerFicha(p.b, p.s, p.id)],
  ['PATCH', 'pacientes/:id', p => pacientes.alterarPaciente(p.b, p.s, p.id, p.corpo)],
  ['POST', 'pacientes/:id/consentimentos', p => pacientes.registrarConsentimento(p.b, p.s, p.id, p.corpo)],
  ['POST', 'consentimentos/:id/revogar', p => pacientes.revogarConsentimento(p.b, p.s, p.id)],
  ['GET', 'pacientes/:id/pacotes', p => cobranca.pacotesDoPaciente(p.b, p.s, p.id)],
  ['POST', 'pacientes/:id/pacotes', p => cobranca.venderPacote(p.b, p.s, p.id, p.corpo)],
  ['GET', 'pacientes/:id/prontuario', p => prontuario.abrirProntuario(p.b, p.s, p.id)],
  ['GET', 'importacoes', p => importacao.listarImportacoes(p.b, p.s)],
  ['POST', 'importacoes', p => importacao.importarPacientes(p.b, p.s, p.corpo)],

  ['POST', 'registros/:tipo', p => prontuario.criarRegistro(p.b, p.s, registro(p.tipo), p.corpo)],
  ['GET', 'registros/:tipo/:id', p => prontuario.paraImprimir(p.b, p.s, registro(p.tipo), p.id)],
  ['PATCH', 'registros/:tipo/:id', p => prontuario.alterarRegistro(p.b, p.s, registro(p.tipo), p.id, p.corpo)],
  ['POST', 'registros/:tipo/:id/assinar', p => prontuario.assinarRegistro(p.b, p.s, registro(p.tipo), p.id)],
  ['GET', 'documento-modelos/:id/preencher', p => prontuario.documentoDoModelo(p.b, p.s, p.id, p.query.get('paciente_id') ?? '')],
  ['GET', 'acessos', p => prontuario.verAcessos(p.b, p.s, p.query)],
  ['POST', 'anexos/preparar', p => anexos.prepararAnexo(p.b, p.s, p.corpo)],
  ['POST', 'anexos', p => anexos.salvarAnexo(p.b, p.s, p.corpo)],
  ['GET', 'anexos/:id', p => anexos.baixarAnexo(p.b, p.s, p.id)],
  ['DELETE', 'anexos/:id', p => anexos.arquivarAnexo(p.b, p.s, p.id)],

  ['GET', 'itens', p => cobranca.listarItens(p.b, p.s, p.query)],
  ['POST', 'itens', p => cobranca.criarItem(p.b, p.s, p.corpo)],
  ['DELETE', 'itens/:id', p => cobranca.removerItem(p.b, p.s, p.id)],
  ['POST', 'cobrancas', p => cobranca.cobrar(p.b, p.s, p.corpo)],
  ['POST', 'cobrancas/:id/confirmar', p => cobranca.confirmarCobranca(p.b, p.s, Number(p.id))],
  ['DELETE', 'cobrancas/:id', p => cobranca.desfazerCobranca(p.b, p.s, Number(p.id))],
  ['GET', 'pacotes', p => cobranca.listarPacotes(p.b, p.s)],
  ['POST', 'pacotes', p => cobranca.salvarPacote(p.b, p.s, p.corpo)],
  ['PATCH', 'pacotes/:id', p => cobranca.salvarPacote(p.b, p.s, p.corpo, p.id)],

  ['GET', 'guias/pendentes', p => guias.semGuia(p.b, p.s)],
  ['GET', 'guias', p => guias.listarGuias(p.b, p.s, p.query)],
  ['POST', 'guias', p => guias.gerarGuia(p.b, p.s, p.corpo)],
  ['DELETE', 'guias/:id', p => guias.cancelarGuia(p.b, p.s, p.id)],
  ['POST', 'guias/:id/retorno', p => guias.registrarRetorno(p.b, p.s, p.id, p.corpo)],
  ['GET', 'lotes', p => guias.listarLotes(p.b, p.s)],
  ['POST', 'lotes', p => guias.fecharLote(p.b, p.s, p.corpo)],
  ['PATCH', 'lotes/:id', p => guias.marcarLote(p.b, p.s, p.id, p.corpo)],
  ['GET', 'lotes/:id/xml', p => guias.xmlLote(p.b, p.s, p.id)],
  ['GET', 'glosas', p => guias.listarGlosas(p.b, p.s)],
  ['PATCH', 'glosas/:id', p => guias.alterarGlosa(p.b, p.s, p.id, p.corpo)],
]

export async function atender(metodo: string, partes: string[], p: Omit<Pedido, 'id' | 'tipo'>): Promise<unknown> {
  if (metodo !== 'GET' && p.s.somenteLeitura) throw new ClinicaError('Seu acesso é só de leitura.', 403, 'SEM_ACESSO')
  for (const [m, caminho, fn] of ROTAS) {
    const c = caminho.split('/')
    if (m !== metodo || c.length !== partes.length) continue
    const params: Record<string, string> = {}
    if (c.every((x, i) => (x.startsWith(':') ? Boolean(params[x.slice(1)] = partes[i]) : x === partes[i]))) return fn({ ...p, id: params.id ?? '', tipo: params.tipo ?? '' })
  }
  if (partes.length <= 2 && temCadastro(partes[0])) {
    if (metodo === 'GET' && partes.length === 1) return listarCadastro(p.b, p.s, partes[0], p.query)
    if (metodo === 'POST' && partes.length === 1) return gravarCadastro(p.b, p.s, partes[0], p.corpo)
    if (metodo === 'PATCH' && partes.length === 2) return gravarCadastro(p.b, p.s, partes[0], p.corpo, partes[1])
  }
  throw new ClinicaError('Página não encontrada.', 404, 'NAO_ENCONTRADO')
}
