'use strict';
// Ideias novas para a família: versões da família, vários apelidos, pergunta da semana,
// "Quem é esse na foto?", cozinha e ditados, mapa dos lugares e livro para imprimir com QR de voz.
// Roda num diretório temporário: `npm test`. A busca de lugares do mapa fica desligada (sem internet).
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-familia-'));
Object.assign(process.env, { DATA_DIR: dir, GEOCODER: 'off', SMTP_HOST: 'test', SMTP_USER: 'site@ex.com', SMTP_PASS: 'x' });
const { app, db } = require('../server');
const mapaLib = require('../src/mapa');

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(200, 1)]);

function client() {
  let cookie = '';
  const fn = async (method, url, body) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    let payload = body;
    if (body !== undefined && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(base + url, { method, headers, body: payload, redirect: 'manual' });
    const sc = r.headers.get('set-cookie'); if (sc && /^(sid|fam)=/.test(sc)) cookie = sc.split(';')[0];
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };
  fn.cookie = () => cookie; fn.set = c => { cookie = c; };
  return fn;
}
const foto = (name = 'foto.png', extra = {}) => { const f = new FormData(); f.append('files', new Blob([png], { type: 'image/png' }), name); for (const [k, v] of Object.entries(extra)) f.append(k, v); return f; };

