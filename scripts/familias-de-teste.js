'use strict';
// Cria duas famílias de mentira, já ligadas, num site local que está ligado e VAZIO.
// Uso: node familias-de-teste.js http://localhost:3000
const base = process.argv[2] || 'http://localhost:3000', SENHA = 'teste-12345';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) { console.error('Só funciona no site local.'); process.exit(1); }
function cliente() {
  const jar = {};
  return async (m, u, b) => {
    const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', cookie: Object.entries(jar).map(x => x.join('=')).join('; ') }, body: b && JSON.stringify(b) });
    for (const c of r.headers.getSetCookie()) { const [k, ...v] = c.split(';')[0].split('='); jar[k] = v.join('='); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${m} ${u}: ${r.status} ${d.error || ''}`);
    return d;
  };
}
(async () => {
  const leo = cliente(), joao = cliente();
  if (!(await leo('GET', '/api/status')).needsSetup) throw new Error('Este site já tem contas. Use uma pasta de dados vazia.');
  await leo('POST', '/api/setup', { name: 'Léo (teste)', email: 'leo@teste.com', password: SENHA, terms: true, adult: true, family: 'Família Duarte (teste)' });
  const L = d => leo('POST', '/api/people', d).then(r => r.id);
  const bento = await L({ name: 'Bento Duarte', sex: 'm', birth: '1890', birthPlace: 'Malacacheta, MG', death: '1965' });
  const antonio = await L({ name: 'Antônio Duarte', sex: 'm', birth: '1918', birthPlace: 'Itaipé, MG', death: '1990', fatherId: bento });
  const rosa = await L({ name: 'Rosa Duarte', sex: 'f', birth: '1922', death: '2001', fatherId: bento });
  const carlos = await L({ name: 'Carlos Duarte', sex: 'm', birth: '1950', birthPlace: 'Catuji, MG', fatherId: antonio });
  await L({ name: 'Ana Duarte', sex: 'f', birth: '1980', fatherId: carlos });
  await leo('POST', '/api/livro-pedido', { name: 'João', email: 'joao@teste.com', family: 'Lopes (teste)', consent: true });
  const av = (await leo('GET', '/api/notifications')).notifications.find(n => n.bookRequest);
  const { code, setupKey } = await leo('POST', `/api/admin/book-requests/${av.bookRequest.id}/approve`);
  const J = (m, u, b) => joao(m, `/${code}${u}`, b), P = d => J('POST', '/api/people', d).then(r => r.id);
  await J('POST', '/api/setup', { name: 'João (teste)', email: 'joao@teste.com', password: SENHA, terms: true, adult: true, setupKey, family: 'Família Lopes (teste)' });
  // Bento e Rosa estão nos dois livros, cada um sabendo uma parte: o site deve sugerir os dois.
  const bentoLa = await P({ name: 'Bento Duarte', sex: 'm', death: '1965', deathPlace: 'Novo Cruzeiro, MG', notes: 'Veio de Minas Novas a pé.' });
  const mae = await P({ name: 'Sebastiana Lopes', sex: 'f', birth: '1895', birthPlace: 'Novo Cruzeiro, MG', death: '1970' });
  const comum = await P({ name: 'Antônio Lopes Duarte', sex: 'm', birth: '1918', deathPlace: 'Teófilo Otoni, MG', death: '1990', nick: 'Tonico', notes: 'Era tropeiro e levava café até Teófilo Otoni.', motherId: mae, fatherId: bentoLa });
  await P({ name: 'Rosa Duarte', sex: 'f', birthPlace: 'Itaipé, MG', death: '2001', fatherId: bentoLa });
  const zefa = await P({ name: 'Zefa Lopes', sex: 'f', birth: '1955', birthPlace: 'Teófilo Otoni, MG', fatherId: comum });
  await P({ name: 'Marcos Lopes', sex: 'm', birth: '1985', motherId: zefa });
  await P({ name: 'Menina Lopes (menor, não pode aparecer)', sex: 'f', birth: String(new Date().getFullYear() - 8), motherId: zefa, minorConsent: true });
  await J('POST', '/api/cross-link/request', { personId: comum, toBook: '', guessName: 'Antônio Duarte' });
  const pd = (await leo('GET', '/api/admin/cross-links')).pending[0];
  await leo('POST', `/api/admin/cross-links/${pd.id}/decide`, { matchPersonId: antonio });
  const fam = await leo('GET', `/api/cross-link/${antonio}/family`), rep = (await leo('GET', '/api/admin/cross-links/repetidos')).pairs.map(x => x.name);
  if (rep.length !== 2) throw new Error('Esperava 2 parentes repetidos, achou ' + rep.length);
  console.log(JSON.stringify({ livroDoLeo: `${base}/entrar`, email1: 'leo@teste.com', livroDoJoao: `${base}/${code}`, email2: 'joao@teste.com', senha: SENHA, ficha: `${base}/#${antonio}`, repetidos: rep, fichaRosa: `${base}/#${rosa}`, conferencia: fam }, null, 1));
})().catch(e => { console.error('ERRO:', e.message); process.exit(1); });
