'use strict';
// Para quem não lê: "Contar falando" (gravar uma conversa em áudio) e o botão de ouvir.
// Confere que a gravação vai só para o administrador, que só áudio de verdade é aceito,
// que o administrador guarda o áudio na ficha e que nada é apagado.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-ouvir-'));
Object.assign(process.env, { DATA_DIR: dir, SMTP_HOST: 'test', SMTP_USER: 'site@ex.com', SMTP_PASS: 'x' });
const { app, db } = require('../server');

const pub = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
// Cada parte principal tem o botão de ouvir. A explicação do site todo fica em "Como usar o site" (how).
for (const k of ['how', 'search', 'chart', 'index', 'auth', 'dlg:voice', 'dlg:env', 'dlg:note'])
  assert.ok(html.includes(`data-say="${k}"`), `botão de ouvir em "${k}"`);
assert.match(html, /<dialog id="voicedlg"/, 'diálogo Contar falando');

// Começo de um arquivo WebM (o que o Chrome grava) e de um M4A (o que o iPhone grava).
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(200, 1)]);
const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(200, 2)]);

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
(async () => {
  const r = await fetch(base + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Admin', email: 'admin@ex.com', password: 'senha-forte-1', terms: true, adult: true }) });
  const sid = (r.headers.getSetCookie().find(c => c.startsWith('sid=')) || '').split(';')[0];
  assert.match(r.headers.get('permissions-policy'), /microphone=\(self\)/, 'o site pode pedir o microfone (só ele)');
  assert.match(r.headers.get('content-security-policy'), /media-src 'self' blob:/, 'ouvir a gravação antes de enviar');
  const call = (cookie, method, url, body) => fetch(base + url, { method, headers: body instanceof FormData ? { cookie } : { cookie, 'content-type': 'application/json' }, body: body instanceof FormData ? body : body && JSON.stringify(body) }).then(async x => ({ status: x.status, data: await x.json().catch(() => ({})), x }));
  const vo = (await call(sid, 'POST', '/api/people', { name: 'Vô Teste', death: '1990' })).data;
  const join = async (role, email) => {
    const inv = (await call(sid, 'POST', '/api/admin/invites', { label: role, role })).data.token;
    const ivr = await fetch(base + '/api/invites/' + inv, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Pai ' + role, email, password: 'senha-forte-2', terms: true, adult: true }) });
    return (ivr.headers.getSetCookie().find(c => c.startsWith('sid=')) || '').split(';')[0];
  };
  const member = await join('member', 'pai@ex.com'), viewer = await join('viewer', 'leitor@ex.com');
  const gravar = (cookie, data, extra = {}) => { const f = new FormData(); f.append('audio', new Blob([data], { type: extra.type || 'audio/webm;codecs=opus' }), 'conversa.webm'); for (const [k, v] of Object.entries(extra)) if (k !== 'type') f.append(k, v); return call(cookie, 'POST', '/api/audios', f); };

  // O membro grava falando, sobre o avô. Nada muda na árvore; o administrador recebe um aviso.
  const g = await gravar(member, webm, { personId: vo.id, seconds: '95' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE text LIKE '%gravou uma conversa sobre Vô Teste (2 min)%'").get(), 'aviso para o administrador');
  assert.equal((await gravar(member, m4a, { type: 'audio/mp4' })).status, 200, 'gravação do iPhone (M4A)');
  assert.equal((await gravar(member, Buffer.from('<html><script>alert(1)</script></html>'), { type: 'audio/webm' })).status, 400, 'página com nome de áudio é recusada');
  assert.equal((await gravar(member, Buffer.alloc(0))).status, 400, 'gravação vazia');
  assert.equal((await gravar(member, webm, { personId: 'nao-existe' })).status, 404);
  assert.equal((await gravar(viewer, webm)).status, 403, 'leitor não grava');
  assert.ok([401, 403].includes((await gravar('', webm)).status), 'sem conta não grava');

  // Só o administrador ouve e vê a lista.
  assert.equal((await call(member, 'GET', '/api/admin/audios')).status, 403);
  const list = (await call(sid, 'GET', '/api/admin/audios')).data.audios;
  assert.equal(list.length, 2);
  const a = list.find(x => x.personId === vo.id);
  assert.equal(a.byName, 'Pai member'); assert.equal(a.seconds, 95); assert.equal(a.done, 0);
  assert.equal((await fetch(base + '/api/admin/audios/' + a.id, { headers: { cookie: member } })).status, 403, 'membro não baixa');
  const ouvir = await fetch(base + '/api/admin/audios/' + a.id, { headers: { cookie: sid } });
  assert.equal(ouvir.status, 200); assert.equal(ouvir.headers.get('content-type'), 'audio/webm');
  assert.ok(Buffer.from(await ouvir.arrayBuffer()).equals(webm), 'o arquivo é o que foi gravado');
  const parte = await fetch(base + '/api/admin/audios/' + a.id, { headers: { cookie: sid, range: 'bytes=0-9' } });
  assert.equal(parte.status, 206, 'o iPhone toca o áudio aos pedaços (Range)');

  // "Já passei para a árvore" e voltar: nada é apagado.
  assert.equal((await call(sid, 'PUT', '/api/admin/audios/' + a.id, { done: true })).status, 200);
  assert.equal((await call(sid, 'GET', '/api/admin/audios')).data.audios.find(x => x.id === a.id).done, 1);
  assert.equal((await call(member, 'PUT', '/api/admin/audios/' + a.id, { done: false })).status, 403);

  // Guardar na ficha: a família ouve na ficha do avô (já falecido).
  const gf = await call(sid, 'POST', `/api/admin/audios/${a.id}/ficha`, {});
  assert.equal(gf.status, 200, JSON.stringify(gf.data));
  const tree = (await call(member, 'GET', '/api/tree')).data;
  const f = tree.files.find(x => x.id === gf.data.fileId);
  assert.ok(f && f.personId === vo.id && f.mime === 'audio/webm' && !f.doc, 'o áudio aparece na ficha, para a família');
  assert.equal((await fetch(base + '/api/files/' + f.id, { headers: { cookie: member } })).status, 200, 'a família ouve');
  assert.equal((await call(sid, 'GET', '/api/admin/audios')).data.audios.find(x => x.id === a.id).fileId, f.id);

  // Quem gravou leva a gravação ao baixar os próprios dados.
  const exp = (await call(member, 'GET', '/api/me/export')).data;
  assert.equal(exp.conversas_gravadas.length, 2);

  console.log('OK: contar falando — membro grava, só áudio de verdade entra, só o administrador ouve, aviso, guardar na ficha, nada é apagado');
  server.close(); fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
})().catch(e => { console.error('FALHOU:', e.stack); try { server.close(); } catch {} process.exit(1); });
