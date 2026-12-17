'use strict';
// Blog de dicas: como montar a árvore da família e pesquisar os antepassados.
// Só no site principal. Aberto para todos (e para o Google): é a porta de entrada de quem ainda não conhece o Dequem.
// A árvore e os livros das famílias continuam fechados. Por enquanto só o administrador escreve e publica.
//   /blog            lista dos textos publicados
//   /blog/SLUG       um texto
//   /blog/escrever   onde o administrador escreve (rascunho, publicar, tirar do ar)
//   /blog/img/ID     fotos do blog
//   /sitemap.xml     lista das páginas abertas, para o Google
//   POST /api/blog/receber   recebe um .md pronto (o texto da semana) e guarda como RASCUNHO; nunca publica.
//                            Só com a chave BLOG_CHAVE do .env: Authorization: Bearer CHAVE.
// Com BLOG_HOST no .env (ex.: blog.dequem.com.br), o blog mora no próprio endereço: blog.../ é a lista e blog.../SLUG é um texto.
// Os endereços /blog e /blog/SLUG do site principal levam para lá (301). A tela de escrever continua no site principal,
// onde fica o login; rascunhos também (só o administrador vê). Qualquer outra página pedida no endereço do blog vai para o site principal.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const express = require('express');
const T = require('../public/blog-texto');

const esc = T.esc;
const MIMES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif' };
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dataBR = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`; };

// Palavras que podem ser preconceito, racismo ou ofensa: o comentário fica escondido até o administrador ler (não é apagado).
// Lista curta de propósito; o resto fica por conta do "Denunciar" e do administrador.
const SUSPEITAS = ['macaco', 'macaca', 'macacos', 'macacas', 'ticao', 'beicudo', 'beicuda', 'preto sujo', 'preta suja', 'preto imundo', 'raca inferior', 'sub raca', 'subraca',
  'cabelo ruim', 'viado', 'baitola', 'sapatao', 'traveco', 'retardado', 'retardada', 'mongoloide', 'judeu safado', 'nordestino burro', 'puta', 'caralho', 'vagabunda'];
const normal = t => ' ' + String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
const suspeita = t => { const n = normal(t); return SUSPEITAS.some(w => n.includes(' ' + w + ' ')); };
const semPorta = h => String(h || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
const BLOG_HOST = () => semPorta(process.env.BLOG_HOST);
// Seções da página do blog, pelo que o leitor quer fazer (ideia de dez/2026). A ordem aqui é a ordem na página.
const SECOES = [
  { id: 'comecar', curto: 'Conversar com a família', titulo: 'Começar a árvore e conversar com a família', sub: 'Por onde começar e o que perguntar aos mais velhos.' },
  { id: 'sobrenomes', curto: 'Sobrenomes', titulo: 'Entender os sobrenomes', sub: 'De onde vêm os nomes da família e por que eles mudam.' },
  { id: 'documentos', curto: 'Documentos', titulo: 'Encontrar documentos', sub: 'Cartório, igreja, arquivos e jornais: onde fica cada papel.' },
  { id: 'origens', curto: 'Origens', titulo: 'Origens da família', sub: 'Antepassados africanos, indígenas e de outros países.' },
  { id: 'memoria', curto: 'Memória', titulo: 'Guardar a memória', sub: 'Histórias e lembranças de quem veio antes.' }
];
// Seção dos textos que já estavam no ar, pelo começo do endereço (só quando a seção está vazia).
const SECAO_PADRAO = {
  comecar: ['o-que-perguntar-aos-avos', 'como-fazer-a-arvore-genealogica'],
  sobrenomes: ['origem-dos-sobrenomes', 'por-que-os-irmaos-do-seu-bisavo'],
  documentos: ['onde-encontrar-documentos', 'quando-o-sobrenome-some', 'antepassado-portugues', 'alem-do-cartorio'],
  origens: ['como-encontrar-antepassados-escravizados'],
  memoria: ['oce-e-fi-dequem']
};
const secure = () => process.env.COOKIE_SECURE === '1';
const proto = req => secure() ? 'https' : req.protocol;
const porta = req => secure() ? '' : ((String(req.headers.host || '').match(/:\d+$/) || [''])[0]); // no PC: a mesma porta (3001)
const noBlog = req => !!BLOG_HOST() && semPorta(req.headers.host) === BLOG_HOST();
const blogOrigem = req => `${proto(req)}://${BLOG_HOST()}${porta(req)}`;
// Endereço do site principal, para quem está no endereço do blog (no PC: blog.localhost:3001 -> localhost:3001).
const principal = req => process.env.DOMAIN ? `${proto(req)}://${process.env.DOMAIN}` : `${proto(req)}://${String(req.headers.host || '').replace(/^[^.]+\./, '')}`;
// Endereços do site principal que nunca são texto do blog.
const RESERVADOS = ['escrever', 'comentar', 'parcerias', 'img', 'entrar', 'termos', 'privacidade', 'comecar', 'livro', 'familia', 'convite', 'senha', 'ouvir', 'api', 'vendor', 'brand', 'fonts', 'blog'];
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
      if (m && (!RESERVADOS.includes(m[1]) || m[1] === 'parcerias')) { req.url = '/blog/' + m[1] + qs; return next(); }
      return res.redirect(302, principal(req) + req.originalUrl);
    }
    // Site principal: a lista e os textos publicados vão para o endereço do blog. Rascunho fica (o administrador vê aqui).
    if (p === '/blog' || p === '/blog/') return res.redirect(301, blogOrigem(req) + '/');
    if (p === '/blog/parcerias') return res.redirect(301, blogOrigem(req) + '/parcerias');
    const m = p.match(/^\/blog\/([a-z0-9-]{1,90})\/?$/);
    if (m && !RESERVADOS.includes(m[1]) && db.prepare("SELECT 1 FROM blog_posts WHERE slug=? AND status='publicado'").get(m[1])) return res.redirect(301, blogOrigem(req) + '/' + m[1]);
    next();
  };
};

