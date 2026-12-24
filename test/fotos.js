'use strict';
// Fotos leves: a foto do celular (2 a 5 MB) é guardada inteira, mas as bolinhas e miniaturas
// usam uma cópia pequena (?mini=1). A original continua igual e abre quando a pessoa toca na foto.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-fotos-'));
process.env.DATA_DIR = dir;
const { app } = require('../server');
const sharp = require('sharp');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

(async () => {
  const r = await fetch(base + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Leo', email: 'leo@ex.com', password: 'senha-forte-1', terms: true, adult: true }) });
  const cookie = r.headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
  const p = await (await fetch(base + '/api/people', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: 'Avó Teste' }) })).json();

  // "Foto de celular": 3000x2000 com bastante detalhe, para pesar como uma de verdade.
  const w = 3000, h = 2000, raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919 + (i >> 9) * 31) & 255;
  const foto = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
  const fd = new FormData(); fd.append('doc', '0'); fd.append('files', new Blob([foto], { type: 'image/jpeg' }), 'celular.jpg');
  const up = await (await fetch(base + `/api/people/${p.id}/files`, { method: 'POST', headers: { cookie }, body: fd })).json();
  const id = (up.ids || [])[0] || (await (await fetch(base + '/api/tree', { headers: { cookie } })).json()).files[0].id;

  const orig = await fetch(base + '/api/files/' + id, { headers: { cookie } });
  const origBuf = Buffer.from(await orig.arrayBuffer());
  assert.equal((await sharp(origBuf).metadata()).width, 3000, 'a original continua inteira');

  for (let vez = 1; vez <= 2; vez++) { // 1ª: faz a cópia; 2ª: usa a que ficou guardada
    const mini = await fetch(base + '/api/files/' + id + '?mini=1', { headers: { cookie } });
    assert.equal(mini.status, 200);
    assert.equal(mini.headers.get('content-type'), 'image/jpeg');
    const buf = Buffer.from(await mini.arrayBuffer()), m = await sharp(buf).metadata();
    assert.ok(Math.max(m.width, m.height) <= 480, 'cópia pequena: ' + m.width + 'x' + m.height);
    assert.ok(buf.length < origBuf.length / 5 && buf.length < 150 * 1024, `cópia leve: ${buf.length} bytes (original ${origBuf.length})`);
  }
  assert.equal(fs.readdirSync(path.join(dir, 'uploads', 'mini')).length, 1, 'a cópia fica guardada em uploads/mini');
  // As mesmas regras de quem pode ver valem para a cópia.
  assert.equal((await fetch(base + '/api/files/' + id + '?mini=1')).status, 401, 'sem entrar não vê nem a cópia');

  // O site pede a cópia nas bolinhas e miniaturas, não a original.
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(/const miniUrl = id => `\$\{BASE\}\/api\/files\/\$\{encodeURIComponent\(id\)\}\?mini=1`/.test(js));
  // Árvore, busca e linhas do mapa passam por fotoMini (a cópia pequena daqui ou, sem foto aqui, a do outro livro).
  assert.ok(/const fotoMini = p => p\.photoFileId \? miniUrl\(p\.photoFileId\) : fotoLa\(p\)\?\.mini/.test(js));
  assert.equal((js.match(/class="av" src="\$\{esc\(fotoMini\(/g) || []).length, 3, 'árvore, busca e linhas do mapa usam a cópia pequena');
  assert.equal((js.match(/class="av" src="/g) || []).length, 3, 'nenhuma bolinha usa a original');
  assert.equal((js.match(/miniUrl\(/g) || []).length, 4, 'ficha, miniaturas e a árvore enviada como foto usam a cópia pequena');

  server.close();
  console.log('OK: fotos leves (cópia pequena para bolinhas e miniaturas; original guardada inteira)');
  process.exit(0);
})().catch(e => { console.error('FALHOU:', e); process.exit(1); });
