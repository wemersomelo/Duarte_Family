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
Object.assign(process.env, { DATA_DIR: dir, SMTP_HOST: 'test', SMTP_USER: 'site@ex.com', SMTP_PASS: 'x', GEOCODER: 'off', PERGUNTA_TIPO: 'pais' });
const { app, db } = require('../server');
const T = require('../public/blog-texto');
const server = app.listen(0);
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

// Mapa, fotos, cozinha, conta etc. ficam no menu do topo: abre o menu e toca na opção.
async function abrirInfo(pg, sempre) { if (!sempre && await pg.locator('#slip [data-xlfam]').isVisible()) return; await pg.locator('#slip [data-drop="acMais"]').click(); await pg.locator('#slip [role=menuitem][data-act="fichainfo"]').click(); await pg.locator('#fichaInfo').waitFor(); }
async function doMenu(pg, sel) { await pg.locator('#menuBtn').click(); await pg.locator(sel).click(); }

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
  const wilsa = await post('/api/people', { name: 'Maria Wilsa Teste' });
  await fetch(base + '/api/people/' + leo.id, { method: 'PUT', headers, body: JSON.stringify({ fatherId: pai.id }) });
  await fetch(base + '/api/people/' + pai.id, { method: 'PUT', headers, body: JSON.stringify({ fatherId: avo.id }) });
  await fetch(base + '/api/people/' + pai.id, { method: 'PUT', headers, body: JSON.stringify({ birth: '21/12/1940', birthPlace: 'Ubá, MG' }) });
  return { sid, ids: { leo: leo.id, pai: pai.id, avo: avo.id, wilsa: wilsa.id } };
}