(async () => {
  const admin = client(), tia = client(), leitor = client(), guest = client();
  assert.equal((await admin('POST', '/api/setup', { name: 'Leo', email: 'leo@ex.com', password: 'senha-forte-1', terms: true, adult: true })).status, 200);
  const join = async (c, role, name, email) => {
    const inv = (await admin('POST', '/api/admin/invites', { role })).data.token;
    assert.equal((await c('POST', '/api/invites/' + inv, { name, email, password: 'senha-forte-2', terms: true, adult: true })).status, 200);
  };
  await join(tia, 'member', 'Tia Dilma', 'tia@ex.com');
  await join(leitor, 'viewer', 'Primo Leitor', 'leitor@ex.com');

  // Família: Clemente (falecido, sem pais registrados) -> Sebastião -> Leo; Dilma é irmã de Sebastião.
  const add = async body => (await admin('POST', '/api/people', body)).data.id;
  const clemente = await add({ name: 'Clemente Duarte', nick: 'Seu Clemente', birth: '1890', birthPlace: 'Catuji, MG', death: '1960', deathPlace: 'Itaipé, MG' });
  const sebastiao = await add({ name: 'Sebastião Duarte', fatherId: clemente, birth: '1930', birthPlace: 'Itaipé, MG', death: '2000' });
  const dilma = await add({ name: 'Dilma Duarte', fatherId: clemente, birth: '1940' });
  const leo = await add({ name: 'Leo Duarte', fatherId: sebastiao, birth: '1985', birthPlace: 'Copenhague' });
  assert.equal((await admin('PUT', '/api/me/person', { personId: leo })).status, 200);
  assert.equal((await tia('PUT', '/api/me/person', { personId: dilma })).status, 200);

  // ---------- vários apelidos ----------
  assert.equal((await admin('PUT', '/api/people/' + clemente, { nicks: 'Gabiru; Fi de Zé da Venda\n\n' })).status, 200);
  let tree = (await tia('GET', '/api/tree')).data;
  assert.equal(tree.people.find(p => p.id === clemente).nicks, 'Gabiru\nFi de Zé da Venda', 'um apelido por linha, sem linhas vazias');
  const Som = require('../public/som');
  // a busca faz um item por apelido (como no app.js): "Gabiru" acha o Clemente
  const lista = tree.people.flatMap(p => [p.nick, ...String(p.nicks || '').split('\n')].filter(Boolean).map(nick => ({ ...p, nick })));
  assert.equal(Som.ordenar('Gabiru', lista)[0].p.id, clemente, 'busca por outro apelido');
  const vis = (await guest('GET', '/api/tree')).status; assert.equal(vis, 401, 'sem link da família, nada');

  // ---------- versões da família ----------
  const v1 = await tia('POST', `/api/people/${clemente}/versions`, { field: 'birth_place', value: 'Itaipé, MG', teller: 'Sebastião' });
  assert.equal(v1.status, 200, JSON.stringify(v1.data));
  assert.equal((await tia('POST', `/api/people/${clemente}/versions`, { field: 'inventado', value: 'x' })).status, 400);
  assert.equal((await tia('POST', `/api/people/${clemente}/versions`, { field: 'birth', value: '' })).status, 400);
  assert.equal((await leitor('POST', `/api/people/${clemente}/versions`, { field: 'birth', value: '1891' })).status, 403, 'leitor não acrescenta versão');
  const v2 = (await tia('POST', `/api/people/${clemente}/versions`, { field: 'father', value: 'João da Venda' })).data.id;
  tree = (await leitor('GET', '/api/tree')).data;
  const vs = tree.versions.filter(v => v.personId === clemente);
  assert.deepEqual(vs.map(v => [v.field, v.value, v.teller]), [['birth_place', 'Itaipé, MG', 'Sebastião'], ['father', 'João da Venda', 'Tia Dilma']], 'quem contou: o informado ou o nome da conta');
  // Usar a outra versão: a que estava na ficha não some, vira versão.
  assert.equal((await leitor('POST', `/api/versions/${v1.data.id}/use`)).status, 403, 'leitor não escolhe');
  assert.equal((await tia('POST', `/api/versions/${v2}/use`)).status, 403, 'pai em texto: só o administrador liga (teste mais abaixo)');
  assert.equal((await admin('POST', `/api/versions/${v1.data.id}/use`)).status, 200);
  const cl = db.prepare('SELECT * FROM people WHERE id=?').get(clemente);
  assert.equal(cl.birth_place, 'Itaipé, MG');
  assert.match(cl.sources, /• Local de nascimento: Sebastião/, 'fonte de quem contou');
  const old = db.prepare("SELECT * FROM versions WHERE person_id=? AND field='birth_place'").get(clemente);
  assert.equal(old.value, 'Catuji, MG', 'a versão de antes continua guardada');
  assert.equal(old.teller, 'o que estava na ficha');
  // Remover: só quem escreveu ou o administrador (e fica a cópia no histórico).
  assert.equal((await leitor('DELETE', '/api/versions/' + v2)).status, 403);
  assert.equal((await tia('DELETE', '/api/versions/' + v2)).status, 200);
  assert.ok(db.prepare("SELECT 1 FROM activity WHERE action='removeu versão' AND detail LIKE '%João da Venda%'").get(), 'cópia no histórico');
  // Visitante do link da família: versões só de quem já faleceu.
  await tia('POST', `/api/people/${leo}/versions`, { field: 'birth', value: '1986' });
  const tok = (await admin('POST', '/api/admin/family-link')).data.token;
  await guest('GET', '/familia/' + tok);
  const gt = (await guest('GET', '/api/tree')).data;
  assert.ok(gt.versions.some(v => v.personId === clemente) && !gt.versions.some(v => v.personId === leo), 'visitante: só dos falecidos');
  assert.ok(gt.versions.every(v => v.createdBy === null), 'visitante não vê quem escreveu');
  const gl = gt.people.find(p => p.id === leo); assert.ok(gl.living && !gl.birth && 'nicks' in gl, 'vivo: só nome, apelidos e ligações');
  // Versão de quem pediu para ocultar os dados: os outros não veem.
  const oculto = await add({ name: 'Prima Oculta', birth: '1980' });
  await admin('POST', `/api/people/${oculto}/versions`, { field: 'birth', value: '1981' });
  db.prepare('UPDATE people SET private=1 WHERE id=?').run(oculto);
  assert.ok(!(await tia('GET', '/api/tree')).data.versions.some(v => v.personId === oculto), 'dados ocultos: versões também');
  assert.equal((await tia('POST', `/api/people/${oculto}/versions`, { field: 'birth', value: '1982' })).status, 403);

  // ---------- pergunta da semana ----------
  // Semana dos pais. Cada um só recebe pergunta sobre os próprios antepassados (escolha do Leo).
  process.env.PERGUNTA_TIPO = 'pais';
  const estranha = await add({ name: 'Bisa de Outro Ramo', birth: '1850', death: '1920' }); // mais antiga, mas não é antepassada da tia
  const pg = (await tia('GET', '/api/pergunta')).data.pergunta;
  assert.equal(pg.personId, clemente, 'o antepassado falecido mais antigo sem pai ou mãe');
  assert.notEqual(pg.personId, estranha, 'não pergunta de quem não é antepassado');
  assert.equal(pg.tipo, 'pais');
  assert.equal(pg.pergunta, 'Quem eram os pais de Clemente Duarte (Seu Clemente)?');
  assert.equal(pg.sobre, 'Clemente nasceu em 1890, em Itaipé, MG. Na ficha ainda falta: uma foto.', 'mostra o que falta na ficha');
  assert.equal((await leitor('GET', '/api/pergunta')).data.pergunta, null, 'quem não disse qual é a sua ficha não recebe pergunta');
  assert.equal((await guest('GET', '/api/pergunta')).status, 401, 'visitante não vê a pergunta');
  const avisos = db.prepare("SELECT user_id FROM notifications WHERE text LIKE 'Pergunta da semana:%'").all().map(r => r.user_id);
  const uid = email => db.prepare('SELECT id FROM users WHERE email=?').get(email).id;
  assert.ok(avisos.includes(uid('tia@ex.com')) && avisos.includes(uid('leo@ex.com')), 'parentes diretos recebem o aviso (filha e bisneto)');
  assert.ok(!avisos.includes(uid('leitor@ex.com')), 'quem não é parente direto não recebe');
  assert.equal((await tia('GET', '/api/pergunta')).data.pergunta.personId, clemente, 'a mesma a semana toda');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications WHERE text LIKE 'Pergunta da semana:%'").get().n, avisos.length, 'aviso só uma vez');
  assert.equal((await tia('POST', '/api/admin/pergunta/outra')).status, 403);
  const outra = (await admin('POST', '/api/admin/pergunta/outra')).data.pergunta;
  assert.notEqual(outra.personId, clemente, 'o administrador troca a pergunta');
  assert.equal(outra.personId, sebastiao, 'a outra também é antepassado dele');
  // Semana das lembranças: um falecido da própria família, com menos lembranças e mais lacunas primeiro.
  process.env.PERGUNTA_TIPO = 'lembranca';
  db.prepare("DELETE FROM settings WHERE key LIKE 'pergunta:%'").run();
  const lt = (await tia('GET', '/api/pergunta')).data.pergunta;
  assert.equal(lt.tipo, 'lembranca');
  assert.equal(lt.pergunta, 'O que você se lembra de Clemente Duarte (Seu Clemente)?', 'a tia só tem Clemente de antepassado');
  assert.match(lt.sobre, /A ficha ainda não tem nenhuma lembrança\. Na ficha ainda falta: uma foto\./);
  const la = (await admin('GET', '/api/pergunta')).data.pergunta;
  assert.equal(la.personId, sebastiao, 'sem lembranças nos dois: primeiro quem tem mais lacunas (Sebastião)');
  assert.match(la.sobre, /falta: onde faleceu e uma foto/);
  assert.equal((await tia('POST', `/api/people/${clemente}/notes`, { kind: 'memory', text: 'Ele contava causos na venda.' })).status, 200);
  delete process.env.PERGUNTA_TIPO;

  // ---------- quem é esse na foto? ----------
  const up = await tia('POST', '/api/fotos-sem-nome', foto('casamento.png', { caption: 'Casamento em Catuji, uns 1960' }));
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const fid = up.data.ids[0];
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE text LIKE '%Quem é esse na foto?%'").get(), 'aviso ao administrador');
  const pdf = new FormData(); pdf.append('files', new Blob([Buffer.from('%PDF-1.4 teste')], { type: 'application/pdf' }), 'doc.pdf');
  assert.equal((await tia('POST', '/api/fotos-sem-nome', pdf)).status, 400, 'documento não vai para as fotos sem nome');
  assert.ok(!(await tia('GET', '/api/tree')).data.files.some(f => f.id === fid), 'foto sem nome não aparece em ficha nenhuma');
  let fl = (await leitor('GET', '/api/fotos-sem-nome')).data.fotos;
  assert.equal(fl.length, 1); assert.equal(fl[0].caption, 'Casamento em Catuji, uns 1960'); assert.equal(fl[0].byName, 'Tia Dilma');
  assert.equal((await fetch(base + '/api/files/' + fid, { headers: { cookie: leitor.cookie() } })).status, 200, 'a família vê a foto');
  assert.equal((await guest('GET', '/api/fotos-sem-nome')).status, 401, 'visitante do link não vê');
  assert.equal((await fetch(base + '/api/files/' + fid, { headers: { cookie: guest.cookie() } })).status, 404, 'nem pelo endereço do arquivo');
  assert.equal((await leitor('POST', `/api/fotos-sem-nome/${fid}/respostas`, { text: 'Acho que é o Seu Clemente', personId: clemente })).status, 200, 'leitor também responde');
  assert.equal((await leitor('POST', `/api/fotos-sem-nome/${fid}/respostas`, {})).status, 400);
  fl = (await tia('GET', '/api/fotos-sem-nome')).data.fotos;
  assert.deepEqual(fl[0].answers.map(a => [a.byName, a.personId, a.text]), [['Primo Leitor', clemente, 'Acho que é o Seu Clemente']]);
  assert.equal((await tia('POST', `/api/fotos-sem-nome/${fid}/ligar`, { personId: clemente })).status, 403, 'só o administrador põe na ficha');
  assert.equal((await admin('POST', `/api/fotos-sem-nome/${fid}/ligar`, { personId: clemente })).status, 200);
  const naFicha = (await tia('GET', '/api/tree')).data.files.find(f => f.id === fid);
  assert.ok(naFicha && naFicha.personId === clemente && !naFicha.doc, 'agora a foto está na ficha, como foto');
  assert.equal((await tia('GET', '/api/fotos-sem-nome')).data.fotos.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM photo_answers WHERE file_id=?').get(fid).n, 1, 'as respostas continuam guardadas');

  // ---------- cozinha e ditados ----------
  const rf = new FormData(); rf.append('kind', 'receita'); rf.append('title', 'Frango da vó Floripes'); rf.append('text', 'Frango, açafrão e muito alho.'); rf.append('personId', clemente); rf.append('foto', new Blob([png], { type: 'image/png' }), 'frango.png');
  const rc = await leitor('POST', '/api/cozinha', rf);
  assert.equal(rc.status, 200, JSON.stringify(rc.data));
  const ditado = new FormData(); ditado.append('kind', 'ditado'); ditado.append('title', 'Quem não tem cão caça com gato');
  assert.equal((await tia('POST', '/api/cozinha', ditado)).status, 200);
  const ruim = new FormData(); ruim.append('kind', 'piada'); ruim.append('title', 'x');
  assert.equal((await tia('POST', '/api/cozinha', ruim)).status, 400);
  let items = (await tia('GET', '/api/cozinha')).data.items;
  assert.deepEqual(items.map(c => [c.kind, c.title]), [['ditado', 'Quem não tem cão caça com gato'], ['receita', 'Frango da vó Floripes']]);
  const frango = items.find(c => c.kind === 'receita');
  assert.ok(frango.hasPhoto);
  const ft = await fetch(`${base}/api/cozinha/${frango.id}/foto`, { headers: { cookie: tia.cookie() } });
  assert.equal(ft.status, 200); assert.equal(ft.headers.get('content-type'), 'image/png');
  assert.ok((await tia('GET', '/api/tree')).data.cozinha.some(c => c.id === frango.id && c.personId === clemente), 'aparece na ficha de quem ensinou');
  const muda = new FormData(); muda.append('text', 'Frango, açafrão, alho e cheiro-verde.');
  assert.equal((await tia('PUT', '/api/cozinha/' + frango.id, muda)).status, 403, 'só quem escreveu muda');
  assert.equal((await leitor('PUT', '/api/cozinha/' + frango.id, muda)).status, 200);
  assert.equal(db.prepare('SELECT text FROM cozinha WHERE id=?').get(frango.id).text, 'Frango, açafrão, alho e cheiro-verde.');
  assert.equal(db.prepare('SELECT title FROM cozinha WHERE id=?').get(frango.id).title, 'Frango da vó Floripes', 'o resto fica como estava');
  assert.equal((await guest('GET', '/api/cozinha')).status, 401, 'visitante não vê');
  const tiraDitado = items.find(c => c.kind === 'ditado').id;
  assert.equal((await leitor('DELETE', '/api/cozinha/' + tiraDitado)).status, 403);
  assert.equal((await admin('DELETE', '/api/cozinha/' + tiraDitado)).status, 200);
  assert.ok(db.prepare("SELECT 1 FROM activity WHERE action='tirou receita ou ditado' AND detail LIKE '%caça com gato%'").get(), 'cópia no histórico');

  // ---------- mapa dos lugares ----------
  assert.equal(mapaLib.placeKey('Itaipé,  MG'), 'itaipe mg');
  assert.equal(mapaLib.searchText('Catuji, MG'), 'Catuji, Minas Gerais, Brasil', 'estado por extenso, para não cair noutro país');
  assert.equal(mapaLib.searchText('Lisboa'), 'Lisboa');
  let pedidos = [];
  const fake = mapaLib.create(db, { userAgent: 'teste', referer: 'https://exemplo.de/', fetchFn: async (url, opt) => {
    pedidos.push([decodeURIComponent(url.split('q=')[1]), opt.headers['User-Agent'], opt.headers.Referer]);
    const q = decodeURIComponent(url.split('q=')[1]);
    return { ok: true, json: async () => /Copenhague/.test(q) ? [] : [{ lat: '-17.4', lon: '-41.5' }] };
  } });
  const t0 = Date.now(); await fake.fill();
  assert.ok(pedidos.every(([, ua, ref]) => ua === 'teste' && ref === 'https://exemplo.de/'), 'com nome de programa e o endereço do site (o Nominatim recusa sem isso)');
  assert.ok(pedidos.some(([q]) => q === 'Itaipé, Minas Gerais, Brasil'), JSON.stringify(pedidos));
  assert.ok(Date.now() - t0 >= 1100 * (pedidos.length - 1), 'no máximo uma busca por segundo');
  assert.ok(pedidos.every(([q]) => !/Clemente|Leo|Dilma/.test(q)), 'só o nome do lugar, nunca o de uma pessoa');
  const n1 = pedidos.length; await fake.fill(); assert.equal(pedidos.length, n1, 'cada lugar é procurado uma vez só');
  let mp = (await tia('GET', '/api/mapa')).data;
  assert.equal(mp.enabled, false);
  assert.deepEqual(mp.places.filter(p => p.status === 'ok').map(p => p.name).sort(), ['Itaipé, MG'], 'só os lugares que estão nas fichas');
  assert.equal(mp.places.find(p => p.name === 'Copenhague').status, 'nao_achou');
  assert.equal((await guest('GET', '/api/mapa')).status, 401);
  assert.equal((await tia('POST', '/api/admin/mapa/corrigir', { name: 'Copenhague', query: 'København, Dinamarca' })).status, 403);
  const hdr = (await tia('GET', '/api/tree')).headers.get('content-security-policy');
  assert.match(hdr, /img-src 'self' data: blob: https:\/\/tile\.openstreetmap\.org;/, 'só as imagens do mapa vêm de fora');
  assert.match(hdr, /script-src 'self';/, 'nenhum script de fora');
  // Sem GA_ID no .env: nada do Google, nem aviso de cookies, e os termos dizem que não há contagem de visitas.
  assert.ok((await (await fetch(base + '/cookies.js')).text()).includes("var GA_ID = '';"), 'aviso de cookies desligado');
  const termosSemGa = await (await fetch(base + '/termos')).text();
  assert.ok(!termosSemGa.includes('Google Analytics') && termosSemGa.includes('Não usamos cookies de rastreamento'));
  const cid = await (await fetch(base + '/cidades-br.json')).json();
  assert.equal(cid.length, 5570, 'todas as cidades do Brasil para sugerir ao escrever um lugar');
  assert.ok(['Itaipé, MG', 'Catuji, MG', 'Teófilo Otoni, MG', 'São Paulo, SP'].every(c => cid.includes(c)));
  const lf = await fetch(base + '/vendor/leaflet/leaflet.js'); assert.equal(lf.status, 200, 'a biblioteca do mapa vem do próprio site');

  // ---------- livro para imprimir com QR de voz ----------
  const cf = new FormData(); cf.append('audio', new Blob([webm], { type: 'audio/webm' }), 'conversa.webm'); cf.append('personId', clemente);
  const aud = (await tia('POST', '/api/audios', cf)).data.id; assert.ok(aud, 'gravou');
  const gfa = await admin('POST', `/api/admin/audios/${aud}/ficha`, { caption: 'Tia Dilma conta do pai' }); assert.equal(gfa.status, 200, JSON.stringify(gfa.data)); const naficha = gfa.data.fileId;
  assert.equal((await tia('GET', '/livro')).status, 302, 'só o administrador abre o livro');
  const livro = await admin('GET', '/livro');
  assert.equal(livro.status, 200);
  const html = livro.data;
  assert.ok(html.indexOf('Clemente Duarte') < html.indexOf('Sebastião Duarte') && html.indexOf('Sebastião Duarte') < html.indexOf('Leo Duarte'), 'mais antigos primeiro');
  assert.match(html, /Conhecido como Seu Clemente, Gabiru, Fi de Zé da Venda/);
  assert.match(html, /Catuji, MG <i>\(segundo o que estava na ficha\)<\/i>/, 'versões da família no livro');
  assert.match(html, /Frango da vó Floripes/, 'cozinha no livro');
  assert.match(html, /<svg[^>]*>[\s\S]*<\/svg>\s*<figcaption>Tia Dilma conta do pai/, 'QR da conversa gravada');
  assert.ok(!/1986/.test(html) && !/Copenhague/.test(html), 'pessoa viva: só nome e ligações');
  assert.ok(!/1981/.test(html), 'quem ocultou os dados: só o nome');
  assert.match(html, /<script src="\/livro\.js(\?v=[0-9a-f]+)?"><\/script>/); assert.ok(!/<script>/.test(html), 'sem script dentro da página (CSP)');
  const token = db.prepare('SELECT token FROM listen_tokens WHERE file_id=?').get(naficha).token;
  assert.ok(html.includes(`${base}/ouvir/${token}`), 'o QR aponta para a página de ouvir');
  await admin('GET', '/livro'); assert.equal(db.prepare('SELECT COUNT(*) n FROM listen_tokens').get().n, 1, 'o mesmo código a cada vez');
  const pag = await fetch(`${base}/ouvir/${token}`);
  assert.equal(pag.status, 200, 'quem lê o QR ouve sem conta'); assert.match(await pag.text(), /Clemente Duarte/);
  const som = await fetch(`${base}/ouvir/${token}/audio`);
  assert.equal(som.status, 200); assert.ok(Buffer.from(await som.arrayBuffer()).equals(webm));
  assert.equal((await fetch(`${base}/ouvir/inventado`)).status, 404);
  // Só áudio: uma foto nunca sai por esse caminho, mesmo com um código válido.
  db.prepare('INSERT INTO listen_tokens(token,file_id,created_at) VALUES(?,?,?)').run('fototeste', fid, new Date().toISOString());
  assert.equal((await fetch(`${base}/ouvir/fototeste/audio`)).status, 404);

  // ---------- juntar fichas: apelidos e versões passam para a que fica ----------
  const dup = await add({ name: 'Clemente D.', nick: 'Clemente da Venda' });
  await admin('POST', `/api/people/${dup}/versions`, { field: 'death', value: '1961', teller: 'primo' });
  assert.equal((await admin('POST', '/api/admin/merge', { keep: clemente, remove: dup })).status, 200);
  const cm = db.prepare('SELECT nick,nicks FROM people WHERE id=?').get(clemente);
  assert.equal(cm.nick, 'Seu Clemente'); assert.equal(cm.nicks, 'Gabiru\nFi de Zé da Venda\nClemente da Venda', 'o apelido da outra ficha vira mais um');
  assert.ok(db.prepare("SELECT 1 FROM versions WHERE person_id=? AND value='1961'").get(clemente), 'a versão veio junto');

  // ---------- relações: casados, amigados, companheiros, só filhos, solteiro; mais de uma família ----------
  const ze = await add({ name: 'Zé Tropeiro', sex: 'm', birth: '1900', death: '1970' });
  const ana = await add({ name: 'Ana Primeira', sex: 'f', spouseId: ze, marriage: '1925', marriagePlace: 'Catuji, MG' });
  const rosa = await add({ name: 'Rosa Segunda', sex: 'f', spouseId: ze, relation: 'amigados', marriage: '1940' });
  const lia = await add({ name: 'Lia Terceira', sex: 'f', spouseId: ze, relation: 'filhos' });
  const tree2 = (await admin('GET', '/api/tree')).data.people;
  const pp = id => tree2.find(x => x.id === id);
  assert.deepEqual([pp(ana).relation, pp(rosa).relation, pp(lia).relation], ['', 'amigados', 'filhos'], 'cada união guarda o seu tipo');
  assert.equal(pp(rosa).spouseId, ze, 'mais de uma família: cada cônjuge aponta para a pessoa');
  assert.equal((await admin('POST', '/api/people', { name: 'X', relation: 'qualquer' })).status, 200);
  assert.equal((await admin('GET', '/api/tree')).data.people.find(x => x.name === 'X').relation, '', 'só os tipos conhecidos');
  const solo = await add({ name: 'Tio Solteiro', relation: 'solteiro', spouseId: ana });
  assert.deepEqual((await admin('GET', '/api/tree')).data.people.filter(x => x.id === solo).map(x => [x.relation, x.spouseId])[0], ['solteiro', ''], 'solteiro não tem cônjuge');
  // Juntar fichas: a cadastrada como solteira (o padrão) não apaga o cônjuge nem deixa a outra como solteira.
  const cj = await add({ name: 'Conjuge Junta' });
  const casada = await add({ name: 'Bia Junta', spouseId: cj }), solta = await add({ name: 'Bia Junta', relation: 'solteiro' });
  assert.equal((await admin('POST', '/api/admin/merge', { keep: casada, remove: solta })).status, 200);
  const solta2 = await add({ name: 'Caio Junta', relation: 'solteiro' }), casado2 = await add({ name: 'Caio Junta', spouseId: cj, relation: 'amigados' });
  assert.equal((await admin('POST', '/api/admin/merge', { keep: solta2, remove: casado2 })).status, 200);
  const jt = (await admin('GET', '/api/tree')).data.people;
  assert.deepEqual([casada, solta2].map(i => jt.find(x => x.id === i)).map(x => [x.relation, x.spouseId]), [['', cj], ['amigados', cj]], 'juntar respeita o cônjuge');
  // Dos vivos, o visitante do link e quem vê ficha oculta não sabem o tipo da relação (só nome, apelido e ligações).
  const gp = ((await guest('GET', '/api/tree')).data.people || []).find(x => x.id === rosa);
  assert.ok(gp && gp.spouseId === ze && gp.relation === undefined, 'visitante vê a ligação, mas não o tipo da relação de pessoa viva');
  await admin('PUT', '/api/people/' + rosa, { relation: 'companheiros' });
  assert.equal((await admin('GET', '/api/tree')).data.people.find(x => x.id === rosa).relation, 'companheiros');

  // ---------- resposta da pergunta em formulário ----------
  // O que estava vazio entra na hora; o que é diferente vira versão; pai e mãe esperam o administrador.
  const responde = (c, body) => c('POST', '/api/pergunta/responder', body);
  assert.equal((await responde(leitor, { personId: clemente, pai: 'Zé Tropeiro' })).status, 403, 'leitor não responde pelo formulário');
  assert.equal((await responde(tia, { personId: estranha, birth: '1851' })).status, 403, 'só sobre os próprios antepassados');
  assert.equal((await responde(tia, { personId: clemente })).status, 400, 'resposta vazia');
  const r1 = (await responde(tia, { personId: clemente, pai: 'Zé Tropeiro', mae: 'Maria Rosa Nova', birth: '1891', teller: 'Vó Lurdes', texto: 'Era tropeiro em Catuji.' })).data;
  assert.deepEqual([r1.preenchido, r1.versao, r1.aprovar], [[], ['nascimento'], ['pai', 'mãe']]);
  const c1 = db.prepare('SELECT * FROM people WHERE id=?').get(clemente);
  assert.ok(c1.birth === '1890' && !c1.father_id && !c1.mother_id, 'nada muda na ficha sem o administrador');
  assert.ok(db.prepare("SELECT 1 FROM versions WHERE person_id=? AND field='birth' AND value='1891' AND teller='Vó Lurdes'").get(clemente), 'o ano diferente ficou como versão, com quem contou');
  assert.ok(db.prepare("SELECT 1 FROM notes WHERE person_id=? AND text='Era tropeiro em Catuji.'").get(clemente), 'o resto vira informação na ficha');
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND text LIKE '%respondeu quem eram os pais de Clemente%'").get(uid('leo@ex.com')), 'o administrador recebe o aviso para conferir');
  const r2 = (await responde(admin, { personId: sebastiao, deathPlace: 'Itaipé, MG', birth: '1930' })).data;
  assert.deepEqual([r2.preenchido, r2.versao], [['local de falecimento'], []], 'campo vazio entra na hora; o igual é ignorado');
  const s2 = db.prepare('SELECT * FROM people WHERE id=?').get(sebastiao);
  assert.equal(s2.death_place, 'Itaipé, MG');
  assert.match(s2.sources, /• Local de falecimento: Leo \(pergunta da semana\)/, 'quem contou fica nas fontes');
  // O administrador liga pai e mãe com um toque: o pai já existe na árvore, a mãe vira ficha nova.
  const vPai = db.prepare("SELECT id FROM versions WHERE person_id=? AND field='father' AND value='Zé Tropeiro'").get(clemente).id;
  const vMae = db.prepare("SELECT id FROM versions WHERE person_id=? AND field='mother' AND value='Maria Rosa Nova'").get(clemente).id;
  assert.equal((await tia('POST', `/api/versions/${vPai}/use`)).status, 403, 'só o administrador liga pai ou mãe');
  const u1 = (await admin('POST', `/api/versions/${vPai}/use`)).data;
  assert.ok(u1.ok && u1.id === ze && !u1.nova, 'liga à pessoa que já existe');
  const u2 = (await admin('POST', `/api/versions/${vMae}/use`)).data;
  assert.ok(u2.ok && u2.nova, 'cria a mãe');
  const c2 = db.prepare('SELECT * FROM people WHERE id=?').get(clemente);
  assert.deepEqual([c2.father_id, c2.mother_id], [ze, u2.id]);
  assert.equal(db.prepare('SELECT sex FROM people WHERE id=?').get(u2.id).sex, 'f');
  await add({ name: 'Nome Repetido' }); await add({ name: 'Nome Repetido' });
  await responde(admin, { personId: sebastiao, mae: 'Nome Repetido' });
  const vRep = db.prepare("SELECT id FROM versions WHERE person_id=? AND field='mother' AND value='Nome Repetido'").get(sebastiao).id;
  assert.equal((await admin('POST', `/api/versions/${vRep}/use`)).status, 400, 'dois nomes iguais: pede para escolher em Editar');

  console.log('OK: versões da família, vários apelidos, pergunta da semana, quem é esse na foto, cozinha e ditados, mapa dos lugares, livro para imprimir com QR de voz, tipos de relação e mais de uma família');
  server.close(); process.exit(0);
})().catch(e => { console.error('FALHOU:', e); process.exit(1); });
