'use strict';
// O passo a passo "Enviar conversa" (relato preparado por uma IA) promete coisas sobre o
// importador: nomes de botões, campos aceitos e um exemplo de lote. Este teste confere
// que o que o guia diz continua verdade. Se mudar o importador, mude o guia junto.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-guia-'));
Object.assign(process.env, { DATA_DIR: dir, SMTP_HOST: 'test', SMTP_USER: 'site@ex.com', SMTP_PASS: 'x' });
const { app, db } = require('../server');
const { fieldOf, parseRows } = require('../src/lote');
const { readFolder, splitOne } = require('../src/relatos');

const pub = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const guia = (html.match(/<dialog id="envdlg"[^>]*>([\s\S]*?)<\/dialog>/) || [])[1];
assert.ok(guia, 'o passo a passo está no diálogo Enviar conversa');
assert.match(html, /id="relBtn"[^>]*>Enviar conversa</, 'botão Enviar conversa no topo');
const prompt = unesc((guia.match(/<pre id="relPrompt">([\s\S]*?)<\/pre>/) || [])[1] || '');
assert.ok(prompt.length > 500, 'o prompt está num quadro');
assert.match(guia, /id="copyPrompt">Copiar prompt</, 'botão Copiar prompt');

// Todo botão ou seção que o guia cita existe com esse nome.
for (const t of ['Enviar o arquivo da IA', 'Enviar o texto colado'])
  assert.ok(guia.includes(`>${t}<`), `o guia cita "${t}", que precisa existir como botão`);
for (const t of ['Baixar dados (JSON)', 'Cópias de segurança e importar', 'Relatos de entrevista'])
  assert.ok(html.replace(guia, '').includes(t), `o guia cita "${t}", que precisa existir na página`);
for (const t of ['Aplicar'])
  assert.ok(appJs.includes(t), `o guia cita o botão "${t}", que precisa existir no app.js`);

// Todo campo que o prompt manda usar é reconhecido pelo importador (nenhum vira nota sem querer).
const campos = prompt.split('Campo (use só estes):')[1].split('Qualquer outra')[0]
  .split('\n').map(l => l.replace(/^-\s*/, '').replace(/\(.*\)/, '').trim()).filter(Boolean).join(',').split(',').map(s => s.trim()).filter(Boolean);
assert.ok(campos.length >= 20, 'lista de campos: ' + campos);
for (const c of campos) assert.ok(fieldOf(c), `campo "${c}" do prompt não é reconhecido pelo importador`);

for (const m of ['=== FICHA ===', '=== RELATO ===', '=== LOTE ===']) assert.ok(prompt.includes(m), 'o prompt pede a linha-marco ' + m);

// O cabeçalho que o prompt pede é o que o importador procura.
const exemplo = prompt.split(/Exemplo da parte LOTE[^\n]*\n/)[1].trim();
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

  // O arquivo único que o prompt pede à IA (com as cercas ``` que a IA às vezes põe) entra sem erro e sem alerta.
  const ficha = '# Ficha do relato\n- ID: 2026-03-14_tia-rosinha\n- Lado: da mãe\n- Fonte: Rosalina Prado ("tia Rosinha"), tia-avó, Juiz de Fora\n- Data do relato: 14/03/2026\n- Meio: telefone\n';
  const unico = '```\n=== FICHA ===\n' + ficha + '\n=== RELATO ===\n# Relato: Rosalina Prado ("tia Rosinha"), 14/03/2026\n## 1. Quem contou\nNada.\n\n=== LOTE ===\n' + exemplo + '\n```\n';
  assert.ok(splitOne(unico).lote.startsWith('Ação,'), 'as cercas ``` ficam de fora');
  assert.equal(splitOne('sem marcos'), null);
  const fd = new FormData();
  fd.append('files', new Blob([unico]), 'relato_2026-03-14_tia-rosinha.txt');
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
  fd2.append('files', new Blob([unico.replace('"Juiz de Fora, MG"', '"Ubá, MG"')]), 'relato.txt'); // texto colado: o ID vem da FICHA
  const up2 = await call('POST', '/api/admin/relatos/upload', fd2);
  assert.ok(up2.data.relato.existing);
  assert.equal(up2.data.rows.filter(x => x.done).length, 7, 'as 7 linhas iguais não repetem');
  const dv = up2.data.alerts.find(a => a.type === 'divergence');
  assert.ok(dv, 'dado diferente do atual: o site pergunta (Usar o novo / Manter o atual)');

  // Quem pode adicionar envia; o relato vai para a entrada do administrador, sem mudar a árvore.
  const inv = (await call('POST', '/api/admin/invites', { label: 'prima', role: 'member' })).data.token;
  const ivr = await fetch(base + '/api/invites/' + inv, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Prima Teste', email: 'prima@ex.com', password: 'senha-forte-2', terms: true, adult: true }) });
  assert.equal(ivr.status, 200);
  const msid = (ivr.headers.getSetCookie().find(c => c.startsWith('sid=')) || '').split(';')[0];
  const send = (cookie, body) => { const f = new FormData(); f.append('files', new Blob([body]), 'relato.txt'); return fetch(base + '/api/relatos/enviar', { method: 'POST', headers: { cookie }, body: f }).then(async x => ({ status: x.status, data: await x.json() })); };
  const unico2 = unico.replace(/2026-03-14_tia-rosinha/g, '2026-04-01_tio-ze').replace('"Juiz de Fora, MG"', '"Cataguases, MG"');
  const antes = P(aristeu.id).death_place;
  const env = await send(msid, unico2);
  assert.equal(env.status, 200, JSON.stringify(env.data));
  assert.equal(P(aristeu.id).death_place, antes, 'enviar não muda a árvore');
  assert.equal((await send(msid, 'texto sem as partes')).status, 400, 'texto sem LOTE é recusado');
  assert.ok([401, 403].includes((await send('', unico2)).status), 'sem conta não envia');
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE text LIKE '%enviou uma conversa%'").get(), 'o administrador recebe um aviso');
  const ent = (await call('GET', '/api/admin/relatos')).data.inbox.find(x => x.folder.startsWith('enviados-pelo-site/2026-04-01_tio-ze'));
  assert.ok(ent && ent.state === 'novo', 'aparece na entrada do administrador');
  const pv = await call('POST', '/api/admin/relatos/inbox', { folder: ent.folder });
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  assert.equal(pv.data.relato.id, '2026-04-01_tio-ze');

  console.log('OK: guia de importação — botões citados existem, campos do prompt são aceitos, o arquivo único da IA entra sem erro, membro envia para o administrador conferir, arquivos do Windows (BOM, Latin-1, .txt) são lidos');
  server.close(); fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
})().catch(e => { console.error('FALHOU:', e.stack); try { server.close(); } catch {} process.exit(1); });
