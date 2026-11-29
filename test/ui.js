'use strict';
// Teste de verdade, com navegador escondido (Playwright): simula um clique de pessoa de carne e
// osso, não só chamadas de API. É o que pega bugs de interação que os outros testes, por falarem
// só com a API, não enxergam.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-ui-'));
Object.assign(process.env, { DATA_DIR: dir, SMTP_HOST: 'test', SMTP_USER: 'site@ex.com', SMTP_PASS: 'x' });
const { app } = require('../server');
const server = app.listen(0);
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

async function setupData() {
  const r = await fetch(base + '/api/setup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Leo', email: 'leo@ex.com', password: 'senha-forte-1', terms: true, adult: true })
  });
  const sid = (r.headers.getSetCookie().find(c => c.startsWith('sid=')) || '').split(';')[0].split('=')[1];
  assert.ok(sid, 'conta criada e com sessão');
  const headers = { 'content-type': 'application/json', cookie: 'sid=' + sid };
  const post = (url, body) => fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) }).then(r => r.json());
  const leo = await post('/api/people', { name: 'Leo Teste' });
  const pai = await post('/api/people', { name: 'Pai Teste' });
  const avo = await post('/api/people', { name: 'Avô Teste' });
  await fetch(base + '/api/people/' + leo.id, { method: 'PUT', headers, body: JSON.stringify({ fatherId: pai.id }) });
  await fetch(base + '/api/people/' + pai.id, { method: 'PUT', headers, body: JSON.stringify({ fatherId: avo.id }) });
  return { sid };
}

