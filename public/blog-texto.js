/* Texto do blog: um jeito simples de escrever, que vira página.
   Usado no servidor (página pública do blog) e no navegador (prévia ao escrever).
     linha em branco     separa parágrafos
     ## Título           subtítulo        ### Título  subtítulo menor   (# Título também vira subtítulo)
     - item              lista            1. item     lista numerada
     > texto             dica em destaque
     **negrito**  *itálico*  [texto](https://endereço)
     ![legenda](/blog/img/CÓDIGO)   foto (só fotos enviadas ao blog)
     ![legenda](foto)               lugar de foto: no editor vira a caixa "Foto aqui"; no blog não aparece
   Tudo é escapado antes: ninguém consegue pôr HTML ou script no texto. */
(function (g) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const IMG = /^!\[([^\]]*)\]\((\/blog\/img\/[a-f0-9]{16})\)$/;
  const VAGA = /^!\[([^\]]*)\]\(foto\)$/i;
  // Negrito, itálico e links dentro de uma linha (o texto já vem escapado).
  function inline(s) {
    return esc(s)
      .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]+)\)/g, (_, t, u) => {
        const fora = /^https?:/.test(u);
        return `<a href="${u}"${fora ? ' target="_blank" rel="noopener"' : ''}>${t}</a>`;
      })
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  }
  // Blocos: [{ tipo, html, texto }]. "texto" é o que o celular lê em voz alta.
  // opt.vagas: mostra os lugares de foto (só no editor). Sem isso, lugar de foto vazio some.
  function blocos(src, opt = {}) {
    const out = [], linhas = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    let par = [], lista = null;
    const limpo = s => String(s).replace(/\*\*|\*/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    const fechaPar = () => { if (par.length) { const t = par.join(' '); out.push({ tipo: 'p', html: `<p>${inline(t)}</p>`, texto: limpo(t) }); par = []; } };
    const fechaLista = () => {
      if (!lista) return;
      out.push({ tipo: lista.tag, html: `<${lista.tag}>${lista.itens.map(i => `<li>${inline(i)}</li>`).join('')}</${lista.tag}>`, texto: lista.itens.map(limpo).join('. ') });
      lista = null;
    };
    for (const bruta of linhas) {
      const l = bruta.trim();
      let m;
      if (!l) { fechaPar(); fechaLista(); continue; }
      if ((m = l.match(/^(#{1,3})\s+(.+)$/))) { fechaPar(); fechaLista(); const h = m[1].length < 3 ? 'h2' : 'h3'; out.push({ tipo: h, html: `<${h}>${inline(m[2])}</${h}>`, texto: limpo(m[2]) }); continue; }
      if ((m = l.match(IMG))) { fechaPar(); fechaLista(); out.push({ tipo: 'figure', html: `<figure><img src="${m[2]}" alt="${esc(m[1])}" loading="lazy">${m[1] ? `<figcaption>${esc(m[1])}</figcaption>` : ''}</figure>`, texto: m[1] ? 'Foto: ' + m[1] : '' }); continue; }
      if ((m = l.match(VAGA))) { fechaPar(); fechaLista();
        if (opt.vagas) out.push({ tipo: 'vaga', html: `<figure class="bvaga" data-vaga="${esc(m[1])}"><div class="bvagabox"><b>Foto aqui</b>${m[1] ? `<span>${esc(m[1])}</span>` : ''}<button type="button" data-escolher>Escolher foto</button></div></figure>`, texto: '' });
        continue; }
      if ((m = l.match(/^>\s?(.*)$/))) { fechaPar(); fechaLista(); const ult = out[out.length - 1];
        if (ult && ult.tipo === 'dica') { ult.partes.push(m[1]); ult.html = `<aside class="bdica">${ult.partes.map(x => `<p>${inline(x)}</p>`).join('')}</aside>`; ult.texto = 'Dica: ' + ult.partes.map(limpo).join(' '); }
        else out.push({ tipo: 'dica', partes: [m[1]], html: `<aside class="bdica"><p>${inline(m[1])}</p></aside>`, texto: 'Dica: ' + limpo(m[1]) });
        continue; }
      if ((m = l.match(/^[-*•]\s+(.+)$/)) || (m = l.match(/^\d+[.)]\s+(.+)$/))) {
        const tag = /^\d/.test(l) ? 'ol' : 'ul';
        fechaPar(); if (lista && lista.tag !== tag) fechaLista();
        if (!lista) lista = { tag, itens: [] };
        lista.itens.push(m[1]); continue;
      }
      fechaLista(); par.push(l);
    }
    fechaPar(); fechaLista();
    return out.map(({ tipo, html, texto }) => ({ tipo, html, texto }));
  }
  // Fotos seguidas (sem texto entre elas) ficam lado a lado, como um álbum: <div class="bfotos n2"> (n2, n3, n4...).
  function html(src, opt) {
    const out = [], bs = blocos(src, opt);
    for (let i = 0; i < bs.length; i++) {
      if (bs[i].tipo !== 'figure' || !bs[i + 1] || bs[i + 1].tipo !== 'figure') { out.push(bs[i].html); continue; }
      const grupo = []; while (bs[i] && bs[i].tipo === 'figure') grupo.push(bs[i++].html); i--;
      out.push(`<div class="bfotos n${Math.min(grupo.length, 4)}">${grupo.join('')}</div>`);
    }
    return out.join('\n');
  }
  // Endereço do texto a partir do título: "Como começar a árvore" -> "como-comecar-a-arvore".
  const slug = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'texto';
  // Fotos citadas no texto (para saber quais são do texto).
  // Lugares de foto ainda vazios.
  const vagas = src => String(src || '').split('\n').filter(l => VAGA.test(l.trim())).length;
  const fotos = src => [...String(src || '').matchAll(/\/blog\/img\/([a-f0-9]{16})/g)].map(m => m[1]);
  // Arquivo .md pronto (por exemplo, escrito com a ajuda de uma IA), com ou sem cabeçalho entre linhas ---:
  //   título: "..."   subtítulo: "..."   (também title, summary, resumo, subtitle)
  // Vira { title, summary, body }. O "# Título" do começo sai do texto, porque o título já aparece em cima.
  function lerArquivo(md) {
    let txt = String(md || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), title = '', summary = '', capa = '';
    const fm = txt.match(/^---\n([\s\S]*?)\n---\n?/);
    if (fm) {
      txt = txt.slice(fm[0].length);
      for (const linha of fm[1].split('\n')) {
        const m = linha.match(/^\s*([\wÀ-ÿ]+)\s*:\s*(.*)$/); if (!m) continue;
        const k = m[1].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), v = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
        if (['titulo', 'title'].includes(k)) title = v;
        if (['subtitulo', 'subtitle', 'resumo', 'summary', 'descricao', 'description'].includes(k)) summary = v;
        if (['capa', 'cover'].includes(k)) capa = v;
      }
    }
    txt = txt.replace(/^\s+/, '');
    const h1 = txt.match(/^#\s+(.+)\n/);
    if (h1) { if (!title) title = h1[1].trim(); if (h1[1].trim() === title) txt = txt.slice(h1[0].length).replace(/^\s+/, ''); }
    return { title, summary, capa, body: txt.trimEnd() };
  }
  // Palavras de verdade (sem as marcas e os endereços das fotos e links) e minutos de leitura, 200 por minuto.
  const palavras = src => (String(src || '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\]\([^)]*\)/g, ' ').match(/[\p{L}\p{N}]+/gu) || []).length;
  const minutos = src => Math.max(1, Math.round(palavras(src) / 200));
  // O contrário de lerArquivo: o arquivo .md do texto, no mesmo modelo (docs/MODELO-blog.md), pronto para abrir de novo.
  const aspas = v => '"' + String(v || '').replace(/\s+/g, ' ').trim().replace(/"/g, '”') + '"';
  // capa: a foto de capa que combina com o texto, em palavras (só quando ainda não tem foto de capa).
  const paraArquivo = ({ title, summary, capa, body }) => `---\ntítulo: ${aspas(title)}\nresumo: ${aspas(summary)}\n${capa && String(capa).trim() ? `capa: ${aspas(capa)}\n` : ''}---\n\n${String(body || '').trim()}\n`;
  const api = { blocos, html, slug, fotos, vagas, esc, lerArquivo, paraArquivo, palavras, minutos };
  if (typeof module === 'object' && module.exports) module.exports = api; else g.BlogTexto = api;
})(typeof window !== 'undefined' ? window : globalThis);
