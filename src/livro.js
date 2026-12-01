'use strict';
// Livro da família para imprimir: uma página por pessoa (mais antigos primeiro), com as versões
// da família, as histórias, as lembranças e um QR para cada conversa gravada guardada na ficha.
// O administrador abre no navegador e salva em PDF (Imprimir > Salvar como PDF), e leva à gráfica.
// Pessoas vivas: só nome, apelido e ligações (como no link da família). Quem pediu para ocultar
// os dados e os menores de idade: só o nome.
const QRCode = require('qrcode');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LABEL = { birth: 'Nascimento', birth_place: 'Local de nascimento', death: 'Falecimento', death_place: 'Local de falecimento', marriage: 'Casamento', marriage_place: 'Local do casamento', father: 'Pai', mother: 'Mãe', name: 'Nome', outro: 'Outra coisa' };
const KINDS = { receita: 'Receitas', ditado: 'Ditados e expressões', musica: 'Músicas e cantigas' };
// Versões antigas que vieram dos relatos ficaram em nota: "Outra versão de nascimento: 1947 (fonte). Mantido "1946"."
const OUTRA = /^Outra versão de (.+?): (.*?)(?: \(([^()]*)\))?\. Mantido "(.*)"\.$/;

async function render({ db, familyName, brand, base, siteUrl, personOut, isDeceased, isMinor, effectiveParents, tokenFor }) {
  const people = db.prepare('SELECT * FROM people').all().map(personOut);
  const by = Object.fromEntries(people.map(p => [p.id, p]));
  const ep = effectiveParents();
  for (const p of people) { const e = ep[p.id] || {}; p.fatherId = e.f || ''; p.motherId = e.m || ''; }
  const users = Object.fromEntries(db.prepare("SELECT id,name FROM users UNION ALL SELECT id, name FROM removed_users").all().map(u => [u.id, u.name]));
  const notes = db.prepare('SELECT person_id,kind,text,created_by,created_at FROM notes ORDER BY created_at').all();
  const versions = db.prepare('SELECT person_id,field,value,teller FROM versions ORDER BY id').all();
  const audios = db.prepare("SELECT id,person_id,caption,created_at FROM files WHERE mime LIKE 'audio/%' AND person_id<>'' ORDER BY created_at").all();
  const cozinha = db.prepare('SELECT * FROM cozinha ORDER BY kind, title').all();
  const yearOf = p => Number((String(p.birth || '').match(/\d{4}/) || [])[0]) || 9999;
  const nameOf = id => by[id] ? by[id].name : '';
  const kidsOf = id => people.filter(q => q.fatherId === id || q.motherId === id);
  // Mais antigos primeiro: quem tem ano de nascimento, pelo ano; quem não tem, no fim, em ordem alfabética.
  const order = [...people].sort((a, b) => (yearOf(a) - yearOf(b)) || a.name.localeCompare(b.name, 'pt'));
  const qr = async url => QRCode.toString(url, { type: 'svg', margin: 1, width: 120, errorCorrectionLevel: 'M' });
  const row = (k, v) => v ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '';

  let pages = '';
  for (const p of order) {
    const dead = isDeceased(p), hidden = !!p.private && !dead, minor = isMinor(p);
    const nick = [p.nick, ...String(p.nicks || '').split('\n')].filter(Boolean).join(', ');
    const head = `<h2>${esc(p.name)}${dead ? ' ✝︎' : ''}</h2>${nick && !hidden ? `<p class="lvnick">Conhecido como ${esc(nick)}</p>` : ''}`;
    if (hidden || minor) { pages += `<section class="lvp lvshort">${head}</section>`; continue; }
    const fam = `${row('Pai', nameOf(p.fatherId))}${row('Mãe', nameOf(p.motherId))}${row('Cônjuge', nameOf(p.spouseId))}${row('Filhos', kidsOf(p.id).map(q => q.name).sort((a, b) => a.localeCompare(b, 'pt')).join(', '))}`;
    if (!dead) { pages += `<section class="lvp lvshort">${head}<table class="lvt">${fam}</table></section>`; continue; }
    const dados = `${row('Nascimento', [p.birth, p.birthPlace].filter(Boolean).join(', '))}${row('Casamento', [p.marriage, p.marriagePlace].filter(Boolean).join(', '))}${row('Falecimento', [p.death, p.deathPlace].filter(Boolean).join(', '))}`;
    const pv = versions.filter(v => v.person_id === p.id).map(v => `<li><b>${esc(LABEL[v.field] || v.field)}:</b> ${esc(v.value)}${v.teller ? ` <i>(segundo ${esc(v.teller)})</i>` : ''}</li>`);
    const pn = notes.filter(n => n.person_id === p.id);
    for (const n of pn) { const m = n.text.match(OUTRA); if (m) pv.push(`<li><b>${esc(m[1][0].toUpperCase() + m[1].slice(1))}:</b> ${esc(m[2])}${m[3] ? ` <i>(${esc(m[3])})</i>` : ''}</li>`); }
    const mem = pn.filter(n => n.kind === 'memory').map(n => `<li>${esc(n.text)}<small> · ${esc(users[n.created_by] || 'alguém da família')}</small></li>`);
    let au = '';
    for (const a of audios.filter(x => x.person_id === p.id)) {
      const url = `${siteUrl}/ouvir/${tokenFor(a.id)}`;
      au += `<figure class="lvqr">${await qr(url)}<figcaption>${esc(a.caption || 'Conversa gravada')}<br><small>Aponte a câmera do celular para ouvir</small> <a class="noprint" href="${esc(url)}" target="_blank" rel="noopener">ouvir agora</a></figcaption></figure>`;
    }
    const photo = p.photoFileId ? `<img class="lvphoto" src="${base}/api/files/${encodeURIComponent(p.photoFileId)}" alt="">` : '';
    pages += `<section class="lvp">${photo}${head}<table class="lvt">${dados}${fam}</table>
      ${pv.length ? `<h3>Versões da família</h3><ul>${pv.join('')}</ul>` : ''}
      ${p.notes ? `<h3>Histórias</h3><p class="lvtext">${esc(p.notes)}</p>` : ''}
      ${mem.length ? `<h3>Lembranças</h3><ul>${mem.join('')}</ul>` : ''}
      ${au ? `<h3>Ouça a voz de quem contou</h3><div class="lvqrs">${au}</div>` : ''}</section>`;
  }
  const coz = Object.keys(KINDS).map(k => {
    const list = cozinha.filter(c => c.kind === k); if (!list.length) return '';
    return `<h3>${KINDS[k]}</h3>` + list.map(c => `<article class="lvcoz"><h4>${esc(c.title)}</h4>${c.person_id && by[c.person_id] ? `<p class="lvnick">Ensinado por ${esc(by[c.person_id].name)}</p>` : ''}${c.text ? `<p class="lvtext">${esc(c.text)}</p>` : ''}</article>`).join('');
  }).join('');
  const hoje = new Date().toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(brand.name)} · Livro da ${esc(familyName)}</title><script src="/theme.js"></script><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/livro.css"></head>
<body class="livropg">
<div class="lvbar noprint"><p><b>Livro para imprimir.</b> Confira as páginas. Para guardar em PDF, toque em <b>Imprimir</b> e escolha <b>Salvar como PDF</b>. Leve o PDF à gráfica que quiser.</p><button type="button" class="primary" id="lvPrint">Imprimir ou salvar em PDF</button> <a class="btn" href="${base}/">Voltar para a árvore</a></div>
<section class="lvcover"><img src="/brand/logo.png" alt="" class="brandlogo"><h1>${esc(familyName)}</h1><p class="lvq">${esc(brand.slogan)}</p><p>${people.length} pessoas · ${esc(hoje)}</p><p class="lvnote">As versões diferentes contadas pela família estão todas aqui, lado a lado. Das pessoas vivas aparecem só o nome e as ligações de família.</p></section>
${pages}
${coz ? `<section class="lvp"><h2>Cozinha e ditados</h2>${coz}</section>` : ''}
<script src="/livro.js"></script></body></html>`;
}

module.exports = { render };
