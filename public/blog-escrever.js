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
  let posts = [], atual = null, cover = '', foco = '', capaDica = '', mudou = false;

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
  async function carregar() {
    const r = await api('/api/blog/posts'); posts = r.posts;
    // Seções da página do blog (vêm do servidor): preenche a lista uma vez, mantendo a escolha atual.
    const sel = f.elements.secao;
    if (r.secoes && sel.options.length < 2) {
      const v = sel.value;
      for (const sc of [...r.secoes, { id: 'outros', titulo: 'Outros textos' }]) sel.add(new Option(sc.titulo, sc.id));
      sel.value = v;
    }
    lista();
  }

  // Enquadramento da capa: "x y" em porcentagem; vazio é o meio.
  const xy = () => { const m = foco.match(/^(\d+) (\d+)$/); return m ? [+m[1], +m[2]] : [50, 50]; };
  function enquadra() {
    const [x, y] = xy();
    for (const i of ['#bCoverImg', '#bCapaFaixaImg']) $(i).style.objectPosition = `${x}% ${y}%`;
  }
  function mostraCapa() {
    $('#bCapaFotos').hidden = !cover; $('#bCapaArraste').hidden = !cover; $('#bCoverNone').hidden = !!cover; $('#bCoverRm').hidden = !cover;
    if (cover) { $('#bCoverImg').src = `/blog/img/${cover}?mini=1`; $('#bCapaFaixaImg').src = `/blog/img/${cover}?mini=1`; }
    enquadra();
    const cp = window.BlogTexto.capaPartes(capaDica);
    $('#bCapaDica').hidden = !!cover || !capaDica;
    $('#bCapaDica').innerHTML = (cp.texto ? `Sugestão de capa: ${esc(cp.texto)}` : 'Sugestão de capa:') + (cp.urls.length
      ? `<span class="bcapaops">${cp.urls.map((u, i) => `<button type="button" class="bcapaop" data-capaurl="${esc(u)}" aria-label="Usar a opção ${i + 1} como capa"><img src="${esc(window.BlogTexto.sugestaoUrl(u))}" alt="Carregando a foto..."><span>Usar como capa</span></button>`).join('')}</span>` : '');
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
    atual = p || null; cover = p ? p.cover : ''; foco = p ? p.coverFocus || '' : ''; capaDica = p ? p.coverHint || '' : '';
    f.elements.title.value = p ? p.title : ''; f.elements.summary.value = p ? p.summary : ''; f.elements.secao.value = p ? p.secao || '' : ''; f.elements.destaque.checked = !!(p && p.destaque); body.value = p ? p.body : ''; mostraNoVisual();
    f.hidden = false; $('#bErr').textContent = ''; $('#bPrev').hidden = true; mudou = false;
    mostraCapa(); estado(); lista(); contar(); previa(); clearTimeout(timer); $('#bAuto').textContent = '';
    history.replaceState(null, '', p ? '#' + p.id : location.pathname);
    f.elements.title.focus();
  }
  async function salvar() {
    $('#bErr').textContent = '';
    const dados = { title: f.elements.title.value, summary: f.elements.summary.value, body: body.value, cover, coverFocus: foco, coverHint: capaDica, secao: f.elements.secao.value, destaque: f.elements.destaque.checked };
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
    const blob = new Blob([window.BlogTexto.paraArquivo({ title: t, summary: f.elements.summary.value, capa: cover ? '' : capaDica, body: body.value })], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = window.BlogTexto.slug(t) + '.md';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  // Arquivo .md pronto: abre como texto novo (ainda não salvo), com título e resumo do cabeçalho.
  $('#bMdFile').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    const d = window.BlogTexto.lerArquivo(await file.text());
    abrir(null); if (f.hidden) return;
    f.elements.title.value = d.title; f.elements.summary.value = d.summary; body.value = d.body; capaDica = d.capa; mostraNoVisual(); mostraCapa(); mexeu();
    $('#bState').innerHTML = `Texto novo, vindo do arquivo <b>${esc(file.name)}</b>. Confira e toque em Salvar rascunho.`;
  });
  $('#bList').addEventListener('click', e => {
    const b = e.target.closest('[data-open]'); if (b) return abrir(posts.find(p => p.id === +b.dataset.open));
    const a = e.target.closest('[data-apaga]'); if (a) return apagarVarios([+a.dataset.apaga]);
  });
  $('#bList').addEventListener('change', e => { if (e.target.matches('[data-marca]')) contaMarcados(); });
  $('#bDelMarcados').addEventListener('click', () => apagarVarios([...document.querySelectorAll('[data-marca]:checked')].map(c => +c.dataset.marca)));
  $('#bDesmarcar').addEventListener('click', () => { document.querySelectorAll('[data-marca]').forEach(c => { c.checked = false; }); contaMarcados(); });
  // O botão é guardado antes de esperar o servidor: depois do await, e.currentTarget já é null.
  $('#bSave').addEventListener('click', async e => { const btn = e.currentTarget; try { await salvar(); avisa(btn, 'Salvo'); } catch (err) { erro(err); } });
  $('#bPub').addEventListener('click', async () => {
    if (visual) body.value = V.paraTexto(vis);
    const falta = window.BlogTexto.pendencias(f.elements.title.value, f.elements.summary.value, body.value);
    if (falta.length) return alert(`Ainda falta preencher antes de publicar:\n\n- ${falta.slice(0, 6).join('\n- ')}${falta.length > 6 ? `\n(e mais ${falta.length - 6})` : ''}\n\nTroque esses trechos pelo texto certo ou apague. O que está entre [colchetes] sem link é marca de rascunho.`);
    const n = window.BlogTexto.vagas(body.value);
    if (n && !confirm(`Ainda ${n === 1 ? 'falta 1 foto' : `faltam ${n} fotos`} no texto. As caixas vazias não aparecem no blog.\n\nPublicar assim mesmo?`)) return;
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
    pv.innerHTML = `<p class="bdraft">Prévia: é assim que o texto vai aparecer.</p><h1>${esc(f.elements.title.value)}</h1>${cover ? `<img class="bcoverbig" src="/blog/img/${cover}" alt="" style="object-position:${xy()[0]}% ${xy()[1]}%">` : ''}${s ? `<p class="bsummary">${esc(s)}</p>` : ''}<div class="btext">${window.BlogTexto.html(body.value)}</div>`;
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
    const v = window.BlogTexto.vagas(body.value);
    $('#bVagas').textContent = v ? `· ${v === 1 ? 'Falta 1 foto' : `Faltam ${v} fotos`}` : '';
    const sg = window.BlogTexto.sugeridas(body.value);
    $('#bUsarTodas').hidden = !sg; $('#bUsarTodas').textContent = sg === 1 ? 'Usar a foto sugerida' : `Usar as ${sg} fotos sugeridas`;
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
  // Cursor dentro de uma foto ou de uma caixa "Foto aqui" (que não se escreve) não conta: o que entrar vai para depois dela.
  const fixa = n => { const el = n && (n.nodeType === 1 ? n : n.parentElement); return el && el.closest('[contenteditable="false"]'); };
  const lembra = () => {
    const sel = getSelection(); if (!sel.rangeCount || !vis.contains(sel.anchorNode)) return;
    const f = fixa(sel.anchorNode) || fixa(sel.focusNode);
    if (f && vis.contains(f)) { const r = document.createRange(); r.setStartAfter(f); r.collapse(true); guardado = r; return; }
    guardado = sel.getRangeAt(0).cloneRange();
  };
  const volta = () => {
    vis.focus();
    if (guardado && !vis.contains(guardado.startContainer)) { guardado = document.createRange(); guardado.selectNodeContents(vis); guardado.collapse(false); } // o texto foi redesenhado: vai para o fim
    if (guardado) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(guardado); }
  };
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
    if (t === 'linkpago') { // link pago ou de parceria: vai com rel="sponsored", e o texto avisa o leitor
      const u = prompt('Endereço do link pago (começando com https://)', 'https://'); volta();
      if (!u || !/^https?:\/\/\S+$/.test(u.trim())) return;
      const txt = getSelection().toString().trim() || u.trim();
      document.execCommand('insertHTML', false, `<a href="${esc(u.trim())}" rel="sponsored">${esc(txt)}</a>`);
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
    if (t === 'linkpago') {
      const u = prompt('Endereço do link pago (começando com https://)', 'https://'); if (!u || !/^https?:\/\/\S+$/.test(u.trim())) return;
      inserir('[', `](${u.trim()} "patrocinado")`, 'texto do link');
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
    const op = e.target.closest('.bopcao');
    if (op) { // escolher entre as fotos sugeridas
      const fig = op.closest('figure'); fechaFoto();
      fig.querySelectorAll('.bopcao').forEach(b => { b.classList.toggle('on', b === op); b.setAttribute('aria-pressed', b === op ? 'true' : 'false'); });
      const leg = fig.querySelector('.bvagaleg'); if (leg) leg.textContent = op.getAttribute('data-leg');
      return;
    }
    const usar = e.target.closest('[data-usar]');
    if (usar) {
      const fig = usar.closest('figure'), n = [...vis.querySelectorAll('figure.bvaga')].indexOf(fig); fechaFoto();
      usar.disabled = true; usar.textContent = 'Baixando a foto...';
      usarSugerida(n, opcaoEscolhida(fig)).then(() => { $('#bErr').textContent = ''; mostraNoVisual(); mexeu(); })
        .catch(err => { $('#bErr').textContent = err.message; usar.disabled = false; usar.textContent = 'Usar esta foto'; });
      return;
    }
    const esc_ = e.target.closest('[data-escolher]');
    if (esc_) { fechaFoto(); vagaAlvo = [...vis.querySelectorAll('figure.bvaga')].indexOf(esc_.closest('figure')); $('#bVagaFile').click(); return; }
    const fig = e.target.closest('figure'); fechaFoto(); if (!fig) return;
    fotoSel = fig; fig.classList.add('bfotosel');
    const bar = $('#bFotoBar'), r = fig.getBoundingClientRect(), caixa = bar.parentElement.getBoundingClientRect();
    bar.hidden = false; bar.style.top = (r.bottom - caixa.top + 6) + 'px'; bar.style.left = Math.max(0, r.left - caixa.left) + 'px';
    const vaga = fig.classList.contains('bvaga');
    $('#bFotoLeg').textContent = vaga || fig.querySelector('figcaption') ? 'Trocar a legenda' : 'Escrever a legenda';
    $('#bFotoRm').textContent = vaga ? 'Tirar a caixa do texto' : 'Tirar a foto do texto';
  });
  document.addEventListener('click', e => { if (fotoSel && !e.target.closest('figure') && !e.target.closest('#bFotoBar')) fechaFoto(); });
  $('#bFotoLeg').addEventListener('click', () => {
    if (!fotoSel) return;
    if (fotoSel.classList.contains('bvaga')) { // caixa vazia: a legenda sugerida, que a foto vai usar
      const leg = prompt('Legenda da foto que vai nesta caixa', fotoSel.dataset.vaga || ''); if (leg === null) return;
      fotoSel.dataset.vaga = leg.replace(/[\[\]\n]/g, '').trim(); fechaFoto(); sincroniza(); mostraNoVisual(); return;
    }
    const cap = fotoSel.querySelector('figcaption'), img = fotoSel.querySelector('img');
    const leg = prompt('Legenda da foto (quem aparece, onde, quando; se quiser, de quem é a foto)', cap ? cap.textContent : '');
    if (leg === null) return;
    const t = leg.replace(/[\[\]\n]/g, '').trim();
    img.setAttribute('alt', t);
    if (t) { const c = cap || fotoSel.appendChild(document.createElement('figcaption')); c.textContent = t; } else if (cap) cap.remove();
    fechaFoto(); sincroniza();
  });
  $('#bFotoRm').addEventListener('click', () => {
    if (!fotoSel || !confirm(fotoSel.classList.contains('bvaga') ? 'Tirar esta caixa de foto do texto?' : 'Tirar esta foto do texto?')) return;
    fotoSel.remove(); fechaFoto(); sincroniza();
  });
  const marcaVaga = alvo => vis.querySelectorAll('figure.bvaga').forEach(x => x.classList.toggle('soltar', x === alvo));
  vis.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); vis.classList.add('soltar'); marcaVaga(e.target.closest && e.target.closest('figure.bvaga')); } });
  vis.addEventListener('dragleave', () => { vis.classList.remove('soltar'); marcaVaga(null); });
  vis.addEventListener('drop', async e => {
    const fotos = [...e.dataTransfer.files].filter(x => /^image\//.test(x.type)); vis.classList.remove('soltar'); marcaVaga(null);
    if (!fotos.length) return; e.preventDefault();
    const alvo = e.target.closest && e.target.closest('figure.bvaga');
    if (alvo) return encherVagas(fotos, [...vis.querySelectorAll('figure.bvaga')].indexOf(alvo));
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
      // Nunca no meio de uma linha de foto (lugar de foto ou foto já posta): vai para o fim daquela linha.
      let fim = body.selectionEnd;
      if (/^!\[/.test(body.value.slice(body.value.lastIndexOf('\n', fim - 1) + 1))) { // e as opções seguidas do mesmo lugar
        const v = body.value; fim = v.indexOf('\n', fim); if (fim < 0) fim = v.length;
        while (fim < v.length && v.startsWith('![', fim + 1)) { const prox = v.indexOf('\n', fim + 1); fim = prox < 0 ? v.length : prox; }
      }
      body.setSelectionRange(fim, fim);
      inserir(comecoDeLinha() + `![${leg}](${r.url})\n\n`);
      mexeu();
    } catch (err) { $('#bErr').textContent = err.message; }
  }
  // Lugares de foto (caixas "Foto aqui", vindas do .md): cada foto escolhida vai para uma caixa, na ordem,
  // com a legenda que já estava escrita. A caixa vira foto de verdade no texto.
  let vagaAlvo = 0;
  // Foto do computador num lugar que tinha sugestões: a legenda fica, sem o crédito da foto sugerida ("Foto: Ana / Unsplash").
  const semCredito = leg => String(leg || '').replace(/[.\s]*Foto:.*$/i, '').trim();
  function trocaVaga(n, url, leg) {
    const v = window.BlogTexto.listaVagas(body.value)[n]; if (!v) return false;
    const novo = window.BlogTexto.porFoto(body.value, n, url, leg != null ? leg : v.opcoes.length ? semCredito(v.leg) : v.leg);
    if (novo == null) return false;
    body.value = novo; return true;
  }
  // Foto sugerida: o servidor baixa do site de fotos livres e guarda uma cópia; a legenda já leva o crédito.
  const opcaoEscolhida = fig => fig && (fig.querySelector('.bopcao.on') || fig.querySelector('.bopcao'));
  async function usarSugerida(n, opcao) {
    if (visual) body.value = V.paraTexto(vis);
    const url = opcao.getAttribute('data-url'), leg = opcao.getAttribute('data-leg');
    const r = await api('/api/blog/sugestao', { method: 'POST', body: { url } });
    if (visual) body.value = V.paraTexto(vis);
    trocaVaga(n, r.url, leg);
  }
  async function usarTodas() {
    if (visual) body.value = V.paraTexto(vis);
    const figs = [...vis.querySelectorAll('figure.bvaga')], escolhas = figs.map(opcaoEscolhida);
    const total = escolhas.filter(Boolean).length; let feitas = 0;
    // de trás para a frente: os números dos lugares de cima não mudam
    for (let i = figs.length - 1; i >= 0; i--) {
      if (!escolhas[i]) continue;
      $('#bErr').textContent = `Baixando as fotos sugeridas (${++feitas} de ${total})...`;
      try { await usarSugerida(i, escolhas[i]); } catch (err) { $('#bErr').textContent = err.message; mostraNoVisual(); mexeu(); return; }
    }
    $('#bErr').textContent = ''; mostraNoVisual(); mexeu();
  }
  async function encherVagas(arquivos, comeco = 0) {
    if (visual) body.value = V.paraTexto(vis);
    const fotos = arquivos.filter(x => /^image\//.test(x.type)), sobra = [];
    for (let i = 0; i < fotos.length; i++) {
      if (window.BlogTexto.vagas(body.value) <= comeco) { sobra.push(...fotos.slice(i)); break; }
      $('#bErr').textContent = fotos.length > 1 ? `Enviando a foto ${i + 1} de ${fotos.length}...` : 'Enviando a foto...';
      try { const r = await enviarFoto(fotos[i]); trocaVaga(comeco, r.url); } // a caixa preenchida some; a próxima fica no mesmo número
      catch (err) { $('#bErr').textContent = err.message; return; }
    }
    $('#bErr').textContent = '';
    if (visual) mostraNoVisual();
    mexeu();
    for (const x of sobra) await fotoNoTexto(x); // mais fotos do que caixas: as outras entram onde está o cursor
  }
  $('#bVagaFile').addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; encherVagas(fs, Math.max(0, vagaAlvo)); });
  $('#bImgFile').addEventListener('change', async e => {
    const fs = [...e.target.files]; e.target.value = '';
    if (visual) body.value = V.paraTexto(vis);
    if (window.BlogTexto.vagas(body.value)) return encherVagas(fs, 0);
    for (const x of fs) await fotoNoTexto(x);
  });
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
    try { cover = (await enviarFoto(file)).id; foco = ''; $('#bErr').textContent = ''; mostraCapa(); mexeu(); } catch (err) { $('#bErr').textContent = err.message; }
  });
  $('#bCapaDica').addEventListener('click', async e => {
    const b = e.target.closest('[data-capaurl]'); if (!b) return;
    $('#bErr').textContent = 'Baixando a foto de capa...';
    try { cover = (await api('/api/blog/sugestao', { method: 'POST', body: { url: b.getAttribute('data-capaurl') } })).id; foco = ''; $('#bErr').textContent = ''; mostraCapa(); mexeu(); }
    catch (err) { $('#bErr').textContent = err.message; }
  });
  $('#bUsarTodas').addEventListener('click', usarTodas);
  // Prévia de foto sugerida que não carregou (internet lenta): tenta de novo uma vez; se não der, avisa.
  const deNovo = e => {
    const img = e.target; if (!img.matches || !img.matches('.bopcao img, .bcapaop img')) return;
    if (!img.dataset.tentou) { img.dataset.tentou = '1'; setTimeout(() => { img.src = img.src + '&de-novo=1'; }, 2000); }
    else img.alt = 'A foto não carregou agora. Dá para usar mesmo assim.';
  };
  vis.addEventListener('error', deNovo, true); $('#bCapaDica').addEventListener('error', deNovo, true);
  $('#bCoverRm').addEventListener('click', () => { cover = ''; foco = ''; mostraCapa(); mexeu(); });
  // Arrastar a capa para enquadrar: a foto anda junto com o dedo, até a borda dela.
  // A moldura da lista (16:10) é a que se arrasta; a do alto do texto (16:9) acompanha.
  const quadro = $('#bCapaQuadro');
  let arrasto = null;
  const poe = (x, y) => { const c = v => Math.round(Math.max(0, Math.min(100, v))); foco = `${c(x)} ${c(y)}`; enquadra(); };
  quadro.addEventListener('pointerdown', e => {
    const img = $('#bCoverImg'); if (!img.naturalWidth) return;
    const r = quadro.getBoundingClientRect(), esc_ = Math.max(r.width / img.naturalWidth, r.height / img.naturalHeight);
    arrasto = { x: e.clientX, y: e.clientY, inicio: xy(), sobraX: img.naturalWidth * esc_ - r.width, sobraY: img.naturalHeight * esc_ - r.height };
    quadro.setPointerCapture(e.pointerId); quadro.classList.add('arrastando'); e.preventDefault();
  });
  quadro.addEventListener('pointermove', e => {
    if (!arrasto) return;
    const [x0, y0] = arrasto.inicio, dx = e.clientX - arrasto.x, dy = e.clientY - arrasto.y;
    poe(arrasto.sobraX > 1 ? x0 - dx / arrasto.sobraX * 100 : 50, arrasto.sobraY > 1 ? y0 - dy / arrasto.sobraY * 100 : 50);
  });
  const solta = () => { if (!arrasto) return; arrasto = null; quadro.classList.remove('arrastando'); if (foco === '50 50') foco = ''; mexeu(); };
  quadro.addEventListener('pointerup', solta); quadro.addEventListener('pointercancel', solta);
  quadro.addEventListener('keydown', e => {
    const d = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]; if (!d) return;
    e.preventDefault(); const [x, y] = xy(); poe(x + d[0], y + d[1]); if (foco === '50 50') foco = ''; mexeu();
  });
  $('#bCapaMeio').addEventListener('click', () => { foco = ''; enquadra(); mexeu(); });

  // Comentários: aparecem na hora. Os escondidos (palavra suspeita ou 3 denúncias) e os denunciados vêm primeiro.
  async function comentarios() {
    try {
      const cs = (await api('/api/blog/comentarios')).comentarios, ver = cs.filter(c => c.status === 'pendente' || c.denuncias > 0).length;
      $('#cTit').textContent = ver ? `Comentários: ${ver} para olhar` : 'Comentários';
      if (ver) $('#cBox').open = true;
      const selo = c => c.status === 'pendente' ? ` <span class="bbadge rascunho">Escondido${c.motivo ? ': ' + esc(c.motivo) : ''}</span>` : c.denuncias ? ` <span class="bbadge rascunho">${c.denuncias} ${c.denuncias === 1 ? 'denúncia' : 'denúncias'}</span>` : ' <span class="bbadge publicado">No blog</span>';
      $('#cList').innerHTML = cs.length ? cs.map(c => `<li><p><b>${esc(c.nome)}</b>${c.parentId ? ' (resposta)' : ''} em <a href="/blog/${esc(c.slug)}#c${c.id}" target="_blank" rel="noopener">${esc(c.title)}</a> <small>${esc(dataCurta(c.createdAt))}</small>${selo(c)}</p>${esc(c.texto).split(/\n+/).map(x => `<p>${x}</p>`).join('')}<p class="actions">${c.status === 'pendente' || c.denuncias ? `<button type="button" class="primary" data-com="aprovar" data-id="${c.id}">${c.status === 'pendente' ? 'Mostrar no blog' : 'Está tudo bem'}</button>` : ''}<button type="button" class="danger" data-com="apagar" data-id="${c.id}">Apagar</button>${c.leitorId && !c.bloqueado ? `<button type="button" class="danger" data-bloquear="${c.leitorId}" data-nome="${esc(c.nome)}">Bloquear quem escreveu</button>` : ''}</p>${c.email ? `<p class="note">E-mail (só você vê): ${esc(c.email)}${c.bloqueado ? ' · bloqueado' : ''}</p>` : ''}</li>`).join('')
        : '<li class="note">Nenhum comentário ainda.</li>';
    } catch {}
  }
  $('#cList').addEventListener('click', async e => {
    const k = e.target.closest('[data-bloquear]');
    if (k) {
      if (!confirm(`Bloquear ${k.dataset.nome}? A pessoa não comenta mais com esse e-mail, e todos os comentários dela saem do blog (ficam guardados).`)) return;
      try { await api(`/api/blog/leitores/${k.dataset.bloquear}/bloquear`, { method: 'POST' }); comentarios(); } catch (err) { alert(err.message); }
      return;
    }
    const b = e.target.closest('[data-com]'); if (!b) return;
    if (b.dataset.com === 'apagar' && !confirm('Apagar este comentário? Ele sai do blog.')) return;
    try { await api(`/api/blog/comentarios/${b.dataset.id}/${b.dataset.com}`, { method: 'POST' }); comentarios(); } catch (err) { alert(err.message); }
  });
  comentarios();

  // Sobre o autor: quadro no fim de cada texto. "Puxar da minha ficha" só preenche os campos (nada vai ao ar antes de Salvar).
  // A foto é sempre a de perfil da ficha na árvore (escolha do Leo): aqui só se mostra.
  const A = { foto: '' };
  function autorPrevia() {
    const nome = $('#aNome').value.trim(), sobre = $('#aSobre').value.trim();
    $('#aFotoImg').hidden = !A.foto; if (A.foto) $('#aFotoImg').src = A.foto;
    $('#aFotoNota').textContent = A.foto ? 'A foto é sempre a foto de perfil da sua ficha na árvore. Para trocar, troque a foto na sua ficha.'
      : 'Sua ficha na árvore ainda não tem foto de perfil. Ponha uma lá, e ela aparece aqui sozinha.';
    $('#aPrev').innerHTML = !$('#aMostrar').checked ? '<p class="note">(Desligado: não aparece nos textos.)</p>'
      : `<aside class="bautor">${A.foto ? `<img src="${esc(A.foto)}" alt="">` : ''}<div><p class="bautorkicker">Sobre o autor</p><h2>${esc(nome || 'Seu nome')}</h2>${sobre.split(/\n+/).filter(Boolean).map(x => `<p>${esc(x)}</p>`).join('')}</div></aside>`;
  }
  let sugestao = null;
  api('/api/blog/autor').then(d => {
    sugestao = d.sugestao; A.foto = d.foto;
    $('#aNome').value = d.autor.nome; $('#aSobre').value = d.autor.sobre; $('#aMostrar').checked = d.autor.mostrar;
    autorPrevia();
  }).catch(() => {});
  $('#aBox').addEventListener('input', autorPrevia);
  $('#aPuxar').addEventListener('click', () => {
    if (!sugestao) return;
    if (($('#aNome').value || $('#aSobre').value) && !confirm('Trocar o nome e o texto pelo que vem da sua ficha?')) return;
    $('#aNome').value = sugestao.nome; $('#aSobre').value = sugestao.sobre; $('#aMostrar').checked = true; autorPrevia();
    $('#aSobre').focus();
  });
  $('#aSalvar').addEventListener('click', async () => {
    $('#aErr').textContent = ''; $('#aOk').textContent = '';
    try {
      await api('/api/blog/autor', { method: 'PUT', body: { nome: $('#aNome').value, sobre: $('#aSobre').value, mostrar: $('#aMostrar').checked } });
      $('#aOk').textContent = $('#aMostrar').checked ? 'Salvo. Já aparece no fim dos seus textos.' : 'Salvo.';
    } catch (err) { $('#aErr').textContent = err.message; }
  });

  carregar().then(() => { const id = +location.hash.slice(1); const p = id && posts.find(x => x.id === id); if (p) abrir(p); }).catch(erro);
})();
