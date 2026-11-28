'use strict';
// O guia de importação de relatos (Administrar > Cópias de segurança e importar) promete coisas
// sobre o importador: nomes de botões, campos aceitos e um exemplo de lote. Este teste confere
// que o que o guia diz continua verdade. Se mudar o importador, mude o guia junto.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-guia-'));
Object.assign(process.env, { DATA_DIR: dir, SMTP_HOST: 'test', SMTP_USER: 'site@ex.com', SMTP_PASS: 'x' });
const { app, db } = require('../server');
const { fieldOf, parseRows } = require('../src/lote');
const { readFolder } = require('../src/relatos');

const pub = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const guia = (html.match(/<details class="guia" id="guiaRelato">([\s\S]*?)<\/details>/) || [])[1];
assert.ok(guia, 'o guia está na página de administrar');
assert.ok(html.indexOf('id="guiaRelato"') > html.indexOf('data-sec="copias"'), 'o guia fica em Cópias de segurança e importar');
const prompt = unesc((guia.match(/<pre id="relPrompt">([\s\S]*?)<\/pre>/) || [])[1] || '');
assert.ok(prompt.length > 500, 'o prompt está num quadro');
assert.match(guia, /id="copyPrompt">Copiar prompt</, 'botão Copiar prompt');

// Todo botão ou seção que o guia cita existe com esse nome.
for (const t of ['Baixar dados (JSON)', 'Escolher pasta do relato', 'Escolher .zip', 'Relatos de entrevista', 'Lote de um relatório de entrevista', 'Relatos já importados e pendências'])
  assert.ok(html.replace(guia, '').includes(t), `o guia cita "${t}", que precisa existir na página`);
for (const t of ['É esta pessoa', 'É outra pessoa: criar nova', 'Pular por enquanto', 'Usar o novo', 'Manter o atual', 'Aplicar'])
  assert.ok(appJs.includes(t), `o guia cita o botão "${t}", que precisa existir no app.js`);

// Todo campo que o prompt manda usar é reconhecido pelo importador (nenhum vira nota sem querer).
const campos = prompt.split('Campo (use só estes):')[1].split('Qualquer outra')[0]
  .split('\n').map(l => l.replace(/^-\s*/, '').replace(/\(.*\)/, '').trim()).filter(Boolean).join(',').split(',').map(s => s.trim()).filter(Boolean);
assert.ok(campos.length >= 20, 'lista de campos: ' + campos);
for (const c of campos) assert.ok(fieldOf(c), `campo "${c}" do prompt não é reconhecido pelo importador`);

// O cabeçalho que o prompt pede é o que o importador procura.
const exemplo = prompt.split(/Exemplo de lote\.csv[^\n]*\n/)[1].trim();
assert.ok(exemplo.startsWith('Ação,Pessoa,Campo,Valor,Fonte,Confiança\n'));
assert.equal(parseRows(exemplo).rows.length, 8, 'o exemplo tem 8 linhas');

