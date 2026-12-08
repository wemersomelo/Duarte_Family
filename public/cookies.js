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
  function guardar(v) { try { localStorage.setItem(KEY, v); } catch (e) {} noCookie(v); }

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

  function aviso() {
    var velho = document.getElementById('cookiebar'); if (velho) velho.remove();
    var box = document.createElement('div');
    box.id = 'cookiebar'; box.className = 'cookiebar'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Contar visitas');
    box.innerHTML = '<p><b>Podemos contar as visitas?</b> Usamos o Google Analytics para saber quantas pessoas abrem o site e de que aparelho. ' +
      'Ele guarda cookies e manda ao Google dados do seu aparelho, nunca os nomes da família. Se você não quiser, o site funciona igual. ' +
      '<a href="/termos#cookies">Saiba mais</a></p>' +
      '<div class="cookiebtns"><button type="button" class="primary" data-cookiesim>Pode contar</button> <button type="button" class="primary" data-cookienao>Não, obrigado</button></div>';
    document.body.appendChild(box);
    box.querySelector('[data-cookiesim]').addEventListener('click', function () { guardar('sim'); box.remove(); carregar(); });
    box.querySelector('[data-cookienao]').addEventListener('click', function () {
      var antes = escolha(); guardar('nao'); box.remove(); apagarCookies();
      if (antes === 'sim' && carregado) location.reload(); // tira o Google desta página também
    });
  }

  function iniciar() {
    // "Cookies" no rodapé e nos termos: só aparece quando a contagem está ligada; abre o aviso de novo para mudar a escolha.
    document.querySelectorAll('[data-cookies]').forEach(function (b) {
      b.hidden = false;
      b.addEventListener('click', function (e) { e.preventDefault(); aviso(); });
    });
    var c = escolha();
    if (c && junto && !doCookie()) noCookie(c); // quem já tinha respondido antes passa a valer também no blog
    if (c === 'sim') carregar();
    else if (c !== 'nao') aviso();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
