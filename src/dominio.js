'use strict';
// Troca de endereço do site (domínio) sem atrapalhar quem já usa.
// DOMAIN é o endereço principal. DOMINIOS_ANTIGOS lista os outros endereços que
// continuam funcionando (separados por espaço ou vírgula), por exemplo o domínio antigo
// e o "www.". Quem abre uma página por um deles é levado para o mesmo caminho no
// endereço principal (302: o site não aparece em buscador, e 302 deixa voltar atrás
// sem o navegador ficar preso no endereço novo). Se a pessoa já tinha entrado na conta pelo endereço antigo,
// o login vai junto: o navegador não deixa um domínio ler os cookies do outro, então
// o servidor guarda os cookies por 2 minutos atrás de um código de uso único e o
// endereço novo os coloca de volta (/_passar/CÓDIGO).
// Pedidos que não são abertura de página (fetch da /api, fotos, arquivos do site) são
// atendidos normalmente no endereço antigo, para uma aba que já estava aberta não quebrar.
const crypto = require('crypto');

const PASSE_MS = 2 * 60 * 1000;
// Só os cookies do próprio site: sessão, link da família e pedido de acesso (do principal e de cada livro).
const COOKIE_OK = /^(sid|fam|pedido)(_[A-Z0-9]{4,8})?$/;
const DIAS = { sid: 60, fam: 30, pedido: 60 };

const hostSemPorta = h => String(h || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');

function criar({ domain = process.env.DOMAIN, antigos = process.env.DOMINIOS_ANTIGOS, secure = process.env.COOKIE_SECURE === '1' } = {}) {
  const principal = hostSemPorta(domain);
  const endereco = String(domain || '').trim().toLowerCase().replace(/\/+$/, ''); // com a porta, se tiver (teste no PC: localhost:3000)
  // No servidor (COOKIE_SECURE=1) sempre https; no PC, o mesmo protocolo do pedido (http).
  const destinoDe = (req, caminho) => `${secure ? 'https' : req.protocol}://${endereco}${caminho}`;
  const outros = new Set(String(antigos || '').split(/[\s,]+/).map(hostSemPorta).filter(h => h && h !== principal));
  const passes = new Map(); // código -> { cookies, para, expira }

  function limpar() { const agora = Date.now(); for (const [k, v] of passes) if (v.expira < agora) passes.delete(k); }

  function cookiesDoSite(req) {
    const out = [];
    (req.headers.cookie || '').split(';').forEach(c => {
      const i = c.indexOf('='); if (i <= 0) return;
      const nome = c.slice(0, i).trim(), valor = c.slice(i + 1).trim();
      if (COOKIE_OK.test(nome) && /^[A-Za-z0-9._%-]{1,200}$/.test(valor)) out.push([nome, valor]);
    });
    return out.slice(0, 20);
  }
  const abrePagina = req => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const modo = req.get('sec-fetch-mode');
    if (modo) return modo === 'navigate';
    return /text\/html/.test(req.get('accept') || ''); // navegador antigo, sem Sec-Fetch-Mode
  };
  // Caminho dentro do site: começa com uma barra só (nunca "//outro-site").
  const caminhoSeguro = p => (typeof p === 'string' && /^\/(?![/\\])/.test(p) && p.length < 2000) ? p : '/';

  function middleware(req, res, next) {
    if (!principal) return next();
    const host = hostSemPorta(req.get('host'));

    // Chegada no endereço novo com o login trazido do antigo.
    const m = /^\/_passar\/([a-f0-9]{48})$/.exec(req.path);
    if (m && host === principal) {
      limpar();
      const p = passes.get(m[1]);
      passes.delete(m[1]); // uso único
      res.set('Cache-Control', 'no-store');
      if (!p) return res.redirect(302, '/');
      res.setHeader('Set-Cookie', p.cookies.map(([nome, valor]) => {
        const livro = nome.includes('_') ? '/' + nome.split('_')[1] : '/';
        const dias = DIAS[nome.split('_')[0]];
        return `${nome}=${valor}; HttpOnly; SameSite=Lax; Path=${livro}; Max-Age=${dias * 86400}${secure ? '; Secure' : ''}`;
      }));
      return res.redirect(302, p.para);
    }

    if (!outros.has(host) || !abrePagina(req)) return next();
    const destino = caminhoSeguro(req.originalUrl);
    const cookies = cookiesDoSite(req);
    res.set('Cache-Control', 'no-store');
    if (!cookies.length) return res.redirect(302, destinoDe(req, destino));
    limpar();
    if (passes.size > 5000) return res.redirect(302, destinoDe(req, destino)); // muitos ao mesmo tempo: só leva, sem o login
    const codigo = crypto.randomBytes(24).toString('hex');
    passes.set(codigo, { cookies, para: destino, expira: Date.now() + PASSE_MS });
    return res.redirect(302, destinoDe(req, `/_passar/${codigo}`));
  }

  return { middleware, principal, outros };
}

module.exports = { criar };
