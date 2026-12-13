// Cria a empresa de demonstração "Climatiza Brasil" (climatização/HVAC em São Paulo) pela API v1 do ERP e do CRM.
// Tudo passa pelas regras do próprio ERP (parcelas, estoque, saldos, histórico); nada é gravado direto no banco.
//
//   ERP_SEED_CHAVE=otto_sk_… ERP_SEED_BASE=https://… node scripts/seed-empresa-climatizacao.mjs <etapa> [--estado=arquivo.json]
//
// Etapas, nesta ordem: cadastros, compras, vendas, contratos, despesas, operacao, conciliacao, crm (ou "tudo").
// É determinístico (mesma semente, mesmos dados) e retomável: o arquivo de estado guarda os ids já criados e cada
// escrita leva uma Idempotency-Key fixa, então rodar de novo não duplica.
// Os dados são fictícios: CNPJs gerados (só os dígitos verificadores são válidos), e-mails no domínio reservado
// .example e telefones fixos, para nenhuma mensagem sair para alguém de verdade.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'

const CHAVE = process.env.ERP_SEED_CHAVE ?? ''
const BASE = (process.env.ERP_SEED_BASE ?? '').replace(/\/+$/, '')
const args = process.argv.slice(2)
const ETAPA = args.find(a => !a.startsWith('--')) ?? ''
const ESTADO = args.find(a => a.startsWith('--estado='))?.slice(9) ?? 'seed-climatizacao.json'
if (!/^otto_sk_[0-9a-f]{40}$/.test(CHAVE) || !/^https?:\/\//.test(BASE)) {
  console.error('Defina ERP_SEED_CHAVE (chave com erp:escrita e crm:escrita) e ERP_SEED_BASE (endereço do app).'); process.exit(1)
}

export const HOJE = '2026-12-13'
export const INICIO = '2026-01-01'

// ------------------------------------------------------------------ utilidades

const estado = existsSync(ESTADO) ? JSON.parse(readFileSync(ESTADO, 'utf8')) : { ids: {}, feitos: {} }
const salvar = () => writeFileSync(ESTADO, JSON.stringify(estado, null, 1))

function rng(semente) { let s = semente >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const r = rng(20261213)
const inteiro = (a, b) => a + Math.floor(r() * (b - a + 1))
const escolher = lista => lista[Math.floor(r() * lista.length)]
const chance = p => r() < p
const dinheiro = v => Math.round(v * 100) / 100

function cnpj(base8, filial = '0001') {
  const n = (base8 + filial).split('').map(Number)
  const dv = pesos => { const s = pesos.reduce((acc, p, i) => acc + p * n[i], 0) % 11; return s < 2 ? 0 : 11 - s }
  n.push(dv([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])); n.push(dv([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]))
  return n.join('')
}
const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '')

export const data = (a, m, d) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
export function somarDias(iso, dias) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10) }
const diasNoMes = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate()
function diaUtil(iso) { const d = new Date(iso + 'T12:00:00Z'); const w = d.getUTCDay(); return w === 0 ? somarDias(iso, 1) : w === 6 ? somarDias(iso, 2) : iso }

