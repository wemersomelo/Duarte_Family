// Escrever no blog (só o administrador): lista dos textos, rascunho, publicar, tirar do ar, fotos.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = window.BlogTexto.esc;
  const f = $('#bForm'), body = $('#bBody'), vis = $('#bVisual');
  let visual = true; // escrever vendo o resultado; o outro modo mostra o texto com as marcas (## e **)
  const V = window.BlogVisual;
  const mostraNoVisual = () => { vis.innerHTML = V.paraTela(body.value); if (typeof fechaFoto === 'function') fechaFoto(); };
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch {}
  let posts = [], atual = null, cover = '', mudou = false;

  async function api(url, opt = {}) {
    const o = { method: opt.method || 'GET', headers: {} };
    if (opt.form) o.body = opt.form;
    else if (opt.body) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(opt.body); }
    const r = await fetch(url, o);
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) { location.href = '/entrar'; throw new Error(d.error || 'Entre na sua conta.'); }
    if (!r.ok) throw new Error(d.error || 'Não foi possível. Tente de novo.');
    return d;
  }
  const dataCurta = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '';
  const ESTADO = { rascunho: 'Rascunho', publicado: 'Publicado' };

  function lista() {
    const marcados = new Set([...document.querySelectorAll('[data-marca]:checked')].map(c => +c.dataset.marca));
    $('#bList').innerHTML = posts.length ? posts.map(p => `<li${atual && atual.id === p.id ? ' class="on"' : ''}><input type="checkbox" class="bmarca" data-marca="${p.id}" aria-label="Marcar ${esc(p.title)} para apagar"${marcados.has(p.id) ? ' checked' : ''}><button type="button" class="link" data-open="${p.id}">${esc(p.title)}</button> <span class="bbadge ${p.status}">${ESTADO[p.status] || p.status}</span> <small>${esc(dataCurta(p.updatedAt))}</small> <button type="button" class="link danger" data-apaga="${p.id}">apagar</button></li>`).join('')
      : '<li class="note">Nenhum texto ainda. Toque em "Novo texto".</li>';
    contaMarcados();
  }
  function contaMarcados() {
    const n = document.querySelectorAll('[data-marca]:checked').length;
    $('#bBulk').hidden = !n; $('#bDelMarcados').textContent = n === 1 ? 'Apagar o texto marcado' : `Apagar os ${n} textos marcados`;
  }
  // Apagar da lista (um, ou vários marcados): some do blog e da lista, mas fica guardado no banco.
  async function apagarVarios(ids) {
    if (!ids.length) return;
    const nomes = ids.map(id => (posts.find(p => p.id === id) || {}).title).filter(Boolean);
    const publicados = ids.filter(id => (posts.find(p => p.id === id) || {}).status === 'publicado').length;
    if (!confirm(`Apagar ${ids.length === 1 ? 'este texto' : `estes ${ids.length} textos`}?\n\n${nomes.map(n => '- ' + n).join('\n')}${publicados ? '\n\nAtenção: ' + (publicados === 1 ? 'um deles está publicado e sai' : publicados + ' deles estão publicados e saem') + ' do blog.' : ''}`)) return;
    try {
      for (const id of ids) await api(`/api/blog/posts/${id}/apagar`, { method: 'POST' });
      if (atual && ids.includes(atual.id)) { mudou = false; atual = null; f.hidden = true; history.replaceState(null, '', location.pathname); }
      document.querySelectorAll('[data-marca]').forEach(c => { c.checked = false; });
      await carregar();
    } catch (err) { erro(err); await carregar(); }
  }
  async function carregar() { posts = (await api('/api/blog/posts')).posts; lista(); }

  function mostraCapa() {
    $('#bCoverImg').hidden = !cover; $('#bCoverNone').hidden = !!cover; $('#bCoverRm').hidden = !cover;
    if (cover) $('#bCoverImg').src = `/blog/img/${cover}?mini=1`;
    previa();
  }
  function estado() {
    const pub = atual && atual.status === 'publicado';
    $('#bState').innerHTML = !atual ? 'Texto novo, ainda não salvo.' : pub ? `<b>Publicado</b> em ${esc(dataCurta(atual.publishedAt))}. Todo mundo pode ler.` : '<b>Rascunho</b>: só você vê.';
    $('#bSave').textContent = pub ? 'Salvar as mudanças' : 'Salvar rascunho';
    $('#bPub').hidden = pub;
    $('#bUnpub').hidden = !pub; $('#bDel').hidden = !atual;
    $('#bView').hidden = !atual; if (atual) $('#bView').href = '/blog/' + atual.slug;
  }
  function abrir(p) {
    if (mudou && !confirm('Você tem mudanças não salvas. Sair mesmo assim?')) return;
    atual = p || null; cover = p ? p.cover : '';
    f.elements.title.value = p ? p.title : ''; f.elements.summary.value = p ? p.summary : ''; body.value = p ? p.body : ''; mostraNoVisual();
    f.hidden = false; $('#bErr').textContent = ''; $('#bPrev').hidden = true; mudou = false;
    mostraCapa(); estado(); lista(); contar(); previa(); clearTimeout(timer); $('#bAuto').textContent = '';
    history.replaceState(null, '', p ? '#' + p.id : location.pathname);
    f.elements.title.focus();
  }
  async function salvar() {
    $('#bErr').textContent = '';
    const dados = { title: f.elements.title.value, summary: f.elements.summary.value, body: body.value, cover };
    if (!dados.title.trim()) { $('#bErr').textContent = 'Escreva o título.'; f.elements.title.focus(); throw new Error('sem título'); }
    const r = atual ? await api('/api/blog/posts/' + atual.id, { method: 'PUT', body: dados }) : await api('/api/blog/posts', { method: 'POST', body: dados });
    atual = r.post; mudou = false; await carregar(); estado(); history.replaceState(null, '', '#' + atual.id);
  }
  const avisa = (btn, txt) => { const t = btn.textContent; btn.textContent = txt; setTimeout(() => { btn.textContent = t; estado(); }, 1800); };
  async function acao(qual) {
    const r = await api(`/api/blog/posts/${atual.id}/${qual}`, { method: 'POST' });
    atual = r.post; await carregar();
  }
  const erro = err => { if (err.message !== 'sem título') $('#bErr').textContent = err.message; };

  $('#bNew').addEventListener('click', () => abrir(null));
  // Baixar o texto como arquivo .md, no modelo do blog: só título, resumo e texto.
  $('#bBaixar').addEventListener('click', () => {
    if (visual) body.value = V.paraTexto(vis);
    const t = f.elements.title.value.trim() || 'texto';
    const blob = new Blob([window.BlogTexto.paraArquivo({ title: t, summary: f.elements.summary.value, body: body.value })], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = window.BlogTexto.slug(t) + '.md';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  // Arquivo .md pronto: abre como texto novo (ainda não salvo), com título e resumo do cabeçalho.
  $('#bMdFile').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    const d = window.BlogTexto.lerArquivo(await file.text());
    abrir(null); if (f.hidden) return;
    f.elements.title.value = d.title; f.elements.summary.value = d.summary; body.value = d.body; mostraNoVisual(); mexeu();
    $('#bState').innerHTML = `Texto novo, vindo do arquivo <b>${esc(file.name)}</b>. Confira e toque em Salvar rascunho.`;
  });
  $('#bList').addEventListener('click', e => {
    const b = e.target.closest('[data-open]'); if (b) return abrir(posts.find(p => p.id === +b.dataset.open));
    const a = e.target.closest('[data-apaga]'); if (a) return apagarVarios([+a.dataset.apaga]);
  });
  $('#bList').addEventListener('change', e => { if (e.target.matches('[data-marca]')) contaMarcados(); });
  $('#bDelMarcados').addEventListener('click', () => apagarVarios([...document.querySelectorAll('[data-marca]:checked')].map(c => +c.dataset.marca)));
  $('#bDesmarcar').addEventListener('click', () => { document.querySelectorAll('[data-marca]').forEach(c => { c.checked = false; }); contaMarcados(); });
  $('#bSave').addEventListener('click', async e => { try { await salvar(); avisa(e.currentTarget, 'Salvo'); } catch (err) { erro(err); } });
  $('#bPub').addEventListener('click', async () => {
    if (!confirm('Publicar? O texto fica aberto para todo mundo e pode aparecer no Google.')) return;
    try { await salvar(); await acao('publicar'); estado(); } catch (err) { erro(err); }
  });
  $('#bUnpub').addEventListener('click', async () => {
    if (!confirm('Tirar do ar? O texto volta a ser rascunho e só você vê.')) return;
    try { await acao('tirar'); estado(); } catch (err) { erro(err); }
  });
  $('#bDel').addEventListener('click', async () => {
    if (!confirm('Apagar este texto? Ele some do blog e da sua lista.')) return;
    try { await acao('apagar'); mudou = false; atual = null; f.hidden = true; history.replaceState(null, '', location.pathname); lista(); } catch (err) { erro(err); }
  });
  $('#bPrevBtn').addEventListener('click', () => {
    const pv = $('#bPrev');
    pv.hidden = !pv.hidden; if (pv.hidden) return;
    const s = f.elements.summary.value.trim();
    pv.innerHTML = `<p class="bdraft">Prévia: é assim que o texto vai aparecer.</p><h1>${esc(f.elements.title.value)}</h1>${cover ? `<img class="bcoverbig" src="/blog/img/${cover}" alt="">` : ''}${s ? `<p class="bsummary">${esc(s)}</p>` : ''}<div class="btext">${window.BlogTexto.html(body.value)}</div>`;
    pv.scrollIntoView({ block: 'start' });
  });
  // Guardar sozinho: rascunho com título é salvo 3 segundos depois de parar de escrever.
  // Texto já publicado não se salva sozinho (cada mudança ia direto para quem está lendo): use "Salvar as mudanças".
  let timer = null, salvando = false;
  const hora = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function mexeu() {
    mudou = true; contar(); previa();
    clearTimeout(timer);
    if (atual && atual.status === 'publicado') { $('#bAuto').textContent = 'Mudanças ainda não salvas.'; return; }
    timer = setTimeout(autoSalvar, 3000);
  }
  async function autoSalvar() {
    if (!mudou || salvando || !f.elements.title.value.trim() || (atual && atual.status === 'publicado')) return;
    salvando = true; $('#bAuto').textContent = 'Guardando...';
    try { await salvar(); $('#bAuto').textContent = `Rascunho guardado às ${hora()}.`; }
    catch (err) { $('#bAuto').textContent = 'Não consegui guardar agora. Vou tentar de novo.'; timer = setTimeout(autoSalvar, 10000); }
    finally { salvando = false; }
  }
  f.addEventListener('input', e => { if (e.target === vis) body.value = V.paraTexto(vis); mexeu(); });
  // Trocar de modo: o texto com as marcas é sempre o mesmo que está guardado.
  $('#bModo').addEventListener('click', () => {
    visual = !visual;
    if (visual) mostraNoVisual();
    vis.hidden = !visual; body.hidden = visual; $('#bHelp').hidden = visual;
    $('#bModo').textContent = visual ? 'ver o texto com as marcas (## e **)' : 'voltar a escrever vendo o resultado';
    (visual ? vis : body).focus();
  });
  // Palavras e tempo de leitura (cerca de 200 palavras por minuto).
  function contar() {
    const n = window.BlogTexto.palavras(body.value);
    $('#bCount').textContent = `${n} ${n === 1 ? 'palavra' : 'palavras'} · ${window.BlogTexto.minutos(body.value)} min de leitura`;
  }
  // Como o texto aparece no Google e quando alguém compartilha o link (WhatsApp, Facebook).
  function previa() {
    const t = f.elements.title.value.trim() || 'Título do texto', s = f.elements.summary.value.trim();
    const slug = atual && atual.status === 'publicado' ? atual.slug : window.BlogTexto.slug(t);
    const url = `${location.host}/blog/${slug}`, corta = (x, n) => x.length > n ? x.slice(0, n - 1).trimEnd() + '…' : x;
    $('#bSeo').innerHTML = `<div class="bgoogle"><small>${esc(url)}</small><b>${esc(corta(t + ' · Dequem', 60))}</b><p>${s ? esc(corta(s, 155)) : '<i>Escreva um resumo: é ele que aparece aqui.</i>'}</p></div>
<div class="bshare">${cover ? `<img src="/blog/img/${cover}?mini=1" alt="">` : '<div class="bsharelogo"><img src="/brand/icon-192.png" alt=""></div>'}<div><small>${esc(location.host)}</small><b>${esc(corta(t, 70))}</b><p>${esc(corta(s || t, 110))}</p></div></div>`;
  }
  addEventListener('beforeunload', e => { if (mudou) { e.preventDefault(); e.returnValue = ''; } });

  // Botões de formatar: põem as marcas no texto, onde está o cursor.
  function inserir(antes, depois = '', exemplo = '') {
    const a = body.selectionStart, z = body.selectionEnd, sel = body.value.slice(a, z) || exemplo;
    body.setRangeText(antes + sel + depois, a, z, 'end');
    if (sel) body.setSelectionRange(a + antes.length, a + antes.length + sel.length); // o exemplo fica selecionado, pronto para trocar
    body.focus(); mexeu();
  }
  const comecoDeLinha = () => { const a = body.selectionStart; return a === 0 || body.value[a - 1] === '\n' ? '' : '\n\n'; };
  // No modo visual, os botões mexem no texto da tela. Guarda onde estava o cursor, porque a pergunta do link tira o foco.
  let guardado = null;
  const lembra = () => { const sel = getSelection(); if (sel.rangeCount && vis.contains(sel.anchorNode)) guardado = sel.getRangeAt(0).cloneRange(); };
  const volta = () => { vis.focus(); if (guardado) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(guardado); } };
  document.addEventListener('selectionchange', lembra);
  const blocoAtual = () => { let n = getSelection().anchorNode; while (n && n !== vis) { if (n.nodeType === 1 && /^(P|H2|H3|LI|BLOCKQUOTE|ASIDE|DIV)$/.test(n.tagName)) { const q = n.closest('blockquote,aside'); return q && vis.contains(q) ? q : n; } n = n.parentNode; } return null; };
  const sincroniza = () => { body.value = V.paraTexto(vis); mexeu(); };
  function comando(t) {
    volta();
    const b = blocoAtual();
    if (t === 'h2') document.execCommand('formatBlock', false, b && b.tagName === 'H2' ? 'p' : 'h2');
    if (t === 'b') document.execCommand('bold');
    if (t === 'i') document.execCommand('italic');
    if (t === 'ul') document.execCommand('insertUnorderedList');
    if (t === 'ol') document.execCommand('insertOrderedList');
    if (t === 'dica') {
      if (b && /^(BLOCKQUOTE|ASIDE)$/.test(b.tagName)) { // tirar o destaque: volta a ser parágrafo
        const ps = [...b.querySelectorAll('p')]; if (!ps.length) { const p = document.createElement('p'); p.innerHTML = b.innerHTML; ps.push(p); }
        b.replaceWith(...ps);
      } else document.execCommand('formatBlock', false, 'blockquote');
    }
    if (t === 'link') {
      const u = prompt('Endereço do link (começando com https://)', 'https://'); volta();
      if (!u || !/^https?:\/\/\S+$/.test(u.trim())) return;
      if (getSelection().isCollapsed) document.execCommand('insertHTML', false, `<a href="${esc(u.trim())}">${esc(u.trim())}</a>`);
      else document.execCommand('createLink', false, u.trim());
    }
    sincroniza();
  }
  $('.btools').addEventListener('mousedown', e => { if (visual && e.target.closest('[data-tool]')) e.preventDefault(); }); // o cursor fica no texto
  $('.btools').addEventListener('click', e => {
    const b = e.target.closest('[data-tool]'); if (!b) return;
    const t = b.dataset.tool;
    if (visual) return comando(t);
    if (t === 'h2') inserir(comecoDeLinha() + '## ', '\n\n', 'Subtítulo');
    if (t === 'b') inserir('**', '**', 'palavra');
    if (t === 'i') inserir('*', '*', 'palavra');
    if (t === 'ul') inserir(comecoDeLinha() + '- ', '\n- \n\n', 'primeiro item');
    if (t === 'ol') inserir(comecoDeLinha() + '1. ', '\n2. \n\n', 'primeiro item');
    if (t === 'dica') inserir(comecoDeLinha() + '> ', '\n\n', 'Dica importante');
    if (t === 'link') {
      const u = prompt('Endereço do link (começando com https://)', 'https://'); if (!u || !/^https?:\/\/\S+$/.test(u.trim())) return;
      inserir('[', `](${u.trim()})`, 'texto do link');
    }
  });
  // Colar no modo visual: fotos sobem para o blog; texto de outro lugar entra limpo (só as formatações do blog);
  // texto pronto com ## e ** (por exemplo, de uma IA) já entra formatado.
  vis.addEventListener('paste', async e => {
    const fotos = [...(e.clipboardData?.files || [])].filter(x => /^image\//.test(x.type));
    e.preventDefault();
    if (fotos.length) { for (const x of fotos) await fotoNoTexto(x); return; }
    const html = e.clipboardData.getData('text/html'), txt = e.clipboardData.getData('text/plain');
    const md = html ? V.paraTexto(new DOMParser().parseFromString(html, 'text/html').body) : txt;
    if (!/\n/.test(md.trim()) && !/^(#{1,3}|>|-|\d+\.)\s|\*\*|\]\(/.test(md.trim())) document.execCommand('insertText', false, md.trim());
    else document.execCommand('insertHTML', false, V.paraTela(md));
    sincroniza();
  });
  // Foto no meio do texto: tocar nela mostra dois botões, para escrever ou trocar a legenda e para tirar a foto.
  let fotoSel = null;
  const fechaFoto = () => { if (fotoSel) fotoSel.classList.remove('bfotosel'); fotoSel = null; $('#bFotoBar').hidden = true; };
  vis.addEventListener('click', e => {
    const fig = e.target.closest('figure'); fechaFoto(); if (!fig) return;
    fotoSel = fig; fig.classList.add('bfotosel');
    const bar = $('#bFotoBar'), r = fig.getBoundingClientRect(), caixa = bar.parentElement.getBoundingClientRect();
    bar.hidden = false; bar.style.top = (r.bottom - caixa.top + 6) + 'px'; bar.style.left = Math.max(0, r.left - caixa.left) + 'px';
    $('#bFotoLeg').textContent = fig.querySelector('figcaption') ? 'Trocar a legenda' : 'Escrever a legenda';
  });
  document.addEventListener('click', e => { if (fotoSel && !e.target.closest('figure') && !e.target.closest('#bFotoBar')) fechaFoto(); });
  $('#bFotoLeg').addEventListener('click', () => {
    if (!fotoSel) return;
    const cap = fotoSel.querySelector('figcaption'), img = fotoSel.querySelector('img');
    const leg = prompt('Legenda da foto (quem aparece, onde, quando; se quiser, de quem é a foto)', cap ? cap.textContent : '');
    if (leg === null) return;
    const t = leg.replace(/[\[\]\n]/g, '').trim();
    img.setAttribute('alt', t);
    if (t) { const c = cap || fotoSel.appendChild(document.createElement('figcaption')); c.textContent = t; } else if (cap) cap.remove();
    fechaFoto(); sincroniza();
  });
  $('#bFotoRm').addEventListener('click', () => {
    if (!fotoSel || !confirm('Tirar esta foto do texto?')) return;
    fotoSel.remove(); fechaFoto(); sincroniza();
  });
  vis.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); vis.classList.add('soltar'); } });
  vis.addEventListener('dragleave', () => vis.classList.remove('soltar'));
  vis.addEventListener('drop', async e => {
    const fotos = [...e.dataTransfer.files].filter(x => /^image\//.test(x.type)); vis.classList.remove('soltar');
    if (!fotos.length) return; e.preventDefault();
    const r = document.caretRangeFromPoint && document.caretRangeFromPoint(e.clientX, e.clientY);
    if (r && vis.contains(r.startContainer)) guardado = r;
    for (const x of fotos) await fotoNoTexto(x);
  });
  async function enviarFoto(file) {
    const fd = new FormData(); fd.append('foto', file);
    return api('/api/blog/imagens', { method: 'POST', form: fd });
  }
  // Foto no meio do texto: pelo botão, arrastando o arquivo para dentro do texto ou colando (Ctrl+V).
  async function fotoNoTexto(file) {
    if (!file || !/^image\//.test(file.type)) return;
    $('#bErr').textContent = 'Enviando a foto...';
    try {
      const r = await enviarFoto(file); $('#bErr').textContent = '';
      const leg = (prompt('Legenda da foto (opcional)', '') || '').replace(/[\[\]\n]/g, '');
      if (visual) {
        volta();
        document.execCommand('insertHTML', false, `<figure contenteditable="false"><img src="${r.url}" alt="${esc(leg)}">${leg ? `<figcaption>${esc(leg)}</figcaption>` : ''}</figure><p><br></p>`);
        sincroniza(); return;
      }
      body.setSelectionRange(body.selectionEnd, body.selectionEnd);
      inserir(comecoDeLinha() + `![${leg}](${r.url})\n\n`);
      mexeu();
    } catch (err) { $('#bErr').textContent = err.message; }
  }
  $('#bImgFile').addEventListener('change', e => { const file = e.target.files[0]; e.target.value = ''; fotoNoTexto(file); });
  body.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); body.classList.add('soltar'); } });
  body.addEventListener('dragleave', () => body.classList.remove('soltar'));
  body.addEventListener('drop', async e => {
    const fotos = [...e.dataTransfer.files].filter(x => /^image\//.test(x.type)); body.classList.remove('soltar');
    if (!fotos.length) return; e.preventDefault();
    for (const x of fotos) await fotoNoTexto(x);
  });
  body.addEventListener('paste', async e => {
    const fotos = [...(e.clipboardData?.files || [])].filter(x => /^image\//.test(x.type));
    if (!fotos.length) return; e.preventDefault();
    for (const x of fotos) await fotoNoTexto(x);
  });
  $('#bCoverFile').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    $('#bErr').textContent = 'Enviando a foto...';
    try { cover = (await enviarFoto(file)).id; $('#bErr').textContent = ''; mostraCapa(); mexeu(); } catch (err) { $('#bErr').textContent = err.message; }
  });
  $('#bCoverRm').addEventListener('click', () => { cover = ''; mostraCapa(); mexeu(); });

  carregar().then(() => { const id = +location.hash.slice(1); const p = id && posts.find(x => x.id === id); if (p) abrir(p); }).catch(erro);
})();
