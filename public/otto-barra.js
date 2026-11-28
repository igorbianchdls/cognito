/*! Otto Analytics — barra sobre o site. Aberta pelo Otto (Sites e apps → "Abrir barra no site") com um token de 2 horas:
 * mostra o mapa de calor da página por cima dela e cria ações (clicar num elemento vira um evento com nome).
 */
(function () {
  'use strict'
  var w = window, d = document, cfg = w.__ottoBarra
  if (!cfg || w.__ottoBarraAberta) return
  w.__ottoBarraAberta = true
  var host = d.createElement('div'), raiz = host.attachShadow({ mode: 'open' })
  host.setAttribute('data-otto-ignore', ''); host.id = 'otto-barra'
  d.body.appendChild(host)
  var camada = null, escolhendo = false, realce = null, dados = null
  var aparelho = w.innerWidth < 600 ? 'mobile' : w.innerWidth < 1000 ? 'tablet' : 'desktop'
  raiz.innerHTML = '<style>'
    + '.b{position:fixed;top:12px;right:12px;z-index:2147483647;display:flex;gap:6px;align-items:center;background:#111;color:#fff;border-radius:12px;padding:6px 8px;font:13px system-ui,-apple-system,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.3)}'
    + 'button{border:0;border-radius:8px;background:#2b2b2b;color:#fff;padding:7px 10px;font:inherit;cursor:pointer}button[aria-pressed=true]{background:#2a78d6}button:hover{background:#3a3a3a}'
    + '.m{opacity:.75;padding:0 4px}.s{position:fixed;top:56px;right:12px;z-index:2147483647;background:#fff;color:#111;border-radius:10px;padding:10px 12px;font:13px system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.2);max-width:320px}'
    + '</style><div class="b" role="toolbar" aria-label="Barra do Otto"><span class="m">Otto</span><button type="button" data-a="mapa" aria-pressed="false">Mapa de calor</button>'
    + '<button type="button" data-a="acao" aria-pressed="false">Criar ação</button><span class="m" data-n></span><button type="button" data-a="fechar" aria-label="Fechar a barra">×</button></div><div class="s" hidden></div>'
  var aviso = raiz.querySelector('.s'), botao = function (a) { return raiz.querySelector('[data-a="' + a + '"]') }
  function dizer(t, ms) { aviso.textContent = t; aviso.hidden = false; clearTimeout(dizer.t); if (ms) dizer.t = setTimeout(function () { aviso.hidden = true }, ms) }

  function carregar(cb) {
    fetch(cfg.base + '/api/analytics/barra?t=' + encodeURIComponent(cfg.token) + '&pagina=' + encodeURIComponent(location.pathname) + '&aparelho=' + aparelho, { credentials: 'omit' })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.erro || 'Falhou'); return j }) })
      .then(function (j) { dados = j; raiz.querySelector('[data-n]').textContent = j.acoes.length + ' ações'; if (cb) cb() })
      .catch(function (e) { dizer(e.message, 6000) })
  }

  function mapa(ligar) {
    botao('mapa').setAttribute('aria-pressed', String(ligar))
    if (camada) { camada.remove(); camada = null }
    if (!ligar) return
    carregar(function () {
      var m = dados.mapa, max = Math.max.apply(null, m.pontos.map(function (p) { return p.n }).concat([1]))
      var docW = d.documentElement.scrollWidth, docH = Math.max(d.documentElement.scrollHeight, d.body.scrollHeight)
      camada = d.createElement('canvas'); camada.setAttribute('data-otto-ignore', '')
      camada.width = docW; camada.height = docH
      camada.style.cssText = 'position:absolute;left:0;top:0;width:' + docW + 'px;height:' + docH + 'px;pointer-events:none;z-index:2147483646'
      d.body.appendChild(camada)
      var g = camada.getContext('2d'), escalaY = m.largura ? docW / m.largura : 1
      m.pontos.forEach(function (p) {
        var x = Number(p.x) / 100 * docW, y = Number(p.y) * Math.min(escalaY, 1.5), r = 26, a = Math.min(0.85, 0.25 + 0.6 * p.n / max)
        var gr = g.createRadialGradient(x, y, 0, x, y, r)
        gr.addColorStop(0, 'rgba(235,50,40,' + a + ')'); gr.addColorStop(0.5, 'rgba(250,200,30,' + a * 0.6 + ')'); gr.addColorStop(1, 'rgba(40,110,230,0)')
        g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2)
      })
      dizer(m.pontos.length ? m.visitas + ' visitas nos últimos 30 dias (' + aparelho + '). Mais clicado: ' + ((m.elementos[0] && (m.elementos[0].texto || m.elementos[0].seletor)) || '—') : 'Sem cliques nesta página ainda.', 8000)
    })
  }

  function seletor(el) {
    var partes = []
    for (var i = 0; el && el.nodeType === 1 && i < 4; i++, el = el.parentElement) {
      var p = el.tagName.toLowerCase()
      if (el.id && /^[A-Za-z][\w-]{0,40}$/.test(el.id)) { partes.unshift(p + '#' + el.id); break }
      var c = (typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).filter(function (x) { return x && /^[A-Za-z][\w-]{0,30}$/.test(x) }).slice(0, 2)
      partes.unshift(p + (c.length ? '.' + c.join('.') : ''))
    }
    return partes.join(' > ')
  }
  function sobre(ev) {
    if (!escolhendo || host.contains(ev.target)) return
    var r = ev.target.getBoundingClientRect()
    if (!realce) { realce = d.createElement('div'); realce.setAttribute('data-otto-ignore', ''); d.body.appendChild(realce) }
    realce.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #2a78d6;background:rgba(42,120,214,.12);border-radius:4px;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px'
  }
  function clique(ev) {
    if (!escolhendo || host.contains(ev.target)) return
    ev.preventDefault(); ev.stopPropagation()
    var el = ev.target.closest('a,button,input,select,textarea,[role=button]') || ev.target
    var texto = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 80)
    var nome = w.prompt('Nome do evento para cliques em "' + (texto || el.tagName.toLowerCase()) + '":', texto ? texto.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) : 'clicou')
    acao(false)
    if (!nome) return
    fetch(cfg.base + '/api/analytics/barra', { method: 'POST', credentials: 'omit', headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ t: cfg.token, acao: { evento: nome, seletor: seletor(el), pagina: location.pathname, texto: texto || null } }) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.erro || 'Falhou'); return j }) })
      .then(function (j) { dizer('Ação criada: cliques aqui viram o evento "' + j.evento + '".', 5000); carregar() })
      .catch(function (e) { dizer(e.message, 6000) })
  }
  function acao(ligar) {
    escolhendo = ligar; botao('acao').setAttribute('aria-pressed', String(ligar))
    if (ligar) dizer('Clique no elemento que vira evento (Esc cancela).')
    else { aviso.hidden = true; if (realce) { realce.remove(); realce = null } }
  }
  d.addEventListener('mouseover', sobre, true)
  d.addEventListener('click', clique, true)
  d.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') acao(false) })
  botao('mapa').onclick = function () { mapa(botao('mapa').getAttribute('aria-pressed') !== 'true') }
  botao('acao').onclick = function () { acao(!escolhendo) }
  botao('fechar').onclick = function () {
    try { sessionStorage.removeItem('otto_barra') } catch (_e) { /* ok */ }
    mapa(false); acao(false); host.remove(); w.__ottoBarraAberta = false
    if (/otto_barra=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search)
  }
  carregar()
})()
