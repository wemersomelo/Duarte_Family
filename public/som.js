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
  // Nota de proximidade para ordenar a busca: quanto menor, mais perto do que foi digitado ou falado.
  // 0 nome igual; 1 nome começa com essas palavras; 2 tem todas as palavras;
  // 2.5 soa igual; 3 palavras começam assim (ainda digitando); 4 contém o texto; 5+ soa quase igual;
  // 10+ só parte das palavras bate; 20 só aparece no lugar ou nas anotações.
  const pals = s => semAcento(s).split(/[^a-z0-9]+/).filter(Boolean);
  function nota(termo, nome, apelido, resto) {
    const qw = pals(termo), n = qw.join(' ');
    if (!n) return Infinity;
    const nm = pals(nome).join(' '), nk = pals(apelido).join(' '), ww = [...pals(nome), ...pals(apelido)];
    if (nm === n || nk === n) return 0;
    if (nm.startsWith(n + ' ') || (nk && nk.startsWith(n + ' '))) return 1;
    if (qw.every(w => ww.includes(w))) return 2;
    const d = Math.min(parecido(termo, nome), apelido ? parecido(termo, apelido) : Infinity);
    if (d === 0) return 2.5;                                    // soa igual: Luis Melo = Luiz Melo
    if (qw.every(w => ww.some(x => x.startsWith(w)))) return 3;
    if (nm.includes(n) || (nk && nk.includes(n))) return 4;
    if (d < Infinity) return 5 + d;
    // Parte do nome bate (pelo som), por exemplo "Maria Wilsa Melo" quando na árvore é "Maria Wilsa Duarte":
    const qs = som(termo), ws = [...som(nome), ...som(apelido)];
    // Só com 3 palavras ou mais, e faltando no máximo uma. Sobrenome que falta pesa menos que nome
    // que falta (na família os sobrenomes se repetem; o primeiro nome é o que mais diferencia).
    if (qs.length >= 3) {
      const bate = qs.map(q => ws.some(w => w === q || (q.length >= 3 && w.startsWith(q))));
      const falta = bate.indexOf(false);
      if (bate.filter(Boolean).length >= qs.length - 1) return 10 + (falta < 0 ? 0 : 0.1 * (qs.length - falta));
    }
    if (resto && pals(resto).join(' ').includes(n)) return 20;
    return Infinity;
  }
  // Ordena pessoas ({name, nick, resto}) pela nota; empate: nome com menos palavras sobrando, depois alfabética.
  // termos: um texto ou vários palpites do microfone (o primeiro palpite vale um pouco mais).
  function ordenar(termos, pessoas) {
    termos = (Array.isArray(termos) ? termos : [termos]).filter(t => String(t || '').trim());
    const out = [];
    for (const p of pessoas) {
      let best = Infinity, n = Infinity, sobra = 0;
      termos.forEach((t, i) => { const v = nota(t, p.name, p.nick || '', p.resto || ''); if (v < Infinity && v + i * 0.01 < best) { best = v + i * 0.01; n = v; sobra = Math.max(0, pals(p.name).length - pals(t).length); } });
      if (best < Infinity) out.push({ p, nota: n, ordem: best, sobra });
    }
    return out.sort((a, b) => a.ordem - b.ordem || a.sobra - b.sobra || String(a.p.name).localeCompare(String(b.p.name), 'pt'));
  }
  // Microfone: o reconhecimento de voz não conhece nomes raros da família e troca por palavras comuns
  // ("Wilsa" vira "valsa"). perto() compara, sem exigir que bata certinho, cada palpite com os nomes e
  // apelidos do livro e devolve os mais parecidos (até 5), para a pessoa ouvir e escolher.
  // Também junta palavras quebradas ("vil sa" = "vilsa").
  function perto(termos, pessoas, max) {
    termos = (Array.isArray(termos) ? termos : [termos]).filter(t => String(t || '').trim());
    // Cada palpite vira uma lista de palavras; também a versão com as palavras juntas ("vil sa" = "vilsa").
    const listas = [];
    for (const t of termos) {
      const k = som(t); if (!k.length) continue; listas.push(k);
      // Junta só pedaço curto com o vizinho ("vil sa"); "maria deusa" não vira uma palavra só.
      const j = []; k.forEach((w, i) => { if (i && w.length <= 3 && k[i - 1].length <= 3) j[j.length - 1] += w; else j.push(w); });
      if (j.length < k.length) listas.push(j);
    }
    const quase = (q, w) => {
      const n = Math.max(q.length, w.length), d = lev(q, w), tol = n >= 9 ? 3 : n >= 6 ? 2 : n >= 4 ? 1 : 0;
      return d > tol ? Infinity : d / n + (q[0] === w[0] ? 0 : 0.15);  // primeira letra diferente pesa um pouco
    };
    const melhor = new Map();
    for (const p of pessoas) {
      // O que está entre parênteses é descrição ("Elza (filha da tia Maria)"), não nome.
      const ws = [...som(String(p.name || '').replace(/\([^)]*\)/g, ' ')), ...som(p.nick || '')];
      let best = Infinity;
      for (const k of listas) {
        // Precisa de pelo menos uma palavra parecida.
        let soma = 0, bateu = 0;
        // Palavra sem parecida conta pelo quanto se afasta da mais perto (até 1): "Gilson" fica mais perto de
        // "Wilsa" do que de "Aparecida", então "Maria Gilson" mostra Maria Wilsa antes das outras Marias.
        for (const q of k) {
          let v = Infinity, longe = 1;
          for (const w of ws) { v = Math.min(v, quase(q, w)); longe = Math.min(longe, 0.3 + lev(q, w) / Math.max(q.length, w.length)); }
          if (v < Infinity) { soma += v; bateu++; } else soma += longe;
        }
        if (bateu) best = Math.min(best, soma / k.length);
      }
      const id = p.id || p.name, ja = melhor.get(id);
      if (best < Infinity && (!ja || best < ja.dist)) melhor.set(id, { p, dist: best });
    }
    return [...melhor.values()].sort((a, b) => a.dist - b.dist || String(a.p.name).localeCompare(String(b.p.name), 'pt')).slice(0, max || 5);
  }
  const Som = { som, somPalavra, parecido, nota, ordenar, perto };
  if (typeof module !== 'undefined' && module.exports) module.exports = Som; else g.Som = Som;
})(this);