// Arquivos salvos pelo Bloco de Notas do Windows: com BOM, em Latin-1 ou com ".txt" escondido no fim.
{
  const bom = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(exemplo)]);
  const latin = Buffer.from(exemplo, 'latin1');
  for (const [nome, data] of [['lote.csv', bom], ['lote.csv', latin], ['lote.csv.txt', Buffer.from(exemplo)]]) {
    const st = readFolder([{ name: '2026-03-14_tia-rosinha/' + nome, data }]);
    assert.equal(st.meta.id, '2026-03-14_tia-rosinha');
    const pr = parseRows(st.lote); assert.ok(!pr.error, nome + ': ' + pr.error); assert.equal(pr.rows.length, 8);
    assert.equal(pr.rows[4].acao, 'VÍNCULO', 'acentos lidos certo');
  }
}

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
(async () => {
  const r = await fetch(base + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Admin', email: 'admin@ex.com', password: 'senha-forte-1', terms: true, adult: true }) });
  const sid = (r.headers.getSetCookie().find(c => c.startsWith('sid=')) || '').split(';')[0];
  const call = (method, url, body) => fetch(base + url, { method, headers: body instanceof FormData ? { cookie: sid } : { cookie: sid, 'content-type': 'application/json' }, body: body instanceof FormData ? body : body && JSON.stringify(body) }).then(async x => ({ status: x.status, data: await x.json() }));
  // A árvore já tem as duas pessoas que o exemplo diz que já estão nela.
  const candida = (await call('POST', '/api/people', { name: 'Cândida Ferraz', sex: 'f' })).data;
  const aristeu = (await call('POST', '/api/people', { name: 'Aristeu Ferraz Bastos', sex: 'm', birth: '12/05/1933', death: '1990' })).data;

  // A pasta do exemplo, do jeito que o guia manda montar, entra sem erro e sem alerta.
  const ficha = '# Ficha do relato\n- ID: 2026-03-14_tia-rosinha\n- Lado: da mãe\n- Fonte: Rosalina Prado ("tia Rosinha"), tia-avó, Juiz de Fora\n- Data do relato: 14/03/2026\n- Meio: telefone\n';
  const fd = new FormData();
  fd.append('files', new Blob([ficha]), '2026-03-14_tia-rosinha/ficha.md');
  fd.append('files', new Blob(['# Relato: Rosalina Prado ("tia Rosinha"), 14/03/2026\n## 1. Quem contou\nNada.\n']), '2026-03-14_tia-rosinha/relato.md');
  fd.append('files', new Blob([exemplo + '\n']), '2026-03-14_tia-rosinha/lote.csv');
  fd.append('files', new Blob([Buffer.from('%PDF-1.4 teste')]), '2026-03-14_tia-rosinha/material/certidao.pdf');
  const up = await call('POST', '/api/admin/relatos/upload', fd);
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal(up.data.relato.fonte, 'Rosalina Prado ("tia Rosinha"), tia-avó, Juiz de Fora', 'a Fonte da ficha.md é lida');
  assert.equal(up.data.relato.data, '14/03/2026', 'a Data do relato da ficha.md é lida');
  assert.equal(up.data.alerts.length, 0, 'sem alertas: ' + JSON.stringify(up.data.alerts));
  assert.deepEqual(up.data.rows.filter(x => x.erro).map(x => x.n + ': ' + x.erro), [], 'nenhuma linha do exemplo dá erro');
  const ap = await call('POST', '/api/admin/relatos/run', { token: up.data.token, apply: true });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));

  const P = id => db.prepare('SELECT * FROM people WHERE id=?').get(id);
  const lind = db.prepare("SELECT * FROM people WHERE name='Lindalva Prado'").get(), osv = db.prepare("SELECT * FROM people WHERE name='Osvaldo Prado'").get();
  assert.ok(lind && osv, 'as pessoas novas foram criadas');
  assert.equal(lind.nick, 'Dalvinha', 'apelido entre parênteses e aspas');
  assert.equal(lind.sex, 'f'); assert.equal(osv.sex, 'm');
  assert.equal(lind.father_id, osv.id, 'pais: pai'); assert.equal(lind.mother_id, candida.id, 'pais: mãe');
  const ar = P(aristeu.id);
  assert.equal(ar.birth, '12/05/1933', 'CONFIRMAR não troca a data melhor pela mais vaga');
  assert.match(ar.sources, /nascimento 1933: Tia Rosinha 14\/03\/2026 \(relato direto\)/, 'CONFIRMAR acrescenta a fonte');
  assert.equal(ar.death_place, 'Juiz de Fora, MG', 'valor com vírgula entre aspas');
  assert.ok(db.prepare("SELECT 1 FROM notes WHERE person_id=? AND kind='memory' AND text LIKE 'Gostava de contar causos%'").get(aristeu.id), 'lembrança');
  assert.ok(db.prepare('SELECT 1 FROM relato_people WHERE relato_id=? AND person_id=?').get('2026-03-14_tia-rosinha', aristeu.id), 'o relato aparece na ficha');

  // Mandar a mesma pasta de novo, com uma linha corrigida: só a linha nova entra.
  const fd2 = new FormData();
  fd2.append('files', new Blob([exemplo.replace('"Juiz de Fora, MG"', '"Ubá, MG"') + '\n']), '2026-03-14_tia-rosinha/lote.csv');
  const up2 = await call('POST', '/api/admin/relatos/upload', fd2);
  assert.ok(up2.data.relato.existing);
  assert.equal(up2.data.rows.filter(x => x.done).length, 7, 'as 7 linhas iguais não repetem');
  const dv = up2.data.alerts.find(a => a.type === 'divergence');
  assert.ok(dv, 'dado diferente do atual: o site pergunta (Usar o novo / Manter o atual)');

  console.log('OK: guia de importação — botões citados existem, campos do prompt são aceitos, o exemplo entra sem erro, arquivos do Windows (BOM, Latin-1, .txt) são lidos');
  server.close(); fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
})().catch(e => { console.error('FALHOU:', e.stack); try { server.close(); } catch {} process.exit(1); });
