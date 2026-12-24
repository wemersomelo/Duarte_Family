'use strict';
// Enviar a árvore ou o mapa como foto (pedido do Leo, 24/12/2026).
// Aqui só se desenha: o app.js decide quem aparece e com quais dados (vivos, menores, quem pediu para
// ocultar) e entrega tudo pronto. A foto é feita no próprio aparelho; nada vai para o servidor.
// Cores sempre as do tema claro: a foto sai do site e precisa ser fácil de ler em qualquer lugar.
window.EnviarFoto = (() => {
  const COR = { fundo: '#F8EFE6', papel: '#fffaf4', tinta: '#3C3A2F', apagado: '#6f6a58', linha: '#e3d3c2', traco: '#b3a898', destaque: '#C45E3A', verde: '#5B673C', suave: '#f2e3d4' };
  const SERIF = 'Merriweather,Georgia,serif', SANS = 'Montserrat,system-ui,sans-serif';
  const PI2 = Math.PI * 2;

  const imagem = (src, deFora) => new Promise(ok => {
    if (!src) return ok(null);
    const i = new Image();
    if (deFora) { i.crossOrigin = 'anonymous'; i.referrerPolicy = 'strict-origin-when-cross-origin'; }
    i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src;
  });
  const letras = () => Promise.all([`700 20px ${SERIF}`, `400 14px ${SANS}`, `600 14px ${SANS}`, `700 14px ${SANS}`].map(f => document.fonts.load(f))).catch(() => {});
  // Quebra o texto em linhas que cabem na largura; palavra comprida demais é cortada em pedaços.
  function quebrar(c, texto, larg) {
    const out = []; let l = '';
    for (let w of String(texto || '').split(/\s+/).filter(Boolean)) {
      if (l && c.measureText(l + ' ' + w).width <= larg) { l += ' ' + w; continue; }
      if (l) out.push(l);
      while (c.measureText(w).width > larg && w.length > 1) { let n = w.length - 1; while (n > 1 && c.measureText(w.slice(0, n)).width > larg) n--; out.push(w.slice(0, n)); w = w.slice(n); }
      l = w;
    }
    if (l) out.push(l);
    return out;
  }
  function caixa(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  function tela(W, H, larguraMinima) {
    // Foto nítida, sem passar do tamanho que os celulares aguentam (uns 12 milhões de pontos).
    const k = Math.min(Math.max(1, larguraMinima / W), Math.sqrt(12e6 / (W * H)));
    const cv = document.createElement('canvas'); cv.width = Math.round(W * k); cv.height = Math.round(H * k);
    const c = cv.getContext('2d'); c.scale(k, k); c.fillStyle = COR.fundo; c.fillRect(0, 0, W, H); c.textBaseline = 'alphabetic';
    return [cv, c];
  }
  const medidor = () => document.createElement('canvas').getContext('2d');
  // Título no alto (cabe em quantas linhas precisar) e marca no pé.
  const F_TIT = `700 26px ${SERIF}`, F_SUB = `600 15px ${SANS}`;
  function medirTitulo(d, W) { const c = medidor(); c.font = F_TIT; const l = quebrar(c, d.titulo, W - 48); c.font = F_SUB; const s = quebrar(c, d.sub, W - 48); return { l, s, h: 28 + l.length * 34 + s.length * 21 + 14 }; }
  function porTitulo(c, t, W) {
    c.textAlign = 'center'; c.fillStyle = COR.tinta; c.font = F_TIT; let y = 24;
    for (const l of t.l) { y += 30; c.fillText(l, W / 2, y); y += 4; }
    c.fillStyle = COR.apagado; c.font = F_SUB;
    for (const l of t.s) { y += 21; c.fillText(l, W / 2, y); }
  }
  const PE = 58;
  function porPe(c, d, logo, W, H) {
    c.font = `700 16px ${SERIF}`; const a = c.measureText(d.marca).width, L = logo ? 34 : 0, x = (W - a - L) / 2, y = H - 24;
    if (logo) c.drawImage(logo, x, y - 20, 28, 28 * logo.naturalHeight / logo.naturalWidth);
    c.textAlign = 'left'; c.fillStyle = COR.tinta; c.fillText(d.marca, x + L, y);
  }

  // d: { titulo, sub, marca, logo, raiz: { nome, apelido, datas, foto, pais: [pessoa, pessoa] } }
  async function arvore(d) {
    await letras();
    const c0 = medidor(), CW = 190, GX = 16, M = 24, GAP = 58, AV = 58, R0 = 260;
    const nos = [], alt = []; let folha = 0;
    // Cada pessoa fica no meio dos seus pais: a foto não guarda buraco para quem não está na árvore.
    const por = (p, g) => {
      const n = { p, g, w: g ? CW : R0, pais: (p.pais || []).filter(Boolean).map(q => por(q, g + 1)) };
      n.x = n.pais.length ? (n.pais[0].x + n.pais[n.pais.length - 1].x) / 2 : folha++;
      nos.push(n); return n;
    };
    por(d.raiz, 0);
    const logo = await imagem(d.logo);
    await Promise.all(nos.map(async n => { n.img = await imagem(n.p.foto); }));
    for (const n of nos) {
      c0.font = `700 ${n.g ? 16 : 20}px ${SANS}`; n.nome = quebrar(c0, n.p.nome, n.w - 22);
      c0.font = `400 14px ${SANS}`; n.ap = quebrar(c0, n.p.apelido, n.w - 22); n.dt = quebrar(c0, n.p.datas, n.w - 22);
      n.lh = n.g ? 21 : 26; n.th = n.nome.length * n.lh + (n.ap.length + n.dt.length) * 19;
      alt[n.g] = Math.max(alt[n.g] || 0, 22 + (n.img ? AV + 8 : 0) + n.th);
    }
    const dentro = Math.max(folha * (CW + GX) - GX, R0), W = Math.max(dentro + 2 * M, 560), t = medirTitulo(d, W);
    const x0 = (W - (folha * (CW + GX) - GX)) / 2 + CW / 2, cx = n => x0 + n.x * (CW + GX);
    const topo = [t.h]; for (let g = 1; g < alt.length; g++) topo[g] = topo[g - 1] + alt[g - 1] + GAP;
    const H = topo[alt.length - 1] + alt[alt.length - 1] + 22 + PE;
    const [cv, c] = tela(W, H, 1400);
    porTitulo(c, t, W);
    c.strokeStyle = COR.traco; c.lineWidth = 2; c.lineJoin = 'round';
    for (const n of nos) for (const q of n.pais) { const y1 = topo[n.g] + alt[n.g], y2 = topo[q.g], m = y1 + 22; c.beginPath(); c.moveTo(cx(n), y1); c.lineTo(cx(n), m); c.lineTo(cx(q), m); c.lineTo(cx(q), y2); c.stroke(); }
    c.font = `600 14px ${SANS}`; c.textAlign = 'left';
    ['', 'Pais', 'Avós', 'Bisavós', 'Tataravós'].forEach((r, g) => { if (!g || g >= alt.length) return; const l = Math.min(...nos.filter(n => n.g === g).map(cx)) - CW / 2; c.fillStyle = COR.apagado; c.fillText(r, l + 2, topo[g] - 9); });
    for (const n of nos) {
      const h = alt[n.g], x = cx(n) - n.w / 2, y = topo[n.g], m = cx(n);
      caixa(c, x, y, n.w, h, 12); c.fillStyle = n.g ? COR.papel : COR.suave; c.fill(); c.strokeStyle = n.g ? COR.linha : COR.destaque; c.lineWidth = n.g ? 1.5 : 2.5; c.stroke();
      let ty = y + (h - n.th - (n.img ? AV + 8 : 0)) / 2;
      if (n.img) {
        const s = Math.min(n.img.naturalWidth, n.img.naturalHeight);
        c.save(); c.beginPath(); c.arc(m, ty + AV / 2, AV / 2, 0, PI2); c.clip();
        c.drawImage(n.img, (n.img.naturalWidth - s) / 2, (n.img.naturalHeight - s) / 2, s, s, m - AV / 2, ty, AV, AV); c.restore(); ty += AV + 8;
      }
      c.textAlign = 'center'; c.fillStyle = COR.tinta; c.font = `700 ${n.g ? 16 : 20}px ${SANS}`;
      for (const l of n.nome) { c.fillText(l, m, ty + n.lh * .76); ty += n.lh; }
      c.fillStyle = COR.apagado; c.font = `400 14px ${SANS}`;
      for (const l of [...n.ap, ...n.dt]) { c.fillText(l, m, ty + 14); ty += 19; }
    }
    porPe(c, d, logo, W, H);
    return cv;
  }

  // Posição no mapa (a mesma conta do OpenStreetMap): o mundo inteiro vai de 0 a 1.
  const mx = lon => (lon + 180) / 360, my = lat => { const s = Math.sin(lat * Math.PI / 180); return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  // d: { titulo, sub, marca, logo, ver: [[lat, lon], ...] (o que precisa caber), pontos: [{ lat, lon, nome, texto, raio, verde }],
  //      linhas: [{ de: [lat, lon], ate: [lat, lon], tracejada }], lista: [{ num, texto, verde }] }
  async function mapa(d) {
    await letras();
    const W = 900, MH = 760, t = medirTitulo(d, W), c0 = medidor();
    c0.font = `400 17px ${SANS}`;
    const lista = (d.lista || []).map(l => ({ ...l, linhas: quebrar(c0, l.texto, W - 48 - 52) }));
    const LH = lista.reduce((s, l) => s + Math.max(34, l.linhas.length * 24 + 10), 0), H = t.h + MH + (lista.length ? 18 + LH : 0) + 10 + PE;
    const xs = d.ver.map(p => mx(p[1])), ys = d.ver.map(p => my(p[0]));
    const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
    // Tamanho do mundo em pontos: cabe tudo, com folga; um lugar só não chega perto demais.
    const mg = d.semFolga ? 0 : 90, mundo = Math.max(256 * 2 ** 1.8, Math.min(256 * 2 ** 9.5, (W - 2 * mg) / (x2 - x1 || 1e-9), (MH - 2 * mg) / (y2 - y1 || 1e-9)));
    const z = Math.max(1, Math.min(18, Math.floor(Math.log2(mundo / 256) - .2))), lado = mundo / 2 ** z;
    const ox = (x1 + x2) / 2 * mundo - W / 2, oy = Math.max(0, Math.min(mundo - MH, (y1 + y2) / 2 * mundo - MH / 2));
    const [cv, c] = tela(W, H, 1350);
    const pecas = [];
    for (let ty = Math.floor(oy / lado); ty * lado < oy + MH; ty++) for (let tx = Math.floor(ox / lado); tx * lado < ox + W; tx++) if (ty >= 0 && ty < 2 ** z) pecas.push([tx, ty]);
    const url = (tx, ty) => `https://tile.openstreetmap.org/${z}/${((tx % 2 ** z) + 2 ** z) % 2 ** z}/${ty}.png`;
    const [logo, imgs] = await Promise.all([imagem(d.logo), Promise.all(pecas.map(async ([tx, ty]) => await imagem(url(tx, ty), true) || imagem(url(tx, ty), true)))]);
    if (imgs.filter(Boolean).length < pecas.length * .75) throw new Error('O desenho do mapa não carregou. Confira a internet e tente de novo.');
    porTitulo(c, t, W);
    c.save(); c.beginPath(); c.rect(0, t.h, W, MH); c.clip(); c.fillStyle = COR.suave; c.fillRect(0, t.h, W, MH); c.translate(-ox, t.h - oy);
    pecas.forEach(([tx, ty], i) => { if (imgs[i]) c.drawImage(imgs[i], tx * lado, ty * lado, lado + .5, lado + .5); });
    const q = (lat, lon) => [mx(lon) * mundo, my(lat) * mundo];
    c.lineWidth = 5; c.strokeStyle = COR.destaque; c.lineCap = 'round';
    for (const l of d.linhas || []) { c.setLineDash(l.tracejada ? [12, 12] : []); c.beginPath(); c.moveTo(...q(...l.de)); c.lineTo(...q(...l.ate)); c.stroke(); }
    c.setLineDash([]);
    // Marcas primeiro; depois os nomes, só onde não ficam um por cima do outro.
    const ocupado = [], bate = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    const vis = d.pontos.map(p => { const [x, y] = q(p.lat, p.lon); return { ...p, x, y }; }).filter(p => p.x > ox && p.x < ox + W && p.y > oy && p.y < oy + MH);
    for (const p of vis) {
      c.font = `700 16px ${SANS}`; const r = p.raio || 17, w = Math.max(r * 2, c.measureText(p.texto).width + 16);
      caixa(c, p.x - w / 2, p.y - r, w, r * 2, r); c.fillStyle = p.verde ? COR.verde : COR.destaque; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.stroke();
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.fillText(p.texto, p.x, p.y + 6);
      p.w = w; ocupado.push([p.x - w / 2, p.y - r, p.x + w / 2, p.y + r]);
    }
    c.font = `600 16px ${SANS}`; c.textAlign = 'left';
    for (const p of vis) {
      const w = c.measureText(p.nome).width;
      for (const x of [p.x + p.w / 2 + 6, p.x - p.w / 2 - 6 - w]) {
        const b = [x - 4, p.y - 13, x + w + 4, p.y + 13];
        if (b[0] < ox || b[2] > ox + W || b[1] < oy || b[3] > oy + MH || ocupado.some(o => bate(o, b))) continue;
        ocupado.push(b); caixa(c, b[0], b[1], b[2] - b[0], 26, 6); c.fillStyle = 'rgba(255,250,244,.92)'; c.fill(); c.fillStyle = COR.tinta; c.fillText(p.nome, x, p.y + 6); break;
      }
    }
    c.restore();
    // Quem fez o mapa: o OpenStreetMap pede que apareça.
    c.textAlign = 'left'; c.font = `400 13px ${SANS}`; const cred = '© colaboradores do OpenStreetMap', cw = c.measureText(cred).width;
    c.fillStyle = 'rgba(255,250,244,.92)'; c.fillRect(W - cw - 16, t.h + MH - 24, cw + 16, 24); c.fillStyle = COR.tinta; c.fillText(cred, W - cw - 8, t.h + MH - 8);
    let y = t.h + MH + 18;
    for (const l of lista) {
      const h = Math.max(34, l.linhas.length * 24 + 10);
      caixa(c, 24, y, 36, 28, 14); c.fillStyle = l.verde ? COR.verde : COR.destaque; c.fill();
      c.fillStyle = '#fff'; c.font = `700 15px ${SANS}`; c.textAlign = 'center'; c.fillText(l.num, 42, y + 19);
      c.fillStyle = COR.tinta; c.font = `400 17px ${SANS}`; c.textAlign = 'left'; l.linhas.forEach((s, i) => c.fillText(s, 72, y + 20 + i * 24)); y += h;
    }
    porPe(c, d, logo, W, H);
    return cv;
  }
  return { arvore, mapa };
})();