let ultimos = []
async function api(metodo, caminho, corpo, idem) {
  // A chave aceita 120 pedidos por minuto: ficamos abaixo disso.
  const agora = Date.now(); ultimos = ultimos.filter(t => agora - t < 60_000)
  if (ultimos.length >= 110) await new Promise(ok => setTimeout(ok, 60_000 - (agora - ultimos[0]) + 50))
  ultimos.push(Date.now())
  const headers = { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }
  // A chave leva o resumo do corpo: o mesmo pedido repetido não grava duas vezes; um pedido corrigido não conflita.
  if (idem) headers['idempotency-key'] = `seed-clima-${process.env.ERP_SEED_GERACAO ?? "g1"}-${idem}-${createHash('sha1').update(JSON.stringify(corpo ?? null)).digest('hex').slice(0, 10)}`.slice(0, 200)
  for (let tentativa = 1; ; tentativa++) {
    let resposta
    try { resposta = await fetch(`${BASE}${caminho}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) }) }
    catch (e) { if (tentativa < 4) { await new Promise(ok => setTimeout(ok, 2000 * tentativa)); continue } throw e }
    const texto = await resposta.text(); let json; try { json = JSON.parse(texto) } catch { json = { texto: texto.slice(0, 300) } }
    if ((resposta.status === 429 || resposta.status >= 500) && tentativa < 5) { await new Promise(ok => setTimeout(ok, 5000 * tentativa)); continue }
    if (resposta.status >= 400) { const e = new Error(`${metodo} ${caminho} → ${resposta.status}: ${JSON.stringify(json).slice(0, 700)}`); e.status = resposta.status; e.corpo = json; throw e }
    return json
  }
}
export const erp = (m, c, corpo, idem) => api(m, `/api/erp/v1${c}`, corpo, idem)
export const crm = (m, c, corpo, idem) => api(m, `/api/crm/v1${c}`, corpo, idem)
const idDe = j => String(j?.record?.id ?? j?.id ?? j?.registro_id ?? j?.data?.id ?? '')

/** Cria uma vez: guarda o id no estado com o nome dado. */
async function uma(nome, criar) {
  if (estado.ids[nome]) return estado.ids[nome]
  const id = idDe(await criar())
  if (!id) throw new Error(`Sem id ao criar ${nome}`)
  estado.ids[nome] = id; salvar(); return id
}
/** Faz uma vez: marca no estado que o passo terminou. */
async function passo(nome, fazer) {
  if (estado.feitos[nome]) return estado.feitos[nome]
  const resultado = (await fazer()) ?? true
  estado.feitos[nome] = resultado; salvar(); return resultado
}
const ids = prefixo => Object.entries(estado.ids).filter(([k]) => k.startsWith(prefixo)).map(([k, v]) => [k.slice(prefixo.length), v])

// ------------------------------------------------------------------ dados da empresa

export const EMPRESA = {
  razao_social: 'Climatiza Brasil Engenharia Térmica Ltda', nome_fantasia: 'Climatiza Brasil', inscricao_municipal: '71234567',
  endereco_logradouro: 'Rua Guaipá', endereco_numero: '1180', endereco_bairro: 'Vila Leopoldina', endereco_codigo_municipio: '3550308',
  endereco_municipio: 'São Paulo', endereco_uf: 'SP', endereco_cep: '05089000', inscricao_estadual: '127845390114',
}

export const CATEGORIAS = [
  // [chave, nome, tipo, grupo da DRE]
  ['equip', 'Venda de equipamentos e peças', 'receita', 'Receita bruta'],
  ['instal', 'Instalações', 'receita', 'Receita bruta'],
  ['pmoc', 'Contratos de manutenção (PMOC)', 'receita', 'Receita bruta'],
  ['corret', 'Serviços corretivos e visitas', 'receita', 'Receita bruta'],
  ['proj', 'Projetos e laudos', 'receita', 'Receita bruta'],
  ['das', 'Simples Nacional (DAS)', 'despesa', 'Deduções da receita'],
  ['cmv', 'Compra de equipamentos e peças', 'despesa', 'Custos (CMV/CSP)'],
  ['gas', 'Gás refrigerante e insumos', 'despesa', 'Custos (CMV/CSP)'],
  ['terc', 'Serviços terceirizados (altura e içamento)', 'despesa', 'Custos (CMV/CSP)'],
  ['salarios', 'Salários e encargos', 'despesa', 'Despesas com pessoal'],
  ['beneficios', 'Vale-transporte e vale-refeição', 'despesa', 'Despesas com pessoal'],
  ['prolabore', 'Pró-labore', 'despesa', 'Despesas com pessoal'],
  ['aluguel', 'Aluguel do galpão', 'despesa', 'Despesas administrativas'],
  ['energia', 'Energia elétrica', 'despesa', 'Despesas administrativas'],
  ['telecom', 'Internet e telefonia', 'despesa', 'Despesas administrativas'],
  ['contab', 'Contabilidade', 'despesa', 'Despesas administrativas'],
  ['software', 'Software e rastreamento da frota', 'despesa', 'Despesas administrativas'],
  ['seguros', 'Seguros', 'despesa', 'Despesas administrativas'],
  ['combustivel', 'Combustível', 'despesa', 'Despesas administrativas'],
  ['frota', 'Manutenção da frota', 'despesa', 'Despesas administrativas'],
  ['ferramentas', 'Ferramentas, EPI e uniformes', 'despesa', 'Despesas administrativas'],
  ['marketing', 'Marketing e anúncios', 'despesa', 'Despesas comerciais'],
  ['comissoes', 'Comissões de vendas', 'despesa', 'Despesas comerciais'],
  ['juros', 'Juros e tarifas bancárias', 'despesa', 'Resultado financeiro'],
]

// [chave, nome, sku, preço, custo, unidade, ncm, estoque mínimo, compra típica]
export const PRODUTOS = [
  ['split9', 'Split hi-wall inverter 9.000 BTU/h 220 V', 'SPL-INV-09', 2390, 1650, 'UN', '84151011', 4, 8],
  ['split12', 'Split hi-wall inverter 12.000 BTU/h 220 V', 'SPL-INV-12', 2790, 1950, 'UN', '84151011', 6, 12],
  ['split18', 'Split hi-wall inverter 18.000 BTU/h 220 V', 'SPL-INV-18', 4190, 2950, 'UN', '84151011', 4, 8],
  ['split24', 'Split hi-wall inverter 24.000 BTU/h 220 V', 'SPL-INV-24', 5290, 3750, 'UN', '84151011', 3, 6],
  ['split30', 'Split hi-wall inverter 30.000 BTU/h 220 V', 'SPL-INV-30', 7490, 5300, 'UN', '84151019', 1, 3],
  ['cassete36', 'Cassete 4 vias inverter 36.000 BTU/h', 'CAS-INV-36', 11900, 8400, 'UN', '84151019', 1, 3],
  ['cassete48', 'Cassete 4 vias inverter 48.000 BTU/h', 'CAS-INV-48', 14900, 10600, 'UN', '84151019', 1, 2],
  ['pisoteto36', 'Piso-teto inverter 36.000 BTU/h', 'PT-INV-36', 10400, 7300, 'UN', '84151019', 1, 2],
  ['pisoteto60', 'Piso-teto inverter 60.000 BTU/h trifásico', 'PT-INV-60', 16900, 12100, 'UN', '84151019', 0, 1],
  ['cortina', 'Cortina de ar 120 cm', 'CRT-120', 1290, 820, 'UN', '84145990', 1, 3],
  ['split12velho', 'Split convencional 12.000 BTU/h (linha descontinuada)', 'SPL-CNV-12', 1990, 1500, 'UN', '84151011', 0, 0],
  ['comp12', 'Compressor rotativo 12.000 BTU/h R-410A', 'CMP-ROT-12', 1180, 720, 'UN', '84143011', 2, 4],
  ['comp36', 'Compressor scroll 36.000 BTU/h R-410A', 'CMP-SCR-36', 3950, 2600, 'UN', '84143019', 1, 2],
  ['cap355', 'Capacitor duplo 35+5 µF 440 V', 'CAP-35-5', 89, 32, 'PC', '85322990', 15, 40],
  ['cap45', 'Capacitor de partida 45 µF 440 V', 'CAP-45', 79, 28, 'PC', '85322990', 10, 30],
  ['placa', 'Placa eletrônica universal para evaporadora', 'PLC-UNIV', 590, 330, 'PC', '84159090', 4, 8],
  ['motorcond', 'Motor do ventilador da condensadora', 'MTR-COND', 480, 270, 'PC', '84159090', 3, 6],
  ['motorevap', 'Motor do ventilador da evaporadora', 'MTR-EVAP', 390, 210, 'PC', '84159090', 3, 6],
  ['controle', 'Controle remoto universal para split', 'CTR-UNIV', 89, 35, 'PC', '85437099', 10, 30],
  ['sensor', 'Sensor de temperatura (termistor)', 'SNS-TERM', 59, 18, 'PC', '90251990', 10, 30],
  ['r410', 'Gás refrigerante R-410A', 'GAS-R410A', 120, 58, 'KG', '38247800', 20, 45],
  ['r32', 'Gás refrigerante R-32', 'GAS-R32', 110, 52, 'KG', '29033990', 15, 30],
  ['cobre14', 'Tubo de cobre flexível 1/4"', 'COB-1-4', 38, 22, 'M', '74111010', 60, 150],
  ['cobre38', 'Tubo de cobre flexível 3/8"', 'COB-3-8', 54, 31, 'M', '74111010', 45, 120],
  ['cobre12', 'Tubo de cobre flexível 1/2"', 'COB-1-2', 72, 42, 'M', '74111010', 30, 90],
  ['cobre58', 'Tubo de cobre flexível 5/8"', 'COB-5-8', 96, 57, 'M', '74111010', 15, 45],
  ['isol', 'Isolamento térmico elastomérico', 'ISO-ELAST', 12, 5, 'M', '40169990', 100, 300],
  ['suporte', 'Suporte para condensadora 500 mm (par)', 'SUP-500', 95, 42, 'KIT', '73269090', 10, 25],
  ['bomba', 'Bomba de dreno compacta', 'BMB-DRENO', 420, 240, 'UN', '84137090', 3, 6],
  ['dreno', 'Mangueira de dreno cristal', 'MNG-DRENO', 6, 2.2, 'M', '39173290', 80, 200],
  ['cabo', 'Cabo PP 4 x 2,5 mm²', 'CAB-PP-4X25', 14, 7, 'M', '85444900', 80, 200],
  ['disjuntor', 'Disjuntor bipolar 20 A', 'DSJ-2P-20', 65, 28, 'UN', '85362000', 8, 20],
  ['filtro', 'Filtro de ar lavável para split', 'FLT-LAV', 79, 30, 'PC', '84213920', 10, 30],
  ['fita', 'Fita PVC para acabamento', 'FTA-PVC', 18, 6, 'Unidade', '39191010', 20, 60],
  ['limpador', 'Limpador de serpentina alcalino', 'LMP-SERP', 48, 19, 'L', '34022000', 10, 30],
]

// [chave, nome, código, preço, custo, código nacional, categoria, centro de custo]
export const SERVICOS = [
  ['pmoc', 'Manutenção preventiva PMOC (por equipamento/mês)', 'SRV-PMOC', 85, 32, '140101', 'pmoc', 'Manutenção (PMOC)'],
  ['visita', 'Visita técnica e diagnóstico', 'SRV-VISITA', 250, 90, '140101', 'corret', 'Atendimento corretivo'],
  ['hora', 'Hora técnica de manutenção corretiva', 'SRV-HORA', 180, 70, '140101', 'corret', 'Atendimento corretivo'],
  ['higien', 'Higienização completa de split', 'SRV-HIGIEN', 280, 95, '140101', 'corret', 'Atendimento corretivo'],
  ['inst12', 'Instalação de split até 12.000 BTU/h', 'SRV-INST-12', 750, 260, '140601', 'instal', 'Instalações'],
  ['inst30', 'Instalação de split de 18.000 a 30.000 BTU/h', 'SRV-INST-30', 1100, 380, '140601', 'instal', 'Instalações'],
  ['instcas', 'Instalação de cassete ou piso-teto', 'SRV-INST-CAS', 1900, 650, '140601', 'instal', 'Instalações'],
  ['carga', 'Carga de gás refrigerante (mão de obra)', 'SRV-CARGA', 220, 70, '140101', 'corret', 'Atendimento corretivo'],
  ['laudo', 'Elaboração de PMOC e laudo técnico com ART', 'SRV-LAUDO', 1800, 450, '070301', 'proj', 'Manutenção (PMOC)'],
  ['projeto', 'Projeto de climatização', 'SRV-PROJETO', 4500, 1300, '070301', 'proj', 'Instalações'],
]

const SEGMENTOS = [
  ['Condomínios comerciais', ['Condomínio Edifício', 'Centro Empresarial', 'Torre Corporativa'], ['Paulista Office', 'Faria Lima Prime', 'Berrini Plaza', 'Vila Olímpia Trade', 'Pinheiros Hub', 'Lapa Business']],
  ['Clínicas e laboratórios', ['Clínica', 'Laboratório', 'Centro Médico'], ['Vitalis', 'Santa Luzia', 'Bem Viver', 'Odonto Prime', 'Dermacare', 'Imagem Paulista']],
  ['Restaurantes', ['Restaurante', 'Cantina', 'Bistrô'], ['Sabor da Vila', 'Dona Benta', 'Trattoria Giardino', 'Brasa Viva', 'Mar Aberto', 'Empório Lapa']],
  ['Escolas', ['Colégio', 'Escola', 'Centro Educacional'], ['Novo Saber', 'Monteiro Lobato', 'Aprender Mais', 'Horizonte Kids', 'Bilíngue Alto da Lapa']],
  ['Varejo', ['Loja', 'Magazine', 'Supermercado'], ['Moda Leopoldina', 'Casa & Lar', 'Bom Preço Lapa', 'Eletro Zona Oeste', 'Ótica Visão Clara', 'Pet Center Amigo']],
  ['Academias', ['Academia', 'Studio'], ['Corpo em Forma', 'Força Total', 'Pilates Equilíbrio', 'CrossBox Oeste']],
  ['Escritórios', ['Escritório', 'Advocacia', 'Coworking'], ['Mendes & Associados', 'Contábil Excelência', 'Spaces Lapa', 'Arquitetura Traço', 'Seguros Aliança', 'Tech Valley Coworking']],
  ['Hotelaria', ['Hotel', 'Pousada'], ['Leopoldina Inn', 'Estação Lapa Hotel']],
  ['Tecnologia', ['Data center', 'Sala técnica'], ['NuvemSul', 'Rede Conecta']],
]
const RUAS = [['Rua Carlos Weber', 'Vila Leopoldina', '05303000'], ['Avenida Imperatriz Leopoldina', 'Vila Leopoldina', '05305000'], ['Rua Guaicurus', 'Lapa', '05033000'],
  ['Avenida Paulista', 'Bela Vista', '01310100'], ['Rua dos Pinheiros', 'Pinheiros', '05422000'], ['Avenida Brigadeiro Faria Lima', 'Itaim Bibi', '01452000'],
  ['Rua Clélia', 'Água Branca', '05042000'], ['Avenida Pompeia', 'Pompeia', '05023000'], ['Rua Cardeal Arcoverde', 'Pinheiros', '05408000'],
  ['Avenida Engenheiro Luís Carlos Berrini', 'Brooklin', '04571000'], ['Rua Tito', 'Vila Romana', '05051000'], ['Avenida Santa Marina', 'Água Branca', '05036000'],
  ['Rua Heitor Penteado', 'Sumarezinho', '05438000'], ['Avenida Rebouças', 'Pinheiros', '05402000'], ['Rua Fradique Coutinho', 'Pinheiros', '05416000']]

// Sempre a mesma lista: semente própria, independente de quantas vezes for chamada.
let cacheClientes
export function clientes() {
  if (cacheClientes) return cacheClientes
  const r = rng(20261213), inteiro = (a, b) => a + Math.floor(r() * (b - a + 1)), escolher = l => l[Math.floor(r() * l.length)], chance = x => r() < x
  const lista = []; let base = 41270000
  for (const [segmento, tipos, nomes] of SEGMENTOS) for (const nome of nomes) {
    const tipo = escolher(tipos), fantasia = `${tipo} ${nome}`, [rua, bairro, cep] = escolher(RUAS)
    base += inteiro(37, 911)
    lista.push({ chave: slug(fantasia), segmento, values: {
      tipo: 'PJ', documento: cnpj(String(base)), nome: `${fantasia} Ltda`, nome_fantasia: fantasia, papeis: 'cliente', categoria: segmento, status: 'ativo',
      email: `facilities@${slug(nome)}.example`, telefone: `11 3${inteiro(100, 999)}-${inteiro(1000, 9999)}`, contato_cobranca_emails: `financeiro@${slug(nome)}.example`,
      optante_simples: chance(0.55) ? 'sim' : 'nao', indicador_inscricao_estadual: 'nao_contribuinte',
      cep, logradouro: rua, numero: String(inteiro(10, 3200)), bairro, cidade: 'São Paulo', uf: 'SP', pais: 'Brasil',
      limite_credito: escolher([15000, 25000, 40000, 60000, 80000]) } })
  }
  return (cacheClientes = lista)
}

// [chave, razão social, categoria, e-mail]
export const FORNECEDORES = [
  ['polar', 'Polar Distribuidora de Climatização Ltda', 'Equipamentos de climatização'],
  ['nortefrio', 'Norte Frio Comércio de Peças para Refrigeração Ltda', 'Peças e componentes'],
  ['refrimais', 'RefriMais Atacado de Refrigeração Ltda', 'Equipamentos de climatização'],
  ['cobresul', 'Cobre Sul Metais e Tubos Ltda', 'Tubos e conexões'],
  ['gastec', 'GásTec Gases Refrigerantes Ltda', 'Gás refrigerante'],
  ['eletroparts', 'EletroParts Componentes Elétricos Ltda', 'Material elétrico'],
  ['imobiliaria', 'Leopoldina Administração de Imóveis Ltda', 'Aluguel'],
  ['contador', 'Prisma Contabilidade e Assessoria Ltda', 'Contabilidade'],
  ['autocenter', 'Auto Center Lapa Serviços Automotivos Ltda', 'Frota'],
  ['posto', 'Posto Avenida Leopoldina Ltda', 'Combustível'],
  ['seguradora', 'Segura Mais Corretora de Seguros Ltda', 'Seguros'],
  ['rastreio', 'Rota Certa Rastreamento Veicular Ltda', 'Software'],
  ['softwarecampo', 'FieldOne Sistemas para Serviços de Campo Ltda', 'Software'],
  ['energia', 'Energia Metropolitana Distribuidora S.A.', 'Energia'],
  ['telecom', 'Conecta Fibra Telecomunicações Ltda', 'Telecom'],
  ['banco', 'Banco Horizonte S.A.', 'Banco'],
  ['ferramentas', 'Ferramentas Pro Industrial Ltda', 'Ferramentas e EPI'],
  ['altura', 'Altura Locações de Plataformas Ltda', 'Serviços terceirizados'],
  ['marketing', 'Agência Brisa Marketing Digital Ltda', 'Marketing'],
  ['beneficios', 'Benefício Fácil Administradora de Cartões Ltda', 'Benefícios'],
  ['folha', 'Colaboradores Climatiza (folha de pagamento)', 'Folha de pagamento'],
  ['receita', 'Simples Nacional — guia DAS', 'Tributos'],
]

export const VENDEDORES = [['rafael', 'Rafael Moura'], ['juliana', 'Juliana Prates']]

// ------------------------------------------------------------------ etapa: cadastros

async function cadastros() {
  const atual = (await erp('GET', '/notas-servico/configuracao')).record ?? {}
  await passo('config-fiscal', async () => {
    const manter = ['cnpj', 'regime_tributario', 'serie_dps', 'aliquota_iss_padrao']
    const corpo = Object.fromEntries(manter.filter(k => atual[k] != null).map(k => [k, atual[k]]))
    await erp('PUT', '/notas-servico/configuracao', { ...corpo, ...EMPRESA, natureza_operacao_padrao: 'Venda de mercadoria', serie_nfe: 1, emitir_nota_ao_confirmar: false })
  })

  const grupos = Object.fromEntries(((await erp('GET', '/catalogos/categorias?estrutura=1')).grupos ?? []).map(g => [String(g.label).replace(/^\d+\.\s*/, ''), g.value]))
  for (const [chave, nome, tipo, grupo] of CATEGORIAS)
    await uma(`cat:${chave}`, () => erp('POST', '/categorias', { values: { nome, tipo, status: 'ativo', ...(grupos[grupo] ? { dre_grupo_id: String(grupos[grupo]) } : {}) } }, `cat-${chave}`))

  for (const [segmento] of SEGMENTOS)
    await uma(`catcad:${slug(segmento)}`, () => erp('POST', '/categorias-cadastro', { values: { nome: segmento, tipo: 'cliente', status: 'ativo' } }, `catcad-${slug(segmento)}`))

  const contas = [['principal', { tipo: 'banco', nome: 'Banco Horizonte — conta corrente', banco: '999', agencia: '0451', conta: '38291', digito: '7', saldo_inicial: 390000, data_saldo_inicial: '2025-12-31', padrao: 'sim', status: 'ativo' }],
    ['reserva', { tipo: 'banco', nome: 'Cooperativa de Crédito Vale Paulista — conta reserva', banco: '998', agencia: '0910', conta: '55210', digito: '3', saldo_inicial: 140000, data_saldo_inicial: '2025-12-31', padrao: 'nao', status: 'ativo' }],
    ['caixa', { tipo: 'caixa', nome: 'Caixa da oficina', saldo_inicial: 1200, data_saldo_inicial: '2025-12-31', padrao: 'nao', status: 'ativo' }]]
  for (const [chave, values] of contas) await uma(`conta:${chave}`, () => erp('POST', '/contas-financeiras', { values }, `conta-${chave}`))

  const formas = [['pix', 'Pix', 'pix'], ['boleto', 'Boleto bancário', 'boleto'], ['transf', 'Transferência (TED)', 'transferencia'], ['cartao', 'Cartão de crédito', 'cartao_credito']]
  for (const [chave, nome, tipo] of formas) await uma(`forma:${chave}`, () => erp('POST', '/formas-pagamento', { values: { nome, tipo, status: 'ativo' } }, `forma-${chave}`))

  for (const [chave, nome, codigo] of [['almox', 'Almoxarifado central', 'ALM'], ['veiculos', 'Estoque nos veículos técnicos', 'VEI']])
    await uma(`local:${chave}`, () => erp('POST', '/estoque/locais-estoque', { values: { nome, codigo, status: 'ativo' } }, `local-${chave}`))

  for (const [chave, nome] of VENDEDORES) await uma(`vend:${chave}`, () => erp('POST', '/vendedores', { values: { nome, tipo: 'PF', status: 'ativo' } }, `vend-${chave}`))

  let base = 52810000
  for (const [chave, nome, categoria] of FORNECEDORES) {
    base += 1733
    const [rua, bairro, cep] = RUAS[base % RUAS.length]
    await uma(`forn:${chave}`, () => erp('POST', '/fornecedores', { values: {
      tipo: 'PJ', documento: cnpj(String(base)), nome, nome_fantasia: nome.replace(/ (Ltda|S\.A\.)$/, ''), papeis: 'fornecedor', categoria, status: 'ativo',
      email: `contato@${slug(nome.split(' ').slice(0, 2).join(''))}.example`, telefone: `11 3${String(base).slice(-3)}-${String(base).slice(-4)}`,
      indicador_inscricao_estadual: 'nao_contribuinte', cep, logradouro: rua, numero: String(100 + (base % 900)), bairro, cidade: 'São Paulo', uf: 'SP', pais: 'Brasil' } }, `forn-${chave}`))
  }

  for (const c of clientes()) await uma(`cli:${c.chave}`, () => erp('POST', '/clientes', { values: c.values }, `cli-${c.chave}`))

  const centros = Object.fromEntries(((await erp('GET', '/vendas/catalogos')).costCenters ?? []).map(o => [o.nome ?? o.label, o.id ?? o.value]))
  for (const [chave, nome, sku, preco, custo, unidade, ncm, minimo] of PRODUTOS)
    await uma(`prod:${chave}`, () => erp('POST', '/produtos', { values: {
      nome, sku, preco, unidade_medida: unidade, categoria: chave.startsWith('split') || chave.startsWith('cas') || chave.startsWith('piso') || chave === 'cortina' ? 'Equipamentos' : 'Peças e insumos',
      status: chave === 'split12velho' ? 'ativo' : 'ativo', controla_estoque: 'sim', permite_estoque_negativo: 'nao', estoque_minimo: minimo, ponto_reposicao: minimo,
      ncm, origem: '0', tipo_produto: '00', cfop: '5102', csosn: '102', codigo_atividade_simples: '01', observacoes: `Custo de referência: R$ ${custo.toFixed(2).replace('.', ',')}` } }, `prod-${chave}`))

  const tiposServico = { pmoc: 'Manutenção preventiva', corret: 'Manutenção corretiva', instal: 'Instalação', proj: 'Projetos e laudos' }
  for (const [chave, nome] of Object.entries(tiposServico))
    await uma(`catserv:${chave}`, () => erp('POST', '/categorias-cadastro', { values: { nome, tipo: 'servico', status: 'ativo' } }, `catserv-${chave}`))
  for (const [chave, nome, codigo, preco, custo, nacional, categoria, centro] of SERVICOS)
    await uma(`serv:${chave}`, () => erp('POST', '/servicos', { values: {
      nome, codigo, tipo_servico: 'prestado', preco, custo, categoria_id: estado.ids[`catserv:${categoria}`], status: 'ativo', codigo_tributacao_nacional: nacional,
      ...(centros[centro] ? { centro_custo_id: String(centros[centro]) } : {}), descricao: nome } }, `serv-${chave}`))
  console.log(`cadastros: ${Object.keys(estado.ids).length} registros`)
}


// ------------------------------------------------------------------ etapa: histórico (jan–dez/2026)
// Mês a mês, em ordem de data: compras de reposição, vendas (instalações, obras, chamados, higienização, laudos),
// contratos de manutenção, despesas fixas, cartão de crédito e as baixas no dia em que o dinheiro entrou ou saiu.

const SAZONAL = [1.5, 1.4, 1.25, 0.9, 0.7, 0.6, 0.6, 0.7, 0.85, 1.0, 1.2, 1.3]
const FORNECEDOR_DO_PRODUTO = p => /^(split|cassete|pisoteto|cortina)/.test(p) ? 'polar' : /^(comp|placa|motor|cap|controle|sensor|filtro)/.test(p) ? 'nortefrio'
  : /^(r410|r32|limpador)$/.test(p) ? 'gastec' : /^(cobre|isol|dreno)/.test(p) ? 'cobresul' : 'eletroparts'
const MAUS_PAGADORES = ['restaurantebrasaviva', 'academiaforcatotal', 'magazinemodaleopoldina', 'restaurantetrattoriagiardino']
// [cliente, equipamentos, início, fim]
export function contratos() {
  const R = rng(3030), q = (a, b) => a + Math.floor(R() * (b - a + 1))
  const alvo = clientes().filter(c => /Condomínios|Clínicas|Escolas|Escritórios|Hotelaria|Tecnologia|Academias|Varejo/.test(c.segmento))
  return alvo.slice(0, 30).map((c, i) => {
    const grande = /Condomínios|Tecnologia|Hotelaria/.test(c.segmento)
    const inicio = i < 22 ? INICIO : data(2026, 2 + (i - 22), 1)
    const fim = i === 5 ? '2026-06-30' : i === 13 ? '2026-09-30' : null
    return { cliente: c.chave, equipamentos: grande ? q(30, 80) : q(8, 30), inicio, fim }
  })
}

async function historico() {
  const R = rng(4242), q = (a, b) => a + Math.floor(R() * (b - a + 1)), um = l => l[Math.floor(R() * l.length)], p = x => R() < x
  const I = k => { const v = estado.ids[k]; if (!v) throw new Error(`Falta ${k} no estado (rode cadastros).`); return Number(v) }
  const prod = Object.fromEntries(PRODUTOS.map(([k, , , preco, custo, , , minimo, lote]) => [k, { id: I(`prod:${k}`), preco, custo, minimo, lote }]))
  const serv = Object.fromEntries(SERVICOS.map(([k, , , preco]) => [k, { id: I(`serv:${k}`), preco }]))
  const todos = clientes().map(c => c.chave)
  const conta = I('conta:principal'), local = I('local:almox'), vendedores = [I('vend:rafael'), I('vend:juliana')]
  const forma = { pix: I('forma:pix'), boleto: I('forma:boleto'), transf: I('forma:transf') }
  estado.estoque ??= { compra: {}, venda: {} }
  const estoque = Object.fromEntries(Object.keys(prod).map(k => [k, 0]))
  const pendentes = [] // baixas futuras: { data, chave, lado, origem, indice, valor, forma }
  let receitaMes = {}

  const agenda = []
  const ev = (dataEv, chave, fazer) => agenda.push({ data: dataEv, chave, fazer })
  async function executar(ate) {
    agenda.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0)
    while (agenda.length && agenda[0].data <= ate) { const e = agenda.shift(); await passo(e.chave, e.fazer) }
  }

  // Quando cada parcela é paga: em dia na maioria; uns atrasam; poucos não pagam (mais entre os maus pagadores).
  function agendarBaixas(origem, lado, parcelas, cliente, metodo) {
    parcelas.forEach((pc, i) => {
      if (pc.data_vencimento >= HOJE) return
      const mau = MAUS_PAGADORES.includes(cliente)
      if (lado === 'receber' && (mau ? p(0.35) : p(0.012))) return
      const atraso = lado === 'receber' && p(mau ? 0.6 : 0.13) ? q(3, 35) : lado === 'receber' ? q(-2, 1) : q(-1, 0)
      const quando = diaUtil(somarDias(pc.data_vencimento, atraso))
      if (quando >= HOJE) return
      const chave = `baixa:${origem}:${i}`
      ev(quando, chave, async () => {
        const ids = estado.feitos[origem]?.parcelas
        if (!ids?.[i]) throw new Error(`Sem parcelas de ${origem}`)
        await erp('POST', `/parcelas/${lado}/${ids[i]}/baixar`, { values: { valor: pc.valor, conta_financeira_id: conta, data_pagamento: quando, metodo_pagamento_id: metodo } }, chave)
      })
    })
  }
  function parcelasDe(total, n, primeiro, intervalo = 30) {
    const base = dinheiro(total / n)
    return Array.from({ length: n }, (_, i) => ({ data_vencimento: somarDias(primeiro, i * intervalo), valor: i === n - 1 ? dinheiro(total - base * (n - 1)) : base }))
  }

  async function venda(chave, dia, cliente, itens, categoria, parcelas, metodo) {
    const total = dinheiro(itens.reduce((s, it) => s + it.quantidade * it.valor_unitario, 0))
    const ps = parcelas(total)
    const mes = dia.slice(0, 7); receitaMes[mes] = (receitaMes[mes] ?? 0) + total
    for (const it of itens) if (it.tipo === 'produto') estoque[it.chaveProduto] -= it.quantidade
    const temProduto = itens.some(it => it.tipo === 'produto'), vendedor = um(vendedores)
    // Nada é sorteado dentro das ações: numa retomada elas são puladas, e o plano dos meses seguintes tem de ser o mesmo.
    ev(dia, `venda:${chave}`, async () => {
      const criada = await erp('POST', '/vendas', { values: { cliente_id: I(`cli:${cliente}`), vendedor_id: vendedor, data_venda: dia, categoria_id: I(`cat:${categoria}`),
        conta_financeira_id: conta, local_estoque_id: local, itens: itens.map(({ chaveProduto, ...it }) => it), parcelas: ps } }, `venda-${chave}`)
      const id = criada.record.id
      const confirmar = extra => erp('POST', `/vendas/${id}/confirmar`, { values: { expectedVersion: Number(criada.record.versao ?? 1), ...extra } }, `confirma-${chave}`)
      // Obra acima do limite de crédito: o financeiro libera com motivo, como faria na tela.
      const confirmada = await confirmar().catch(e => e.corpo?.error?.code === 'CREDIT_LIMIT_EXCEEDED'
        ? confirmar({ liberarCreditoMotivo: 'Obra aprovada pela diretoria; cliente com histórico de pagamento em dia.' }) : Promise.reject(e))
      if (temProduto) { await erp('POST', `/vendas/${id}/atender`, {}); estado.estoque.venda[id] = dia }
      return { id, parcelas: confirmada.installments.map(x => x.id) }
    })
    agendarBaixas(`venda:${chave}`, 'receber', ps, cliente, metodo)
  }

  function compra(chave, dia, fornecedor, linhas) {
    const itens = linhas.map(([k, qtd]) => ({ produto_id: prod[k].id, quantidade: qtd, valor_unitario: prod[k].custo }))
    const total = dinheiro(itens.reduce((s, it) => s + it.quantidade * it.valor_unitario, 0))
    const ps = total > 20000 ? parcelasDe(total, 2, somarDias(dia, 28), 28) : parcelasDe(total, 1, somarDias(dia, 28))
    for (const [k, qtd] of linhas) estoque[k] += qtd
    const recebe = somarDias(dia, q(1, 3))
    ev(dia, `compra:${chave}`, async () => {
      const criada = await erp('POST', '/compras', { values: { fornecedor_id: I(`forn:${fornecedor}`), data_compra: dia, categoria_id: I(`cat:${/^(r410|r32|limpador|isol|dreno|fita)$/.test(linhas[0][0]) ? 'gas' : 'cmv'}`),
        conta_financeira_id: conta, local_estoque_id: local, itens, parcelas: ps } }, `compra-${chave}`)
      const id = criada.record.id
      const confirmada = await erp('POST', `/compras/${id}/confirmar`, { values: {} }, `confirma-compra-${chave}`)
      const lida = await erp('GET', `/compras/${id}`)
      await erp('POST', `/compras/${id}/receber`, { items: lida.items.map(it => ({ item_id: Number(it.id), quantidade: Number(it.quantidade) })), data: recebe }, `recebe-${chave}`)
      estado.estoque.compra[id] = recebe
      return { id, parcelas: confirmada.installments.map(x => x.id) }
    })
    agendarBaixas(`compra:${chave}`, 'pagar', ps, fornecedor, forma.boleto)
  }

  function despesa(chave, competencia, vencimento, fornecedor, categoria, descricao, valor, metodo = forma.boleto) {
    const ps = [{ data_vencimento: vencimento, valor: dinheiro(valor) }]
    ev(competencia, `titulo:${chave}`, async () => {
      const t = await erp('POST', '/titulos/pagar', { values: { fornecedor_id: I(`forn:${fornecedor}`), descricao, valor_total: dinheiro(valor), data_competencia: competencia, data_emissao: competencia,
        categoria_id: I(`cat:${categoria}`), conta_financeira_id: conta, parcelas: ps } }, `titulo-${chave}`)
      return { id: t.record.id, parcelas: t.installments.map(x => x.id) }
    })
    agendarBaixas(`titulo:${chave}`, 'pagar', ps, fornecedor, metodo)
  }

  // Contratos de manutenção (PMOC): criados no início; a cada mês o ERP gera a venda, que é confirmada aqui.
  const listaContratos = contratos()
  for (const c of listaContratos) ev(c.inicio, `contrato:${c.cliente}`, async () => {
    const r = await erp('POST', '/contratos', { values: { cliente_id: String(I(`cli:${c.cliente}`)), descricao: `Manutenção preventiva PMOC — ${c.equipamentos} equipamentos`,
      servico_id: String(I('serv:pmoc')), quantidade: c.equipamentos, valor_unitario: 85, data_inicio: c.inicio, ...(c.fim ? { data_fim: c.fim } : {}), periodicidade: 'mensal', dia_vencimento: 10 } }, `contrato-${c.cliente}`)
    return { id: r.record.id }
  })

  // Cartão de crédito da empresa (combustível e ferramentas).
  ev(INICIO, 'cartao', async () => {
    const r = await erp('POST', '/cartoes-corporativos', { nome: 'Cartão empresarial Horizonte', final: '4417', emissor_id: I('forn:banco'), dia_fechamento: 25, dia_vencimento: 5,
      limite: 35000, conta_financeira_id: conta, categoria_padrao_id: I('cat:combustivel'), ativo: true })
    return { id: r.id }
  })

  for (let m = 1; m <= 12; m++) {
    const f = SAZONAL[m - 1] * (m === 12 ? 12 / 31 : 1), ultimoDia = m === 12 ? 12 : diasNoMes(2026, m)
    const dia = () => { for (;;) { const d = data(2026, m, q(2, Math.min(ultimoDia, 28))), w = new Date(d + 'T12:00:00Z').getUTCDay(); if (w > 0 && w < 6) return d } }
    const vendasDoMes = []
    // Instalações com equipamento novo.
    for (let n = 0; n < Math.round(9 * f); n++) {
      const tam = um(['split9', 'split12', 'split12', 'split12', 'split18', 'split18', 'split24', 'split30']), qtd = um([1, 1, 1, 2, 2, 3, 4])
      const instal = /split(9|12)$/.test(tam) ? 'inst12' : 'inst30'
      vendasDoMes.push({ tipo: 'instalacao', categoria: 'equip', linhas: [[tam, qtd], ['cobre14', 4 * qtd], [tam === 'split9' || tam === 'split12' ? 'cobre38' : 'cobre12', 4 * qtd], ['isol', 8 * qtd], ['suporte', qtd], ['cabo', 6 * qtd], ['dreno', 3 * qtd], ...(p(0.4) ? [['disjuntor', 1]] : [])],
        servicos: [[instal, qtd]], prazo: qtd >= 3 ? 2 : 1, metodo: p(0.5) ? 'boleto' : 'pix' })
    }
    // Obras maiores: cassete ou piso-teto com projeto.
    for (let n = 0; n < (p(0.6 * SAZONAL[m - 1]) ? 2 : 1) * (m === 12 ? (p(0.5) ? 1 : 0) : 1); n++) {
      const eq = um(['cassete36', 'cassete48', 'pisoteto36', 'pisoteto60']), qtd = q(2, 5)
      vendasDoMes.push({ tipo: 'obra', categoria: 'equip', linhas: [[eq, qtd], ['cobre38', 10 * qtd], ['cobre58', 10 * qtd], ['isol', 20 * qtd], ['cabo', 12 * qtd], ['bomba', p(0.5) ? qtd : 0], ['disjuntor', qtd]].filter(l => l[1] > 0),
        servicos: [['instcas', qtd], ...(p(0.7) ? [['projeto', 1]] : [])], prazo: 3, metodo: 'boleto', grande: true })
    }
    // Chamados de manutenção corretiva.
    for (let n = 0; n < Math.round(18 * f); n++) {
      const defeito = um(['capacitor', 'capacitor', 'gas', 'gas', 'placa', 'motor', 'sensor', 'compressor', 'controle'])
      const linhas = { capacitor: [[um(['cap355', 'cap45']), 1]], gas: [[um(['r410', 'r410', 'r32']), q(1, 3)]], placa: [['placa', 1]], motor: [[um(['motorcond', 'motorevap']), 1]],
        sensor: [['sensor', q(1, 2)]], compressor: [[um(['comp12', 'comp12', 'comp36']), 1], ['r410', q(2, 4)]], controle: [['controle', 1]] }[defeito]
      vendasDoMes.push({ tipo: 'corretiva', categoria: 'corret', linhas, servicos: [['visita', 1], ['hora', q(1, 4)], ...(defeito === 'gas' || defeito === 'compressor' ? [['carga', 1]] : [])], prazo: 0, metodo: 'pix' })
    }
    // Higienização avulsa.
    for (let n = 0; n < Math.round(5 * f); n++) vendasDoMes.push({ tipo: 'higienizacao', categoria: 'corret', linhas: p(0.4) ? [['filtro', q(2, 6)]] : [], servicos: [['higien', q(2, 12)]], prazo: 1, metodo: 'pix' })
    // Laudos e PMOC novos.
    for (let n = 0; n < (m === 12 ? 1 : q(1, 3)); n++) vendasDoMes.push({ tipo: 'laudo', categoria: 'proj', linhas: [], servicos: [['laudo', 1]], prazo: 1, metodo: 'boleto' })

    // Compras do mês: o que as vendas vão consumir mais a reserva mínima, em lotes, um pedido por fornecedor.
    const consumo = {}
    for (const v of vendasDoMes) for (const [k, qtd] of v.linhas) consumo[k] = (consumo[k] ?? 0) + qtd
    const pedidos = {}
    for (const [k, info] of Object.entries(prod)) {
      if (k === 'split12velho') continue
      const reserva = m === 12 && ['split18', 'cap45', 'r32', 'cobre58', 'placa', 'filtro'].includes(k) ? 0 : info.minimo
      const falta = (consumo[k] ?? 0) + reserva - estoque[k]
      if (falta <= 0) continue
      const lote = Math.max(1, info.lote)
      const qtd = Math.ceil(falta / lote) * lote
      ;(pedidos[FORNECEDOR_DO_PRODUTO(k)] ??= []).push([k, qtd])
    }
    if (m === 1) (pedidos.refrimais ??= []).push(['split12velho', 4])
    for (const [fornecedor, linhas] of Object.entries(pedidos)) compra(`${m}-${fornecedor}`, data(2026, m, 1), fornecedor, linhas)

    vendasDoMes.forEach((v, n) => {
      const quando = dia(), cliente = um(todos)
      const itens = [...v.linhas.map(([k, qtd]) => ({ tipo: 'produto', item_id: prod[k].id, quantidade: qtd, valor_unitario: prod[k].preco, chaveProduto: k })),
        ...v.servicos.map(([k, qtd]) => ({ tipo: 'servico', item_id: serv[k].id, quantidade: qtd, valor_unitario: serv[k].preco }))]
      const prazos = total => v.prazo === 0 ? [{ data_vencimento: somarDias(quando, 7), valor: total }]
        : v.prazo === 1 ? [{ data_vencimento: somarDias(quando, 15), valor: total }]
        : parcelasDe(total, v.prazo, somarDias(quando, 30))
      venda(`${m}-${n}`, quando, cliente, itens, v.categoria, prazos, forma[v.metodo])
    })

    // Contratos: gera as vendas do mês e confirma.
    const primeiro = data(2026, m, 1)
    ev(primeiro, `contratos:${m}`, async () => {
      // A lista do que foi gerado fica guardada antes de confirmar: se algo falhar no meio, a retomada usa a mesma.
      const lista = await passo(`contratos-gerados:${m}`, async () => (await erp('POST', '/contratos/processar', { ate: primeiro })).generated ?? [])
      const geradas = []
      for (const g of lista) {
        // Cada confirmação fica guardada à parte: numa retomada, as já feitas não são repetidas.
        const parcelas = await passo(`confirma-contrato:${g.saleId}`, async () => {
          const lida = await erp('GET', `/vendas/${g.saleId}`)
          const versao = Number(lida.sale?.versao ?? lida.record?.versao ?? 1)
          const conf = extra => erp('POST', `/vendas/${g.saleId}/confirmar`, { values: { expectedVersion: versao, ...extra } }, `confirma-contrato-${g.saleId}`)
          const c = await conf().catch(e => e.corpo?.error?.code === 'CREDIT_LIMIT_EXCEEDED'
            ? conf({ liberarCreditoMotivo: 'Contrato de manutenção vigente; faturamento mensal liberado pelo financeiro.' }) : Promise.reject(e))
          return c.installments.map(x => ({ id: x.id, valor: x.valor }))
        })
        geradas.push({ venda: g.saleId, contrato: g.contractId, parcelas })
      }
      return { geradas }
    })
    for (const c of listaContratos) {
      if (c.inicio > primeiro || (c.fim && c.fim < primeiro)) continue
      const valor = dinheiro(c.equipamentos * 85), venc = data(2026, m, 10)
      receitaMes[primeiro.slice(0, 7)] = (receitaMes[primeiro.slice(0, 7)] ?? 0) + valor
      const mau = MAUS_PAGADORES.includes(c.cliente)
      if (venc >= HOJE || (mau ? p(0.3) : p(0.01))) continue
      const quando = diaUtil(somarDias(venc, p(0.1) ? q(3, 20) : q(-2, 1)))
      if (quando >= HOJE) continue
      ev(quando, `baixa-contrato:${m}:${c.cliente}`, async () => {
        const gerada = estado.feitos[`contratos:${m}`]?.geradas?.find(g => g.contrato === estado.feitos[`contrato:${c.cliente}`]?.id)
        if (!gerada) return 'sem venda gerada'
        for (const pc of gerada.parcelas) await erp('POST', `/parcelas/receber/${pc.id}/baixar`, { values: { valor: Number(pc.valor), conta_financeira_id: conta, data_pagamento: quando, metodo_pagamento_id: forma.boleto } }, `baixa-contrato-${pc.id}`)
      })
    }

    // Despesas fixas e variáveis do mês.
    const prox = (dd) => m === 12 ? data(2027, 1, dd) : data(2026, m + 1, dd)
    despesa(`salarios-${m}`, primeiro, diaUtil(prox(5)), 'folha', 'salarios', `Folha de pagamento — ${m}/2026 (14 colaboradores)`, 61800 + q(-1500, 2500))
    despesa(`prolabore-${m}`, primeiro, diaUtil(prox(5)), 'folha', 'prolabore', `Pró-labore dos sócios — ${m}/2026`, 20000)
    despesa(`beneficios-${m}`, primeiro, data(2026, m, 25), 'beneficios', 'beneficios', `Vale-transporte e vale-refeição — ${m}/2026`, 11200 + q(-400, 400))
    despesa(`aluguel-${m}`, primeiro, data(2026, m, 10), 'imobiliaria', 'aluguel', `Aluguel do galpão Vila Leopoldina — ${m}/2026`, 9800)
    despesa(`energia-${m}`, primeiro, data(2026, m, 15), 'energia', 'energia', `Energia elétrica — ${m}/2026`, 1450 + 900 * SAZONAL[m - 1] + q(-80, 80))
    despesa(`telecom-${m}`, primeiro, data(2026, m, 20), 'telecom', 'telecom', `Internet e linhas móveis — ${m}/2026`, 689.9)
    despesa(`contab-${m}`, primeiro, data(2026, m, 10), 'contador', 'contab', `Honorários contábeis — ${m}/2026`, 1950)
    despesa(`rastreio-${m}`, primeiro, data(2026, m, 5), 'rastreio', 'software', `Rastreamento de 6 veículos — ${m}/2026`, 534)
    despesa(`fieldone-${m}`, primeiro, data(2026, m, 5), 'softwarecampo', 'software', `Sistema de ordens de serviço em campo — ${m}/2026`, 649)
    despesa(`seguro-${m}`, primeiro, data(2026, m, 15), 'seguradora', 'seguros', `Seguro da frota e responsabilidade civil — ${m}/2026`, 1385)
    despesa(`marketing-${m}`, primeiro, data(2026, m, 25), 'marketing', 'marketing', `Gestão de anúncios e Google Meu Negócio — ${m}/2026`, 3500 + (SAZONAL[m - 1] > 1 ? 1500 : 0))
    despesa(`tarifas-${m}`, primeiro, data(2026, m, 28), 'banco', 'juros', `Tarifas bancárias e boletos — ${m}/2026`, 89 + q(40, 160))
    if (p(0.7)) despesa(`frota-${m}`, data(2026, m, q(3, 20)), data(2026, m, 28), 'autocenter', 'frota', `Revisão e manutenção de veículos — ${m}/2026`, q(900, 4800))
    if (vendasDoMes.some(v => v.grande)) despesa(`altura-${m}`, data(2026, m, q(5, 20)), data(2026, m, 28), 'altura', 'terc', `Locação de plataforma elevatória — ${m}/2026`, q(1800, 4200))
    if (m === 11) despesa('decimo1', data(2026, 11, 20), '2026-11-30', 'folha', 'salarios', '13º salário — 1ª parcela', 29800)
    if (m === 12) despesa('decimo2', data(2026, 12, 1), '2026-12-18', 'folha', 'salarios', '13º salário — 2ª parcela', 31500)

    // Cartão: combustível toda semana e ferramentas/EPI; a fatura fecha no dia 26 e vence no dia 5.
    for (let s = 0; s < (m === 12 ? 2 : 4); s++) {
      const d = data(2026, m, Math.min(ultimoDia, 3 + s * 7)), valor = dinheiro(1700 + R() * 900)
      ev(d, `cartao:${m}:comb${s}`, async () => (await erp('POST', '/cartoes-corporativos/lancamentos', { cartao_id: Number(estado.feitos.cartao.id), data: d, descricao: 'Posto Avenida Leopoldina — abastecimento da frota', valor, categoria_id: I('cat:combustivel') })).ids)
    }
    if (p(0.8)) { const d = data(2026, m, Math.min(ultimoDia, q(5, 22))), valor = q(380, 2400), descricao = um(['Ferramentas Pro — bomba de vácuo e manifold', 'EPI — cintos e talabartes NR-35', 'Ferramentas Pro — kit flangeador', 'Uniformes e botinas'])
      ev(d, `cartao:${m}:ferr`, async () => (await erp('POST', '/cartoes-corporativos/lancamentos', { cartao_id: Number(estado.feitos.cartao.id), data: d, descricao, valor, categoria_id: I('cat:ferramentas') })).ids) }
    if (m < 12) {
      const fecha = data(2026, m, 26), venc = prox(5)
      ev(fecha, `fatura:${m}`, async () => {
        const fat = await erp('POST', '/cartoes-corporativos/faturas', { cartao_id: Number(estado.feitos.cartao.id), competencia: data(2026, m, 1).slice(0, 7) })
        const titulo = await erp('GET', `/titulos/pagar/${fat.conta_pagar_id}`)
        const parcelas = (titulo.installments ?? titulo.parcelas ?? []).map(x => ({ id: x.id, valor: Number(x.valor) }))
        return { conta: fat.conta_pagar_id, parcelas }
      })
      if (venc < HOJE) ev(venc, `baixa-fatura:${m}`, async () => {
        for (const pc of estado.feitos[`fatura:${m}`].parcelas) await erp('POST', `/parcelas/pagar/${pc.id}/baixar`, { values: { valor: pc.valor, conta_financeira_id: conta, data_pagamento: venc, metodo_pagamento_id: forma.transf } }, `baixa-fatura-${pc.id}`)
      })
    }

    // Simples Nacional do mês anterior (cerca de 9,5% do faturado), vence no dia 20.
    const anterior = m === 1 ? 210000 : receitaMes[data(2026, m - 1, 1).slice(0, 7)] ?? 0
    despesa(`das-${m}`, primeiro, data(2026, m, 20), 'receita', 'das', `DAS — Simples Nacional da competência ${m === 1 ? '12/2025' : `${m - 1}/2026`}`, anterior * 0.095, forma.transf)

    await executar(m === 12 ? somarDias(HOJE, -1) : data(2026, m, diasNoMes(2026, m)))
    console.log(`histórico: ${m}/2026 pronto`)
  }
  await executar(somarDias(HOJE, -1))
  console.log('estoque final simulado:', Object.entries(estoque).filter(([, v]) => v !== 0).map(([k, v]) => `${k}=${v}`).join(' '))
}

// ------------------------------------------------------------------ etapa: operação do dia a dia (nov–dez)
// Ordens de serviço em andamento, orçamentos no funil, NFS-e simuladas, metas, orçamento anual, comissões,
// financiamento das vans e o extrato bancário das últimas semanas conciliado em parte.

async function operacao() {
  const R = rng(5151), q = (a, b) => a + Math.floor(R() * (b - a + 1)), um = l => l[Math.floor(R() * l.length)], p = x => R() < x
  const I = k => Number(estado.ids[k])
  const prod = Object.fromEntries(PRODUTOS.map(([k, nome, , preco]) => [k, { id: I(`prod:${k}`), nome, preco }]))
  const serv = Object.fromEntries(SERVICOS.map(([k, nome, , preco]) => [k, { id: I(`serv:${k}`), nome, preco }]))
  const todos = clientes().map(c => c.chave), conta = I('conta:principal'), local = I('local:almox')
  const dataUtil = (de, ate) => { for (;;) { const d = somarDias(de, q(0, Math.max(0, (Date.parse(ate) - Date.parse(de)) / 864e5))), w = new Date(d + 'T12:00:00Z').getUTCDay(); if (w > 0 && w < 6) return d } }

  // Ordens de serviço das últimas semanas: umas concluídas e faturadas, outras em execução, aprovadas ou aguardando orçamento.
  const EQUIP = [['Split hi-wall 12.000 BTU/h', 'Linha residencial'], ['Split hi-wall 24.000 BTU/h', 'Linha comercial'], ['Cassete 36.000 BTU/h', 'Linha comercial'], ['Piso-teto 60.000 BTU/h', 'Linha comercial'], ['Split hi-wall 9.000 BTU/h', 'Linha residencial']]
  const DEFEITOS = [['Não gela, só ventila', 'Capacitor do compressor estufado.', [['cap355', 1]], [['visita', 1], ['hora', 1]]],
    ['Pinga água dentro da sala', 'Dreno obstruído e bandeja com lodo; feita a limpeza.', [], [['visita', 1], ['higien', 1]]],
    ['Desarma o disjuntor', 'Compressor em curto; troca do compressor e nova carga de gás.', [['comp12', 1], ['r410', 3]], [['visita', 1], ['hora', 3], ['carga', 1]]],
    ['Baixo rendimento', 'Vazamento na conexão da condensadora; solda e carga de gás.', [['r410', 2]], [['visita', 1], ['hora', 2], ['carga', 1]]],
    ['Controle não responde', 'Placa receptora queimada.', [['placa', 1]], [['visita', 1], ['hora', 1]]],
    ['Barulho na condensadora', 'Rolamento do motor do ventilador gasto.', [['motorcond', 1]], [['visita', 1], ['hora', 2]]]]
  for (let n = 0; n < 24; n++) {
    const inicio = dataUtil('2026-11-03', '2026-12-11'), cliente = um(todos), [equip, linha] = um(EQUIP), [problema, diagnostico, pecas, servicos] = um(DEFEITOS)
    const alvo = inicio < '2026-11-28' ? um(['concluir', 'concluir', 'concluir', 'faturar', 'faturar']) : um(['rascunho', 'orcamento_pendente', 'aprovada', 'em_execucao', 'concluir', 'faturar'])
    await passo(`os:${n}`, async () => {
      const itens = [...pecas.map(([k, qtd]) => ({ tipo: 'produto', item_id: prod[k].id, descricao: prod[k].nome, quantidade: qtd, valor_unitario: prod[k].preco })),
        ...servicos.map(([k, qtd]) => ({ tipo: 'servico', item_id: serv[k].id, descricao: serv[k].nome, quantidade: qtd, valor_unitario: serv[k].preco }))]
      const status = ['rascunho', 'orcamento_pendente', 'aprovada', 'em_execucao'].includes(alvo) ? alvo : 'em_execucao'
      const os = await erp('POST', '/ordens-servico', { cliente_id: I(`cli:${cliente}`), status, data_inicio: inicio, previsao_entrega: somarDias(inicio, q(1, 5)), equipamento: equip, marca: linha,
        modelo: `Série ${q(2019, 2025)}`, numero_serie: `SN${q(10000000, 99999999)}`, problema_informado: problema, ...(status === 'rascunho' ? {} : { diagnostico }), itens }, `os-${n}`)
      const id = os.order?.id ?? os.record?.id ?? os.id
      if (alvo === 'concluir' || alvo === 'faturar') {
        const versao = async () => { const o = await erp('GET', `/ordens-servico/${id}`); return Number((o.order ?? o.record ?? o).versao) }
        if (status !== 'em_execucao') await erp('POST', `/ordens-servico/${id}/acao`, { action: 'iniciar', expectedVersion: await versao() }, `os-iniciar-${n}`)
        await erp('POST', `/ordens-servico/${id}/acao`, { action: 'concluir', expectedVersion: await versao() }, `os-concluir-${n}`)
        if (alvo === 'faturar') await erp('POST', `/ordens-servico/${id}/acao`, { action: 'gerar_venda', expectedVersion: await versao() }, `os-venda-${n}`)
      }
      return { id, alvo }
    })
  }

  // Orçamentos de instalação: enviados, aprovados e convertidos, recusados e ainda sem resposta.
  const MOTIVOS = ['Fechou com concorrente mais barato', 'Adiou a obra para o ano que vem', 'Achou o prazo de instalação longo', 'Vai reformar o prédio antes']
  for (let n = 0; n < 16; n++) {
    const quando = dataUtil('2026-12-01', '2026-12-11'), cliente = um(todos), eq = um(['split12', 'split18', 'split24', 'cassete36', 'pisoteto36']), qtd = q(2, 8)
    const destino = n < 5 ? 'converter' : n < 9 ? 'recusar' : n < 14 ? 'enviar' : 'rascunho'
    await passo(`orc:${n}`, async () => {
      const inst = /cassete|piso/.test(eq) ? 'instcas' : eq === 'split12' ? 'inst12' : 'inst30'
      const itens = [{ tipo: 'produto', item_id: prod[eq].id, quantidade: qtd, valor_unitario: prod[eq].preco }, { tipo: 'produto', item_id: prod.cobre38.id, quantidade: 6 * qtd, valor_unitario: prod.cobre38.preco },
        { tipo: 'servico', item_id: serv[inst].id, quantidade: qtd, valor_unitario: serv[inst].preco }]
      const total = dinheiro(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0))
      const criado = await erp('POST', '/vendas', { values: { tipo_documento: 'orcamento', cliente_id: I(`cli:${cliente}`), vendedor_id: I(um(['vend:rafael', 'vend:juliana'])), data_venda: quando,
        categoria_id: I('cat:equip'), conta_financeira_id: conta, local_estoque_id: local, itens, parcelas: [{ data_vencimento: somarDias(quando, 30), valor: total }] } }, `orc-${n}`)
      const id = criado.record.id
      const versao = async () => Number((await erp('GET', `/vendas/${id}`)).sale?.versao ?? 1)
      if (destino === 'rascunho') return { id, destino }
      await erp('POST', `/orcamentos/${id}/acao`, { action: 'enviar', expectedVersion: await versao() }, `orc-enviar-${n}`)
      if (destino === 'recusar') await erp('POST', `/orcamentos/${id}/acao`, { action: 'recusar', expectedVersion: await versao(), motivo: um(MOTIVOS) }, `orc-recusar-${n}`)
      if (destino === 'converter') {
        await erp('POST', `/orcamentos/${id}/acao`, { action: 'aprovar', expectedVersion: await versao() }, `orc-aprovar-${n}`)
        await erp('POST', `/orcamentos/${id}/converter`, { expectedVersion: await versao() }, `orc-converter-${n}`)
      }
      return { id, destino }
    })
  }

  // NFS-e simuladas dos serviços de dezembro (contratos e chamados).
  await passo('nfse', async () => {
    const vendas = [...(estado.feitos['contratos:12']?.geradas ?? []), ...(estado.feitos['contratos:11']?.geradas ?? [])].slice(0, 30).map(g => ({ id: g.venda }))
    let feitas = 0
    for (const v of vendas) {
      const lida = await erp('GET', `/vendas/${v.id}`)
      const itens = (lida.items ?? lida.itens ?? []).filter(i => i.tipo === 'servico')
      if (!itens.length) continue
      const nota = await erp('POST', '/notas-servico', { chave_operacao: crypto.randomUUID(), dados: { cliente_id: Number(lida.sale?.cliente_id ?? lida.sale?.entidade_id ?? v.entidade_id), venda_id: Number(v.id),
        data_competencia: String(lida.sale?.data_venda ?? v.data).slice(0, 10), codigo_municipio_prestacao: '3550308', modelo_emissao: 'nfse_nacional', aliquota_iss: 5,
        itens: itens.map(i => ({ tipo: 'servico', item_id: Number(i.item_id), descricao: i.descricao, quantidade: Number(i.quantidade), valor_unitario: Number(i.valor_unitario) })) } })
      const id = nota.registro_id ?? nota.record?.id ?? nota.id
      const versao = Number(nota.versao ?? nota.record?.versao ?? (await erp('GET', `/notas-servico/${id}`)).record?.versao ?? 1)
      await erp('POST', `/notas-servico/${id}/simular`, { chave_operacao: crypto.randomUUID(), versao, cenario: feitas === 7 ? 'rejeicao' : 'sucesso' })
      feitas++
    }
    return { feitas }
  })

  // Metas de venda de 2026 (empresa e vendedores).
  for (let m = 1; m <= 12; m++) {
    const mes = data(2026, m, 1).slice(0, 7), alvo = Math.round(230000 * [1.35, 1.3, 1.2, 0.95, 0.8, 0.72, 0.72, 0.8, 0.9, 1.0, 1.15, 1.3][m - 1] / 1000) * 1000
    await passo(`meta:${mes}`, async () => {
      await erp('POST', '/metas-vendas', { values: { mes, valor: alvo } }, `meta-${mes}`)
      await erp('POST', '/metas-vendas', { values: { mes, valor: Math.round(alvo * 0.3 / 1000) * 1000, vendedor_id: I('vend:rafael') } }, `meta-${mes}-rafael`)
      await erp('POST', '/metas-vendas', { values: { mes, valor: Math.round(alvo * 0.25 / 1000) * 1000, vendedor_id: I('vend:juliana') } }, `meta-${mes}-juliana`)
    })
  }

  await passo('comissoes', async () => {
    await erp('POST', '/comissoes/regras', { values: { nome: 'Comissão padrão dos vendedores', percentual: 3, base: 'recebimento', vigencia_inicio: INICIO } }, 'comissao-geral')
    await erp('POST', '/comissoes/regras', { values: { nome: 'Projetos de climatização', servico_id: I('serv:projeto'), percentual: 5, base: 'recebimento', vigencia_inicio: INICIO } }, 'comissao-projetos')
  })

  // Orçamento anual de 2026, com base no que a empresa planejou em janeiro.
  await passo('orcamento-anual', async () => {
    const plano = { pmoc: 62000, equip: 105000, instal: 9000, corret: 26000, proj: 7000, das: 21500, cmv: 68000, gas: 6000, salarios: 62000, beneficios: 11000, prolabore: 20000,
      aluguel: 9800, energia: 2300, telecom: 700, contab: 1950, software: 1200, seguros: 1400, combustivel: 9000, frota: 2500, ferramentas: 1500, marketing: 4000, juros: 200 }
    const linhas = []
    for (const [k, v] of Object.entries(plano)) for (let m = 1; m <= 12; m++) {
      const sazonal = ['equip', 'instal', 'corret', 'cmv', 'gas', 'das'].includes(k) ? [1.45, 1.35, 1.2, 0.9, 0.7, 0.62, 0.62, 0.7, 0.85, 1.0, 1.2, 1.3][m - 1] : 1
      linhas.push({ categoria_id: I(`cat:${k}`), mes: m, valor: Math.round(v * sazonal) })
    }
    await erp('POST', '/orcamento-anual', { values: { ano: 2026, nome: 'Orçamento 2026', status: 'aprovado', linhas } }, 'orcamento-2026')
  })

  // Financiamento de duas vans novas, com a primeira parcela já paga.
  await passo('emprestimo', async () => {
    const r = await erp('POST', '/emprestimos', { descricao: 'Financiamento de 2 vans de serviço — Banco Horizonte', tipo: 'financiamento', credor_id: I('forn:banco'), valor_principal: 180000,
      taxa_mensal: 1.49, parcelas: 36, sistema: 'price', data_contratacao: '2026-11-05', primeiro_vencimento: '2026-12-05', conta_financeira_id: conta,
      categoria_juros_id: I('cat:juros'), observacoes: 'Duas vans Renault Master equipadas para a equipe de instalação.' }, 'emprestimo-vans')
    return { id: r.id ?? r.record?.id ?? r.emprestimo?.id, resposta: JSON.stringify(r).slice(0, 300) }
  })
  console.log('operação pronta')
}

// ------------------------------------------------------------------ etapa: CRM ligado aos mesmos clientes

async function crmEtapa() {
  const R = rng(6161), q = (a, b) => a + Math.floor(R() * (b - a + 1)), um = l => l[Math.floor(R() * l.length)], p = x => R() < x
  const NOMES = ['Marcos Albuquerque', 'Patrícia Nogueira', 'Renato Siqueira', 'Fernanda Lacerda', 'Gustavo Rezende', 'Camila Arantes', 'Eduardo Franco', 'Luciana Teles',
    'Ricardo Pimentel', 'Aline Castanho', 'Sérgio Valadares', 'Bianca Monteiro', 'Thiago Barreto', 'Vanessa Coutinho', 'André Lustosa', 'Daniela Prado', 'Fábio Quintela', 'Mariana Esteves']
  const CARGOS = { 'Condomínios comerciais': 'Síndico profissional', 'Clínicas e laboratórios': 'Gerente administrativo', Restaurantes: 'Sócio-proprietário', Escolas: 'Diretor administrativo',
    Varejo: 'Gerente de loja', Academias: 'Sócio-proprietário', 'Escritórios': 'Gerente de facilities', Hotelaria: 'Gerente de manutenção', Tecnologia: 'Coordenador de infraestrutura' }
  const funil = await passo('crm:funil', async () => {
    const r = await crm('POST', '/funis', { nome: 'Instalações e contratos', etapas: [{ nome: 'Novo contato', tipo: 'aberto', probabilidade: 10 }, { nome: 'Visita técnica', tipo: 'aberto', probabilidade: 25 },
      { nome: 'Proposta enviada', tipo: 'aberto', probabilidade: 50 }, { nome: 'Negociação', tipo: 'aberto', probabilidade: 75 }, { nome: 'Ganho', tipo: 'ganho', probabilidade: 100 }, { nome: 'Perdido', tipo: 'perdido', probabilidade: 0 }] }, 'crm-funil')
    return { id: r.funil_id ?? r.id ?? r.funil?.id }
  })
  await passo('crm:motivos', () => crm('PUT', '/motivos-perda', { motivos: ['Preço acima do concorrente', 'Obra adiada', 'Sem resposta do cliente', 'Escolheu outra marca de equipamento'] }, 'crm-motivos').catch(() => 'sem motivos'))
  const lista = clientes()
  for (const [i, c] of lista.entries()) {
    const empresa = await passo(`crm:empresa:${c.chave}`, async () => {
      const r = await crm('POST', '/empresas', { nome: c.values.nome_fantasia, cnpj_cpf: c.values.documento, telefone: c.values.telefone, email: c.values.email, setor: c.segmento,
        porte: um(['11-50', '11-50', '51-200', '1-10', '201-1000']), cidade: 'São Paulo', uf: 'SP' }, `crm-empresa-${c.chave}`)
      return { id: r.empresa_id ?? r.id }
    })
    await passo(`crm:contato:${c.chave}`, async () => {
      const nome = NOMES[(i * 7) % NOMES.length], email = `${slug(nome.split(' ')[0])}.${slug(nome.split(' ')[1])}@${c.values.email.split('@')[1]}`
      const r = await crm('POST', '/contatos', { nome, email, telefone: c.values.telefone, cargo: CARGOS[c.segmento] ?? 'Gerente', empresa_id: empresa.id, ciclo: 'cliente', origem: um(['Indicação', 'Google', 'Site', 'Indicação', 'Visita do vendedor']) }, `crm-contato-${c.chave}`)
      return { id: r.contato_id ?? r.id }
    })
  }
  // Negócios: obras ganhas, perdidas e as que estão no funil agora.
  const ETAPAS_ABERTAS = ['Novo contato', 'Visita técnica', 'Proposta enviada', 'Negociação']
  for (let n = 0; n < 34; n++) {
    const c = um(lista), etapa = n < 10 ? 'Ganho' : n < 16 ? 'Perdido' : um(ETAPAS_ABERTAS)
    const titulo = um(['Climatização do 2º andar', 'Troca dos splits antigos por inverter', 'Contrato PMOC anual', 'Instalação de cassetes no salão', 'Retrofit da sala técnica', 'Climatização das salas de aula', 'Ampliação da loja'])
    const valor = titulo.includes('PMOC') ? q(12, 60) * 85 * 12 : q(18, 140) * 1000
    await passo(`crm:negocio:${n}`, async () => {
      const r = await crm('POST', '/negocios', { titulo: `${titulo} — ${c.values.nome_fantasia}`, funil: funil.id, etapa: etapa === 'Ganho' || etapa === 'Perdido' ? 'Proposta enviada' : etapa, valor,
        contato_id: estado.feitos[`crm:contato:${c.chave}`].id, empresa_id: estado.feitos[`crm:empresa:${c.chave}`].id, previsao: somarDias(HOJE, etapa === 'Ganho' || etapa === 'Perdido' ? -q(5, 60) : q(7, 75)),
        responsavel: 'eu', origem: um(['Indicação', 'Google', 'Site', 'Cliente da base']) }, `crm-negocio-${n}`)
      const id = r.negocio_id ?? r.id
      if (etapa === 'Ganho' || etapa === 'Perdido') await crm('PATCH', `/negocios/${id}`, { etapa, ...(etapa === 'Perdido' ? { motivo_perda: um(['Preço acima do concorrente', 'Obra adiada', 'Sem resposta do cliente']) } : {}) }, `crm-negocio-fecha-${n}`)
      if (etapa !== 'Ganho' && etapa !== 'Perdido') {
        const dia = somarDias(HOJE, q(1, 12)), hora = um(['09:00', '10:30', '14:00', '15:30'])
        await crm('POST', '/atividades', { tipo: etapa === 'Visita técnica' ? 'visita' : um(['ligacao', 'reuniao', 'email']), titulo: etapa === 'Visita técnica' ? 'Visita técnica para levantamento de carga térmica' : um(['Ligar para acompanhar a proposta', 'Reunião para fechar condições', 'Enviar proposta revisada']),
          inicio: `${dia}T${hora}:00-03:00`, negocio_id: id, contato_id: estado.feitos[`crm:contato:${c.chave}`].id, responsavel: 'eu' }, `crm-atividade-${n}`)
      }
      return { id, etapa }
    })
  }
  console.log('CRM pronto')
}

const ETAPAS = { cadastros, historico, operacao, crm: crmEtapa }
if (ETAPA === 'tudo') { for (const f of Object.values(ETAPAS)) await f() }
else if (ETAPAS[ETAPA]) await ETAPAS[ETAPA]()
else { console.error(`Etapa desconhecida: ${ETAPA}. Use: ${Object.keys(ETAPAS).join(', ')}, tudo.`); process.exit(1) }
