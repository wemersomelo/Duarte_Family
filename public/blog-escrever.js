// Escrever no blog (só o administrador): lista dos textos, rascunho, publicar, tirar do ar, fotos.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = window.BlogTexto.esc;
  const f = $('#bForm'), body = $('#bBody');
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
    $('#bList').innerHTML = posts.length ? posts.map(p => `<li${atual && atual.id === p.id ? ' class="on"' : ''}><button type="button" class="link" data-open="${p.id}">${esc(p.title)}</button> <span class="bbadge ${p.status}">${ESTADO[p.status] || p.status}</span> <small>${esc(dataCurta(p.updatedAt))}</small></li>`).join('')
      : '<li class="note">Nenhum texto ainda. Toque em "Novo texto".</li>';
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
    f.elements.title.value = p ? p.title : ''; f.elements.summary.value = p ? p.summary : ''; body.value = p ? p.body : '';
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
  // Arquivo .md pronto: abre como texto novo (ainda não salvo), com título e resumo do cabeçalho.
  $('#bMdFile').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    const d = window.BlogTexto.lerArquivo(await file.text());
    abrir(null); if (f.hidden) return;
    f.elements.title.value = d.title; f.elements.summary.value = d.summary; body.value = d.body; mexeu();
    $('#bState').innerHTML = `Texto novo, vindo do arquivo <b>${esc(file.name)}</b>. Confira e toque em Salvar rascunho.`;
  });
  $('#bList').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) abrir(posts.find(p => p.id === +b.dataset.open)); });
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
  f.addEventListener('input', mexeu);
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
  $('.btools').addEventListener('click', e => {
    const b = e.target.closest('[data-tool]'); if (!b) return;
    const t = b.dataset.tool;
    if (t === 'h2') inserir(comecoDeLinha() + '## ', '\n\n', 'Subtítulo');
    if (t === 'b') inserir('**', '**', 'palavra');
    if (t === 'ul') inserir(comecoDeLinha() + '- ', '\n- \n\n', 'primeiro item');
    if (t === 'dica') inserir(comecoDeLinha() + '> ', '\n\n', 'Dica importante');
    if (t === 'link') {
      const u = prompt('Endereço do link (começando com https://)', 'https://'); if (!u || !/^https?:\/\/\S+$/.test(u.trim())) return;
      inserir('[', `](${u.trim()})`, 'texto do link');
    }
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
      const leg = prompt('Legenda da foto (opcional)', '') || '';
      body.setSelectionRange(body.selectionEnd, body.selectionEnd);
      inserir(comecoDeLinha() + `![${leg.replace(/[\[\]\n]/g, '')}](${r.url})\n\n`);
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
