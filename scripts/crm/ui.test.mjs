// Roteiro de tela do CRM: empresas, ficha do contato (dados, campos, linha do tempo, negócios, atividades) e a agenda.
// Roda com scripts/crm/ui.sh (Next em modo de teste com a pessoa fixa e um banco de testes novo).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let chromium, executablePath
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')); executablePath = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' }
const BASE = process.env.CRM_UI_URL ?? 'http://localhost:3110'
const FOTOS = process.env.CRM_UI_FOTOS
let browser, page
const api = async (metodo, caminho, corpo) => {
  const r = await fetch(`${BASE}/api/crm/v1${caminho}`, { method: metodo, headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined })
  const d = await r.json(); if (!r.ok) throw new Error(`${metodo} ${caminho}: ${d.erro}`); return d
}
const foto = async nome => { if (FOTOS) await page.screenshot({ path: `${FOTOS}/${nome}.png`, fullPage: true }) }
const semRolagemLateral = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'sem rolagem lateral')

let contato, empresa
before(async () => {
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), proxy: { server: process.env.HTTPS_PROXY || 'direct://', bypass: '<-loopback>,localhost,127.0.0.1' } })
  page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
  page.setDefaultTimeout(60000)
  await api('POST', '/funis', { nome: 'Vendas' })
  await api('PUT', '/campos', { entidade: 'contato', nome: 'Plano', tipo: 'opcao', opcoes: ['Básico', 'Pro'] })
  empresa = (await api('POST', '/empresas', { nome: 'Padaria Sol', setor: 'Varejo', cidade: 'Campinas', uf: 'SP' })).empresa_id
  contato = (await api('POST', '/contatos', { nome: 'Ana Souza', telefone: '11 98888-7777', email: 'ana@sol.com', empresa_id: empresa, cargo: 'Compras', campos: { Plano: 'Pro' } })).contato_id
})
after(async () => { await browser?.close() })

test('empresas: a lista mostra a empresa e a ficha edita os dados', async () => {
  await page.goto(`${BASE}/crm/empresas`)
  await page.getByRole('link', { name: 'Padaria Sol' }).click()
  await page.waitForURL(/\/crm\/empresas\//)
  await page.getByRole('link', { name: 'Ana Souza' }).waitFor()
  await page.getByRole('button', { name: 'Editar' }).click()
  await page.getByLabel('Site').fill('padariasol.com.br')
  await page.getByRole('button', { name: 'Salvar', exact: true }).click()
  await page.getByText('Salvo.').waitFor()
  assert.equal((await api('GET', `/empresas/${empresa}`)).dominio, 'padariasol.com.br')
  await foto('empresa')
})

test('ficha do contato: dados, campo personalizado, edição, linha do tempo, negócio e atividade', async () => {
  await page.goto(`${BASE}/crm/contatos/${contato}`)
  await page.getByRole('heading', { name: 'Ana Souza' }).waitFor()
  await page.getByText('Pro', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Editar' }).click()
  await page.getByLabel('Cargo').fill('Gerente de compras')
  await page.getByLabel('Fase').selectOption('oportunidade')
  await page.getByRole('button', { name: 'Salvar', exact: true }).click()
  await page.getByText('Salvo.').waitFor()
  const f = await api('GET', `/contatos/${contato}`)
  assert.deepEqual([f.cargo, f.ciclo], ['Gerente de compras', 'oportunidade'])
  await page.getByText('Contato criado').waitFor()
  await page.getByRole('tab', { name: /Negócios/ }).click()
  await page.getByLabel('Título do negócio').fill('Forno novo')
  await page.getByLabel('Valor').fill('4.800')
  await page.getByRole('button', { name: 'Criar' }).click()
  await page.getByText('Forno novo').waitFor()
  await page.getByRole('tab', { name: 'Atividades' }).click()
  await page.getByLabel('O que fazer').fill('Ligar para apresentar a proposta')
  await page.getByLabel('Quando').fill(new Date(Date.now() + 86400_000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16))
  await page.getByRole('button', { name: 'Agendar' }).click()
  await page.getByText('Ligar para apresentar a proposta').waitFor()
  await page.getByRole('tab', { name: 'Linha do tempo' }).click()
  await page.getByText('Forno novo').first().waitFor()
  await foto('contato')
})

test('atividades: a lista de pendentes e a agenda da semana mostram o que foi agendado', async () => {
  await page.goto(`${BASE}/crm/atividades`)
  await page.getByLabel('Filtrar por responsável').selectOption('')
  await page.getByRole('button', { name: 'Todas pendentes' }).click()
  await page.getByText('Ligar para apresentar a proposta').waitFor()
  await page.getByRole('tab', { name: 'Agenda' }).click()
  // Agendada para amanhã: num domingo, amanhã já é a semana seguinte.
  if (new Date().getDay() === 0) await page.getByRole('button', { name: 'Próxima semana' }).click()
  await page.getByText(/Ligar para apresentar a proposta/).waitFor()
  await foto('agenda')
})

test('celular: ficha do contato e empresas cabem na tela, sem rolagem lateral', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${BASE}/crm/contatos/${contato}`)
  await page.getByRole('heading', { name: 'Ana Souza' }).waitFor()
  await semRolagemLateral()
  await foto('contato-celular')
  await page.goto(`${BASE}/crm/empresas`)
  await page.getByRole('link', { name: 'Padaria Sol' }).waitFor()
  await semRolagemLateral()
})
