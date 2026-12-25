// Regras da Clínica sem banco nem tela: usadas no servidor, no navegador e nos testes.

export type StatusAgenda = 'agendado' | 'confirmado' | 'chegou' | 'em_atendimento' | 'concluido' | 'faltou' | 'cancelado'
export const STATUS_AGENDA: Record<StatusAgenda, string> = {
  agendado: 'Agendado', confirmado: 'Confirmado', chegou: 'Chegou', em_atendimento: 'Em atendimento', concluido: 'Concluído', faltou: 'Faltou', cancelado: 'Cancelado',
}
/** Para onde cada situação pode ir pela agenda ("em atendimento" e "concluído" vêm do atendimento). */
export const PROXIMOS: Record<StatusAgenda, StatusAgenda[]> = {
  agendado: ['confirmado', 'chegou', 'faltou', 'cancelado'],
  confirmado: ['chegou', 'faltou', 'cancelado', 'agendado'],
  chegou: ['confirmado', 'faltou', 'cancelado'],
  em_atendimento: [], concluido: [],
  faltou: ['agendado'], cancelado: ['agendado'],
}
export const podeMudarStatus = (de: StatusAgenda, para: StatusAgenda) => PROXIMOS[de]?.includes(para) ?? false

export type Papel = 'recepcao' | 'profissional' | 'gestor'
export const PAPEIS: Record<Papel, string> = { recepcao: 'Recepção', profissional: 'Profissional de saúde', gestor: 'Gestor' }

