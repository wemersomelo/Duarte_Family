'use strict';
// Checagem rápida do HTML, sem servidor e sem navegador: pega o tipo de erro que travou o
// "Fechar" em produção (dois elementos com o mesmo id) e seletores que o app.js usa mas que
// não existem mais no HTML (referência órfã, geralmente de uma renomeação esquecida).
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const pub = path.join(__dirname, '..', 'public');
const htmlFiles = fs.readdirSync(pub).filter(f => f.endsWith('.html'));

for (const file of htmlFiles) {
  const html = fs.readFileSync(path.join(pub, file), 'utf8');
  const ids = [...html.matchAll(/\sid="([^"{}]+)"/g)].map(m => m[1]);
  const seen = new Set(), dup = new Set();
  for (const id of ids) (seen.has(id) ? dup : seen).add(id);
  assert.equal(dup.size, 0, `${file}: id duplicado: ${[...dup].join(', ')}`);
}

// Todo "#algumId" que o app.js usa como seletor precisa existir em algum .html, ou ser um id
// que o próprio app.js cria na hora (innerHTML de um cartão, por exemplo).
const appJs = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const allIds = new Set([
  ...htmlFiles.flatMap(file => [...fs.readFileSync(path.join(pub, file), 'utf8').matchAll(/\sid="([^"{}]+)"/g)].map(m => m[1])),
  ...[...appJs.matchAll(/\sid="([^"{}$]+)"/g)].map(m => m[1])
]);
const used = new Set();
for (const re of [/\$\(['"]#([A-Za-z][\w-]*)['"]\)/g, /getElementById\(['"]([A-Za-z][\w-]*)['"]\)/g]) {
  for (const m of appJs.matchAll(re)) used.add(m[1]);
}
const missing = [...used].filter(id => !allIds.has(id));
assert.equal(missing.length, 0, `app.js usa estes ids, que não existem em nenhum .html: ${missing.join(', ')}`);

// "Como usar o site": todo botão ou seção que as lições citam em negrito existe na tela com esse nome.
// Mudou o nome de um botão? Mude a lição junto.
const indexHtml = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const ajuda = (indexHtml.match(/<div id="ajuda">[\s\S]*?<\/dialog>/) || [])[0];
assert.ok(ajuda, 'as lições estão na janela Como usar o site');
const tela = [indexHtml.replace(ajuda, ''), appJs, fs.readFileSync(path.join(pub, 'blog-escrever.html'), 'utf8'), fs.readFileSync(path.join(pub, '..', 'src', 'livro.js'), 'utf8')].join('\n').replace("+ ${role === 'father' ? 'Pai' : 'Mãe'}", '+ Pai + Mãe');
for (const [, t] of ajuda.matchAll(/<b>([^<]+)<\/b>/g)) assert.ok(tela.includes(t), `"Como usar o site" cita "${t}", que não existe mais na tela`);
const licoes = [...ajuda.matchAll(/data-aj="([^"]+)"/g)].map(m => m[1]);
assert.equal(new Set(licoes).size, licoes.length, 'cada lição tem um nome só dela');

// Scripts do servidor sem erro de sintaxe, e a publicação automática só roda com os testes verdes.
const { execFileSync } = require('child_process');
const scripts = path.join(__dirname, '..', 'scripts');
for (const f of fs.readdirSync(scripts).filter(f => f.endsWith('.sh'))) execFileSync('bash', ['-n', path.join(scripts, f)]);
const publicar = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'publicar.yml'), 'utf8');
assert.match(publicar, /workflows: \[Testes\]/, 'publicar.yml precisa esperar o workflow Testes');
assert.match(publicar, /branches: \[main\]/, 'publicar.yml só pode publicar a main');
assert.match(publicar, /conclusion == 'success'/, 'publicar.yml só pode publicar com os testes verdes');
assert.match(fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'test.yml'), 'utf8'), /^name: Testes$/m, 'o nome do workflow de testes mudou: ajuste publicar.yml');

console.log(`OK: HTML sem id duplicado (${htmlFiles.join(', ')}), e todos os ${used.size} seletores de id do app.js existem`);
