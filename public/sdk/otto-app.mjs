/*! Otto Analytics para apps (React Native, Expo, Electron, Node) — https://ottogestao.com.br/sdk/otto-app.mjs
 * Sem navegador: telas viram páginas (app://<app>/<tela>), o aparelho vai no User-Agent e o id do visitante fica no
 * armazenamento que você passar (AsyncStorage no React Native). O site no Otto precisa ser do tipo "App".
 *
 *   import AsyncStorage from '@react-native-async-storage/async-storage'
 *   import { criarOtto } from './otto-app.mjs'
 *   const otto = criarOtto({ chave: 'otto_…', app: 'minhaloja', versao: '1.4.0', plataforma: 'android', armazenamento: AsyncStorage })
 *   otto.tela('Carrinho'); otto.track('assinou', { plano: 'pro' }); otto.identify('usuario-42'); otto.compra({ pedido: '9', valor: 99 })
 */
const uuid = () => (globalThis.crypto && globalThis.crypto.randomUUID) ? globalThis.crypto.randomUUID() : 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2)

export function criarOtto({ chave, api = 'https://ottogestao.com.br', app = 'app', versao, plataforma = 'outro', idioma, armazenamento, intervaloMs = 5000 } = {}) {
  if (!/^otto_[0-9a-f]{32}$/.test(chave || '')) throw new Error('Otto: chave inválida (otto_…).')
  const memoria = new Map()
  const guardar = armazenamento || { getItem: async k => memoria.get(k) ?? null, setItem: async (k, v) => { memoria.set(k, v) }, removeItem: async k => { memoria.delete(k) } }
  const so = plataforma === 'ios' ? 'iPhone; iOS' : plataforma === 'android' ? 'Android; Mobile' : plataforma
  const agente = `OttoApp/1.0 (${so}) ${app}/${versao || '0'}`
  let fila = [], visitante = null, usuario = null, empresa = null, sessao = null, ultimo = 0, telaAtual = null, timer = null
  const pronto = (async () => {
    visitante = await guardar.getItem('otto_id')
    if (!visitante) { visitante = uuid(); await guardar.setItem('otto_id', visitante) }
    usuario = await guardar.getItem('otto_user'); empresa = await guardar.getItem('otto_empresa')
  })()
  const sessaoAtual = () => { const agora = Date.now(); if (!sessao || agora - ultimo > 30 * 60000) sessao = uuid(); ultimo = agora; return sessao }

  async function enviar() {
    await pronto
    if (!fila.length) return
    const lote = fila.splice(0, 50)
    try {
      await fetch(`${api}/api/analytics/eventos`, { method: 'POST', headers: { 'content-type': 'text/plain', 'user-agent': agente }, body: JSON.stringify({ k: chave, events: lote }) })
    } catch { fila = lote.concat(fila).slice(0, 500) }   // sem internet: tenta de novo depois
    if (fila.length) setTimeout(enviar, intervaloMs)
  }
  function track(evento, props) {
    if (!evento) return
    pronto.then(() => {
      fila.push({ e: String(evento).slice(0, 120), t: new Date().toISOString(), d: visitante, u: usuario || undefined, g: empresa || undefined, s: sessaoAtual(),
        url: `app://${app}/${encodeURIComponent(telaAtual || 'inicio')}`, title: telaAtual || undefined, lang: idioma, p: { ...(props || {}), $app_versao: versao, $plataforma: plataforma } })
      clearTimeout(timer)
      if (fila.length >= 20) enviar(); else timer = setTimeout(enviar, intervaloMs)
    })
  }
  return {
    /** Uma tela aberta (conta como página vista). */
    tela(nome, props) { telaAtual = String(nome || 'inicio').slice(0, 200); track('$pageview', props) },
    track,
    identify(id, dados) { if (!id) return; usuario = String(id); guardar.setItem('otto_user', usuario); track('$identify', dados) },
    empresa(id, dados) { if (!id) return; empresa = String(id); guardar.setItem('otto_empresa', empresa); track('$empresa', dados) },
    compra(dados) { track('compra', dados) },
    produto(item) { if (item) track('ver_produto', { itens: [item], valor: item.preco }) },
    carrinho(item) { if (item) track('adicionar_carrinho', { itens: [item], valor: (Number(item.preco) || 0) * (Number(item.quantidade) || 1) }) },
    erro(e, extra) { track('$erro', { tipo: 'app', mensagem: String((e && e.message) || e).slice(0, 500), pilha: e && e.stack ? String(e.stack).slice(0, 2000) : undefined, ...(extra || {}) }) },
    /** Envia o que está na fila agora (ex.: quando o app vai para o fundo). */
    enviar,
    async reset() { usuario = null; empresa = null; visitante = uuid(); await guardar.removeItem('otto_user'); await guardar.removeItem('otto_empresa'); await guardar.setItem('otto_id', visitante) },
  }
}
