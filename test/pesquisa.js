'use strict';
// Pesquisa genealógica: pontas abertas (gente sem pai ou mãe) e os links montados para cada
// fonte externa. Roda num diretório temporário: `npm test`.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arvore-pesquisa-'));
process.env.DATA_DIR = dir;
const { app } = require('../server');

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    let payload; if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(base + url, { method, headers, body: payload });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
}

(async () => {
  const admin = client(), tia = client();
  assert.equal((await admin('POST', '/api/setup', { name: 'Admin', email: 'admin@ex.com', password: 'senha-forte-1', terms: true, adult: true })).status, 200);
  const inv = (await admin('POST', '/api/admin/invites', { role: 'member' })).data.token;
  assert.equal((await tia('POST', '/api/invites/' + inv, { name: 'Tia', email: 'tia@ex.com', password: 'senha-forte-2', terms: true, adult: true })).status, 200);

  const imp = await admin('POST', '/api/admin/import', {
    people: [
      { id: 'avo', name: 'Aristeu Ferraz Bastos', sex: 'm', birth: '1933', birthPlace: 'Juiz de Fora, MG' },
      { id: 'neto', name: 'Neto Teste', fatherId: 'avo' }
    ]
  });
  assert.deepEqual(imp.data, { added: 2, updated: 0 });

  // só o administrador vê a pesquisa
  assert.equal((await tia('GET', '/api/admin/pesquisa')).status, 403, 'membro não administra a pesquisa');

  // avo não tem pai nem mãe: é uma ponta aberta. neto tem pai (avo) e falta só a mãe: também é ponta.
  const list = (await admin('GET', '/api/admin/pesquisa')).data;
  const avoLead = list.pontas.find(p => p.id === 'avo');
  const netoLead = list.pontas.find(p => p.id === 'neto');
  assert.ok(avoLead, 'avô sem pai nem mãe aparece como ponta aberta');
  assert.deepEqual(avoLead.missing, ['pai', 'mãe']);
  assert.ok(netoLead, 'neto sem mãe também aparece');
  assert.deepEqual(netoLead.missing, ['mãe']);
  assert.equal(avoLead.status, 'aberta', 'sem nada marcado ainda, status padrão é aberta');
  assert.ok(list.fontes.some(f => f.key === 'familysearch'));

  // link do FamilySearch: nome dividido, local e ano (com folga de 2 anos)
  const det = (await admin('GET', '/api/admin/pesquisa/avo')).data;
  const fs_ = det.checks.find(c => c.source === 'familysearch');
  assert.ok(fs_.auto, 'familysearch tem busca pronta, não só a porta de entrada');
  const u = new URL(fs_.url);
  assert.equal(u.searchParams.get('q.givenName'), 'Aristeu');
  assert.equal(u.searchParams.get('q.surname'), 'Ferraz Bastos');
  assert.equal(u.searchParams.get('q.birthLikePlace'), 'Juiz de Fora, MG');
  assert.equal(u.searchParams.get('q.birthLikeDate.from'), '1931');
  assert.equal(u.searchParams.get('q.birthLikeDate.to'), '1935');

  // matricula online não busca por nome: só a porta de entrada
  const mat = det.checks.find(c => c.source === 'matricula');
  assert.equal(mat.auto, false);
  assert.equal(mat.url, 'https://data.matricula-online.eu/en/');

  // Arquivo Público Mineiro: busca pronta com o último sobrenome
  const apm = det.checks.find(c => c.source === 'apm');
  assert.ok(apm.auto);
  assert.equal(new URL(apm.url).searchParams.get('query'), 'Bastos');
  assert.ok(apm.url.startsWith('https://www.siaapm.cultura.mg.gov.br/modules/brtbusca/?'), 'endereço que o Leo escolheu');
  assert.equal(new URL(det.checks.find(c => c.source === 'apm_imigrantes').url).searchParams.get('query'), 'Bastos');

  // digitarq sem distrito escolhido: portal central; com distrito: busca pronta
  const dig = det.checks.find(c => c.source === 'digitarq');
  assert.equal(dig.url, 'https://digitarq.arquivos.pt/');
  const digOk = await admin('POST', '/api/admin/pesquisa/avo/fonte/digitarq', { status: 'buscando', district: 'adlra' });
  assert.equal(digOk.status, 200);
  const digRow = digOk.data.checks.find(c => c.source === 'digitarq');
  assert.equal(digRow.url, 'https://digitarq.adlra.arquivos.pt/results?t=Ferraz%20Bastos');
  assert.equal(digRow.status, 'buscando');

  // marcar uma fonte como encontrada, com nota, e reler
  const ok = await admin('POST', '/api/admin/pesquisa/avo/fonte/familysearch', { status: 'encontrado', note: 'Certidão de batismo, paróquia de Juiz de Fora.' });
  assert.equal(ok.status, 200);
  const det2 = (await admin('GET', '/api/admin/pesquisa/avo')).data;
  const fs2 = det2.checks.find(c => c.source === 'familysearch');
  assert.equal(fs2.status, 'encontrado'); assert.equal(fs2.note, 'Certidão de batismo, paróquia de Juiz de Fora.');

  // status inválido é rejeitado; fonte inexistente também
  assert.equal((await admin('POST', '/api/admin/pesquisa/avo/fonte/familysearch', { status: 'lixo' })).status, 400);
  assert.equal((await admin('POST', '/api/admin/pesquisa/avo/fonte/nao-existe', { status: 'pendente' })).status, 404);
  assert.equal((await admin('GET', '/api/admin/pesquisa/nao-existe')).status, 404);

  // link guardado só se for http(s)
  const bad = await admin('POST', '/api/admin/pesquisa/avo/fonte/hemeroteca', { status: 'encontrado', url: 'javascript:alert(1)' });
  assert.equal(bad.data.checks.find(c => c.source === 'hemeroteca').url, 'https://memoria.bn.gov.br/hdb/periodico.aspx');

    // arquivar a ponta: some da contagem "aberta", mas continua na lista
  assert.equal((await admin('POST', '/api/admin/pesquisa/neto/status', { status: 'arquivada', note: 'linhagem perdida, sem mais fonte' })).status, 200);
  const list2 = (await admin('GET', '/api/admin/pesquisa')).data;
  const netoLead2 = list2.pontas.find(p => p.id === 'neto');
  assert.equal(netoLead2.status, 'arquivada');
  assert.equal(netoLead2.note, 'linhagem perdida, sem mais fonte');

  // quem tem pai e mãe não é ponta aberta
  await admin('POST', '/api/admin/import', { people: [{ id: 'bisavo', name: 'Bisavó Teste', sex: 'f' }, { id: 'neto', name: 'Neto Teste', fatherId: 'avo', motherId: 'bisavo' }] });
  const list3 = (await admin('GET', '/api/admin/pesquisa')).data;
  assert.ok(!list3.pontas.find(p => p.id === 'neto'), 'com pai e mãe preenchidos, deixa de ser ponta aberta');

  // juntar fichas: o que foi anotado na pesquisa da ficha apagada passa para a que fica
  await admin('POST', '/api/admin/import', { people: [{ id: 'avo2', name: 'Aristeu F. Bastos' }] });
  await admin('POST', '/api/admin/pesquisa/avo2/fonte/museu_imigracao', { status: 'sem_resultado', note: 'nada em Santos' });
  const mg = await admin('POST', '/api/admin/merge', { keep: 'avo', remove: 'avo2' });
  assert.equal(mg.status, 200, JSON.stringify(mg.data));
  const det3 = (await admin('GET', '/api/admin/pesquisa/avo')).data;
  assert.equal(det3.checks.find(c => c.source === 'museu_imigracao').note, 'nada em Santos');
  assert.equal(det3.checks.find(c => c.source === 'familysearch').status, 'encontrado', 'o da ficha que fica não é sobrescrito');

  console.log('pesquisa: ok');
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => server.close());
