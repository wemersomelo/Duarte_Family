'use strict';
// Ligação entre livros: pedido, confirmação, selo na árvore e ascendência (pais e avós) do outro
// livro, respeitando o que cada ficha liberou (foto pública, ascendência pública).
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-crosslinks-'));
Object.assign(process.env, { DATA_DIR: dir, SMTP_HOST: 'test', SMTP_USER: 'site@ex.com', SMTP_PASS: 'x' });
const { app } = require('../server');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

function client() {
  const jar = {};
  const f = async (method, url, body) => {
    const headers = { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    let payload; if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(base + url, { method, headers, body: payload, redirect: 'manual' });
    for (const sc of r.headers.getSetCookie()) { const [kv, ...attrs] = sc.split(';'); const [k, v] = kv.split('='); if (v) jar[k.trim()] = v; else delete jar[k.trim()]; }
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
  return f;
}

(async () => {
  // Livro principal: Leo, com pai e mãe (ela vai ser a pessoa em comum com o outro livro).
  const leo = client();
  assert.equal((await leo('POST', '/api/setup', { name: 'Leo', email: 'leo@ex.com', password: 'senha-forte-1', terms: true, adult: true })).status, 200);
  const mae = (await leo('POST', '/api/people', { name: 'Maria Antepassada', birth: '1950', birthPlace: 'Catuji, MG' })).data;
  const avo = (await leo('POST', '/api/people', { name: 'Vó Joana', birth: '1920', birthPlace: 'Itaipé, MG', death: '2001' })).data;
  await leo('PUT', `/api/people/${mae.id}`, { motherId: avo.id });
  // a ascendência só sai do livro principal se a própria ficha liberar
  await leo('PUT', `/api/people/${mae.id}/public-settings`, { ascendPublic: true });

  // Segundo livro: família Lopes, por código.
  const anon = client();
  assert.equal((await anon('POST', '/api/livro-pedido', { name: 'Carlos', email: 'carlos@fora.com', family: 'Lopes', consent: true })).status, 200);
  const av = (await leo('GET', '/api/notifications')).data.notifications.find(n => n.bookRequest);
  const ap = await leo('POST', `/api/admin/book-requests/${av.bookRequest.id}/approve`);
  const { code, setupKey } = ap.data;
  const carlos = client();
  assert.equal((await carlos('POST', `/${code}/api/setup`, { name: 'Carlos', email: 'carlos@fora.com', password: 'senha-forte-2', terms: true, adult: true, setupKey, family: 'Família Lopes' })).status, 200);
  const filho = (await carlos('POST', `/${code}/api/people`, { name: 'Carlos Filho' })).data;

  // Carlos acha que a mãe dele é a "Maria Antepassada" do livro do Leo.
  const rq = await carlos('POST', `/${code}/api/cross-link/request`, { personId: filho.id, toBook: '', guessName: 'Maria Antepassada' });
  assert.equal(rq.status, 200, JSON.stringify(rq.data));

  // O Leo vê o pedido pendente para decidir.
  const pend = (await leo('GET', '/api/admin/cross-links')).data.pending;
  assert.equal(pend.length, 1);
  assert.equal(pend[0].fromFamily, 'Família Lopes');
  assert.equal(pend[0].guessName, 'Maria Antepassada');
  assert.ok(pend[0].title.includes('família Lopes') && !/família Família/i.test(pend[0].title), 'não repete a palavra família');

  // Antes de confirmar, a árvore do Carlos não mostra nada ligado.
  let treeCarlos = (await carlos('GET', `/${code}/api/tree`)).data;
  assert.ok(treeCarlos.crossLinks[filho.id], 'já aparece como pedido pendente');
  assert.equal(treeCarlos.crossLinks[filho.id].status, 'pending');

  // Leo recusa um pedido inventado primeiro, só para testar o caminho de recusa (usa um id fake: dá 404 e não deve quebrar nada).
  // Leo confirma de verdade: a pessoa dele é a Maria Antepassada.
  const dec = await leo('POST', `/api/admin/cross-links/${pend[0].id}/decide`, { matchPersonId: mae.id });
  assert.equal(dec.status, 200, JSON.stringify(dec.data));

  // Agora a árvore do Carlos mostra a ligação confirmada, com o nome da família e a ascendência liberada.
  treeCarlos = (await carlos('GET', `/${code}/api/tree`)).data;
  const link = treeCarlos.crossLinks[filho.id];
  assert.equal(link.status, 'confirmed');
  assert.ok(link.other.family, 'veio o nome da família do outro livro');
  assert.equal(link.other.ascendPublic, true, 'a ascendência está liberada pelo livro do Leo');

  // Carlos consegue ver a subida de pais e avós da Maria, vinda do livro do Leo.
  const asc = await carlos('GET', `/${code}/api/cross-link/${filho.id}/ascendancy`);
  assert.equal(asc.status, 200, JSON.stringify(asc.data));
  assert.equal(asc.data.ascendancy.name, 'Maria Antepassada');
  assert.equal(asc.data.ascendancy.mother.name, 'Vó Joana');
  // Termos 2.6: de pessoa viva, só o nome sai do livro; da falecida, datas e lugares também.
  assert.equal(asc.data.ascendancy.birth, '', 'data de nascimento de pessoa viva não vai para outro livro');
  assert.equal(asc.data.ascendancy.birthPlace, '', 'lugar de nascimento de pessoa viva não vai para outro livro');
  assert.equal(asc.data.ascendancy.mother.birth, '1920', 'da falecida, a data vai');
  assert.equal(asc.data.ascendancy.mother.birthPlace, 'Itaipé, MG');
  assert.ok(!JSON.stringify(link.other).includes('1950') && !JSON.stringify(link.other).includes('Catuji'), 'o resumo da ligação também não leva dados da pessoa viva');

  // ---- a família no outro livro (nomes dos parentes próximos) ----
  const L = (m, u, b) => leo(m, u, b), C = (m, u, b) => carlos(m, `/${code}${u}`, b);
  const nova = async (f, d) => { const r = await f('POST', '/api/people', d); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
  // Do lado do Leo: pai da Maria falecido, uma irmã viva, um filho vivo, um menor, um sem idade e uma que pediu para ocultar.
  const vo = await nova(L, { name: 'Vô Bento', birth: '1915', birthPlace: 'Malacacheta, MG', death: '1990' });
  await L('PUT', `/api/people/${mae.id}`, { fatherId: vo.id });
  await nova(L, { name: 'Tia Rosa', birth: '1955', birthPlace: 'Novo Cruzeiro, MG', fatherId: vo.id, motherId: avo.id });
  const filhoL = await nova(L, { name: 'Pedro Vivo', birth: '1975', birthPlace: 'Teófilo Otoni, MG', motherId: mae.id });
  const anoMenor = new Date().getFullYear() - 8;
  await nova(L, { name: 'Criança Menor', birth: String(anoMenor), fatherId: filhoL.id, minorConsent: true });
  await nova(L, { name: 'Neto Sem Idade', fatherId: filhoL.id });
  const oculta = await nova(L, { name: 'Filha Oculta', birth: '1980', motherId: mae.id });
  assert.equal((await L('PUT', `/api/people/${oculta.id}/private`, { on: true })).status, 200);

  // Os dois administradores participaram (um pediu, o outro confirmou): os nomes já estão abertos.
  const lk = (await C('GET', '/api/tree')).data.crossLinks[filho.id];
  assert.deepEqual([lk.myLevel, lk.otherLevel, lk.level], [1, 1, 1]);
  const fam = await C('GET', `/api/cross-link/${filho.id}/family`);
  assert.equal(fam.status, 200, JSON.stringify(fam.data));
  const nomes = k => fam.data[k].map(x => x.name).sort();
  assert.deepEqual(nomes('parents'), ['Vó Joana', 'Vô Bento']);
  assert.deepEqual(nomes('siblings'), ['Tia Rosa']);
  assert.deepEqual(nomes('children'), ['', 'Pedro Vivo'], 'vivo com nome; quem pediu para ocultar, sem nome');
  assert.deepEqual(nomes('grandchildren'), [''], 'o menor não aparece; sem idade conhecida, sem nome');
  assert.equal(fam.data.grandchildren[0].of, 'Pedro Vivo');
  const cru = JSON.stringify(fam.data);
  for (const s of ['Criança', 'Oculta', 'Sem Idade', '1915', '1955', '1975', 'Malacacheta', 'Novo Cruzeiro', filhoL.id]) assert.ok(!cru.includes(s), 'não pode sair do livro no nível dos nomes: ' + s);

  // Visitante sem conta e livro sem ligação não veem.
  assert.equal((await client()('GET', `/${code}/api/cross-link/${filho.id}/family`)).status, 401);

  // Datas dos falecidos só quando os DOIS abrem; dos vivos, nunca.
  const lid = lk.requestId;
  assert.equal((await C('PUT', `/api/admin/cross-links/link/${lid}/level`, { level: 2 })).status, 200);
  assert.ok(!JSON.stringify((await C('GET', `/api/cross-link/${filho.id}/family`)).data).includes('1915'), 'um lado só não abre as datas');
  assert.equal((await L('PUT', `/api/admin/cross-links/link/${lid}/level`, { level: 2 })).status, 200);
  const f2 = JSON.stringify((await C('GET', `/api/cross-link/${filho.id}/family`)).data);
  assert.ok(f2.includes('1915') && f2.includes('Malacacheta'), 'com os dois lados, as datas e lugares do falecido aparecem');
  for (const s of ['1955', '1975', 'Novo Cruzeiro', 'Teófilo', 'Criança', 'Oculta']) assert.ok(!f2.includes(s), 'dado de pessoa viva não sai: ' + s);
  assert.ok((await L('GET', '/api/notifications')).data.notifications.some(n => /mudou o que os dois livros/.test(n.text)), 'o outro administrador é avisado');

  // Fechar de um lado fecha para os dois.
  assert.equal((await L('PUT', `/api/admin/cross-links/link/${lid}/level`, { level: 0 })).status, 200);
  assert.equal((await C('GET', `/api/cross-link/${filho.id}/family`)).status, 403);
  assert.equal((await L('GET', `/api/cross-link/${mae.id}/family`)).status, 403);
  assert.equal((await L('PUT', `/api/admin/cross-links/link/${lid}/level`, { level: 9 })).status, 400);
  await L('PUT', `/api/admin/cross-links/link/${lid}/level`, { level: 1 });

  // Quem só participa do livro não muda nem desfaz.
  const tok = (await L('POST', '/api/admin/invites', { role: 'member' })).data.token, tio = client();
  assert.equal((await tio('POST', '/api/invites/' + tok, { name: 'Tio', email: 'tio@ex.com', password: 'senha-forte-3', terms: true, adult: true })).status, 200);
  assert.equal((await tio('PUT', `/api/admin/cross-links/link/${lid}/level`, { level: 2 })).status, 403);
  assert.equal((await tio('DELETE', `/api/admin/cross-links/link/${lid}`)).status, 403);
  assert.equal((await tio('GET', `/api/cross-link/${mae.id}/family`)).status, 200, 'membro vê os nomes');

  // O pedido em si não leva data nem lugar de pessoa viva (termos 2.6). Pedido de membro não abre o lado dele sozinho.
  const viva = await nova(L, { name: 'Dona Viva', birth: '1948', birthPlace: 'Poté, MG' });
  assert.equal((await tio('POST', '/api/cross-link/request', { personId: viva.id, toBook: code, guessName: 'Carlos Filho' })).status, 200);
  const p2 = (await C('GET', '/api/admin/cross-links')).data.pending;
  assert.equal(p2.length, 1);
  assert.ok(!JSON.stringify(p2).includes('1948') && !JSON.stringify(p2).includes('Poté'), 'o pedido não leva dados de pessoa viva');
  await C('POST', `/api/admin/cross-links/${p2[0].id}/decide`, { matchPersonId: filho.id });
  assert.equal((await L('GET', '/api/tree')).data.crossLinks[viva.id].level, 0, 'pedido de membro: o administrador ainda precisa abrir');
  assert.equal((await C('DELETE', `/api/admin/cross-links/link/${p2[0].hubId}`)).status, 200);

  // ---- ficha somada da pessoa em comum ----
  // Ligação nova entre dois falecidos, com dados diferentes de cada lado, histórias, uma lembrança, uma foto e um documento.
  const dl = await nova(L, { name: 'Zeca Comum', birth: '1900', death: '1980', notes: 'Tocava sanfona.' });
  const dc = await nova(C, { name: 'José Comum', nick: 'Zé da Venda', birth: '1901', birthPlace: 'Caraí, MG', death: '1980', notes: 'Tinha uma venda na praça.' });
  assert.equal((await C('POST', `/api/people/${dc.id}/notes`, { kind: 'memory', text: 'Dava bala para as crianças.' })).status, 200);
  const cp = new (require('better-sqlite3'))(path.join(dir, 'livros-codigo', code, fs.readdirSync(path.join(dir, 'livros-codigo', code)).find(f => /\.(db|sqlite)$/.test(f))));
  const up = path.join(dir, 'livros-codigo', code, 'uploads'); fs.mkdirSync(up, { recursive: true });
  await require('sharp')({ create: { width: 900, height: 600, channels: 3, background: '#a33' } }).withExif({ IFD0: { Copyright: 'SEGREDO-NA-FOTO' } }).jpeg().toFile(path.join(up, 'foto-soma.jpg'));
  for (const [id, doc] of [['foto1', 0], ['certidao1', 1]]) cp.prepare('INSERT INTO files(id,person_id,original_name,stored_name,mime,size,caption,doc,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,1,?)').run(id, dc.id, id + '.jpg', 'foto-soma.jpg', 'image/jpeg', 10, id, doc, new Date().toISOString());
  cp.prepare('UPDATE people SET photo_file_id=? WHERE id=?').run('foto1', dc.id);
  cp.close();
  assert.equal((await C('POST', '/api/cross-link/request', { personId: dc.id, toBook: '', guessName: 'Zeca Comum' })).status, 200);
  const p3 = (await L('GET', '/api/admin/cross-links')).data.pending[0];
  assert.equal((await L('POST', `/api/admin/cross-links/${p3.id}/decide`, { matchPersonId: dl.id })).status, 200);
  const doLeo = async () => (await L('GET', '/api/tree')).data.crossLinks[dl.id];
  let s = await doLeo();
  assert.deepEqual([s.other.birth, s.other.birthPlace, s.other.nick], ['1901', 'Caraí, MG', 'Zé da Venda'], 'datas, lugares e apelido do falecido se somam logo');
  assert.ok(!s.other.soma && !JSON.stringify(s).includes('venda na praça'), 'histórias ainda não');
  assert.ok(!s.other.foto, 'nem a foto de perfil');
  const foto = `/api/cross-link/${dl.id}/photo/`;
  assert.equal((await L('GET', foto + 'foto1')).status, 404, 'foto fechada antes de os dois ligarem');
  assert.equal((await L('PUT', `/api/admin/cross-links/link/${s.requestId}/ficha`, { on: true })).status, 200);
  assert.ok(!(await doLeo()).other.soma, 'um lado só não soma as histórias');
  assert.equal((await tio('PUT', `/api/admin/cross-links/link/${s.requestId}/ficha`, { on: true })).status, 403);
  assert.equal((await C('PUT', `/api/admin/cross-links/link/${s.requestId}/ficha`, { on: true })).status, 200);
  s = await doLeo();
  assert.equal(s.other.soma.notes, 'Tinha uma venda na praça.');
  assert.equal(s.other.foto, 'foto1', 'a foto de perfil vai junto com as histórias e fotos');
  assert.deepEqual(s.other.soma.memories, ['Dava bala para as crianças.']);
  assert.deepEqual(s.other.soma.photos.map(f => f.id), ['foto1'], 'o documento não vai');
  assert.ok(!/carlos/i.test(JSON.stringify(s.other.soma)), 'sem o nome de quem escreveu');
  assert.equal((await L('GET', foto + 'foto1')).status, 200);
  assert.ok(!String((await L('GET', foto + 'foto1')).data).includes('SEGREDO'), 'a foto vai sem os dados escondidos');
  assert.equal((await L('GET', foto + 'certidao1')).status, 404, 'documento nunca');
  assert.equal((await client()('GET', foto + 'foto1')).status, 401, 'sem conta não vê');
  assert.equal((await client()('GET', `/${code}/api/_internal/person/${dc.id}/photo/foto1`)).status, 403, 'a rota interna não abre de fora');
  assert.equal((await C('GET', '/api/tree')).data.crossLinks[dc.id].other.soma.notes, 'Tocava sanfona.', 'soma nos dois livros');
  assert.ok(!(await L('GET', '/api/tree')).data.notes.some(n => /bala para as crianças/.test(n.text)), 'nada é copiado para o banco');
  // Pessoa viva: nada se soma, mesmo com tudo ligado.
  await C('PUT', `/api/people/${dc.id}`, { birth: '1960', death: '', deathPlace: '' });
  s = await doLeo();
  assert.ok(!s.other.soma && !s.other.nick && !s.other.birth && !s.other.foto, 'de pessoa viva só vai o nome');
  assert.equal((await L('GET', foto + 'foto1')).status, 404);
  await C('PUT', `/api/people/${dc.id}`, { birth: '1901', death: '1980' });
  await L('PUT', `/api/admin/cross-links/link/${s.requestId}/ficha`, { on: false });
  assert.ok(!(await doLeo()).other.soma, 'desligou de um lado, para nos dois');

  // ---- cônjuge que tem o livro da própria família: ver os pais e irmãos dele, sem mudar nada ----
  const eu = await nova(L, { name: 'Léo Casado', birth: '1980' }), conj = await nova(L, { name: 'João Cônjuge', birth: '1982', spouseId: eu.id });
  const jpai = await nova(C, { name: 'Pai do João', sex: 'm', birth: '1950' }), jmae = await nova(C, { name: 'Mãe do João', sex: 'f', birth: '1955', death: '2010' });
  const joao = await nova(C, { name: 'João de Lá', birth: '1982', fatherId: jpai.id, motherId: jmae.id });
  await nova(C, { name: 'Irmã do João', sex: 'f', birth: '1985', fatherId: jpai.id, motherId: jmae.id });
  await nova(C, { name: 'Irmão Sem Ano', sex: 'm', fatherId: jpai.id, motherId: jmae.id });
  await C('POST', '/api/cross-link/request', { personId: joao.id, toBook: '', guessName: 'João Cônjuge' });
  const p4 = (await L('GET', '/api/admin/cross-links')).data.pending[0];
  await L('POST', `/api/admin/cross-links/${p4.id}/decide`, { matchPersonId: conj.id });
  const antes = (await L('GET', '/api/tree')).data.people.length, fj = (await L('GET', `/api/cross-link/${conj.id}/family`)).data;
  assert.deepEqual(fj.parents.map(x => x.name).sort(), ['Mãe do João', 'Pai do João'], 'os pais do cônjuge');
  assert.deepEqual(fj.siblings.map(x => x.name).sort(), ['', 'Irmã do João'], 'os irmãos; quem pode ser menor vai sem nome');
  assert.ok(!/1950|1955|1985|2010/.test(JSON.stringify(fj)), 'só o básico, sem datas');
  assert.equal((await L('GET', '/api/tree')).data.people.length, antes, 'só para ver: ninguém entra na árvore');
  // Juntar fichas repetidas não perde a ligação, de nenhum dos lados.
  const c2 = await nova(L, { name: 'João Repetido', birth: '1982' }), j2 = await nova(C, { name: 'João Repetido Lá', birth: '1982' });
  assert.equal((await L('POST', '/api/admin/merge', { keep: c2.id, remove: conj.id })).status, 200);
  assert.equal((await L('GET', `/api/cross-link/${c2.id}/family`)).data.parents.length, 2, 'a ligação passa para a ficha que ficou');
  assert.equal((await C('POST', '/api/admin/merge', { keep: j2.id, remove: joao.id })).status, 200);
  assert.equal((await L('GET', `/api/cross-link/${c2.id}/family`)).data.parents.length, 2, 'também quando a junção é no outro livro');
  // Junção feita antes deste conserto: a ligação ficou na ficha apagada, e volta no primeiro acesso depois de o livro abrir.
  const hub = new (require('better-sqlite3'))(path.join(dir, fs.readdirSync(dir).find(f => /\.(db|sqlite)$/.test(f))));
  assert.equal(hub.prepare('UPDATE cross_links SET from_person=? WHERE from_person=?').run(joao.id, j2.id).changes, 1); hub.close();
  assert.equal((await L('GET', `/api/cross-link/${c2.id}/family`)).status, 404);
  app.locals.books.stop(code);
  assert.ok((await C('GET', '/api/tree')).data.crossLinks[j2.id], 'o livro conserta a ligação antiga');
  assert.equal((await L('GET', `/api/cross-link/${c2.id}/family`)).data.parents.length, 2);

  // ---- uma autorização só: o pedido do administrador e o sim de lá juntam tudo ----
  const TUDO = { nomes: true, datas: true, historias: true, repetidos: true };
  const ligar = async (daC, daL, opcoes, tudo = true) => {
    assert.equal((await C('POST', '/api/cross-link/request', { personId: daC, toBook: '', guessName: 'x', tudo })).status, 200);
    const p = (await L('GET', '/api/admin/cross-links')).data.pending[0], r = await L('POST', `/api/admin/cross-links/${p.id}/decide`, { matchPersonId: daL, opcoes });
    assert.equal(r.status, 200, JSON.stringify(r.data)); return { id: p.hubId, juntos: r.data.juntos };
  };
  const doisLados = async (nome, x, y) => {
    const f = [];
    for (const [c, d] of [[L, x], [C, y]]) { const av = await nova(c, { name: 'Avó ' + nome, death: '1900', ...d }), pai = await nova(c, { name: 'Pai ' + nome, death: '1930', motherId: av.id }); f.push({ av: av.id, pai: pai.id, eu: (await nova(c, { name: nome, death: '1970', notes: 'História de ' + (c === L ? 'cá' : 'lá'), fatherId: pai.id })).id }); }
    return f;
  };
  const cl = async (c, id) => (await c('GET', '/api/tree')).data.crossLinks[id];
  const [u1, u2] = await doisLados('Umbelina Só', { birthPlace: 'Poté, MG' }, { birth: '1840' });
  const g1 = await ligar(u2.eu, u1.eu, TUDO);
  assert.equal(g1.juntos, 2, 'o pai e a avó repetidos entram sem outro pedido');
  let k = await cl(L, u1.eu);
  assert.deepEqual([k.level, k.myFicha, k.otherFicha, k.junto], [2, true, true, true]);
  assert.equal(k.other.soma.notes, 'História de lá'); assert.equal((await cl(C, u2.eu)).other.soma.notes, 'História de cá');
  assert.equal((await cl(L, u1.av)).other.birth, '1840'); assert.equal((await cl(C, u2.av)).other.birthPlace, 'Poté, MG', 'soma nos dois livros');
  for (const c of [L, C]) assert.ok((await c('GET', '/api/notifications')).data.notifications.some(n => /2 pessoas que estão nos dois livros/.test(n.text)), 'os dois administradores são avisados');
  // Desfazer um repetido: não volta sozinho.
  assert.equal((await L('DELETE', `/api/admin/cross-links/link/${(await cl(L, u1.av)).requestId}`)).status, 200);
  assert.equal((await L('GET', '/api/admin/cross-links/repetidos')).data.juntos, 0); await C('GET', '/api/admin/cross-links/repetidos');
  assert.ok(!(await cl(L, u1.av)), 'quem não é a mesma pessoa não volta');
  // Parente cadastrado depois entra também.
  await nova(L, { name: 'Tio Novo', death: '1950', fatherId: '', motherId: u1.av }); await nova(C, { name: 'Tio Novo', death: '1950', motherId: u2.av });
  const ir1 = await nova(L, { name: 'Irmão Novo', death: '1960', fatherId: u1.pai }); await nova(C, { name: 'Irmão Novo', birth: '1899', death: '1960', fatherId: u2.pai });
  assert.equal((await L('GET', '/api/admin/cross-links/repetidos')).data.juntos >= 1, true);
  assert.equal((await cl(L, ir1.id)).other.birth, '1899');
  // Quem recebe escolhe: só o que marcou passa, para os dois lados.
  const [v1, v2] = await doisLados('Vitalina Pouco', {}, {});
  const g2 = await ligar(v2.eu, v1.eu, { ...TUDO, datas: false, historias: false, repetidos: false });
  k = await cl(L, v1.eu);
  assert.deepEqual([g2.juntos, k.level, k.myFicha, k.junto, !!k.other.soma], [0, 1, false, false, false]);
  assert.ok(!(await cl(C, v2.eu)).other.soma && !(await cl(L, v1.pai)));
  assert.equal((await tio('POST', `/api/admin/cross-links/link/${g2.id}/juntar`, { opcoes: TUDO })).status, 403);
  assert.equal((await L('POST', `/api/admin/cross-links/link/${g2.id}/juntar`, { opcoes: TUDO })).data.juntos, 2, 'mudou de ideia depois');
  // Nada marcado: só a pessoa em comum. E os repetidos dependem dos nomes.
  const [w1, w2] = await doisLados('Zulmira Nada', {}, {});
  const g3 = await ligar(w2.eu, w1.eu, { repetidos: true, datas: true });
  assert.deepEqual([g3.juntos, (await cl(L, w1.eu)).level, (await cl(L, w1.eu)).junto], [0, 0, false]);
  // Pedido de quem não é administrador, mesmo dizendo "tudo", não abre o livro dele.
  const [m1, m2] = await doisLados('Membro Pediu', {}, {});
  assert.equal((await tio('POST', '/api/cross-link/request', { personId: m1.eu, toBook: code, guessName: 'x', tudo: true })).status, 200);
  const pm = (await C('GET', '/api/admin/cross-links')).data.pending[0];
  assert.equal((await C('POST', `/api/admin/cross-links/${pm.id}/decide`, { matchPersonId: m2.eu, opcoes: TUDO })).data.juntos, 0);
  assert.deepEqual([(await cl(L, m1.eu)).level, !!(await cl(C, m2.eu)).other.soma], [0, false], 'falta o sim do administrador daqui');

  // ---- pessoa viva: só ela mesma deixa somar as datas dela ----
  const vc = await nova(C, { name: 'Vivo Comum', nick: 'Vivinho', birth: '1970', birthPlace: 'Ladainha, MG', notes: 'segredo do vivo' }), vl = await nova(L, { name: 'Vivo Comum' });
  const tk = (await C('POST', '/api/admin/invites', { role: 'viewer' })).data.token, vivo = client();
  assert.equal((await vivo('POST', `/${code}/api/invites/${tk}`, { name: 'Vivo', email: 'vivo@ex.com', password: 'senha-forte-4', terms: true, adult: true })).status, 200);
  assert.equal((await vivo('PUT', `/${code}/api/me/soma`, { on: true })).status, 400, 'sem ficha própria não autoriza nada');
  assert.equal((await vivo('PUT', `/${code}/api/me/person`, { personId: vc.id })).status, 200);
  await ligar(vc.id, vl.id, TUDO);
  assert.ok((await vivo('GET', `/${code}/api/notifications`)).data.notifications.some(n => /autorize na sua ficha/.test(n.text)), 'a pessoa é avisada');
  const vv = async () => (await cl(L, vl.id)).other;
  assert.ok(!(await vv()).birth && !(await vv()).nick, 'antes do sim dela, só o nome');
  await C('PUT', '/api/me/soma', { on: true }); assert.ok(!(await vv()).birth, 'o administrador não autoriza por ela');
  assert.equal((await vivo('PUT', `/${code}/api/me/soma`, { on: true })).status, 200);
  assert.deepEqual([(await vv()).birth, (await vv()).birthPlace, (await vv()).nick], ['1970', 'Ladainha, MG', 'Vivinho']);
  assert.ok(!JSON.stringify(await vv()).includes('segredo'), 'histórias de vivo não vão');
  // A foto de perfil do vivo tem o próprio sim: quem autorizou só as datas não mostra a foto.
  const cv = new (require('better-sqlite3'))(path.join(dir, 'livros-codigo', code, fs.readdirSync(path.join(dir, 'livros-codigo', code)).find(f => /\.(db|sqlite)$/.test(f))));
  for (const i of ['perfilVivo', 'outraVivo']) cv.prepare('INSERT INTO files(id,person_id,original_name,stored_name,mime,size,caption,doc,created_by,created_at) VALUES(?,?,?,?,?,?,?,0,1,?)').run(i, vc.id, i + '.jpg', 'foto-soma.jpg', 'image/jpeg', 10, i, new Date().toISOString());
  cv.prepare('UPDATE people SET photo_file_id=? WHERE id=?').run('perfilVivo', vc.id); cv.close();
  const fv = async f => (await L('GET', `/api/cross-link/${vl.id}/photo/${f}`)).status;
  assert.deepEqual([(await vv()).foto, await fv('perfilVivo')], [undefined, 404], 'sim só às datas não abre a foto');
  await vivo('PUT', `/${code}/api/me/soma`, { on: true, foto: true });
  assert.deepEqual([(await vv()).foto, await fv('perfilVivo'), await fv('outraVivo')], ['perfilVivo', 200, 404], 'só a foto de perfil, com o sim dela');
  assert.equal((await vivo('GET', `/${code}/api/tree`)).data.me.somaFoto, true);
  await vivo('PUT', `/${code}/api/me/soma`, { on: false }); assert.deepEqual([(await vv()).foto, await fv('perfilVivo')], [undefined, 404]);
  await vivo('PUT', `/${code}/api/me/soma`, { on: true, foto: true });
  await vivo('PUT', `/${code}/api/people/${vc.id}/private`, { on: true }); assert.ok(!(await vv()).birth, 'ocultar vale mais');
  await vivo('PUT', `/${code}/api/people/${vc.id}/private`, { on: false }); assert.ok((await vv()).birth);
  await vivo('PUT', `/${code}/api/me/soma`, { on: false }); assert.ok(!(await vv()).birth, 'voltou atrás');
  await vivo('PUT', `/${code}/api/me/soma`, { on: true }); await vivo('PUT', `/${code}/api/me/person`, { personId: '' });
  assert.ok(!(await vv()).birth && !(await vv()).foto && await fv('perfilVivo') === 404, '"não sou eu" tira a autorização');

  // ---- linhagem do cônjuge: pais, avós, bisavós e para trás ----
  let cima = '', nomesL = ['Trisavô Lopes', 'Bisavó Oculta', 'Avô Lopes', 'Pai Lopes'];
  for (const [i, n] of nomesL.entries()) { const p = await nova(C, { name: n, sex: 'm', birth: n === 'Bisavó Oculta' ? '1945' : String(1850 + i * 30), ...(n === 'Bisavó Oculta' ? {} : { death: String(1910 + i * 30) }), fatherId: cima }); if (n === 'Bisavó Oculta') await C('PUT', `/api/people/${p.id}/private`, { on: true }); cima = p.id; }
  const jl = await nova(C, { name: 'Cônjuge Lá', birth: '1965', fatherId: cima }), jc = await nova(L, { name: 'Cônjuge Cá', birth: '1965' });
  const g4 = await ligar(jl.id, jc.id, { nomes: true }), ff = async () => (await tio('GET', `/api/cross-link/${jc.id}/family`)).data;
  assert.equal((await ff()).parents[0].father.father.father.name, 'Trisavô Lopes', 'a linhagem inteira passa junto com os nomes');
  assert.ok(!/"(birth|death)"/.test(JSON.stringify(await ff())), 'sem as datas autorizadas, só os nomes');
  await L('POST', `/api/admin/cross-links/link/${g4.id}/juntar`, { opcoes: TUDO });
  const lp = (await ff()).parents[0];
  assert.deepEqual([lp.name, lp.father.name, lp.father.father.name, lp.father.father.father.name], ['Pai Lopes', 'Avô Lopes', '', 'Trisavô Lopes'], 'a linhagem inteira; quem pediu para ocultar vai sem nome');
  assert.deepEqual([lp.birth, lp.father.death, lp.father.father.birth, lp.father.father.father.birth], ['1940', '1970', undefined, '1850'], 'datas só dos falecidos');
  assert.ok(!JSON.stringify(lp).includes(cima), 'sem o código da ficha');
  // A ficha de cada antepassado: do falecido, tudo menos documentos; do vivo, só o que ele mesmo autorizou.
  const tri = lp.father.father.father, ant = (c, x = tio) => x('GET', `/api/cross-link/${jc.id}/antepassado/${c}`), idDe = async n => (await C('GET', '/api/tree')).data.people.find(p => p.name === n);
  const triC = await idDe('Trisavô Lopes'); assert.ok(tri);
  await C('PUT', `/api/people/${triC.id}`, { birthPlace: 'Braga', nick: 'Zuza', notes: 'Veio de navio.', origin: 'portuguesa' });
  await C('POST', `/api/people/${triC.id}/notes`, { kind: 'memory', text: 'Fazia balaio.' });
  const cq = new (require('better-sqlite3'))(path.join(dir, 'livros-codigo', code, fs.readdirSync(path.join(dir, 'livros-codigo', code)).find(f => /\.(db|sqlite)$/.test(f))));
  for (const [i, doc] of [['fotoTri', 0], ['docTri', 1]]) cq.prepare('INSERT INTO files(id,person_id,original_name,stored_name,mime,size,caption,doc,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,1,?)').run(i, triC.id, i + '.jpg', 'foto-soma.jpg', 'image/jpeg', 10, i, doc, new Date().toISOString());
  const at = (await ant('ffff')).data;
  assert.deepEqual([at.birthPlace, at.nick, at.origin, at.soma.notes, at.soma.memories[0], at.soma.photos.map(f => f.id)], ['Braga', 'Zuza', 'portuguesa', 'Veio de navio.', 'Fazia balaio.', ['fotoTri']]);
  assert.ok(!JSON.stringify(at).includes(triC.id));
  assert.deepEqual([(await ant('ffff/photo/fotoTri')).status, (await ant('ffff/photo/docTri')).status, (await ant('fff/photo/fotoTri')).status], [200, 404, 404], 'documento nunca');
  assert.deepEqual([(await ant('ffff', client())).status, (await ant('fm')).status, (await ant('x')).status], [401, 404, 404]);
  assert.deepEqual((await ant('fff')).data, { living: true, name: '' }, 'vivo que pediu para ocultar');
  await C('PUT', `/api/people/${cima}`, { birth: '1945', death: '', birthPlace: 'Araçuaí', notes: 'segredo do pai' });
  assert.deepEqual([(await ant('f')).data, (await ff()).parents[0].birth], [{ living: true, name: 'Pai Lopes' }, undefined], 'antepassado vivo: só o nome');
  await vivo('PUT', `/${code}/api/me/person`, { personId: cima }); await vivo('PUT', `/${code}/api/me/soma`, { on: true });
  assert.deepEqual([(await ant('f')).data.birthPlace, (await ff()).parents[0].birth, JSON.stringify((await ant('f')).data).includes('segredo')], ['Araçuaí', '1945', false], 'ele mesmo autorizou as datas');
  await L('PUT', `/api/admin/cross-links/link/${g4.id}/ficha`, { on: false }); assert.ok(!(await ant('ffff')).data.soma && (await ant('ffff/photo/fotoTri')).status === 404, 'sem as histórias, só as datas');
  cq.close();
  // Antepassado sem data nenhuma: pela conta das gerações, o pai de quem nasceu em 1850 já faleceu; a mãe de quem nasceu em 1965, não se sabe.
  await L('PUT', `/api/admin/cross-links/link/${g4.id}/ficha`, { on: true });
  const semData = await nova(C, { name: 'Tetravô Sem Data', sex: 'm', birthPlace: 'Minho', notes: 'Era ferreiro.' }), maeSemData = await nova(C, { name: 'Mãe Sem Data', sex: 'f', birthPlace: 'Ubá', notes: 'segredo da mãe' });
  await C('PUT', `/api/people/${triC.id}`, { fatherId: semData.id }); await C('PUT', `/api/people/${jl.id}`, { motherId: maeSemData.id });
  assert.equal((await ff()).parents[0].father.father.father.father.birthPlace, 'Minho');
  assert.deepEqual([(await ant('fffff')).data.birthPlace, (await ant('fffff')).data.soma.notes, (await ant('fffff')).data.living], ['Minho', 'Era ferreiro.', undefined], 'antigo sem data: falecido pela conta das gerações');
  assert.deepEqual([(await ant('m')).data, (await ff()).parents[1].birthPlace], [{ living: true, name: 'Mãe Sem Data' }, undefined], 'na dúvida, conta como viva: só o nome');
  await L('PUT', `/api/admin/cross-links/link/${g4.id}/level`, { level: 1 }); assert.ok(!(await ant('ffff')).data.birth); assert.ok(!(await ff()).parents[0].father.death, 'fechou as datas');
  await L('PUT', `/api/admin/cross-links/link/${g4.id}/level`, { level: 0 }); assert.equal((await ant('f')).status, 404); assert.equal((await ff()).parents, undefined, 'sem os nomes, sem linhagem');

  // ---- parentes repetidos nos dois livros ----
  const gl = await nova(L, { name: 'Ana Dias', death: '1930', birthPlace: 'Minas Novas, MG' }), pl = await nova(L, { name: 'João Dias', birth: '1870', death: '1940', motherId: gl.id });
  const gc = await nova(C, { name: 'Ana Dias', birth: '1850', death: '1930' }), pc = await nova(C, { name: 'Joao  DIAS', death: '1940', deathPlace: 'Caraí, MG', motherId: gc.id });
  await nova(C, { name: 'Ana Dias', birth: '1899', death: '1950' }); // homônima, fora do lugar: nunca é sugerida
  await L('PUT', `/api/people/${dl.id}`, { fatherId: pl.id }); await C('PUT', `/api/people/${dc.id}`, { fatherId: pc.id });
  for (const n of ['Rita Dias', 'Bento Dias', 'Bento Dias']) { await nova(L, { name: n, death: '1960', fatherId: pl.id }); await nova(C, { name: n, death: n === 'Rita Dias' ? '' : '1960', fatherId: pc.id }); }
  const rep = async c => (await c('GET', '/api/admin/cross-links/repetidos')).data.pairs;
  await L('PUT', `/api/admin/cross-links/link/${s.requestId}/level`, { level: 0 });
  assert.equal((await rep(L)).filter(x => x.linkId === s.requestId).length, 0, 'com os nomes fechados, nada é sugerido');
  await L('PUT', `/api/admin/cross-links/link/${s.requestId}/level`, { level: 1 });
  let pr = (await rep(L)).filter(x => x.linkId === s.requestId);
  assert.deepEqual(pr.map(x => x.personId).sort(), [pl.id, gl.id].sort(), 'mesmo nome e mesmo lugar; irmãos homônimos e vivos ficam de fora: ' + JSON.stringify(pr));
  assert.ok(!JSON.stringify(pr).includes(pc.id), 'o código da ficha de lá não chega à tela');
  assert.ok(!JSON.stringify((await L('GET', `/api/cross-link/${dl.id}/family?ids=1`)).data).includes(pc.id));
  assert.equal((await tio('GET', '/api/admin/cross-links/repetidos')).status, 403);
  assert.equal((await tio('POST', '/api/admin/cross-links/repetidos', { linkId: s.requestId, personIds: [pl.id] })).status, 403);
  assert.equal((await L('POST', '/api/admin/cross-links/repetidos', { linkId: s.requestId, personIds: ['qualquer'] })).status, 400);
  assert.equal((await L('POST', '/api/admin/cross-links/repetidos', { linkId: s.requestId, personIds: [pl.id, gl.id] })).status, 200);
  const linkDe = async (c, id) => (await c('GET', '/api/tree')).data.crossLinks[id];
  assert.equal((await linkDe(L, pl.id)).status, 'pending'); assert.ok(!(await linkDe(L, pl.id)).other.deathPlace, 'antes de confirmar nada se soma');
  assert.equal((await rep(L)).filter(x => x.linkId === s.requestId).length, 0, 'já pedidos não se repetem');
  const pp = (await C('GET', '/api/admin/cross-links')).data.pairs;
  assert.equal(pp.length, 1); assert.equal(pp[0].pairs.length, 2);
  const doPai = pp[0].pairs.find(x => /Jo[aã]o/.test(x.otherName));
  assert.equal((await C('POST', `/api/admin/cross-links/repetidos/${pp[0].id}/decide`, { accept: [doPai.hubId] })).data.confirmed, 1);
  assert.equal((await linkDe(L, pl.id)).other.deathPlace, 'Caraí, MG', 'a ficha daqui ganha o lugar de lá');
  assert.equal((await linkDe(C, pc.id)).other.birth, '1870', 'e a de lá ganha o nascimento daqui');
  assert.ok(!(await linkDe(L, gl.id)), 'a não marcada fica recusada');
  assert.equal((await rep(L)).filter(x => x.personId === gl.id).length, 0, 'e não volta a ser sugerida');
  // Os parentes seguem as escolhas da ligação principal, e se desfazem com ela.
  await L('PUT', `/api/admin/cross-links/link/${s.requestId}/ficha`, { on: true });
  assert.ok((await linkDe(L, pl.id)).other.soma && (await linkDe(C, pc.id)).other.soma, 'ligar a soma vale para os parentes também');
  await L('PUT', `/api/admin/cross-links/link/${s.requestId}/level`, { level: 0 });
  assert.equal((await linkDe(L, pl.id)).myLevel, 0);
  await L('DELETE', `/api/admin/cross-links/link/${s.requestId}`);
  assert.ok(!(await linkDe(L, pl.id)) && !(await linkDe(C, pc.id)) && !(await doLeo()), 'desfez a principal, desfez os parentes');

  // Desfazer: some dos dois livros, e nada é apagado.
  assert.equal((await C('DELETE', `/api/admin/cross-links/link/${lid}`)).status, 200);
  assert.ok(!(await L('GET', '/api/tree')).data.crossLinks[mae.id] && !(await C('GET', '/api/tree')).data.crossLinks[filho.id], 'o selo some dos dois lados');
  assert.equal((await C('GET', `/api/cross-link/${filho.id}/family`)).status, 404);
  assert.ok((await L('GET', '/api/tree')).data.people.some(p => p.id === mae.id), 'a ficha continua');
  assert.equal((await C('DELETE', `/api/admin/cross-links/link/${lid}`)).status, 404);

  // Pessoa sem nenhuma ligação confirmada: a rota não acha nada (nem para o administrador).
  const outro = (await carlos('POST', `/${code}/api/people`, { name: 'Prima Sem Parentesco' })).data;
  const neg = await carlos('GET', `/${code}/api/cross-link/${outro.id}/ascendancy`);
  assert.equal(neg.status, 404, 'quem não tem ligação confirmada não acha nada');

  // Foto: sem autorização, a rota pública de foto não entrega nada.
  const noPhoto = await leo('GET', `/api/files/public/${mae.id}`);
  assert.equal(noPhoto.status, 404, 'sem foto pública marcada, nada é servido');

  console.log('OK: ligação entre livros (pedido, confirmação, selo, ascendência, nomes da família, níveis e desfazer)');
  server.close(); fs.rmSync(dir, { recursive: true, force: true });
  try { for (const b of app.locals.books.list()) app.locals.books.stop(b.code); } catch {}
  process.exit(0);
})().catch(e => { console.error('FALHOU:', e.stack); try { for (const b of app.locals.books.list()) app.locals.books.stop(b.code); } catch {} process.exit(1); });
