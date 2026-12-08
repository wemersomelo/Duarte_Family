// Páginas abertas do blog: botão de tema e "ouvir em voz alta" (a voz do próprio celular, como no resto do site).
(function () {
  'use strict';
  document.addEventListener('click', e => { if (e.target.closest('[data-themebtn]') && window.cycleTheme) window.cycleTheme(); });
  const canSay = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
  document.documentElement.classList.toggle('nosay', !canSay);
  if (!canSay) return;
  let voz = null, botao = null, marcados = [], rodada = null;
  const escolher = () => { const v = speechSynthesis.getVoices(); voz = v.find(x => /^pt[-_]BR/i.test(x.lang)) || v.find(x => /^pt/i.test(x.lang)) || null; };
  escolher(); speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', escolher);
  const desmarca = () => { marcados.forEach(el => el.classList.remove('lendo')); marcados = []; };
  function marca(el) {
    desmarca(); if (!el) return; el.classList.add('lendo'); marcados = [el];
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  function parar() { if (botao) botao.classList.remove('saying'); botao = null; rodada = null; desmarca(); speechSynthesis.cancel(); }
  // pedaços: [[texto, elemento que fica marcado enquanto é lido]]
  function falar(pedacos, btn) {
    parar();
    const partes = [];
    for (const [t, el] of pedacos) {
      const txt = String(t || '').replace(/\s+/g, ' ').trim(); if (!txt) continue;
      // Frases curtas: alguns celulares cortam uma fala comprida no meio.
      for (const f of (txt.match(/[^.!?;]+[.!?;]*/g) || [txt]).flatMap(x => x.length > 220 ? x.match(/[^,]+,?/g) : [x]).map(x => x.trim()).filter(Boolean)) partes.push([f, el]);
    }
    if (!partes.length) return;
    botao = btn; btn.classList.add('saying');
    const r = Symbol(); rodada = r;
    partes.forEach(([t, el], i) => {
      const u = new SpeechSynthesisUtterance(t); u.lang = voz ? voz.lang : 'pt-BR'; if (voz) u.voice = voz; u.rate = 0.9;
      u.onstart = () => { if (rodada === r) marca(el); };
      if (i === partes.length - 1) u.onend = () => { if (rodada === r) parar(); };
      speechSynthesis.speak(u);
    });
  }
  const txt = el => el ? el.textContent : '';
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-blogsay]'); if (!b) return;
    if (b === botao) return parar(); // tocar de novo para
    const post = b.closest('.bpost'), card = b.closest('.bcard'), head = b.closest('.bhead');
    if (post) {
      const h1 = post.querySelector('h1'), resumo = post.querySelector('.bsummary');
      const blocos = [...post.querySelectorAll('.btext > *')].map(el => [el.matches('figure') ? (txt(el.querySelector('figcaption')) ? 'Foto: ' + txt(el.querySelector('figcaption')) : '') : el.matches('.bdica') ? 'Dica: ' + txt(el) : el.matches('ul,ol') ? [...el.children].map(txt).join('. ') : txt(el), el]);
      falar([[txt(h1) + '.', h1], [txt(resumo), resumo], ...blocos], b);
    } else if (card) {
      const h2 = card.querySelector('h2'), p = card.querySelector('.bcardtxt > p:not(.bdate):not(.bmore)');
      falar([[txt(h2) + '.', h2], [txt(p), p]], b);
    } else if (head) {
      falar([[txt(head.querySelector('h1')) + '.', head.querySelector('h1')], [txt(head.querySelector('.lplead')), head.querySelector('.lplead')]], b);
    }
  });
  addEventListener('pagehide', parar);
})();