(async () => {
  const { sid, ids } = await setupData();
  // Microfone de mentira (o Chrome gera um apito), para testar o "Contar falando" sem ninguém falar.
  const browser = await chromium.launch({ args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const context = await browser.newContext();
  await context.addCookies([{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/' }]);
  // Voz de mentira: guarda o que o site mandou falar, em vez de falar de verdade.
  await context.addInitScript(() => {
    window.__said = []; window.__caps = [];
    window.SpeechSynthesisUtterance = function (t) { this.text = t; };
    // Reconhecimento de voz de mentira: cada start() usa a próxima "fala" da fila (lista de palpites, ou um erro).
    window.__falas = [];
    window.SpeechRecognitionPhrase = class { constructor(phrase, boost) { this.phrase = phrase; this.boost = boost; } };
    window.SpeechRecognition = window.webkitSpeechRecognition = class { phrases = []; start() { window.__frases = this.phrases.map(f => f.phrase); const f = window.__falas.shift(); setTimeout(() => { if (Array.isArray(f)) this.onresult({ results: [f.map(t => ({ transcript: t }))] }); else if (f !== 'silencio') this.onerror({ error: f || 'no-speech' }); this.onend(); }, 0); } abort() { this.onerror({ error: 'aborted' }); this.onend(); } };
    Object.defineProperty(window, 'speechSynthesis', { value: { speak: u => { window.__said.push(u.text); setTimeout(() => { if (u.onstart) u.onstart(); window.__caps.push([...document.querySelectorAll('.lendo')].map(e => e.textContent.trim()).join(' + ') + ' | ' + u.text); if (u.onend) u.onend(); }, 0); }, cancel() {}, getVoices: () => [{ lang: 'pt-BR', name: 'teste' }] } });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(base + '/');
  await page.waitForSelector('#fig button[data-id]');
  // O logo do cabeçalho tem o mesmo formato (círculo creme) nos três temas.
  const logoForma = [];
  for (const t of ['light', 'dark', 'green']) logoForma.push(await page.evaluate(t => { document.documentElement.dataset.theme = t; const c = getComputedStyle(document.querySelector('.hlogo')); return [c.borderRadius, c.width, c.backgroundColor].join(' '); }, t));
  assert.ok(logoForma.every(x => x === logoForma[0]), 'logo igual em todos os temas: ' + logoForma.join(' | '));
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');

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
  await doMenu(page, '#pwBtn');
  await page.waitForSelector('#pdlg[open]');
  assert.equal(await page.locator('#pdlg h2').textContent(), 'Minha conta');
  assert.equal(await page.locator('#pdlg h3').first().textContent(), 'Trocar senha');
  await page.locator('#pdlg .closeDlg').click();
  await page.waitForFunction(() => document.querySelector('#pdlg').open === false);

  // Texto ao lado do logo (nome, linha e família) centralizado, um embaixo do outro.
  const centro = await page.evaluate(() => ['#title', '.hline', '#hsub'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return Math.round(r.left + r.width / 2); }));
  assert.ok(Math.max(...centro) - Math.min(...centro) <= 3, 'texto do logo centralizado: ' + centro);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#hsub')).textAlign), 'center');

  // "Enviar conversa": o passo a passo abre, "Copiar prompt" põe o prompt inteiro na área de
  // transferência, e o texto colado de volta abre a prévia em Administrar (para o administrador).
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await doMenu(page, '#relBtn');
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

  // Ouvir: cada parte tem um alto-falante. Tocar faz o celular ler o que está ali, com as datas
  // do jeito que se fala. Na seção recolhível (tios, primos), tocar no alto-falante não abre nem fecha.
  const said = async sel => { await page.evaluate(() => { window.__said = []; }); await page.locator(sel).first().click(); await page.waitForFunction(() => window.__said.length > 0); return page.evaluate(() => window.__said.join(' ')); };
  // Microfone do site: o reconhecimento devolve vários palpites ("maria vil sa", "Maria Vilza"...);
  // a busca usa todos, mostra a pessoa com alto-falante e lê em voz alta quem achou.
  await page.evaluate(() => { window.__falas = [['maria vil sa', 'Maria Vilza', 'Maria Wilsa']]; window.__said = []; });
  await page.locator('#qMic').click();
  await page.waitForFunction(() => window.__said.some(t => /Achei esta pessoa/.test(t)));
  assert.deepEqual(await page.locator('#results [data-hit]').evaluateAll(bs => bs.map(b => b.dataset.hit)), [ids.wilsa], 'achou pelos palpites do microfone');
  await page.waitForFunction(() => window.__said.join(' ').includes('Maria Wilsa Teste.'));
  assert.match(await page.evaluate(() => window.__said.join(' ')), /Toque na pessoa certa/);
  assert.match(await said('#results .hit .say'), /^Maria Wilsa Teste\.$/, 'alto-falante de cada nome');
  assert.equal(await page.locator('#results').isVisible(), true, 'ouvir um nome não fecha a lista');
  // Os nomes do livro vão para o reconhecimento de voz, que passa a preferir esses nomes.
  const frases = await page.evaluate(() => window.__frases);
  assert.ok(frases.includes('Wilsa'), 'nomes do livro na lista de frases');
  assert.ok(frases.every(f => !/\s/.test(f)), 'só palavras soltas, nunca o nome completo: ' + frases.filter(f => /\s/.test(f)));
  // O reconhecimento trocou o nome por palavras comuns ("valsa", "Beyoncé"): oferece o nome mais parecido.
  // Se a escuta com a lista de nomes falhar (aqui: termina calada, sem erro), escuta de novo sem ela.
  await page.evaluate(() => { window.__falas = ['silencio', ['Beyoncé', 'valsa']]; window.__said = []; });
  await page.locator('#qMic').click();
  await page.waitForFunction(() => window.__said.some(t => /Achei/.test(t)));
  assert.equal(await page.locator('#results [data-hit]').first().getAttribute('data-hit'), ids.wilsa, 'valsa leva a Wilsa');
  assert.match(await page.locator('#results .simhead').first().textContent(), /Ouvi “Beyoncé”. Será uma destas pessoas/);
  assert.deepEqual(await page.evaluate(() => window.__frases), [], 'sem lista de nomes depois da recusa');
  // "Maria Wilsa" ouvido como "Maria Gilson": a lista não fica vazia, Maria Wilsa vem primeiro.
  await page.evaluate(() => { window.__falas = [['maria gilson', 'Maria Gilson']]; window.__said = []; });
  await page.locator('#qMic').click();
  await page.waitForFunction(() => window.__said.some(t => /Achei/.test(t)));
  assert.equal(await page.locator('#results [data-hit]').first().getAttribute('data-hit'), ids.wilsa, 'maria gilson leva a Maria Wilsa');
  // Sem a lista, terminar calado avisa: nunca fica sem resposta.
  await page.evaluate(() => { window.__falas = ['silencio']; window.__said = []; });
  await page.locator('#qMic').click();
  await page.waitForFunction(() => window.__said.some(t => /Não ouvi nada/.test(t)));
  // Erro desconhecido: com a lista, escuta de novo sem ela; sem a lista, mostra o código (para mandar a foto).
  await page.evaluate(() => { window.__falas = ['bad-grammar', 'bad-grammar']; window.__said = []; });
  await page.locator('#qMic').click();
  await page.waitForFunction(() => window.__said.some(t => /código: bad-grammar/.test(t)));
  // Ninguém parecido: avisa falando.
  await page.evaluate(() => { window.__falas = [['Xuxa Bezerra']]; window.__said = []; });
  await page.locator('#qMic').click();
  await page.waitForFunction(() => window.__said.some(t => /Não achei ninguém com o nome Xuxa Bezerra/.test(t)));
  // Microfone bloqueado: explica.
  await page.evaluate(() => { window.__falas = ['not-allowed']; window.__said = []; });
  await page.locator('#qMic').click();
  await page.waitForFunction(() => window.__said.some(t => /não deixou usar o microfone/.test(t)));
  await page.goto(base + '/#' + encodeURIComponent(ids.pai));
  await page.waitForFunction(n => document.querySelector('#slip h3.person')?.textContent.includes(n), 'Pai Teste');
  const ficha = await said('#slip [data-say="person"]');
  assert.match(ficha, /Esta é a ficha de Pai Teste/);
  assert.match(ficha, /Nasceu em 21 de dezembro de 1940, em Ubá, MG/, 'data falada por extenso: ' + ficha);
  assert.match(await said('#kin [data-say="kin:pais"]'), /Os pais de Pai são: Avô Teste/);
  // Legenda: a frase lida aparece em negrito, com o nome da parte em cima; some quando acaba.
  // Marcador: enquanto lê, o pedaço da página que está sendo lido fica marcado; some quando acaba.
  await page.waitForFunction(() => window.__caps.includes('Avô Teste | Avô Teste.'), null, { timeout: 5000 });
  await page.waitForFunction(() => window.__caps.some(c => c.startsWith('Pais') && c.endsWith('| Os pais de Pai são:')));
  await page.waitForFunction(() => !document.querySelector('.lendo'));
  await said('#slip [data-say="person"]');
  await page.waitForFunction(() => window.__caps.some(c => /^Nascimento \+ 21\/12\/1940 \+ Local \+ Ubá, MG \| Nasceu em 21 de dezembro/.test(c)), null, { timeout: 5000 }).catch(async e => { throw new Error('marcador da ficha: ' + await page.evaluate(() => window.__caps.join(' / '))); });
  assert.match(await said('#kin [data-say="kin:filhos"]'), /Leo Teste/);
  const fold = page.locator('#kin details.kfold').first();
  if (await fold.count()) { const aberto = await fold.evaluate(d => d.open); await said('#kin .kfoldbox > .say'); assert.equal(await fold.evaluate(d => d.open), aberto, 'o alto-falante não abre a seção'); }
  // O alto-falante que explica o site fica dentro de "Como usar o site" (no Menu).
  await doMenu(page, '#howBtn');
  assert.match(await said('#howdlg [data-say="how"]'), /árvore da família.*Clique em uma pessoa/);
  await page.locator('#howdlg .closeDlg').click();
  // O da busca fica dentro do campo de procurar.
  assert.ok(await page.evaluate(() => { const a = document.querySelector('#q').getBoundingClientRect(), b = document.querySelector('[data-say="search"]').getBoundingClientRect(); return b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom; }), 'alto-falante da busca dentro do campo');
  assert.match(await said('[data-say="search"]'), /toque no microfone ao lado e fale o nome/);
  assert.match(await said('[data-say="chart"]'), /Esta é a árvore de Pai/);
  // Busca pelo som: o microfone do teclado escreveu "Vilza", mas na árvore é "Wilsa".
  await page.fill('#q', 'Maria Vilza');
  await page.waitForSelector('#results .simhead');
  assert.match(await page.locator('#results .simhead').textContent(), /Não achei “Maria Vilza” escrito assim/);
  assert.deepEqual(await page.locator('#results [data-hit]').evaluateAll(bs => bs.map(b => b.dataset.hit)), [ids.wilsa], 'só a Maria Wilsa, não as outras pessoas');
  await page.fill('#q', 'Teste');
  await page.waitForFunction(() => document.querySelectorAll('#results [data-hit]').length >= 4);
  // Ordem por proximidade: o nome igual ao digitado vem primeiro (antes era em ordem alfabética).
  await page.fill('#q', 'Pai Teste');
  await page.waitForFunction(id => document.querySelector('#results [data-hit]')?.dataset.hit === id, ids.pai);
  await page.fill('#q', 'Maria Vilza');
  await page.locator('#results [data-hit]').first().click();
  await page.waitForFunction(n => document.querySelector('#slip h3.person')?.textContent.includes(n), 'Maria Wilsa');
  await page.goto(base + '/#' + encodeURIComponent(ids.pai));
  await page.waitForFunction(n => document.querySelector('#slip h3.person')?.textContent.includes(n), 'Pai Teste');
  assert.ok(await page.locator('#slip .say').first().evaluate(b => b.getBoundingClientRect().width >= 30), 'alto-falante com tamanho para o dedo');

  // Contar falando: grava pelo microfone, ouve, envia. Vai para o administrador, que guarda na ficha.
  await page.locator('#slip [data-act="voice"]').click();
  await page.waitForSelector('#voicedlg[open]');
  assert.ok(await page.evaluate(() => ['#voicedlg', '#envdlg'].every(q => parseFloat(getComputedStyle(document.querySelector(q)).paddingLeft) >= 16)), 'Contar falando e Enviar conversa com margem');
  assert.equal(await page.locator('#vcPerson').inputValue(), ids.pai, 'já vem com a pessoa da ficha');
  assert.match(await said('#voicedlg [data-say="dlg:voice"]'), /Toque no botão Gravar/);
  await page.locator('#vcRec').click();
  await page.waitForFunction(() => document.querySelector('#vcTime').textContent === '0:02', null, { timeout: 8000 });
  await page.locator('#vcRec').click();
  await page.waitForSelector('#vcDone:not([hidden])');
  assert.ok(await page.locator('#vcPlay').evaluate(a => a.src.startsWith('blob:')), 'dá para ouvir antes de enviar');
  await page.locator('#vcSend').click();
  await page.waitForSelector('#vcOk:not([hidden])');
  await page.locator('#voicedlg .closeDlg').click();
  await doMenu(page, '#adminBtn');
  // Seções de Administrar em ordem alfabética (pedido do Leo, dez/2026).
  // Agora em quatro grupos (pedido do Leo, 24/12/2026), cada grupo em ordem alfabética.
  { const grupos = await page.evaluate(() => { const g = []; for (const el of document.querySelectorAll('#adlg .agrupo, #adlg .asec')) { if (el.matches('.agrupo')) g.push({ t: el.textContent.trim(), s: [] }); else g[g.length - 1].s.push(el.querySelector('summary').firstChild.textContent.trim()); } return g; });
    assert.deepEqual(grupos.map(g => g.t), ['Precisa de você', 'Pessoas e acesso', 'Histórias e pesquisa', 'Guardar e publicar'], 'grupos de Administrar');
    for (const g of grupos) assert.deepEqual(g.s, [...g.s].sort((a, b) => a.localeCompare(b, 'pt-BR')), 'em ordem alfabética dentro de ' + g.t + ': ' + g.s.join(' | ')); }
  await page.waitForSelector('#audList audio');
  assert.equal(await page.locator('#audCount').textContent(), '(1 nova)');
  assert.ok(await page.locator('.asec[data-sec="relatos"]').evaluate(d => d.open), 'a seção abre sozinha quando chega gravação');
  await page.locator('#audList [data-audficha]').click();
  await page.waitForSelector('#audList >> text=já está na ficha');
  // Gravou algo: aparece o aviso rápido, dentro da janela aberta (senão ficaria atrás dela).
  await page.waitForSelector('#adlg #toast.entra');
  assert.match(await page.locator('#toast').textContent(), /Pronto/);
  // Fechar sempre à vista: rolando Administrar até o fim, o Fechar continua na tela.
  await page.evaluate(() => document.querySelectorAll('#adlg details.asec').forEach(d => { d.open = true; }));
  await page.evaluate(() => { const d = document.querySelector('#adlg'); d.scrollTop = d.scrollHeight; });
  assert.ok(await page.evaluate(() => { const b = document.querySelector('#adlg .closeDlg'), r = b.getBoundingClientRect(), d = document.querySelector('#adlg').getBoundingClientRect(); return d.bottom - d.top < document.querySelector('#adlg').scrollHeight && r.top >= d.top - 1 && r.bottom <= d.bottom + 1; }), 'Fechar de Administrar à vista depois de rolar');
  await page.evaluate(() => { document.querySelectorAll('#adlg details.asec').forEach(d => { d.open = d.dataset.sec === 'relatos'; }); document.querySelector('#adlg').scrollTop = 0; });
  await page.locator('#audList [data-auddone]').click();
  await page.waitForFunction(() => document.querySelector('#audCount').textContent === '');
  // Já passada: fica minimizada numa linha; tocar abre e "Minimizar" fecha de novo (pedido do Leo).
  await page.waitForSelector('#audList details.feito:not([open])');
  assert.ok(await page.locator('#audList details.feito audio').isHidden(), 'gravação já passada aparece minimizada');
  await page.locator('#audList details.feito > summary').click();
  assert.ok(await page.locator('#audList details.feito audio').isVisible(), 'tocar abre');
  await page.locator('#audList [data-minimizar]').click();
  assert.ok(await page.locator('#audList details.feito audio').isHidden(), 'Minimizar fecha de novo');
  // Pesquisa genealógica: o avô não tem pai nem mãe; abre as fontes e marca uma como encontrada.
  await page.locator('.asec[data-sec="pesquisa"] summary').click();
  await page.locator(`#pesqList [data-pesqopen="${ids.avo}"]`).click();
  await page.waitForSelector('#pesqdlg[open] [data-fonte="familysearch"]');
  assert.ok(await page.locator('#pesqTitle').evaluate(h => h.getBoundingClientRect().left - h.closest('dialog').getBoundingClientRect().left >= 12), 'janela da pesquisa tem margem, o texto não encosta na borda');
  assert.match(await page.locator('#pesqdlg [data-fonte="familysearch"] a').getAttribute('href'), /familysearch\.org\/search\/record\/results\?q\.givenName=Av/);
  await page.locator('#pesqdlg [data-pesqstatus="familysearch"]').selectOption('encontrado');
  await page.waitForSelector('#pesqList >> text=1 fonte(s) com resultado');
  await page.locator('#pesqdlg .closeDlg').click();
  await page.locator('#adlg .closeDlg').first().click();
  await page.waitForSelector('#slip ul.audios audio');
  // Na anotação: quem prefere falar acha o botão ali mesmo.
  await page.locator('#slip [data-drop="acAdd"]').click();
  await page.locator('#slip [data-act="memory"]').click();
  await page.waitForSelector('#ndlg[open] #nVoiceBtn');
  await page.locator('#nVoiceBtn').click();
  await page.waitForSelector('#voicedlg[open]');
  assert.equal(await page.locator('#ndlg').evaluate(d => d.open), false, 'só um diálogo aberto por vez');
  await page.locator('#voicedlg .closeDlg').click();

  // Subtítulos da ficha com alto-falante (Pais, Cônjuge, Filhos, Irmãos, Tios, Primos) em letra maior, para enxergar melhor.
  const subt = await page.evaluate(() => [...document.querySelectorAll('#kin h4, #kin .kfold > summary')].filter(h => h.querySelector('.say')).map(h => [h.textContent.trim().split(/\s/)[0], parseFloat(getComputedStyle(h).fontSize)]));
  assert.ok(subt.length >= 4 && subt.every(([, px]) => px >= 16), 'subtítulos com alto-falante em letra maior: ' + JSON.stringify(subt));
  // Ficha com os botões em menus curtos (pedido do Leo, dez/2026): à vista só "+ Acrescentar",
  // "Contar falando", "Editar" e "Mais"; o resto aparece ao tocar, em grupos.
  const vistos = await page.evaluate(() => [...document.querySelectorAll('#slip .fichaacoes > button, #slip .fichaacoes > .drop > button')].filter(b => b.offsetParent).map(b => b.textContent.trim()));
  assert.deepEqual(vistos, ['+ Acrescentar', 'Contar falando', 'Editar', 'Mais'], 'botões à vista na ficha: ' + JSON.stringify(vistos));
  assert.ok(await page.locator('#slip [data-act="note"]').isHidden(), 'opções de acrescentar escondidas até tocar');
  await page.locator('#slip [data-drop="acAdd"]').click();
  const opcoesAdd = await page.evaluate(() => [...document.querySelectorAll('#acAdd .mgrupo')].map(g => [g.querySelector('.mtit').textContent, ...[...g.querySelectorAll('button')].map(b => b.textContent)]));
  assert.deepEqual(opcoesAdd[0], ['Sobre esta pessoa', 'Informação', 'Lembrança', 'Fotos e documentos', 'Vídeo ou link', 'Outra versão']);
  assert.equal(opcoesAdd[1][0], 'Parentes'); assert.ok(opcoesAdd[1].includes('Filho ou filha') && opcoesAdd[1].includes('Cônjuge'));
  // Abrir o "Mais" fecha o "+ Acrescentar"; Esc fecha e devolve o foco.
  await page.locator('#slip [data-drop="acMais"]').click();
  assert.ok(await page.locator('#acAdd').isHidden() && await page.locator('#acMais').isVisible(), 'um menu da ficha por vez');
  assert.ok(await page.locator('#acMais [data-act="crosslink"]').isVisible());
  // "Esta pessoa está duplicada?" fica no Mais, logo abaixo de "outro livro" (pedido do Leo); tocar mostra a escolha.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#acMais button')].map(b => b.dataset.act)).then(a => a.slice(0, 2)), ['crosslink', 'dupshow']);
  assert.ok(await page.locator('#dupBox').isHidden(), 'escolha de duplicado escondida até tocar');
  await page.locator('#acMais [data-act="dupshow"]').click();
  assert.ok(await page.locator('#dupBox [data-mergesel]').isVisible(), 'tocar em duplicada mostra a escolha da outra ficha');
  assert.ok(await page.locator('#acMais').isHidden(), 'o menu fecha');
  await page.locator('#slip [data-drop="acMais"]').click();
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#acMais').isHidden(), 'Esc fecha o menu da ficha');
  // A lista de pessoas chega fechada; "Ver a lista" abre e "Esconder a lista" fecha (pedido do Leo, 22/12/2026).
  assert.ok(await page.locator('#index').isHidden() && await page.locator('#allBtn').isHidden(), 'lista de pessoas começa fechada');
  await page.locator('#listaBtn').click();
  assert.ok(await page.locator('#index [data-go]').first().isVisible(), '"Ver a lista" mostra os nomes');
  assert.equal(await page.locator('#listaBtn').getAttribute('aria-expanded'), 'true');
  await page.locator('#listaBtn').click();
  assert.ok(await page.locator('#index').isHidden(), '"Esconder a lista" fecha de novo');
  // Ficha mais limpa (pedido do Leo): "Registrado por" fica em Mais > "Sobre esta ficha"; as permissões, nos três pontinhos.
  assert.ok(await page.locator('#slip .by').isHidden(), '"Registrado por" não fica à vista');
  await page.locator('#slip [data-drop="acMais"]').click();
  await page.locator('#acMais [data-act="fichainfo"]').click();
  assert.ok(await page.locator('#fichaInfo .by').isVisible(), 'Sobre esta ficha mostra quem registrou');
  await page.locator('#fichaInfo [data-act="fichainfo"]').click();
  assert.ok(await page.locator('#fichaInfo').isHidden(), 'Minimizar esconde de novo');
  if (await page.locator('#slip .perfilbtn').count()) {
    await page.locator('#slip .perfilbtn').click();
    assert.ok(await page.locator('#perfilCfg').isVisible() && /Foto de perfil|Pais e avós|veem/.test(await page.locator('#perfilCfg').textContent()), 'três pontinhos mostram as permissões juntas');
    await page.locator('#perfilCfg [data-act="perfilcfg"]').click();
    assert.ok(await page.locator('#perfilCfg').isHidden(), 'Fechar esconde as permissões');
  }
  // No celular, o menu da ficha cabe na tela.
  { const vp0 = page.viewportSize(); await page.setViewportSize({ width: 320, height: vp0.height });
    for (const id of ['acAdd', 'acMais']) { await page.locator(`#slip [data-drop="${id}"]`).click(); const r = await page.locator('#' + id).evaluate(e => { const r = e.getBoundingClientRect(); return [r.left, r.right, innerWidth]; }); assert.ok(r[0] >= 0 && r[1] <= r[2], `menu ${id} dentro da tela no celular: ` + r); await page.keyboard.press('Escape'); }
    await page.setViewportSize(vp0); }
  // Botões da ficha todos no mesmo padrão.
  const padrao = await page.evaluate(() => [...document.querySelectorAll('#slip .fichaacoes > button, #slip .fichaacoes > .drop > button')].map(b => { const c = getComputedStyle(b); return [c.height, c.fontSize, c.borderRadius].join(' '); }));
  assert.ok(padrao.length && padrao.every(x => x === padrao[0]), 'botões da ficha iguais: ' + JSON.stringify(padrao));
  // Em cada tema, o título da pergunta da semana se lê bem (contraste de pelo menos 4,5).
  await page.waitForSelector('#pergunta:not([hidden])');
  const contraste = (pg, fgSel, bgSel) => pg.evaluate(([fgSel, bgSel]) => {
    const rgb = s => s.match(/[\d.]+/g).map(Number);
    const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
    const mix = (top, under) => top.length > 3 ? top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3])) : top;
    const fg = rgb(getComputedStyle(document.querySelector(fgSel)).color);
    const bg = mix(rgb(getComputedStyle(document.querySelector(bgSel)).backgroundColor), rgb(getComputedStyle(document.querySelector('header')).backgroundColor));
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); return (a + .05) / (b + .05);
  }, [fgSel, bgSel]);
  for (const t of ['light', 'dark', 'green']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, t);
    const ct = await contraste(page, '#pgDet summary', '#pergunta');
    assert.ok(ct >= 4.5, `pergunta legível no tema ${t}: contraste ${ct.toFixed(2)}`);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  // Menu do topo (pedido do Leo, dez/2026): tudo o que não é procurar ou adicionar fica num menu só,
  // em grupos. Fechado, só aparece o botão Menu; nada empurra a página para o lado.
  const vp = page.viewportSize();
  const topo = () => page.evaluate(() => ({ larg: document.documentElement.scrollWidth - innerWidth, botao: (r => r.left >= 0 && r.right <= innerWidth)(document.querySelector('#menuBtn').getBoundingClientRect()), painel: document.querySelector('#menuPainel').hidden, altura: document.querySelector('.toprow').getBoundingClientRect().height }));
  for (const w of [1366, 1024, 390, 320]) {
    await page.setViewportSize({ width: w, height: vp.height });
    const t = await topo();
    assert.ok(t.larg <= 0 && t.botao && t.painel, `menu fechado e sem rolar para o lado (${w}px): ` + JSON.stringify(t));
    if (w >= 375) assert.ok(t.altura < 150, `botão Menu na mesma linha do logo (${w}px): ${t.altura}px`);
    // Aberto: os grupos e as opções cabem na tela.
    await page.locator('#menuBtn').click();
    assert.equal(await page.locator('#menuBtn').getAttribute('aria-expanded'), 'true');
    const grupos = await page.evaluate(() => [...document.querySelectorAll('#menuPainel .mgrupo:not([hidden]) .mtit')].map(e => e.firstChild.textContent.trim()));
    assert.deepEqual(grupos, ['A família', 'Ler e aprender', 'Sua conta'], 'grupos do menu');
    const dentro = await page.evaluate(() => [...document.querySelectorAll('#menuPainel button:not([hidden])')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 44; }));
    assert.ok(dentro, `opções do menu inteiras e fáceis de tocar (${w}px)`);
    // Fechar sempre à vista (pedido do Leo): mesmo rolando o menu até o fim, o botão continua na tela.
    await page.evaluate(() => { const m = document.querySelector('#menuPainel'); m.scrollTop = m.scrollHeight; });
    assert.ok(await page.evaluate(() => { const r = document.querySelector('#menuFechar').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height >= 44; }), `Fechar do menu à vista depois de rolar (${w}px)`);
    // Esc fecha e devolve o foco ao botão.
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#menuPainel').isHidden(), 'Esc fecha o menu');
  }
  // Telefone baixinho: o menu não passa da tela e o Fechar fecha.
  await page.setViewportSize({ width: 360, height: 480 });
  await page.locator('#menuBtn').click();
  assert.ok(await page.evaluate(() => document.querySelector('#menuPainel').getBoundingClientRect().bottom <= innerHeight), 'menu cabe na altura da tela');
  await page.evaluate(() => { const m = document.querySelector('#menuPainel'); m.scrollTop = m.scrollHeight; });
  await page.locator('#menuFechar').click();
  assert.ok(await page.locator('#menuPainel').isHidden(), 'Fechar fecha o menu');
  // Tocar fora fecha; tocar no Tema troca o tema sem fechar; outra opção fecha o menu.
  await page.setViewportSize({ width: 1280, height: vp.height });
  await page.locator('#menuBtn').click();
  await page.locator('#chartTitle').click();
  assert.ok(await page.locator('#menuPainel').isHidden(), 'tocar fora fecha o menu');
  await page.locator('#menuBtn').click();
  const tema0 = await page.locator('#themeBtn').textContent();
  await page.locator('#themeBtn').click();
  assert.ok(await page.locator('#menuPainel').isVisible(), 'trocar o tema deixa o menu aberto');
  assert.notEqual(await page.locator('#themeBtn').textContent(), tema0, 'o tema trocou');
  await page.evaluate(() => { try { localStorage.removeItem('tema'); } catch {} document.documentElement.dataset.theme = 'light'; });
  // Blog no menu para quem entrou (pedido do Leo).
  assert.ok(await page.locator('#blogBtn').isVisible(), 'Blog no menu');
  assert.equal((await page.locator('#blogBtn').innerText()).trim(), 'Blog');
  // "Como usar o site" está no menu e abre a explicação numa janela.
  await page.locator('#howBtn').click();
  assert.ok(await page.locator('#menuPainel').isHidden(), 'escolher uma opção fecha o menu');
  assert.ok(await page.locator('#howText').isVisible(), '"Como usar o site" abre a explicação');
  for (const t of ['light', 'dark', 'green']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, t);
    const ct = await page.evaluate(() => { const rgb = s => s.match(/[\d.]+/g).map(Number); const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0); const [a, b] = [lum(rgb(getComputedStyle(document.querySelector('#howText')).color)), lum(rgb(getComputedStyle(document.querySelector('#howdlg')).backgroundColor))].sort((x, y) => y - x); return (a + .05) / (b + .05); });
    assert.ok(ct >= 4.5, `"Como usar o site" legível no tema ${t}: contraste ${ct.toFixed(2)}`);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  // Em categorias, com uma lição para cada coisa (pedido do Leo, 24/12/2026). Chega fechada; o administrador vê tudo.
  assert.deepEqual(await page.locator('#ajuda .asec').evaluateAll(l => l.filter(d => d.offsetParent).map(d => d.querySelector('summary').firstChild.textContent.trim())), ['Começar', 'Pessoas da família', 'Histórias, fotos e documentos', 'Sua conta e quem vê o quê', 'Para o administrador']);
  assert.equal(await page.locator('#ajuda details[open]').count(), 0, 'chega tudo fechado');
  if (process.env.FOTOS) await page.screenshot({ path: process.env.FOTOS + '/ajuda-pc.png' });
  await page.locator('#ajuda [data-cat="historias"] > summary').click();
  await page.locator('#ajuda [data-aj="falando"] > summary').click();
  assert.ok(await page.locator('#ajuda [data-aj="falando"] li').first().isVisible(), 'a lição abre');
  await page.evaluate(() => { window.__said = []; });
  await page.locator('#ajuda [data-aj="falando"] .say').click();
  await page.waitForFunction(() => /Contar falando, sem escrever.*Passo 1: Abra a ficha.*Passo 2: Toque em Gravar/.test(window.__said.join(' ')));
  if (process.env.FOTOS) await page.screenshot({ path: process.env.FOTOS + '/licao-pc.png' });
  await page.setViewportSize({ width: 360, height: 740 });
  assert.ok(await page.evaluate(() => { const d = document.querySelector('#howdlg'); return d.scrollWidth <= d.clientWidth; }), 'as lições cabem no celular');
  await page.evaluate(() => { document.querySelectorAll('#ajuda details').forEach(d => { d.open = true; }); });
  assert.ok(await page.evaluate(() => { const d = document.querySelector('#howdlg'); return d.scrollWidth <= d.clientWidth; }), 'todas abertas, também cabem no celular');
  await page.locator('#howdlg .closeDlg').click();
  // Cada conta vê só o que pode fazer: quem é leitor não vê como adicionar pessoas, nem a parte do administrador.
  const visiveis = async papel => {
    const pg = await context.newPage();
    const trocar = async (rota, muda) => { const r = await rota.fetch(), j = await r.json(); muda(j); await rota.fulfill({ response: r, json: j }); };
    await pg.route('**/api/status', r => trocar(r, j => { j.user.role = papel; }));
    await pg.route('**/api/tree', r => trocar(r, j => { j.me.role = papel; }));
    await pg.goto(base + '/'); await pg.waitForSelector('#fig button[data-id]'); await doMenu(pg, '#howBtn');
    const v = await pg.evaluate(() => [...document.querySelectorAll('#ajuda [data-aj]')].filter(d => !d.closest('[hidden]')).map(d => d.dataset.aj));
    await pg.close(); return v;
  };
  const [leitor, membro, adm] = [await visiveis('viewer'), await visiveis('member'), await visiveis('admin')];
  assert.ok(leitor.includes('lembranca') && !leitor.includes('nova') && !leitor.includes('convidar'), 'leitor');
  assert.ok(membro.includes('nova') && !membro.includes('convidar'), 'membro');
  assert.ok(adm.includes('convidar') && adm.includes('blog'), 'administrador');
  if (process.env.FOTOS) { await page.setViewportSize({ width: 390, height: 780 }); await doMenu(page, '#howBtn'); await page.screenshot({ path: process.env.FOTOS + '/ajuda-cel.png' }); await page.locator('#ajuda [data-cat="pessoas"] > summary').click(); await page.locator('#ajuda [data-aj="paimae"] > summary').click(); await page.screenshot({ path: process.env.FOTOS + '/licao-cel.png' }); await page.locator('#howdlg .closeDlg').click(); }
  await page.setViewportSize({ width: 1280, height: vp.height });
  // No celular, a pergunta da semana fica depois da árvore; no computador, no topo.
  await page.waitForFunction(() => !!document.querySelector('#perguntaTopo #pergunta'), null, { timeout: 3000 }).catch(() => assert.fail('no computador, pergunta no topo'));
  await page.setViewportSize({ width: 390, height: vp.height });
  await page.waitForFunction(() => !!document.querySelector('#perguntaCel #pergunta'), null, { timeout: 3000 }).catch(() => assert.fail('no celular, pergunta depois da árvore'));
  await page.setViewportSize(vp);
  // Chega fechada: só "Pergunta da semana, toque para participar". Abre quem quiser participar.
  assert.ok(await page.locator('#pgText').isHidden() && await page.locator('#pgAnswer').isHidden(), 'pergunta chega fechada');
  assert.match(await page.locator('#pgDet > summary').innerText(), /Pergunta da semana\s+toque para participar/);
  assert.match(await said('[data-say="pergunta"]'), /Pergunta da semana\. Quem era a mãe de Pai Teste\?.*toque em Pergunta da semana para abrir/);
  await page.locator('#pgDet > summary').click();
  assert.ok(await page.locator('#pgText').isVisible() && await page.locator('#pgAnswer').isVisible(), 'abre ao tocar');
  assert.equal(await page.locator('#pgText').textContent(), 'Quem era a mãe de Pai Teste?');
  assert.doesNotMatch(await said('[data-say="pergunta"]'), /para abrir/);
  // "Eu sei, vou contar" abre o formulário só com o que falta (aqui, a mãe); a resposta espera o administrador.
  await page.locator('#pgAnswer').click();
  await page.waitForSelector('#pgdlg[open]');
  assert.equal(await page.locator('#pgdTitle').textContent(), 'Quem era a mãe de Pai Teste?');
  assert.ok(await page.locator('#pgform [name=mae]').isVisible() && await page.locator('#pgform [name=pai]').isHidden(), 'só pergunta o que falta');
  assert.ok(await page.locator('#pgform [name=teller]').inputValue(), 'quem contou já vem com o nome da conta');
  await page.fill('#pgform [name=mae]', 'Mãe Inventada');
  await page.locator('#pgform button[type=submit]').click();
  await page.waitForFunction(() => /O administrador vai conferir: mãe/.test(document.querySelector('#status').textContent));
  assert.equal(await page.locator('#pgdlg').evaluate(d => d.open), false);
  await page.waitForSelector('#slip [data-veruse]');
  assert.match(await page.locator('#slip .versoes').innerText(), /Mãe Inventada.*ligar como mãe/s, 'o administrador liga com um toque');
  db.prepare("DELETE FROM versions WHERE value='Mãe Inventada'").run(); await page.reload(); await page.waitForSelector('#slip [data-act="edit"]');
  await page.waitForSelector('#pergunta:not([hidden])'); await page.locator('#pgDet > summary').click();
  // "Não sei, fechar": some neste aparelho e continua fechada ao recarregar; volta na semana seguinte.
  assert.match(await said('[data-say="pergunta"]'), /Não sei, fechar/);
  await page.locator('#pgFechar').click();
  assert.ok(await page.locator('#pergunta').isHidden(), 'pergunta fechada');
  await page.reload(); await page.waitForSelector('#slip [data-act="edit"]');
  await page.waitForTimeout(300);
  assert.ok(await page.locator('#pergunta').isHidden(), 'continua fechada depois de recarregar');
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pgFechada')) localStorage.setItem(k, '0:' + localStorage.getItem(k).split(':').slice(1).join(':')); });
  await page.reload(); await page.waitForSelector('#pergunta:not([hidden])');
  assert.ok(await page.locator('#pgText').isHidden(), 'na semana seguinte volta, fechada de novo');
  // Semana das lembranças: "O que você se lembra de...?"; "Eu lembro, vou contar" abre "Deixar uma lembrança" em branco.
  const antes = await page.evaluate(() => location.hash);
  process.env.PERGUNTA_TIPO = 'lembranca'; db.prepare("DELETE FROM settings WHERE key LIKE 'pergunta:%'").run();
  db.prepare("UPDATE people SET death='1990' WHERE id=?").run(ids.avo); // precisa de um falecido na família
  await page.reload(); await page.waitForSelector('#pergunta:not([hidden])');
  await page.locator('#pgDet > summary').click();
  assert.match(await page.locator('#pgText').textContent(), /^O que você se lembra de .+\?$/);
  assert.equal(await page.locator('#pgAnswer').textContent(), 'Eu lembro, vou contar');
  assert.equal(await page.locator('#pgFechar').textContent(), 'Não lembro, fechar');
  assert.ok(await page.locator('#pgFill').isVisible(), 'na semana das lembranças, "Completar a ficha" aparece quando falta algo');
  assert.match(await said('[data-say="pergunta"]'), /Se você lembra, toque em Eu lembro, vou contar/);
  await page.locator('#pgAnswer').click();
  await page.waitForSelector('#ndlg[open]');
  assert.equal(await page.locator('#nform [name=text]').inputValue(), '', 'a lembrança começa em branco');
  await page.locator('#ndlg .closeDlg').click();
  process.env.PERGUNTA_TIPO = 'pais'; db.prepare("DELETE FROM settings WHERE key LIKE 'pergunta:%'").run();
  db.prepare("UPDATE people SET death='' WHERE id=?").run(ids.avo);
  await page.goto(base + '/' + antes); await page.reload(); await page.waitForSelector('#slip [data-act="edit"]');

  // Versões da família: guarda a outra versão com quem contou; "usar esta na ficha" troca, e a de antes continua lá.
  await page.locator('#slip [data-drop="acAdd"]').click();
  await page.locator('#slip [data-act="versao"]').click();
  await page.waitForSelector('#verdlg[open]');
  await page.selectOption('#verform [name=field]', 'birth_place');
  await page.fill('#verform [name=value]', 'Cataguases, MG');
  await page.fill('#verform [name=teller]', 'tia Dilma');
  await page.locator('#verform button[type=submit]').click();
  await page.waitForSelector('#slip .versoes');
  assert.match(await page.locator('#slip .versoes').textContent(), /Local de nascimento\s*Na ficha: Ubá, MG\s*Cataguases, MG \(segundo tia Dilma\)/);
  assert.match(await said('#slip [data-say="sec:versoes"]'), /Local de nascimento: Cataguases, MG, segundo tia Dilma/);
  await page.locator('#slip [data-veruse]').click(); await page.locator('#slip [data-veruse]').click();
  await page.waitForFunction(() => /Na ficha: Cataguases, MG \(segundo tia Dilma\)\s*Ubá, MG/.test(document.querySelector('#slip .versoes')?.textContent || ''));

  // Outros apelidos: no formulário, um por linha; aparecem na ficha e a busca acha por qualquer um.
  await page.locator('#slip [data-act="edit"]').click();
  await page.waitForSelector('#dlg[open]');
  await page.fill('#form [name=nicks]', 'Gabiru\nFi de Zé da Venda');
  // Lugares: ao escrever, aparece a lista. Primeiro os lugares da árvore, depois as cidades do Brasil, sem acento tanto faz.
  await page.locator('#form [name=deathPlace]').pressSequentially('catagua');
  await page.waitForSelector('#form .lugares li');
  assert.match(await page.locator('#form .lugares li').first().textContent(), /^Cataguases, MGjá na árvore/);
  await page.fill('#form [name=deathPlace]', 'teofilo ot');
  await page.waitForFunction(() => /Teófilo Otoni, MG/.test(document.querySelector('#form .lugares')?.textContent || ''));
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  assert.equal(await page.inputValue('#form [name=deathPlace]'), 'Teófilo Otoni, MG', 'Enter escolhe a cidade, não salva o formulário');
  assert.equal(await page.locator('#form .lugares').count(), 0);
  assert.ok(await page.evaluate(() => document.querySelector('#dlg').open), 'o formulário continua aberto');
  await page.fill('#form [name=deathPlace]', 'itaipe');
  await page.locator('#form .lugares li', { hasText: 'Itaipé, MG' }).click();
  assert.equal(await page.inputValue('#form [name=deathPlace]'), 'Itaipé, MG', 'tocar na cidade escolhe');
  await page.fill('#form [name=deathPlace]', '');
  await page.locator('#saveBtn').click();
  await page.waitForFunction(() => document.querySelector('#dlg').open === false);
  await page.waitForFunction(() => /Outros apelidos\s*Gabiru, Fi de Zé da Venda/.test(document.querySelector('#slip dl').textContent));
  // Datas: o pai nasceu pelo menos 10 anos antes do filho, e o filho pelo menos 10 anos depois do pai. A lista de anos já começa no limite.
  const putLeo = await fetch(base + '/api/people/' + ids.leo, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: 'sid=' + sid }, body: JSON.stringify({ birth: '1975' }) }); assert.equal(putLeo.status, 200);
  await page.reload(); await page.waitForSelector('#slip [data-act="edit"]');
  await page.evaluate(id => { location.hash = id; }, ids.pai); await page.waitForFunction(() => /Pai Teste/.test(document.querySelector('#slip .phead')?.textContent || ''));
  await page.locator('#slip [data-act="edit"]').click(); await page.waitForSelector('#dlg[open]');
  let anos = await page.$$eval('#birth-y option', o => o.map(x => x.value).filter(Boolean).map(Number));
  assert.equal(Math.max(...anos.filter(y => y !== 1940)), 1965, 'pai: anos até 10 antes do filho nascer');
  assert.ok(anos.includes(1940) && await page.inputValue('#birth-y') === '1940', 'o ano já salvo continua');
  // Data e local lado a lado (nascimento e falecimento)
  const lado = await page.evaluate(() => ['birth', 'death'].map(n => { const a = document.querySelector(`#form [name=${n}]`).closest('.datef').getBoundingClientRect(), b = document.querySelector(`#form [name=${n}Place]`).closest('label').getBoundingClientRect(); return Math.abs(a.top - b.top) < 4 && b.left > a.right - 1; }));
  assert.deepEqual(lado, [true, true], 'data e local na mesma linha');
  const pares = await page.evaluate(() => [['color', 'origin'], ['fatherId', 'motherId']].map(([x, y]) => { const a = document.querySelector(`#form [name=${x}]`).closest('label').getBoundingClientRect(), b = document.querySelector(`#form [name=${y}]`).closest('label').getBoundingClientRect(); return Math.abs(a.top - b.top) < 4 && b.left > a.right - 1; }));
  assert.deepEqual(pares, [true, true], 'cor e origem lado a lado; pai e mãe lado a lado');
  if (await page.locator('#sensHint').isVisible()) assert.ok(await page.evaluate(() => { const h = document.querySelector('#sensHint').getBoundingClientRect(), o = document.querySelector('#form [name=origin]').getBoundingClientRect(), c = document.querySelector('#form [name=color]').getBoundingClientRect(); return h.top >= o.bottom && h.left <= c.left + 1 && h.right >= o.right - 1; }), 'a nota dos dados sensíveis fica embaixo dos dois');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#dlg').open === false);
  await page.evaluate(id => { location.hash = id; }, ids.leo); await page.waitForFunction(() => /Leo Teste/.test(document.querySelector('#slip .phead')?.textContent || ''));
  await page.locator('#slip [data-act="edit"]').click(); await page.waitForSelector('#dlg[open]');
  anos = await page.$$eval('#birth-y option', o => o.map(x => x.value).filter(Boolean).map(Number));
  assert.equal(Math.min(...anos), 1950, 'filho: anos de 10 depois do pai em diante');
  // Falecimento não pode ser antes do nascimento (1975)
  assert.equal(Math.min(...await page.$$eval('#death-y option', o => o.map(x => x.value).filter(Boolean).map(Number))), 1975, 'falecimento a partir do ano de nascimento');
  await page.selectOption('#birth-y', '1980');
  assert.equal(Math.min(...await page.$$eval('#death-y option', o => o.map(x => x.value).filter(Boolean).map(Number))), 1980, 'muda junto com o nascimento');
  assert.equal(await page.$eval('#death-y option:nth-child(2)', o => o.value), '1980', 'a lista de falecimento começa no ano de nascimento e vai subindo');
  await page.selectOption('#death-y', '1990');
  assert.equal(Math.max(...await page.$$eval('#birth-y option', o => o.map(x => x.value).filter(Boolean).map(Number))), 1990, 'e o nascimento não passa do falecimento');
  await page.selectOption('#death-y', ''); await page.selectOption('#birth-y', '1975');
  await page.selectOption('#form [name=fatherId]', '');
  assert.equal(Math.min(...await page.$$eval('#birth-y option', o => o.map(x => x.value).filter(Boolean).map(Number))), 1700, 'sem pai escolhido, a lista volta a ser completa');
  await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#dlg').open === false);
  await page.evaluate(id => { location.hash = id; }, ids.pai); await page.waitForFunction(() => /Pai Teste/.test(document.querySelector('#slip .phead')?.textContent || ''));
  // Relações: mais de uma família, cada uma com o seu tipo; solteiro esconde o cônjuge.
  const H = { 'content-type': 'application/json', cookie: 'sid=' + sid };
  for (const b of [{ name: 'Esposa Um', sex: 'f', spouseId: ids.pai, marriage: '1962', marriagePlace: 'Ubá, MG' }, { name: 'Companheira Dois', sex: 'f', spouseId: ids.pai, relation: 'amigados', marriage: '1980' }])
    assert.equal((await fetch(base + '/api/people', { method: 'POST', headers: H, body: JSON.stringify(b) })).status, 200);
  await page.reload(); await page.waitForFunction(() => /Pai Teste/.test(document.querySelector('#slip .phead')?.textContent || ''));
  const kinTxt = await page.locator('#kin').textContent();
  assert.match(kinTxt, /Cônjuges e companheiros/);
  assert.match(kinTxt, /Casados · 1962 · Ubá, MG\s*Esposa Um/);
  assert.match(kinTxt, /Amigados · 1980\s*Companheira Dois/);
  await page.locator('#slip [data-act="edit"]').click(); await page.waitForSelector('#dlg[open]');
  await page.selectOption('#form [name=relation]', 'amigados');
  assert.equal(await page.locator('#unionDateLbl').textContent(), 'Desde quando');
  await page.selectOption('#form [name=relation]', 'solteiro');
  assert.ok(await page.locator('#spouseWrap').isHidden() && await page.locator('#unionWrap').isHidden(), 'solteiro: sem cônjuge');
  await page.selectOption('#form [name=relation]', '');
  assert.ok(await page.locator('#spouseWrap').isVisible());
  await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#dlg').open === false);
  // Estado civil: pessoa nova começa solteira e dá para trocar; cônjuge novo já vem casado; ficha que já existe não muda.
  const civil = () => page.inputValue('#form [name=relation]');
  const naArvore = async nome => (await (await fetch(base + '/api/tree', { headers: H })).json()).people.find(q => q.name === nome);
  const fechar = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#dlg').open === false); };
  await page.locator('#addBtn').click(); await page.waitForSelector('#dlg[open]');
  assert.match(await page.locator('#form label:has([name=relation])').textContent(), /^Estado civil/);
  assert.equal(await civil(), 'solteiro', 'pessoa nova começa solteira');
  assert.ok(await page.locator('#spouseWrap').isHidden(), 'e sem campo de cônjuge');
  await page.selectOption('#form [name=relation]', '');
  assert.ok(await page.locator('#spouseWrap').isVisible(), 'trocou, o campo de cônjuge aparece');
  await fechar();
  await page.locator('#addBtn').click(); await page.waitForSelector('#dlg[open]');
  assert.equal(await civil(), '', 'a troca fica no rascunho');
  await page.locator('#rascDescartar').click(); await page.waitForSelector('#dlg[open]');
  assert.equal(await civil(), 'solteiro', 'descartou, volta ao padrão');
  await page.fill('#form [name=name]', 'Pessoa Civil'); await page.locator('#saveBtn').click();
  await page.waitForFunction(() => /Pessoa Civil/.test(document.querySelector('#slip .phead')?.textContent || ''));
  const { id: civilId, relation: civilRel } = await naArvore('Pessoa Civil');
  assert.equal(civilRel, 'solteiro', 'salva como solteira');
  await page.$eval('#slip [data-act="spouse"]', b => b.click()); await page.waitForSelector('#dlg[open]');
  assert.equal(await civil(), '', 'cônjuge novo não começa solteiro');
  assert.equal(await page.inputValue('#form [name=spouseId]'), civilId);
  await page.fill('#form [name=name]', 'Conjuge Civil'); await page.waitForFunction(() => /Rascunho guardado/.test(document.querySelector('#rascStatus').textContent)); await page.locator('#saveBtn').click();
  await page.waitForFunction(() => /Conjuge Civil/.test(document.querySelector('#kin').textContent));
  await page.locator('#slip [data-act="edit"]').click(); await page.waitForSelector('#dlg[open]'); assert.equal(await civil(), '', 'quem ganhou cônjuge não aparece mais como solteiro'); await fechar();
  await page.goto(base + '/#' + ids.pai); await page.reload(); await page.waitForFunction(() => /Pai Teste/.test(document.querySelector('#slip .phead')?.textContent || ''));
  await page.locator('#slip [data-act="edit"]').click(); await page.waitForSelector('#dlg[open]');
  assert.equal(await civil(), '', 'ficha que já existia continua como estava');
  // Pai e mãe: "+ Adicionar pessoa nova" logo no começo; fora da lista quem não pode ser (descendente, sexo, idade).
  const opcoes = async n => page.$$eval(`#form [name=${n}] option`, o => o.map(x => x.textContent));
  let op = await opcoes('fatherId');
  assert.equal(op[1], '+ Adicionar pessoa nova');
  assert.ok(op.some(t => /Avô Teste/.test(t)), 'o pai de verdade aparece');
  assert.ok(!op.some(t => /Leo Teste|Esposa Um|Companheira Dois/.test(t)), 'nem filho nem mulher na lista de pai: ' + op.join(' | '));
  await page.selectOption('#birth-y', '1700'); await page.selectOption('#birth-y', '1940');
  op = await opcoes('motherId');
  assert.ok(!op.some(t => /Leo Teste|Pai Teste/.test(t)), 'nem o filho nem a própria pessoa na lista de mãe');
  assert.equal(await page.locator('#unionDateLbl').textContent(), 'Data do casamento');
  await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#dlg').open === false);
  // Sem data, o ano é estimado pela família: neto de quem nasceu em 1927 não pode ser pai de quem nasceu em 1933.
  const novo = async b => (await fetch(base + '/api/people', { method: 'POST', headers: H, body: JSON.stringify(b) })).json();
  const flor = await novo({ name: 'Floripes Estimativa', sex: 'f', birth: '1927' });
  const filhoF = await novo({ name: 'Filho Estimativa', sex: 'm', motherId: flor.id });
  await novo({ name: 'Neto Junior Estimativa', sex: 'm', fatherId: filhoF.id });
  const jb = await novo({ name: 'Joao Batista Estimativa', sex: 'm' });
  await novo({ name: 'Filha de JB Estimativa', sex: 'f', fatherId: jb.id, birth: '1933' });
  await page.reload(); await page.waitForSelector('#slip [data-act="edit"]');
  await page.evaluate(id => { location.hash = id; }, jb.id); await page.waitForFunction(() => /Joao Batista Estimativa/.test(document.querySelector('#slip .phead')?.textContent || ''));
  await page.locator('#slip [data-act="edit"]').click(); await page.waitForSelector('#dlg[open]');
  op = await opcoes('fatherId');
  assert.ok(!op.some(t => /Neto Junior|Filho Estimativa/.test(t)), 'nascidos depois de 1937 não podem ser pai de quem tem filha de 1933: ' + op.join(' | '));
  assert.ok(op.some(t => /Avô Teste/.test(t)), 'quem não tem nada contra continua na lista');
  assert.equal(Math.max(...await page.$$eval('#birth-y option', o => o.map(x => x.value).filter(Boolean).map(Number))), 1923, 'e o próprio ano dele vai até 10 antes da filha');
  await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#dlg').open === false);
  // Salvar sempre à vista (preso no fim da janela) e rascunho guardado no aparelho até salvar.
  const vp0 = page.viewportSize(); await page.setViewportSize({ width: 390, height: 700 });
  await page.locator('#slip [data-act="edit"]').click(); await page.waitForSelector('#dlg[open]');
  const salvarVisivel = () => page.evaluate(() => { const r = document.querySelector('#saveBtn').getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0 && r.height > 0; });
  assert.ok(await salvarVisivel(), 'Salvar à vista logo ao abrir');
  await page.locator('#form [name=notes]').scrollIntoViewIfNeeded();
  assert.ok(await salvarVisivel(), 'Salvar à vista no meio da ficha');
  assert.ok(await page.locator('#rascHint').isHidden(), 'sem rascunho, sem aviso');
  await page.fill('#form [name=notes]', 'Contava que veio a pé de Catuji.');
  await page.waitForFunction(() => /Rascunho guardado/.test(document.querySelector('#rascStatus').textContent));
  await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#dlg').open === false);
  await page.reload(); await page.waitForSelector('#slip [data-act="edit"]');
  await page.locator('#slip [data-act="edit"]').click(); await page.waitForSelector('#dlg[open]');
  assert.equal(await page.inputValue('#form [name=notes]'), 'Contava que veio a pé de Catuji.', 'o rascunho volta depois de fechar e recarregar');
  assert.ok(await page.locator('#rascHint').isVisible());
  await page.locator('#rascDescartar').click(); await page.waitForSelector('#dlg[open]');
  assert.equal(await page.inputValue('#form [name=notes]'), '', 'descartar volta ao que estava salvo');
  await page.fill('#form [name=notes]', 'Veio a pé de Catuji.');
  await page.locator('#saveBtn').click(); await page.waitForFunction(() => document.querySelector('#dlg').open === false);
  assert.equal(await page.evaluate(id => Object.keys(localStorage).filter(k => k.startsWith('rascunho') && k.endsWith(':' + id)).length, jb.id), 0, 'depois de salvar, o rascunho some');
  await page.setViewportSize(vp0);
  await page.fill('#q', 'Fi de Zé da Venda');
  await page.waitForFunction(id => document.querySelector('#results [data-hit]')?.dataset.hit === id, ids.pai);
  await page.fill('#q', ''); await page.keyboard.press('Escape');

  // Quem é esse na foto? Põe uma foto sem nome, alguém responde, o administrador põe na ficha.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await doMenu(page, '#fotosBtn');
  await page.waitForSelector('#fotosdlg[open]');
  await page.locator('#fotoAddBox summary').click();
  await page.setInputFiles('#fotoform [name=files]', { name: 'festa.png', mimeType: 'image/png', buffer: png });
  await page.fill('#fotoform [name=caption]', 'Festa em Ubá');
  await page.locator('#fotoform button[type=submit]').click();
  await page.waitForSelector('#fotoList .foto img');
  assert.equal(await page.locator('#fotosBtn').textContent(), 'Quem é esse na foto? (1)');
  await page.locator('#fotoList [data-fotoans] [name=personId]').selectOption(ids.avo);
  await page.fill('#fotoList [data-fotoans] [name=text]', 'É o vô, na festa da igreja');
  await page.locator('#fotoList [data-fotoans] button[type=submit]').click();
  await page.waitForSelector('#fotoList >> text=É o vô, na festa da igreja');
  assert.equal(await page.locator('#fotoList [data-fotolink] [name=personId]').inputValue(), ids.avo, 'o administrador já vê a resposta escolhida');
  await page.locator('#fotoList [data-fotolink] button[type=submit]').click();
  await page.waitForSelector('#fotoList >> text=Nenhuma foto sem nome por enquanto.');
  await page.locator('#fotosdlg .closeDlg').click();

  // Cozinha e ditados: acrescenta uma receita ensinada pela pessoa da ficha; aparece na ficha dela.
  await page.goto(base + '/#' + encodeURIComponent(ids.avo));
  await page.waitForFunction(n => document.querySelector('#slip h3.person')?.textContent.includes(n), 'Avô Teste');
  assert.equal(await page.locator('#slip .docs .doc').count(), 1, 'a foto que era sem nome está na ficha do avô');
  // A legenda das fotos se lê bem nos três temas (contraste de pelo menos 4,5).
  for (const t of ['light', 'dark', 'green']) {
    const cts = await page.evaluate(t => {
      document.documentElement.dataset.theme = t;
      const rgb = s => s.match(/[\d.]+/g).map(Number);
      const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
      return [...document.querySelectorAll('#slip .doc small')].map(e => {
        const [a, b] = [lum(rgb(getComputedStyle(e).color)), lum(rgb(getComputedStyle(e.closest('.doc')).backgroundColor))].sort((x, y) => y - x);
        return [e.textContent, (a + .05) / (b + .05)];
      });
    }, t);
    assert.ok(cts.length, 'a ficha mostra a legenda da foto');
    for (const [txt, ct] of cts) assert.ok(ct >= 4.5, `legenda "${txt}" legível no tema ${t}: contraste ${ct.toFixed(2)}`);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await doMenu(page, '#cozBtn');
  await page.waitForSelector('#cozdlg[open]');
  await page.locator('#cozNew').click();
  await page.fill('#cozform [name=title]', 'Frango da vó Floripes');
  await page.locator('#cozform [name=personId]').selectOption(ids.avo);
  await page.fill('#cozform [name=text]', 'Frango, açafrão e muito alho.');
  await page.locator('#cozform button[type=submit]').click();
  await page.waitForSelector('#cozList .cozi >> text=Frango da vó Floripes');
  await page.locator('#cozdlg .closeDlg').click();
  await page.waitForSelector('#slip [data-coz]');
  await page.locator('#slip [data-coz]').click();
  await page.waitForSelector('#cozdlg[open] .cozi.alvo');

  // Mapa dos lugares: cada cidade das fichas vira um ponto; o caminho mostra de onde veio a família.
  await page.locator('#cozdlg .closeDlg').click();
  const placeIns = db.prepare("INSERT OR REPLACE INTO places(key,name,lat,lon,status,updated_at) VALUES(?,?,?,?,'ok',?)");
  placeIns.run('cataguases mg', 'Cataguases, MG', -21.39, -42.69, new Date().toISOString());
  const putAvo = await fetch(base + '/api/people/' + ids.avo, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: 'sid=' + sid }, body: JSON.stringify({ birthPlace: 'Itaipé, MG' }) }); assert.equal(putAvo.status, 200, await putAvo.text());
  placeIns.run('itaipe mg', 'Itaipé, MG', -17.40, -41.67, new Date().toISOString());
  await page.goto(base + '/#' + encodeURIComponent(ids.pai)); await page.reload(); // só o # mudou: recarrega para pegar o lugar novo
  await page.waitForFunction(n => document.querySelector('#slip h3.person')?.textContent.includes(n), 'Pai Teste');
  await doMenu(page, '#mapBtn');
  await page.waitForSelector('#mapdlg[open] .leaflet-container');
  // Abre em "Linhas da família": a pessoa da ficha é o número 1; toca no pai para seguir a linha.
  await page.waitForSelector('#mapSide .mcard.on .mnum');
  assert.equal(await page.locator('[data-maptab="linhas"]').getAttribute('aria-selected'), 'true');
  assert.match(await page.locator('#mapSide').textContent(), /Ainda não sabemos quem é a mãe de/);
  assert.match(await page.locator('#mapRouteText').textContent(), /Toque no pai ou na mãe/);
  await page.locator(`#mapSide [data-linha="1:${ids.avo}"]`).click();
  await page.waitForFunction(() => document.querySelectorAll('#mapa .mmark').length === 2 && document.querySelector('#mapa path.mlinha'), null, { timeout: 8000 });
  assert.deepEqual(await page.locator('#mapa .mmark').allTextContents().then(t => t.sort()), ['1', '2'], 'cada geração com o seu número');
  const linhaTxt = await page.locator('#mapRouteText').textContent();
  assert.match(linhaTxt, /De onde veio a linha do pai de/);
  assert.match(linhaTxt, /2 Pai.*Avô Teste.*nasceu em Itaipé, MG.*1 .*nasceu em Cataguases, MG/s, 'do mais antigo até a pessoa');
  assert.equal(await page.locator('#mapa path.mlinha').getAttribute('stroke-dasharray'), null, 'dentro do Brasil a linha é cheia');
  // Casamento: ninguém tem lugar de casamento, então o mapa fica sem pontos e o texto diz que não sabemos.
  await page.locator('#mapEv label:has-text("Casamento")').click();
  await page.waitForFunction(() => document.querySelectorAll('#mapa .mmark').length === 0);
  assert.match(await page.locator('#mapRouteText').textContent(), /não sabemos onde casou/);
  await page.locator('#mapEv label:has-text("Nascimento")').click();
  // Tocar no nome do avô no texto abre a ficha dele.
  await page.locator('#mapRouteText [data-go]').first().click();
  await page.waitForFunction(n => !document.querySelector('#mapdlg').open && document.querySelector('#slip h3.person')?.textContent.includes(n), 'Avô Teste');
  await page.goto(base + '/#' + encodeURIComponent(ids.pai)); await page.reload();
  await page.waitForFunction(n => document.querySelector('#slip h3.person')?.textContent.includes(n), 'Pai Teste');
  await doMenu(page, '#mapBtn');
  await page.waitForSelector('#mapdlg[open] #mapSide .mcard');
  // "Todos os lugares": o mapa de antes, com uma bolinha por cidade.
  await page.locator('[data-maptab="todos"]').click();
  assert.ok(await page.locator('#mapSide').isHidden(), 'a árvore de escolher some em Todos os lugares');
  await page.waitForFunction(() => document.querySelectorAll('#mapa path.leaflet-interactive').length >= 2, null, { timeout: 8000 });
  // Sem dizer de que site vem, o OpenStreetMap responde 403 às imagens do mapa.
  await page.waitForSelector('#mapa img.leaflet-tile', { state: 'attached' });
  assert.equal(await page.getAttribute('#mapa img.leaflet-tile', 'referrerpolicy'), 'strict-origin-when-cross-origin', 'imagens do mapa mandam o endereço do site');
  assert.match(await page.locator('#mapInfo').textContent(), /2 lugares da família no mapa/);

  // Enviar como foto: a árvore, o mapa ou os dois. As imagens do mapa são de mentira (o teste não depende da internet).
  const peca = await require('sharp')({ create: { width: 256, height: 256, channels: 3, background: '#cfe3d6' } }).png().toBuffer();
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: peca }));
  // Guarda tudo o que foi escrito na foto, para conferir o que sai (e o que não pode sair) do site.
  await page.evaluate(() => { window.__txt = []; const f = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.__txt.push(t); return f.call(this, t, ...a); }; });
  const pronta = async (n = 1) => { await page.waitForFunction(n => { const l = [...document.querySelectorAll('#efPrevia img')]; return l.length === n && l.every(i => i.naturalWidth > 1000); }, n, { timeout: 10000 }); return page.evaluate(() => window.__txt.splice(0).join(' ')); };
  // Só o símbolo; o nome aparece ao passar o mouse e é lido por quem usa leitor de tela.
  const dica = () => page.locator('#efMapa').evaluate(e => getComputedStyle(e, '::after').visibility);
  await page.mouse.move(0, 0); assert.equal(await dica(), 'hidden');
  await page.locator('#efMapa').hover(); assert.equal(await dica(), 'visible', 'o nome aparece com o mouse em cima');
  assert.equal(await page.locator('#efMapa').getAttribute('aria-label'), 'Enviar como foto');
  await page.locator('#efMapa').click();
  let escrito = await pronta();
  assert.match(escrito, /Os lugares da família/); assert.match(escrito, /OpenStreetMap/, 'o crédito do mapa vai na foto');
  assert.doesNotMatch(escrito, /Teste/, 'o mapa das cidades não leva nome de ninguém');
  assert.ok(await page.locator('#efVivosBox').isHidden(), 'sem nomes, não há o que escolher sobre os vivos');
  await page.locator('#efOque label:has-text("Os dois")').click();
  escrito = await pronta(2);
  assert.match(escrito, /Antepassados de Pai/); assert.doesNotMatch(escrito, /Pai Teste|1940/, 'de quem está vivo, só o primeiro nome');
  await page.locator('#efVivos').check();
  escrito = await pronta(2);
  assert.match(escrito, /Pai Teste/, 'com a licença, o nome completo'); assert.doesNotMatch(escrito, /1940/, 'a data de quem está vivo nunca sai');
  const baixou = page.waitForEvent('download');
  await page.locator('#efOque label:has-text("A árvore")').click(); await pronta();
  await page.locator('#efBaixar').click();
  assert.equal((await baixou).suggestedFilename(), 'arvore-de-pai-teste.png');
  // Na própria janela, as mesmas escolhas do mapa: a linha, os parentes e o que mostrar.
  assert.ok(await page.locator('#efMapaBox').isHidden(), 'só a árvore: não há mapa para escolher');
  await page.locator('#efOque label:has-text("O mapa")').click(); await pronta();
  assert.ok(await page.locator('#efSide').isHidden());
  await page.locator('#efTab label:has-text("Linhas da família")').click();
  await page.waitForFunction(() => /Toque no pai ou na mãe/.test(document.querySelector('#efPrevia').textContent));
  await page.evaluate(() => window.__txt.splice(0));
  await page.locator(`#efSide [data-linha="1:${ids.avo}"]`).click();
  escrito = await pronta();
  assert.match(escrito, /De onde veio a família de Pai/); assert.match(escrito, /Avô Teste, nasceu em Itaipé, MG/, 'o parente escolhido entra no mapa da foto');
  assert.equal(await page.locator(`#mapSide [data-linha="1:${ids.avo}"]`).getAttribute('aria-pressed'), 'true', 'o mapa aberto atrás acompanha');
  // O menu da janela em partes: nenhum nome cortado, nem num celular estreito, e a foto ao lado das escolhas no computador.
  const aoLado = () => page.evaluate(() => { const a = document.querySelector('.efmenu').getBoundingClientRect(), b = document.querySelector('.effoto').getBoundingClientRect(); return b.left >= a.right; });
  assert.ok(await aoLado(), 'no computador, a foto fica ao lado');
  const telaCheia = page.viewportSize(); await page.setViewportSize({ width: 360, height: 740 });
  assert.equal(await aoLado(), false, 'no celular, a foto fica embaixo');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#efdlg .efseg span')].filter(e => e.offsetWidth && e.scrollWidth > e.clientWidth).map(e => e.textContent)), [], 'os nomes cabem nos botões');
  await page.setViewportSize(telaCheia);
  await page.locator('#efEv label:has-text("Casamento")').click();
  await page.waitForFunction(() => /Nesta linha ainda não há lugar de casamento/.test(document.querySelector('#efPrevia').textContent));
  await page.locator('#efEv label:has-text("Nascimento")').click(); await pronta();
  await page.locator(`#efSide [data-linha="0:${ids.pai}"]`).click();
  await page.locator('#efTab label:has-text("Todos os lugares")').click();
  assert.match(await pronta(), /Os lugares da família/);
  await page.locator('#efdlg .closeDlg').click();
  // A linha escolhida no mapa: quem está vivo aparece sem o lugar, a não ser com a licença.
  await page.locator('[data-maptab="linhas"]').click();
  await page.locator(`#mapSide [data-linha="1:${ids.avo}"]`).click();
  await page.evaluate(() => { navigator.canShare = () => true; navigator.share = async d => { window.__enviou = d.files.map(f => f.type + ' ' + f.name); }; });
  await page.locator('#efMapa').click();
  await page.waitForFunction(() => /Nesta linha não há lugar/.test(document.querySelector('#efPrevia').textContent));
  await page.evaluate(() => window.__txt.splice(0)); await page.locator('#efVivos').check();
  escrito = await pronta();
  assert.match(escrito, /Avô, Avô Teste|Pai, Avô Teste, nasceu em Itaipé, MG/); assert.match(escrito, /Pai Teste, nasceu em Cataguases, MG/);
  await page.locator('#efEnviar').click();
  await page.waitForFunction(() => window.__enviou);
  assert.match((await page.evaluate(() => window.__enviou))[0], /^image\/png mapa-/, 'o celular recebe a foto pronta para mandar');
  await page.locator('#efdlg .closeDlg').click();
  // Quem pediu para ocultar os dados não aparece nem com a caixa marcada.
  await page.evaluate(() => document.querySelector('#mapdlg').close());
  const oculto = v => page.evaluate(([id, v]) => fetch('/api/people/' + id + '/private', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: v }) }).then(r => r.status), [ids.avo, v]);
  assert.equal(await oculto(true), 200);
  await page.reload(); await page.waitForSelector('#fig button[data-id]');
  await page.evaluate(() => { window.__txt = []; const f = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.__txt.push(t); return f.call(this, t, ...a); }; });
  await page.locator('#efArvore').click(); await pronta(); await page.locator('#efVivos').check();
  escrito = await pronta();
  assert.match(escrito, /Pessoa viva/); assert.doesNotMatch(escrito, /Avô Teste/, 'quem pediu para ocultar não sai na foto');
  await page.locator('#efdlg .closeDlg').click();
  assert.equal(await oculto(false), 200);
  await page.reload(); await page.waitForSelector('#fig button[data-id]');
  await doMenu(page, '#mapBtn'); await page.waitForSelector('#mapdlg[open] #mapSide .mcard');
  await page.locator('[data-maptab="todos"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#mapa path.leaflet-interactive').length >= 2, null, { timeout: 8000 });
  await page.locator('#mapa path.leaflet-interactive[fill-opacity="0.55"]').first().dispatchEvent('click');
  await page.waitForSelector('#mapa .leaflet-popup [data-go]');
  await page.locator('#mapa .leaflet-popup [data-go]').first().click();
  await page.waitForFunction(() => document.querySelector('#mapdlg').open === false);

  // Livro para imprimir: o administrador abre pelo Administrar.
  await doMenu(page, '#adminBtn');
  assert.equal(await page.locator('#livroLink').getAttribute('href'), '/livro');
  await page.locator('#adlg .closeDlg').first().click();
  const lv = await context.newPage();
  lv.on('pageerror', e => errors.push('livro: ' + e.message));
  await lv.goto(base + '/livro');
  await lv.waitForSelector('#lvPrint');
  assert.match(await lv.locator('.lvcover h1').textContent(), /.+/);
  assert.ok(await lv.locator('.lvp h2:has-text("Pai Teste")').count(), 'a ficha está no livro');
  await lv.close();

  // Blog de dicas: o administrador abre pelo Administrar, escreve com os botões, vê a prévia e publica.
  // Quem não tem conta lê a lista e o texto, e ouve em voz alta, sem rolagem para o lado no celular.
  await doMenu(page, '#adminBtn');
  assert.equal(await page.locator('.asec[data-sec="blog"] a[href="/blog/escrever"]').count(), 1);
  await page.locator('#adlg .closeDlg').first().click();
  const bw = await context.newPage();
  bw.on('pageerror', e => errors.push('blog escrever: ' + e.message));
  bw.on('dialog', d => d.accept(d.type() === 'prompt' ? (/https/.test(d.defaultValue()) ? 'https://www.familysearch.org' : 'Vó Maria') : undefined));
  await bw.goto(base + '/blog/escrever');
  await bw.locator('#bMdFile').setInputFiles({ name: 'primeiro.md', mimeType: 'text/markdown', buffer: Buffer.from('---\ntítulo: "Ocê é fi dequem?"\nsubtítulo: "Por que nasceu o Dequem"\n---\n\n# Ocê é fi dequem?\n\nQuem cresceu em Minas já ouviu essa pergunta.\n') });
  await bw.waitForFunction(() => document.querySelector('#bForm input[name="title"]').value !== '', null, { timeout: 8000 });
  assert.equal(await bw.locator('#bForm input[name="title"]').inputValue(), 'Ocê é fi dequem?', 'arquivo .md abre com o título');
  assert.equal(await bw.locator('#bForm textarea[name="summary"]').inputValue(), 'Por que nasceu o Dequem');
  assert.equal(await bw.locator('#bBody').inputValue(), 'Quem cresceu em Minas já ouviu essa pergunta.');
  await bw.locator('#bNew').click();
  await bw.locator('#bForm input[name="title"]').fill('Como começar a árvore');
  await bw.locator('#bForm textarea[name="summary"]').fill('Converse com os mais velhos e anote tudo.');
  // Escrever vendo o resultado: os botões formatam na tela, e o texto guardado ganha as marcas sozinho.
  await bw.locator('#bVisual').click();
  await bw.keyboard.type('Comece por você e pelos seus pais.'); await bw.keyboard.press('Enter');
  await bw.locator('[data-tool="h2"]').click();
  await bw.keyboard.type('Onde procurar'); await bw.keyboard.press('Enter');
  await bw.keyboard.type('Procure ');
  await bw.locator('[data-tool="b"]').click(); await bw.keyboard.type('certidões'); await bw.locator('[data-tool="b"]').click();
  await bw.keyboard.type('.'); await bw.keyboard.press('Enter');
  await bw.locator('[data-tool="link"]').click(); await bw.keyboard.press('Enter');
  await bw.locator('[data-tool="dica"]').click();
  await bw.keyboard.type('Anote sempre quem contou.');
  assert.equal(await bw.locator('#bVisual h2').textContent(), 'Onde procurar', 'o subtítulo já aparece grande');
  assert.equal(await bw.locator('#bVisual b, #bVisual strong').first().textContent(), 'certidões', 'o negrito já aparece em negrito');
  assert.ok(!(await bw.locator('#bBody').isVisible()), 'as marcas ficam escondidas');
  const corpo = await bw.locator('#bBody').inputValue();
  assert.match(corpo, /^Comece por você e pelos seus pais\.\n\n## Onde procurar\n\nProcure \*\*certidões\*\*\.\n\n/);
  assert.match(corpo, /\[https:\/\/www\.familysearch\.org\]\(https:\/\/www\.familysearch\.org\)/);
  assert.match(corpo, /\n\n> Anote sempre quem contou\.$/);
  // Colar texto pronto com marcas (de uma IA) entra formatado; colar de um site entra limpo, sem script nem estilo.
  await bw.evaluate(() => {
    const v = document.querySelector('#bVisual'), sel = getSelection(), r = document.createRange();
    r.selectNodeContents(v); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
    const dt = new DataTransfer(); dt.setData('text/plain', '## Colado\n\n- um\n- dois');
    v.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    const d2 = new DataTransfer(); d2.setData('text/html', '<p style="color:red">Do <span style="font-weight:700">site</span><script>alert(1)</script> <a href="javascript:alert(1)">x</a></p>'); d2.setData('text/plain', 'Do site x');
    v.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d2, bubbles: true, cancelable: true }));
  });
  const colado = await bw.locator('#bBody').inputValue();
  assert.match(colado, /## Colado\n\n- um\n- dois/, 'marcas coladas viram formatação');
  assert.match(colado, /Do \*\*site\*\* x$/, 'colar de um site: só o texto e o negrito');
  assert.ok(!/script|javascript|color/.test(colado));
  assert.equal(await bw.locator('#bVisual script').count(), 0);
  // Quem quiser vê e edita o texto com as marcas.
  await bw.locator('#bModo').click();
  assert.ok(await bw.locator('#bBody').isVisible());
  await bw.locator('#bModo').click();
  assert.ok(await bw.locator('#bVisual').isVisible());
  // Link pago: o botão marca o link (rel="sponsored") e a marca "patrocinado" fica no texto.
  await bw.locator('#bVisual').click(); await bw.keyboard.press('End');
  await bw.evaluate(() => { window.__p0 = window.prompt; window.prompt = () => 'https://loja.ex.com'; });
  await bw.locator('[data-tool="linkpago"]').click();
  await bw.evaluate(() => { window.prompt = window.__p0; });
  await bw.waitForFunction(() => /\(https:\/\/loja\.ex\.com "patrocinado"\)/.test(document.querySelector('#bBody').value));
  assert.equal(await bw.locator('#bVisual a[rel="sponsored"]').count(), 1, 'link pago marcado no editor');
  await bw.locator('#bCoverFile').setInputFiles({ name: 'capa.png', mimeType: 'image/png', buffer: png });
  await bw.waitForSelector('#bCapaFotos:not([hidden])');
  // Enquadrar a capa: arrastar a foto (ou as setas do teclado); as duas molduras mostram o corte.
  await bw.waitForFunction(() => document.querySelector('#bCoverImg').naturalWidth > 0);
  await bw.locator('#bCapaQuadro').scrollIntoViewIfNeeded();
  const q = await bw.locator('#bCapaQuadro').boundingBox();
  await bw.mouse.move(q.x + q.width / 2, q.y + q.height / 2); await bw.mouse.down();
  await bw.mouse.move(q.x + q.width / 2, q.y + q.height / 2 + 200, { steps: 4 }); await bw.mouse.up();
  assert.equal(await bw.locator('#bCoverImg').evaluate(i => i.style.objectPosition), '50% 0%', 'arrastar para baixo mostra o alto da foto');
  assert.equal(await bw.locator('#bCapaFaixaImg').evaluate(i => i.style.objectPosition), '50% 0%', 'a faixa do alto do texto acompanha');
  await bw.locator('#bCapaQuadro').focus(); await bw.keyboard.press('ArrowUp'); await bw.keyboard.press('ArrowUp');
  assert.equal(await bw.locator('#bCoverImg').evaluate(i => i.style.objectPosition), '50% 10%');
  await bw.locator('#bPrevBtn').click();
  assert.equal(await bw.locator('#bPrev h2').first().textContent(), 'Onde procurar', 'a prévia mostra o subtítulo');
  assert.equal(await bw.locator('#bPrev .bdica').count(), 1);
  await bw.locator('#bSave').click();
  await bw.waitForSelector('#bList .bbadge.rascunho');
  await bw.locator('#bPub').click();
  await bw.waitForSelector('#bList .bbadge.publicado');
  assert.match(await bw.locator('#bState').textContent(), /Publicado/);
  assert.equal(await bw.locator('#bView').getAttribute('href'), '/blog/como-comecar-a-arvore');
  // Salvar as mudanças de um texto já publicado: o botão mostra "Salvo" e não aparece erro (dava "Cannot read properties of null").
  await bw.locator('#bForm textarea[name="summary"]').fill('Converse com os mais velhos e anote tudo!');
  await bw.locator('#bSave').click();
  await bw.waitForFunction(() => document.querySelector('#bSave').textContent === 'Salvo' || document.querySelector('#bErr').textContent, null, { timeout: 8000 });
  assert.equal(await bw.locator('#bErr').textContent(), '', 'salvar não mostra erro');
  await bw.waitForFunction(() => document.querySelector('#bSave').textContent === 'Salvar as mudanças', null, { timeout: 8000 });
  await bw.locator('#bForm textarea[name="summary"]').fill('Converse com os mais velhos e anote tudo.');
  await bw.locator('#bSave').click();
  await bw.waitForFunction(() => document.querySelector('#bSave').textContent === 'Salvo', null, { timeout: 8000 });
  const [baixado] = await Promise.all([bw.waitForEvent('download'), bw.locator('#bBaixar').click()]);
  assert.equal(baixado.suggestedFilename(), 'como-comecar-a-arvore.md');
  assert.match(fs.readFileSync(await baixado.path(), 'utf8'), /^---\ntítulo: "Como começar a árvore"\nresumo: "Converse com os mais velhos e anote tudo\."\n---\n\nComece por você/);
  // Contador de palavras, prévia do Google e do WhatsApp, guardar sozinho e foto arrastada para dentro do texto.
  await bw.locator('#bNew').click();
  await bw.locator('#bForm input[name="title"]').fill('Sobrenomes diferentes');
  await bw.locator('#bForm textarea[name="summary"]').fill('Por que irmãos têm sobrenomes diferentes.');
  await bw.locator('#bVisual').click();
  await bw.keyboard.type('Uma duas três quatro.');
  assert.equal(await bw.locator('#bCount').textContent(), '4 palavras · 1 min de leitura');
  assert.match(await bw.locator('.bgoogle').textContent(), /\/blog\/sobrenomes-diferentes.*Sobrenomes diferentes · Dequem.*Por que irmãos/s);
  assert.match(await bw.locator('.bshare').textContent(), /Sobrenomes diferentes/);
  await bw.waitForFunction(() => /Rascunho guardado às/.test(document.querySelector('#bAuto').textContent), null, { timeout: 8000 });
  assert.equal(await bw.locator('#bList li:has-text("Sobrenomes diferentes") .bbadge.rascunho').count(), 1, 'rascunho guardado sozinho');
  await bw.evaluate(async b64 => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), dt = new DataTransfer();
    dt.items.add(new File([bin], 'vo.png', { type: 'image/png' }));
    document.querySelector('#bVisual').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, png.toString('base64'));
  await bw.waitForFunction(() => /!\[Vó Maria\]\(\/blog\/img\/[a-f0-9]{16}\)/.test(document.querySelector('#bBody').value));
  assert.equal(await bw.locator('#bVisual figure img').count(), 1, 'a foto aparece no texto');
  // Tocar na foto: escrever a legenda ou tirar a foto do texto.
  await bw.locator('#bVisual figure').click();
  assert.ok(await bw.locator('#bFotoBar').isVisible(), 'tocar na foto mostra os botões dela');
  assert.equal(await bw.locator('#bFotoLeg').textContent(), 'Trocar a legenda');
  await bw.locator('#bFotoLeg').click();
  assert.equal(await bw.locator('#bVisual figure figcaption').textContent(), 'Vó Maria');
  await bw.locator('#bVisual figure').click();
  await bw.locator('#bFotoRm').click();
  assert.equal(await bw.locator('#bVisual figure').count(), 0, 'foto tirada do texto');
  assert.doesNotMatch(await bw.locator('#bBody').inputValue(), /blog\/img/);
  await bw.waitForFunction(() => /Rascunho guardado às/.test(document.querySelector('#bAuto').textContent), null, { timeout: 8000 });
  // Lugares de foto vindos do .md: caixas "Foto aqui" com a legenda; várias fotos vão para as caixas na ordem; arrastar para cima da caixa.
  await bw.locator('#bMdFile').setInputFiles({ name: 'vagas.md', mimeType: 'text/markdown', buffer: Buffer.from('---\ntítulo: "Fotos da família"\nresumo: "Onde achar."\ncapa: "Uma foto antiga da família na porta de casa"\n---\n\nComeço.\n\n![Vó Maria em Catuji, 1965](foto)\n\nMeio.\n\n![Igreja matriz](foto)\n\n![Cartório antigo](foto)\n\nFim.\n') });
  await bw.waitForFunction(() => document.querySelectorAll('#bVisual figure.bvaga').length === 3, null, { timeout: 8000 }); // cada lugar de foto vira uma caixa (o arquivo é lido sem esperar)
  assert.match(await bw.locator('#bVisual figure.bvaga').first().textContent(), /Foto aqui.*Vó Maria em Catuji, 1965.*Escolher foto/);
  assert.equal(await bw.locator('#bVagas').textContent(), '· Faltam 3 fotos');
  assert.equal(await bw.locator('#bCapaDica').textContent(), 'Sugestão de capa: Uma foto antiga da família na porta de casa');
  const avisos = await bw.evaluate(() => { window.__conf = []; window.__c0 = window.confirm; window.confirm = m => { window.__conf.push(m); return false; }; return true; });
  assert.ok(avisos);
  await bw.locator('#bPub').click();
  assert.match((await bw.evaluate(() => window.__conf))[0], /Ainda faltam 3 fotos/, 'publicar com caixa vazia avisa');
  const [escolha] = await Promise.all([bw.waitForEvent('filechooser'), bw.locator('#bVisual figure.bvaga').first().locator('[data-escolher]').click()]);
  await escolha.setFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'b.png', mimeType: 'image/png', buffer: png }]);
  await bw.waitForFunction(() => document.querySelectorAll('#bVisual figure.bvaga').length === 1);
  assert.match(await bw.locator('#bBody').inputValue(), /!\[Vó Maria em Catuji, 1965\]\(\/blog\/img\/[a-f0-9]{16}\)\n\nMeio\.\n\n!\[Igreja matriz\]\(\/blog\/img\/[a-f0-9]{16}\)\n\n!\[Cartório antigo\]\(foto\)/, 'duas fotos nas duas primeiras caixas, com a legenda');
  assert.equal(await bw.locator('#bVisual figure figcaption').first().textContent(), 'Vó Maria em Catuji, 1965');
  await bw.evaluate(async b64 => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), dt = new DataTransfer();
    dt.items.add(new File([bin], 'c.png', { type: 'image/png' }));
    document.querySelector('#bVisual figure.bvaga .bvagabox').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, png.toString('base64'));
  await bw.waitForFunction(() => !document.querySelector('#bVisual figure.bvaga'));
  assert.match(await bw.locator('#bBody').inputValue(), /!\[Cartório antigo\]\(\/blog\/img\/[a-f0-9]{16}\)/, 'foto arrastada para cima da caixa');
  assert.equal(await bw.locator('#bVagas').textContent(), '');
  await bw.waitForFunction(() => /Rascunho guardado às/.test(document.querySelector('#bAuto').textContent), null, { timeout: 8000 });
  assert.equal(await bw.evaluate(async () => (await (await fetch('/api/blog/posts')).json()).posts.find(p => p.title === 'Fotos da família').coverHint), 'Uma foto antiga da família na porta de casa', 'capa sugerida guardada no rascunho');
  await bw.evaluate(() => { window.confirm = window.__c0; });
  // Fotos sugeridas no .md (Unsplash, Pexels...): a caixa mostra as opções; tocar escolhe; "Usar esta foto" baixa e põe com o crédito.
  const fontes = require('http').createServer((q, r2) => r2.writeHead(200, { 'content-type': 'image/png' }).end(png)).listen(0);
  process.env.BLOG_FONTE_TESTE = `http://127.0.0.1:${fontes.address().port}`;
  await bw.locator('#bMdFile').setInputFiles({ name: 'sugeridas.md', mimeType: 'text/markdown', buffer: Buffer.from('---\ntítulo: "Cartórios antigos"\nresumo: "Onde ficam os livros."\ncapa: "Livro antigo | https://images.unsplash.com/capa1.jpg | https://images.pexels.com/capa2.jpg"\n---\n\nComeço.\n\n![Cartório. Foto: Ana / Unsplash](https://images.unsplash.com/a.jpg)\n![Cartório. Foto: Bia / Pexels](https://images.pexels.com/b.jpg)\n\nMeio.\n\n![Igreja. Foto: Wikimedia Commons](https://upload.wikimedia.org/c.jpg)\n') });
  await bw.waitForFunction(() => document.querySelectorAll('#bVisual figure.bvaga').length === 2, null, { timeout: 8000 });
  assert.equal(await bw.locator('#bVisual figure.bvaga').first().locator('.bopcao').count(), 2, 'duas opções no primeiro lugar');
  await bw.waitForFunction(() => [...document.querySelectorAll('#bVisual .bopcao img')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 8000 });
  assert.equal(await bw.locator('#bUsarTodas').textContent(), 'Usar as 2 fotos sugeridas');
  assert.equal(await bw.locator('#bCapaDica .bcapaop').count(), 2, 'duas opções de capa');
  // Cursor dentro da legenda da caixa (que não se escreve) e colar uma foto: a foto vai para depois da caixa, e as opções ficam inteiras.
  const antesColar = await bw.locator('#bBody').inputValue();
  await bw.evaluate(async b64 => {
    const t = document.querySelector('#bVisual figure.bvaga .bvagaleg').firstChild, r = document.createRange();
    r.setStart(t, 3); r.collapse(true); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    await new Promise(ok => setTimeout(ok, 50));
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), dt = new DataTransfer();
    dt.items.add(new File([bin], 'p.png', { type: 'image/png' }));
    document.querySelector('#bVisual').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png.toString('base64'));
  await bw.waitForFunction(() => document.querySelector('#bVisual figure:not(.bvaga) img'));
  await bw.waitForFunction(a => document.querySelector('#bBody').value !== a, antesColar);
  {
    const v = await bw.locator('#bBody').inputValue();
    assert.match(v, /\(https:\/\/images\.pexels\.com\/[^)]+\)\n\n!\[[^\]]*\]\(\/blog\/img\/[a-f0-9]{16}\)/, 'foto colada depois da caixa');
    assert.deepEqual(T.pendencias('x', '', v), [], 'nenhuma sobra de foto sugerida');
  }
  await bw.locator('#bVisual figure:not(.bvaga)').click(); await bw.locator('#bFotoRm').click();
  await bw.waitForFunction(() => !document.querySelector('#bVisual figure:not(.bvaga)'));
  await bw.locator('#bVisual figure.bvaga').first().locator('.bopcao').nth(1).click();
  assert.equal(await bw.locator('#bVisual figure.bvaga').first().locator('.bvagaleg').textContent(), 'Cartório. Foto: Bia / Pexels', 'a legenda acompanha a opção');
  await bw.locator('#bVisual figure.bvaga').first().locator('[data-usar]').click();
  await bw.waitForFunction(() => document.querySelectorAll('#bVisual figure.bvaga').length === 1);
  assert.match(await bw.locator('#bBody').inputValue(), /Começo\.\n\n!\[Cartório\. Foto: Bia \/ Pexels\]\(\/blog\/img\/[a-f0-9]{16}\)\n\nMeio\./, 'a escolhida entra com o crédito; a outra opção sai');
  await bw.locator('#bUsarTodas').click();
  await bw.waitForFunction(() => !document.querySelector('#bVisual figure.bvaga'));
  assert.match(await bw.locator('#bBody').inputValue(), /!\[Igreja\. Foto: Wikimedia Commons\]\(\/blog\/img\/[a-f0-9]{16}\)/);
  assert.ok(await bw.locator('#bUsarTodas').isHidden());
  await bw.locator('#bCapaDica .bcapaop').nth(1).click();
  await bw.waitForSelector('#bCapaFotos:not([hidden])');
  assert.ok(await bw.locator('#bCapaDica').isHidden(), 'capa escolhida, a sugestão some');
  await bw.waitForFunction(() => /Rascunho guardado às/.test(document.querySelector('#bAuto').textContent), null, { timeout: 8000 });
  delete process.env.BLOG_FONTE_TESTE; fontes.close();
  // Sobre o autor: puxar da ficha só preenche; a prévia mostra o quadro; salvar põe no fim dos textos.
  await bw.locator('#aBox summary').click();
  await bw.locator('#aPuxar').click();
  assert.match(await bw.locator('#aSobre').inputValue(), /criou o Dequem/);
  assert.ok(await bw.locator('#aMostrar').isChecked());
  await bw.locator('#aSobre').fill('Mineiro de Itaipé, mora em Copenhague.');
  assert.match(await bw.locator('#aPrev .bautor').textContent(), /Sobre o autor.*Mineiro de Itaipé, mora em Copenhague\./s);
  assert.match(await bw.locator('#aFotoNota').textContent(), /foto de perfil/);
  await bw.locator('#aSalvar').click();
  await bw.waitForFunction(() => /Salvo/.test(document.querySelector('#aOk').textContent));
  // Apagar na lista "Seus textos": marcar vários e apagar de uma vez, ou apagar um só. O publicado que fica não é tocado.
  await bw.evaluate(async () => { for (const title of ['Apagar A', 'Apagar B']) await fetch('/api/blog/posts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }) }); });
  await bw.reload();
  await bw.waitForSelector('#bList li:has-text("Apagar B")');
  assert.ok(!(await bw.locator('#bBulk').isVisible()), 'o botão de apagar marcados só aparece com algo marcado');
  await bw.locator('#bList li:has-text("Apagar A") [data-marca]').check();
  await bw.locator('#bList li:has-text("Apagar B") [data-marca]').check();
  assert.equal(await bw.locator('#bDelMarcados').textContent(), 'Apagar os 2 textos marcados');
  await bw.locator('#bDelMarcados').click();
  await bw.waitForFunction(() => !/Apagar A|Apagar B/.test(document.querySelector('#bList').textContent));
  assert.ok(!(await bw.locator('#bBulk').isVisible()));
  await bw.locator('#bList li:has-text("Sobrenomes diferentes") [data-apaga]').click();
  await bw.waitForFunction(() => !/Sobrenomes diferentes/.test(document.querySelector('#bList').textContent));
  assert.equal(await bw.locator('#bList li:has-text("Como começar a árvore") .bbadge.publicado').count(), 1);
  await bw.close();
  const anonCtx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  await anonCtx.addInitScript(() => {
    window.__said = []; window.SpeechSynthesisUtterance = function (t) { this.text = t; };
    // __modo: '' fala e termina na hora; 'segura' começa e fica falando; 'falha' dá erro. cancel() termina a fala
    // como o Safari faz (chama onend), para conferir que pausar não pula para a frase seguinte.
    window.__modo = ''; window.__u = null;
    Object.defineProperty(window, 'speechSynthesis', { value: {
      speak: u => { window.__said.push(u.text); const m = window.__modo; setTimeout(() => {
        if (m === 'falha') return u.onerror && u.onerror({ error: 'synthesis-failed' });
        if (u.onstart) u.onstart(); if (m === 'segura') { window.__u = u; return; } if (u.onend) u.onend(); }, 0); },
      cancel() { const u = window.__u; window.__u = null; if (u && u.onend) u.onend(); }, getVoices: () => [{ lang: 'pt-BR', name: 'teste' }] } });
  });
  const bl = await anonCtx.newPage();
  bl.on('pageerror', e => errors.push('blog: ' + e.message));
  await bl.goto(base + '/');
  assert.ok(await bl.locator('#blog a[href="/blog"]').isVisible(), 'a página de entrada tem o portal para o blog');
  assert.ok(await bl.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'portal do blog sem rolagem para o lado no celular');
  await bl.locator('#blog a[href="/blog"]').click();
  await bl.waitForSelector('.bcard');
  assert.equal(await bl.locator('.bcard h2').first().textContent(), 'Como começar a árvore');
  await bl.locator('.bcard [data-blogsay]').first().click();
  await bl.waitForFunction(() => window.__said.length >= 2);
  assert.deepEqual(await bl.evaluate(() => window.__said), ['Como começar a árvore.', 'Converse com os mais velhos e anote tudo.']);
  // Ouvir mostra o que acontece: Pausar e "Lendo em voz alta"; pausar e continuar da mesma frase; erro com "Tentar novamente".
  const ouvir = bl.locator('.bcard [data-blogsay]').first(), estado = bl.locator('.bcard .saystatus').first();
  assert.equal(await ouvir.textContent(), 'Ouvir o resumo', 'parado, o botão diz o que faz');
  await bl.evaluate(() => { window.__said = []; window.__modo = 'segura'; });
  await ouvir.click();
  await bl.waitForFunction(() => window.__u);
  assert.equal(await ouvir.textContent(), 'Pausar');
  assert.equal(await estado.textContent(), 'Lendo em voz alta');
  await ouvir.click();
  assert.equal(await ouvir.textContent(), 'Continuar');
  assert.match(await estado.textContent(), /Pausado/);
  await bl.waitForTimeout(50);
  assert.deepEqual(await bl.evaluate(() => window.__said), ['Como começar a árvore.'], 'pausar não pula para a frase seguinte');
  await ouvir.click();
  await bl.waitForFunction(() => window.__said.length === 2);
  assert.deepEqual(await bl.evaluate(() => window.__said), ['Como começar a árvore.', 'Como começar a árvore.'], 'continua da mesma frase');
  assert.equal(await ouvir.textContent(), 'Pausar');
  await bl.evaluate(() => { window.__modo = 'falha'; });
  await bl.locator('.bhead [data-blogsay]').click(); // tocar em outro para a leitura anterior
  assert.equal(await ouvir.textContent(), 'Ouvir o resumo', 'o anterior volta ao normal');
  assert.equal(await estado.textContent(), '');
  await bl.waitForSelector('.bhead .saystatus [data-sayretry]');
  assert.match(await bl.locator('.bhead .saystatus').textContent(), /Não foi possível iniciar o áudio.*Tentar novamente/);
  await bl.evaluate(() => { window.__modo = ''; window.__said = []; });
  await bl.locator('[data-sayretry]').click();
  await bl.waitForFunction(() => window.__said.length >= 2);
  assert.equal(await bl.locator('.bhead .saystatus').textContent(), '', 'deu certo: o aviso some');
  // Assuntos: tocar num botão mostra só os textos daquele assunto; "Todos" volta.
  {
    const ids = db.prepare("SELECT id FROM blog_posts WHERE status='publicado' ORDER BY id").all().map(x => x.id);
    db.prepare("UPDATE blog_posts SET secao='documentos' WHERE id=?").run(ids[0]);
    const outro = db.prepare("INSERT INTO blog_posts(slug,title,summary,body,status,secao,created_at,published_at) VALUES('sobre-sobrenomes','Sobre sobrenomes','Resumo.','Texto.','publicado','sobrenomes',datetime('now'),datetime('now','-1 day'))").run().lastInsertRowid;
    await bl.reload(); await bl.waitForSelector('.bchips');
    const vis = () => bl.$$eval('.bposts .bcard', cs => cs.filter(c => !c.hidden).map(c => c.querySelector('h2').textContent));
    assert.equal((await vis()).length, 2);
    await bl.locator('[data-assunto="sobrenomes"]').click();
    assert.deepEqual(await vis(), ['Sobre sobrenomes'], 'só o assunto escolhido');
    assert.equal(await bl.locator('[data-assunto="sobrenomes"]').getAttribute('aria-pressed'), 'true');
    await bl.locator('[data-assunto=""]').click();
    assert.equal((await vis()).length, 2, '"Todos" mostra tudo de novo');
    assert.ok(await bl.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'assuntos sem rolagem da página para o lado no celular');
    db.prepare('DELETE FROM blog_posts WHERE id=?').run(outro);
    db.prepare("UPDATE blog_posts SET secao='' WHERE id=?").run(ids[0]);
    await bl.reload(); await bl.waitForSelector('.bcard');
  }
  await bl.locator('.bcard h2 a').first().click();
  await bl.waitForSelector('.bpost h1');
  assert.equal(await bl.locator('.btext h2').first().textContent(), 'Onde procurar');
  assert.ok(await bl.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'texto do blog sem rolagem para o lado no celular');
  assert.match(await bl.locator('.bautor').textContent(), /Sobre o autor.*Mineiro de Itaipé, mora em Copenhague\./s, 'quadro do autor no fim do texto');
  // Partilhar e comentar no celular: o comentário aparece na hora; responder fica embaixo; denunciar avisa o administrador.
  assert.ok(await bl.locator('.bpartilha a:has-text("WhatsApp")').isVisible(), 'botão do WhatsApp');
  bl.on('dialog', d => d.accept());
  // Comentar é só para quem tem conta num livro: "Entrar" leva para a entrada do site e volta para os comentários, já entrado.
  assert.match(await bl.locator('.bcomentrar').textContent(), /Entrar.*Criar conta/s, 'sem conta: Entrar ou Criar conta');
  db.prepare("INSERT INTO users(name,email,pass_hash,role,active,created_at) VALUES('Dona Lia','lia@ex.com',?,'member',1,?)").run(require('bcryptjs').hashSync('senha-da-lia-1', 4), new Date().toISOString());
  await bl.locator('.bcomentrar a:has-text("Entrar")').click();
  await bl.waitForSelector('#auth:not([hidden]) #authForm');
  await bl.fill('#authForm [name=email]', 'lia@ex.com');
  await bl.fill('#authForm [name=password]', 'senha-da-lia-1');
  await bl.locator('#authBtn').click();
  await bl.waitForSelector('.bcomcomo');
  assert.match(await bl.locator('.bcomcomo').textContent(), /Comentando como Dona Lia/);
  await bl.locator('.bcomform [name=texto]').fill('Minha vó contava essa história.');
  await bl.locator('.bcomform button[type=submit]').click();
  await bl.waitForSelector('.bcomlista [data-responder]');
  assert.match(await bl.locator('.bcomlista').textContent(), /Dona Lia.*Minha vó contava essa história\./s, 'aparece na hora');
  await bl.locator('.bcomlista [data-responder]').first().click();
  assert.ok(await bl.locator('[data-aresp]').isVisible(), 'mostra a quem está respondendo');
  await bl.locator('.bcomform [name=texto]').fill('A minha também.');
  await bl.locator('.bcomform button[type=submit]').click();
  await bl.waitForSelector('.bcomresp li');
  assert.match(await bl.locator('.bcomresp').textContent(), /Dona Lia.*A minha também\./s, 'resposta embaixo do comentário');
  assert.ok(await bl.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'comentários sem rolagem para o lado no celular');
  await bl.locator('.bcomresp [data-denunciar]').click();
  await bl.waitForFunction(() => document.querySelector('.bcomresp [data-denunciar]').disabled);
  const ap = await context.newPage();
  ap.on('pageerror', e => errors.push('comentários: ' + e.message));
  ap.on('dialog', d => d.accept());
  await ap.goto(base + '/blog/escrever');
  await ap.waitForFunction(() => /1 para olhar/.test(document.querySelector('#cTit').textContent));
  await ap.locator('#cList [data-com="aprovar"]').click();
  await ap.waitForFunction(() => document.querySelector('#cTit').textContent === 'Comentários');
  await ap.close();
  await bl.evaluate(() => { window.__said = []; });
  await bl.locator('[data-blogsay="texto"]').click();
  await bl.waitForFunction(() => window.__said.includes('Dica: Anote sempre quem contou.'));
  assert.equal(await bl.evaluate(() => window.__said[0]), 'Como começar a árvore.');
  await bl.evaluate(() => fetch('/api/logout', { method: 'POST' })); // Dona Lia sai
  // Rascunho aberto sem ter entrado: a página manda entrar e, depois de entrar, o texto abre sozinho.
  await bl.goto(base + '/blog/rascunho-que-nao-existe');
  assert.match(await bl.locator('.bpost a[href^="/entrar"]').getAttribute('href'), /volta=%2Fblog%2Frascunho-que-nao-existe/);
  await bl.locator('.bpost a[href^="/entrar"]').click();
  await bl.waitForSelector('#authForm');
  await bl.locator('#authForm input[name="email"]').fill('leo@ex.com');
  await bl.locator('#authForm input[name="password"]').fill('senha-forte-1');
  await bl.locator('#authForm button[type="submit"]').click();
  await bl.waitForURL(base + '/blog/rascunho-que-nao-existe');
  await anonCtx.close();

  // Página de entrada (/comecar): cabeçalho com Entrar, chamada, três cartões e rodapé.
  // No computador os cartões ficam lado a lado; no celular, empilhados, sem rolagem para o lado.
  const lp = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  lp.on('pageerror', e => errors.push('comecar: ' + e.message));
  await lp.goto(base + '/comecar');
  assert.match(await lp.locator('.lplead').textContent(), /Ocê é fi dequem\?/, 'texto de entrada escolhido pelo Leo');
  assert.match(await lp.locator('.lpquotecredit').textContent(), /Inspirado em provérbios africanos/, 'crédito das frases');
  assert.match(await lp.locator('.lpquote').textContent(), /Rio que esquece a nascente[\s\S]*Somos feitos uns dos outros/, 'frase do rio abaixo dos cartões');
  assert.equal(await lp.locator('.lphead a.lpenter').getAttribute('href'), '/entrar');
  assert.equal(await lp.locator('.lpcard').count(), 3, 'três cartões');
  assert.ok(await lp.locator('#historia h2').isVisible(), 'seção da história aparece');
  assert.ok(await lp.locator('.lpfooter').isVisible(), 'rodapé aparece');
  // Redes do Dequem no rodapé (pedido do Leo, dez/2026), abrindo em outra aba.
  assert.equal(await lp.locator('.lpfooter a[href="https://www.facebook.com/Dequem.com.br"][target="_blank"]').count(), 1, 'Facebook no rodapé');
  assert.equal(await lp.locator('.lpfooter a[href="https://www.instagram.com/dequem.com.br/"][target="_blank"]').count(), 1, 'Instagram no rodapé');
  const tops = await lp.locator('.lpcard').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1, 'no computador os cartões ficam na mesma linha: ' + tops);
  // No computador comum (1366x768, zoom 100%), a página de entrada mostra até o crédito das frases sem rolar,
  // e a página de entrar cabe inteira numa tela.
  await lp.setViewportSize({ width: 1366, height: 768 });
  assert.ok(await lp.locator('.lpquotecredit').evaluate(e => e.getBoundingClientRect().bottom <= innerHeight), 'até "Inspirado em" cabe na primeira tela');
  await lp.goto(base + '/entrar');
  await lp.waitForSelector('#authForm');
  const entrarH = await lp.evaluate(() => document.documentElement.scrollHeight);
  if (process.env.SHOT) await lp.screenshot({ path: process.env.SHOT });
  assert.ok(entrarH <= 769, 'página de entrar cabe numa tela: ' + entrarH);
  await lp.goto(base + '/comecar');
  await lp.setViewportSize({ width: 360, height: 800 });
  const lefts = await lp.locator('.lpcard').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
  const tops2 = await lp.locator('.lpcard').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(lefts).size, 1, 'no celular os cartões ficam empilhados');
  assert.ok(tops2[0] < tops2[1] && tops2[1] < tops2[2], 'um embaixo do outro');
  assert.ok(await lp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sem rolagem para o lado no celular');
  // O botão principal leva ao formulário de pedido, que continua funcionando.
  await lp.locator('.lphero .lpcta').click();
  await lp.fill('#bookform [name=name]', 'Maria Teste');
  await lp.fill('#bookform [name=email]', 'maria@ex.com');
  await lp.fill('#bookform [name=family]', 'Família Teste');
  await lp.check('#bookform [name=consent]');
  await lp.locator('#bookBtn').click();
  await lp.waitForSelector('#bookOk:not([hidden])');
  await lp.close();

  // Velocidade e acessibilidade para os mais velhos, no celular (auditoria de 1/12/2026):
  // a página não pula enquanto carrega, a árvore aparece logo na primeira tela, a letra é maior
  // e o leitor de tela acha a parte principal.
  {
    const mc = await browser.newContext({ viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true });
    await mc.addCookies([{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/' }]);
    await mc.addInitScript(() => { window.__cls = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
    const mp = await mc.newPage();
    mp.on('pageerror', e => errors.push('celular: ' + e.message));
    await mp.goto(base + '/#' + ids.pai);
    await mp.waitForSelector('#fig button[data-id]');
    await mp.waitForTimeout(800);
    const cls = await mp.evaluate(() => window.__cls);
    assert.ok(cls < 0.1, 'a página não pula enquanto carrega (CLS ' + cls.toFixed(3) + ')');
    assert.equal(await mp.locator('main').count(), 1, 'uma parte principal (<main>) para o leitor de tela');
    assert.ok(await mp.locator('main #fig').count(), 'a árvore fica dentro da parte principal');
    // O menu começa fechado e a árvore já aparece na primeira tela.
    assert.ok(await mp.locator('#menuPainel').isHidden(), 'menu começa fechado');
    const figTop = await mp.locator('#fig').evaluate(e => e.getBoundingClientRect().top);
    assert.ok(figTop < 851, 'a árvore começa na primeira tela do celular: ' + Math.round(figTop));
    await mp.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    // Letra maior nos quadros da árvore.
    const tam = await mp.locator('#fig .card.td:not(.main) .nm').first().evaluate(e => parseFloat(getComputedStyle(e).fontSize));
    assert.ok(tam >= 15, 'nome na árvore com letra de pelo menos 15 px: ' + tam);
    const data = await mp.locator('#fig .card.td:not(.main) .meta').first().evaluate(e => parseFloat(getComputedStyle(e).fontSize));
    assert.ok(data >= 13, 'datas na árvore com pelo menos 13 px: ' + data);
    // Nenhum botão dentro de título recolhível (botão dentro de botão confunde o leitor de tela).
    assert.equal(await mp.locator('summary button, summary a').count(), 0, 'nada clicável dentro de <summary>');
    // Foto em cima do nome (escolha do Leo): com foto nos antepassados, nome e datas aparecem inteiros, no celular e no computador.
    db.prepare("UPDATE people SET photo_file_id='fototeste'").run();
    const cabe = pg => pg.evaluate(() => [...document.querySelectorAll('#fig .card.td[data-g]')].filter(c => {
      const tx = c.querySelector('.tx'), r = c.getBoundingClientRect();
      return [...tx.children].some(el => { const e = el.getBoundingClientRect(); return e.bottom > r.bottom + 0.5 || e.top < r.top - 0.5; });
    }).map(c => c.title));
    await mp.reload(); await mp.waitForSelector('#fig .card.td.comfoto > .av');
    assert.deepEqual(await cabe(mp), [], 'celular: nada cortado nos cartões com foto');
    assert.ok(await mp.locator('#fig .card.td.comfoto').first().evaluate(c => c.querySelector('.av').getBoundingClientRect().bottom <= c.querySelector('.nm').getBoundingClientRect().top + 1), 'a foto fica em cima do nome');
    const pcp = await context.newPage(); // computador (1280 px)
    for (const gens of ['3', '5']) {
      await pcp.goto(base + '/#' + ids.pai); await pcp.waitForSelector('#fig .card.td.comfoto');
      await pcp.selectOption('#gens', gens); await pcp.waitForTimeout(200);
      assert.deepEqual(await cabe(pcp), [], `computador, ${gens} gerações: nada cortado nos cartões com foto`);
    }
    await pcp.close();
    db.prepare("UPDATE people SET photo_file_id=''").run();
    await mc.close();
  }

  // Sem conta, o endereço principal mostra a página de entrada. "Entrar" leva ao formulário; depois de
  // entrar, a árvore aparece e o endereço volta a ser o principal. "Sair" volta para a página de entrada.
  const fresh = await browser.newContext();
  const fp = await fresh.newPage();
  fp.on('pageerror', e => errors.push('entrar: ' + e.message));
  await fp.goto(base + '/');
  await fp.waitForSelector('body.landing .lpcard');
  await fp.locator('.lphead a.lpenter').click();
  await fp.waitForSelector('#auth:not([hidden]) #authForm');
  // "Esqueci a senha" aparece na tela de entrar, esconde a senha e volta
  assert.ok(await fp.locator('#forgotBtn').isVisible(), '"Esqueci a senha" aparece no login');
  await fp.locator('#forgotBtn').click();
  assert.ok(!(await fp.locator('#authForm [name=password]').isVisible()), 'pedir senha nova não pede a senha');
  assert.equal((await fp.locator('#authBtn').textContent()).trim(), 'Mandar o link');
  await fp.locator('#forgotBtn').click();
  assert.ok(await fp.locator('#authForm [name=password]').isVisible(), 'voltou para entrar com senha');
  await fp.fill('#authForm [name=email]', 'leo@ex.com');
  await fp.fill('#authForm [name=password]', 'senha-forte-1');
  await fp.locator('#authBtn').click();
  await fp.waitForSelector('#main:not([hidden])');
  assert.equal(new URL(fp.url()).pathname, '/', 'depois de entrar o endereço é o principal');
  await fp.goto(base + '/');
  await fp.waitForSelector('#main:not([hidden])');
  // Ao sair, os rascunhos desta conta somem do aparelho.
  await fp.locator('#slip [data-act="edit"]').click(); await fp.waitForSelector('#dlg[open]');
  await fp.fill('#form [name=notes]', 'rascunho que não pode ficar no celular emprestado');
  await fp.keyboard.press('Escape'); await fp.waitForFunction(() => document.querySelector('#dlg').open === false);
  assert.ok(await fp.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('rascunho'))), 'rascunho guardado');
  await doMenu(fp, '#logoutBtn');
  await fp.waitForSelector('body.landing .lpcard');
  assert.equal(await fp.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('rascunho')).length), 0, 'sair apaga os rascunhos');
  await fresh.close();

  // Foto de perfil: ao escolher, abre "Recortar a foto"; arrastar escolhe a parte que vai para o círculo.
  // Foto 400x200: metade esquerda vermelha, direita azul. Arrastando para a direita, fica a parte vermelha.
  const sharp = require('sharp');
  const metade = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ff0000' } }).png().toBuffer();
  const duas = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#0000ff' } }).composite([{ input: metade, left: 0, top: 0 }]).png().toBuffer();
  await page.goto(base + '/#' + encodeURIComponent(ids.wilsa));
  await page.waitForSelector('#fig button[data-id]');
  await page.waitForFunction(() => /Wilsa/.test(document.querySelector('#slip h3.person')?.textContent || ''));
  await page.locator('#slip .avatar [data-profilephoto]').first().setInputFiles({ name: 'vo.png', mimeType: 'image/png', buffer: duas });
  await page.waitForSelector('#cropdlg[open] #cropBox:not([hidden])');
  const cb = await page.locator('#cropBox').boundingBox();
  assert.ok(Math.abs(cb.width - cb.height) < 2, 'a moldura de recorte é quadrada');
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2); await page.mouse.down();
  await page.mouse.move(cb.x + cb.width * 1.5, cb.y + cb.height / 2, { steps: 5 }); await page.mouse.up();
  await page.locator('#cropOk').click();
  await page.waitForFunction(() => !document.querySelector('#cropdlg').open && document.querySelector('#slip .avatar img'));
  // Espaço entre a foto e a linha de baixo do cabeçalho (pedido do Leo, 22/12/2026).
  assert.ok(await page.evaluate(() => { const a = document.querySelector('#slip .avatar').getBoundingClientRect(), d = document.querySelector('#slip .phead + *:not([hidden]), #slip .phead ~ dl'); return d.getBoundingClientRect().top - a.bottom >= 12; }), 'a foto não fica colada na linha de baixo');
  const pessoa = async () => (await (await page.request.get(base + '/api/tree')).json()).people.find(p => p.id === ids.wilsa);
  const fotoId = (await pessoa()).photoFileId;
  const orig = await page.request.get(base + '/api/files/' + fotoId);
  const meta = await sharp(await orig.body()).metadata();
  assert.equal(meta.width, meta.height, 'a foto guardada é quadrada (recortada)');
  const { data } = await sharp(await orig.body()).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0] > 200 && data[2] < 60, 'ficou a parte da esquerda (vermelha), que foi arrastada para o meio');
  assert.equal((await pessoa()).photoPublic, false, 'sem escolher, a foto fica só para esta família');
  // "Usar a foto inteira" manda a foto como veio, sem recortar.
  await page.locator('#slip .avatar .pcam [data-profilephoto]').setInputFiles({ name: 'vo2.png', mimeType: 'image/png', buffer: duas });
  await page.waitForSelector('#cropdlg[open] #cropBox:not([hidden])');
  await page.locator('#cropform [name=pub][value="1"]').check();
  await page.locator('#cropAll').click();
  await page.waitForFunction(() => !document.querySelector('#cropdlg').open && !document.querySelector('#slip .avatar.busy'));
  await page.waitForFunction(old => !document.querySelector('#slip .avatar img').src.includes(old), fotoId);
  const nova = await pessoa();
  assert.notEqual(nova.photoFileId, fotoId, 'trocou a foto');
  const inteira = await page.request.get(base + '/api/files/' + nova.photoFileId);
  assert.equal((await sharp(await inteira.body()).metadata()).width, 400, 'a foto inteira continua 400x200');
  assert.equal(nova.photoPublic, true, 'escolheu pública');

  // Ligação com outro livro: ver a família de lá, mudar o que se abre e desfazer
  {
    const H = { 'content-type': 'application/json', cookie: 'sid=' + sid };
    const J = (m, u, b, h = H) => fetch(base + u, { method: m, headers: h, body: b && JSON.stringify(b) });
    await J('POST', '/api/livro-pedido', { name: 'João', email: 'joao@fora.com', family: 'Lopes', consent: true });
    const av = (await (await J('GET', '/api/notifications')).json()).notifications.find(n => n.bookRequest);
    const { code, setupKey } = await (await J('POST', `/api/admin/book-requests/${av.bookRequest.id}/approve`)).json();
    const su = await J('POST', `/${code}/api/setup`, { name: 'João', email: 'joao@fora.com', password: 'senha-forte-2', terms: true, adult: true, setupKey, family: 'Família Lopes' });
    const HJ = { 'content-type': 'application/json', cookie: su.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') };
    const nj = async d => (await (await J('POST', `/${code}/api/people`, d, HJ)).json()).id;
    const bisa = await nj({ name: 'Bisa Lopes', birth: '1890', death: '1970' }), comum = await nj({ name: 'Avô Lopes', birth: '1910', death: '1980', motherId: bisa });
    await nj({ name: 'Zefa Lopes', birth: '1950', fatherId: comum });
    // Chega um pedido: a janela abre sozinha com tudo o que pode passar, e o administrador autoriza ou não.
    const vizinho = await nj({ name: 'Vizinho Lopes', birth: '1900', death: '1960' });
    await J('POST', `/${code}/api/cross-link/request`, { personId: vizinho, toBook: '', guessName: 'Avô Teste', tudo: true }, HJ);
    await page.goto(base + '/#' + ids.avo); await page.reload();
    await page.locator('#xadlg[open]').waitFor();
    assert.equal(await page.locator('#xaPessoa').inputValue(), ids.avo, 'a pessoa de mesmo nome já vem escolhida');
    assert.equal(await page.locator('#xaform .opcoes input:checked').count(), 4);
    await page.locator('#xaform [name=nomes]').uncheck();
    assert.ok(await page.locator('#xaform [name=repetidos]').isDisabled(), 'sem os nomes, não há repetidos');
    await page.locator('#xaform [name=nomes]').check(); await page.locator('#xaform [name=historias]').uncheck();
    if (process.env.FOTOS) await page.screenshot({ path: process.env.FOTOS + '/janela-pc.png' });
    const vp = page.viewportSize(); await page.setViewportSize({ width: 390, height: 700 });
    assert.ok(await page.locator('#xaSim').evaluate(b => { const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; }), 'no celular, os botões da autorização ficam à vista sem rolar');
    if (process.env.FOTOS) await page.screenshot({ path: process.env.FOTOS + '/janela-cel.png' });
    await page.setViewportSize(vp);
    await page.locator('#xaSim').click(); await page.locator('#xadlg').waitFor({ state: 'hidden' });
    const lv = (await (await J('GET', '/api/tree')).json()).crossLinks[ids.avo];
    assert.deepEqual([lv.status, lv.level, lv.myFicha, lv.junto], ['confirmed', 2, false, true], 'uma autorização ligou os dois lados, só com o que foi marcado');
    await J('DELETE', `/api/admin/cross-links/link/${lv.requestId}`);
    await J('POST', `/${code}/api/cross-link/request`, { personId: vizinho, toBook: '', guessName: 'Ninguém Assim', tudo: true }, HJ);
    await page.reload(); await page.locator('#xadlg[open]').waitFor();
    assert.equal(await page.locator('#xaPessoa').inputValue(), '', 'sem nome igual, quem escolhe é o administrador');
    await page.locator('#xaNao').click(); await page.locator('#xaNao').click(); await page.locator('#xadlg').waitFor({ state: 'hidden' });
    assert.ok(!(await (await J('GET', '/api/tree')).json()).crossLinks[ids.avo], 'não autorizou: nada foi ligado');
    await J('POST', `/${code}/api/cross-link/request`, { personId: comum, toBook: '', guessName: 'Avô Teste' }, HJ);
    const pd = (await (await J('GET', '/api/admin/cross-links')).json()).pending[0];
    assert.equal((await J('POST', `/api/admin/cross-links/${pd.id}/decide`, { matchPersonId: ids.avo })).status, 200);
    // No livro do João, o nome do livro principal já começa com "Família": a palavra não pode repetir na ficha.
    await J('PUT', '/api/admin/family-name', { name: 'Família Duarte' });
    const jc = await browser.newContext(), jp = await jc.newPage();
    await jc.addCookies(HJ.cookie.split('; ').map(c => { const i = c.indexOf('='); return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' + code }; }));
    await jp.goto(`${base}/${code}/#${comum}`);
    await jp.locator('#slip [data-xlfam]').waitFor({ state: 'attached' });
    // "Registrado por" e quem vê a ficha ficam em Mais, "Sobre esta ficha" (pedido do Leo).
    assert.ok(await jp.locator('#slip .by').isHidden(), '"Registrado por" não fica à vista');
    await abrirInfo(jp, true);
    assert.ok(await jp.locator('#slip .by').isVisible(), 'Mais > Sobre esta ficha mostra a informação');
    // Permissões juntas no botão de três pontinhos ao lado do nome.
    if (await jp.locator('#slip .perfilbtn').count()) {
      assert.ok(await jp.locator('#perfilCfg').isHidden(), 'permissões começam escondidas');
      await jp.locator('#slip .perfilbtn').click();
      assert.ok(await jp.locator('#perfilCfg').isVisible(), 'três pontinhos mostram as permissões');
    }
    const jt = await jp.locator('#main').textContent();
    assert.ok(/na árvore da família Duarte/.test(jt) && !/família Família/i.test(jt), 'não repete a palavra família');
    await jc.close();
    await page.goto(base + '/#' + ids.avo); await page.reload();
    // Com o lado daqui fechado, o administrador abre os nomes na própria ficha.
    const lk = (await (await J('GET', '/api/tree')).json()).crossLinks[ids.avo].requestId;
    await J('PUT', `/api/admin/cross-links/link/${lk}/level`, { level: 0 }); await page.reload();
    // Nada do outro livro fica solto na ficha, nem o que pede autorização (pedido do Leo): fica em Mais, "Sobre esta ficha".
    await page.locator('#slip [data-xlopc]').waitFor({ state: 'attached' });
    assert.ok(await page.locator('#slip .xlbadge').isHidden(), 'o aviso do outro livro não fica à vista');
    await abrirInfo(page, true); await page.locator('#fichaInfo [data-xlopc]').click();
    for (const k of ['datas', 'historias', 'repetidos']) await page.locator(`#xaform [name=${k}]`).uncheck();
    await page.locator('#xaSim').click();
    await page.locator('#slip [data-xlfam]').waitFor({ state: 'attached' }); await abrirInfo(page);
    await page.locator('#slip [data-xlfam]').click();
    await page.waitForFunction(() => /Zefa Lopes/.test(document.querySelector('#xfBody').textContent));
    const xf = await page.locator('#xfdlg').textContent();
    assert.ok(/Família Lopes/.test(xf) && /Bisa Lopes/.test(xf) && !/1890|1950/.test(xf), 'mostra os nomes da outra família, sem datas');
    await page.locator('#xfdlg .closeDlg').click();
    // A família de lá já aparece na árvore e na ficha, tracejada e só para ver, sem tocar em botão nenhum.
    await page.locator('#fig .card.la', { hasText: 'Bisa Lopes' }).waitFor();
    assert.ok(/No livro da família Lopes, só para ver\s*Bisa Lopes/.test(await page.locator('#kin').textContent()), 'a mãe de lá está em Pais');
    assert.ok(await page.locator('#kin .chip.la', { hasText: 'Zefa Lopes' }).isVisible(), 'a filha de lá está em Filhos');
    await page.locator('#fig .card.la').first().click();
    await page.waitForFunction(() => /Bisa Lopes/.test(document.querySelector('#xfBody').textContent));
    await page.locator('#xfdlg .closeDlg').click();
    // Ficha somada: o que falta aqui vem do livro do João, dizendo de onde.
    const dl = await page.locator('#slip dl').first().textContent();
    assert.ok(/1910\s*do livro da família Lopes/.test(dl) && /1980\s*do livro da família Lopes/.test(dl), 'datas do outro livro entram na ficha: ' + dl);
    await doMenu(page, '#adminBtn');
    await page.locator('details[data-sec="ligacoes"]').evaluate(d => { d.open = true; });
    // Em Administrar só o resumo; as escolhas ficam na janela, com o que a outra família já autorizou.
    await page.waitForFunction(() => /Passa agora: nomes dos parentes próximos e da linhagem\./.test(document.querySelector('#xlLinks').textContent));
    assert.equal(await page.locator('#xlLinks select, #xlLinks input').count(), 0, 'nenhuma escolha solta fora da janela');
    await page.locator('#xlLinks [data-xlopc]').click();
    assert.deepEqual(await page.locator('#xaform .opcoes input').evaluateAll(l => l.map(i => i.checked)), [true, false, false, false], 'a janela mostra como está hoje');
    assert.match(await page.locator('[data-xala=nomes]').textContent(), /já autorizou/); assert.match(await page.locator('[data-xala=historias]').textContent(), /ainda não/);
    await page.locator('#xaform [name=datas]').check(); await page.locator('#xaSim').click(); await page.locator('#xadlg').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => /Falta a outra família autorizar: datas e lugares/.test(document.querySelector('#xlLinks').textContent));
    assert.equal((await (await J('GET', '/api/tree')).json()).crossLinks[ids.avo].myLevel, 2, 'a escolha ficou guardada');
    await J('PUT', `/${code}/api/people/${comum}`, { notes: 'Era tropeiro.' }, HJ);
    const lid = (await (await J('GET', '/api/tree')).json()).crossLinks[ids.avo].requestId;
    await J('PUT', `/${code}/api/admin/cross-links/link/${lid}/ficha`, { on: true }, HJ);
    await page.reload(); await doMenu(page, '#adminBtn'); await page.locator('details[data-sec="ligacoes"]').evaluate(d => { d.open = true; });
    await page.waitForFunction(() => /Falta você autorizar: histórias/.test(document.querySelector('#xlLinks').textContent));
    if (process.env.FOTOS) await page.locator('details[data-sec="ligacoes"]').screenshot({ path: process.env.FOTOS + '/resumo.png' });
    // Todas as seções de Administrar abrem e minimizam do mesmo jeito, no título e no fim.
    assert.equal(await page.locator('.asec > .actions > [data-minimizar]').count(), await page.locator('.asec').count());
    const sec = page.locator('.asec[data-sec="familia"]');
    assert.equal(await sec.locator('.fver').innerText(), 'ver'); await sec.locator('summary').click();
    assert.equal(await sec.locator('.fver').innerText(), 'minimizar'); await sec.locator('[data-minimizar]').click();
    assert.equal(await sec.evaluate(d => d.open), false, 'o botão do fim minimiza a seção');
    if (process.env.FOTOS) await page.locator('#adlg').screenshot({ path: process.env.FOTOS + '/secoes.png' });
    // Cada ligação minimiza numa linha, e o aparelho lembra.
    const guardou = await page.evaluate(async () => { document.querySelector('#xlLinks [data-minimizar]').click(); await null; return Object.keys(localStorage).some(k => k.startsWith('xlFechada')); });
    assert.ok(guardou, 'a escolha fica guardada na hora, mesmo se a página fechar em seguida');
    assert.ok(await page.locator('#xlLinks [data-xlopc]').isHidden(), 'Minimizar fecha a ligação');
    assert.match(await page.locator('#xlLinks summary').textContent(), /falta você autorizar/, 'minimizada, ainda avisa o que falta');
    if (process.env.FOTOS) await page.locator('details[data-sec="ligacoes"]').screenshot({ path: process.env.FOTOS + '/minimizada.png' });
    await page.reload(); await doMenu(page, '#adminBtn'); await page.locator('details[data-sec="ligacoes"]').evaluate(d => { d.open = true; });
    await page.locator('#xlLinks summary').waitFor();
    assert.ok(await page.locator('#xlLinks [data-xlopc]').isHidden(), 'continua minimizada depois de abrir a página de novo');
    await page.locator('#xlLinks summary').click();
    await page.locator('#xlLinks [data-xlopc]').click(); await page.locator('#xaform [name=historias]').check();
    if (process.env.FOTOS) await page.locator('#xadlg').screenshot({ path: process.env.FOTOS + '/janela-resumo.png' });
    await page.locator('#xaSim').click();
    await page.waitForFunction(() => /Era tropeiro/.test(document.querySelector('#slip').textContent));
    // Foto de perfil: aqui não tem, lá tem; a bolinha da ficha e a árvore mostram a de lá, dizendo de onde veio.
    const poeFoto = async (pid, cor) => {
      const fd = new FormData(); fd.append('files', new Blob([await require('sharp')({ create: { width: 300, height: 300, channels: 3, background: cor } }).jpeg().toBuffer()], { type: 'image/jpeg' }), 'eu.jpg'); fd.append('profile', '1');
      const { ids: [fid] } = await (await fetch(`${base}/${code}/api/people/${pid}/files`, { method: 'POST', headers: { cookie: HJ.cookie }, body: fd })).json();
      await J('PUT', `/${code}/api/people/${pid}/photo`, { fileId: fid }, HJ);
    };
    const carregou = sel => page.waitForFunction(x => { const i = document.querySelector(x); return i && i.complete && i.naturalWidth > 0; }, sel);
    assert.equal(await page.locator('#slip .avatar img').count(), 0);
    await poeFoto(comum, '#486'); await page.reload();
    await carregou('#slip .avatar img'); await page.locator('#slip .phead').getByText('Foto do livro da família Lopes').waitFor();
    assert.equal(await page.locator('#slip .somafotos').count(), 0, 'a foto da bolinha não se repete na galeria');
    assert.equal(await page.locator('#slip .pcam').count(), 1, 'dá para pôr uma foto própria');
    assert.ok(await page.locator('img.av[src*="/cross-link/"]').count(), 'na árvore também');
    if (process.env.FOTOS) await page.locator('#slip').screenshot({ path: process.env.FOTOS + '/foto-la.png' });
    // Parente repetido nos dois livros: marca aqui, o João confirma lá, e a ficha ganha o que faltava.
    const nova = async (n, x) => (await (await J('POST', '/api/people', { name: n, ...x })).json()).id;
    const bisaAqui = await nova('Bisa Lopes', { death: '1970', birthPlace: 'Poté, MG' });
    await J('PUT', `/api/people/${ids.avo}`, { motherId: bisaAqui });
    await page.reload(); await doMenu(page, '#adminBtn');
    await page.locator('details[data-sec="ligacoes"]').evaluate(d => { d.open = true; });
    await page.locator('[data-xlrep] label', { hasText: 'Bisa Lopes' }).locator('input').check();
    await page.locator('[data-xlrepok]').click();
    await page.waitForFunction(() => !document.querySelector('[data-xlrepok]'));
    const jc2 = await browser.newContext(), jp2 = await jc2.newPage(); jp2.on('pageerror', e => errors.push('parentes repetidos: ' + e.message));
    await jc2.addCookies(HJ.cookie.split('; ').map(c => { const i = c.indexOf('='); return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' + code }; }));
    await jp2.goto(`${base}/${code}/#${bisa}`); await jp2.locator('#slip dl').waitFor();
    await doMenu(jp2, '#adminBtn');
    await jp2.locator('details[data-sec="ligacoes"]').evaluate(d => { d.open = true; });
    await jp2.locator('[data-xlpairs] input').check(); await jp2.locator('[data-xlpairsok]').click();
    await jp2.waitForFunction(() => !document.querySelector('[data-xlpairs]') && /Poté, MG/.test(document.querySelector('#slip').textContent));
    await jc2.close();
    // Pessoa viva: na própria ficha, ela mesma deixa (ou não) as datas dela aparecerem no outro livro.
    const euV = await nova('Eu Vivo Teste', { birth: '1979' }), euLa = await nj({ name: 'Eu Vivo Lá' });
    await J('PUT', '/api/me/person', { personId: euV });
    await J('POST', '/api/cross-link/request', { personId: euV, toBook: code, guessName: 'Eu Vivo Lá', tudo: true });
    const pv = (await (await J('GET', `/${code}/api/admin/cross-links`, undefined, HJ)).json()).pending[0];
    await J('POST', `/${code}/api/admin/cross-links/${pv.id}/decide`, { matchPersonId: euLa, opcoes: { nomes: true } }, HJ);
    const minhaData = async () => (await (await J('GET', `/${code}/api/tree`, undefined, HJ)).json()).crossLinks[euLa].other.birth;
    await page.goto(`${base}/#${euV}`); await page.reload();
    assert.equal(await minhaData(), '');
    // A escolha fica nos três pontinhos, com as outras permissões, e não solta na ficha (pedido do Leo).
    const soma = async (de, para, estado = 'attached') => { const b = page.locator(`#perfilCfg [data-act=soma][data-to="${de}"]`); await b.waitFor({ state: 'attached' }); assert.ok(await b.isHidden(), 'não fica solta na ficha'); await page.locator('#slip .perfilbtn').click(); await b.click(); await page.locator(`[data-act=soma][data-to="${para}"]`).waitFor({ state: estado }); };
    await soma('1', '0');
    assert.equal(await minhaData(), '1979', 'só depois do sim da própria pessoa');
    assert.match(await page.locator('#slip').textContent(), /a sua foto de perfil aparecem também/);
    await J('PUT', '/api/me/soma', { on: true }); await page.reload(); // quem disse sim antes, só às datas
    await soma('foto', 'foto', 'detached');
    if (process.env.FOTOS) { await page.locator('#slip').screenshot({ path: process.env.FOTOS + '/ficha-limpa.png' }); await page.locator('#slip .perfilbtn').click(); await page.locator('#slip').screenshot({ path: process.env.FOTOS + '/tres-pontinhos.png' }); await page.locator('#slip .perfilbtn').click(); }
    assert.equal((await (await J('GET', '/api/tree')).json()).me.somaFoto, true);
    await soma('0', '1');
    assert.equal(await minhaData(), '');
    await J('DELETE', `/api/admin/cross-links/link/${pv.hubId}`); await page.goto(`${base}/#${ids.avo}`); await page.reload();
    // Linhagem: na árvore da pessoa ligada sobem os bisavós e tataravós de lá, tracejados, e a janela lista as gerações.
    let acima = ''; for (const [n, y] of [['Quinto Lopes', '1780'], ['Tataravô Lopes', '1810'], ['Bisavô Lopes', '1840'], ['Avô de Lá', '1870'], ['Pai de Lá', '1900']]) acima = await nj({ name: n, sex: 'm', birth: y, death: String(+y + 60), fatherId: acima });
    const conjLa = await nj({ name: 'Cônjuge Lopes', birth: '1960', fatherId: acima }), conjCa = await nova('Cônjuge Lopes', { birth: '1960' });
    await J('POST', `/${code}/api/cross-link/request`, { personId: conjLa, toBook: '', guessName: 'Cônjuge Lopes', tudo: true }, HJ);
    await J('PUT', `/${code}/api/admin/family-name`, { name: 'Família Lopes' }, HJ);
    const pl = (await (await J('GET', '/api/admin/cross-links')).json()).pending[0];
    await J('POST', `/api/admin/cross-links/${pl.id}/decide`, { matchPersonId: conjCa, opcoes: { nomes: true, datas: true, historias: true } });
    await page.goto(`${base}/#${conjCa}`); await page.reload();
    await page.locator('#fig .card.la', { hasText: 'Bisavô Lopes' }).waitFor();
    await page.locator('#gens').selectOption('5'); await page.locator('#fig .card.la', { hasText: 'Tataravô Lopes' }).waitFor();
    if (process.env.FOTOS) await page.locator('.scroll:has(#fig)').screenshot({ path: process.env.FOTOS + '/linhagem.png' });
    await J('PUT', `/${code}/api/people/${(await (await J('GET', `/${code}/api/tree`, undefined, HJ)).json()).people.find(p => p.name === 'Bisavô Lopes').id}`, { birthPlace: 'Braga, Portugal', notes: 'Veio de navio com dois irmãos.' }, HJ);
    await page.locator('#fig .card.la', { hasText: 'Bisavô Lopes' }).evaluate(b => b.click()); await page.locator('#xfBody h4', { hasText: '5 gerações acima' }).waitFor();
    await page.locator('#xfBody li', { hasText: 'Bisavô Lopes' }).getByText('Veio de navio com dois irmãos.').waitFor(); // tocar no cartão já abre a ficha dele
    assert.ok(/Tataravós \(1\)[\s\S]*Bisavós \(1\)[\s\S]*Avós \(1\)[\s\S]*Pais \(1\)/.test(await page.locator('#xfBody').textContent()));
    if (process.env.FOTOS) await page.locator('#xfdlg').screenshot({ path: process.env.FOTOS + '/linhagem-janela.png' });
    await page.locator('#xfdlg .closeDlg').click(); await page.locator('#gens').selectOption('4');
    await J('DELETE', `/api/admin/cross-links/link/${pl.hubId}`); await page.goto(`${base}/#${ids.avo}`); await page.reload();
    // O cônjuge de quem está ligado, mas sem ligação própria: a ficha explica e já abre o pedido preenchido.
    const conj = await nova('Cônjuge Sem Ligação', { birth: '1912', death: '1990', spouseId: ids.avo });
    await page.reload(); await page.goto(`${base}/#${conj}`);
    await page.locator('#slip [data-xlpedir]').waitFor({ state: 'attached' }); await abrirInfo(page, true);
    await page.locator('#fichaInfo [data-xlpedir]').click();
    assert.deepEqual([await page.locator('#xform [name=toBook]').inputValue(), await page.locator('#xform [name=guessName]').inputValue()], [code, 'Cônjuge Sem Ligação']);
    await page.locator('#xdlg .closeDlg').click();
    await page.reload(); await page.goto(`${base}/#${bisaAqui}`);
    await page.waitForFunction(() => /1890\s*do livro da família Lopes/.test(document.querySelector('#slip')?.textContent || ''));
    await doMenu(page, '#adminBtn');
    await page.locator('details[data-sec="ligacoes"]').evaluate(d => { d.open = true; });
    await page.locator('#xlLinks').getByText('Parentes repetidos já confirmados (1)').waitFor();
    await page.locator('#xlLinks .actions [data-xlundo]').click(); await page.locator('#xlLinks .actions [data-xlundo]').click();
    await page.waitForFunction(() => !document.querySelector('[data-xlundo]'));
    assert.ok(!(await (await J('GET', '/api/tree')).json()).crossLinks[ids.avo], 'desfez a ligação');
    for (const b of app.locals.books.list()) app.locals.books.stop(b.code);
  }

  // "Não sou eu" e "Denunciar" ficam dentro de Mais, nada solto embaixo da ficha (pedido do Leo, 24/12/2026).
  { const pid = ids.pai; await page.goto(base + '/#' + pid); await page.locator('#slip .fichaacoes').waitFor();
    const eu = body => page.evaluate(b => fetch('/api/me/person', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.status), body);
    assert.equal(await eu({ personId: pid }), 200);
    await page.reload(); await page.locator('#slip .fichaacoes').waitFor();
    assert.equal(await page.locator('#slip .eumesmo').count(), 0, 'sem a linha solta "Esta pessoa é você"');
    assert.equal(await page.locator('#slip [data-report="person"]:visible').count(), 0, 'Denunciar escondido até abrir o Mais');
    await page.locator('#slip [data-drop="acMais"]').click();
    await page.locator('#acMais [role=menuitem][data-act="notme"]').waitFor();
    await page.locator('#acMais [role=menuitem][data-report="person"]').click();
    await page.waitForSelector('#repdlg[open]'); await page.locator('#repdlg .closeDlg').first().click();
    await page.waitForFunction(() => !document.querySelector('#repdlg').open);
    assert.equal(await eu({ personId: '' }), 200);
    await page.reload(); await page.locator('#slip .fichaacoes').waitFor(); }
  // Site sem e-mail configurado: "Esqueci a senha" continua lá e o pedido vai para o administrador
  const nomail = await browser.newContext();
  const np = await nomail.newPage();
  np.on('pageerror', e => errors.push('sem e-mail: ' + e.message));
  await np.route('**/api/status', async route => { const r = await route.fetch(); const j = await r.json(); j.codeLogin = false; await route.fulfill({ response: r, json: j }); });
  await np.goto(base + '/entrar');
  await np.waitForSelector('#auth:not([hidden]) #authForm');
  assert.ok(!(await np.locator('#codeBtn').isVisible()), 'sem e-mail não oferece código por e-mail');
  assert.ok(await np.locator('#forgotBtn').isVisible(), 'sem e-mail ainda mostra "Esqueci a senha"');
  await np.locator('#forgotBtn').click();
  assert.equal((await np.locator('#authBtn').textContent()).trim(), 'Pedir senha nova');
  assert.match(await np.locator('#authSub').textContent(), /administrador/);
  await nomail.close();

  assert.deepEqual(errors, [], 'sem erros de JavaScript na página: ' + errors.join(' | '));

  console.log('OK: navegador de verdade — clicar num parente, voltar, editar e trocar senha, enviar uma conversa preparada pela IA, ouvir cada parte em voz alta, achar nome parecido pelo som (o mais parecido primeiro), microfone da busca que lê quem achou, contar falando (gravar áudio), pergunta da semana, versões da família, outros apelidos, quem é esse na foto, recortar a foto de perfil, cozinha e ditados, mapa dos lugares, enviar a árvore ou o mapa como foto, livro para imprimir, blog de dicas (escrever, publicar, ler e ouvir), página de entrada no computador e no celular, sem travar nem erro de JS');
  await browser.close();
  server.close(); fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
})().catch(async e => {
  console.error('FALHOU:', e.stack);
  try { server.close(); } catch {}
  process.exit(1);
});
