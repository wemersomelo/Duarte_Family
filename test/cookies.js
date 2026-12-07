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
const { app } = require('../server');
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

  // Dentro do app (árvore/entrar) o aviso também aparece.
  await page.evaluate(() => localStorage.clear());
  await page.goto(base + '/entrar');
  await page.waitForSelector('#cookiebar');
  assert.ok(await page.isVisible('.sitefoot [data-cookies]') || await page.$('.sitefoot [data-cookies]:not([hidden])'), 'link "Cookies" no rodapé da árvore');

  assert.deepEqual(erros, [], 'sem erros de JavaScript');
  await browser.close();
  server.close();
  console.log('cookies: ok');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