(async () => {
  const { sid } = await setupData();
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext();
  await context.addCookies([{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/' }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(base + '/');
  await page.waitForSelector('#fig button[data-id]');

  // Clicar numa pessoa na árvore atualiza a ficha logo abaixo, na mesma página.
  const nome1 = await page.locator('#slip h3.person').textContent();
  const chipPai = page.locator('#kin [data-go]').first();
  assert.ok(await chipPai.count(), 'tem um parente para clicar (pai)');
  await chipPai.click();
  await page.waitForFunction(prev => document.querySelector('#slip h3.person')?.textContent !== prev, nome1);
  const nome2 = await page.locator('#slip h3.person').textContent();
  assert.notEqual(nome1, nome2, 'a ficha trocou de pessoa');

  // "← Voltar" existe agora (temos de onde voltar) e volta para a pessoa de antes.
  await page.waitForSelector('#backBtn:not([hidden])');
  await page.locator('#backBtn').click();
  await page.waitForFunction(prev => document.querySelector('#slip h3.person')?.textContent === prev, nome1);

  // Editar abre um formulário por cima; cancelar fecha e volta para a árvore normalmente
  // (nenhum outro diálogo fica aberto por baixo bloqueando o clique).
  await page.locator('#slip button:has-text("Editar meus dados"), #slip button:has-text("Editar")').first().click();
  await page.waitForSelector('#dlg[open]');
  await page.locator('#dlg .closeDlg').click();
  await page.waitForFunction(() => document.querySelector('#dlg').open === false);

  // Trocar a senha continua funcionando, num diálogo separado.
  await page.locator('#pwBtn').click();
  await page.waitForSelector('#pdlg[open]');
  assert.equal(await page.locator('#pdlg h2').textContent(), 'Trocar senha');
  await page.locator('#pdlg .closeDlg').click();
  await page.waitForFunction(() => document.querySelector('#pdlg').open === false);

  // Texto ao lado do logo (nome, linha e família) centralizado, um embaixo do outro.
  const centro = await page.evaluate(() => ['#title', '.hline', '#hsub'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return Math.round(r.left + r.width / 2); }));
  assert.ok(Math.max(...centro) - Math.min(...centro) <= 3, 'texto do logo centralizado: ' + centro);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#hsub')).textAlign), 'center');

  // "Enviar conversa": o passo a passo abre, "Copiar prompt" põe o prompt inteiro na área de
  // transferência, e o texto colado de volta abre a prévia em Administrar (para o administrador).
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await page.locator('#relBtn').click();
  await page.waitForSelector('#envdlg[open]');
  assert.ok(await page.locator('#relPrompt').isVisible(), 'o quadro do prompt aparece');
  await page.locator('#copyPrompt').click();
  await page.waitForFunction(() => document.querySelector('#copyPrompt').textContent === 'Prompt copiado');
  const copiado = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(copiado.startsWith('Você vai organizar um relato de família'), 'o prompt foi copiado');
  assert.ok(copiado.includes('=== LOTE ==='), 'com as partes do arquivo');
  await page.fill('#rdText', '=== FICHA ===\n- ID: 2026-01-01_teste\n=== LOTE ===\nAção,Pessoa,Campo,Valor,Fonte,Confiança\nNOTA,Leo Teste,lembrança,Gostava de pescar,Teste,Relato direto\n');
  await page.locator('#envdlg button[type=submit]').click();
  await page.waitForSelector('#adlg[open] #relApply');
  assert.equal(await page.locator('#envdlg').evaluate(d => d.open), false, 'só um diálogo aberto por vez');
  await page.locator('#relApply').click();
  await page.waitForSelector('#relClose');
  await page.locator('#adlg .closeDlg').first().click();
  await page.waitForFunction(() => document.querySelector('#adlg').open === false);

  // Página de entrada (/comecar): cabeçalho com Entrar, chamada, três cartões e rodapé.
  // No computador os cartões ficam lado a lado; no celular, empilhados, sem rolagem para o lado.
  const lp = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  lp.on('pageerror', e => errors.push('comecar: ' + e.message));
  await lp.goto(base + '/comecar');
  assert.equal(await lp.locator('.lphead a.lpenter').getAttribute('href'), '/entrar');
  assert.equal(await lp.locator('.lpcard').count(), 3, 'três cartões');
  assert.ok(await lp.locator('#historia h2').isVisible(), 'seção da história aparece');
  assert.ok(await lp.locator('.lpfooter').isVisible(), 'rodapé aparece');
  const tops = await lp.locator('.lpcard').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1, 'no computador os cartões ficam na mesma linha: ' + tops);
  await lp.setViewportSize({ width: 360, height: 800 });
  const lefts = await lp.locator('.lpcard').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
  const tops2 = await lp.locator('.lpcard').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(lefts).size, 1, 'no celular os cartões ficam empilhados');
  assert.ok(tops2[0] < tops2[1] && tops2[1] < tops2[2], 'um embaixo do outro');
  assert.ok(await lp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sem rolagem para o lado no celular');
  // O botão principal leva ao formulário de pedido, que continua funcionando.
  await lp.locator('.lpcta').click();
  await lp.fill('#bookform [name=name]', 'Maria Teste');
  await lp.fill('#bookform [name=email]', 'maria@ex.com');
  await lp.fill('#bookform [name=family]', 'Família Teste');
  await lp.check('#bookform [name=consent]');
  await lp.locator('#bookBtn').click();
  await lp.waitForSelector('#bookOk:not([hidden])');
  await lp.close();

  // Sem conta, o endereço principal mostra a página de entrada. "Entrar" leva ao formulário; depois de
  // entrar, a árvore aparece e o endereço volta a ser o principal. "Sair" volta para a página de entrada.
  const fresh = await browser.newContext();
  const fp = await fresh.newPage();
  fp.on('pageerror', e => errors.push('entrar: ' + e.message));
  await fp.goto(base + '/');
  await fp.waitForSelector('body.landing .lpcard');
  await fp.locator('.lphead a.lpenter').click();
  await fp.waitForSelector('#auth:not([hidden]) #authForm');
  await fp.fill('#authForm [name=email]', 'leo@ex.com');
  await fp.fill('#authForm [name=password]', 'senha-forte-1');
  await fp.locator('#authBtn').click();
  await fp.waitForSelector('#main:not([hidden])');
  assert.equal(new URL(fp.url()).pathname, '/', 'depois de entrar o endereço é o principal');
  await fp.goto(base + '/');
  await fp.waitForSelector('#main:not([hidden])');
  await fp.locator('#logoutBtn').click();
  await fp.waitForSelector('body.landing .lpcard');
  await fresh.close();

  assert.deepEqual(errors, [], 'sem erros de JavaScript na página: ' + errors.join(' | '));

  console.log('OK: navegador de verdade — clicar num parente, voltar, editar e trocar senha, enviar uma conversa preparada pela IA, página de entrada no computador e no celular, sem travar nem erro de JS');
  await browser.close();
  server.close(); fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
})().catch(async e => {
  console.error('FALHOU:', e.stack);
  try { server.close(); } catch {}
  process.exit(1);
});
