'use strict';
// Blog de dicas: como montar a árvore da família e pesquisar os antepassados.
// Só no site principal. Aberto para todos (e para o Google): é a porta de entrada de quem ainda não conhece o Dequem.
// A árvore e os livros das famílias continuam fechados. Por enquanto só o administrador escreve e publica.
//   /blog            lista dos textos publicados
//   /blog/SLUG       um texto
//   /blog/escrever   onde o administrador escreve (rascunho, publicar, tirar do ar)
//   /blog/img/ID     fotos do blog
//   /sitemap.xml     lista das páginas abertas, para o Google
// Com BLOG_HOST no .env (ex.: blog.dequem.com.br), o blog mora no próprio endereço: blog.../ é a lista e blog.../SLUG é um texto.
// Os endereços /blog e /blog/SLUG do site principal levam para lá (301). A tela de escrever continua no site principal,
// onde fica o login; rascunhos também (só o administrador vê). Qualquer outra página pedida no endereço do blog vai para o site principal.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const T = require('../public/blog-texto');

const esc = T.esc;
const MIMES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif' };
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dataBR = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`; };

const semPorta = h => String(h || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
const BLOG_HOST = () => semPorta(process.env.BLOG_HOST);
const secure = () => process.env.COOKIE_SECURE === '1';
const proto = req => secure() ? 'https' : req.protocol;
const porta = req => secure() ? '' : ((String(req.headers.host || '').match(/:\d+$/) || [''])[0]); // no PC: a mesma porta (3001)
const noBlog = req => !!BLOG_HOST() && semPorta(req.headers.host) === BLOG_HOST();
const blogOrigem = req => `${proto(req)}://${BLOG_HOST()}${porta(req)}`;
// Endereço do site principal, para quem está no endereço do blog (no PC: blog.localhost:3001 -> localhost:3001).
const principal = req => process.env.DOMAIN ? `${proto(req)}://${process.env.DOMAIN}` : `${proto(req)}://${String(req.headers.host || '').replace(/^[^.]+\./, '')}`;
// Endereços do site principal que nunca são texto do blog.
const RESERVADOS = ['escrever', 'img', 'entrar', 'termos', 'privacidade', 'comecar', 'livro', 'familia', 'convite', 'senha', 'ouvir', 'api', 'vendor', 'brand', 'fonts', 'blog'];
const ARQUIVOS = /^\/(style\.css|theme\.js|cookies\.js|blog\.js|blog-texto\.js|sw\.js|manifest\.webmanifest|fonts\/|brand\/|blog\/img\/)/;

// Vem antes de tudo (até dos livros por código): decide o que o endereço do blog mostra.
module.exports.host = function ({ db }) {
  return (req, res, next) => {
    if (!BLOG_HOST() || !['GET', 'HEAD'].includes(req.method)) return next();
    const p = req.path, qs = req.url.slice(req.path.length);
    if (noBlog(req)) {
      req.blogHost = true;
      if (ARQUIVOS.test(p) || p === '/robots.txt' || p === '/sitemap.xml') return next();
      if (p === '/') { req.url = '/blog' + qs; return next(); }
      const m = p.match(/^\/([a-z0-9-]{1,90})\/?$/);
      if (m && !RESERVADOS.includes(m[1])) { req.url = '/blog/' + m[1] + qs; return next(); }
      return res.redirect(302, principal(req) + req.originalUrl);
    }
    // Site principal: a lista e os textos publicados vão para o endereço do blog. Rascunho fica (o administrador vê aqui).
    if (p === '/blog' || p === '/blog/') return res.redirect(301, blogOrigem(req) + '/');
    const m = p.match(/^\/blog\/([a-z0-9-]{1,90})\/?$/);
    if (m && !RESERVADOS.includes(m[1]) && db.prepare("SELECT 1 FROM blog_posts WHERE slug=? AND status='publicado'").get(m[1])) return res.redirect(301, blogOrigem(req) + '/' + m[1]);
    next();
  };
};

