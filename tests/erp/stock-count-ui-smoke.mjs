import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const bundle = await build({ stdin: { contents: `
  import React, {useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import {ErpStockCountEditor} from '@/products/erp/frontend/components/ErpStockCountEditor';
  window.saved=[];
  function Test(){const[reason,setReason]=useState('Contagem física'),[error,setError]=useState('');
    return <><ErpStockCountEditor onClose={()=>{}} fields={<><label>Motivo<input aria-label="Motivo" value={reason} onChange={e=>setReason(e.target.value)}/></label><p role="status">{error}</p></>} localId="1" reason={reason} saving={false} onSave={async values=>{window.saved.push(values);setError(window.saved.length===1?'O saldo mudou. Revise novamente.':'Contagem confirmada')}}/></>}
  function Saved(){return <ErpStockCountEditor onClose={()=>{}} fields={null} localId="1" reason="Contagem física" saving={false} inventoryId="7" initialRows={[{produto_id:'101',nome:'Café torrado',quantidade_contada:'14',sistema_na_contagem:13},{produto_id:'102',nome:'Açúcar',quantidade_contada:'10',sistema_na_contagem:10}]} onSave={async values=>{window.saved.push(values)}}/>}
  createRoot(document.getElementById('root')).render(location.pathname==='/salva'?<Saved/>:<Test/>);
`, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', write: false, define: { 'process.env.NODE_ENV': '"production"' } })

let balance = 10, badSnapshot = false, reads = 0
const products = [{ id: '101', nome: 'Café torrado', unidade: 'UN' }, { id: '102', nome: 'Açúcar', unidade: 'UN' }]
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].text); return }
  if (url.pathname === '/api/erp/catalogos/busca') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ records: products })); return }
  if (url.pathname === '/api/erp/estoque/contagem') {
    ++reads
    assert.equal(url.searchParams.get('local'), '1')
    const records = badSnapshot ? [] : url.searchParams.get('produtos').split(',').map(id => ({ produto_id: id, produto: products.find(p => p.id === id).nome, unidade: 'UN', quantidade_sistema: String(balance), quantidade_reservada: '2' }))
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ records })); return
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const executablePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/opt/pw-browsers/chromium'].find(existsSync)
assert(executablePath, 'Local browser required')
const browser = await chromium.launch({ executablePath, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } })
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  await page.getByRole('button', { name: 'Revisar diferenças', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Selecione o local' }).waitFor()
  assert.equal(reads, 0)
  await page.getByRole('combobox').nth(0).focus(); await page.getByRole('button', { name: 'Café torrado', exact: true }).click()
  await page.getByRole('spinbutton').nth(0).fill('8')
  await page.getByRole('button', { name: 'Adicionar produto', exact: true }).click()
  await page.getByRole('combobox').nth(1).focus(); await page.getByRole('button', { name: 'Açúcar', exact: true }).click()
  await page.getByRole('spinbutton').nth(1).fill('12.1234')
  await page.getByRole('button', { name: 'Revisar diferenças', exact: true }).click()
  await page.getByRole('button', { name: 'Confirmar contagem', exact: true }).waitFor()
  assert.equal(await page.locator('tbody').last().locator('tr').count(), 2)
  assert((await page.locator('tbody').last().innerText()).includes('-2'))
  assert.equal(await page.evaluate(() => window.saved.length), 0)
  await page.getByRole('button', { name: 'Confirmar contagem', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'O saldo mudou' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.saved[0].itens), [{ produto_id: 101, quantidade_contada: 8, quantidade_sistema: 10 }, { produto_id: 102, quantidade_contada: 12.1234, quantidade_sistema: 10 }])
  balance = 11
  await page.getByRole('button', { name: 'Revisar novamente', exact: true }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('tbody')].at(-1).textContent.includes('-3'))
  await page.getByRole('button', { name: 'Confirmar contagem', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Contagem confirmada' }).waitFor()
  assert.equal((await page.evaluate(() => window.saved[1].itens))[0].quantidade_sistema, 11)
  await page.getByLabel('Motivo', { exact: true }).fill('Recontagem')
  assert.equal(await page.getByRole('button', { name: 'Confirmar contagem', exact: true }).count(), 0)
  badSnapshot = true
  await page.getByRole('button', { name: 'Revisar diferenças', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'incompleto' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Confirmar contagem', exact: true }).count(), 0)
  badSnapshot = false
  await page.getByRole('combobox').nth(1).focus(); await page.getByRole('button', { name: 'Café torrado', exact: true }).click()
  const before = reads
  await page.getByRole('button', { name: 'Revisar diferenças', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'uma vez' }).waitFor()
  assert.equal(reads, before)
  // Contagem salva para depois: saíram 3 do café desde a contagem; a diferença continua a da hora em que se contou.
  balance = 10; await page.goto(`http://127.0.0.1:${server.address().port}/salva`)
  const diferencas = () => page.locator('tbody').last().locator('tr').evaluateAll(rows => rows.map(row => row.cells[4].textContent.trim()))
  await page.getByRole('button', { name: 'Revisar diferenças', exact: true }).click(); await page.getByText('Mudou depois', { exact: true }).waitFor()
  assert.deepEqual(await diferencas(), ['1', '0'])
  await page.getByRole('button', { name: 'Confirmar contagem', exact: true }).click()
  await page.waitForFunction(() => window.saved.length === 1)
  assert.deepEqual(await page.evaluate(() => window.saved[0]), { inventario_id: '7', itens: [{ produto_id: 101, quantidade_contada: 14, quantidade_sistema: 10, recontado: false }, { produto_id: 102, quantidade_contada: 10, quantidade_sistema: 10, recontado: false }] })
  await page.getByRole('button', { name: 'Contei Café torrado de novo agora', exact: true }).click()
  assert.equal(await page.getByText('Mudou depois', { exact: true }).count(), 0); assert.equal(await page.locator('tbody').last().locator('tr').first().locator('td').nth(2).textContent(), '4')
  await page.getByRole('button', { name: 'Confirmar contagem', exact: true }).click(); await page.waitForFunction(() => window.saved.length === 2)
  assert.equal(await page.evaluate(() => window.saved[1].itens[0].recontado), true)
  assert.deepEqual(errors, [])
  mkdirSync('.cache/erp-audit', { recursive: true })
  const proof = { status: 'passed', checks: 12, actualComponent: true, syntheticApi: true, realDataChanges: 0 }
  writeFileSync('.cache/erp-audit/stock-count-ui.json', JSON.stringify(proof, null, 2))
  console.log(JSON.stringify(proof))
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)) }
