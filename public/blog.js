// Páginas abertas do blog: botão de tema e "ouvir em voz alta" (a voz do próprio celular, como no resto do site).
(function () {
  'use strict';
  document.addEventListener('click', e => { if (e.target.closest('[data-themebtn]') && window.cycleTheme) window.cycleTheme(); });
  // Partilhar: copiar o link, ou o menu de partilhar do próprio celular (quando o aparelho tem).
  document.querySelectorAll('[data-partilhar]').forEach(b => { b.hidden = !navigator.share; });
  document.addEventListener('click', async e => {
    const c = e.target.closest('[data-copiar]');
    if (c) {
      const url = c.getAttribute('data-copiar'), antes = c.textContent;
      try { await navigator.clipboard.writeText(url); c.textContent = 'Link copiado!'; } catch { prompt('Copie o link:', url); }
      setTimeout(() => { c.textContent = antes; }, 2500); return;
    }
    const p = e.target.closest('[data-partilhar]');
    if (p) { try { await navigator.share({ title: p.getAttribute('data-titulo'), url: p.getAttribute('data-partilhar') }); } catch {} }
  });
  // Responder (o formulário de baixo passa a responder aquele comentário) e Denunciar.
  document.addEventListener('click', async e => {
    const f = document.querySelector('[data-comentar]');
    const r = e.target.closest('[data-responder]');
    if (r && !f) { const lf = document.querySelector('.bcomentrar'); if (lf) lf.scrollIntoView({ block: 'center' }); return; }
    if (r && f) {
      f.elements.parent.value = r.getAttribute('data-responder');
      f.querySelector('[data-arespnome]').textContent = r.getAttribute('data-nome');
      f.querySelector('[data-aresp]').hidden = false;
      f.scrollIntoView({ block: 'center' }); f.elements.texto.focus(); return;
    }
    if (e.target.closest('[data-semresp]') && f) { f.elements.parent.value = ''; f.querySelector('[data-aresp]').hidden = true; return; }
    const d = e.target.closest('[data-denunciar]');
    if (d) {
      if (!confirm('Denunciar este comentário? Use quando tiver preconceito, racismo, ofensa ou dados de alguém. O autor do blog vai ler.')) return;
      try { await fetch(`/api/blog/comentarios/${d.getAttribute('data-denunciar')}/denunciar`, { method: 'POST' }); } catch {}
      d.textContent = 'Denunciado. Obrigado'; d.disabled = true;
    }
  });
  // Entrar para comentar (só quem tem conta num livro): e-mail da conta, depois o código de 6 números que chega no e-mail.
  const post = (url, dados) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dados || {}) })
    .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Não foi possível. Tente de novo.'); return d; });
  const volta = () => { history.replaceState(null, '', '#comentarios'); location.reload(); };
  document.addEventListener('submit', async e => {
    const f = e.target.closest('[data-leitor]'); if (!f) return;
    e.preventDefault();
    const erro = f.querySelector('[data-comerro]'), passo2 = !f.querySelector('[data-passo="2"]').hidden, btn = f.querySelector(`[data-passo="${passo2 ? 2 : 1}"] button[type=submit]`);
    erro.textContent = ''; btn.disabled = true;
    try {
      if (!passo2) {
        await post('/api/blog/leitor/codigo', { email: f.elements.email.value, site: f.elements.site.value });
        f.querySelector('[data-leitoremail]').textContent = f.elements.email.value.trim();
        f.querySelector('[data-passo="1"]').hidden = true; f.querySelector('[data-passo="2"]').hidden = false; f.elements.codigo.focus();
      } else { await post('/api/blog/leitor/entrar', { email: f.elements.email.value, codigo: f.elements.codigo.value }); volta(); }
    } catch (err) { erro.textContent = err.message; }
    btn.disabled = false;
  });
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-outroemail]')) { const f = e.target.closest('[data-leitor]'); f.querySelector('[data-passo="1"]').hidden = false; f.querySelector('[data-passo="2"]').hidden = true; f.elements.codigo.value = ''; return; }
    if (e.target.closest('[data-leitorsair]')) { try { await post('/api/blog/leitor/sair'); } catch {} volta(); }
  });
  // Comentário: aparece na hora (ou, com palavra suspeita, depois que o autor ler).
  document.addEventListener('submit', async e => {
    const f = e.target.closest('[data-comentar]'); if (!f) return;
    e.preventDefault();
    const erro = f.querySelector('[data-comerro]'), btn = f.querySelector('button[type=submit]');
    erro.textContent = ''; btn.disabled = true;
    try {
      const r = await fetch('/api/blog/comentar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ post: f.getAttribute('data-comentar'), parent: f.elements.parent.value, texto: f.elements.texto.value, site: f.elements.site.value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Não foi possível enviar. Tente de novo.');
      if (d.publicado) { volta(); return; }
      f.outerHTML = '<p class="bcomok" role="status"><b>Obrigado!</b> Seu comentário chegou. Ele aparece aqui depois que o autor ler.</p>';
    } catch (err) { erro.textContent = err.message; btn.disabled = false; }
  });
  // Assuntos: tocar num botão mostra só os textos daquele assunto, sem trocar de página. "Todos" volta.
  document.addEventListener('click', e => {
    const c = e.target.closest('[data-assunto]'); if (!c) return;
    const box = c.closest('.bchips'), lista = box.parentElement.querySelector('[data-filtro]'), a = c.getAttribute('data-assunto');
    box.querySelectorAll('[data-assunto]').forEach(x => { x.classList.toggle('on', x === c); x.setAttribute('aria-pressed', x === c ? 'true' : 'false'); });
    lista.setAttribute('data-filtro', a);
    lista.querySelectorAll('.bcard').forEach(card => { card.hidden = !!a && card.getAttribute('data-secao') !== a; });
    const hero = box.parentElement.querySelector('.bhero'); if (hero) hero.hidden = !!a;
  });
  const canSay = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
  document.documentElement.classList.toggle('nosay', !canSay);
  if (!canSay) return;
  // Ouvir em voz alta. Uma frase de cada vez (alguns celulares cortam fala comprida). Mostra o que está acontecendo:
  // "Pausar" e "Lendo em voz alta" quando começa, "Continuar" quando pausa (volta do começo da mesma frase, que funciona
  // em todo celular; o pause() do próprio navegador falha no Android), e um aviso com "Tentar novamente" se não sair som.
  // Tocar em outro botão para a leitura anterior.
  let voz = null, marcados = [];
  const escolher = () => { const v = speechSynthesis.getVoices(); voz = v.find(x => /^pt[-_]BR/i.test(x.lang)) || v.find(x => /^pt/i.test(x.lang)) || null; };
  escolher(); speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', escolher);
  const desmarca = () => { marcados.forEach(el => el.classList.remove('lendo')); marcados = []; };
  function marca(el) {
    if (marcados[0] === el) return;
    desmarca(); if (!el) return; el.classList.add('lendo'); marcados = [el];
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  const statusDe = b => { const caixa = b.closest('.sayrow, .bmore, .bhead'); return caixa && caixa.querySelector('.saystatus'); };
  const rotulo0 = new WeakMap();
  // estado: '' (parado), 'tocando', 'pausado', 'erro'
  function mostra(b, estado) {
    if (!rotulo0.has(b)) rotulo0.set(b, { txt: (b.querySelector('.saytxt') || {}).textContent, aria: b.getAttribute('aria-label') });
    const r0 = rotulo0.get(b), t = b.querySelector('.saytxt'), st = statusDe(b);
    const txt = { tocando: 'Pausar', pausado: 'Continuar' }[estado] || r0.txt;
    if (t) t.textContent = txt;
    if (r0.aria) b.setAttribute('aria-label', estado === 'tocando' ? 'Pausar a leitura' : estado === 'pausado' ? 'Continuar a leitura' : r0.aria);
    b.classList.toggle('saying', estado === 'tocando'); b.classList.toggle('saypausado', estado === 'pausado');
    b.setAttribute('aria-pressed', estado === 'tocando' ? 'true' : 'false');
    if (!st) return;
    st.classList.toggle('sayerro', estado === 'erro');
    if (estado === 'tocando') st.textContent = 'Lendo em voz alta';
    else if (estado === 'pausado') st.textContent = 'Pausado. Toque em Continuar para seguir de onde parou.';
    else if (estado === 'erro') {
      st.textContent = 'Não foi possível iniciar o áudio. Confira se o som está ligado. ';
      const tb = document.createElement('button'); tb.type = 'button'; tb.className = 'link'; tb.setAttribute('data-sayretry', ''); tb.textContent = 'Tentar novamente';
      st.appendChild(tb); retry.set(tb, b);
    } else st.textContent = '';
  }
  const retry = new WeakMap();
  let atual = null; // { b, partes, i, estado, rodada }
  function parar(semMostrar) {
    if (!atual) return;
    const a = atual; atual = null; clearTimeout(a.espera); desmarca(); speechSynthesis.cancel();
    if (!semMostrar) mostra(a.b, '');
  }
  function falha(a) { if (atual !== a) return; parar(true); mostra(a.b, 'erro'); }
  function diz(a) {
    const rodada = a.rodada = {}, [t, el] = a.partes[a.i];
    const u = new SpeechSynthesisUtterance(t); u.lang = voz ? voz.lang : 'pt-BR'; if (voz) u.voice = voz; u.rate = 0.9;
    let comecou = false;
    u.onstart = () => { if (atual !== a || a.rodada !== rodada) return; comecou = true; clearTimeout(a.espera); if (a.estado !== 'tocando') { a.estado = 'tocando'; mostra(a.b, 'tocando'); } marca(el); };
    u.onend = () => {
      if (atual !== a || a.rodada !== rodada || a.estado === 'pausado') return;
      if (!comecou) return falha(a);
      if (++a.i < a.partes.length) diz(a); else parar();
    };
    u.onerror = ev => { if (atual !== a || a.rodada !== rodada || a.estado === 'pausado' || /interrupted|canceled/.test(ev && ev.error)) return; falha(a); };
    // Sem sinal de começo em alguns segundos (sem voz no aparelho, som bloqueado): avisa em vez de ficar calado.
    clearTimeout(a.espera); a.espera = setTimeout(() => { if (!comecou) falha(a); }, 6000);
    speechSynthesis.speak(u);
  }
  // pedaços: [[texto, elemento que fica marcado enquanto é lido]]
  function falar(pedacos, b) {
    parar();
    const partes = [];
    for (const [t, el] of pedacos) {
      const txt = String(t || '').replace(/\s+/g, ' ').trim(); if (!txt) continue;
      for (const f of (txt.match(/[^.!?;]+[.!?;]*/g) || [txt]).flatMap(x => x.length > 220 ? x.match(/[^,]+,?/g) : [x]).map(x => x.trim()).filter(Boolean)) partes.push([f, el]);
    }
    if (!partes.length) return;
    atual = { b, partes, i: 0, estado: 'comecando' };
    mostra(b, 'tocando'); // resposta na hora ao toque; se a voz não sair, vira o aviso de erro
    speechSynthesis.cancel(); if (speechSynthesis.resume) speechSynthesis.resume();
    diz(atual);
  }
  function pausar() { const a = atual; if (!a) return; a.estado = 'pausado'; a.rodada = null; clearTimeout(a.espera); speechSynthesis.cancel(); mostra(a.b, 'pausado'); }
  function continuar() { const a = atual; if (!a) return; a.estado = 'comecando'; mostra(a.b, 'tocando'); diz(a); }
  const txt = el => el ? el.textContent : '';
  document.addEventListener('click', e => {
    const tb = e.target.closest('[data-sayretry]');
    const b = tb ? retry.get(tb) : e.target.closest('[data-blogsay]'); if (!b) return;
    if (atual && b === atual.b) return atual.estado === 'pausado' ? continuar() : pausar();
    const post = b.closest('.bpost'), card = b.closest('.bcard'), head = b.closest('.bhead');
    if (post) {
      const h1 = post.querySelector('h1'), resumo = post.querySelector('.bsummary');
      const blocos = [...post.querySelectorAll('.btext > *')].map(el => [el.matches('figure') ? (txt(el.querySelector('figcaption')) ? 'Foto: ' + txt(el.querySelector('figcaption')) : '') : el.matches('.bdica') ? 'Dica: ' + txt(el) : el.matches('ul,ol') ? [...el.children].map(txt).join('. ') : txt(el), el]);
      falar([[txt(h1) + '.', h1], [txt(resumo), resumo], ...blocos], b);
    } else if (card) {
      const h = card.querySelector('h2, h3'), p = card.querySelector('.bcardtxt > p:not(.bdate):not(.bmore):not(.bkicker):not(.btag)');
      falar([[txt(h) + '.', h], [txt(p), p]], b);
    } else if (head) {
      falar([[txt(head.querySelector('h1')) + '.', head.querySelector('h1')], [txt(head.querySelector('.lplead')), head.querySelector('.lplead')]], b);
    }
  });
  addEventListener('pagehide', () => parar());
})();
