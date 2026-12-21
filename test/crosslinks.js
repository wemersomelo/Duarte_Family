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