module.exports.montar = function montarBlog({ app, db, dataDir, sharp, needAdmin, siteUrl, maxMb, log, dominioComum = () => '', contato = () => process.env.LEGAL_EMAIL || '' }) {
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
  function pagina({ title, desc, canonical, image, body, robots = true, req, head = '' }) {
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
${head}<link rel="icon" href="/brand/icon-32.png" type="image/png" sizes="32x32">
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
      <a href="${lista(req)}">Blog</a>
      <a href="${L(req)}/parcerias">Parcerias</a>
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
  // Ouvir em voz alta. Com texto: o rótulo do botão muda (Pausar, Continuar) e a linha ao lado diz o que está acontecendo.
  const sayBtn = rotulo => `<button type="button" class="say" data-blogsay aria-label="${esc(rotulo)}"></button>`;
  const sayTexto = (rotulo, extra = '') => `<button type="button" class="say saycomtexto" data-blogsay${extra}><span class="saytxt">${esc(rotulo)}</span></button><span class="saystatus" role="status" aria-live="polite"></span>`;

  // Enquadramento da capa escolhido ao escrever (arrastando a foto): o corte guarda esse ponto.
  const posicao = p => { const f = foco(p.cover_focus); return f ? ` style="object-position:${f.replace(' ', '% ')}%"` : ''; };
  // Partilhar: só links (nada de script de rede social na página). No celular, o botão "Partilhar" abre o menu do próprio aparelho.
  function partilhar(req, p) {
    const url = raiz(req) + '/' + p.slug, u = encodeURIComponent(url), t = encodeURIComponent(p.title);
    return `<section class="bpartilha" aria-labelledby="bPartTit"><h2 id="bPartTit">Gostou? Mande para a família</h2>
<p class="bpartbtns"><a class="btn bwhats" href="https://wa.me/?text=${t}%20${u}" target="_blank" rel="noopener">WhatsApp</a>
<a class="btn" href="https://www.facebook.com/sharer/sharer.php?u=${u}" target="_blank" rel="noopener">Facebook</a>
<a class="btn" href="mailto:?subject=${t}&amp;body=${u}">E-mail</a>
<button type="button" class="btn" data-copiar="${esc(url)}">Copiar o link</button>
<button type="button" class="btn" data-partilhar="${esc(url)}" data-titulo="${esc(p.title)}" hidden>Partilhar...</button></p></section>`;
  }
  // Comentários (como num fórum): aparecem na hora, com respostas (um nível, para ler fácil no celular) e "Denunciar".
  // Preconceito, racismo ou ofensa: o administrador apaga; palavra suspeita ou 3 denúncias escondem até ele ler.
  function comentarios(req, p) {
    const todos = db.prepare("SELECT id,parent_id,nome,texto,created_at FROM blog_comentarios WHERE post_id=? AND status='aprovado' ORDER BY id").all(p.id);
    const raiz = todos.filter(c => !c.parent_id || !todos.some(x => x.id === c.parent_id));
    const um = (c, resp) => `<li id="c${c.id}"><p class="bcomquem"><b>${esc(c.nome)}</b> <small>${esc(dataBR(c.created_at))}</small></p>${c.texto.split(/\n+/).map(x => `<p>${esc(x)}</p>`).join('')}
<p class="bcomacoes">${resp ? `<button type="button" class="link" data-responder="${c.id}" data-nome="${esc(c.nome)}">Responder</button>` : ''}<button type="button" class="link" data-denunciar="${c.id}">Denunciar</button></p>`;
    const lista = raiz.map(c => {
      const filhos = todos.filter(x => x.parent_id === c.id);
      return um(c, true) + (filhos.length ? `<ol class="bcomresp">${filhos.map(f => um(f, false) + '</li>').join('')}</ol>` : '') + '</li>';
    }).join('');
    return `<section class="bcomentarios" id="comentarios" aria-labelledby="bComTit"><h2 id="bComTit">${todos.length ? `Comentários (${todos.length})` : 'Comentários'}</h2>
${todos.length ? `<ol class="bcomlista">${lista}</ol>` : '<p class="note">Ainda não tem comentário. Conte o que achou, ou uma história da sua família.</p>'}
${(() => {
  const l = leitorDe(req);
  if (l && l.bloqueado) return '<p class="note">Esta conta não pode mais comentar no blog.</p>';
  if (!l) return `<div class="bcomentrar">
  <p><b>Para comentar, entre na sua conta.</b> Comentar é para quem tem o livro da família no Dequem.</p>
  <p class="bcomentrarbtns"><a class="btn primary" href="${M(req)}/blog/comentar/${esc(p.slug)}">Entrar</a> <a class="btn" href="${M(req)}/comecar">Criar conta</a></p>
  <details class="bcomoutro"><summary>Sua conta é do livro de outra família?</summary>
  <form class="bcomform" data-leitor>
  <div data-passo="1">
    <label class="f">E-mail da sua conta<input name="email" type="email" maxlength="160" autocomplete="email" inputmode="email"></label>
    <label class="bhp" aria-hidden="true">Não preencha<input name="site" tabindex="-1" autocomplete="off"></label>
    <p><button type="submit" class="primary">Receber o código no e-mail</button></p>
  </div>
  <div data-passo="2" hidden>
    <p>Se <b data-leitoremail></b> tem conta num livro, o código de 6 números chega em instantes. Confira também a caixa de spam.</p>
    <label class="f">Código<input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>
    <p><button type="submit" class="primary">Entrar</button> <button type="button" class="link" data-outroemail>usar outro e-mail</button></p>
  </div>
  <p class="err" role="alert" data-comerro></p>
  </form></details>
  <p class="note">Tolerância zero com discriminação e racismo. <a href="${M(req)}/termos#blog">Saiba mais</a></p>
</div>`;
  return `<form class="bcomform" data-comentar="${p.id}">
  <p class="bcomaresp" data-aresp hidden>Respondendo a <b data-arespnome></b>. <button type="button" class="link" data-semresp>não responder</button></p>
  <input type="hidden" name="parent" value="">
  <p class="bcomcomo">Comentando como <b>${esc(l.nome)}</b>. <button type="button" class="link" data-leitorsair>sair</button></p>
  <label class="f">Comentário<textarea name="texto" rows="4" maxlength="2000" required></textarea></label>
  <label class="bhp" aria-hidden="true">Não preencha<input name="site" tabindex="-1" autocomplete="off"></label>
  <p class="note">Seu nome e o comentário aparecem na hora, abertos para todos. Tolerância zero com discriminação e racismo: o comentário é retirado, e racismo é crime no Brasil. Não escreva telefone, endereço nem dados de pessoas vivas. <a href="${M(req)}/termos#blog">Saiba mais</a></p>
  <p class="err" role="alert" data-comerro></p>
  <p><button type="submit" class="primary">Enviar comentário</button></p>
</form>`;
})()}</section>`;
  }
  function sobreAutor(p) {
    const a = autorDe(p.author_id);
    if (!a || !a.mostrar || !a.nome) return '';
    const foto = fotoAutorUrl(p.author_id);
    return `<aside class="bautor" aria-label="Sobre o autor">${foto ? `<img src="${foto}" alt="${esc(a.nome)}" loading="lazy">` : ''}<div><p class="bautorkicker">Sobre o autor</p><h2>${esc(a.nome)}</h2>${a.sobre ? a.sobre.split(/\n+/).map(x => `<p>${esc(x)}</p>`).join('') : ''}</div></aside>`;
  }
  app.get(['/blog', '/blog/'], (req, res) => {
    const posts = db.prepare("SELECT slug,title,summary,cover,cover_focus,published_at,secao,destaque FROM blog_posts WHERE status='publicado' ORDER BY published_at DESC").all();
    const novo = p => p.published_at && Date.now() - Date.parse(p.published_at) < 7 * 864e5 ? ' <span class="bnovo">Novo</span>' : '';
    // Três jeitos de mostrar a página, para o Leo experimentar antes de escolher (dez/2026): ?visual=a, b ou c.
    // A: grade de hoje + "Novo por aqui? Comece por..."; B: destaque grande no topo + grade; C: destaque grande + lista.
    // Em todos, os assuntos são botões acima dos textos: tocar mostra só os daquele assunto (public/blog.js).
    const visual = ['a', 'b', 'c'].includes(String(req.query.visual || '')) ? String(req.query.visual) : 'b';
    const curto = id => (SECOES.find(sc => sc.id === id) || {}).curto || '';
    const cartao = (p, { h = 'h2', cls = '', grande = false, tag = false } = {}) => `<article class="bcard${cls}" data-secao="${esc(p.secao || '')}">
  ${p.cover ? `<a href="${L(req)}/${esc(p.slug)}" tabindex="-1" aria-hidden="true"><img class="bcover" src="${grande ? imgUrl(p.cover) : miniUrl(p.cover)}" alt=""${grande ? '' : ' loading="lazy"'}${posicao(p)}></a>` : ''}
  <div class="bcardtxt">
    ${grande ? '<p class="bkicker">Comece por aqui</p>' : tag && curto(p.secao) ? `<p class="btag">${esc(curto(p.secao))}</p>` : ''}
    <${h}><a href="${L(req)}/${esc(p.slug)}">${esc(p.title)}</a></${h}>
    <p class="bdate">${esc(dataBR(p.published_at))}${novo(p)}</p>
    ${p.summary ? `<p class="bresumo">${esc(p.summary)}</p>` : ''}
    <p class="bmore"><a href="${L(req)}/${esc(p.slug)}">Ler o texto</a> ${sayTexto('Ouvir o resumo')}</p>
  </div>
</article>`;
    const dest = posts.find(p => p.destaque);
    const usados = SECOES.filter(sc => posts.some(p => p.secao === sc.id));
    const chips = usados.length > 1 ? `<div class="bchips" role="group" aria-label="Assuntos"><button type="button" class="on" data-assunto="" aria-pressed="true">Todos</button>${usados.map(sc => `<button type="button" data-assunto="${sc.id}" aria-pressed="false">${esc(sc.curto)}</button>`).join('')}</div>` : '';
    // O destaque fica no topo; na lista ele só aparece quando se escolhe o assunto dele (.eh-dest).
    const itens = (o) => posts.map(p => cartao(p, { ...o, cls: (o.cls || '') + (p === dest && visual !== 'a' ? ' eh-dest' : '') })).join('\n');
    const comece = dest ? (visual === 'a'
      ? `<p class="bcomece">Novo por aqui? Comece por <a href="${L(req)}/${esc(dest.slug)}">${esc(dest.title.split(':')[0])}</a>.</p>`
      : cartao(dest, { cls: ' bhero', grande: true })) : '';
    const lista = !posts.length ? '<p class="bnone">Os primeiros textos estão sendo escritos. Volte daqui a pouco.</p>'
      : `<div class="bvisual-${visual}">${comece}${chips}<div class="${visual === 'c' ? 'blista' : 'bposts'}" data-filtro="">${itens(visual === 'c' ? { h: 'h3', cls: ' bitem', tag: true } : { tag: visual === 'a' })}</div></div>`;
    publico(res).type('html').send(pagina({
      req, title: 'Blog do Dequem · Dicas de genealogia', canonical: '',
      desc: 'Do “ocê é fi dequem?” à árvore da família: dicas, documentos e histórias para encontrar seus antepassados e guardar a memória de quem veio antes.',
      body: `<section class="bhead"><h1>Blog do Dequem ${sayBtn('Ouvir a apresentação')}</h1>
<p class="saystatus" role="status" aria-live="polite"></p>
<p class="lplead">Do “ocê é fi dequem?” à árvore da família: dicas, documentos e histórias para encontrar seus antepassados e guardar a memória de quem veio antes.</p></section>
${lista}
<section class="lpstory bcta"><h2>Comece a árvore da sua família</h2><p>O Dequem guarda as prosas dos mais velhos numa árvore da família, com fotos e lembranças. Cada família tem o seu livro, fechado.</p><p><a class="btn primary lpcta" href="${M(req)}/#pedir">Quero a árvore da minha família</a></p></section>`
    }));
  });

  app.get('/blog/escrever', (req, res) => {
    if (!isAdmin(req)) return res.redirect(302, '/entrar');
    res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, '..', 'public', 'blog-escrever.html'));
  });

  // Foto do autor: sempre a foto de perfil da ficha dele na árvore (trocou lá, troca aqui). Sai uma cópia limpa,
  // quadrada e pequena (sem GPS); a original da árvore continua fechada. Só aparece quando o autor ligou "Mostrar".
  const fotoPerfil = uid => {
    const p = fichaDe(uid), f = p && p.photo_file_id ? db.prepare('SELECT * FROM files WHERE id=?').get(p.photo_file_id) : null;
    return f && /^image\//.test(f.mime) && /^[\w-]+$/.test(f.id) && fs.existsSync(path.join(dataDir, 'uploads', path.basename(f.stored_name))) ? f : null;
  };
  const fotoAutorUrl = uid => { const f = fotoPerfil(uid); return f ? `/blog/img/autor/${uid}?v=${f.id}` : ''; };
  app.get('/blog/img/autor/:uid', async (req, res) => {
    const uid = Number(req.params.uid) || 0, a = autorDe(uid);
    if (!(a && a.mostrar) && !isAdmin(req)) return res.status(404).end();
    const f = fotoPerfil(uid); if (!f || !sharp) return res.status(404).end();
    const out = path.join(DIR, `autor-${f.id}.jpg`);
    try {
      if (!fs.existsSync(out)) await sharp(fs.readFileSync(path.join(dataDir, 'uploads', path.basename(f.stored_name))), { failOn: 'error' }).rotate().resize({ width: 400, height: 400, fit: 'cover', position: 'attention' }).jpeg({ quality: 80 }).toFile(out);
    } catch { return res.status(404).end(); }
    res.set({ 'Cache-Control': req.query.v === f.id ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Robots-Tag': 'all' }).type('jpg').sendFile(out);
  });
  app.get('/blog/img/:id', (req, res) => {
    const im = /^[a-f0-9]{16}$/.test(req.params.id) && db.prepare('SELECT * FROM blog_images WHERE id=?').get(req.params.id);
    if (!im) return res.status(404).end();
    const file = req.query.mini && im.mini ? im.mini : im.file;
    res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Robots-Tag': 'all' }).type(path.extname(file)).sendFile(path.join(DIR, path.basename(file)));
  });

  // Parcerias e textos de convidados (guest post). Link pago vai marcado como patrocinado (rel="sponsored"), como o Google pede.
  app.get('/blog/parcerias', (req, res) => {
    const email = process.env.PARCERIAS_EMAIL || contato();
    publico(res);
    res.type('html').send(pagina({
      req, title: 'Parcerias e textos de convidados · Blog do Dequem', canonical: '/parcerias',
      desc: 'Parcerias e textos de convidados no blog do Dequem: genealogia, história de família e memória. Como propor e as regras.',
      body: `<article class="bpost bparcerias"><h1>Parcerias e textos de convidados</h1>
<p class="bsummary">O blog do Dequem fala de genealogia, história de família e memória, para quem quer encontrar os antepassados e guardar as lembranças de quem veio antes.</p>
<div class="btext">
<h2>O que aceitamos</h2>
<ul><li><strong>Textos de convidados</strong> (guest post) sobre árvore genealógica, cartórios e registros de igreja, imigração, arquivos, sobrenomes, história das famílias e das cidades.</li>
<li><strong>Parcerias</strong> com arquivos, pesquisadores, genealogistas, museus, associações e serviços ligados à história da família.</li></ul>
<h2>Regras</h2>
<ul><li>Texto original, em português, útil de verdade para quem pesquisa a família. A gente lê, pode pedir ajustes e escolhe o que entra.</li>
<li>Tolerância zero com discriminação e racismo.</li>
<li>Não publicamos apostas, remédios, empréstimos, criptomoedas nem conteúdo enganoso.</li>
<li><strong>Link pago ou de parceria comercial vai marcado como patrocinado</strong>, como o Google pede, e o texto avisa o leitor. Isso não muda: é bom para quem lê e para o seu site.</li></ul>
<h2>Como propor</h2>
${email ? `<p>Mande um e-mail para <a href="mailto:${esc(email)}?subject=${encodeURIComponent('Parceria no blog do Dequem')}">${esc(email)}</a> com o seu nome, o seu site e a ideia do texto ou da parceria. A gente responde em poucos dias.</p>` : '<p>Escreva pelo contato que está nos <a href="' + M(req) + '/termos">termos</a>.</p>'}
</div></article>`
    }));
  });
  // "Entrar" para comentar: passa pelo site principal (onde a conta está) e volta para os comentários do texto, já entrado.
  app.get('/blog/comentar/:slug', (req, res) => {
    const slug = T.slug(req.params.slug);
    if (!req.user) return res.redirect(302, '/entrar?volta=' + encodeURIComponent('/blog/comentar/' + slug));
    res.redirect(302, (BLOG_HOST() && !noBlog(req) ? blogOrigem(req) + '/' : '/blog/') + slug + '#comentarios');
  });
  // Para o Google: data e autor do texto (BlogPosting, schema.org). É só dado, o navegador não roda.
  // Sai só no texto publicado e só com o que a página já mostra (título, resumo, capa, nome do autor, datas).
  function marcacao(req, p, nomeAutor) {
    const url = raiz(req) + '/' + p.slug, pub = p.published_at || p.created_at, mud = p.updated_at || pub;
    const dado = {
      '@context': 'https://schema.org', '@type': 'BlogPosting',
      headline: p.title, description: p.summary || p.title, url, mainEntityOfPage: url, inLanguage: 'pt-BR',
      image: [fotosEm(req) + (p.cover ? imgUrl(p.cover) : '/brand/icon-512.png')],
      datePublished: pub, dateModified: mud,
      ...(nomeAutor ? { author: { '@type': 'Person', name: nomeAutor } } : {}),
      publisher: { '@type': 'Organization', name: 'Dequem', logo: { '@type': 'ImageObject', url: fotosEm(req) + '/brand/icon-512.png' } }
    };
    // "<" vira \u003c: nenhum texto consegue fechar a marca <script>.
    const json = JSON.stringify(dado).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return `<meta property="article:published_time" content="${esc(pub)}">
<meta property="article:modified_time" content="${esc(mud)}">
<script type="application/ld+json">${json}</script>
`;
  }
  app.get('/blog/:slug', (req, res, next) => {
    const p = db.prepare("SELECT * FROM blog_posts WHERE slug=? AND status<>'apagado'").get(String(req.params.slug));
    if (!p) return next();
    const rascunho = p.status !== 'publicado';
    if (rascunho && !isAdmin(req)) return next(); // rascunho: só o administrador vê
    if (rascunho) res.set('Cache-Control', 'no-store'); else publico(res);
    // "Por ..." embaixo do título: o nome de "Sobre o autor", se o autor escreveu um; senão, o nome da conta.
    const ap = autorDe(p.author_id), nomeAutor = (ap && ap.nome) || p.author_name;
    const autor = nomeAutor ? `Por ${esc(nomeAutor)} · ` : '';
    res.type('html').send(pagina({
      req, title: `${p.title} · Dequem`, desc: p.summary || p.title, canonical: '/' + p.slug, image: p.cover ? imgUrl(p.cover) : '', robots: !rascunho,
      head: rascunho ? '' : marcacao(req, p, nomeAutor),
      body: `<article class="bpost">
${rascunho ? `<p class="bdraft">Rascunho: só você vê esta página. <a href="/blog/escrever#${p.id}">Voltar a escrever</a></p>` : ''}
<p class="bback"><a href="${lista(req)}">‹ Voltar ao blog</a></p>
<h1>${esc(p.title)}</h1>
<p class="bdate">${autor}${esc(dataBR(p.published_at || p.updated_at || p.created_at))} · ${T.minutos(p.body)} min de leitura</p>
<p class="sayrow">${sayTexto('Ouvir o texto', '="texto"')}</p>
${p.cover ? `<img class="bcoverbig" src="${imgUrl(p.cover)}" alt=""${posicao(p)}>` : ''}
${p.summary ? `<p class="bsummary">${esc(p.summary)}</p>` : ''}
<div class="btext">
${T.html(p.body)}
</div>
${T.patrocinado(p.body) ? '<p class="note bpagonota">Este texto tem link patrocinado (pago), marcado como tal.</p>' : ''}
${rascunho ? '' : partilhar(req, p)}
${sobreAutor(p)}
${rascunho ? '' : comentarios(req, p)}
</article>
<section class="lpstory bcta"><h2>Comece a árvore da sua família</h2><p>O Dequem guarda as prosas dos mais velhos numa árvore da família, com fotos e lembranças. Cada família tem o seu livro, fechado.</p><p><a class="btn primary lpcta" href="${M(req)}/#pedir">Quero a árvore da minha família</a></p></section>`
    }));
  });

  // Texto que não existe, ou rascunho visto por quem não entrou: página simples, em vez de "Cannot GET".
  app.get('/blog/:slug', (req, res) => {
    const velho = db.prepare("SELECT p.slug FROM blog_slugs_antigos a JOIN blog_posts p ON p.id=a.post_id WHERE a.slug=? AND p.status='publicado'").get(T.slug(req.params.slug));
    if (velho) return res.redirect(301, L(req) + '/' + velho.slug);
    res.status(404).set('X-Robots-Tag', 'noindex').type('html').send(pagina({
      req, title: 'Texto não encontrado · Dequem', desc: 'Texto não encontrado.', canonical: '', robots: false,
      body: `<article class="bpost"><h1>Texto não encontrado</h1><p>Este texto não existe ou ainda não foi publicado.</p>${req.user ? '' : `<p>Se ele é seu e ainda é rascunho, <a href="${M(req)}/entrar?volta=${encodeURIComponent('/blog/' + T.slug(req.params.slug))}">entre na sua conta</a>. Depois de entrar, o texto abre sozinho.</p>`}<p><a href="${lista(req)}">Ver o blog</a></p></article>`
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
${[item(BLOG_HOST() ? '/' : '', posts[0] && (posts[0].updated_at || posts[0].published_at)), ...posts.map(p => item('/' + p.slug, p.updated_at || p.published_at)), item('/parcerias')].join('\n')}
</urlset>`);
  });
  // No endereço do blog, o Google pode olhar tudo (a tela de escrever fica no site principal).
  app.get('/robots.txt', (req, res, next) => {
    if (!req.blogHost) return next();
    res.type('text/plain').send(`User-agent: *\nAllow: /\n\nSitemap: ${blogOrigem(req)}/sitemap.xml\n`);
  });

  // ---------- escrever (só o administrador) ----------
  // "x y" em porcentagem, de 0 a 100; qualquer outra coisa vira o meio (vazio).
  const foco = v => { const m = String(v || '').match(/^(\d{1,3}(?:\.\d+)?) (\d{1,3}(?:\.\d+)?)$/); return m && +m[1] <= 100 && +m[2] <= 100 ? `${Math.round(+m[1])} ${Math.round(+m[2])}` : ''; };
  const campos = b => ({
    title: String(b.title || '').trim().slice(0, 160),
    summary: String(b.summary || '').trim().slice(0, 400),
    body: String(b.body || '').slice(0, 100000),
    cover: /^[a-f0-9]{16}$/.test(String(b.cover || '')) ? String(b.cover) : '',
    coverFocus: foco(b.coverFocus),
    coverHint: String(b.coverHint || '').replace(/\s+/g, ' ').trim().slice(0, 300), // capa sugerida, em palavras
    secao: SECOES.some(sc => sc.id === b.secao) || b.secao === 'outros' ? b.secao : '',
    destaque: b.destaque ? 1 : 0
  });
  // Endereço do texto a partir do título. Texto apagado não segura o endereço: ele passa para "endereço-ID".
  // Ao publicar, também o rascunho (por exemplo, uma cópia antiga do mesmo texto) cede o endereço. Só um texto
  // publicado mantém o seu: aí o novo ganha -2, -3...
  function slugLivre(base, id, publicando) {
    const quer = T.slug(base);
    const dono = db.prepare('SELECT id,status FROM blog_posts WHERE slug=? AND id<>?').get(quer, id || 0);
    if (!RESERVADOS.includes(quer) && dono && (dono.status === 'apagado' || (publicando && dono.status === 'rascunho'))) {
      let outro = `${quer.slice(0, 66)}-${dono.id}`; // o "-ID" pode já existir: acha um livre
      for (let k = 2; db.prepare('SELECT 1 FROM blog_posts WHERE slug=?').get(outro); k++) outro = `${quer.slice(0, 66)}-${dono.id}-${k}`;
      db.prepare('UPDATE blog_posts SET slug=? WHERE id=?').run(outro, dono.id);
      return quer;
    }
    let s = quer, n = 2;
    while (RESERVADOS.includes(s) || db.prepare('SELECT 1 FROM blog_posts WHERE slug=? AND id<>?').get(s, id || 0)) s = `${quer.slice(0, 74)}-${n++}`;
    return s;
  }
  // Endereço antigo de texto publicado (que mudou) leva para o novo, para links e o Google não se perderem.
  const guardaAntigo = (slug, id) => db.prepare('INSERT INTO blog_slugs_antigos(slug,post_id) VALUES(?,?) ON CONFLICT(slug) DO UPDATE SET post_id=excluded.post_id').run(slug, id);
  // Conserto (uma vez a cada início): texto publicado com "-2" porque uma cópia antiga segurava o endereço.
  for (const p of db.prepare("SELECT id,slug,title FROM blog_posts WHERE status='publicado'").all()) {
    const quer = T.slug(p.title); if (p.slug === quer || !p.slug.startsWith(quer + '-')) continue;
    const novo = slugLivre(p.title, p.id, true); if (novo !== quer) continue;
    guardaAntigo(p.slug, p.id); db.prepare('UPDATE blog_posts SET slug=? WHERE id=?').run(novo, p.id);
  }
  // Conserto dos textos publicados (a cada início; só mexe no que está quebrado, e guarda o texto de antes):
  // 1) sobra de foto sugerida (pedaço de linha com endereço de Unsplash etc. fora de um lugar de foto) sai, junto
  //    com as opções coladas nela; 2) link para outro texto do blog com endereço que não existe mais vai para o certo
  //    (endereço antigo guardado, ou o único texto publicado que tem as mesmas palavras).
  {
    const PARADAS = new Set(['a', 'o', 'as', 'os', 'e', 'de', 'da', 'do', 'das', 'dos', 'com', 'para', 'pra', 'um', 'uma', 'no', 'na', 'em']);
    const pubs = db.prepare("SELECT id,slug FROM blog_posts WHERE status='publicado'").all(), vivos = new Set(pubs.map(p => p.slug));
    const certo = slug => {
      if (vivos.has(slug) || RESERVADOS.includes(slug)) return null;
      const a = db.prepare("SELECT p.slug FROM blog_slugs_antigos a JOIN blog_posts p ON p.id=a.post_id WHERE a.slug=? AND p.status='publicado'").get(slug);
      if (a) return a.slug;
      const pal = slug.split('-').filter(w => w && !PARADAS.has(w) && !/^\d+$/.test(w)); if (pal.length < 2) return null;
      const acha = pubs.filter(p => pal.every(w => p.slug.split('-').includes(w)));
      return acha.length === 1 ? acha[0].slug : null;
    };
    const hosts = [BLOG_HOST(), process.env.DOMAIN && semPorta(process.env.DOMAIN)].filter(Boolean).map(h => h.replace(/[.]/g, '\\.')).join('|');
    const LINK = new RegExp(`\\]\\(((?:https?:\\/\\/(?:${hosts || 'x^'}))?(?:\\/blog)?\\/)([a-z0-9-]{2,90})(#[^)\\s]*)?\\)`, 'g');
    db.exec(`CREATE TABLE IF NOT EXISTS blog_posts_antes (id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL, body TEXT, motivo TEXT, created_at TEXT NOT NULL)`);
    for (const p of db.prepare("SELECT id,body FROM blog_posts WHERE status='publicado'").all()) {
      const linhas = String(p.body || '').split('\n'), FONTE_L = /\]\(https:\/\/(images\.unsplash\.com|images\.pexels\.com|cdn\.pixabay\.com|upload\.wikimedia\.org)\//i;
      const VAGA_L = l => /^!\[[^\]]*\]\(https:\/\//.test(l.trim()) && FONTE_L.test(l) && T.listaVagas(l.trim()).length === 1;
      const tira = new Set();
      linhas.forEach((l, i) => { if (FONTE_L.test(l) && !VAGA_L(l)) tira.add(i); });
      for (const i of [...tira]) { for (let k = i + 1; k < linhas.length && VAGA_L(linhas[k]); k++) tira.add(k); for (let k = i - 1; k >= 0 && VAGA_L(linhas[k]); k--) tira.add(k); }
      let body = linhas.filter((_, i) => !tira.has(i)).join('\n').replace(/\n{3,}/g, '\n\n');
      body = body.replace(LINK, (m, pre, slug, h) => { const c = certo(slug); return c ? `](${pre}${c}${h || ''})` : m; });
      if (body !== p.body) {
        db.prepare('INSERT INTO blog_posts_antes(post_id,body,motivo,created_at) VALUES(?,?,?,?)').run(p.id, p.body, 'conserto: sobra de foto sugerida ou link antigo', now());
        db.prepare('UPDATE blog_posts SET body=? WHERE id=?').run(body, p.id);
      }
    }
  }
  // Revisões de texto já publicado (src/blog-revisoes.json): troca trechos exatos, por exemplo um link que parou de abrir.
  // Só mexe se o trecho de antes ainda está lá (e, quando só acrescenta, se o novo ainda não está); as fotos e o endereço não mudam; o texto de antes fica guardado.
  {
    let revs = []; try { revs = require('./blog-revisoes.json'); } catch { revs = []; }
    const porSlug = {}; for (const r of revs) (porSlug[r.slug] ||= []).push(r);
    for (const [slug, lista] of Object.entries(porSlug)) {
      const p = db.prepare("SELECT id,body FROM blog_posts WHERE slug=? AND status='publicado'").get(slug); if (!p) continue;
      let body = String(p.body || '').replace(/\r\n?/g, '\n'), feitas = 0;
      for (const r of lista) if (body.includes(r.antes) && !(r.depois.includes(r.antes) && body.includes(r.depois))) { body = body.replace(r.antes, () => r.depois); feitas++; }
      if (!feitas) continue;
      db.prepare('INSERT INTO blog_posts_antes(post_id,body,motivo,created_at) VALUES(?,?,?,?)').run(p.id, p.body, 'revisão: links trocados', now());
      db.prepare('UPDATE blog_posts SET body=?, updated_at=? WHERE id=?').run(body, now(), p.id);
      console.log(`blog: ${feitas} trecho(s) revisto(s) em ${slug}`);
    }
  }
  // Seções da página do blog: textos sem seção escolhida ganham a do assunto (pelo endereço); o ponto de partida
  // ("Comece por aqui") começa com "O que perguntar aos avós", escolha do Leo (dez/2026). Depois, quem escreve troca.
  const destacar = id => db.transaction(() => { db.prepare('UPDATE blog_posts SET destaque=0 WHERE destaque=1 AND id<>?').run(id); db.prepare('UPDATE blog_posts SET destaque=1 WHERE id=?').run(id); })();
  const secaoPadrao = slug => { for (const [id, ini] of Object.entries(SECAO_PADRAO)) if (ini.some(x => slug.startsWith(x))) return id; return ''; };
  for (const p of db.prepare("SELECT id,slug FROM blog_posts WHERE COALESCE(secao,'')=''").all()) { const sc = secaoPadrao(p.slug); if (sc) db.prepare('UPDATE blog_posts SET secao=? WHERE id=?').run(sc, p.id); }
  if (!db.prepare("SELECT 1 FROM settings WHERE key='blog:destaque-inicial'").get()) {
    const av = db.prepare("SELECT id FROM blog_posts WHERE slug LIKE 'o-que-perguntar-aos-avos%' AND status='publicado' ORDER BY id LIMIT 1").get();
    if (av) { if (!db.prepare('SELECT 1 FROM blog_posts WHERE destaque=1').get()) destacar(av.id); db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('blog:destaque-inicial','1')").run(); }
  }
  const saida = p => ({ id: p.id, slug: p.slug, title: p.title, summary: p.summary, body: p.body, cover: p.cover, coverHint: p.cover_hint || '', coverFocus: p.cover_focus || '', secao: p.secao || '', destaque: !!p.destaque, status: p.status, createdAt: p.created_at, updatedAt: p.updated_at, publishedAt: p.published_at });

  app.get('/api/blog/posts', needAdmin, (req, res) => {
    res.json({ posts: db.prepare("SELECT * FROM blog_posts WHERE status<>'apagado' ORDER BY COALESCE(updated_at, created_at) DESC").all().map(saida), secoes: SECOES });
  });
  app.post('/api/blog/posts', needAdmin, (req, res) => {
    const c = campos(req.body || {});
    if (!c.title) return res.status(400).json({ error: 'Escreva o título.' });
    const t = now();
    const id = db.prepare('INSERT INTO blog_posts(slug,title,summary,body,cover,cover_focus,cover_hint,secao,status,author_id,author_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(slugLivre(c.title), c.title, c.summary, c.body, c.cover, c.coverFocus, c.coverHint, c.secao, 'rascunho', req.user.id, req.user.name, t, t).lastInsertRowid;
    if (c.destaque) destacar(id);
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
    db.prepare('UPDATE blog_posts SET slug=?,title=?,summary=?,body=?,cover=?,cover_focus=?,cover_hint=?,secao=?,updated_at=? WHERE id=?').run(slug, c.title, c.summary, c.body, c.cover, c.coverFocus, c.coverHint, c.secao, now(), p.id);
    if (c.destaque) destacar(p.id); else if (p.destaque) db.prepare('UPDATE blog_posts SET destaque=0 WHERE id=?').run(p.id);
    res.json({ post: saida(acha(p.id)) });
  });
  app.post('/api/blog/posts/:id/:acao(publicar|tirar|apagar)', needAdmin, (req, res) => {
    const p = acha(req.params.id); if (!p) return res.status(404).json({ error: 'Texto não encontrado.' });
    const acao = req.params.acao;
    if (acao === 'publicar') {
      const falta = T.pendencias(p.title, p.summary, p.body);
      if (falta.length) return res.status(400).json({ error: 'Ainda falta preencher: ' + falta.slice(0, 3).join(' / '), falta });
    }
    if (acao === 'publicar') {
      // Só troca "-2" pelo endereço do título quando ele está livre (ou com cópia apagada ou rascunho antigo).
      const quer = T.slug(p.title);
      let slug = p.slug;
      if (p.status !== 'publicado' && slug !== quer && slug.startsWith(quer + '-')) { slug = slugLivre(p.title, p.id, true); if (slug !== quer) slug = p.slug; }
      if (slug !== p.slug && p.published_at) guardaAntigo(p.slug, p.id);
      db.prepare("UPDATE blog_posts SET status='publicado', slug=?, published_at=COALESCE(published_at, ?), updated_at=? WHERE id=?").run(slug, now(), now(), p.id);
      if (!p.secao && secaoPadrao(slug)) db.prepare('UPDATE blog_posts SET secao=? WHERE id=?').run(secaoPadrao(slug), p.id);
    }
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
      const id = await guardaFoto(req.file.buffer, req.file.mimetype, req.user.id);
      if (!id) return res.status(400).json({ error: 'Este arquivo não parece ser uma foto.' });
      res.json({ id, url: imgUrl(id) });
    });
  });
  async function guardaFoto(buffer, tipo, userId) {
    const id = crypto.randomBytes(8).toString('hex');
    let file = id + (MIMES[tipo] || '.jpg'), mini = '', mime = tipo;
    try {
      if (sharp) {
        file = id + '.jpg'; mini = id + '-mini.jpg'; mime = 'image/jpeg';
        const base = sharp(buffer, { failOn: 'error' }).rotate();
        await base.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(path.join(DIR, file));
        await base.clone().resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toFile(path.join(DIR, mini));
      } else fs.writeFileSync(path.join(DIR, file), buffer);
    } catch {
      for (const f of [file, mini]) if (f) try { fs.unlinkSync(path.join(DIR, f)); } catch {}
      return '';
    }
    db.prepare('INSERT INTO blog_images(id,file,mini,mime,created_by,created_at) VALUES(?,?,?,?,?,?)').run(id, file, mini, mime, userId, now());
    return id;
  }

  // ---------- quem comenta: só quem tem conta num livro ----------
  // Escolha do Leo: comentar é para quem tem conta num livro de família (o principal ou um livro por código), para
  // incentivar a começar o livro. No blog a pessoa entra com o e-mail da conta e um código de 6 números (10 min,
  // 5 tentativas); o cookie "leitor" vale só no blog e não abre livro nenhum. Entrado no site principal, comenta direto.
  const mail = require('./mail'), BRAND = require('./brand');
  const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
  const LEITOR_DIAS = 180;
  const lerCookies = (req, nome) => [...String(req.headers.cookie || '').matchAll(new RegExp('(?:^|;\\s*)' + nome + '=([^;]+)', 'g'))].map(m => { try { return decodeURIComponent(m[1]); } catch { return ''; } }).filter(Boolean);
  const sessaoLeitor = tk => db.prepare('SELECT l.* FROM blog_sessoes s JOIN blog_leitores l ON l.id=s.leitor_id WHERE s.token=? AND s.expires>?').get(hash(tk), Date.now()) || null;
  function leitorDe(req) {
    if (req._leitor !== undefined) return req._leitor;
    let l = null;
    for (const tk of lerCookies(req, 'leitor')) if (!l) l = sessaoLeitor(tk);
    if (!l && req.user && req.user.email) l = leitorDaConta(req.user);
    return (req._leitor = l);
  }
  // Entrou no livro, entrou no blog (escolha do Leo): com o blog em endereço próprio (BLOG_HOST), o site principal
  // põe o cookie "leitor" no domínio comum (.dequem.com.br), e o blog já reconhece a pessoa. Chamado a cada pedido
  // de quem está entrado no site principal; só age quando falta o cookie.
  function leitorDaConta(u) {
    const email = String(u.email || '').toLowerCase();
    let l = db.prepare('SELECT * FROM blog_leitores WHERE email=?').get(email);
    if (!l) l = db.prepare('SELECT * FROM blog_leitores WHERE id=?').get(db.prepare("INSERT INTO blog_leitores(email,nome,user_id,livro,created_at,last_at) VALUES(?,?,?,'',?,?)").run(email, String(u.name || 'Família').slice(0, 80), u.id, now(), now()).lastInsertRowid);
    else if (l.nome !== u.name || l.user_id !== u.id) { db.prepare("UPDATE blog_leitores SET nome=?, user_id=?, livro='', last_at=? WHERE id=?").run(String(u.name || l.nome).slice(0, 80), u.id, now(), l.id); l = db.prepare('SELECT * FROM blog_leitores WHERE id=?').get(l.id); }
    return l;
  }
  const novaSessao = l => { const tk = crypto.randomBytes(32).toString('hex'); db.prepare('INSERT INTO blog_sessoes(token,leitor_id,expires) VALUES(?,?,?)').run(hash(tk), l.id, Date.now() + LEITOR_DIAS * 864e5); return tk; };
  function passe(req, res) {
    if (!req.user || !req.user.email || !BLOG_HOST() || noBlog(req)) return;
    const dom = dominioComum(req); if (!dom) return;
    const l = leitorDaConta(req.user);
    if (l.bloqueado || lerCookies(req, 'leitor').some(tk => { const x = sessaoLeitor(tk); return x && x.id === l.id; })) return;
    res.append('Set-Cookie', `leitor=${novaSessao(l)}; HttpOnly; SameSite=Lax; Path=/; Domain=${dom}; Max-Age=${LEITOR_DIAS * 86400}${secure() ? '; Secure' : ''}`);
  }
  // Saiu do livro: sai do blog também.
  function sair(req) {
    for (const tk of lerCookies(req, 'leitor')) db.prepare('DELETE FROM blog_sessoes WHERE token=?').run(hash(tk));
    const dom = dominioComum(req);
    return [`leitor=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure() ? '; Secure' : ''}`].concat(dom ? [`leitor=; HttpOnly; SameSite=Lax; Path=/; Domain=${dom}; Max-Age=0${secure() ? '; Secure' : ''}`] : []);
  }
  // A conta com esse e-mail: primeiro no livro principal, depois nos livros por código (cada um tem o seu banco).
  function contaDoEmail(email) {
    const u = db.prepare('SELECT id,name FROM users WHERE email=? AND active=1').get(email);
    if (u) return { nome: u.name, userId: u.id, livro: '' };
    let livros = [];
    try { livros = db.prepare("SELECT code FROM books WHERE status='active'").all(); } catch {}
    for (const b of livros) {
      const f = path.join(dataDir, 'livros-codigo', b.code, 'arvore.db');
      if (!fs.existsSync(f)) continue;
      let ldb;
      try {
        ldb = new (require('better-sqlite3'))(f, { readonly: true, fileMustExist: true });
        const x = ldb.prepare('SELECT name FROM users WHERE email=? AND active=1').get(email);
        if (x) return { nome: x.name, userId: null, livro: b.code };
      } catch { /* livro sem banco ainda */ } finally { if (ldb) ldb.close(); }
    }
    return null;
  }
  const pedidos = new Map(); // limite de códigos por endereço de internet (só na memória)
  const muitos = (chave, n) => { const agora = Date.now(), v = (pedidos.get(chave) || []).filter(t => agora - t < 15 * 60e3); if (v.length >= n) return true; v.push(agora); pedidos.set(chave, v); if (pedidos.size > 5000) pedidos.clear(); return false; };
  app.get('/api/blog/leitor', (req, res) => { const l = leitorDe(req); res.json({ leitor: l && !l.bloqueado ? { nome: l.nome } : null }); });
  app.post('/api/blog/leitor/codigo', (req, res) => {
    const b = req.body || {}, email = String(b.email || '').trim().toLowerCase();
    if (b.site) return res.json({ ok: true });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 160) return res.status(400).json({ error: 'Confira o e-mail.' });
    if (!mail.configured()) return res.status(503).json({ error: 'O envio de e-mail não está funcionando agora. Tente mais tarde.' });
    if (muitos('ip|' + req.ip, 10) || muitos('em|' + email, 3)) return res.status(429).json({ error: 'Muitos pedidos. Espere 15 minutos.' });
    // A resposta é a mesma, tenha ou não conta, para ninguém descobrir quem está cadastrado.
    const conta = contaDoEmail(email), ant = db.prepare('SELECT created_at FROM blog_codigos WHERE email=?').get(email);
    if (conta && !(ant && Date.now() - ant.created_at < 60e3)) { // no máximo um código por minuto
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      db.prepare('INSERT INTO blog_codigos(email,nome,code_hash,expires,tries,created_at) VALUES(?,?,?,?,0,?) ON CONFLICT(email) DO UPDATE SET nome=excluded.nome, code_hash=excluded.code_hash, expires=excluded.expires, tries=0, created_at=excluded.created_at')
        .run(email, String(conta.nome || '').slice(0, 80), hash(code), Date.now() + 10 * 60e3, Date.now());
      mail.send(email, `${BRAND.name}: seu código para comentar no blog é ${code}`, `Olá, ${conta.nome}!\n\nSeu código para comentar no blog do ${BRAND.name} é:\n\n${code}\n\nEle vale 10 minutos. Se não foi você que pediu, ignore este e-mail.\n\nNo blog aparece só o seu nome. Tolerância zero com discriminação e racismo.`);
    }
    res.json({ ok: true });
  });
  app.post('/api/blog/leitor/entrar', (req, res) => {
    const email = String((req.body || {}).email || '').trim().toLowerCase(), code = String((req.body || {}).codigo || '').replace(/\D/g, '');
    if (muitos('ent|' + req.ip, 20)) return res.status(429).json({ error: 'Muitas tentativas. Espere 15 minutos.' });
    const row = db.prepare('SELECT * FROM blog_codigos WHERE email=?').get(email);
    if (!row || row.expires < Date.now() || row.tries >= 5) { if (row) db.prepare('DELETE FROM blog_codigos WHERE email=?').run(email); return res.status(401).json({ error: 'Código vencido. Peça outro.' }); }
    if (code.length !== 6 || !crypto.timingSafeEqual(Buffer.from(hash(code)), Buffer.from(row.code_hash))) {
      db.prepare('UPDATE blog_codigos SET tries=tries+1 WHERE email=?').run(email);
      return res.status(401).json({ error: row.tries + 1 >= 5 ? 'Código errado. Peça outro.' : 'Código errado. Confira o e-mail e tente de novo.' });
    }
    db.prepare('DELETE FROM blog_codigos WHERE email=?').run(email);
    const conta = contaDoEmail(email);
    if (!conta) return res.status(401).json({ error: 'Não achamos uma conta com esse e-mail.' });
    let l = db.prepare('SELECT * FROM blog_leitores WHERE email=?').get(email);
    if (!l) l = db.prepare('SELECT * FROM blog_leitores WHERE id=?').get(db.prepare('INSERT INTO blog_leitores(email,nome,user_id,livro,created_at,last_at) VALUES(?,?,?,?,?,?)').run(email, conta.nome, conta.userId, conta.livro, now(), now()).lastInsertRowid);
    else db.prepare('UPDATE blog_leitores SET nome=?, user_id=?, livro=?, last_at=? WHERE id=?').run(conta.nome, conta.userId, conta.livro, now(), l.id);
    if (l.bloqueado) return res.status(403).json({ error: 'Esta conta não pode mais comentar no blog.' });
    const tk = novaSessao(l);
    db.prepare('DELETE FROM blog_sessoes WHERE expires<?').run(Date.now());
    res.setHeader('Set-Cookie', `leitor=${tk}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${LEITOR_DIAS * 86400}${secure() ? '; Secure' : ''}`);
    res.json({ ok: true });
  });
  app.post('/api/blog/leitor/sair', (req, res) => {
    res.setHeader('Set-Cookie', sair(req));
    res.json({ ok: true });
  });
  // Bloquear: a pessoa não comenta mais com esse e-mail, e todos os comentários dela saem do blog (ficam guardados).
  app.post('/api/blog/leitores/:id/bloquear', needAdmin, (req, res) => {
    const l = db.prepare('SELECT * FROM blog_leitores WHERE id=?').get(Number(req.params.id) || 0);
    if (!l) return res.status(404).json({ error: 'Não encontrado.' });
    if (l.user_id && db.prepare("SELECT 1 FROM users WHERE id=? AND role='admin'").get(l.user_id)) return res.status(400).json({ error: 'Não dá para bloquear um administrador.' });
    db.prepare('UPDATE blog_leitores SET bloqueado=1 WHERE id=?').run(l.id);
    db.prepare('DELETE FROM blog_sessoes WHERE leitor_id=?').run(l.id);
    db.prepare("UPDATE blog_comentarios SET status='apagado', motivo='bloqueado' WHERE leitor_id=? AND status<>'apagado'").run(l.id);
    log(req, 'bloqueou leitor do blog', 'leitor ' + l.id, { nome: l.nome });
    res.json({ ok: true });
  });

  // ---------- comentários ----------
  const vezes = new Map(); // limite por endereço de internet: 5 comentários a cada 15 minutos (só na memória)
  const denunciou = new Map(); // a mesma pessoa não denuncia o mesmo comentário duas vezes (só na memória)
  const limite = (ip, n) => { const agora = Date.now(), v = (vezes.get(ip) || []).filter(t => agora - t < 15 * 60e3); if (v.length >= n) return false; v.push(agora); vezes.set(ip, v); return true; };
  const avisaAdmin = texto => {
    const aviso = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
    for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all()) aviso.run(a.id, null, texto, null, now());
  };
  app.post('/api/blog/comentar', (req, res) => {
    const b = req.body || {}, ip = String(req.ip || '');
    if (b.site) return res.json({ ok: true, publicado: true }); // robô: finge que deu certo
    const p = db.prepare("SELECT id,title FROM blog_posts WHERE id=? AND status='publicado'").get(Number(b.post) || 0);
    if (!p) return res.status(404).json({ error: 'Texto não encontrado.' });
    const l = leitorDe(req);
    if (!l) return res.status(401).json({ error: 'Para comentar, entre com seu e-mail.' });
    if (l.bloqueado) return res.status(403).json({ error: 'Esta conta não pode mais comentar no blog.' });
    if (!(req.user && req.user.email && String(req.user.email).toLowerCase() === l.email) && !contaDoEmail(l.email)) return res.status(401).json({ error: 'Para comentar, entre com a sua conta.' });
    const nome = l.nome, texto = String(b.texto || '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
    if (!texto) return res.status(400).json({ error: 'Escreva o comentário.' });
    if ((texto.match(/https?:\/\//g) || []).length > 2) return res.status(400).json({ error: 'Muitos links no comentário.' });
    // Resposta: sempre presa ao comentário de cima (um nível só).
    let pai = null;
    if (b.parent) {
      const c = db.prepare("SELECT id,parent_id FROM blog_comentarios WHERE id=? AND post_id=? AND status='aprovado'").get(Number(b.parent) || 0, p.id);
      if (!c) return res.status(404).json({ error: 'Esse comentário não está mais no blog.' });
      pai = c.parent_id || c.id;
    }
    if (!limite(ip, 5)) return res.status(429).json({ error: 'Muitos comentários seguidos. Espere um pouco.' });
    const susp = suspeita(nome + ' ' + texto);
    db.prepare('INSERT INTO blog_comentarios(post_id,parent_id,leitor_id,nome,texto,status,motivo,created_at) VALUES(?,?,?,?,?,?,?,?)').run(p.id, pai, l.id, nome, texto, susp ? 'pendente' : 'aprovado', susp ? 'palavra suspeita' : '', now());
    avisaAdmin(susp ? `${nome} comentou no blog, em "${p.title}", com palavra que pode ser ofensa. O comentário está escondido: abra "Escrever no blog" para mostrar ou apagar.`
      : `${nome} ${pai ? 'respondeu um comentário' : 'comentou'} no blog, em "${p.title}". Se tiver preconceito ou ofensa, apague em "Escrever no blog".`);
    res.json({ ok: true, publicado: !susp });
  });
  app.post('/api/blog/comentarios/:id/denunciar', (req, res) => {
    const ip = String(req.ip || ''), c = db.prepare("SELECT c.*,p.title FROM blog_comentarios c JOIN blog_posts p ON p.id=c.post_id WHERE c.id=? AND c.status='aprovado'").get(Number(req.params.id) || 0);
    if (!c) return res.json({ ok: true });
    const chave = ip + ':' + c.id; if (denunciou.has(chave)) return res.json({ ok: true });
    if (!limite(ip, 10)) return res.status(429).json({ error: 'Espere um pouco.' });
    denunciou.set(chave, Date.now()); if (denunciou.size > 5000) denunciou.clear();
    const n = c.denuncias + 1, esconde = n >= 3;
    db.prepare('UPDATE blog_comentarios SET denuncias=?, status=?, motivo=? WHERE id=?').run(n, esconde ? 'pendente' : c.status, esconde ? 'denúncias' : c.motivo, c.id);
    avisaAdmin(`Denunciaram o comentário de ${c.nome} em "${c.title}"${esconde ? ' (3 denúncias: ficou escondido até você ler)' : ''}. Abra "Escrever no blog" para ver.`);
    res.json({ ok: true });
  });
  app.get('/api/blog/comentarios', needAdmin, (req, res) => {
    res.json({ comentarios: db.prepare("SELECT c.id,c.parent_id parentId,c.nome,c.texto,c.status,c.denuncias,c.motivo,c.created_at createdAt,p.title,p.slug,l.id leitorId,l.email,l.bloqueado FROM blog_comentarios c JOIN blog_posts p ON p.id=c.post_id LEFT JOIN blog_leitores l ON l.id=c.leitor_id WHERE c.status<>'apagado' ORDER BY (c.status='pendente' OR c.denuncias>0) DESC, c.id DESC LIMIT 200").all() });
  });
  app.post('/api/blog/comentarios/:id/:acao(aprovar|apagar)', needAdmin, (req, res) => {
    const c = db.prepare('SELECT * FROM blog_comentarios WHERE id=?').get(Number(req.params.id));
    if (!c) return res.status(404).json({ error: 'Comentário não encontrado.' });
    if (req.params.acao === 'aprovar') db.prepare("UPDATE blog_comentarios SET status='aprovado', denuncias=0, motivo='' WHERE id=?").run(c.id);
    else db.prepare("UPDATE blog_comentarios SET status='apagado' WHERE id=?").run(c.id);
    log(req, req.params.acao === 'aprovar' ? 'mostrou comentário do blog' : 'apagou comentário do blog', 'comentario ' + c.id, { nome: c.nome });
    res.json({ ok: true });
  });

  // ---------- fotos sugeridas (Unsplash, Pexels, Pixabay, Wikimedia Commons) ----------
  // O texto pode trazer o endereço de fotos livres para cada lugar de foto. O editor mostra a foto por aqui (só o
  // administrador) e, com "Usar esta foto", o servidor baixa e guarda como as outras fotos do blog (cópia limpa).
  // Só endereços desses sites, só https, até 20 MB; redirecionamento só para esses mesmos sites.
  const LIMITE = 20 * 1024 * 1024;
  async function baixar(url) {
    let u = String(url || '');
    for (let i = 0; i < 4; i++) {
      if (!T.FONTE.test(u)) throw new Error('Endereço de foto não permitido.');
      // Nos testes: os sites de fotos são trocados por um servidor local (nada sai para a internet).
      const destino = process.env.BLOG_FONTE_TESTE ? u.replace(/^https:\/\/[^/]+/, process.env.BLOG_FONTE_TESTE) : u;
      const r = await fetch(destino, { redirect: 'manual', signal: AbortSignal.timeout(60000), headers: { 'user-agent': 'Dequem-blog/1.0 (+https://dequem.com.br/blog)', accept: 'image/*' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u).href; continue; }
      if (!r.ok) throw new Error('O site da foto não respondeu. Tente de novo ou escolha outra.');
      const tipo = String(r.headers.get('content-type') || '').split(';')[0].trim();
      if (!/^image\/(jpeg|png|webp)$/.test(tipo)) throw new Error('Este endereço não é de uma foto.');
      if (Number(r.headers.get('content-length') || 0) > LIMITE) throw new Error('Foto grande demais.');
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > LIMITE) throw new Error('Foto grande demais.');
      return { buf, tipo };
    }
    throw new Error('O site da foto mandou para outro lugar.');
  }
  const previas = new Map(); // cópias pequenas das sugestões, para o editor não baixar de novo a cada vez
  // Para a prévia, pede ao site uma versão pequena (bem mais rápido em internet lenta).
  function pequena(url) {
    try {
      const u = new URL(url);
      if (/^images\.(unsplash|pexels)\.com$/.test(u.hostname)) { u.searchParams.set('w', '480'); u.searchParams.delete('h'); return u.href; }
      if (u.hostname === 'cdn.pixabay.com') return url.replace(/_(1280|1920)(\.\w+)$/, '_640$2');
    } catch {}
    return url;
  }
  app.get('/api/blog/sugestao', needAdmin, async (req, res) => {
    const url = String(req.query.url || '');
    try {
      let mini = previas.get(url);
      if (!mini) {
        let buf;
        try { buf = (await baixar(pequena(url))).buf; } catch { buf = (await baixar(url)).buf; }
        mini = sharp ? await sharp(buf, { failOn: 'error' }).rotate().resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer() : buf;
        if (previas.size > 200) previas.delete(previas.keys().next().value);
        previas.set(url, mini);
      }
      res.set('Cache-Control', 'private, max-age=86400').type('jpg').send(mini);
    } catch (e) { res.status(404).type('text/plain').send(e.message); }
  });
  app.post('/api/blog/sugestao', needAdmin, async (req, res) => {
    try {
      const { buf, tipo } = await baixar((req.body || {}).url);
      const id = await guardaFoto(buf, tipo, req.user.id);
      if (!id) return res.status(400).json({ error: 'Este arquivo não parece ser uma foto.' });
      res.json({ id, url: imgUrl(id) });
    } catch (e) { res.status(400).json({ error: e.message || 'Não foi possível baixar a foto.' }); }
  });

  // ---------- sobre o autor ----------
  // Um quadro no fim de cada texto: foto, nome e um resumo. Público (vai para o Google), então só aparece o que o autor
  // escreveu e conferiu aqui. "Puxar da minha ficha" só SUGERE (nome e cidade natal, nada de datas nem de parentes).
  // A foto é sempre a foto de perfil da ficha (escolha do Leo): veja /blog/img/autor/ID acima.
  const autorDe = id => db.prepare('SELECT * FROM blog_autores WHERE user_id=?').get(Number(id) || 0);
  const autorSaida = a => ({ nome: a ? a.nome : '', sobre: a ? a.sobre : '', mostrar: a ? !!a.mostrar : false });
  const fichaDe = userId => {
    const u = db.prepare('SELECT person_id FROM users WHERE id=?').get(userId);
    return u && u.person_id ? db.prepare('SELECT * FROM people WHERE id=?').get(u.person_id) : null;
  };
  app.get('/api/blog/autor', needAdmin, (req, res) => {
    const p = fichaDe(req.user.id);
    const nome = p ? String(p.name || '').trim() : req.user.name, lugar = p ? String(p.birth_place || '').trim() : '';
    res.json({
      autor: autorSaida(autorDe(req.user.id)), foto: fotoAutorUrl(req.user.id),
      sugestao: { nome, sobre: `${nome}${lugar ? ` nasceu em ${lugar} e` : ''} criou o Dequem para juntar as prosas da família num lugar só e guardar a lembrança dos que já se foram.` }
    });
  });
  app.put('/api/blog/autor', needAdmin, (req, res) => {
    const b = req.body || {};
    const a = { nome: String(b.nome || '').replace(/\s+/g, ' ').trim().slice(0, 120), sobre: String(b.sobre || '').trim().slice(0, 700), foto: '', mostrar: b.mostrar ? 1 : 0 };
    if (a.mostrar && !a.nome) return res.status(400).json({ error: 'Escreva o seu nome.' });
    db.prepare('INSERT INTO blog_autores(user_id,nome,sobre,foto,mostrar,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET nome=excluded.nome,sobre=excluded.sobre,foto=excluded.foto,mostrar=excluded.mostrar,updated_at=excluded.updated_at')
      .run(req.user.id, a.nome, a.sobre, a.foto, a.mostrar, now());
    res.json({ autor: autorSaida(autorDe(req.user.id)) });
  });

  // ---------- receber o texto da semana ----------
  // Um texto preparado fora do site (no modelo docs/MODELO-blog.md) chega por aqui e vira RASCUNHO.
  // Quem publica é sempre o administrador, depois de pôr as fotos e revisar. Sem BLOG_CHAVE no .env, isto fica desligado.
  // Chave errada conta tentativa; 10 erros em 15 minutos fecham a porta por um tempo.
  const erros = [];
  const chaveCerta = dada => {
    const certa = String(process.env.BLOG_CHAVE || '');
    if (certa.length < 32) return false;
    const a = crypto.createHash('sha256').update(String(dada || '')).digest(), b = crypto.createHash('sha256').update(certa).digest();
    return crypto.timingSafeEqual(a, b);
  };
  app.post('/api/blog/receber', express.text({ type: ['text/*', 'application/octet-stream'], limit: '1mb' }), (req, res) => {
    if (String(process.env.BLOG_CHAVE || '').length < 32) return res.status(404).json({ error: 'Desligado.' });
    const agora = Date.now();
    while (erros.length && agora - erros[0] > 15 * 60e3) erros.shift();
    if (erros.length >= 10) return res.status(429).json({ error: 'Muitas tentativas. Espere 15 minutos.' });
    const m = String(req.get('authorization') || '').match(/^Bearer\s+(\S+)$/i);
    if (!m || !chaveCerta(m[1])) { erros.push(agora); return res.status(401).json({ error: 'Chave errada.' }); }
    const md = typeof req.body === 'string' ? req.body : String((req.body && req.body.arquivo) || '');
    const d = T.lerArquivo(md), c = campos({ title: d.title, summary: d.summary, body: d.body, coverHint: d.capa });
    if (!c.title) return res.status(400).json({ error: 'O arquivo precisa ter o título no cabeçalho (título: "...").' });
    // Mandou duas vezes o mesmo texto: não duplica e não mexe no que o administrador já mudou.
    const ja = db.prepare("SELECT * FROM blog_posts WHERE title=? AND status<>'apagado'").get(c.title);
    if (ja) return res.json({ ok: true, jaExiste: true, post: { id: ja.id, slug: ja.slug, status: ja.status } });
    const adm = db.prepare("SELECT id,name FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1").get() || { id: null, name: '' };
    const t = now();
    const id = db.prepare('INSERT INTO blog_posts(slug,title,summary,body,cover,cover_hint,status,author_id,author_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(slugLivre(c.title), c.title, c.summary, c.body, '', c.coverHint, 'rascunho', adm.id, adm.name, t, t).lastInsertRowid;
    log({}, 'blog: texto recebido como rascunho', 'blog ' + id, { titulo: c.title });
    const aviso = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
    const fotos = T.vagas(c.body);
    for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all())
      aviso.run(a.id, null, `Chegou um texto novo para o blog: "${c.title}". Está como rascunho${fotos ? `, com ${fotos === 1 ? '1 lugar' : fotos + ' lugares'} de foto` : ''}. Abra "Escrever no blog" para revisar e publicar.`, null, t);
    res.json({ ok: true, post: { id, slug: db.prepare('SELECT slug FROM blog_posts WHERE id=?').get(id).slug, status: 'rascunho' } });
  });
  return { passe, sair };
};
