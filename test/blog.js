'use strict';
// Blog de dicas: aberto para todos (e para o Google), mas só o administrador escreve.
// Rascunho não aparece; texto publicado aparece na lista, na página e no sitemap; nada de HTML perigoso.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-blog-'));
Object.assign(process.env, { DATA_DIR: dir, GEOCODER: 'off', SMTP_HOST: 'test', SMTP_USER: 'site@ex.com', SMTP_PASS: 'x' });
const { app, db } = require('../server');
const T = require('../public/blog-texto');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

function client() {
  let cookie = '';
  return async (method, url, body, isForm) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    let payload;
    if (isForm) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(base + url, { method, headers, body: payload, redirect: 'manual' });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };
}

(async () => {
  // O jeito simples de escrever vira HTML, sem deixar passar script nem link perigoso.
  const h = T.html('## Comece pelos mais velhos\n\nPergunte **nomes** e *apelidos*. [FamilySearch](https://www.familysearch.org)\n\n- Certidões\n- Batismos\n\n1. um\n2. dois\n\n> Anote quem contou.\n\n![Vó Maria](/blog/img/0123456789abcdef)\n\n<script>alert(1)</script> [x](javascript:alert(1)) ![y](https://outro.site/a.jpg)');
  assert.match(h, /<h2>Comece pelos mais velhos<\/h2>/);
  assert.match(h, /<strong>nomes<\/strong> e <em>apelidos<\/em>/);
  assert.match(h, /<a href="https:\/\/www\.familysearch\.org" target="_blank" rel="noopener">FamilySearch<\/a>/);
  assert.match(h, /<ul><li>Certidões<\/li><li>Batismos<\/li><\/ul>/);
  assert.match(h, /<ol><li>um<\/li><li>dois<\/li><\/ol>/);
  assert.match(h, /<aside class="bdica"><p>Anote quem contou\.<\/p><\/aside>/);
  assert.match(h, /<figure><img src="\/blog\/img\/0123456789abcdef" alt="Vó Maria"/);
  assert.ok(!/<script/.test(h), 'script vira texto');
  assert.ok(!/href="javascript/.test(h), 'link javascript: não vira link');
  assert.ok(!/outro\.site\/a\.jpg"/.test(h.replace(/&[^;]+;/g, '')) || !/<img src="https:\/\/outro/.test(h), 'foto de outro site não entra');
  assert.equal(T.slug('Como começar a Árvore, passo a passo!'), 'como-comecar-a-arvore-passo-a-passo');
  // Arquivo .md pronto (com cabeçalho entre ---): título e resumo vão para os campos; o "# Título" sai do texto.
  const md = T.lerArquivo('---\ntítulo: "Ocê é fi dequem?"\nsubtítulo: "Por que nasceu o Dequem"\nautor: Léo\n---\n\n# Ocê é fi dequem?\n\nQuem cresceu em Minas...\n\n## Começou numa conversa\n\n- **conversa:** cada relato\n');
  assert.equal(md.title, 'Ocê é fi dequem?');
  assert.equal(md.summary, 'Por que nasceu o Dequem');
  assert.ok(md.body.startsWith('Quem cresceu em Minas'), md.body);
  assert.match(T.html(md.body), /<ul><li><strong>conversa:<\/strong> cada relato<\/li><\/ul>/);
  assert.equal(T.palavras('## Oi gente\n\n**Duas** palavras e [um link](https://a.com/x-y-z)\n\n![legenda longa aqui](/blog/img/0123456789abcdef)'), 7, 'conta só as palavras do texto');
  assert.equal(T.minutos('palavra '.repeat(1000)), 5);
  assert.equal(T.minutos(''), 1);
  // Baixar .md e abrir de novo dá o mesmo texto; o modelo do repositório abre certo.
  const ida = { title: 'Irmãos com "sobrenomes" diferentes', summary: 'Por que acontece.', body: '## Cartório\n\nTexto **forte**.' };
  const volta = T.lerArquivo(T.paraArquivo(ida));
  assert.deepEqual(volta, { title: 'Irmãos com ”sobrenomes” diferentes', summary: 'Por que acontece.', capa: '', body: ida.body });
  assert.ok(!/capa:/.test(T.paraArquivo(ida)), 'sem capa sugerida, o .md não ganha a linha capa');
  // Lugares de foto: ![legenda](foto). No blog não aparecem; no editor viram a caixa "Foto aqui"; a capa sugerida vai e volta no .md.
  const comVaga = 'Antes.\n\n![Vó Maria em Catuji, 1965](foto)\n\nDepois.\n\n![](FOTO)';
  assert.equal(T.vagas(comVaga), 2);
  assert.ok(!/foto|figure/i.test(T.html(comVaga)), 'caixa vazia não aparece no blog');
  assert.match(T.html(comVaga, { vagas: true }), /<figure class="bvaga" data-vaga="Vó Maria em Catuji, 1965">.*Foto aqui.*Escolher foto/);
  assert.match(T.html('![<b>x</b>](foto)', { vagas: true }), /data-vaga="&lt;b&gt;x&lt;\/b&gt;"/, 'legenda escapada');
  assert.equal(T.palavras(comVaga), 2, 'lugar de foto não conta palavras');
  const comCapa = T.paraArquivo({ title: 'T', summary: 'R', capa: 'Foto antiga da família na porta de casa', body: comVaga });
  assert.match(comCapa, /^---\ntítulo: "T"\nresumo: "R"\ncapa: "Foto antiga da família na porta de casa"\n---\n/);
  assert.deepEqual(T.lerArquivo(comCapa), { title: 'T', summary: 'R', capa: 'Foto antiga da família na porta de casa', body: comVaga });
  const modelo = T.lerArquivo(fs.readFileSync(path.join(__dirname, '..', 'docs', 'MODELO-blog.md'), 'utf8'));
  assert.match(modelo.title, /^Título do texto/); assert.match(modelo.summary, /^Uma ou duas frases/); assert.match(modelo.body, /^Primeiro parágrafo/);
  assert.equal(T.lerArquivo('# Só título\n\nTexto').title, 'Só título', 'sem cabeçalho, o título vem do # ');
  assert.match(T.html('# Título grande'), /<h2>Título grande<\/h2>/, '# no meio do texto vira subtítulo');

  const admin = client(), membro = client(), anon = client();
  assert.equal((await admin('POST', '/api/setup', { name: 'Leo', email: 'leo@ex.com', password: 'senha-forte-1', terms: true, adult: true })).status, 200);
  const inv = (await admin('POST', '/api/admin/invites', { role: 'member', label: 'tia' })).data.token;
  assert.equal((await membro('POST', '/api/invites/' + inv, { name: 'Tia', email: 'tia@ex.com', password: 'senha-forte-2', terms: true, adult: true })).status, 200);

  // Lista vazia: aberta para todos e liberada para o Google.
  let r = await anon('GET', '/blog');
  assert.equal(r.status, 200);
  assert.match(r.data, /<h1>Blog do Dequem/);
  assert.match(r.data, /Os primeiros textos estão sendo escritos/);
  assert.equal(r.headers.get('x-robots-tag'), 'index, follow', 'blog aparece no Google');
  assert.match((await anon('GET', '/api/status')).headers.get('x-robots-tag'), /noindex/, 'o resto continua fora do Google');
  assert.match((await anon('GET', '/entrar')).headers.get('x-robots-tag'), /noindex/);
  assert.match((await anon('GET', '/privacidade')).headers.get('x-robots-tag'), /noindex/, '/privacidade é cópia de /termos');

  // Página de entrada e termos: liberados para o Google (escolha do Leo), com endereço oficial.
  let ent = await anon('GET', '/');
  assert.equal(ent.headers.get('x-robots-tag'), 'index, follow', 'a página de entrada aparece no Google');
  assert.match(ent.data, /<link rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/">/);
  ent = await anon('GET', '/termos');
  assert.equal(ent.headers.get('x-robots-tag'), 'index, follow', 'os termos aparecem no Google');
  assert.match(ent.data, /<link rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/termos">/);
  assert.match(ent.data, /<meta name="description" content="Termos de uso/);
  assert.match((await anon('GET', '/privacidade')).data, /<link rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/termos">/);

  // robots.txt: só a entrada, os termos e o blog liberados; a tela de escrever e a árvore, não.
  const robots = (await anon('GET', '/robots.txt')).data;
  assert.match(robots, /Allow: \/\$\n/);
  assert.match(robots, /Allow: \/termos\$\n/);
  assert.match(robots, /Allow: \/blog\n/);
  assert.match(robots, /Disallow: \/blog\/escrever/);
  assert.match(robots, /Disallow: \/\n/);
  assert.match(robots, /Sitemap: http:\/\/127\.0\.0\.1:\d+\/sitemap\.xml/);

  // Só o administrador escreve.
  const novo = { title: 'Como começar a árvore', summary: 'Converse com os mais velhos.', body: '## Primeiro passo\n\nPergunte: ocê é fi dequem?' };
  assert.equal((await anon('POST', '/api/blog/posts', novo)).status, 403, 'sem conta não escreve');
  assert.equal((await membro('POST', '/api/blog/posts', novo)).status, 403, 'membro da família não escreve');
  assert.equal((await membro('GET', '/api/blog/posts')).status, 403);
  assert.equal((await anon('GET', '/blog/escrever')).status, 302, 'tela de escrever pede para entrar');
  assert.equal((await membro('GET', '/blog/escrever')).status, 302);
  assert.equal((await admin('GET', '/blog/escrever')).status, 200);
  assert.equal((await admin('POST', '/api/blog/posts', { title: '  ' })).status, 400, 'precisa de título');

  r = await admin('POST', '/api/blog/posts', novo);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const post = r.data.post;
  assert.equal(post.slug, 'como-comecar-a-arvore');
  assert.equal(post.status, 'rascunho');

  // Rascunho: não aparece para ninguém além do administrador.
  assert.equal((await anon('GET', '/blog/como-comecar-a-arvore')).status, 404);
  assert.match((await anon('GET', '/blog/como-comecar-a-arvore')).data, /entre na sua conta/, 'rascunho: página explica que precisa entrar');
  assert.equal((await membro('GET', '/blog/como-comecar-a-arvore')).status, 404);
  assert.doesNotMatch((await anon('GET', '/blog')).data, /Como começar a árvore/);
  r = await admin('GET', '/blog/como-comecar-a-arvore');
  assert.equal(r.status, 200);
  assert.match(r.data, /Rascunho: só você vê/);
  assert.match(r.data, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch((await anon('GET', '/sitemap.xml')).data, /como-comecar/);

  // Enquanto é rascunho, o endereço acompanha o título.
  r = await admin('PUT', '/api/blog/posts/' + post.id, { ...novo, title: 'Como começar a árvore da família' });
  assert.equal(r.data.post.slug, 'como-comecar-a-arvore-da-familia');

  // Foto: só imagem de verdade; sai sem dados escondidos, com cópia pequena para a lista.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  let fd = new FormData(); fd.append('foto', new Blob([png], { type: 'image/png' }), 'vo.png');
  assert.equal((await membro('POST', '/api/blog/imagens', fd, true)).status, 403, 'membro não envia foto do blog');
  fd = new FormData(); fd.append('foto', new Blob([png], { type: 'image/png' }), 'vo.png');
  r = await admin('POST', '/api/blog/imagens', fd, true);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const img = r.data;
  assert.match(img.url, /^\/blog\/img\/[a-f0-9]{16}$/);
  fd = new FormData(); fd.append('foto', new Blob([Buffer.from('não é foto')], { type: 'image/jpeg' }), 'x.jpg');
  assert.equal((await admin('POST', '/api/blog/imagens', fd, true)).status, 400, 'arquivo que não é foto é recusado');
  const foto = await fetch(base + img.url);
  assert.equal(foto.status, 200);
  assert.match(foto.headers.get('content-type'), /^image\//);
  assert.equal((await fetch(base + img.url + '?mini=1')).status, 200);
  assert.equal((await fetch(base + '/blog/img/0000000000000000')).status, 404);

  // Publicar: aparece na lista, na página, no sitemap, com capa e botão de ouvir.
  const dica = (await admin('PUT', '/api/blog/posts/' + post.id, { ...novo, coverHint: '  Foto da  família ' })).data.post;
  assert.equal(dica.coverHint, 'Foto da família', 'capa sugerida guardada');
  assert.equal((await admin('PUT', '/api/blog/posts/' + post.id, { ...novo, coverFocus: '500 2' })).data.post.coverFocus, '', 'enquadramento estranho vira o meio');
  await admin('PUT', '/api/blog/posts/' + post.id, { ...novo, title: 'Como começar a árvore da família', cover: img.id, coverFocus: '30 20.4', body: novo.body + `\n\n![Vó Maria](${img.url})\n\n![Vô João](${img.url})\n\n<script>alert(1)</script>` });
  assert.equal((await membro('POST', `/api/blog/posts/${post.id}/publicar`)).status, 403);
  // Marca de rascunho esquecida ("[arquivo ou autor]", "(preencher ...)") não deixa publicar.
  assert.deepEqual(T.pendencias('T', '', 'veja [aqui](https://a.b) e ![foto](foto)\n> **dica**'), [], 'link e lugar de foto não são marca');
  assert.equal(T.pendencias('T', '', '- Livro: [arquivo ou autor] / [site] (preencher ao escolher)').length, 1);
  assert.deepEqual(T.pendencias('T', '', 'Todo mundo pergunta. Cartórios de todo o Brasil.'), [], '"todo" é palavra comum');
  // Sobra de foto sugerida (pedaço da linha que ficou depois de escolher a foto) também não deixa publicar.
  const sug1 = '![Fotos numa caixa. Foto: Ana / Unsplash](https://images.unsplash.com/photo-1?w=1600)', sug2 = '![Mãos. Foto: Zé / Unsplash](https://images.unsplash.com/photo-2?w=1600)';
  assert.deepEqual(T.pendencias('T', '', `Texto.\n\n${sug1}\n${sug2}\n\nMais.`), [], 'lugar de foto com opções não é sobra');
  assert.match(T.pendencias('T', '', `![](/blog/img/0123456789abcdef)\nma caixa. Foto: Ana / Unsplash](https://images.unsplash.com/photo-1?w=1600)\n${sug2}`)[0], /^sobra de foto sugerida/);
  assert.equal(T.pendencias('T', '', 'TODO: trocar').length, 1);
  const certo = require('../server').db.prepare('SELECT title,summary,body,cover,cover_focus AS coverFocus FROM blog_posts WHERE id=?').get(post.id);
  await admin('PUT', '/api/blog/posts/' + post.id, { ...certo, body: certo.body + '\n\n- Capa: [nome do fotógrafo] (preencher ao escolher)' });
  r = await admin('POST', `/api/blog/posts/${post.id}/publicar`);
  assert.equal(r.status, 400, 'não publica com marca de rascunho');
  assert.match(r.data.error, /falta preencher/);
  await admin('PUT', '/api/blog/posts/' + post.id, certo);
  r = await admin('POST', `/api/blog/posts/${post.id}/publicar`);
  assert.equal(r.data.post.status, 'publicado');
  assert.ok(r.data.post.publishedAt);
  r = await anon('GET', '/blog');
  assert.match(r.data, /href="\/blog\/como-comecar-a-arvore-da-familia"/);
  assert.match(r.data, /Converse com os mais velhos\./);
  assert.match(r.data, new RegExp(`/blog/img/${img.id}\\?mini=1`));
  assert.match(r.data, /class="bcover"[^>]+style="object-position:30% 20%"/, 'capa enquadrada na lista');
  r = await anon('GET', '/blog/como-comecar-a-arvore-da-familia');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-robots-tag'), 'index, follow');
  assert.match(r.data, /<h1>Como começar a árvore da família<\/h1>/);
  assert.match(r.data, /<h2>Primeiro passo<\/h2>/);
  assert.match(r.data, /data-blogsay="texto"/, 'botão de ouvir em voz alta');
  assert.match(r.data, /class="bcoverbig" src="[^"]+" alt="" style="object-position:30% 20%"/, 'capa enquadrada no alto do texto');
  assert.match(r.data, /<div class="bfotos n2"><figure><img[^>]+alt="Vó Maria"[\s\S]*?<figure><img[^>]+alt="Vô João"[\s\S]*?<\/figure><\/div>/, 'fotos seguidas ficam lado a lado');
  assert.match(r.data, /1 min de leitura/, 'tempo de leitura');
  assert.match(r.data, /<script src="\/cookies\.js(\?v=[0-9a-f]+)?"><\/script>/, 'mesmo aviso de cookies do resto do site');
  assert.match(r.data, /property="og:image" content="http:\/\/127\.0\.0\.1:\d+\/blog\/img\//, 'foto aparece ao compartilhar no WhatsApp');
  assert.match(r.data, /&lt;script&gt;alert\(1\)/);
  assert.doesNotMatch(r.data, /<script>alert/);
  assert.doesNotMatch(r.data, /Rascunho/);
  assert.match((await anon('GET', '/sitemap.xml')).data, /<loc>http:\/\/127\.0\.0\.1:\d+\/blog\/como-comecar-a-arvore-da-familia<\/loc>/);
  // Página do blog: "Comece por aqui" no topo (um texto só) e seções pelo que o leitor quer fazer.
  {
    const dbx = require('../server').db, base0 = dbx.prepare('SELECT title,summary,body,cover,cover_focus AS coverFocus FROM blog_posts WHERE id=?').get(post.id);
    let q = await admin('PUT', '/api/blog/posts/' + post.id, { ...base0, secao: 'documentos' });
    assert.equal(q.data.post.secao, 'documentos');
    assert.equal((await admin('PUT', '/api/blog/posts/' + post.id, { ...base0, secao: 'invencao' })).data.post.secao, '', 'só seções conhecidas');
    await admin('PUT', '/api/blog/posts/' + post.id, { ...base0, secao: 'documentos' });
    assert.ok((await admin('GET', '/api/blog/posts')).data.secoes.some(x => x.id === 'comecar'), 'o editor recebe a lista de seções');
    const av = (await admin('POST', '/api/blog/posts', { title: 'O que perguntar aos avós hoje', summary: 'Perguntas boas.', body: 'Pergunte o apelido.' })).data.post;
    q = await admin('POST', `/api/blog/posts/${av.id}/publicar`);
    assert.equal(q.data.post.secao, 'comecar', 'texto novo de um assunto conhecido ganha a seção ao publicar');
    q = await admin('PUT', '/api/blog/posts/' + av.id, { title: av.title, summary: av.summary, body: av.body, secao: 'comecar', destaque: true });
    assert.equal(q.data.post.destaque, true);
    let pg = (await anon('GET', '/blog')).data;
    assert.match(pg, /<div class="bposts" data-filtro=""><article class="bcard bdest" data-secao="comecar">[\s\S]*?<p class="bkicker">Comece por aqui<\/p>[\s\S]*?O que perguntar aos avós hoje/, 'o destaque vem primeiro na grade');
    assert.match(pg, /<div class="bchips" role="group" aria-label="Assuntos"><button type="button" class="on" data-assunto="" aria-pressed="true">Todos<\/button><button type="button" data-assunto="comecar"[^>]*>Conversar com a família<\/button><button type="button" data-assunto="documentos"[^>]*>Documentos<\/button><\/div>/, 'assuntos como botões, só os que têm texto');
    assert.match(pg, /<article class="bcard" data-secao="documentos">[\s\S]*?<p class="btag">Documentos<\/p>[\s\S]*?como-comecar-a-arvore-da-familia/, 'cada texto mostra o seu assunto');
    assert.equal((pg.match(/O que perguntar aos avós hoje<\/a><\/h2>/g) || []).length, 1, 'o destaque não se repete');
    assert.match(pg, /<span class="bnovo">Novo<\/span>/, 'texto recente marcado como novo');
    assert.match(pg, /class="say saycomtexto" data-blogsay><span class="saytxt">Ouvir o resumo<\/span><\/button><span class="saystatus" role="status"/, 'ouvir o resumo com nome e linha de estado');
    await admin('PUT', '/api/blog/posts/' + post.id, { ...base0, secao: 'documentos', destaque: true });
    assert.deepEqual(dbx.prepare('SELECT id FROM blog_posts WHERE destaque=1').all().map(x => x.id), [post.id], 'só um ponto de partida por vez');
    // Assunto "Dicas do site" (pedido do Leo): texto sobre usar o Dequem entra nele ao publicar.
    const ia = (await admin('POST', '/api/blog/posts', { title: 'Como usar a IA para pôr a conversa com a avó na árvore, passo a passo', summary: 'Passo a passo.', body: 'Copie o texto.' })).data.post;
    assert.equal((await admin('POST', `/api/blog/posts/${ia.id}/publicar`)).data.post.secao, 'site', 'texto de usar o site vai para Dicas do site');
    pg = (await anon('GET', '/blog')).data;
    assert.match(pg, /<button type="button" data-assunto="site"[^>]*>Dicas do site<\/button>/, 'botão Dicas do site');
    assert.match(pg, /<article class="bcard" data-secao="site">[\s\S]*?<p class="btag">Dicas do site<\/p>/);
    await admin('POST', `/api/blog/posts/${ia.id}/apagar`);
    // Volta como estava, para o resto do teste.
    await admin('POST', `/api/blog/posts/${av.id}/apagar`);
    dbx.prepare("UPDATE blog_posts SET secao='', destaque=0 WHERE id=?").run(post.id);
    pg = (await anon('GET', '/blog')).data;
    assert.doesNotMatch(pg, /bchips|bdest/, 'sem assuntos nem destaque, a grade simples');
  }

  // Depois de publicado, o endereço não muda (links já compartilhados continuam valendo).
  r = await admin('PUT', '/api/blog/posts/' + post.id, { ...novo, title: 'Título novo' });
  assert.equal(r.data.post.slug, 'como-comecar-a-arvore-da-familia');
  assert.match((await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data, /<h1>Título novo<\/h1>/);

  // Dois textos com o mesmo título ganham endereços diferentes; "escrever" e "img" não podem ser endereço.
  const b = (await admin('POST', '/api/blog/posts', { title: 'Título novo' })).data.post;
  assert.equal(b.slug, 'titulo-novo');
  const c = (await admin('POST', '/api/blog/posts', { title: 'Título novo' })).data.post;
  assert.equal(c.slug, 'titulo-novo-2');
  assert.equal((await admin('POST', '/api/blog/posts', { title: 'Escrever' })).data.post.slug, 'escrever-2');

  // Conserto ao iniciar: texto publicado com "-2" volta ao endereço do título (o "-2" leva para lá), a sobra de foto
  // sugerida sai do texto e links para endereços que não existem mais vão para o texto certo. O texto de antes fica guardado.
  {
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-blogfix-')), { openDb } = require('../src/db');
    const b2 = openDb(path.join(d2, 'arvore.db')), t = new Date().toISOString();
    const ins = b2.prepare("INSERT INTO blog_posts(slug,title,summary,body,status,created_at,published_at) VALUES(?,?,'',?,?,?,?)");
    ins.run('oce-e-fi-dequem', 'Ocê é fi dequem?', 'velho', 'apagado', t, null);
    ins.run('oce-e-fi-dequem-2', 'Ocê é fi dequem?', 'Antes.\n\n![Caixa](/blog/img/0123456789abcdef)\n[ma caixa de madeira. Foto: Ana / Unsplash](https://images.unsplash.com/photo-1?w=1600) ![Mãos. Foto: Zé / Unsplash](https://images.unsplash.com/photo-2?w=1600)\n![Mãos. Foto: Zé / Unsplash](https://images.unsplash.com/photo-2?w=1600)\n\nDepois.\n\nLeia [irmãos](https://blog.dequem.test/irmaos-com-sobrenomes-diferentes) e [o guia](https://blog.dequem.test/como-fazer-arvore-2).', 'publicado', t, t);
    ins.run('por-que-os-irmaos-do-seu-bisavo-tinham-sobrenomes-diferentes', 'Por que os irmãos do seu bisavô tinham sobrenomes diferentes?', 'x', 'publicado', t, t);
    ins.run('como-fazer-arvore-2', 'Como fazer árvore', 'Volta para [o começo](https://blog.dequem.test/oce-e-fi-dequem-2#comentarios).', 'publicado', t, t);
    b2.close();
    require('child_process').execFileSync(process.execPath, ['-e', "require('./server'); process.exit(0)"], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: d2, BLOG_HOST: 'blog.dequem.test', DOMAIN: 'dequem.test', PORT: '0' }, stdio: 'pipe' });
    const b3 = openDb(path.join(d2, 'arvore.db'));
    const oce = b3.prepare("SELECT * FROM blog_posts WHERE title='Ocê é fi dequem?' AND status='publicado'").get();
    assert.equal(oce.slug, 'oce-e-fi-dequem', '"-2" volta ao endereço do título');
    assert.equal(oce.body, 'Antes.\n\n![Caixa](/blog/img/0123456789abcdef)\n\nDepois.\n\nLeia [irmãos](https://blog.dequem.test/por-que-os-irmaos-do-seu-bisavo-tinham-sobrenomes-diferentes) e [o guia](https://blog.dequem.test/como-fazer-arvore).', 'sobra sai, links certos');
    assert.equal(b3.prepare("SELECT body FROM blog_posts WHERE title='Como fazer árvore'").get().body, 'Volta para [o começo](https://blog.dequem.test/oce-e-fi-dequem#comentarios).');
    assert.equal(b3.prepare('SELECT COUNT(*) n FROM blog_posts_antes').get().n, 2, 'o texto de antes fica guardado');
    b3.close();
  }
  // Link pago: [texto](url "patrocinado") vira rel="sponsored", e o texto avisa o leitor.
  assert.match(T.html('Veja [a loja](https://loja.ex.com "patrocinado") e [o arquivo](https://arq.ex.com).'), /<a href="https:\/\/loja\.ex\.com" target="_blank" rel="sponsored noopener" class="bpago">a loja<\/a> e <a href="https:\/\/arq\.ex\.com" target="_blank" rel="noopener">o arquivo<\/a>/);
  assert.equal(T.patrocinado('[a](https://x.com "patrocinado")'), true); assert.equal(T.patrocinado('[a](https://x.com)'), false);
  assert.deepEqual(T.pendencias('T', '', 'Veja [a loja](https://loja.ex.com "patrocinado").'), [], 'link pago não é marca de rascunho');
  {
    const pg = (await admin('POST', '/api/blog/posts', { title: 'Com link pago' })).data.post;
    await admin('PUT', '/api/blog/posts/' + pg.id, { title: 'Com link pago', body: 'Veja [a loja](https://loja.ex.com "patrocinado").' });
    await admin('POST', `/api/blog/posts/${pg.id}/publicar`);
    const h = (await anon('GET', '/blog/com-link-pago')).data;
    assert.match(h, /rel="sponsored noopener"/); assert.match(h, /Este texto tem link patrocinado/);
    await admin('POST', `/api/blog/posts/${pg.id}/apagar`);
  }
  // Página de parcerias: aberta, com o e-mail de contato, no sitemap e no rodapé.
  {
    const h = await anon('GET', '/blog/parcerias');
    assert.equal(h.status, 200); assert.match(h.data, /<h1>Parcerias e textos de convidados<\/h1>/);
    assert.match(h.data, /href="mailto:[^"?]+@[^"?]+\?subject=Parceria%20no%20blog%20do%20Dequem"/, 'e-mail de contato');
    assert.match(h.data, /marcado como patrocinado/);
    assert.match((await anon('GET', '/blog')).data, /<a href="\/blog\/parcerias">Parcerias<\/a>/, 'no rodapé');
    assert.match((await anon('GET', '/blog')).data, /href="https:\/\/www\.facebook\.com\/Dequem\.com\.br"[^>]*>Facebook<\/a>/, 'Facebook no rodapé do blog');
    assert.match((await anon('GET', '/blog')).data, /href="https:\/\/www\.instagram\.com\/dequem\.com\.br\/"[^>]*>Instagram<\/a>/, 'Instagram no rodapé do blog');
    assert.match((await anon('GET', '/sitemap.xml')).data, /\/parcerias<\/loc>/);
  }
  // Revisões (src/blog-revisoes.json): o texto publicado com os trechos antigos recebe os novos ao iniciar; fotos ficam; uma vez só.
  {
    const revs = require('../src/blog-revisoes.json'), fsx = require('fs');
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-blogrev-')), { openDb } = require('../src/db');
    const b2 = openDb(path.join(d2, 'arvore.db')), t = new Date().toISOString();
    // Um texto cujos trechos não dependem uns dos outros (num texto revisto duas vezes, a 2a revisão troca o que a 1a pôs).
    const indep = s => { const m = revs.filter(x => x.slug === s); return m.every(a => m.every(b => a === b || (!b.depois.includes(a.antes) && !b.antes.includes(a.antes) && !a.antes.includes(b.antes)))); };
    const slug = revs.map(r => r.slug).find(indep), minhas = revs.filter(r => r.slug === slug);
    let corpo = 'Começo.\n\n![Minha foto](/blog/img/0123456789abcdef)\n\n' + minhas.map(r => r.antes).join('\n\nMeio.\n\n') + '\n\nFim.';
    b2.prepare("INSERT INTO blog_posts(slug,title,summary,body,status,created_at,published_at) VALUES(?,?,'',?,'publicado',?,?)").run(slug, 'Rev', corpo, t, t);
    b2.close();
    const roda = () => require('child_process').execFileSync(process.execPath, ['-e', "require('./server'); process.exit(0)"], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: d2, PORT: '0' }, stdio: 'pipe' });
    roda(); roda();
    const b3 = openDb(path.join(d2, 'arvore.db')), novo = b3.prepare('SELECT body FROM blog_posts WHERE slug=?').get(slug).body;
    assert.equal(novo, 'Começo.\n\n![Minha foto](/blog/img/0123456789abcdef)\n\n' + minhas.map(r => r.depois).join('\n\nMeio.\n\n') + '\n\nFim.', 'trechos trocados, foto igual');
    assert.equal(b3.prepare('SELECT COUNT(*) n FROM blog_posts_antes').get().n, 1, 'uma vez só, com o texto de antes guardado');
    b3.close(); void fsx;
  }
  // Endereço: cópia apagada ou rascunho antigo do mesmo texto não segura o endereço (nada de "-2" à toa).
  {
    const um = (await admin('POST', '/api/blog/posts', { title: 'Mesmo título' })).data.post;
    assert.equal(um.slug, 'mesmo-titulo');
    await admin('POST', `/api/blog/posts/${um.id}/apagar`);
    const dois = (await admin('POST', '/api/blog/posts', { title: 'Mesmo título' })).data.post;
    assert.equal(dois.slug, 'mesmo-titulo', 'apagado cede o endereço');
    const tres = (await admin('POST', '/api/blog/posts', { title: 'Mesmo título' })).data.post;
    assert.equal(tres.slug, 'mesmo-titulo-2', 'rascunho segura enquanto ninguém publica');
    await admin('PUT', '/api/blog/posts/' + tres.id, { title: 'Mesmo título', body: 'Texto.' });
    const pub = (await admin('POST', `/api/blog/posts/${tres.id}/publicar`)).data.post;
    assert.equal(pub.slug, 'mesmo-titulo', 'ao publicar, o rascunho antigo cede o endereço');
    assert.match(require('../server').db.prepare('SELECT slug FROM blog_posts WHERE id=?').get(dois.id).slug, new RegExp(`^mesmo-titulo-${dois.id}`));
    // Endereço antigo de texto publicado leva para o novo.
    require('../server').db.prepare('INSERT INTO blog_slugs_antigos(slug,post_id) VALUES(?,?)').run('mesmo-titulo-2', tres.id);
    const velho = await anon('GET', '/blog/mesmo-titulo-2');
    assert.equal(velho.status, 301); assert.equal(velho.headers.get('location'), '/blog/mesmo-titulo');
    await admin('POST', `/api/blog/posts/${tres.id}/apagar`);
  }
  // Tirar do ar: volta a ser rascunho. Apagar: some do site e da lista, mas continua no banco.
  await admin('POST', `/api/blog/posts/${post.id}/tirar`);
  assert.equal((await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).status, 404);
  assert.doesNotMatch((await anon('GET', '/sitemap.xml')).data, /como-comecar/);
  await admin('POST', `/api/blog/posts/${b.id}/apagar`);
  const lista = (await admin('GET', '/api/blog/posts')).data.posts;
  assert.ok(!lista.some(p => p.id === b.id), 'apagado some da lista');
  assert.ok(lista.some(p => p.id === post.id));
  const { db } = require('../server');
  assert.equal(db.prepare('SELECT status FROM blog_posts WHERE id=?').get(b.id).status, 'apagado', 'nada é apagado de verdade');

  // Blog no endereço próprio (BLOG_HOST): blog.../ é a lista, blog.../SLUG é o texto, /blog do site principal leva para lá.
  await admin('POST', `/api/blog/posts/${post.id}/publicar`);
  process.env.BLOG_HOST = 'blog.localhost';
  const porta = server.address().port;
  const pedir = (host, url, cookie) => new Promise((ok, falha) => require('http').get({ host: '127.0.0.1', port: porta, path: url, headers: { host: `${host}:${porta}`, ...(cookie ? { cookie } : {}) } }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => ok({ status: r.statusCode, headers: r.headers, data: d })); }).on('error', falha));
  let b2 = await pedir('blog.localhost', '/');
  assert.equal(b2.status, 200);
  assert.match(b2.data, /href="\/como-comecar-a-arvore-da-familia"/, 'no endereço do blog, os links não têm /blog');
  assert.match(b2.data, new RegExp(`<link rel="canonical" href="http://blog\\.localhost:${porta}/">`));
  assert.match(b2.data, new RegExp(`class="btn lpenter" href="http://localhost:${porta}/entrar">Entrar no livro da família`), 'no topo, a entrada para o livro');
  b2 = await pedir('blog.localhost', '/como-comecar-a-arvore-da-familia');
  assert.equal(b2.status, 200);
  assert.equal(b2.headers['x-robots-tag'], 'index, follow');
  assert.match(b2.data, new RegExp(`<link rel="canonical" href="http://blog\\.localhost:${porta}/como-comecar-a-arvore-da-familia">`));
  assert.match(b2.data, new RegExp(`og:image" content="http://blog\\.localhost:${porta}/brand/icon-512\\.png"`));
  // Data e autor para o Google (BlogPosting), sem nada que feche o <script>.
  const ld = b2.data.match(/<script type="application\/ld\+json">([^<]*)<\/script>/);
  assert.ok(ld, 'marcação de data e autor no texto publicado');
  const dado = JSON.parse(ld[1]);
  assert.equal(dado['@type'], 'BlogPosting');
  assert.equal('<h1>' + dado.headline + '</h1>', b2.data.match(/<h1>[^<]*<\/h1>/)[0], 'título igual ao da página');
  assert.ok(dado.author && dado.author.name, 'autor do texto');
  assert.equal(dado.url, `http://blog.localhost:${porta}/como-comecar-a-arvore-da-familia`);
  assert.ok(dado.datePublished && dado.dateModified);
  assert.equal(dado.publisher.name, 'Dequem');
  assert.match(b2.data, /<meta property="article:published_time" content="\d{4}-/);
  assert.equal((await pedir('blog.localhost', '/blog/img/' + img.id)).status, 200, 'fotos abrem no endereço do blog');
  assert.equal((await pedir('blog.localhost', '/style.css')).status, 200);
  assert.equal((await pedir('blog.localhost', '/parcerias')).status, 200, 'parcerias no endereço do blog');
  assert.equal((await pedir('localhost', '/blog/parcerias')).headers.location, `http://blog.localhost:${porta}/parcerias`);
  b2 = await pedir('blog.localhost', '/entrar');
  assert.equal(b2.status, 302); assert.equal(b2.headers.location, `http://localhost:${porta}/entrar`, 'o resto vai para o site principal');
  assert.equal((await pedir('blog.localhost', '/api/tree')).status, 302, 'a árvore nunca abre no endereço do blog');
  assert.match((await pedir('blog.localhost', '/robots.txt')).data, new RegExp(`Allow: /\n\nSitemap: http://blog\\.localhost:${porta}/sitemap.xml`));
  assert.match((await pedir('blog.localhost', '/sitemap.xml')).data, new RegExp(`<loc>http://blog\\.localhost:${porta}/como-comecar-a-arvore-da-familia</loc>`));
  const rb = (await pedir('localhost', '/robots.txt')).data;
  assert.match(rb, /^User-agent: \*\nAllow: \/\$\nAllow: \/termos\$\n[\s\S]*Disallow: \/\n$/, 'site principal: só a entrada e os termos para o Google');
  assert.doesNotMatch(rb, /Allow: \/blog|Sitemap/, 'o blog tem o seu próprio robots.txt');
  b2 = await pedir('localhost', '/blog');
  assert.equal(b2.status, 301); assert.equal(b2.headers.location, `http://blog.localhost:${porta}/`);
  b2 = await pedir('localhost', '/blog/como-comecar-a-arvore-da-familia');
  assert.equal(b2.status, 301); assert.equal(b2.headers.location, `http://blog.localhost:${porta}/como-comecar-a-arvore-da-familia`);
  const rasc = (await admin('POST', '/api/blog/posts', { title: 'Rascunho do Leo' })).data.post;
  assert.equal((await pedir('localhost', '/blog/' + rasc.slug)).status, 404, 'rascunho não vai para o blog: fica no site principal');
  assert.equal((await pedir('localhost', '/blog/escrever')).status, 302);
  assert.equal((await pedir('localhost', '/blog/escrever')).headers.location, '/entrar', 'tela de escrever continua no site principal');
  // Entrou no livro, entrou no blog: o site principal põe o cookie do blog no domínio comum.
  {
    Object.assign(process.env, { DOMAIN: 'dequem.test', BLOG_HOST: 'blog.dequem.test' });
    const adm = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get();
    const sid = require('crypto').randomBytes(16).toString('hex');
    db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(sid, adm.id, Date.now() + 864e5);
    let q = await pedir('dequem.test', '/api/me', 'sid=' + sid);
    const ck = [].concat(q.headers['set-cookie'] || []).find(c => c.startsWith('leitor='));
    assert.ok(ck && /Domain=dequem\.test/.test(ck) && /HttpOnly/.test(ck), 'cookie do blog no domínio comum');
    const leitorCk = ck.split(';')[0];
    q = await pedir('dequem.test', '/api/me', 'sid=' + sid + '; ' + leitorCk);
    assert.ok(![].concat(q.headers['set-cookie'] || []).some(c => c.startsWith('leitor=')), 'já tem: não põe de novo');
    q = await pedir('blog.dequem.test', '/como-comecar-a-arvore-da-familia', leitorCk);
    assert.match(q.data, /Comentando como <b>/, 'no blog, já entrado');
    q = await pedir('blog.dequem.test', '/como-comecar-a-arvore-da-familia');
    assert.match(q.data, /href="http:\/\/dequem\.test\/blog\/comentar\/como-comecar-a-arvore-da-familia">Entrar<\/a>/, 'sem conta: Entrar');
    assert.match(q.data, /href="http:\/\/dequem\.test\/comecar">Criar conta<\/a>/, 'sem conta: Criar conta');
    q = await pedir('dequem.test', '/blog/comentar/como-comecar-a-arvore-da-familia');
    assert.equal(q.headers.location, '/entrar?volta=%2Fblog%2Fcomentar%2Fcomo-comecar-a-arvore-da-familia', 'Entrar sem conta: vai entrar e volta');
    q = await pedir('dequem.test', '/blog/comentar/como-comecar-a-arvore-da-familia', 'sid=' + sid);
    assert.equal(q.headers.location, `http://blog.dequem.test:${porta}/como-comecar-a-arvore-da-familia#comentarios`, 'entrado: volta para os comentários');
    assert.ok([].concat(q.headers['set-cookie'] || []).some(c => c.startsWith('leitor=')), 'e leva o cookie do blog');
    delete process.env.DOMAIN;
  }
  delete process.env.BLOG_HOST;

  // Texto da semana enviado de fora: só com a chave, vira rascunho (nunca publicado), não duplica, avisa o administrador.
  const receber = (md, chave, tipo = 'text/markdown; charset=utf-8') => fetch(base + '/api/blog/receber', { method: 'POST', headers: { 'content-type': tipo, ...(chave ? { authorization: 'Bearer ' + chave } : {}) }, body: md }).then(async r => ({ status: r.status, data: await r.json() }));
  const semana = '---\ntítulo: "Onde achar a certidão do bisavô"\nresumo: "Cartório, paróquia e FamilySearch."\ncapa: "Livro antigo de cartório"\n---\n\nTexto.\n\n![Livro de batismo, 1890](foto)\n';
  assert.equal((await receber(semana, 'x'.repeat(40))).status, 404, 'sem BLOG_CHAVE no .env, fica desligado');
  process.env.BLOG_CHAVE = 'k'.repeat(48);
  assert.equal((await receber(semana)).status, 401, 'sem chave não entra');
  assert.equal((await receber(semana, 'errada'.repeat(8))).status, 401, 'chave errada não entra');
  const ok = await receber(semana, 'k'.repeat(48));
  assert.equal(ok.status, 200); assert.equal(ok.data.post.status, 'rascunho');
  const chegou = (await admin('GET', '/api/blog/posts')).data.posts.find(p => p.id === ok.data.post.id);
  assert.equal(chegou.status, 'rascunho', 'chega como rascunho'); assert.equal(chegou.coverHint, 'Livro antigo de cartório'); assert.equal(chegou.summary, 'Cartório, paróquia e FamilySearch.');
  assert.equal(chegou.body, 'Texto.\n\n![Livro de batismo, 1890](foto)');
  assert.equal((await anon('GET', '/blog/' + ok.data.post.slug)).status, 404, 'rascunho recebido não aparece para ninguém');
  assert.match(JSON.stringify((await admin('GET', '/api/notifications')).data.notifications), /Chegou um texto novo para o blog: \\"Onde achar a certidão do bisavô\\".*1 lugar de foto/);
  const dup = await receber(semana, 'k'.repeat(48));
  assert.equal(dup.data.jaExiste, true); assert.equal(dup.data.post.id, ok.data.post.id, 'mandar de novo não duplica');
  assert.equal((await receber('Sem cabeçalho nenhum', 'k'.repeat(48))).status, 400, 'sem título não entra');
  assert.equal((await receber(semana, 'k'.repeat(48), 'application/x-www-form-urlencoded')).status, 400, 'só aceita o arquivo de texto');
  for (let i = 0; i < 10; i++) await receber(semana, 'e'.repeat(48));
  assert.equal((await receber(semana, 'k'.repeat(48))).status, 429, 'muitas chaves erradas fecham a porta');
  delete process.env.BLOG_CHAVE;

  // Sobre o autor: só o administrador mexe; "puxar da ficha" só sugere (nome e cidade, sem datas);
  // a foto é sempre a foto de perfil da ficha (cópia limpa, que troca sozinha), e só aparece com "Mostrar" ligado.
  assert.equal((await membro('GET', '/api/blog/autor')).status, 403);
  r = await admin('GET', '/api/blog/autor');
  assert.deepEqual(r.data.autor, { nome: '', sobre: '', mostrar: false });
  assert.equal(r.data.foto, '', 'sem ficha, sem foto');
  assert.match(r.data.sugestao.sobre, /^Leo criou o Dequem/);
  const leoId = db.prepare("SELECT id FROM users WHERE email='leo@ex.com'").get().id;
  const umPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  db.prepare("INSERT INTO people(id,name,birth,birth_place,photo_file_id,created_at,updated_at) VALUES('pleo','Wemerson Duarte Melo','12/03/1980','Itaipé','fleo',datetime('now'),datetime('now'))").run();
  for (const id of ['fleo', 'fleo2']) {
    fs.writeFileSync(path.join(dir, 'uploads', id + '.png'), umPng);
    db.prepare("INSERT INTO files(id,person_id,stored_name,original_name,mime,size,created_by,created_at) VALUES(?,'pleo',?,'eu.png','image/png',70,?,datetime('now'))").run(id, id + '.png', leoId);
  }
  db.prepare("UPDATE users SET person_id='pleo' WHERE id=?").run(leoId);
  r = await admin('GET', '/api/blog/autor');
  assert.equal(r.data.sugestao.nome, 'Wemerson Duarte Melo');
  assert.match(r.data.sugestao.sobre, /^Wemerson Duarte Melo nasceu em Itaipé e criou o Dequem/);
  assert.ok(!/1980/.test(JSON.stringify(r.data)), 'nada de data de nascimento');
  assert.equal(r.data.foto, `/blog/img/autor/${leoId}?v=fleo`, 'a foto é a do perfil da ficha');
  assert.equal((await admin('GET', r.data.foto)).status, 200, 'o autor vê a prévia');
  assert.equal((await anon('GET', r.data.foto)).status, 404, 'com "Mostrar" desligado, a foto não abre para ninguém');
  assert.equal((await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data.includes('bautor'), false);
  assert.equal((await admin('PUT', '/api/blog/autor', { nome: '', mostrar: true })).status, 400);
  assert.match((await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data, /Por Leo · /, 'sem "Sobre o autor", vale o nome da conta');
  r = await admin('PUT', '/api/blog/autor', { nome: 'Léo Duarte', sobre: 'Mora em Copenhague.\n<b>Mineiro</b> de coração.', mostrar: true });
  assert.match((await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data, /Por Léo Duarte · /, 'embaixo do título, o mesmo nome de "Sobre o autor"');
  assert.equal(r.data.autor.mostrar, true);
  r = await anon('GET', '/blog/como-comecar-a-arvore-da-familia');
  assert.match(r.data, new RegExp(`<aside class="bautor" aria-label="Sobre o autor"><img src="/blog/img/autor/${leoId}\\?v=fleo" alt="Léo Duarte"[^>]*><div><p class="bautorkicker">Sobre o autor</p><h2>Léo Duarte</h2><p>Mora em Copenhague.</p><p>&lt;b&gt;Mineiro&lt;/b&gt; de coração.</p></div></aside>`));
  const fotoPub = await fetch(base + `/blog/img/autor/${leoId}?v=fleo`);
  assert.equal(fotoPub.status, 200); assert.equal(fotoPub.headers.get('content-type'), 'image/jpeg', 'cópia limpa em JPG');
  db.prepare("UPDATE people SET photo_file_id='fleo2' WHERE id='pleo'").run();
  assert.match((await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data, new RegExp(`/blog/img/autor/${leoId}\\?v=fleo2`), 'trocou a foto da ficha, troca no blog');
  await admin('PUT', '/api/blog/autor', { nome: 'Léo Duarte', mostrar: false });
  assert.ok(!(await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data.includes('bautor'), 'desligado some');
  db.prepare("UPDATE users SET person_id='' WHERE id=?").run(leoId);

  // Partilhar e comentar: links simples para WhatsApp e Facebook; comentário aparece na hora; preconceito sai.
  r = await anon('GET', '/blog/como-comecar-a-arvore-da-familia');
  assert.match(r.data, /href="https:\/\/wa\.me\/\?text=T%C3%ADtulo%20novo%20http%3A%2F%2F[^"]+%2Fblog%2Fcomo-comecar-a-arvore-da-familia"/, 'WhatsApp com título e link');
  assert.match(r.data, /facebook\.com\/sharer\/sharer\.php\?u=http/);
  const postId = require('../server').db.prepare("SELECT id FROM blog_posts WHERE slug='como-comecar-a-arvore-da-familia'").get().id;
  // Comentar é só para quem tem conta num livro (escolha do Leo). Quem não entrou vê o convite.
  assert.match(r.data, /data-leitor/, 'pede para entrar com a conta');
  assert.match(r.data, /href="\/blog\/comentar\/como-comecar-a-arvore-da-familia">Entrar<\/a> <a class="btn" href="\/comecar">Criar conta<\/a>/, 'Entrar ou Criar conta');
  const fora = client();
  r = await fora('GET', '/blog/como-comecar-a-arvore-da-familia');
  assert.match(r.data, /<form class="bcomform" data-leitor>/, 'conta de outro livro: código no e-mail');
  assert.ok(!/data-comentar=/.test(r.data), 'sem entrar, sem caixa de comentário');
  assert.equal((await fora('POST', '/api/blog/comentar', { post: postId, texto: 'oi' })).status, 401, 'sem entrar não comenta');
  // Inscrição só do blog: nome e e-mail, código de 6 números no e-mail. Não abre a árvore.
  const mail = require('../src/mail');
  const bcrypt = require('bcryptjs');
  const conta = (nome, email) => require('../server').db.prepare("INSERT INTO users(name,email,pass_hash,role,active,created_at) VALUES(?,?,?,'member',1,?)").run(nome, email, bcrypt.hashSync('x' + Math.random(), 4), new Date().toISOString());
  async function leitor(nome, email) {
    conta(nome, email);
    const c = client();
    assert.equal((await c('POST', '/api/blog/leitor/codigo', { email })).status, 200);
    let m; for (let t = 0; t < 50 && !m; t++) { m = [...mail.sent].reverse().find(x => x.to === email); if (!m) await new Promise(ok => setTimeout(ok, 20)); }
    assert.ok(m, 'código chegou no e-mail');
    const code = m.text.match(/\b(\d{6})\b/)[1];
    assert.equal((await c('POST', '/api/blog/leitor/entrar', { email, codigo: '000000' === code ? '111111' : '000000' })).status, 401, 'código errado');
    assert.equal((await c('POST', '/api/blog/leitor/entrar', { email, codigo: code })).status, 200);
    return c;
  }
  assert.equal((await fora('POST', '/api/blog/leitor/codigo', { email: 'nao-e-email' })).status, 400);
  // Sem conta: a resposta é a mesma, mas nenhum código sai.
  const antes = mail.sent.length;
  assert.equal((await fora('POST', '/api/blog/leitor/codigo', { email: 'sem-conta@ex.com' })).status, 200);
  await new Promise(ok => setTimeout(ok, 200));
  assert.equal(mail.sent.length, antes, 'sem conta, sem código');
  assert.equal((await fora('POST', '/api/blog/leitor/entrar', { email: 'sem-conta@ex.com', codigo: '123456' })).status, 401);
  const lia = await leitor('Dona <b>Lia</b>', 'lia@ex.com');
  assert.ok(!((await lia('GET', '/api/me')).data || {}).user, 'entrar no blog não abre a árvore');
  assert.equal((await lia('GET', '/api/blog/leitor')).data.leitor.nome, 'Dona <b>Lia</b>');
  r = await lia('GET', '/blog/como-comecar-a-arvore-da-familia');
  assert.match(r.data, /Comentando como <b>Dona &lt;b&gt;Lia&lt;\/b&gt;<\/b>/);
  assert.equal((await lia('POST', '/api/blog/comentar', { post: postId, texto: 'compre', site: 'http://spam' })).status, 200, 'robô: finge que deu certo');
  assert.equal((await lia('POST', '/api/blog/comentar', { post: postId, texto: 'a https://x.com b https://y.com c https://z.com' })).status, 400, 'muitos links');
  r = await lia('POST', '/api/blog/comentar', { post: postId, nome: 'Outro nome', texto: 'Minha vó contava assim.\nE eu anotei.' });
  assert.equal(r.status, 200); assert.equal(r.data.publicado, true, 'comentário aparece na hora');
  assert.equal((await lia('POST', '/api/blog/comentar', { post: rasc.id, texto: 'oi' })).status, 404, 'rascunho não recebe comentário');
  r = await anon('GET', '/blog/como-comecar-a-arvore-da-familia');
  assert.match(r.data, /Comentários \(1\)<\/h2>/);
  assert.match(r.data, /<b>Dona &lt;b&gt;Lia&lt;\/b&gt;<\/b>[\s\S]*<p>Minha vó contava assim\.<\/p><p>E eu anotei\.<\/p>/, 'aparece na hora, com o nome da inscrição, escapado');
  assert.ok(!r.data.includes('lia@ex.com'), 'e-mail não aparece no blog');
  assert.ok(!JSON.stringify((await admin('GET', '/api/blog/comentarios')).data).includes('compre'), 'o do robô nem foi guardado');
  assert.match(JSON.stringify((await admin('GET', '/api/notifications')).data), /Dona <b>Lia<\/b> comentou no blog/);
  assert.equal((await membro('GET', '/api/blog/comentarios')).status, 403);
  const com = (await admin('GET', '/api/blog/comentarios')).data.comentarios.find(c => c.nome === 'Dona <b>Lia</b>');
  assert.equal(com.status, 'aprovado'); assert.equal(com.email, 'lia@ex.com', 'o administrador vê o e-mail');
  // Resposta: fica embaixo do comentário; resposta de resposta vai para o mesmo comentário de cima (um nível só).
  const zeca = await leitor('Zeca', 'zeca@ex.com');
  assert.equal((await zeca('POST', '/api/blog/comentar', { post: postId, parent: com.id, texto: 'A minha também!' })).data.publicado, true);
  const resp = (await admin('GET', '/api/blog/comentarios')).data.comentarios.find(c => c.nome === 'Zeca');
  assert.equal(resp.parentId, com.id);
  await lia('POST', '/api/blog/comentar', { post: postId, parent: resp.id, texto: 'Que bom.' });
  assert.equal((await admin('GET', '/api/blog/comentarios')).data.comentarios.find(c => c.texto === 'Que bom.').parentId, com.id);
  // Quem tem conta no livro e está entrado comenta com a conta, sem inscrição.
  assert.equal((await admin('POST', '/api/blog/comentar', { post: postId, texto: 'Obrigado a todos.' })).data.publicado, true);
  r = await anon('GET', '/blog/como-comecar-a-arvore-da-familia');
  assert.match(r.data, /Comentários \(4\)/);
  assert.match(r.data, /<ol class="bcomresp"><li id="c\d+"><p class="bcomquem"><b>Zeca<\/b>/, 'resposta embaixo do comentário');
  // Palavra que pode ser preconceito: fica escondido até o administrador olhar.
  const x = await leitor('X', 'x@ex.com');
  r = await x('POST', '/api/blog/comentar', { post: postId, texto: 'Esse povo é tudo MACACO' });
  assert.equal(r.data.publicado, false);
  assert.ok(!(await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data.includes('MACACO'), 'suspeito não aparece');
  const susp = (await admin('GET', '/api/blog/comentarios')).data.comentarios.find(c => c.nome === 'X');
  assert.equal(susp.status, 'pendente'); assert.equal(susp.motivo, 'palavra suspeita');
  // Bloquear: não comenta mais, e os comentários dele saem do blog.
  assert.equal((await membro('POST', `/api/blog/leitores/${susp.leitorId}/bloquear`)).status, 403);
  await admin('POST', `/api/blog/leitores/${susp.leitorId}/bloquear`);
  assert.equal((await x('POST', '/api/blog/comentar', { post: postId, texto: 'de novo' })).status, 401, 'bloqueado: a sessão caiu');
  assert.equal(require('../server').db.prepare("SELECT status FROM blog_comentarios WHERE nome='X'").get().status, 'apagado', 'comentários do bloqueado saem');
  assert.equal(require('../server').db.prepare("SELECT bloqueado FROM blog_leitores WHERE email='x@ex.com'").get().bloqueado, 1);
  // Denunciar: 3 pessoas diferentes escondem; a mesma pessoa conta uma vez só.
  for (let k = 0; k < 3; k++) await anon('POST', `/api/blog/comentarios/${resp.id}/denunciar`);
  assert.equal((await admin('GET', '/api/blog/comentarios')).data.comentarios.find(c => c.id === resp.id).denuncias, 1, 'mesma pessoa: uma denúncia');
  require('../server').db.prepare('UPDATE blog_comentarios SET denuncias=2 WHERE id=?').run(com.id);
  await anon('POST', `/api/blog/comentarios/${com.id}/denunciar`);
  r = await anon('GET', '/blog/como-comecar-a-arvore-da-familia');
  assert.ok(!r.data.includes('Minha vó contava'), '3 denúncias: escondido');
  assert.match(JSON.stringify((await admin('GET', '/api/notifications')).data), /3 denúncias/);
  assert.equal((await membro('POST', `/api/blog/comentarios/${com.id}/aprovar`)).status, 403);
  await admin('POST', `/api/blog/comentarios/${com.id}/aprovar`);
  assert.ok((await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data.includes('Minha vó contava'), '"Mostrar no blog" volta');
  await admin('POST', `/api/blog/comentarios/${com.id}/apagar`);
  assert.ok(!(await anon('GET', '/blog/como-comecar-a-arvore-da-familia')).data.includes('Minha vó contava'), 'apagado sai do blog');
  assert.equal(require('../server').db.prepare('SELECT status FROM blog_comentarios WHERE id=?').get(com.id).status, 'apagado', 'apagado fica guardado');
  // Conta de outro livro (livro por código, banco próprio) também comenta.
  {
    const sdb = require('../server').db;
    sdb.prepare("INSERT INTO books(code,family,setup_key,status,created_at) VALUES('BLOGX','Silva','k','active',?)").run(new Date().toISOString());
    const ldb = require('../src/db').openDb(path.join(dir, 'livros-codigo', 'BLOGX', 'arvore.db'));
    ldb.prepare("INSERT INTO users(name,email,pass_hash,role,active,created_at) VALUES('Rosa Silva','rosa@ex.com','x','admin',1,?)").run(new Date().toISOString()); ldb.close();
    const rosa = client();
    await rosa('POST', '/api/blog/leitor/codigo', { email: 'rosa@ex.com' });
    let m; for (let t = 0; t < 50 && !m; t++) { m = mail.sent.find(x => x.to === 'rosa@ex.com'); if (!m) await new Promise(ok => setTimeout(ok, 20)); }
    assert.ok(m, 'conta de outro livro recebe o código');
    assert.equal((await rosa('POST', '/api/blog/leitor/entrar', { email: 'rosa@ex.com', codigo: m.text.match(/\b(\d{6})\b/)[1] })).status, 200);
    assert.equal((await rosa('GET', '/api/blog/leitor')).data.leitor.nome, 'Rosa Silva', 'nome da conta do livro');
  }
  // Sair.
  await zeca('POST', '/api/blog/leitor/sair');
  assert.equal((await zeca('GET', '/api/blog/leitor')).data.leitor, null);
  // Limite: 5 comentários a cada 15 minutos por endereço.
  let st = 0; for (let i = 0; i < 6 && st !== 429; i++) st = (await lia('POST', '/api/blog/comentar', { post: postId, texto: 'oi ' + i })).status;
  assert.equal(st, 429, 'comentários seguidos demais param');

  // Fotos sugeridas: o servidor baixa só de Unsplash, Pexels, Pixabay e Wikimedia (aqui trocados por um servidor local).
  const fotoPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fontes = require('http').createServer((q, s2) => {
    if (q.url === '/ok.png') return s2.writeHead(200, { 'content-type': 'image/png' }).end(fotoPng);
    if (q.url === '/volta-boa') return s2.writeHead(302, { location: 'https://upload.wikimedia.org/ok.png' }).end();
    if (q.url === '/volta-ruim') return s2.writeHead(302, { location: 'http://127.0.0.1:1/segredo' }).end();
    s2.writeHead(200, { 'content-type': 'text/html' }).end('<html>');
  }).listen(0);
  process.env.BLOG_FONTE_TESTE = `http://127.0.0.1:${fontes.address().port}`;
  assert.equal((await membro('POST', '/api/blog/sugestao', { url: 'https://images.unsplash.com/ok.png' })).status, 403, 'só o administrador');
  r = await admin('POST', '/api/blog/sugestao', { url: 'https://images.unsplash.com/ok.png' });
  assert.equal(r.status, 200); assert.match(r.data.url, /^\/blog\/img\/[a-f0-9]{16}$/, 'baixou e guardou como foto do blog');
  assert.equal((await anon('GET', r.data.url)).status, 200);
  assert.equal((await admin('POST', '/api/blog/sugestao', { url: 'https://images.pexels.com/volta-boa' })).status, 200, 'segue para outro site de fotos livres');
  assert.match((await admin('POST', '/api/blog/sugestao', { url: 'https://images.pexels.com/volta-ruim' })).data.error, /não permitido/, 'não segue para outro lugar');
  assert.match((await admin('POST', '/api/blog/sugestao', { url: 'https://exemplo.com/ok.png' })).data.error, /não permitido/, 'só os sites de fotos livres');
  assert.match((await admin('POST', '/api/blog/sugestao', { url: 'https://cdn.pixabay.com/pagina' })).data.error, /não é de uma foto/);
  const prev = await admin('GET', '/api/blog/sugestao?url=' + encodeURIComponent('https://images.unsplash.com/ok.png'));
  assert.equal(prev.status, 200); assert.equal(prev.headers.get('content-type'), 'image/jpeg', 'prévia pequena para o editor');
  assert.equal((await anon('GET', '/api/blog/sugestao?url=' + encodeURIComponent('https://images.unsplash.com/ok.png'))).status, 403, 'quem não entrou não usa o servidor para baixar');
  delete process.env.BLOG_FONTE_TESTE; fontes.close();
  // No texto: opções seguidas são um lugar só; no blog não aparecem; usar uma deixa só ela, com o crédito.
  const op = 'Antes.\n\n![Cartório. Foto: Ana / Unsplash](https://images.unsplash.com/a.jpg)\n![Cartório. Foto: Bia / Pexels](https://images.pexels.com/b.jpg)\n\n![Igreja](foto)\n\n![Rua. Foto: Wikimedia Commons](https://upload.wikimedia.org/c.jpg)';
  assert.equal(T.vagas(op), 3); assert.equal(T.sugeridas(op), 2);
  assert.equal(T.html(op), '<p>Antes.</p>', 'sugestões não aparecem no blog');
  assert.match(T.html(op, { vagas: true }), /2 fotos sugeridas.*data-url="https:\/\/images\.unsplash\.com\/a\.jpg".*data-url="https:\/\/images\.pexels\.com\/b\.jpg"/);
  assert.equal(T.porFoto(op, 0, '/blog/img/0123456789abcdef', 'Cartório. Foto: Bia / Pexels'), 'Antes.\n\n![Cartório. Foto: Bia / Pexels](/blog/img/0123456789abcdef)\n\n![Igreja](foto)\n\n![Rua. Foto: Wikimedia Commons](https://upload.wikimedia.org/c.jpg)');
  assert.equal(T.html('![x](https://exemplo.com/a.jpg)').includes('<img'), false, 'foto de outro site não vira foto');
  assert.deepEqual(T.capaPartes('Livro antigo | https://images.unsplash.com/a.jpg | https://exemplo.com/b.jpg | https://cdn.pixabay.com/c.jpg'), { texto: 'Livro antigo', urls: ['https://images.unsplash.com/a.jpg', 'https://cdn.pixabay.com/c.jpg'] });

  // A página de entrada leva ao blog.
  assert.match((await anon('GET', '/')).data, /href="\/blog"/);

  console.log('OK: blog de dicas — aberto para todos e para o Google, só o administrador escreve, rascunho escondido, publicar, tirar do ar, apagar sem perder, fotos limpas, texto sem HTML perigoso, sitemap e robots');
  server.close(); process.exit(0);
})().catch(e => { console.error('FALHOU:', e.stack); process.exit(1); });
