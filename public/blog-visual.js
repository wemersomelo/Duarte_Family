/* Editor visual do blog: escreve vendo o resultado (subtítulo grande, negrito em negrito), sem ## e **.
   O texto guardado continua no jeito simples de blog-texto.js: o editor só traduz nos dois sentidos.
     BlogVisual.paraTexto(elemento)  ->  texto com as marcas (o que vai para o servidor)
     BlogVisual.paraTela(texto)      ->  HTML seguro para pôr no editor (o mesmo da página publicada)
   Tudo o que não for parágrafo, subtítulo, lista, dica, foto do blog, negrito, itálico ou link é ignorado:
   colar de um site ou do Word traz só o texto e essas formatações. */
(function (g) {
  'use strict';
  const BLOCOS = /^(P|DIV|H1|H2|H3|H4|H5|H6|UL|OL|LI|BLOCKQUOTE|ASIDE|FIGURE|SECTION|ARTICLE|HEADER|FOOTER|TABLE|TR|PRE)$/;
  const FOTO = /^\/blog\/img\/[a-f0-9]{16}$/;
  const limpa = s => s.replace(/ /g, ' ').replace(/[ \t\r\n]+/g, ' ');
  const temBloco = el => [...el.children].some(c => BLOCOS.test(c.tagName) || c.tagName === 'IMG');
  // Uma marca de negrito ou itálico em volta do texto, com os espaços do lado de fora ("** oi**" não funciona).
  const marca = (m, t) => { const x = t.match(/^(\s*)([\s\S]*?)(\s*)$/); return x[2] ? `${x[1]}${m}${x[2]}${m}${x[3]}` : t; };

  function linha(n) {
    if (n.nodeType === 3) return limpa(n.nodeValue);
    if (n.nodeType !== 1) return '';
    const tag = n.tagName, dentro = () => [...n.childNodes].map(linha).join('');
    if (tag === 'BR') return ' ';
    if (tag === 'IMG' || tag === 'FIGURE' || tag === 'SCRIPT' || tag === 'STYLE') return '';
    if (tag === 'STRONG' || tag === 'B' || (n.style && /^(bold|[6-9]00)$/.test(n.style.fontWeight))) return marca('**', dentro().replace(/\*\*/g, ''));
    if (tag === 'EM' || tag === 'I') return marca('*', dentro().replace(/\*/g, ''));
    if (tag === 'A') {
      const h = n.getAttribute('href') || '', t = dentro().trim();
      const pago = /\bsponsored\b/.test(n.getAttribute('rel') || '') && /^https?:/.test(h); // link pago: fica marcado
      return /^(https?:\/\/|\/)[^\s()]+$/.test(h) && t ? `[${t.replace(/[[\]]/g, '')}](${h}${pago ? ' "patrocinado"' : ''})` : dentro();
    }
    return dentro();
  }
  const texto = n => linha(n).replace(/ {2,}/g, ' ').trim();
  function foto(img, legenda) {
    const src = (img.getAttribute('src') || '').replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    return FOTO.test(src) ? `![${limpa(legenda || img.getAttribute('alt') || '').trim().replace(/[[\]]/g, '')}](${src})` : '';
  }

  function blocos(raiz, out) {
    let solto = []; // texto e negrito soltos, fora de parágrafo
    const fechaSolto = () => { const t = solto.map(linha).join('').replace(/ {2,}/g, ' ').trim(); if (t) out.push(t); solto = []; };
    for (const n of raiz.childNodes) {
      if (n.nodeType === 3 || (n.nodeType === 1 && !BLOCOS.test(n.tagName) && n.tagName !== 'IMG' && !(n.tagName === 'SPAN' && temBloco(n)))) {
        if (n.nodeType === 1 && n.tagName === 'BR') { fechaSolto(); continue; }
        solto.push(n); continue;
      }
      fechaSolto();
      if (n.nodeType !== 1) continue;
      const tag = n.tagName;
      if (/^H[1-6]$/.test(tag)) { const t = texto(n).replace(/\*\*/g, ''); if (t) out.push((tag <= 'H2' ? '## ' : '### ') + t); }
      else if (tag === 'UL' || tag === 'OL') {
        const itens = [...n.querySelectorAll('li')].map(li => { const c = li.cloneNode(true); c.querySelectorAll('ul,ol').forEach(x => x.remove()); return texto(c); }).filter(Boolean);
        if (itens.length) out.push(itens.map((t, i) => (tag === 'OL' ? `${i + 1}. ` : '- ') + t).join('\n'));
      }
      else if (tag === 'BLOCKQUOTE' || tag === 'ASIDE') {
        const partes = []; blocos(n, partes);
        const linhas = partes.flatMap(x => x.split('\n')).map(x => x.replace(/^(#{1,3}|>|-|\d+\.)\s+/, '')).filter(Boolean);
        if (linhas.length) out.push(linhas.map(x => '> ' + x).join('\n'));
      }
      else if (tag === 'FIGURE' && n.classList.contains('bvaga')) { // lugar de foto: com as fotos sugeridas (uma linha cada) ou vazio
        const leg = x => limpa(x || '').trim().replace(/[[\]]/g, '');
        const op = [...n.querySelectorAll('.bopcao')].filter(b => g.BlogTexto.FONTE.test(b.getAttribute('data-url') || ''));
        out.push(op.length ? op.map(b => `![${leg(b.getAttribute('data-leg'))}](${b.getAttribute('data-url')})`).join('\n') : `![${leg(n.getAttribute('data-vaga'))}](foto)`);
      }
      else if (tag === 'FIGURE') { const img = n.querySelector('img'), cap = n.querySelector('figcaption'); const f = img && foto(img, cap ? cap.textContent : ''); if (f) out.push(f); }
      else if (tag === 'IMG') { const f = foto(n); if (f) out.push(f); }
      else if (tag === 'PRE') { const t = limpa(n.textContent).trim(); if (t) out.push(t); }
      else if (temBloco(n)) blocos(n, out); // <div> com parágrafos dentro (o que o Chrome faz ao colar)
      else { const t = texto(n); if (t) out.push(t); }
    }
    fechaSolto();
    return out;
  }
  const paraTexto = el => blocos(el, []).join('\n\n');
  // Foto no editor: não dá para escrever dentro dela; a legenda se troca pelo botão "legenda".
  // Lugar de foto ainda vazio aparece como a caixa "Foto aqui" (no blog ele não aparece).
  const paraTela = md => g.BlogTexto.html(md, { vagas: true }).replace(/<figure( class="bvaga")?/g, '<figure contenteditable="false"$1').replace(/<div class="bfotos/g, '<div contenteditable="false" class="bfotos');

  g.BlogVisual = { paraTexto, paraTela };
  if (typeof module === 'object' && module.exports) module.exports = g.BlogVisual;
})(typeof window !== 'undefined' ? window : globalThis);
