/* Nomes pelo som: "Vilza", "Wilsa" e "Wilza" soam igual em português.
   som() transforma um nome numa "chave de pronúncia"; nomes com a mesma chave
   (ou quase) aparecem na busca como "Nomes parecidos". Usado no navegador
   (window.Som) e nos testes (require). */
(function (g) {
  'use strict';
  const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  // Chave de pronúncia de uma palavra.
  function somPalavra(w) {
    let s = semAcento(w).replace(/[^a-z]/g, '');
    if (!s) return '';
    s = s
      .replace(/ph/g, 'f').replace(/th/g, 't')
      .replace(/ch(?=[rl])/g, 'c')             // Christina = Cristina
      .replace(/sch|sh|ch/g, 'x')
      .replace(/lh/g, 'li').replace(/nh/g, 'ni')
      .replace(/h/g, '')                       // h mudo: Helena = Elena
      .replace(/w/g, 'v').replace(/y/g, 'i')   // Wilsa = Vilsa, Yara = Iara
      .replace(/k/g, 'c')
      .replace(/q[u]?(?=[ei])/g, 'c').replace(/qu/g, 'cu').replace(/q/g, 'c')
      .replace(/(ss|sc|xc)(?=[ei])/g, 's')  // nascer = naser
      .replace(/c(?=[ei])/g, 's')              // Celia = Selia (o ç já virou c)
      .replace(/gu(?=[ei])/g, 'g').replace(/g(?=[ei])/g, 'j') // Gessi = Jessi
      .replace(/z/g, 's')                      // Vilza = Vilsa
      .replace(/(.)\1+/g, '$1')                // letras dobradas: Mattos = Matos
      .replace(/m(?=[^aeiou]|$)/g, 'n')        // William = Vilian, Campos ~ Canpos
      .replace(/l(?=[^aeiou]|$)/g, 'u');       // Valdir = Vaudir, Brasil = Brasiu
    // fim de palavra: Jorge = Jorgi, Pedro = Pedru
    s = s.replace(/e$/, 'i').replace(/o$/, 'u');
    return s.replace(/(.)\1+/g, '$1');
  }
  const palavras = s => semAcento(s).split(/[^a-z]+/).filter(w => w.length > 1 && !['de', 'da', 'do', 'das', 'dos', 'e'].includes(w));
  const som = s => palavras(s).map(somPalavra).filter(Boolean);

  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length; if (!m || !n) return m || n;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  // Quanto uma palavra digitada (chave q) difere de uma palavra do nome (chave w).
  // Infinity = não combina. Palavra curta precisa soar igual (ou ser começo do nome).
  function dist(q, w) {
    if (q === w) return 0;
    if (q.length >= 3 && w.startsWith(q)) return 0.5;     // ainda digitando
    const n = Math.min(q.length, w.length);
    if (n < 6) return Infinity;                          // nome curto: só se soar igual
    const d = lev(q, w), tol = n >= 8 ? 2 : 1;
    return d <= tol && q[0] === w[0] ? d : Infinity;
  }
  // Nota de parecença entre o que a pessoa digitou e um nome. Infinity = não parece.
  // Toda palavra digitada precisa combinar com alguma palavra do nome.
  function parecido(digitado, nome) {
    const qs = som(digitado), ws = som(nome);
    if (!qs.length || !ws.length) return Infinity;
    let total = 0;
    for (const q of qs) {
      let best = Infinity;
      for (const w of ws) best = Math.min(best, dist(q, w));
      if (best === Infinity) return Infinity;
      total += best;
    }
    return total;
  }
  const Som = { som, somPalavra, parecido };
  if (typeof module !== 'undefined' && module.exports) module.exports = Som; else g.Som = Som;
})(this);
