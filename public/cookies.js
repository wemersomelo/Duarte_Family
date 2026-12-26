// Contagem de visitas (Google Analytics 4), só com a permissão da pessoa (GDPR e LGPD).
// O servidor põe o código da conta (GA_ID, do .env) no lugar de {{GA_ID}}. Sem código, este arquivo não faz nada.
// Nada do Google carrega antes de a pessoa tocar em "Pode contar". A escolha fica neste aparelho (localStorage, chave "cookiesGA")
// e, quando o blog mora em endereço próprio, também num cookie "cookiesGA" do domínio comum ({{DOMINIO}}, posto pelo servidor):
// quem respondeu no site não é perguntado de novo no blog, e vice-versa.
// O que vai para o Google: só o tipo de página (ex.: /convite/codigo), nunca links com chave, nomes de pessoas ou o título da página.
(function () {
  var GA_ID = '{{GA_ID}}';
  if (!/^G-[A-Z0-9]+$/.test(GA_ID)) return;
  var KEY = 'cookiesGA';
  var DOMINIO = '{{DOMINIO}}';
  var junto = /^[a-z0-9.-]+$/.test(DOMINIO) && (location.hostname === DOMINIO || location.hostname.slice(-DOMINIO.length - 1) === '.' + DOMINIO);
  function doCookie() { var m = document.cookie.match(/(?:^|;\s*)cookiesGA=(sim|nao)(?:;|$)/); return m ? m[1] : ''; }
  function noCookie(v) {
    if (junto) document.cookie = KEY + '=' + v + '; domain=.' + DOMINIO + '; path=/; max-age=31536000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }
  function local() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function escolha() { return (junto && doCookie()) || local(); }
  // Na conta: quem entrou responde uma vez só, em qualquer navegador (o do celular, o do computador, o do app).
  // Dentro de um livro (/K7P2Q) a conta é a daquele livro.
  var meta = document.querySelector('meta[name="book-base"]'), BASE = meta ? meta.getAttribute('content') || '' : '';
  var API = /^(\/[A-Za-z0-9]{5})?$/.test(BASE) ? BASE + '/api/me/cookies' : '/api/me/cookies';
  function naConta(v) {
    try { fetch(API, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ escolha: v }) }).catch(function () {}); } catch (e) {}
  }
  function daConta(cb) {
    var feito = false, fim = function (v) { if (!feito) { feito = true; cb(v === 'sim' || v === 'nao' ? v : ''); } };
    setTimeout(function () { fim(''); }, 3000); // servidor demorou: pergunta como antes
    try { fetch(API, { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : {}; }).then(function (j) { fim(j && j.escolha); }, function () { fim(''); }); } catch (e) { fim(''); }
  }
  function guardar(v, conta) { try { localStorage.setItem(KEY, v); } catch (e) {} noCookie(v); if (conta !== false) naConta(v); }

  // Endereço limpo: sem ?parâmetros, sem #pessoa e sem os códigos secretos (convite, senha, link da família, áudio).
  function enderecoLimpo() {
    var p = location.pathname.replace(/\/(convite|senha|familia|ouvir)\/[^/]+/g, '/$1/codigo');
    return location.origin + p;
  }
  function titulo(p) {
    if (document.body && document.body.classList.contains('blogpage')) return /\/escrever/.test(p) ? 'Blog: escrever' : document.querySelector('.bpost') ? 'Blog: texto' : 'Blog'; // também no endereço próprio do blog
    if (/\/termos|\/privacidade/.test(p)) return 'Termos e privacidade';
    if (/\/comecar/.test(p)) return 'Página de entrada';
    if (/^\/blog\/escrever/.test(p)) return 'Blog: escrever';
    if (/^\/blog\/./.test(p)) return 'Blog: texto';
    if (/^\/blog/.test(p)) return 'Blog';
    if (/\/convite\//.test(p)) return 'Convite';
    if (/\/senha\//.test(p)) return 'Nova senha';
    if (/\/entrar/.test(p)) return 'Entrar';
    return document.querySelector('.lphead') ? 'Página de entrada' : 'Árvore';
  }

  var carregado = false;
  function carregar() {
    if (carregado) return; carregado = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    var url = enderecoLimpo();
    window.gtag('js', new Date());
    window.gtag('config', GA_ID, {
      send_page_view: false, page_location: url, page_title: titulo(location.pathname), page_referrer: '',
      allow_google_signals: false, allow_ad_personalization_signals: false
    });
    window.gtag('event', 'page_view', { page_location: url, page_title: titulo(location.pathname) });
    var s = document.createElement('script');
    s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA_ID);
    document.head.appendChild(s);
  }
  // Recusou depois de aceitar: apaga os cookies do Google (_ga...) deste site.
  function apagarCookies() {
    var partes = location.hostname.split('.'), dominios = [''];
    for (var i = 0; i < partes.length - 1; i++) dominios.push('; domain=.' + partes.slice(i).join('.'));
    document.cookie.split(';').forEach(function (c) {
      var nome = c.split('=')[0].trim();
      if (/^_ga/.test(nome)) dominios.forEach(function (d) { document.cookie = nome + '=; Max-Age=0; path=/' + d; });
    });
  }

  // O aviso é um <dialog>. Se uma janela do site estiver aberta por cima (termos, editar pessoa, boas-vindas...),
  // o resto da página fica sem resposta ao toque: aí o aviso sobe para cima dessa janela, para os botões funcionarem.
  var vigia = null;
  function aviso() {
    var velho = document.getElementById('cookiebar'); if (velho) fechar(velho);
    var box = document.createElement('dialog');
    box.id = 'cookiebar'; box.className = 'cookiebar'; box.setAttribute('aria-label', 'Contar visitas');
    box.innerHTML = '<p><b>Podemos contar as visitas?</b> Usamos o Google Analytics para saber quantas pessoas abrem o site e de que aparelho. ' +
      'Ele guarda cookies e manda ao Google dados do seu aparelho, nunca os nomes da família. Se você não quiser, o site funciona igual. ' +
      '<a href="/termos#cookies">Saiba mais</a></p>' +
      '<div class="cookiebtns"><button type="button" class="primary" data-cookiesim>Pode contar</button> <button type="button" class="primary" data-cookienao>Não, obrigado</button></div>';
    document.body.appendChild(box);
    box.addEventListener('cancel', function (e) { e.preventDefault(); }); // a tecla Esc não some com a pergunta
    box.querySelector('[data-cookiesim]').addEventListener('click', function () { guardar('sim'); fechar(box); carregar(); });
    box.querySelector('[data-cookienao]').addEventListener('click', function () {
      var antes = escolha(); guardar('nao'); fechar(box); apagarCookies();
      if (antes === 'sim' && carregado) location.reload(); // tira o Google desta página também
    });
    noTopo(box);
    if (window.MutationObserver) {
      vigia = new MutationObserver(function () { noTopo(box); });
      vigia.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    }
  }
  function janelaAberta(box) {
    var ds = document.querySelectorAll('dialog[open]');
    for (var i = 0; i < ds.length; i++) if (ds[i] !== box) { try { if (ds[i].matches(':modal')) return true; } catch (e) { return true; } }
    return false;
  }
  function noTopo(box) {
    if (!box.isConnected) return;
    var modal = false; try { modal = box.matches(':modal'); } catch (e) {}
    var precisa = janelaAberta(box);
    if (box.open && modal === precisa) return;
    if (vigia) vigia.disconnect();
    try { if (box.open) box.close(); if (precisa && box.showModal) box.showModal(); else if (box.show) box.show(); else box.setAttribute('open', ''); }
    catch (e) { box.setAttribute('open', ''); }
    if (vigia) vigia.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  }
  function fechar(box) {
    if (vigia) { vigia.disconnect(); vigia = null; }
    try { if (box.open && box.close) box.close(); } catch (e) {}
    box.remove();
  }

  function iniciar() {
    // "Cookies" no rodapé e nos termos: só aparece quando a contagem está ligada; abre o aviso de novo para mudar a escolha.
    document.querySelectorAll('[data-cookies]').forEach(function (b) {
      b.hidden = false;
      b.addEventListener('click', function (e) { e.preventDefault(); aviso(); });
    });
    var c = escolha();
    if (c && junto && !doCookie()) noCookie(c); // quem já tinha respondido antes passa a valer também no blog
    if (c) {
      if (c === 'sim') carregar();
      // A conta ainda não sabe (respondeu antes de entrar, ou antes de existir esta parte): passa a saber.
      if (dentro()) daConta(function (v) { if (!v) naConta(c); });
      else depoisDeEntrar(function () { daConta(function (v) { if (!v && escolha() === c) naConta(c); }); });
      return;
    }
    // Este navegador ainda não sabe: pergunta à conta antes de mostrar o aviso.
    // Na tela de entrar não pergunta (pedido do Leo, dez/2026): quem vai entrar talvez já tenha respondido
    // na conta, e só dá para saber depois de entrar. Até lá, nada do Google carrega.
    depoisDeEntrar(function () {
      if (escolha()) return; // respondeu pelo rodapé enquanto isso
      daConta(function (v) {
        if (v) { guardar(v, false); if (v === 'sim') carregar(); }
        else if (!document.getElementById('cookiebar')) aviso();
      });
    });
  }
  // Página da árvore (index.html): a tela de entrar (#auth) e a árvore (#main) aparecem depois que o app.js pergunta ao servidor.
  // dentro(): a árvore está na tela (entrou, ou veio pelo link da família). Nas outras páginas (blog, termos, entrada) não há tela de entrar.
  function dentro() { var m = document.getElementById('main'); return !document.getElementById('auth') || (m && !m.hidden); }
  function depoisDeEntrar(cb) {
    if (dentro()) return cb();
    if (!window.MutationObserver) return;
    var ob = new MutationObserver(function () { if (dentro()) { ob.disconnect(); cb(); } });
    ob.observe(document.getElementById('main') || document.body, { attributes: true, attributeFilter: ['hidden'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
