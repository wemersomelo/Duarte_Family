'use strict';
// Mudança de domínio: o endereço antigo leva ao novo, mantém o caminho e o login vai junto.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-dominio-'));
process.env.DATA_DIR = dir;
process.env.SMTP_HOST = 'test';
process.env.COOKIE_SECURE = '1';
process.env.GEOCODER = 'off';
process.env.DOMAIN = 'novo.ex.com.br';
process.env.DOMINIOS_ANTIGOS = 'antigo.ex.de  www.antigo.ex.de,www.novo.ex.com.br';
const { app } = require('../server');
const server = app.listen(0);
const port = server.address().port;

// fetch não deixa trocar o Host; aqui usamos http.request para fingir cada domínio.
function req(method, url, { host = 'novo.ex.com.br', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const h = { host, ...headers };
    if (data) { h['content-type'] = 'application/json'; h['content-length'] = Buffer.byteLength(data); }
    const r = http.request({ port, path: url, method, headers: h }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const cookiesDe = res => (res.headers['set-cookie'] || []).map(c => c.split(';')[0]);
const pagina = { 'sec-fetch-mode': 'navigate', accept: 'text/html' };

(async () => {
  // conta de administrador no endereço novo
  const setup = await req('POST', '/api/setup', { body: { name: 'Admin', email: 'a@ex.com', password: 'senha-forte-1', terms: true, adult: true } });
  assert.equal(setup.status, 200);
  const sid = cookiesDe(setup).find(c => c.startsWith('sid='));
  assert.ok(sid, 'recebeu sessão');

  // visitante sem conta no endereço antigo: vai para o mesmo caminho no novo
  let r = await req('GET', '/ouvir/ABC123?x=1', { host: 'antigo.ex.de', headers: pagina });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, 'https://novo.ex.com.br/ouvir/ABC123?x=1');
  r = await req('GET', '/K7P2Q/convite/tok', { host: 'www.antigo.ex.de', headers: { accept: 'text/html,*/*' } }); // navegador sem Sec-Fetch
  assert.equal(r.headers.location, 'https://novo.ex.com.br/K7P2Q/convite/tok');
  r = await req('GET', '/', { host: 'www.novo.ex.com.br:443', headers: pagina });
  assert.equal(r.headers.location, 'https://novo.ex.com.br/');
  // caminho estranho não leva para outro site
  r = await req('GET', '//mal.ex.com/x', { host: 'antigo.ex.de', headers: pagina });
  assert.ok(r.headers.location.startsWith('https://novo.ex.com.br/'), r.headers.location);

  // quem já tinha entrado no antigo: o login vai junto, uma vez só
  r = await req('GET', '/?p=leo', { host: 'antigo.ex.de', headers: { ...pagina, cookie: `${sid}; outro=1; fam_K7P2Q=abc` } });
  assert.equal(r.status, 302);
  const m = /^https:\/\/novo\.ex\.com\.br(\/_passar\/[a-f0-9]{48})$/.exec(r.headers.location);
  assert.ok(m, r.headers.location);
  assert.ok(!r.headers.location.includes(sid.split('=')[1]), 'o cookie não aparece no endereço');
  r = await req('GET', m[1]);
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, '/?p=leo');
  const novos = r.headers['set-cookie'];
  assert.ok(novos.some(c => c.startsWith(sid + ';') && /Path=\/;/.test(c) && /HttpOnly/.test(c)), 'sessão copiada');
  assert.ok(novos.some(c => c.startsWith('fam_K7P2Q=abc;') && /Path=\/K7P2Q;/.test(c)), 'cookie do livro copiado com o caminho do livro');
  assert.ok(!novos.some(c => c.startsWith('outro=')), 'cookie de fora não é copiado');
  r = await req('GET', m[1]);
  assert.equal(r.headers.location, '/', 'código de uso único');
  assert.equal(r.headers['set-cookie'], undefined);
  // o código só funciona no endereço novo
  r = await req('GET', '/?p=leo', { host: 'antigo.ex.de', headers: { ...pagina, cookie: sid } });
  const outro = new URL(r.headers.location).pathname;
  r = await req('GET', outro, { host: 'antigo.ex.de', headers: { accept: 'application/json' } });
  assert.notEqual(r.status, 302);
  // a sessão copiada vale no endereço novo
  r = await req('GET', '/api/status', { headers: { cookie: sid } });
  assert.equal(JSON.parse(r.body).user.name, 'Admin');

  // aba que já estava aberta no endereço antigo continua funcionando (fetch da api e escrita)
  r = await req('GET', '/api/status', { host: 'antigo.ex.de', headers: { cookie: sid, 'sec-fetch-mode': 'cors' } });
  assert.equal(r.status, 200);
  r = await req('POST', '/api/logout', { host: 'antigo.ex.de', headers: { cookie: sid, origin: 'https://antigo.ex.de' }, body: {} });
  assert.notEqual(r.status, 403);

  // endereço desconhecido não é redirecionado
  r = await req('GET', '/', { host: 'outro.ex.org', headers: pagina });
  assert.notEqual(r.status, 302);

  // o Caddy atende os dois endereços (com DOMINIOS_ANTIGOS vazio, só o principal)
  const src = fs.readFileSync(path.join(__dirname, '..', 'Caddyfile'), 'utf8');
  assert.match(src, /\{\$DOMAIN\} \{\$DOMINIOS_ANTIGOS\} \{/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8'), /DOMINIOS_ANTIGOS: \$\{DOMINIOS_ANTIGOS:-\}/);

  console.log('dominio: ok');
  server.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
