'use strict';
// Contagem de visitas (Google Analytics 4) com aviso de cookies: nada do Google carrega antes do "Pode contar",
// "Não, obrigado" não manda nada, a escolha pode mudar depois, e o endereço enviado não leva códigos secretos.
// Navegador escondido (Playwright). Os pedidos ao Google são barrados e anotados: o teste não sai para a internet.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-cookies-'));
Object.assign(process.env, { DATA_DIR: dir, GEOCODER: 'off', GA_ID: 'g-teste12345' });
const { app, db } = require('../server');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

(async () => {
  // Servidor: CSP aceita o Google só para o script e a contagem; o código vai no cookies.js; os termos explicam.
  const r = await fetch(base + '/');
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self' https:\/\/www\.googletagmanager\.com;/);
  assert.match(csp, /connect-src 'self' https:\/\/\*\.google-analytics\.com/);
  const js = await (await fetch(base + '/cookies.js')).text();
  assert.ok(js.includes("'G-TESTE12345'"), 'código da conta no aviso, em maiúsculas');
  const termos = await (await fetch(base + '/termos')).text();
  assert.ok(termos.includes('Google Analytics 4') && termos.includes('id="cookies"'), 'termos explicam a contagem de visitas');
  assert.ok(!termos.includes('Não usamos cookies de rastreamento'), 'sem a frase de quando a contagem está desligada');

  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext();
  const google = [];
  await context.route(/google(tagmanager|-analytics)\.com|analytics\.google\.com/, route => { google.push(route.request().url()); route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }); });
  const page = await context.newPage();
  const erros = []; page.on('pageerror', e => erros.push(e.message));

  // Primeira visita: aviso aparece e nada vai para o Google.
  await page.goto(base + '/');
  await page.waitForSelector('#cookiebar');
  assert.equal(google.length, 0, 'nada do Google antes de a pessoa escolher');
  assert.ok(await page.isVisible('.lpfooter [data-cookies]'), 'link "Cookies" no rodapé');
  await page.click('[data-cookienao]');
  assert.equal(await page.$('#cookiebar'), null);
  await page.reload(); await page.waitForTimeout(200);
  assert.equal(await page.$('#cookiebar'), null, 'recusou: o aviso não volta a cada página');
  assert.equal(google.length, 0, '"Não, obrigado" não manda nada');

  // Mudar de ideia pelo rodapé: "Pode contar" carrega o Google na hora.
  await page.click('.lpfooter [data-cookies]');
  await page.click('[data-cookiesim]');
  await page.waitForTimeout(200);
  assert.ok(google.some(u => u.includes('googletagmanager.com/gtag/js?id=G-TESTE12345')), 'aceitou: carrega o Google Analytics');

  // Endereço com código secreto: o Google recebe só o tipo da página, sem código, sem ?parâmetros e sem #pessoa.
  await page.goto(base + '/convite/abcDEF123?chave=segredo#pessoa1');
  await page.waitForFunction(() => window.dataLayer && window.dataLayer.length > 2);
  const enviado = await page.evaluate(() => JSON.stringify(window.dataLayer.map(a => Array.from(a))));
  assert.ok(enviado.includes(base + '/convite/codigo'), enviado);
  assert.ok(!/abcDEF123|segredo|pessoa1/.test(enviado), 'nenhum código secreto vai para o Google');
  assert.ok(enviado.includes('"allow_google_signals":false'), 'sinais de publicidade desligados');

  // Nos termos: botão para mudar a escolha; recusar apaga os cookies _ga.
  await page.goto(base + '/termos');
  await context.addCookies([{ name: '_ga', value: 'GA1.1.123', domain: '127.0.0.1', path: '/' }]);
  await page.click('.legal [data-cookies]');
  await page.click('[data-cookienao]');
  await page.waitForLoadState('load');
  const ck = await context.cookies(base);
  assert.ok(!ck.some(c => c.name.startsWith('_ga')), 'recusar depois apaga os cookies do Google');
  assert.equal(await page.evaluate(() => localStorage.getItem('cookiesGA')), 'nao');

  // Na tela de entrar o aviso não aparece (pedido do Leo): a resposta pode estar na conta, que só se lê depois de entrar.
  await page.evaluate(() => localStorage.clear());
  await page.goto(base + '/entrar');
  await page.waitForSelector('#authForm');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#cookiebar').count(), 0, 'na tela de entrar, não pergunta');

  // Site e blog em endereços próprios (dequem.test e blog.dequem.test): responder num vale para o outro.
  Object.assign(process.env, { DOMAIN: 'dequem.test', BLOG_HOST: 'blog.dequem.test' });
  const porta = server.address().port;
  assert.ok((await (await fetch(base + '/cookies.js')).text()).includes("var DOMINIO = '';"), 'em outro endereço, nada de cookie comum');
  const b2 = await chromium.launch({ args: ['--no-sandbox', '--host-resolver-rules=MAP dequem.test 127.0.0.1, MAP blog.dequem.test 127.0.0.1'] });
  const c2 = await b2.newContext();
  await c2.route(/google(tagmanager|-analytics)\.com|analytics\.google\.com/, route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  const p2 = await c2.newPage(); p2.on('pageerror', e => erros.push(e.message));
  await p2.goto(`http://dequem.test:${porta}/`);
  await p2.waitForSelector('#cookiebar');
  await p2.click('[data-cookienao]');
  assert.ok((await c2.cookies(`http://blog.dequem.test:${porta}/`)).some(c => c.name === 'cookiesGA' && c.value === 'nao' && c.domain === '.dequem.test'), 'escolha guardada para o domínio todo');
  await p2.goto(`http://blog.dequem.test:${porta}/`);
  await p2.waitForSelector('.blognav');
  await p2.waitForTimeout(300);
  assert.equal(await p2.locator('#cookiebar').count(), 0, 'no blog não pergunta de novo');
  await p2.click('.lpfooter [data-cookies], [data-cookies]');
  await p2.click('[data-cookiesim]');
  await p2.goto(`http://dequem.test:${porta}/`);
  await p2.waitForTimeout(300);
  assert.equal(await p2.locator('#cookiebar').count(), 0, 'mudar no blog vale no site');
  assert.equal(await p2.evaluate(() => localStorage.getItem('cookiesGA')), 'nao', 'o aparelho guardava "nao" aqui...');
  assert.equal(await p2.evaluate(() => document.cookie.match(/cookiesGA=(\w+)/)[1]), 'sim', '...mas vale a escolha mais nova, a do cookie');
  await b2.close();
  delete process.env.DOMAIN; delete process.env.BLOG_HOST;

  // Quem entrou responde uma vez só: a resposta fica na conta e vale em outro navegador (outro aparelho, o app do Claude...).
  const setup = await fetch(base + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Leo', email: 'leo@ex.com', password: 'senha-forte-1', terms: true, adult: true }) });
  const sid = (setup.headers.getSetCookie().find(c => c.startsWith('sid=')) || '').split(';')[0].split('=')[1];
  assert.ok(sid, 'conta criada');
  assert.deepEqual(await (await fetch(base + '/api/me/cookies')).json(), { escolha: '' }, 'sem conta, nada guardado no servidor');
  const navegador = async () => {
    const c = await browser.newContext();
    await c.route(/google(tagmanager|-analytics)\.com|analytics\.google\.com/, route => { google.push(route.request().url()); route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }); });
    await c.addCookies([{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/' }]);
    const p = await c.newPage(); p.on('pageerror', e => erros.push(e.message));
    return { c, p };
  };
  const n1 = await navegador();
  await n1.p.goto(base + '/');
  await n1.p.waitForSelector('#cookiebar');
  await n1.p.waitForFunction(() => document.querySelector('#ondlg[open]'));
  await n1.p.waitForTimeout(200);
  assert.ok(await n1.p.evaluate(() => document.getElementById('cookiebar').matches(':modal')), 'com uma janela aberta (boas-vindas), o aviso fica por cima dela');
  await n1.p.click('[data-cookiesim]'); // e o botão funciona, mesmo com a janela aberta
  await n1.p.waitForFunction(() => document.querySelector('script[src*="googletagmanager"]'));
  const conta = await (await fetch(base + '/api/me/cookies', { headers: { cookie: 'sid=' + sid } })).json();
  assert.equal(conta.escolha, 'sim', 'resposta guardada na conta');
  await n1.c.close();
  const n2 = await navegador(); // navegador novo, sem nada guardado, mas com a mesma conta
  const antes = google.length;
  await n2.p.goto(base + '/');
  await n2.p.waitForFunction(() => document.querySelector('script[src*="googletagmanager"]'));
  await n2.p.waitForTimeout(300);
  assert.equal(await n2.p.locator('#cookiebar').count(), 0, 'com a conta, não pergunta de novo em outro navegador');
  assert.ok(google.length > antes, 'e conta a visita, como a pessoa escolheu');
  assert.equal(await n2.p.evaluate(() => localStorage.getItem('cookiesGA')), 'sim', 'e este navegador passa a lembrar sozinho');
  await n2.p.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close())); // fecha as boas-vindas para tocar no rodapé
  await n2.p.click('[data-cookies]');
  await n2.p.click('[data-cookienao]');
  await n2.p.waitForLoadState('load');
  await n2.p.waitForTimeout(300);
  assert.equal((await (await fetch(base + '/api/me/cookies', { headers: { cookie: 'sid=' + sid } })).json()).escolha, 'nao', 'mudar de ideia também muda na conta');
  await n2.c.close();

  // Respondeu antes de entrar (na página de entrada): ao entrar, a conta passa a saber (vale nos outros navegadores).
  db.prepare("UPDATE users SET cookies_ga=''").run();
  const n3 = await browser.newContext();
  await n3.route(/google(tagmanager|-analytics)\.com|analytics\.google\.com/, route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  const p3 = await n3.newPage(); p3.on('pageerror', e => erros.push(e.message));
  await p3.goto(base + '/entrar');
  await p3.waitForSelector('#authForm');
  await p3.evaluate(() => localStorage.setItem('cookiesGA', 'sim')); // como quem respondeu na página de entrada
  await p3.fill('#authForm input[name=email]', 'leo@ex.com');
  await p3.fill('#authForm input[name=password]', 'senha-forte-1');
  await p3.click('#authBtn');
  await p3.waitForSelector('#main:not([hidden])');
  await p3.waitForFunction(async () => (await (await fetch('/api/me/cookies')).json()).escolha === 'sim');
  assert.equal(await p3.locator('#cookiebar').count(), 0, 'depois de entrar, não pergunta de novo');
  await n3.close();

  assert.deepEqual(erros, [], 'sem erros de JavaScript');
  await browser.close();
  server.close();
  console.log('cookies: ok');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