export const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
export function cpfValido(v: string) {
  const d = digitos(v)
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r }
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10])
}
/** Telefone brasileiro com DDI (55), só dígitos; número de fora vem com "+". Nulo quando não dá para entender. */
export function telefone(v: unknown): string | null {
  const s = String(v ?? '').trim(), d = digitos(s)
  if (!d) return null
  if (s.startsWith('+')) return d.length >= 10 && d.length <= 15 ? d : null
  if (d.length === 10 || d.length === 11) return '55' + d
  return (d.length === 12 || d.length === 13) && d.startsWith('55') ? d : null
}
export const mostrarTelefone = (v?: string | null) => {
  if (!v) return ''
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(v)
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : '+' + v
}
export const mostrarCpf = (v?: string | null) => (v ? v.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : '')
export const reais = (v: unknown) => Number(v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const centavos = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100

export function idade(nascimento: string | null | undefined, hoje: string) {
  if (!nascimento) return ''
  const [a, m, d] = nascimento.split('-').map(Number), [ha, hm, hd] = hoje.split('-').map(Number)
  let meses = (ha - a) * 12 + hm - m
  if (hd < d) meses--
  if (meses < 0) return ''
  if (meses < 24) return meses === 1 ? '1 mês' : `${meses} meses`
  return `${Math.floor(meses / 12)} anos`
}

// ---------- Datas no fuso da unidade ----------
const partes = (quando: Date, fuso: string) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  .formatToParts(quando).map(p => [p.type, p.value])) as Record<string, string>
export const diaLocal = (quando: Date | string, fuso: string) => { const p = partes(new Date(quando), fuso); return `${p.year}-${p.month}-${p.day}` }
export const horaLocal = (quando: Date | string, fuso: string) => { const p = partes(new Date(quando), fuso); return `${p.hour}:${p.minute}` }
/** O instante de um dia e hora no fuso (ex.: 2026-12-28, 09:00, America/Sao_Paulo). */
export function instante(dia: string, hora: string, fuso: string): Date {
  const alvo = Date.parse(`${dia}T${hora.slice(0, 5)}:00Z`)
  let t = alvo
  for (let i = 0; i < 2; i++) { const p = partes(new Date(t), fuso); t += alvo - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) }
  return new Date(t)
}
export const somarDias = (dia: string, n: number) => new Date(Date.parse(dia + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10)
export const diaDaSemana = (dia: string) => new Date(dia + 'T12:00:00Z').getUTCDay()

export type Horario = { dia_semana: number; inicio: string; fim: string; vale_de?: string | null; vale_ate?: string | null }
export type Intervalo = { inicio: string | Date; fim: string | Date }
const valeNoDia = (h: Horario, dia: string) => h.dia_semana === diaDaSemana(dia) && (!h.vale_de || h.vale_de <= dia) && (!h.vale_ate || h.vale_ate >= dia)

/** Os horários livres de um dia, para uma duração: dentro da grade, sem cruzar agendamento ou bloqueio. */
export function horariosLivres(o: { dia: string; fuso: string; duracao: number; horarios: Horario[]; ocupados: Intervalo[]; aPartirDe?: Date }): string[] {
  const ocupados = o.ocupados.map(i => [new Date(i.inicio).getTime(), new Date(i.fim).getTime()] as const)
  const livres = new Set<number>()
  for (const h of o.horarios.filter(x => valeNoDia(x, o.dia))) {
    const fim = instante(o.dia, h.fim, o.fuso).getTime(), passo = o.duracao * 60_000
    for (let t = instante(o.dia, h.inicio, o.fuso).getTime(); t + passo <= fim;) {
      const cruza = ocupados.find(([i, f]) => i < t + passo && f > t)
      if (cruza) { t = cruza[1]; continue }
      if (!o.aPartirDe || t >= o.aPartirDe.getTime()) livres.add(t)
      t += passo
    }
  }
  return [...livres].sort((a, b) => a - b).map(t => new Date(t).toISOString())
}
export function dentroDaGrade(o: { inicio: Date; fim: Date; fuso: string; horarios: Horario[] }) {
  const dia = diaLocal(o.inicio, o.fuso)
  return o.horarios.some(h => valeNoDia(h, dia) && instante(dia, h.inicio, o.fuso) <= o.inicio && instante(dia, h.fim, o.fuso) >= o.fim)
}

// ---------- Fichas ----------
export type CampoFicha = { chave: string; rotulo: string; tipo: 'texto' | 'texto_longo' | 'numero' | 'data' | 'sim_nao' | 'opcao' | 'opcoes'; opcoes?: string[]; obrigatorio?: boolean }
export const TIPOS_FICHA: Record<CampoFicha['tipo'], string> = { texto: 'Texto curto', texto_longo: 'Texto longo', numero: 'Número', data: 'Data', sim_nao: 'Sim ou não', opcao: 'Uma opção', opcoes: 'Várias opções' }
/** Confere e limpa os campos de um modelo de ficha; devolve o problema em português ou os campos. */
export function conferirCampos(v: unknown): { erro: string } | { campos: CampoFicha[] } {
  if (!Array.isArray(v) || !v.length) return { erro: 'A ficha precisa de pelo menos um campo.' }
  if (v.length > 100) return { erro: 'A ficha aceita até 100 campos.' }
  const campos: CampoFicha[] = [], chaves = new Set<string>()
  for (const [i, c] of v.entries()) {
    const rotulo = typeof c?.rotulo === 'string' ? c.rotulo.trim().slice(0, 200) : ''
    if (!rotulo) return { erro: `Dê um nome ao campo ${i + 1}.` }
    if (!Object.hasOwn(TIPOS_FICHA, c.tipo)) return { erro: `Escolha o tipo do campo "${rotulo}".` }
    const opcoes = Array.isArray(c.opcoes) ? [...new Set(c.opcoes.map((x: unknown) => String(x).trim().slice(0, 120)).filter(Boolean))] as string[] : []
    if ((c.tipo === 'opcao' || c.tipo === 'opcoes') && opcoes.length < 2) return { erro: `O campo "${rotulo}" precisa de pelo menos duas opções.` }
    const chave = typeof c.chave === 'string' && /^c\d{1,4}$/.test(c.chave) && !chaves.has(c.chave) ? c.chave : [...Array(1000).keys()].map(n => `c${n + 1}`).find(k => !chaves.has(k) && !v.some(x => x?.chave === k))!
    chaves.add(chave)
    campos.push({ chave, rotulo, tipo: c.tipo, ...(opcoes.length ? { opcoes } : {}), ...(c.obrigatorio === true ? { obrigatorio: true } : {}) })
  }
  return { campos }
}
export type Resposta = string | number | boolean | string[]
export function conferirRespostas(campos: CampoFicha[], v: unknown, completa: boolean): { erro: string } | { respostas: Record<string, Resposta> } {
  const e = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>, out: Record<string, Resposta> = {}
  for (const c of campos) {
    const x = e[c.chave]
    const vazio = x === undefined || x === null || x === '' || (Array.isArray(x) && !x.length)
    if (vazio) { if (completa && c.obrigatorio) return { erro: `Preencha "${c.rotulo}".` }; continue }
    if (c.tipo === 'numero') { const n = Number(x); if (!Number.isFinite(n)) return { erro: `"${c.rotulo}" precisa ser um número.` }; out[c.chave] = n }
    else if (c.tipo === 'sim_nao') { if (typeof x !== 'boolean') return { erro: `Responda sim ou não em "${c.rotulo}".` }; out[c.chave] = x }
    else if (c.tipo === 'opcao') { if (!c.opcoes?.includes(String(x))) return { erro: `Opção inválida em "${c.rotulo}".` }; out[c.chave] = String(x) }
    else if (c.tipo === 'opcoes') { if (!Array.isArray(x) || x.some(o => !c.opcoes?.includes(String(o)))) return { erro: `Opção inválida em "${c.rotulo}".` }; out[c.chave] = x.map(String) }
    else if (c.tipo === 'data') { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x))) return { erro: `Data inválida em "${c.rotulo}".` }; out[c.chave] = String(x) }
    else out[c.chave] = String(x).slice(0, c.tipo === 'texto' ? 500 : 20000)
  }
  return { respostas: out }
}