module.exports.montar = function montarBlog({ app, db, dataDir, sharp, needAdmin, siteUrl, maxMb, log }) {
  const DIR = path.join(dataDir, 'uploads', 'blog');
  fs.mkdirSync(DIR, { recursive: true });
  const now = () => new Date().toISOString();
  const isAdmin = req => !!(req.user && req.user.role === 'admin');
  const imgUrl = id => `/blog/img/${id}`;
  const miniUrl = id => `/blog/img/${id}?mini=1`;
  const publico = res => res.set({ 'X-Robots-Tag': 'index, follow', 'Cache-Control': 'no-cache' });
  // Onde o blog mora: no endereço próprio (BLOG_HOST) ou em /blog do site principal.
  const raiz = req => BLOG_HOST() ? blogOrigem(req) : siteUrl(req) + '/blog';
  const fotosEm = req => BLOG_HOST() ? blogOrigem(req) : siteUrl(req);
  const L = req => req.blogHost ? '' : '/blog'; // começo dos links de texto nesta página
  const lista = req => L(req) || '/';
  const M = req => req.blogHost ? principal(req) : ''; // páginas do site principal (entrar, termos, pedir o livro)

  // ---------- páginas abertas ----------
  function pagina({ title, desc, canonical, image, body, robots = true, req }) {
    const canon = raiz(req) + (canonical || (BLOG_HOST() ? '/' : ''));
    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="color-scheme" content="light dark">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#F8EFE6">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${robots ? '' : '<meta name="robots" content="noindex">\n'}<link rel="canonical" href="${esc(canon)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Dequem">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(canon)}">
<meta property="og:image" content="${esc(fotosEm(req) + (image || '/brand/icon-512.png'))}">
<meta property="og:locale" content="pt_BR">
<link rel="icon" href="/brand/icon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/brand/icon-180.png">
<script src="/theme.js"></script>
<link rel="preload" href="/fonts/montserrat-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/merriweather-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
</head>
<body class="landing blogpage">
<header class="lphead">
  <div class="lpwrap lpheadrow">
    <a class="lpbrand" href="${lista(req)}"><img src="/brand/logo.png" alt="" class="lpbrandlogo"><span><b>Dequem</b><small>Genealogia</small></span></a>
    <nav class="blognav" aria-label="Menu"><a href="${M(req)}/">Conheça o Dequem</a>${isAdmin(req) ? '<a href="/blog/escrever">Escrever</a>' : ''}<a class="btn lpenter" href="${M(req)}${req.user ? '/' : '/entrar'}">${req.user ? 'Minha árvore' : 'Entrar no livro da família'}</a></nav>
  </div>
</header>
<main class="lp blog">
${body}
</main>
<footer class="lpfooter">
  <div class="lpwrap">
    <nav aria-label="Links do site">
      <a href="${M(req)}/">Conheça o Dequem</a>
      <a href="${lista(req)}">Dicas de genealogia</a>
      <a href="${M(req)}/termos">Termos e privacidade</a>
      <button type="button" class="link" data-cookies hidden>Cookies</button>
      <button type="button" class="link" data-themebtn>Tema</button>
    </nav>
    <p>Dequem · Genealogia. Ocê é fi dequem?</p>
  </div>
</footer>
<script src="/cookies.js"></script>
<script src="/blog.js"></script>
</body>
</html>`;
  }
  const sayBtn = rotulo => `<button type="button" class="say" data-blogsay aria-label="${esc(rotulo)}"></button>`;

  app.get(['/blog', '/blog/'], (req, res) => {
    const posts = db.prepare("SELECT slug,title,summary,cover,published_at FROM blog_posts WHERE status='publicado' ORDER BY published_at DESC").all();
    const lista = posts.length ? `<div class="bposts">${posts.map(p => `<article class="bcard">
  ${p.cover ? `<a href="${L(req)}/${esc(p.slug)}" tabindex="-1" aria-hidden="true"><img class="bcover" src="${miniUrl(p.cover)}" alt="" loading="lazy"></a>` : ''}
  <div class="bcardtxt">
    <h2><a href="${L(req)}/${esc(p.slug)}">${esc(p.title)}</a></h2>
    <p class="bdate">${esc(dataBR(p.published_at))}</p>
    ${p.summary ? `<p>${esc(p.summary)}</p>` : ''}
    <p class="bmore"><a href="${L(req)}/${esc(p.slug)}">Ler o texto</a> ${sayBtn('Ouvir o resumo')}</p>
  </div>
</article>`).join('\n')}</div>` : '<p class="bnone">Os primeiros textos estão sendo escritos. Volte daqui a pouco.</p>';
    publico(res).type('html').send(pagina({
      req, title: 'Dicas de genealogia · Dequem', canonical: '',
      desc: 'Dicas simples para montar a árvore da sua família e pesquisar os antepassados: conversar com os mais velhos, achar certidões, registros de igreja e imigração.',
      body: `<section class="bhead"><h1>Dicas de genealogia ${sayBtn('Ouvir')}</h1>
<p class="lplead">Como montar a árvore da família e pesquisar os antepassados, passo a passo, do jeito simples.</p></section>
${lista}
<section class="lpstory bcta"><h2>Comece a árvore da sua família</h2><p>O Dequem guarda as prosas dos mais velhos numa árvore da família, com fotos e lembranças. Cada família tem o seu livro, fechado.</p><p><a class="btn primary lpcta" href="${M(req)}/#pedir">Quero a árvore da minha família</a></p></section>`
    }));
  });

  app.get('/blog/escrever', (req, res) => {
    if (!isAdmin(req)) return res.redirect(302, '/entrar');
    res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, '..', 'public', 'blog-escrever.html'));
  });

  app.get('/blog/img/:id', (req, res) => {
    const im = /^[a-f0-9]{16}$/.test(req.params.id) && db.prepare('SELECT * FROM blog_images WHERE id=?').get(req.params.id);
    if (!im) return res.status(404).end();
    const file = req.query.mini && im.mini ? im.mini : im.file;
    res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Robots-Tag': 'all' }).type(path.extname(file)).sendFile(path.join(DIR, path.basename(file)));
  });

  app.get('/blog/:slug', (req, res, next) => {
    const p = db.prepare("SELECT * FROM blog_posts WHERE slug=? AND status<>'apagado'").get(String(req.params.slug));
    if (!p) return next();
    const rascunho = p.status !== 'publicado';
    if (rascunho && !isAdmin(req)) return next(); // rascunho: só o administrador vê
    if (rascunho) res.set('Cache-Control', 'no-store'); else publico(res);
    const autor = p.author_name ? `Por ${esc(p.author_name)} · ` : '';
    res.type('html').send(pagina({
      req, title: `${p.title} · Dequem`, desc: p.summary || p.title, canonical: '/' + p.slug, image: p.cover ? imgUrl(p.cover) : '', robots: !rascunho,
      body: `<article class="bpost">
${rascunho ? `<p class="bdraft">Rascunho: só você vê esta página. <a href="/blog/escrever#${p.id}">Voltar a escrever</a></p>` : ''}
<p class="bback"><a href="${lista(req)}">‹ Todas as dicas</a></p>
<h1>${esc(p.title)}</h1>
<p class="bdate">${autor}${esc(dataBR(p.published_at || p.updated_at || p.created_at))} · ${T.minutos(p.body)} min de leitura</p>
<p class="sayrow"><button type="button" class="say" data-blogsay="texto" aria-label="Ouvir o texto"></button> <span>Ouvir o texto</span></p>
${p.cover ? `<img class="bcoverbig" src="${imgUrl(p.cover)}" alt="">` : ''}
${p.summary ? `<p class="bsummary">${esc(p.summary)}</p>` : ''}
<div class="btext">
${T.html(p.body)}
</div>
</article>
<section class="lpstory bcta"><h2>Comece a árvore da sua família</h2><p>O Dequem guarda as prosas dos mais velhos numa árvore da família, com fotos e lembranças. Cada família tem o seu livro, fechado.</p><p><a class="btn primary lpcta" href="${M(req)}/#pedir">Quero a árvore da minha família</a></p></section>`
    }));
  });

  // Texto que não existe, ou rascunho visto por quem não entrou: página simples, em vez de "Cannot GET".
  app.get('/blog/:slug', (req, res) => {
    res.status(404).set('X-Robots-Tag', 'noindex').type('html').send(pagina({
      req, title: 'Texto não encontrado · Dequem', desc: 'Texto não encontrado.', canonical: '', robots: false,
      body: `<article class="bpost"><h1>Texto não encontrado</h1><p>Este texto não existe ou ainda não foi publicado.</p>${req.user ? '' : `<p>Se ele é seu e ainda é rascunho, <a href="${M(req)}/entrar?volta=${encodeURIComponent('/blog/' + T.slug(req.params.slug))}">entre na sua conta</a>. Depois de entrar, o texto abre sozinho.</p>`}<p><a href="${lista(req)}">Ver todas as dicas</a></p></article>`
    }));
  });

  // Para o Google achar as páginas abertas: a lista e cada texto publicado (nada de rascunho, nada da árvore).
  app.get('/sitemap.xml', (req, res, next) => {
    if (BLOG_HOST() && !req.blogHost) return res.redirect(301, blogOrigem(req) + '/sitemap.xml');
    const url = raiz(req);
    const posts = db.prepare("SELECT slug,updated_at,published_at FROM blog_posts WHERE status='publicado' ORDER BY published_at DESC").all();
    const item = (loc, mod) => `  <url><loc>${esc(url + loc)}</loc>${mod ? `<lastmod>${esc(String(mod).slice(0, 10))}</lastmod>` : ''}</url>`;
    res.type('application/xml').set('Cache-Control', 'no-cache').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[item(BLOG_HOST() ? '/' : '', posts[0] && (posts[0].updated_at || posts[0].published_at)), ...posts.map(p => item('/' + p.slug, p.updated_at || p.published_at))].join('\n')}
</urlset>`);
  });
  // No endereço do blog, o Google pode olhar tudo (a tela de escrever fica no site principal).
  app.get('/robots.txt', (req, res, next) => {
    if (!req.blogHost) return next();
    res.type('text/plain').send(`User-agent: *\nAllow: /\n\nSitemap: ${blogOrigem(req)}/sitemap.xml\n`);
  });

  // ---------- escrever (só o administrador) ----------
  const campos = b => ({
    title: String(b.title || '').trim().slice(0, 160),
    summary: String(b.summary || '').trim().slice(0, 400),
    body: String(b.body || '').slice(0, 100000),
    cover: /^[a-f0-9]{16}$/.test(String(b.cover || '')) ? String(b.cover) : ''
  });
  function slugLivre(base, id) {
    let s = T.slug(base), n = 2;
    while (RESERVADOS.includes(s) || db.prepare('SELECT 1 FROM blog_posts WHERE slug=? AND id<>?').get(s, id || 0)) s = `${T.slug(base).slice(0, 74)}-${n++}`;
    return s;
  }
  const saida = p => ({ id: p.id, slug: p.slug, title: p.title, summary: p.summary, body: p.body, cover: p.cover, status: p.status, createdAt: p.created_at, updatedAt: p.updated_at, publishedAt: p.published_at });

  app.get('/api/blog/posts', needAdmin, (req, res) => {
    res.json({ posts: db.prepare("SELECT * FROM blog_posts WHERE status<>'apagado' ORDER BY COALESCE(updated_at, created_at) DESC").all().map(saida) });
  });
  app.post('/api/blog/posts', needAdmin, (req, res) => {
    const c = campos(req.body || {});
    if (!c.title) return res.status(400).json({ error: 'Escreva o título.' });
    const t = now();
    const id = db.prepare('INSERT INTO blog_posts(slug,title,summary,body,cover,status,author_id,author_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(slugLivre(c.title), c.title, c.summary, c.body, c.cover, 'rascunho', req.user.id, req.user.name, t, t).lastInsertRowid;
    log(req, 'escreveu texto do blog', 'blog ' + id, { titulo: c.title });
    res.json({ post: saida(db.prepare('SELECT * FROM blog_posts WHERE id=?').get(id)) });
  });
  const acha = id => db.prepare("SELECT * FROM blog_posts WHERE id=? AND status<>'apagado'").get(Number(id));
  app.put('/api/blog/posts/:id', needAdmin, (req, res) => {
    const p = acha(req.params.id); if (!p) return res.status(404).json({ error: 'Texto não encontrado.' });
    const c = campos(req.body || {});
    if (!c.title) return res.status(400).json({ error: 'Escreva o título.' });
    // O endereço só muda enquanto é rascunho: depois de publicado, links já compartilhados continuam valendo.
    const slug = p.status === 'publicado' ? p.slug : slugLivre(c.title, p.id);
    db.prepare('UPDATE blog_posts SET slug=?,title=?,summary=?,body=?,cover=?,updated_at=? WHERE id=?').run(slug, c.title, c.summary, c.body, c.cover, now(), p.id);
    res.json({ post: saida(acha(p.id)) });
  });
  app.post('/api/blog/posts/:id/:acao(publicar|tirar|apagar)', needAdmin, (req, res) => {
    const p = acha(req.params.id); if (!p) return res.status(404).json({ error: 'Texto não encontrado.' });
    const acao = req.params.acao;
    if (acao === 'publicar') db.prepare("UPDATE blog_posts SET status='publicado', published_at=COALESCE(published_at, ?), updated_at=? WHERE id=?").run(now(), now(), p.id);
    if (acao === 'tirar') db.prepare("UPDATE blog_posts SET status='rascunho', updated_at=? WHERE id=?").run(now(), p.id);
    // Apagar: some do site e da lista, mas fica guardado no banco.
    if (acao === 'apagar') db.prepare("UPDATE blog_posts SET status='apagado', updated_at=? WHERE id=?").run(now(), p.id);
    log(req, { publicar: 'publicou texto do blog', tirar: 'tirou do ar texto do blog', apagar: 'apagou texto do blog' }[acao], 'blog ' + p.id, { titulo: p.title });
    res.json({ ok: true, post: acao === 'apagar' ? null : saida(acha(p.id)) });
  });

  // Fotos: girada conforme o celular, sem dados escondidos (GPS), no máximo 1600 px; e uma cópia pequena para a lista.
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxMb * 1024 * 1024, files: 1 }, fileFilter: (req, f, cb) => cb(null, !!MIMES[f.mimetype]) });
  app.post('/api/blog/imagens', needAdmin, (req, res) => {
    up.single('foto')(req, res, async err => {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Foto maior que ${maxMb} MB.` : 'Não foi possível enviar.' });
      if (!req.file) return res.status(400).json({ error: 'Escolha uma foto (JPG, PNG, WEBP ou HEIC).' });
      const id = crypto.randomBytes(8).toString('hex');
      let file = id + MIMES[req.file.mimetype], mini = '', mime = req.file.mimetype;
      try {
        if (sharp) {
          file = id + '.jpg'; mini = id + '-mini.jpg'; mime = 'image/jpeg';
          const base = sharp(req.file.buffer, { failOn: 'error' }).rotate();
          await base.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(path.join(DIR, file));
          await base.clone().resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toFile(path.join(DIR, mini));
        } else fs.writeFileSync(path.join(DIR, file), req.file.buffer);
      } catch {
        for (const f of [file, mini]) if (f) try { fs.unlinkSync(path.join(DIR, f)); } catch {}
        return res.status(400).json({ error: 'Este arquivo não parece ser uma foto.' });
      }
      db.prepare('INSERT INTO blog_images(id,file,mini,mime,created_by,created_at) VALUES(?,?,?,?,?,?)').run(id, file, mini, mime, req.user.id, now());
      res.json({ id, url: imgUrl(id) });
    });
  });
};