export const TIPOS_DOCUMENTO: Record<string, string> = { atestado: 'Atestado', declaracao: 'Declaração', pedido_exame: 'Pedido de exame', encaminhamento: 'Encaminhamento', laudo: 'Laudo', termo: 'Termo', orientacao: 'Orientações' }
/** Troca {{paciente}}, {{cpf}}, {{data}}… no modelo do documento. */
export const preencherModelo = (texto: string, vars: Record<string, string>) => texto.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k) => (Object.hasOwn(vars, k) ? vars[k] : m))

// ---------- Importação de pacientes ----------
/** Lê um CSV (vírgula, ponto e vírgula ou tabulação; campos entre aspas) em linhas de colunas. */
export function lerCsv(texto: string): string[][] {
  const t = texto.replace(/^\uFEFF/, ''), linha1 = t.split(/\r?\n/, 1)[0]
  const sep = [';', '\t', ','].map(s => [s, linha1.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const linhas: string[][] = []
  let atual: string[] = [], campo = '', aspas = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (aspas) { if (c === '"') { if (t[i + 1] === '"') { campo += '"'; i++ } else aspas = false } else campo += c }
    else if (c === '"' && !campo) aspas = true
    else if (c === sep) { atual.push(campo); campo = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; atual.push(campo); linhas.push(atual); atual = []; campo = '' }
    else campo += c
  }
  if (campo || atual.length) { atual.push(campo); linhas.push(atual) }
  return linhas.map(l => l.map(x => x.trim())).filter(l => l.some(Boolean))
}
const NOMES_COLUNA: Record<string, string[]> = {
  nome: ['nome', 'paciente', 'nome completo', 'nome do paciente'], nascimento: ['nascimento', 'data de nascimento', 'data nascimento', 'dt nascimento'], cpf: ['cpf'], rg: ['rg'],
  telefone: ['telefone', 'celular', 'telefone celular', 'whatsapp', 'fone'], telefone2: ['telefone 2', 'telefone residencial', 'telefone fixo'], email: ['email', 'e-mail'], sexo: ['sexo'],
  nome_mae: ['nome da mae', 'mae'], cep: ['cep'], logradouro: ['endereco', 'logradouro', 'rua'], numero_endereco: ['numero', 'n'], bairro: ['bairro'], cidade: ['cidade', 'municipio'], uf: ['uf', 'estado'], profissao: ['profissao'], observacoes: ['observacoes', 'observacao', 'obs'],
}
const simples = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_.]+/g, ' ').trim()
export const acharColunas = (cabecalho: string[]) => {
  const out: Record<string, number> = {}
  for (const [campo, nomes] of Object.entries(NOMES_COLUNA)) { const i = cabecalho.findIndex(c => nomes.includes(simples(c))); if (i >= 0) out[campo] = i }
  return out
}
/** 31/12/1990 ou 1990-12-31 → 1990-12-31; nulo se não existe no calendário. */
export function dataDaPlanilha(v: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v.trim()), iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v.trim().slice(0, 10)
  return dataValida(iso) ? iso : null
}
export const dataValida = (v: string) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false; const d = new Date(v + 'T12:00:00Z'); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v }
