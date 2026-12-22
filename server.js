'use strict';
// Árvore da Família: servidor privado e auto-hospedado.
// Regras: todos os convidados veem; membros adicionam pessoas, informações e
// documentos; cada um só altera o que ele mesmo criou; o administrador altera tudo.

const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { openDb } = require('./src/db');
const { toGedcom } = require('./src/gedcom');
const mail = require('./src/mail');
const BRAND = require('./src/brand');
const { runLote, norm } = require('./src/lote');
const relatos = require('./src/relatos');
const sugestoes = require('./src/sugestoes');
const pesquisa = require('./src/pesquisa');

// PORT pode ser um número ou, nos livros por código, o caminho de um socket local.
const PORT = process.env.PORT && isNaN(process.env.PORT) ? process.env.PORT : Number(process.env.PORT || 3000);
// Livro por código (ex.: /K7P2Q): o site principal abre este mesmo programa para cada família, com banco e pasta próprios.
const BOOK_CODE = /^[A-Z0-9]{4,8}$/.test(process.env.BOOK_CODE || '') ? process.env.BOOK_CODE : '';
const BASE = BOOK_CODE ? '/' + BOOK_CODE : '';
const CPATH = BASE || '/';
const CK = n => BOOK_CODE ? `${n}_${BOOK_CODE}` : n; // cookies de cada livro com nome próprio: não se misturam com os do site principal
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const TRASH_DIR = path.join(UPLOAD_DIR, 'lixeira');
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const SESSION_DAYS = 60;
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 20);
const MAX_USER_STORAGE_MB = Number(process.env.MAX_USER_STORAGE_MB || 2000);
// Ligação entre livros: um socket interno (só no disco, nunca na internet) por onde o livro
// principal (hub) e os livros de família se falam. Todo processo (hub ou livro) herda o mesmo
// caminho e a mesma senha interna, porque o hub as define em si mesmo antes de abrir qualquer livro.
const HUB_SOCK = process.env.HUB_SOCK || path.join(os.tmpdir(), 'dequem-hub.sock');
if (!BOOK_CODE) process.env.HUB_SOCK = HUB_SOCK;
let sharp = null; try { sharp = require('sharp'); } catch { /* sem sharp: fotos guardadas como vieram */ }

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = openDb(path.join(DATA_DIR, 'arvore.db'));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
// Endereço antigo (DOMINIOS_ANTIGOS) leva ao novo (DOMAIN), com o login junto. Antes dos livros: vale para /CÓDIGO também.
if (!BOOK_CODE) app.use(require('./src/dominio').criar().middleware);
// Blog no endereço próprio (BLOG_HOST, ex.: blog.dequem.com.br): antes dos livros, porque blog.../K7P2Q seria um texto, não um livro.
if (!BOOK_CODE) app.use(require('./src/blog').host({ db }));
// Site principal: /CÓDIGO/... vai para o livro daquela família (processo separado).
const books = BOOK_CODE ? null : require('./src/books')({ db, dataDir: DATA_DIR, serverFile: __filename });
if (books) app.use(books.middleware);

// ---------- contagem de visitas (Google Analytics 4) ----------
// GA_ID no .env (ex.: G-ABC123XYZ). Vazio: nada do Google aparece no site, nem o aviso de cookies.
// Com código: public/cookies.js pergunta antes; só quem tocar em "Pode contar" carrega o Google.
const GA_ID = /^G-[A-Z0-9]{4,20}$/.test(String(process.env.GA_ID || '').trim().toUpperCase()) ? String(process.env.GA_ID).trim().toUpperCase() : '';
const GA_CSP = GA_ID ? { script: ' https://www.googletagmanager.com', img: ' https://*.google-analytics.com https://*.googletagmanager.com', connect: " connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com;" } : { script: '', img: '', connect: '' };

// ---------- segurança básica ----------
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'camera=(), microphone=(self), geolocation=(), payment=()', // microfone: gravar conversa falando
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': `default-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org${GA_CSP.img};${GA_CSP.connect} media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'${GA_CSP.script}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`
  });
  if (COOKIE_SECURE) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use(express.json({ limit: '5mb' }));

// ---------- versão dos arquivos do site ----------
// Cada página aponta para /app.js?v=XXXX, /style.css?v=XXXX etc., com um pedaço do "resumo" (hash)
// do arquivo. Assim, quando o arquivo muda, o endereço muda, e nenhum navegador (nem o Cloudflare,
// que guarda .js e .css por 4 horas) usa a cópia velha com a página nova. Foi o que deixou a página
// em branco depois de entrar, no dia em que o menu mudou (21/12/2026).
const versaoCache = new Map();
function versaoDe(nome) {
  if (!versaoCache.has(nome) || process.env.NODE_ENV === 'development') {
    let v = '';
    try { v = crypto.createHash('sha1').update(fs.readFileSync(path.join(__dirname, 'public', nome))).update(nome === 'cookies.js' ? GA_ID || '' : '').digest('hex').slice(0, 10); } catch {}
    versaoCache.set(nome, v);
  }
  return versaoCache.get(nome);
}
// Os ícones (aba, celular, aplicativo) também: sem isso o navegador guarda o desenho antigo por muito tempo.
const comVersao = html => html.replace(/(<script src="|<link rel="stylesheet" href="|<link rel="(?:icon|apple-touch-icon)" href=")\/([a-z0-9-]+\.(?:js|css)|brand\/icon-[a-z0-9-]+\.png)"/g, (m, ini, nome) => { const v = versaoDe(nome); return v ? `${ini}/${nome}?v=${v}"` : m; });
app.use((req, res, next) => {
  const send = res.send;
  res.send = function (body) {
    if (typeof body === 'string' && /^\s*<!DOCTYPE html/i.test(body)) body = comVersao(body);
    return send.call(this, body);
  };
  next();
});

// Bloqueia pedidos de escrita vindos de outros sites (proteção CSRF).
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    const host = req.get('host');
    try { if (new URL(origin).host !== host) return res.status(403).json({ error: 'Origem não permitida.' }); }
    catch { return res.status(403).json({ error: 'Origem não permitida.' }); }
  }
  next();
});

// ---------- sessões ----------
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(c => {
    const i = c.indexOf('=');
    if (i > 0) { try { out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); } catch { /* cookie inválido: ignora */ } }
  });
  return out;
}
function setSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(token, userId, expires);
  res.setHeader('Set-Cookie', `${CK('sid')}=${token}; HttpOnly; SameSite=Lax; Path=${CPATH}; Max-Age=${SESSION_DAYS * 86400}${COOKIE_SECURE ? '; Secure' : ''}`);
}
app.use((req, res, next) => {
  const sid = parseCookies(req)[CK('sid')];
  req.user = null;
  if (sid) {
    const row = db.prepare('SELECT u.id,u.name,u.email,u.role,u.person_id,u.person_ok,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND u.active=1').get(sid);
    if (row && row.expires > Date.now()) { req.user = { id: row.id, name: row.name, email: row.email, role: row.role, personId: row.person_id || '', personOk: !!row.person_ok }; req.sid = sid; }
  }
  next();
});
// Entrou no livro, entrou no blog: com o blog em endereço próprio, põe o cookie do blog (src/blog.js, passe()).
let blogPasse = null, blogSair = null;
app.use((req, res, next) => { if (req.user && blogPasse) try { blogPasse(req, res); } catch (e) { console.error('blog passe:', e.message); } next(); });
const needUser = (req, res, next) => req.user ? next() : res.status(401).json({ error: 'Entre na sua conta.' });
const needUserOrGuest = (req, res, next) => (req.user || req.guest) ? next() : res.status(401).json({ error: 'Entre na sua conta.' });

// ---------- link da família (só ver, sem cadastro) ----------
// Um link único que o administrador cria, troca ou desliga. Quem entra por ele só vê:
// dos falecidos, tudo; dos vivos, só nome, apelido e ligações de família.
const getSetting = k => (db.prepare('SELECT value FROM settings WHERE key=?').get(k) || {}).value || '';
// Pessoa da árvore escolhida pelo administrador ao convidar: tem de existir, estar viva e ainda não ter conta.
function inviteePerson(pid) {
  pid = String(pid || ''); if (!pid) return { pid: '' };
  const row = db.prepare('SELECT * FROM people WHERE id=?').get(pid);
  if (!row) return { error: 'Pessoa não encontrada na árvore.' };
  if (isDeceased(personOut(row))) return { error: 'Esta pessoa já faleceu.' };
  const u = db.prepare('SELECT name FROM users WHERE person_id=?').get(pid);
  if (u) return { error: `Esta pessoa já está ligada à conta de ${u.name}.` };
  return { pid, name: row.name };
}
const baseUrl = req => (process.env.DOMAIN ? 'https://' + process.env.DOMAIN : `${req.protocol}://${req.get('host')}`) + BASE;
// Mostra só o começo do e-mail (ex.: ma***@gmail.com) para quem pediu acesso neste aparelho.
const maskEmail = e => { const [u, d] = String(e).split('@'); return (u.length <= 2 ? u[0] : u.slice(0, 2)) + '***@' + d; };
// Pessoa inicial de quem não tem pessoa ligada (visitantes): a pessoa do primeiro administrador.
function startPerson() {
  const a = db.prepare("SELECT person_id FROM users WHERE role='admin' AND active=1 AND person_id<>'' ORDER BY id LIMIT 1").get();
  return (a && exists(a.person_id) ? a.person_id : '') || process.env.DEFAULT_PERSON || '';
}
// Nome da família deste livro: escolhido na instalação e editável em Administrar.
const familyName = () => getSetting('familia') || BRAND.family || 'Nossa família';
const setSetting = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
// O hub gera, uma vez, uma senha interna para os livros se reconhecerem no socket (nunca sai daqui).
if (!BOOK_CODE) {
  let hubSecret = getSetting('hub_secret');
  if (!hubSecret) { hubSecret = crypto.randomBytes(24).toString('hex'); setSetting('hub_secret', hubSecret); }
  process.env.HUB_SECRET = hubSecret;
  try { fs.unlinkSync(HUB_SOCK); } catch { /* não existia */ }
  const hubServer = http.createServer(app).listen(HUB_SOCK, () => { try { fs.chmodSync(HUB_SOCK, 0o600); } catch {} });
  hubServer.on('error', e => console.error('socket interno do hub:', e.message));
  hubServer.unref(); // não impede o processo de terminar sozinho (importante para os testes)
}
const GUEST_DAYS = 30;
app.use((req, res, next) => {
  req.guest = false;
  if (!req.user) {
    const fam = parseCookies(req)[CK('fam')], current = getSetting('family_link');
    if (fam && current && fam.length === current.length && crypto.timingSafeEqual(Buffer.from(fam), Buffer.from(current))) req.guest = true;
  }
  next();
});
const DEAD_BEFORE = Number(process.env.FALECIDOS_ATE_ANO || 1915);
function isDeceased(p) {
  if (String(p.death || '').trim() || String(p.deathPlace || '').trim()) return true;
  const y = Number((String(p.birth || '').match(/\d{4}/) || [])[0]);
  return !!y && y <= DEAD_BEFORE;
}
// ---------- proteções dos termos de uso ----------
// Menor de idade: vivo e nascido há menos de 18 anos.
function isMinor(p) {
  if (isDeceased(p)) return false;
  const y = Number((String(p.birth || '').match(/\d{4}/) || [])[0]);
  return !!y && y > new Date().getFullYear() - 18;
}
// O que os outros membros veem de quem é menor ou pediu para ocultar os dados: nome, apelido e ligações (e o ano, para o menor).
function restrictedPerson(p, keepYear) {
  const y = (String(p.birth || '').match(/\d{4}/) || [''])[0];
  return { id: p.id, name: p.name, given: p.given, nick: p.nick, nicks: p.nicks, sex: p.sex, fatherId: p.fatherId, motherId: p.motherId, spouseId: p.spouseId,
    birth: keepYear ? y : '', restricted: true, private: p.private, photoFileId: '', createdBy: p.createdBy, managedBy: p.managedBy };
}
// Pode ver os detalhes desta pessoa? (mesma regra da árvore)
function canSeeDetails(req, row) {
  if (!req.user || req.user.role === 'admin') return true;
  const p = personOut(row), minor = isMinor(p), priv = p.private && !isDeceased(p);
  if (!minor && !priv) return true;
  const mine = req.user.personId;
  return p.id === mine || row.created_by === req.user.id || (minor && !priv && mine && (p.fatherId === mine || p.motherId === mine));
}
function guestPerson(p) {
  if (isDeceased(p)) return { ...p, createdBy: null };
  return { id: p.id, name: p.name, given: p.given, nick: p.nick, nicks: p.nicks, sex: p.sex, fatherId: p.fatherId, motherId: p.motherId, spouseId: p.spouseId, living: true, createdBy: null };
}
const needWriter = (req, res, next) => req.user && req.user.role !== 'viewer' ? next() : res.status(403).json({ error: 'Seu acesso é só de leitura.' });
const needAdmin = (req, res, next) => req.user && req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Só o administrador pode fazer isso.' });
const owns = (req, createdBy) => req.user.role === 'admin' || (createdBy != null && createdBy === req.user.id);
// A própria pessoa (conta ligada a ela) também pode corrigir os seus dados, mesmo que outro parente tenha criado o registro.
const isSelf = (req, p) => !!req.user.personId && req.user.personId === p.id;
// Ficha administrada pela própria pessoa: a conta dela está ligada e confirmada.
const managerOf = pid => { const u = pid && db.prepare("SELECT id FROM users WHERE person_id=? AND person_ok=1 AND active=1").get(pid); return u ? u.id : null; };
const isManager = (req, pid) => !!req.user && managerOf(pid) === req.user.id;
// Parentes diretos de uma pessoa falecida podem corrigir a ficha dela: cônjuge, pais, irmãos,
// filhos, netos e bisnetos. Vale para quem tem a conta ligada à própria ficha.
function kinOfDeceased(myPid, ep) {
  const out = kinOf(myPid, ep);
  const dead = new Set(db.prepare('SELECT * FROM people').all().map(personOut).filter(isDeceased).map(p => p.id));
  return new Set([...out].filter(id => dead.has(id)));
}
// Parentes diretos (vivos ou não) de quem está na ficha myPid: cônjuge, pais, avós, bisavós, irmãos e filhos.
// Do ponto de vista da outra pessoa, myPid é o cônjuge, filho, neto, bisneto, irmão ou pai dela.
function kinOf(myPid, ep) {
  const out = new Set(); if (!myPid) return out;
  ep = ep || effectiveParents();
  const me = ep[myPid]; if (!me) return out;
  // meus pais, avós e bisavós (eu sou filho, neto ou bisneto)
  let gen = [me.f, me.m].filter(Boolean);
  for (let i = 0; i < 3 && gen.length; i++) { gen.forEach(x => out.add(x)); gen = gen.flatMap(x => ep[x] ? [ep[x].f, ep[x].m] : []).filter(Boolean); }
  for (const [id, c] of Object.entries(ep)) {
    if (id === myPid) continue;
    if (c.f === myPid || c.m === myPid) out.add(id); // meus filhos
    if ((me.f && c.f === me.f) || (me.m && c.m === me.m)) out.add(id); // meus irmãos
  }
  for (const r of db.prepare('SELECT id,spouse_id FROM people WHERE id=? OR spouse_id=?').all(myPid, myPid)) { if (r.id !== myPid) out.add(r.id); else if (r.spouse_id) out.add(r.spouse_id); }
  return out;
}
// Contas dos parentes diretos de um falecido (para quem não pode corrigir saber com quem falar).
function kinContacts(pid) {
  const ep = effectiveParents();
  return db.prepare("SELECT id,name,person_id FROM users WHERE person_id<>'' AND person_ok=1 AND active=1 AND role<>'viewer'").all()
    .filter(u => kinOfDeceased(u.person_id, ep).has(pid)).map(u => u.name);
}
const isKinOfDeceased = (req, p) => !!req.user && req.user.role !== 'viewer' && req.user.personOk && kinOfDeceased(req.user.personId).has(p.id);
// Quem altera a ficha: o administrador, a própria pessoa, quem a cadastrou (enquanto ela não assumir a própria ficha)
// e, se a pessoa já faleceu, os parentes diretos dela.
const canManagePerson = (req, p) => req.user.role === 'admin' || isSelf(req, p) || (owns(req, p.created_by) && !managerOf(p.id)) || isKinOfDeceased(req, p);
// Quem remove uma nota, link ou foto: quem acrescentou, o administrador, ou a pessoa dona da ficha (confirmada).
const canRemoveOn = (req, createdBy, pid) => (req.user.role !== 'viewer' && owns(req, createdBy)) || isManager(req, pid);

// ---------- ligação entre livros (pessoa em comum entre duas famílias) ----------
// Só o hub guarda o estado da ligação (tabela cross_links); cada livro só sabe da própria ponta.
// A conversa entre livro e hub passa pelo socket HUB_SOCK, nunca pela internet, e carrega sempre
// a senha interna (x-hub-secret) para ninguém de fora conseguir chamar essas rotas.
const needHubSecret = (req, res, next) => (process.env.HUB_SECRET && req.get('x-hub-secret') === process.env.HUB_SECRET) ? next() : res.status(403).json({ error: 'Acesso interno.' });
function callHub(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const r = http.request({ socketPath: HUB_SOCK, method, path: urlPath, headers: { 'x-hub-secret': process.env.HUB_SECRET || '', ...(data ? { 'content-type': 'application/json' } : {}) } }, resp => {
      let buf = ''; resp.on('data', c => buf += c);
      resp.on('end', () => { let j = {}; try { j = JSON.parse(buf || '{}'); } catch { /* resposta vazia ou inválida */ } resolve({ status: resp.statusCode, body: j }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
// Chama um livro específico pelo código ('' = livro principal) através do hub.
const callBook = (code, method, urlPath, body) => callHub(method, (code ? '/' + code : '') + urlPath, body);
// Juntou duas fichas repetidas: a ligação com outro livro, guardada no hub pelo código da ficha, passa para a que ficou.
// As junções antigas (de antes deste cuidado) são conferidas uma vez, no primeiro acesso depois de ligar.
const moverLigacoes = pares => pares.length ? callHub('POST', '/_hub/cross-pairs/moved', { book: BOOK_CODE, pares }) : Promise.resolve({ status: 200 });
let fusoesConferidas = false;
async function conferirFusoes() {
  if (fusoesConferidas) return;
  const pares = db.prepare("SELECT target,detail FROM activity WHERE action='juntou duas fichas da mesma pessoa' ORDER BY id").all()
    .map(x => { try { return [JSON.parse(x.detail).apagada.id, x.target]; } catch { return null; } }).filter(x => x && x[0] && !exists(x[0]));
  if ((await moverLigacoes(pares)).status === 200) fusoesConferidas = true;
}
// "Lopes" vira "Família Lopes"; quem já escreveu "Família" fica como está.
const semFamilia = n => String(n || '').replace(/^fam[ií]lia\s+/i, '');
const comFamilia = n => /^fam[ií]lia\b/i.test(n) ? n : 'Família ' + n;
// Nome da família de um livro, visto do hub ('' = o próprio livro principal).
const bookFamilyName = code => code ? ((db.prepare('SELECT family FROM books WHERE code=?').get(code) || {}).family || code) : familyName();
// pid é antepassado (pai, avô, bisavô...) de descId?
function isAncestorOf(pid, descId, ep) {
  ep = ep || effectiveParents();
  let gen = [descId];
  for (let i = 0; i < 20 && gen.length; i++) {
    gen = gen.flatMap(x => ep[x] ? [ep[x].f, ep[x].m] : []).filter(Boolean);
    if (gen.includes(pid)) return true;
  }
  return false;
}

// Limite simples de tentativas de login.
const attempts = new Map();
function tooMany(key) {
  const now = Date.now(), a = (attempts.get(key) || []).filter(t => now - t < 15 * 60e3);
  attempts.set(key, a);
  return a.length >= 10;
}
function noteAttempt(key) { const a = attempts.get(key) || []; a.push(Date.now()); attempts.set(key, a); }
function tooManyIp(ip) {
  const now = Date.now(), k = 'ip|' + ip, a = (attempts.get(k) || []).filter(t => now - t < 15 * 60e3);
  attempts.set(k, a);
  return a.length >= 30;
}
// Limite de alterações por pessoa (evita abuso ou um robô enchendo a árvore).
const writes = new Map();
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.user) return next();
  const now = Date.now(), a = (writes.get(req.user.id) || []).filter(t => now - t < 3600e3);
  if (a.length >= 300) return res.status(429).json({ error: 'Muitas alterações em pouco tempo. Espere um pouco.' });
  a.push(now); writes.set(req.user.id, a); next();
});
setInterval(() => {
  const now = Date.now();
  for (const m of [attempts, writes]) for (const [k, a] of m) if (!a.some(t => now - t < 3600e3)) m.delete(k);
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(now);
  db.prepare('DELETE FROM resets WHERE expires < ?').run(now);
}, 3600e3).unref();

// Histórico: quem fez o quê. Exclusões guardam uma cópia para poder recuperar.
function log(req, action, target, detail) {
  db.prepare('INSERT INTO activity(user_id,action,target,detail,at) VALUES(?,?,?,?,?)')
    .run(req.user ? req.user.id : null, action, String(target || '').slice(0, 200), detail ? JSON.stringify(detail).slice(0, 20000) : null, new Date().toISOString());
  if (NOTIFY[action] && req.user) { try { notifyKin(req, action, String(target || ''), detail || {}); } catch (e) { console.error('aviso:', e.message); } }
}
// ---------- avisos: quando alguém mexe numa ficha, os parentes diretos dela e os administradores ficam sabendo ----------
const NOTIFY = {
  'acrescentou informação': 'acrescentou uma informação', 'deixou lembrança': 'deixou uma lembrança',
  'editou pessoa': 'alterou dados', 'enviou arquivos': 'enviou fotos ou documentos', 'adicionou link': 'acrescentou um vídeo ou link',
  'escolheu foto principal': 'trocou a foto de perfil', 'adicionou pessoa': 'cadastrou',
  'removeu informação': 'removeu uma informação', 'removeu link': 'removeu um link', 'removeu arquivo': 'removeu uma foto ou documento'
};
const FIELD_LBL = { name: 'nome', given: 'primeiro nome', nick: 'apelido', nicks: 'outros apelidos', sex: 'sexo', birth: 'nascimento', birth_place: 'local de nascimento', death: 'falecimento', death_place: 'local de falecimento', father_id: 'pai', mother_id: 'mãe', spouse_id: 'cônjuge', relation: 'estado civil', marriage: 'casamento', marriage_place: 'local do casamento', descendants: 'descendentes', notes: 'histórias', sources: 'fontes', color: 'cor/raça', origin: 'origem/etnia' };
function notifyKin(req, action, pid, detail) {
  const p = db.prepare('SELECT id,name FROM people WHERE id=?').get(pid); if (!p) return;
  const nm = id => { const q = id && db.prepare('SELECT name FROM people WHERE id=?').get(id); return q ? q.name : (id || 'vazio'); };
  let text = action === 'adicionou pessoa' ? `${req.user.name} cadastrou ${p.name} na árvore` : `${req.user.name} ${NOTIFY[action]} na ficha de ${p.name}`;
  if (action === 'editou pessoa' && detail.depois) {
    const ch = Object.keys(detail.depois).filter(k => String(detail.antes?.[k] ?? '') !== String(detail.depois[k] ?? '')).map(k => {
      const ref = ['father_id', 'mother_id', 'spouse_id'].includes(k), a = detail.antes?.[k] || '', b = detail.depois[k] || '';
      return k === 'notes' || k === 'sources' ? FIELD_LBL[k] : `${FIELD_LBL[k] || k}: ${ref ? nm(a) : a || 'vazio'} → ${ref ? nm(b) : b || 'vazio'}`;
    });
    if (!ch.length) return;
    text += ': ' + ch.join('; ');
  } else if (detail.text) text += `: "${String(detail.text).slice(0, 200)}"`;
  else if (detail.url) text += `: ${detail.url}`;
  const ep = effectiveParents();
  const to = db.prepare("SELECT id,name,email,role,person_id,email_updates FROM users WHERE active=1 AND id<>?").all(req.user.id)
    .filter(u => u.role === 'admin' || (u.person_id && (u.person_id === pid || kinOf(u.person_id, ep).has(pid))));
  const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
  for (const u of to) ins.run(u.id, pid, text, req.user.id, now());
  // o e-mail sai uma vez por dia, no resumo da meia-noite (sendDigest)
}
// Resumo diário por e-mail: sai à meia-noite de Brasília, com os avisos até as 20h do dia anterior.
// O que acontecer depois das 20h vai no resumo da meia-noite seguinte. No máximo 1 e-mail por dia.
const BRT = -3 * 3600e3; // Brasília, sem horário de verão
function sendDigest(nowMs = Date.now()) {
  const local = new Date(nowMs + BRT), day = local.toISOString().slice(0, 10);
  if (getSetting('resumo_enviado') === day) return 0;
  const midnightUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - BRT;
  const cutoff = new Date(midnightUtc - 4 * 3600e3).toISOString(); // 20h do dia anterior (Brasília)
  const since = new Date(midnightUtc - 4 * 86400e3).toISOString(); // não manda avisos muito antigos
  const site = process.env.DOMAIN ? 'https://' + process.env.DOMAIN + BASE : '';
  let sent = 0;
  for (const u of db.prepare('SELECT id,email FROM users WHERE active=1 AND email_updates=1').all()) {
    const list = db.prepare('SELECT id,person_id,text FROM notifications WHERE user_id=? AND mailed_at IS NULL AND read_at IS NULL AND created_at<? AND created_at>=? ORDER BY id').all(u.id, cutoff, since);
    if (!list.length) continue;
    const body = `Novidades no ${BRAND.name} da família:\n\n${list.map(n => '• ' + n.text + (site ? `\n  ${site}/#${encodeURIComponent(n.person_id)}` : '')).join('\n')}\n\nSe algo não for verdade, corrija ou avise o administrador, para a informação errada não se espalhar.\nPara não receber mais este e-mail, desmarque a opção na janela Avisos do site.`;
    mail.send(u.email, `${BRAND.name}: ${list.length} novidade${list.length > 1 ? 's' : ''}`, body);
    db.prepare(`UPDATE notifications SET mailed_at=? WHERE id IN (${list.map(() => '?').join(',')})`).run(now(), ...list.map(n => n.id));
    sent++;
  }
  setSetting('resumo_enviado', day);
  return sent;
}

// ---------- utilidades ----------
const FIELDS = ['name', 'given', 'nick', 'nicks', 'sex', 'birth', 'birth_place', 'death', 'death_place', 'father_id', 'mother_id', 'spouse_id', 'marriage', 'marriage_place', 'relation', 'descendants', 'notes', 'sources', 'color', 'origin'];
const COLORS = ['', 'branca', 'preta', 'parda', 'amarela', 'indigena'];
const RELATIONS = ['', 'amigados', 'companheiros', 'filhos', 'solteiro'];
const MAP = { birthPlace: 'birth_place', deathPlace: 'death_place', fatherId: 'father_id', motherId: 'mother_id', spouseId: 'spouse_id', marriagePlace: 'marriage_place' };
function clean(body) {
  const out = {};
  for (const [k, v] of Object.entries(body || {})) {
    const col = MAP[k] || k;
    if (!FIELDS.includes(col)) continue;
    out[col] = String(v ?? '').trim().slice(0, col === 'notes' ? 5000 : col === 'sources' ? 2000 : col === 'nicks' ? 600 : 200);
    if (col === 'nicks') out[col] = out[col].split(/\n|;/).map(x => x.trim()).filter(Boolean).join('\n');
  }
  if ('sex' in out && !['', 'm', 'f'].includes(out.sex)) out.sex = '';
  if ('color' in out && !COLORS.includes(out.color)) out.color = '';
  if ('descendants' in out && !['', 'nao_teve', 'nao_deixou'].includes(out.descendants)) out.descendants = '';
  if ('relation' in out && !RELATIONS.includes(out.relation)) out.relation = '';
  if (out.relation === 'solteiro') out.spouse_id = '';
  return out;
}
const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'pessoa';
const newId = name => `${slug(name)}-${crypto.randomBytes(3).toString('hex')}`;
const now = () => new Date().toISOString();
function personOut(p) {
  return {
    id: p.id, name: p.name, given: p.given || '', nick: p.nick, nicks: p.nicks || '', sex: p.sex, birth: p.birth, birthPlace: p.birth_place,
    death: p.death, deathPlace: p.death_place, fatherId: p.father_id, motherId: p.mother_id,
    spouseId: p.spouse_id, relation: p.relation || '', marriage: p.marriage || '', marriagePlace: p.marriage_place || '', descendants: p.descendants || '', private: !!p.private, minorOk: !!p.minor_ok, notes: p.notes, sources: p.sources, color: p.color || '', origin: p.origin || '', photoFileId: p.photo_file_id || '', photoPublic: !!p.photo_public, ascendPublic: !!p.ascend_public, createdBy: p.created_by,
    createdAt: p.created_at, updatedAt: p.updated_at
  };
}
function exists(id) { return !!db.prepare('SELECT 1 FROM people WHERE id=?').get(id); }

// ---------- conta ----------
app.get('/api/status', (req, res) => {
  const users = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  const pending = req.user && req.user.role === 'admin' ? db.prepare("SELECT COUNT(*) n FROM access_requests WHERE status='pending'").get().n : 0;
  const reportsN = req.user && req.user.role === 'admin' ? db.prepare("SELECT COUNT(*) n FROM reports WHERE status='open'").get().n : 0;
  const bookReqs = req.user && req.user.role === 'admin' ? db.prepare("SELECT COUNT(*) n FROM book_requests WHERE status='pending'").get().n : 0;
  const crossLinksN = req.user && req.user.role === 'admin' ? db.prepare("SELECT COUNT(*) n FROM pending WHERE kind IN ('cross_link','cross_pairs') AND status='open'").get().n : 0;
  // Quem pediu acesso neste aparelho vê em que pé está o pedido (o convite em si só chega pelo e-mail).
  let request = null;
  const claim = !req.user && parseCookies(req)[CK('pedido')];
  if (claim) {
    const r = db.prepare('SELECT status,email FROM access_requests WHERE claim=?').get(String(claim));
    if (r) request = { status: r.status, email: maskEmail(r.email), mailed: r.status === 'approved' && mail.configured() };
  }
  const inboxNew = req.user && req.user.role === 'admin' ? inboxState().filter(x => x.state !== 'importado').length : 0;
  let suggestionsN = 0; if (req.user && req.user.role === 'admin') try { suggestionsN = sugestoes.suggest(db, effectiveParents).length; } catch (e) { console.error(e); }
  res.json({ request, inboxNew, suggestions: suggestionsN, needsSetup: users === 0, termsVersion: TERMS_VERSION, needsTerms: !!(req.user && (db.prepare('SELECT terms_version v FROM users WHERE id=?').get(req.user.id) || {}).v !== TERMS_VERSION), pendingRequests: pending, bookRequests: bookReqs, crossLinks: crossLinksN, reports: reportsN, hubUrl: process.env.HUB_URL || '', book: BOOK_CODE, codeLogin: mail.configured(), user: req.user || (req.guest ? { id: null, name: 'Visitante', role: 'guest' } : null), familyName: familyName(), familySuggestion: BRAND.family, brand: BRAND, defaultPerson: startPerson() });
});

app.put('/api/admin/family-name', needAdmin, (req, res) => {
  const fam = String(req.body.name || '').trim().slice(0, 80);
  if (!fam) return res.status(400).json({ error: 'Escreva o nome da família.' });
  setSetting('familia', fam); log(req, 'mudou o nome da família', null, { nome: fam });
  res.json({ ok: true, name: fam });
});
app.post('/api/setup', (req, res) => {
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) return res.status(400).json({ error: 'O administrador já foi criado.' });
  const setupKey = process.env.SETUP_KEY;
  if (setupKey && req.body.setupKey !== setupKey) return res.status(403).json({ error: 'Chave de instalação incorreta.' });
  const { name, email, password } = req.body || {};
  const err = checkAccount(name, email, password); if (err) return res.status(400).json({ error: err });
  if (!req.body.terms) return res.status(400).json({ error: 'Para criar a conta, aceite os Termos de uso e a Política de privacidade.' });
  if (req.body.adult !== true) return res.status(400).json({ error: 'As contas são para maiores de 18 anos. Confirme a sua idade.' });
  const id = db.prepare('INSERT INTO users(name,email,pass_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run(name.trim(), email.trim().toLowerCase(), bcrypt.hashSync(password, 10), 'admin', now()).lastInsertRowid;
  acceptTerms(id);
  const fam = String(req.body.family || '').trim().slice(0, 80);
  if (fam) setSetting('familia', fam);
  setSession(res, id);
  res.json({ ok: true });
});

function checkAccount(name, email, password) {
  if (!name || !String(name).trim()) return 'Escreva seu nome.';
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return 'E-mail inválido.';
  if (!password || String(password).length < 8) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(String(email).trim().toLowerCase())) return 'Já existe uma conta com esse e-mail.';
  return null;
}

app.post('/api/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const key = (req.ip || '') + '|' + email;
  if (tooMany(key) || tooManyIp(req.ip || '')) return res.status(429).json({ error: 'Muitas tentativas. Espere 15 minutos.' });
  const u = db.prepare('SELECT * FROM users WHERE email=? AND active=1').get(email);
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.pass_hash)) { noteAttempt(key); noteAttempt('ip|' + (req.ip || '')); return res.status(401).json({ error: 'E-mail ou senha incorretos.' }); }
  setSession(res, u.id);
  res.json({ ok: true });
});

// Entrar com código por e-mail: 6 números, valem 10 minutos, no máximo 5 tentativas por código.
// A resposta é sempre a mesma, exista ou não a conta, para ninguém descobrir quem está cadastrado.
const codeHash = c => crypto.createHash('sha256').update(String(c)).digest('hex');
app.post('/api/login/code', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
  if (!mail.configured()) return res.status(400).json({ error: 'O envio de e-mail não está configurado. Entre com a senha.' });
  const key = 'code|' + (req.ip || '') + '|' + email;
  if (tooMany(key) || tooManyIp(req.ip || '')) return res.status(429).json({ error: 'Muitos pedidos. Espere 15 minutos.' });
  noteAttempt(key); noteAttempt('ip|' + (req.ip || ''));
  const u = db.prepare('SELECT id,name FROM users WHERE email=? AND active=1').get(email);
  const prev = db.prepare('SELECT created_at FROM login_codes WHERE email=?').get(email);
  if (u && !(prev && Date.now() - prev.created_at < 60e3)) { // no máximo um código por minuto
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    db.prepare('INSERT INTO login_codes(email,code_hash,expires,tries,created_at) VALUES(?,?,?,0,?) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash, expires=excluded.expires, tries=0, created_at=excluded.created_at')
      .run(email, codeHash(code), Date.now() + 10 * 60e3, Date.now());
    mail.send(email, `${BRAND.name}: seu código para entrar é ${code}`, `Olá, ${u.name}!\n\nSeu código para entrar no ${BRAND.name} da ${familyName()} é:\n\n${code}\n\nEle vale 10 minutos. Se não foi você que pediu, ignore este e-mail: ninguém entra sem o código.`);
  }
  res.json({ ok: true });
});
app.post('/api/login/code/verify', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase(), code = String(req.body.code || '').replace(/\D/g, '');
  const key = (req.ip || '') + '|' + email;
  if (tooMany(key) || tooManyIp(req.ip || '')) return res.status(429).json({ error: 'Muitas tentativas. Espere 15 minutos.' });
  const row = db.prepare('SELECT * FROM login_codes WHERE email=?').get(email);
  const fail = msg => { noteAttempt(key); noteAttempt('ip|' + (req.ip || '')); return res.status(401).json({ error: msg }); };
  if (!row || row.expires < Date.now() || row.tries >= 5) { if (row) db.prepare('DELETE FROM login_codes WHERE email=?').run(email); return fail('Código vencido. Peça outro.'); }
  if (code.length !== 6 || !crypto.timingSafeEqual(Buffer.from(codeHash(code)), Buffer.from(row.code_hash))) {
    db.prepare('UPDATE login_codes SET tries=tries+1 WHERE email=?').run(email);
    return fail(row.tries + 1 >= 5 ? 'Código errado. Peça outro.' : 'Código errado. Confira o e-mail e tente de novo.');
  }
  db.prepare('DELETE FROM login_codes WHERE email=?').run(email);
  const u = db.prepare('SELECT id FROM users WHERE email=? AND active=1').get(email);
  if (!u) return fail('Conta não encontrada.');
  setSession(res, u.id);
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  if (req.sid) db.prepare('DELETE FROM sessions WHERE token=?').run(req.sid);
  res.setHeader('Set-Cookie', [`${CK('sid')}=; HttpOnly; SameSite=Lax; Path=${CPATH}; Max-Age=0`, `${CK('fam')}=; HttpOnly; SameSite=Lax; Path=${CPATH}; Max-Age=0`].concat(blogSair ? blogSair(req) : []));
  res.json({ ok: true });
});

app.post('/api/password', needUser, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  if (!bcrypt.compareSync(String(req.body.current || ''), u.pass_hash)) return res.status(400).json({ error: 'Senha atual incorreta.' });
  if (String(req.body.password || '').length < 8) return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 8 caracteres.' });
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(bcrypt.hashSync(req.body.password, 10), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(u.id, req.sid);
  res.json({ ok: true });
});

// ---------- esqueci a senha: a própria pessoa pede o link por e-mail (vale 1 hora) ----------
// A resposta é sempre a mesma, exista ou não a conta.
app.post('/api/forgot', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
  const key = 'forgot|' + (req.ip || '') + '|' + email;
  if (tooMany(key) || tooManyIp(req.ip || '')) return res.status(429).json({ error: 'Muitos pedidos. Espere 15 minutos.' });
  noteAttempt(key); noteAttempt('ip|' + (req.ip || ''));
  const u = db.prepare('SELECT id,name FROM users WHERE email=? AND active=1').get(email);
  // Sem e-mail configurado: o pedido vira um aviso para os administradores, que criam o
  // "link de nova senha" em Administrar > Contas e mandam para a pessoa (WhatsApp, por exemplo).
  // No máximo um aviso por conta a cada 6 horas, para não encher a caixa do administrador.
  if (u && !mail.configured()) {
    const text = `${u.name} (${email}) esqueceu a senha e pediu uma nova. Em Administrar, na lista de contas, use "link de nova senha" e mande o link só para essa pessoa.`;
    const since = new Date(Date.now() - 6 * 3600e3).toISOString();
    if (!db.prepare('SELECT 1 FROM notifications WHERE text=? AND created_at>=?').get(text, since)) {
      const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
      for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 AND id<>?").all(u.id)) ins.run(a.id, null, text, null, now());
    }
    log(req, 'pediu senha nova', 'usuário ' + u.id);
  } else if (u) {
    const token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO resets(token,user_id,expires) VALUES(?,?,?)').run(token, u.id, Date.now() + 3600e3);
    mail.send(email, `${BRAND.name}: criar uma senha nova`, `Olá, ${u.name}!\n\nAlguém pediu uma senha nova para a sua conta no ${BRAND.name} da ${familyName()}. Se foi você, abra o link abaixo e escolha a senha nova. Ele vale 1 hora:\n${baseUrl(req)}/senha/${token}\n\nSe não foi você, ignore este e-mail: a sua senha continua a mesma.\n\nVocê também pode entrar sem senha, com um código por e-mail, na tela de entrada.`);
  }
  res.json({ ok: true });
});

// ---------- nova senha (link criado pelo administrador) ----------
app.get('/api/reset/:token', (req, res) => {
  const r = db.prepare('SELECT r.*,u.name FROM resets r JOIN users u ON u.id=r.user_id WHERE token=?').get(req.params.token);
  if (!r || r.expires < Date.now()) return res.status(404).json({ error: 'Link inválido ou vencido. Peça outro ao administrador.' });
  res.json({ name: r.name });
});
app.post('/api/reset/:token', (req, res) => {
  const r = db.prepare('SELECT * FROM resets WHERE token=?').get(req.params.token);
  if (!r || r.expires < Date.now()) return res.status(404).json({ error: 'Link inválido ou vencido. Peça outro ao administrador.' });
  if (String(req.body.password || '').length < 8) return res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres.' });
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(bcrypt.hashSync(req.body.password, 10), r.user_id);
  db.prepare('DELETE FROM resets WHERE user_id=?').run(r.user_id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(r.user_id);
  setSession(res, r.user_id);
  res.json({ ok: true });
});

// ---------- convites ----------
app.get('/api/invites/:token', (req, res) => {
  const inv = db.prepare('SELECT role,label,email,used_by,expires,person_id FROM invites WHERE token=?').get(req.params.token);
  if (!inv || inv.used_by || inv.expires < Date.now()) return res.status(404).json({ error: 'Convite inválido ou já usado.' });
  const r = db.prepare('SELECT name FROM access_requests WHERE invite_token=?').get(req.params.token);
  const pp = inv.person_id ? db.prepare('SELECT name FROM people WHERE id=?').get(inv.person_id) : null;
  res.json({ role: inv.role, label: inv.label, email: inv.email || '', name: r ? r.name : pp ? pp.name : '', personName: pp ? pp.name : '' });
});
app.post('/api/invites/:token', (req, res) => {
  const inv = db.prepare('SELECT * FROM invites WHERE token=?').get(req.params.token);
  if (!inv || inv.used_by || inv.expires < Date.now()) return res.status(404).json({ error: 'Convite inválido ou já usado.' });
  const { name, email, password } = req.body || {};
  // Convite de um pedido aprovado só vale para o e-mail que pediu.
  if (inv.email && String(email || '').trim().toLowerCase() !== inv.email) return res.status(400).json({ error: `Este convite é para o e-mail ${inv.email}.` });
  const err = checkAccount(name, email, password); if (err) return res.status(400).json({ error: err });
  if (!req.body.terms) return res.status(400).json({ error: 'Para criar a conta, aceite os Termos de uso e a Política de privacidade.' });
  if (req.body.adult !== true) return res.status(400).json({ error: 'As contas são para maiores de 18 anos. Confirme a sua idade.' });
  const id = db.prepare('INSERT INTO users(name,email,pass_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run(name.trim(), email.trim().toLowerCase(), bcrypt.hashSync(password, 10), inv.role, now()).lastInsertRowid;
  db.prepare('UPDATE users SET email_updates=? WHERE id=?').run(req.body.emailUpdates === false ? 0 : 1, id);
  acceptTerms(id);
  db.prepare('UPDATE invites SET used_by=?, used_at=? WHERE token=?').run(id, now(), inv.token);
  db.prepare("UPDATE access_requests SET status='joined' WHERE invite_token=?").run(inv.token);
  // Já entra ligado à sua ficha na árvore, se o administrador escolheu ao convidar.
  if (inv.person_id && exists(inv.person_id) && !db.prepare('SELECT 1 FROM users WHERE person_id=?').get(inv.person_id))
    { db.prepare('UPDATE users SET person_id=?, person_ok=1 WHERE id=?').run(inv.person_id, id);
      db.prepare("INSERT INTO activity(user_id,action,target,detail,at) VALUES(?,'ligado à ficha',?,?,?)").run(id, inv.person_id, JSON.stringify({ por: 'convite' }), now()); }
  setSession(res, id);
  res.json({ ok: true });
});

// ---------- termos de uso e política de privacidade ----------
// Mudou o texto de forma importante? Suba a versão: todo mundo terá de aceitar de novo.
const TERMS_VERSION = '2026-12-22.5';
// Responsável pelos dados. O e-mail de contato é próprio para isso: nunca cai no e-mail que envia os avisos (SMTP_USER).
const LEGAL_EMAIL_DEFAULT = 'arvorefamiliaduarte@gmail.com';
const legal = () => ({ name: process.env.LEGAL_NAME || 'Wemerson Duarte Melo', email: process.env.LEGAL_EMAIL || LEGAL_EMAIL_DEFAULT, address: process.env.LEGAL_ADDRESS || 'Copenhague, Dinamarca' });
app.get(['/termos', '/privacidade'], (req, res) => {
  const L = legal();
  const html = fs.readFileSync(path.join(__dirname, 'public', 'termos.html'), 'utf8')
    .replace(/\{\{BRAND_NAME\}\}/g, escHtml(BRAND.name)).replace(/\{\{VERSION\}\}/g, TERMS_VERSION)
    .replace(GA_ID ? /<!--SEMGA-->[\s\S]*?<!--\/SEMGA-->/g : /<!--GA-->[\s\S]*?<!--\/GA-->/g, '') // texto do Google Analytics só quando está ligado
    .replace(/\{\{LEGAL_NAME\}\}/g, escHtml(L.name)).replace(/\{\{LEGAL_EMAIL\}\}/g, escHtml(L.email)).replace(/\{\{LEGAL_ADDRESS\}\}/g, escHtml(L.address));
  // No site principal, os termos podem aparecer no Google (/privacidade é a mesma página: aponta para /termos).
  const html2 = BOOK_CODE ? html : html.replace('</head>', `<link rel="canonical" href="${escHtml(baseUrl(req))}/termos">\n</head>`);
  if (!BOOK_CODE && req.path === '/termos') res.set('X-Robots-Tag', 'index, follow');
  res.set('Cache-Control', 'no-cache').type('html').send(req.path === '/privacidade' ? html2.replace('<main class="lp legal">', '<main class="lp legal" data-goto="privacidade">') : html2);
});
const acceptTerms = (uid) => db.prepare('UPDATE users SET terms_version=?, terms_at=? WHERE id=?').run(TERMS_VERSION, now(), uid);
// Direito de oposição: a própria pessoa (ou o administrador) oculta os dados dela dos outros membros.
app.put('/api/people/:id/private', needUser, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (req.user.role !== 'admin' && !isSelf(req, p)) return res.status(403).json({ error: 'Só a própria pessoa (ou o administrador) escolhe isso.' });
  db.prepare('UPDATE people SET private=?, updated_at=? WHERE id=?').run(req.body.on ? 1 : 0, now(), p.id);
  log(req, req.body.on ? 'ocultou os dados da ficha' : 'mostrou os dados da ficha', p.id);
  res.json({ ok: true });
});
// Denúncias: conteúdo que viola os termos (falso, ofensivo, exposição indevida). O administrador decide.
app.post('/api/reports', needUser, (req, res) => {
  const kind = String(req.body.kind || ''), target = String(req.body.target || '').slice(0, 100), reason = String(req.body.reason || '').trim().slice(0, 1000);
  if (!['person', 'note', 'file', 'media'].includes(kind) || !target) return res.status(400).json({ error: 'Denúncia inválida.' });
  if (reason.length < 5) return res.status(400).json({ error: 'Conte em poucas palavras o que está errado.' });
  const recent = db.prepare("SELECT COUNT(*) n FROM reports WHERE by_user=? AND created_at>?").get(req.user.id, new Date(Date.now() - 864e5).toISOString()).n;
  if (recent >= 20) return res.status(429).json({ error: 'Muitas denúncias hoje. Fale com o administrador.' });
  const pid = kind === 'person' ? target : ((kind === 'note' ? db.prepare('SELECT person_id p FROM notes WHERE id=?') : kind === 'file' ? db.prepare('SELECT person_id p FROM files WHERE id=?') : db.prepare('SELECT person_id p FROM media_links WHERE id=?')).get(target) || {}).p || null;
  db.prepare('INSERT INTO reports(kind,target,person_id,reason,by_user,created_at) VALUES(?,?,?,?,?,?)').run(kind, target, pid, reason, req.user.id, now());
  const nm = pid && (db.prepare('SELECT name FROM people WHERE id=?').get(pid) || {}).name;
  notifyAdmins(req, 'Denúncia', `${req.user.name} denunciou ${{ person: 'a ficha', note: 'uma informação', file: 'uma foto ou documento', media: 'um link' }[kind]}${nm ? ' de ' + nm : ''}: "${reason}". Veja em Administrar > Denúncias.`, pid);
  log(req, 'fez uma denúncia', pid, { kind, target });
  res.json({ ok: true });
});
app.get('/api/admin/reports', needAdmin, (req, res) => res.json({ reports: db.prepare("SELECT r.id,r.kind,r.target,r.person_id personId,r.reason,r.status,r.created_at createdAt,u.name byName FROM reports r LEFT JOIN users u ON u.id=r.by_user ORDER BY (r.status='open') DESC, r.id DESC LIMIT 200").all() }));
app.post('/api/admin/reports/:id/close', needAdmin, (req, res) => { db.prepare("UPDATE reports SET status='closed', closed_at=?, closed_by=? WHERE id=?").run(now(), req.user.id, Number(req.params.id)); res.json({ ok: true }); });
// Portabilidade: a pessoa baixa os dados dela (conta, ficha e o que acrescentou).
app.get('/api/me/export', needUser, (req, res) => {
  const u = db.prepare('SELECT id,name,email,role,person_id,email_updates,terms_version,terms_at,created_at FROM users WHERE id=?').get(req.user.id);
  const out = {
    exportado_em: now(), conta: u,
    minha_ficha: u.person_id ? db.prepare('SELECT * FROM people WHERE id=?').get(u.person_id) : null,
    pessoas_que_cadastrei: db.prepare('SELECT * FROM people WHERE created_by=?').all(u.id),
    informacoes_e_lembrancas: db.prepare('SELECT id,person_id,kind,text,created_at FROM notes WHERE created_by=?').all(u.id),
    fotos_e_documentos: db.prepare('SELECT id,person_id,original_name,mime,size,caption,created_at FROM files WHERE created_by=?').all(u.id),
    links: db.prepare('SELECT id,person_id,url,title,created_at FROM media_links WHERE created_by=?').all(u.id),
    conversas_gravadas: db.prepare('SELECT id,person_id,mime,size,seconds,note,created_at FROM audios WHERE created_by=?').all(u.id),
    versoes_da_familia: db.prepare('SELECT id,person_id,field,value,teller,created_at FROM versions WHERE created_by=?').all(u.id),
    respostas_sobre_fotos: db.prepare('SELECT id,file_id,text,person_id,created_at FROM photo_answers WHERE created_by=?').all(u.id),
    cozinha_e_ditados: db.prepare('SELECT id,kind,title,text,person_id,created_at FROM cozinha WHERE created_by=?').all(u.id),
    avisos: db.prepare('SELECT text,created_at FROM notifications WHERE user_id=?').all(u.id),
    historico: db.prepare('SELECT action,target,at FROM activity WHERE user_id=? ORDER BY id').all(u.id)
  };
  log(req, 'baixou os próprios dados', null);
  res.set('Content-Disposition', 'attachment; filename="meus-dados.json"').json(out);
});
// Apagar a própria conta (com a senha). O que a pessoa acrescentou à árvore fica, com "(conta removida)".
app.post('/api/me/delete', needUser, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  if (!bcrypt.compareSync(String(req.body.password || ''), u.pass_hash)) return res.status(403).json({ error: 'Senha incorreta.' });
  if (u.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1").get().n <= 1) return res.status(400).json({ error: 'Você é o único administrador. Passe a administração para outra pessoa antes de apagar a sua conta.' });
  log(req, 'apagou a própria conta', 'usuário ' + u.id, { nome: u.name });
  db.transaction(() => {
    db.prepare('INSERT OR REPLACE INTO removed_users(id,name,email,removed_at) VALUES(?,?,?,?)').run(u.id, u.name, u.email, now());
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    db.prepare('DELETE FROM resets WHERE user_id=?').run(u.id);
    db.prepare('DELETE FROM notifications WHERE user_id=?').run(u.id);
    db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  })();
  res.setHeader('Set-Cookie', `${CK('sid')}=; HttpOnly; SameSite=Lax; Path=${CPATH}; Max-Age=0${COOKIE_SECURE ? '; Secure' : ''}`);
  res.json({ ok: true });
});
// Resposta ao aviso de cookies guardada na conta: quem entrou responde uma vez só, em qualquer navegador ou aparelho.
// Sem conta, nada é guardado aqui (fica só no aparelho, em public/cookies.js).
app.get('/api/me/cookies', (req, res) => res.json({ escolha: req.user ? (db.prepare('SELECT cookies_ga c FROM users WHERE id=?').get(req.user.id) || {}).c || '' : '' }));
app.put('/api/me/cookies', (req, res) => {
  const e = (req.body || {}).escolha;
  if (!['sim', 'nao'].includes(e)) return res.status(400).json({ error: 'Escolha inválida.' });
  if (!req.user) return res.json({ ok: false });
  db.prepare('UPDATE users SET cookies_ga=? WHERE id=?').run(e, req.user.id);
  res.json({ ok: true });
});
app.post('/api/me/accept-terms', needUser, (req, res) => { acceptTerms(req.user.id); log(req, 'aceitou os termos', null, { versao: TERMS_VERSION }); res.json({ ok: true, version: TERMS_VERSION }); });

// ---------- pedidos de livro: famílias de fora pedem a árvore delas (página /comecar) ----------
// Só o site principal recebe pedidos; os livros de teste têm HUB_URL e mandam para lá.
const bookLimit = new Map();
app.get(['/comecar', '/comecar/'], (req, res) => BOOK_CODE ? res.redirect('/comecar') : process.env.HUB_URL ? res.redirect(process.env.HUB_URL.replace(/\/$/, '') + '/comecar') : res.sendFile(path.join(__dirname, 'public', 'comecar.html')));
app.post('/api/livro-pedido', (req, res) => {
  if (process.env.HUB_URL || BOOK_CODE) return res.status(404).json({ error: 'Peça pelo site principal.' });
  if (req.body.site) return res.json({ ok: true }); // armadilha para robôs
  const ip = req.ip || '', nowMs = Date.now();
  const a = (bookLimit.get(ip) || []).filter(t => nowMs - t < 864e5);
  if (a.length >= 3) return res.status(429).json({ error: 'Você já enviou pedidos hoje. Aguarde a nossa resposta.' });
  const f = k => String(req.body[k] || '').trim();
  const name = f('name').slice(0, 100), email = f('email').toLowerCase().slice(0, 120), family = f('family').slice(0, 100), place = f('place').slice(0, 120), message = f('message').slice(0, 1500), relatives = f('relatives').slice(0, 300);
  if (!name) return res.status(400).json({ error: 'Escreva o seu nome.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
  if (!family) return res.status(400).json({ error: 'Escreva o nome da sua família (ex.: Família Silva Santos).' });
  if (!req.body.consent) return res.status(400).json({ error: 'Para continuar, aceite os Termos de uso e a Política de privacidade.' });
  if (db.prepare("SELECT COUNT(*) n FROM book_requests WHERE status='pending'").get().n >= 500) return res.status(429).json({ error: 'Muitos pedidos aguardando. Tente de novo em alguns dias.' });
  if (db.prepare("SELECT 1 FROM book_requests WHERE email=? AND status='pending'").get(email)) return res.json({ ok: true });
  a.push(nowMs); bookLimit.set(ip, a);
  db.prepare('INSERT INTO book_requests(name,email,family,place,message,ip,created_at,terms_version,relatives) VALUES(?,?,?,?,?,?,?,?,?)').run(name, email, family, place, message, ip, now(), TERMS_VERSION, relatives);
  const text = `${name} (${email}) quer começar a árvore da ${family}${place ? ', de ' + place : ''}.${relatives ? ' Parentes que já usam: ' + relatives + '.' : ''}${message ? ' Mensagem: ' + message : ''}`;
  const admins = db.prepare("SELECT id,email FROM users WHERE role='admin' AND active=1").all();
  const reqId = db.prepare('SELECT last_insert_rowid() id').get().id;
  for (const u of admins) db.prepare('INSERT INTO notifications(user_id,person_id,text,created_at,book_req) VALUES(?,?,?,?,?)').run(u.id, null, 'Pedido de livro: ' + text, now(), reqId);
  mail.send(admins.map(u => u.email).join(','), `${BRAND.name}: pedido de livro da ${family}`, `${text}\n\nPara criar o livro, abra os Avisos ou Administrar > Famílias pedindo um livro e toque em "Aprovar e criar o livro":\n${baseUrl(req)}`);
  res.json({ ok: true });
});
// Pode ser a mesma família? Sobrenome em comum e mesma cidade (ou cidade não informada) com outro pedido ou com um livro já criado.
const STOP = new Set(['familia', 'de', 'da', 'do', 'das', 'dos', 'e']);
const surnames = s => new Set(norm(s || '').split(/[^a-z]+/).filter(w => w.length > 2 && !STOP.has(w)));
const cityOf = s => norm(String(s || '').split(/[,·-]/)[0]).trim();
function existingBooks() {
  let out = [];
  try { out = fs.readFileSync(path.join(DATA_DIR, 'livros.tsv'), 'utf8').split('\n').filter(Boolean).map(l => { const [slug, domain, family, place] = l.split('\t'); return { slug, domain, family, place: place || '' }; }); } catch { /* sem livros antigos */ }
  if (books) for (const b of books.list()) out.push({ slug: b.code, domain: (process.env.DOMAIN || 'este site') + '/' + b.code, family: b.family, place: b.place || '' });
  return out;
}
function familyMatches(r, others) {
  const sa = surnames(r.family), ca = cityOf(r.place), out = [];
  for (const o of others) {
    const common = [...surnames(o.family)].filter(w => sa.has(w)); if (!common.length) continue;
    const co = cityOf(o.place), sameCity = ca && co && ca === co, noCity = !ca || !co;
    if (sameCity || noCity) out.push({ ...o, strong: !!sameCity, common });
  }
  return out;
}
app.get('/api/admin/book-requests', needAdmin, (req, res) => {
  const all = db.prepare("SELECT id,name,email,family,place,message,relatives,status,book_code bookCode,created_at createdAt,done_at doneAt FROM book_requests ORDER BY (status='pending') DESC, id DESC LIMIT 300").all();
  const made = existingBooks().map(b => ({ kind: 'livro', slug: b.slug, label: `livro ${b.family}${b.place ? ' (' + b.place + ')' : ''} · ${b.domain}`, family: b.family, place: b.place }));
  for (const r of all) {
    const others = all.filter(o => o.id !== r.id).map(o => ({ kind: 'pedido', label: `pedido de ${o.name}: ${o.family}${o.place ? ' (' + o.place + ')' : ''}`, family: o.family, place: o.place }));
    // O livro criado por este mesmo pedido não é "outra família parecida".
    r.maybeSame = familyMatches(r, [...made.filter(m => !r.bookCode || m.slug !== r.bookCode), ...others]).map(m => ({ label: m.label, strong: m.strong }));
    if (r.bookCode) r.bookUrl = baseUrl(req) + '/' + r.bookCode;
  }
  res.json({ requests: all, books: existingBooks(), codeBooks: books ? books.list().map(b => ({ ...b, url: baseUrl(req) + '/' + b.code })) : [] });
});
// Aprovar: cria o livro com um código curto e manda para a pessoa o endereço e a chave de instalação.
app.post('/api/admin/book-requests/:id/approve', needAdmin, (req, res) => {
  if (!books) return res.status(400).json({ error: 'Os livros são criados no site principal.' });
  const r = db.prepare('SELECT * FROM book_requests WHERE id=?').get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Pedido não encontrado.' });
  if (r.book_code) return res.status(400).json({ error: `Este pedido já tem livro: ${r.book_code}.` });
  const fam = String(req.body.family || r.family || '').trim().slice(0, 100) || r.family;
  const { code, setupKey } = books.create({ family: fam, place: r.place, email: r.email, requestId: r.id });
  db.prepare("UPDATE book_requests SET status='done', done_at=?, book_code=? WHERE id=?").run(now(), code, r.id);
  const url = baseUrl(req) + '/' + code, setupUrl = `${url}/?chave=${setupKey}`;
  let mailed = false;
  if (mail.configured()) {
    mail.send(r.email, `${BRAND.name}: o livro da ${fam} está pronto`,
      `Olá, ${r.name}!\n\nO livro da ${fam} no ${BRAND.name} está pronto.\n\nCódigo do livro: ${code}\nEndereço: ${url}\n\nPara começar, abra o link abaixo e crie a sua conta. Você será o administrador do livro da sua família (a chave de instalação já vai preenchida):\n${setupUrl}\n\nChave de instalação, se pedir: ${setupKey}\n\nDepois, convide a família pelo próprio site, em Administrar.\n\nSe você não pediu este livro, ignore este e-mail.`);
    mailed = true;
  }
  log(req, 'criou livro por código', null, { codigo: code, familia: fam, pedido: r.id });
  res.json({ ok: true, code, url, setupUrl, setupKey, mailed });
});
app.post('/api/admin/book-requests/:id/:act', needAdmin, (req, res) => {
  const act = req.params.act; if (!['done', 'reopen', 'delete'].includes(act)) return res.status(400).json({ error: 'Ação inválida.' });
  const id = Number(req.params.id);
  if (act === 'delete') db.prepare('DELETE FROM book_requests WHERE id=?').run(id);
  else db.prepare('UPDATE book_requests SET status=?, done_at=? WHERE id=?').run(act === 'done' ? 'done' : 'pending', act === 'done' ? now() : null, id);
  log(req, 'pedido de livro: ' + act, 'pedido ' + id);
  res.json({ ok: true });
});

// ---------- pedidos para participar (a partir do link da família) ----------
const reqLimit = new Map();
app.post('/api/access-requests', (req, res) => {
  if (!req.guest) return res.status(403).json({ error: 'Abra pelo link da família para pedir acesso.' });
  const ip = req.ip || '', nowMs = Date.now();
  const a = (reqLimit.get(ip) || []).filter(t => nowMs - t < 864e5);
  if (a.length >= 3) return res.status(429).json({ error: 'Você já enviou pedidos hoje. Aguarde a resposta.' });
  const name = String(req.body.name || '').trim().slice(0, 100), email = String(req.body.email || '').trim().toLowerCase().slice(0, 120);
  const relation = String(req.body.relation || '').trim().slice(0, 200), message = String(req.body.message || '').trim().slice(0, 1000);
  if (!name) return res.status(400).json({ error: 'Escreva seu nome completo.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
  if (!relation) return res.status(400).json({ error: 'Conte como você é da família (ex.: neta do Clemente).' });
  if (db.prepare("SELECT COUNT(*) n FROM access_requests WHERE status='pending'").get().n >= 300) return res.status(429).json({ error: 'Muitos pedidos aguardando. Tente mais tarde.' });
  if (db.prepare("SELECT 1 FROM access_requests WHERE email=? AND status='pending'").get(email)) return res.json({ ok: true });
  a.push(nowMs); reqLimit.set(ip, a);
  const claim = crypto.randomBytes(24).toString('base64url');
  db.prepare("INSERT INTO access_requests(name,email,relation,message,ip,status,created_at,claim) VALUES(?,?,?,?,?,'pending',?,?)").run(name, email, relation, message, ip, now(), claim);
  res.setHeader('Set-Cookie', `${CK('pedido')}=${claim}; HttpOnly; SameSite=Lax; Path=${CPATH}; Max-Age=${60 * 86400}${COOKIE_SECURE ? '; Secure' : ''}`);
  // Avisa os administradores por e-mail (se o e-mail estiver configurado).
  const admins = db.prepare("SELECT email FROM users WHERE role='admin' AND active=1").all().map(u => u.email);
  mail.send(admins.join(','), `Pedido de acesso: ${name}`, `${name} (${email}) pediu para participar da árvore.\nParentesco: ${relation}${message ? '\nMensagem: ' + message : ''}\n\nPara aprovar ou recusar, entre no site e abra Administrar:\n${baseUrl(req)}`);
  res.json({ ok: true, mail: mail.configured() });
});

// ---------- leitura da árvore ----------
app.get('/api/tree', needUserOrGuest, async (req, res) => {
  let people = db.prepare('SELECT * FROM people').all().map(personOut);
  // Ligações de pai/mãe feitas por quem não é dono do registro do filho.
  const links = db.prepare('SELECT * FROM links ORDER BY id').all();
  const byId = Object.fromEntries(people.map(p => [p.id, p]));
  for (const l of links) {
    const c = byId[l.child_id];
    const field = l.role === 'father' ? 'fatherId' : 'motherId';
    if (c && byId[l.parent_id] && !(c[field] && byId[c[field]])) c[field] = l.parent_id;
  }
  const notes = db.prepare('SELECT id,person_id personId,kind,text,created_by createdBy,created_at createdAt FROM notes ORDER BY created_at').all();
  const media = db.prepare('SELECT id,person_id personId,url,title,created_by createdBy,created_at createdAt FROM media_links ORDER BY created_at').all();
  const mg = Object.fromEntries(db.prepare("SELECT person_id,id FROM users WHERE person_id<>'' AND person_ok=1 AND active=1").all().map(u => [u.person_id, u.id]));
  for (const p of people) p.managedBy = mg[p.id] || null;
  if (req.user && !req.guest && req.user.role !== 'viewer' && req.user.personOk) { const kin = kinOfDeceased(req.user.personId); for (const p of people) if (kin.has(p.id)) p.kinEdit = true; }
  // Menores e quem pediu para ocultar os dados: os outros membros veem só nome e ligações.
  // Veem tudo: o administrador, a própria pessoa, quem cadastrou e, no caso do menor, pai e mãe.
  let hiddenIds = new Set();
  if (req.user && !req.guest && req.user.role !== 'admin') {
    const mine = req.user.personId;
    people = people.map(p => {
      const minor = isMinor(p), priv = p.private && !isDeceased(p);
      if (!minor && !priv) return p;
      if (p.id === mine || p.createdBy === req.user.id || (minor && !priv && mine && (p.fatherId === mine || p.motherId === mine))) return p;
      hiddenIds.add(p.id); return restrictedPerson(p, minor && !priv);
    });
  }
  const files = db.prepare('SELECT id,person_id personId,original_name name,mime,size,caption,doc,profile,created_by createdBy,created_at createdAt FROM files ORDER BY created_at').all()
    .filter(f => f.personId && canSeeDoc(req, { doc: f.doc }) && (!hiddenIds.has(f.personId) || f.createdBy === req.user?.id)).map(f => ({ ...f, doc: !!f.doc, profile: !!f.profile }));
  const versions = db.prepare('SELECT id,person_id personId,field,value,teller,created_by createdBy,created_at createdAt FROM versions ORDER BY id').all();
  const users = db.prepare("SELECT id,name FROM users UNION ALL SELECT id, name || ' (conta removida)' FROM removed_users").all();
  // Relatos que citam cada pessoa (só para quem pode editar; os relatos são privados).
  const relatoLinks = req.user && req.user.role !== 'viewer' ? db.prepare(`SELECT rp.person_id personId, r.id relatoId, r.fonte, r.data, rp.hidden FROM relato_people rp JOIN relatos r ON r.id=rp.relato_id WHERE rp.hidden=0 OR (rp.hidden=1 AND ?) ORDER BY r.data`).all(req.user.role === 'admin' ? 1 : 0) : [];
  if (req.guest) {
    // Ligações primeiro (já aplicadas acima); depois esconde os dados dos vivos.
    const dead = new Set(people.filter(isDeceased).map(p => p.id));
    people = people.map(guestPerson);
    const anon = x => ({ ...x, createdBy: null });
    return res.json({
      people,
      notes: notes.filter(n => dead.has(n.personId)).map(anon),
      files: files.filter(f => dead.has(f.personId)).map(f => ({ ...anon(f), name: f.caption || 'documento' })),
      media: media.filter(m => dead.has(m.personId)).map(anon),
      versions: versions.filter(v => dead.has(v.personId)).map(anon),
      users: [],
      me: { id: null, name: 'Visitante', role: 'guest' }
    });
  }
  const visible = x => !hiddenIds.has(x.personId) || x.createdBy === req.user.id;
  // Selo de ligação com outro livro (se o hub não responder a tempo, a árvore carrega sem o selo).
  let crossLinks = {};
  try { await conferirFusoes(); const r = await callHub('GET', '/_hub/cross-link/book?code=' + encodeURIComponent(BOOK_CODE)); if (r.status === 200) crossLinks = r.body.links || {}; } catch { /* hub indisponível agora */ }
  const cozinha = db.prepare('SELECT id,kind,title,person_id personId FROM cozinha ORDER BY title').all().filter(c => !c.personId || !hiddenIds.has(c.personId));
  const euDeixei = c => !!req.user.personId && (db.prepare(`SELECT ${c} s FROM users WHERE id=?`).get(req.user.id) || {}).s === req.user.personId;
  res.json({ people, notes: notes.filter(visible), files, media: media.filter(visible), versions: versions.filter(visible), cozinha, users, relatoLinks, crossLinks, me: { ...req.user, soma: euDeixei('soma_ficha'), somaFoto: euDeixei('soma_foto') } });
});

// Cada conta pode dizer quem ela é na árvore.
// Desfaz tudo o que a conta mudou na ficha desde que se identificou (quando diz "não sou eu").
function revertSelfChanges(uid, pid) {
  const claim = db.prepare("SELECT at FROM activity WHERE user_id=? AND target=? AND action IN ('se identificou na árvore','ligado à ficha') ORDER BY id DESC LIMIT 1").get(uid, pid);
  if (!claim) return 0;
  const since = claim.at; let n = 0;
  // a ficha dela e as fichas de falecidos que ela só podia corrigir por ser parente direto
  const acts = db.prepare(`SELECT a.* FROM activity a LEFT JOIN people p ON p.id=a.target WHERE a.user_id=? AND a.at>=? AND (a.target=? OR (a.action IN ('editou pessoa','escolheu foto principal') AND COALESCE(p.created_by,-1)<>?)) ORDER BY a.id DESC`).all(uid, since, pid, uid);
  db.transaction(() => {
    for (const a of acts) {
      let d = {}; try { d = JSON.parse(a.detail || '{}'); } catch {}
      if (a.action === 'editou pessoa' && d.antes) {
        const cols = Object.keys(d.antes).filter(c => FIELDS.includes(c));
        if (cols.length) { db.prepare(`UPDATE people SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`).run(...cols.map(c => d.antes[c] ?? ''), now(), a.target); n++; }
      } else if (a.action === 'escolheu foto principal') { db.prepare('UPDATE people SET photo_file_id=? WHERE id=?').run(d.antes || '', a.target); n++; }
      else if (a.action === 'removeu informação' && d.id) { n += db.prepare('INSERT OR IGNORE INTO notes(id,person_id,kind,text,created_by,created_at) VALUES(?,?,?,?,?,?)').run(d.id, d.person_id, d.kind || 'info', d.text, d.created_by, d.created_at).changes; }
      else if (a.action === 'removeu link' && d.id) { n += db.prepare('INSERT OR IGNORE INTO media_links(id,person_id,url,title,created_by,created_at) VALUES(?,?,?,?,?,?)').run(d.id, d.person_id, d.url, d.title || '', d.created_by, d.created_at).changes; }
      else if (a.action === 'removeu arquivo' && d.id) {
        const from = path.join(TRASH_DIR, path.basename(d.stored_name || ''));
        if (d.stored_name && fs.existsSync(from)) {
          try { fs.renameSync(from, path.join(UPLOAD_DIR, path.basename(d.stored_name))); } catch {}
          n += db.prepare('INSERT OR IGNORE INTO files(id,person_id,stored_name,original_name,mime,size,caption,created_by,created_at,doc) VALUES(?,?,?,?,?,?,?,?,?,?)').run(d.id, d.person_id, d.stored_name, d.original_name, d.mime, d.size, d.caption || '', d.created_by, d.created_at, d.doc ?? 1).changes;
        }
      }
    }
    // o que a conta acrescentou na ficha depois de se identificar sai
    n += db.prepare('DELETE FROM notes WHERE person_id=? AND created_by=? AND created_at>=?').run(pid, uid, since).changes;
    n += db.prepare('DELETE FROM media_links WHERE person_id=? AND created_by=? AND created_at>=?').run(pid, uid, since).changes;
    n += db.prepare('DELETE FROM versions WHERE person_id=? AND created_by=? AND created_at>=?').run(pid, uid, since).changes;
    for (const f of db.prepare('SELECT * FROM files WHERE person_id=? AND created_by=? AND created_at>=?').all(pid, uid, since)) {
      db.prepare('DELETE FROM files WHERE id=?').run(f.id); db.prepare("UPDATE people SET photo_file_id='' WHERE photo_file_id=?").run(f.id); n++;
      fs.mkdirSync(TRASH_DIR, { recursive: true });
      try { fs.renameSync(path.join(UPLOAD_DIR, path.basename(f.stored_name)), path.join(TRASH_DIR, path.basename(f.stored_name))); } catch {}
    }
  })();
  return n;
}
// Quantas alterações a conta fez na própria ficha desde que se identificou (para o aviso de "não sou eu").
app.get('/api/me/person/changes', needUser, (req, res) => {
  const pid = req.user.personId; if (!pid) return res.json({ count: 0 });
  const claim = db.prepare("SELECT at FROM activity WHERE user_id=? AND target=? AND action IN ('se identificou na árvore','ligado à ficha') ORDER BY id DESC LIMIT 1").get(req.user.id, pid);
  const count = claim ? db.prepare("SELECT COUNT(*) n FROM activity a LEFT JOIN people p ON p.id=a.target WHERE a.user_id=? AND a.at>=? AND a.action NOT IN ('se identificou na árvore','ligado à ficha') AND (a.target=? OR (a.action IN ('editou pessoa','escolheu foto principal') AND COALESCE(p.created_by,-1)<>?))").get(req.user.id, claim.at, pid, req.user.id).n : 0;
  res.json({ count });
});
// Aviso para os administradores: vai para os Avisos do site e entra no resumo diário por e-mail.
function notifyAdmins(req, subject, text, pid) {
  const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
  for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 AND id<>?").all(req.user.id)) ins.run(a.id, pid || null, text, req.user.id, now());
}
app.get('/api/people/:id/kin-contacts', needUser, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  const admins = db.prepare("SELECT name FROM users WHERE role='admin' AND active=1").all().map(u => u.name);
  res.json({ contacts: kinContacts(p.id), admins });
});
app.get('/api/notifications', needUser, (req, res) => {
  const list = db.prepare('SELECT id,person_id personId,text,created_at createdAt,read_at readAt,book_req bookReq FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 150').all(req.user.id);
  for (const n of list) {
    const r = n.bookReq && req.user.role === 'admin' ? db.prepare("SELECT id,status,book_code FROM book_requests WHERE id=?").get(n.bookReq) : null;
    if (r) n.bookRequest = { id: r.id, pending: r.status === 'pending' && !r.book_code, code: r.book_code || '', url: r.book_code ? baseUrl(req) + '/' + r.book_code : '' };
    delete n.bookReq;
  }
  const em = db.prepare('SELECT email_updates FROM users WHERE id=?').get(req.user.id);
  res.json({ notifications: list, unread: list.filter(n => !n.readAt).length, emailUpdates: !!(em && em.email_updates) });
});
app.put('/api/me/email-updates', needUser, (req, res) => {
  db.prepare('UPDATE users SET email_updates=? WHERE id=?').run(req.body.on ? 1 : 0, req.user.id);
  res.json({ ok: true, on: !!req.body.on });
});
app.post('/api/notifications/read', needUser, (req, res) => {
  db.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(now(), req.user.id);
  res.json({ ok: true });
});
app.put('/api/me/person', needUser, (req, res) => {
  const pid = String(req.body.personId || '');
  if (pid && !exists(pid)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (pid && req.user.role !== 'admin') {
    if (isDeceased(personOut(db.prepare('SELECT * FROM people WHERE id=?').get(pid)))) return res.status(400).json({ error: 'Esta pessoa já faleceu, então não pode ser você.' });
    const other = db.prepare('SELECT name FROM users WHERE person_id=? AND id<>?').get(pid, req.user.id);
    if (other) return res.status(409).json({ error: `Esta pessoa já está ligada à conta de ${other.name}. Fale com o administrador.` });
  }
  const prev = req.user.personId, prevName = prev && (db.prepare('SELECT name FROM people WHERE id=?').get(prev) || {}).name;
  let undone = 0;
  if (!pid && prev) undone = revertSelfChanges(req.user.id, prev);
  // Quem se identifica já administra a própria ficha; o administrador recebe um aviso.
  db.prepare("UPDATE users SET person_id=?, person_ok=?, soma_ficha='' WHERE id=?").run(pid, pid ? 1 : 0, req.user.id);
  if (pid) {
    log(req, 'se identificou na árvore', pid);
    const nm = db.prepare('SELECT name FROM people WHERE id=?').get(pid).name;
    notifyAdmins(req, `${req.user.name} se identificou como ${nm}`, `${req.user.name} (${req.user.email}) tocou em "Esta pessoa sou eu" na ficha de ${nm} e agora administra essa ficha. Se não for a pessoa certa, abra Administrar > Pessoas com acesso e troque ou tire a ligação.`, pid);
  } else if (prev) {
    log(req, 'desfez a identificação na árvore', prev, { desfeitas: undone });
    notifyAdmins(req, `${req.user.name} disse que não é ${prevName}`, `${req.user.name} (${req.user.email}) tocou em "não sou eu" na ficha de ${prevName}. ${undone ? undone + ' alteração(ões) que essa conta fez na ficha foram desfeitas automaticamente.' : 'Não havia alterações a desfazer.'}`, prev);
  }
  res.json({ ok: true, personId: pid, undone });
});

// ---------- irmãos: por padrão têm os mesmos pais ----------
// Se todos os filhos de alguém que têm o outro pai/mãe registrado concordam (um só valor),
// os filhos sem esse dado recebem o mesmo. Nunca troca um pai/mãe já registrado: meio-irmãos
// continuam como estão, e cada pessoa pode corrigir a própria ficha.
// A ligação vai na tabela links (não altera o registro de quem o criou).
// Documentos (certidões, identidades, CTPS): só o administrador vê a imagem. Os parentes veem os dados
// que o documento confirmou, na ficha, com a fonte.
function canSeeDoc(req, f) {
  if (!f.doc) return true;
  return !!req.user && !req.guest && req.user.role === 'admin';
}
function effectiveParents() {
  const ps = db.prepare('SELECT id,father_id,mother_id FROM people').all(), by = {};
  for (const p of ps) by[p.id] = { f: p.father_id || '', m: p.mother_id || '' };
  for (const l of db.prepare('SELECT child_id,parent_id,role FROM links ORDER BY id').all()) {
    const c = by[l.child_id]; if (!c || !by[l.parent_id]) continue;
    const k = l.role === 'father' ? 'f' : 'm'; if (!c[k] || !by[c[k]]) c[k] = l.parent_id;
  }
  for (const c of Object.values(by)) { if (c.f && !by[c.f]) c.f = ''; if (c.m && !by[c.m]) c.m = ''; }
  return by;
}
function alignSiblings(req, onlyParents) {
  const by = effectiveParents(), fills = [];
  const parents = onlyParents ? onlyParents.filter(Boolean) : [...new Set(Object.values(by).flatMap(c => [c.f, c.m]).filter(Boolean))];
  for (const X of parents) for (const [slot, other] of [['f', 'm'], ['m', 'f']]) {
    const kids = Object.entries(by).filter(([, c]) => c[slot] === X);
    const vals = [...new Set(kids.map(([, c]) => c[other]).filter(Boolean))];
    if (vals.length !== 1) continue;
    for (const [kid, c] of kids) if (!c[other] && vals[0] !== kid) {
      c[other] = vals[0];
      db.prepare('INSERT INTO links(child_id,parent_id,role,created_by,created_at) VALUES(?,?,?,NULL,?)').run(kid, vals[0], other === 'f' ? 'father' : 'mother', now());
      fills.push({ kid, parent: vals[0], role: other === 'f' ? 'pai' : 'mãe' });
    }
  }
  if (fills.length) log(req, 'alinhou pais de irmãos', null, { ligacoes: fills });
  return fills;
}
// Uma vez só, para os dados que já existiam antes desta regra.
if (!getSetting('familia') && db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) setSetting('familia', process.env.FAMILY_SUBTITLE || 'Família Duarte Melo');
if (!getSetting('fichas_proprias_v1')) { db.exec("UPDATE users SET person_ok=1 WHERE person_id<>''"); setSetting('fichas_proprias_v1', new Date().toISOString()); }
if (!getSetting('irmaos_alinhados_v1')) { try { const n = alignSiblings({ user: null }).length; setSetting('irmaos_alinhados_v1', new Date().toISOString()); if (n) console.log(`Irmãos: ${n} ligação(ões) de pai/mãe completada(s).`); } catch (e) { console.error(e); } }
const parentsOf = id => { const c = effectiveParents()[id] || {}; return [c.f, c.m]; };

// ---------- pessoas ----------
// Regras dos termos ao gravar uma ficha: menor só com autorização dos responsáveis;
// cor/raça e origem de pessoa viva só a própria pessoa preenche (dado sensível, consentimento explícito).
function termsCheck(req, before, d) {
  const after = personOut({ ...(before || {}), ...d });
  if (isMinor(after) && !(before && before.minor_ok) && req.body.minorConsent !== true)
    return { status: 400, body: { error: 'Esta pessoa é menor de idade. Para registrar, confirme que você tem a autorização dos pais ou responsáveis.', code: 'minor' } };
  const sensitive = ['color', 'origin'].filter(k => k in d && d[k] && d[k] !== (before ? before[k] || '' : ''));
  if (sensitive.length && !isDeceased(after) && !(before && isSelf(req, before)))
    return { status: 400, body: { error: 'Cor/raça e origem/etnia de pessoas vivas são dados sensíveis: só a própria pessoa preenche, na ficha dela.', code: 'sensitive' } };
  return null;
}
app.post('/api/people', needWriter, (req, res) => {
  const d = clean(req.body);
  if (!d.name) return res.status(400).json({ error: 'Escreva pelo menos o nome.' });
  { const bad = termsCheck(req, null, d); if (bad) return res.status(bad.status).json(bad.body); }
  if (req.body.minorConsent === true) d.minor_ok = 1;
  for (const k of ['father_id', 'mother_id', 'spouse_id']) if (d[k] && !exists(d[k])) d[k] = '';
  const id = newId(d.name), t = now();
  const cols = Object.keys(d);
  db.prepare(`INSERT INTO people(id,${cols.join(',')},created_by,created_at,updated_at,updated_by) VALUES(?,${cols.map(() => '?').join(',')},?,?,?,?)`)
    .run(id, ...cols.map(c => d[c]), req.user.id, t, t, req.user.id);
  // Ligar como pai/mãe de alguém (mesmo que o registro do filho seja de outra pessoa).
  const { parentOf, parentRole } = req.body;
  if (parentOf && exists(parentOf) && ['father', 'mother'].includes(parentRole)) {
    db.prepare('INSERT INTO links(child_id,parent_id,role,created_by,created_at) VALUES(?,?,?,?,?)').run(parentOf, id, parentRole, req.user.id, t);
  }
  log(req, 'adicionou pessoa', id, { name: d.name, parentOf });
  alignSiblings(req, [d.father_id, d.mother_id, parentOf && exists(parentOf) ? id : '', ...parentsOf(id)]);
  res.json({ id });
});

app.put('/api/people/:id', needUser, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (req.user.role === 'viewer' && !isSelf(req, p)) return res.status(403).json({ error: 'Seu acesso é só de leitura.' });
  if (!canManagePerson(req, p) && isDeceased(personOut(p))) { const k = kinContacts(p.id); return res.status(403).json({ error: `Só os parentes diretos de ${p.name} (cônjuge, pais, irmãos, filhos, netos e bisnetos) ou o administrador podem alterar esta ficha. ${k.length ? 'Entre em contato com: ' + k.join(', ') + '.' : 'Nenhum parente direto tem conta ainda; fale com o administrador.'}` }); }
  if (!canManagePerson(req, p)) return res.status(403).json({ error: managerOf(p.id) ? 'Esta ficha agora é administrada pela própria pessoa. Use "Acrescentar informação".' : 'Você só pode alterar o que você mesmo adicionou. Use "Acrescentar informação".' });
  const d = clean(req.body);
  { const bad = termsCheck(req, p, d); if (bad) return res.status(bad.status).json(bad.body); }
  if (req.body.minorConsent === true) d.minor_ok = 1;
  if ('name' in d && !d.name) return res.status(400).json({ error: 'O nome não pode ficar vazio.' });
  for (const k of ['father_id', 'mother_id', 'spouse_id']) if (d[k] && (d[k] === p.id || !exists(d[k]))) d[k] = '';
  const cols = Object.keys(d);
  if (cols.length) db.prepare(`UPDATE people SET ${cols.map(c => c + '=?').join(',')}, updated_at=?, updated_by=? WHERE id=?`)
    .run(...cols.map(c => d[c]), now(), req.user.id, p.id);
  log(req, 'editou pessoa', p.id, { antes: Object.fromEntries(cols.map(c => [c, p[c]])), depois: d });
  if ('father_id' in d || 'mother_id' in d) alignSiblings(req, [p.father_id, p.mother_id, ...parentsOf(p.id)]);
  res.json({ ok: true });
});

app.delete('/api/people/:id', needWriter, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (!owns(req, p.created_by)) return res.status(403).json({ error: 'Você só pode excluir o que você mesmo adicionou.' });
  if (req.user.role !== 'admin' && managerOf(p.id)) return res.status(403).json({ error: 'Esta ficha é administrada pela própria pessoa; só o administrador pode excluí-la.' });
  log(req, 'excluiu pessoa', p.id, p);
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM links WHERE child_id=? OR parent_id=?').run(p.id, p.id);
    db.prepare('DELETE FROM people WHERE id=?').run(p.id);
    db.prepare('DELETE FROM media_links WHERE person_id=?').run(p.id);
    for (const k of ['father_id', 'mother_id', 'spouse_id']) db.prepare(`UPDATE people SET ${k}='' WHERE ${k}=?`).run(p.id);
  });
  tx();
  res.json({ ok: true });
});

// ---------- informações (notas) ----------
// Lembranças, links e fotos: qualquer convidado pode acrescentar (inclusive "Só ver").
// Informações (dados e correções) continuam exigindo o acesso "Pode adicionar".
// Remover: só o autor com acesso "Pode adicionar", ou o administrador.
app.post('/api/people/:id/notes', needUser, (req, res) => {
  if (!exists(req.params.id)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (req.body.kind !== 'memory' && req.user.role === 'viewer') return res.status(403).json({ error: 'Seu acesso permite deixar lembranças, links e fotos.' });
  const text = String(req.body.text || '').trim().slice(0, 5000);
  if (!text) return res.status(400).json({ error: 'Escreva a informação.' });
  const kind = req.body.kind === 'memory' ? 'memory' : 'info';
  db.prepare('INSERT INTO notes(person_id,kind,text,created_by,created_at) VALUES(?,?,?,?,?)').run(req.params.id, kind, text, req.user.id, now());
  log(req, kind === 'memory' ? 'deixou lembrança' : 'acrescentou informação', req.params.id, { text });
  res.json({ ok: true });
});
app.delete('/api/notes/:id', needUser, (req, res) => {
  const n = db.prepare('SELECT * FROM notes WHERE id=?').get(req.params.id);
  if (!n) return res.status(404).json({ error: 'Não encontrada.' });
  if (!canRemoveOn(req, n.created_by, n.person_id)) return res.status(403).json({ error: 'Você só pode remover o que você escreveu.' });
  log(req, 'removeu informação', n.person_id, n);
  db.prepare('DELETE FROM notes WHERE id=?').run(n.id);
  res.json({ ok: true });
});

// ---------- links de vídeos e páginas ----------
function cleanUrl(u) {
  u = String(u || '').trim();
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try { const x = new URL(u); if (!['http:', 'https:'].includes(x.protocol) || !x.hostname.includes('.')) return null; return x.href.slice(0, 1000); }
  catch { return null; }
}
app.post('/api/people/:id/links', needUser, (req, res) => {
  if (!exists(req.params.id)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  const url = cleanUrl(req.body.url);
  if (!url) return res.status(400).json({ error: 'Cole um link válido (começando com https://).' });
  const title = String(req.body.title || '').trim().slice(0, 200);
  db.prepare('INSERT INTO media_links(person_id,url,title,created_by,created_at) VALUES(?,?,?,?,?)').run(req.params.id, url, title, req.user.id, now());
  log(req, 'adicionou link', req.params.id, { url });
  res.json({ ok: true });
});
app.delete('/api/media-links/:id', needUser, (req, res) => {
  const l = db.prepare('SELECT * FROM media_links WHERE id=?').get(req.params.id);
  if (!l) return res.status(404).json({ error: 'Não encontrado.' });
  if (!canRemoveOn(req, l.created_by, l.person_id)) return res.status(403).json({ error: 'Você só pode remover o que você adicionou.' });
  log(req, 'removeu link', l.person_id, l);
  db.prepare('DELETE FROM media_links WHERE id=?').run(l.id);
  res.json({ ok: true });
});

// ---------- foto principal ----------
// Quem criou o registro da pessoa (ou o administrador) escolhe a foto principal.
app.put('/api/people/:id/photo', needUser, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (req.user.role === 'viewer' && !isSelf(req, p)) return res.status(403).json({ error: 'Seu acesso é só de leitura.' });
  if (!canManagePerson(req, p)) return res.status(403).json({ error: 'Só a própria pessoa, quem a cadastrou (se ela não tiver assumido a ficha) ou o administrador escolhe a foto principal.' });
  const fileId = String(req.body.fileId || '');
  if (fileId) {
    const f = db.prepare('SELECT * FROM files WHERE id=? AND person_id=?').get(fileId, p.id);
    if (!f || !/^image\/(jpeg|png|webp)$/.test(f.mime)) return res.status(400).json({ error: 'Escolha uma foto (JPG, PNG ou WebP) desta pessoa.' });
    if (f.doc) return res.status(400).json({ error: 'Este arquivo está marcado como documento (restrito). Para usar como foto de perfil, libere-o como foto primeiro.' });
  }
  const photoPublic = 'photoPublic' in req.body ? (req.body.photoPublic ? 1 : 0) : p.photo_public;
  db.prepare('UPDATE people SET photo_file_id=?, photo_public=?, updated_at=?, updated_by=? WHERE id=?').run(fileId, photoPublic, now(), req.user.id, p.id);
  log(req, 'escolheu foto principal', p.id, { antes: p.photo_file_id || '', depois: fileId });
  res.json({ ok: true, photoPublic: !!photoPublic });
});
// Pública: pode aparecer para outra família, se um dia confirmarem que é a mesma pessoa.
// Ascendência pública: os descendentes dela, no outro livro, podem ver a subida de pais e avós.
// As duas são decisão de quem cuida da ficha, não do administrador do livro sozinho.
app.put('/api/people/:id/public-settings', needUser, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (req.user.role === 'viewer' && !isSelf(req, p)) return res.status(403).json({ error: 'Seu acesso é só de leitura.' });
  if (!canManagePerson(req, p)) return res.status(403).json({ error: 'Só a própria pessoa, quem cadastrou ou o administrador muda isso.' });
  const set = {};
  if ('photoPublic' in req.body) set.photo_public = req.body.photoPublic ? 1 : 0;
  if ('ascendPublic' in req.body) set.ascend_public = req.body.ascendPublic ? 1 : 0;
  const cols = Object.keys(set);
  if (cols.length) db.prepare(`UPDATE people SET ${cols.map(c => c + '=?').join(',')} WHERE id=?`).run(...cols.map(c => set[c]), p.id);
  res.json({ ok: true, photoPublic: !!('photo_public' in set ? set.photo_public : p.photo_public), ascendPublic: !!('ascend_public' in set ? set.ascend_public : p.ascend_public) });
});

// ---------- documentos e fotos ----------
const ALLOWED = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif', 'application/pdf': '.pdf' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + (ALLOWED[file.mimetype] || ''))
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 10 },
  fileFilter: (req, file, cb) => cb(null, !!ALLOWED[file.mimetype])
});
app.post('/api/people/:id/files', needUser, (req, res) => {
  const used = db.prepare('SELECT COALESCE(SUM(size),0) n FROM files WHERE created_by=?').get(req.user.id).n;
  if (used > MAX_USER_STORAGE_MB * 1024 * 1024) return res.status(400).json({ error: `Você já enviou ${Math.round(used / 1048576)} MB, o limite por pessoa. Fale com o administrador.` });
  upload.array('files', 10)(req, res, async err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Arquivo maior que ${MAX_UPLOAD_MB} MB.` : 'Não foi possível enviar.' });
    if (!exists(req.params.id)) { (req.files || []).forEach(f => fs.unlink(f.path, () => {})); return res.status(404).json({ error: 'Pessoa não encontrada.' }); }
    if (!req.files || !req.files.length) return res.status(400).json({ error: 'Envie fotos (JPG, PNG, HEIC) ou PDF.' });
    const caption = String(req.body.caption || '').trim().slice(0, 500);
    const asProfile = String(req.body.profile || '') === '1'; // foto de perfil: fica só na bolinha
    const asDoc = !asProfile && String(req.body.doc ?? '1') !== '0'; // padrão: documento (restrito)
    const ins = db.prepare('INSERT INTO files(id,person_id,stored_name,original_name,mime,size,caption,created_by,created_at,doc,profile) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    const ids = [];
    for (const f of req.files) {
      const info = await cleanImage(f);
      if (!info) { fs.unlink(f.path, () => {}); continue; }
      const fid = crypto.randomBytes(8).toString('hex'); ids.push(fid);
      ins.run(fid, req.params.id, info.filename, String(f.originalname).slice(0, 200), info.mime, info.size, caption, req.user.id, now(), asDoc || info.mime === 'application/pdf' ? 1 : 0, asProfile && info.mime !== 'application/pdf' ? 1 : 0);
    }
    log(req, asProfile ? 'enviou foto de perfil' : 'enviou arquivos', req.params.id, { count: req.files.length });
    res.json({ ok: true, count: req.files.length, ids });
  });
});
// Fotos: confere que é mesmo imagem, gira conforme o celular e remove os dados escondidos
// (localização GPS, modelo do aparelho). Fotos HEIC do iPhone viram JPG quando possível.
// PDF: confere a assinatura do arquivo.
async function cleanImage(f) {
  if (f.mimetype === 'application/pdf') {
    const fd = fs.openSync(f.path, 'r'), b = Buffer.alloc(5); fs.readSync(fd, b, 0, 5, 0); fs.closeSync(fd);
    return b.toString() === '%PDF-' ? { filename: f.filename, mime: f.mimetype, size: f.size } : null;
  }
  if (!sharp) return { filename: f.filename, mime: f.mimetype, size: f.size };
  const toJpeg = /hei[cf]/.test(f.mimetype);
  const outName = toJpeg ? f.filename.replace(/\.[a-z]+$/, '') + '.jpg' : f.filename;
  const tmp = path.join(UPLOAD_DIR, 'tmp-' + outName);
  try {
    let img = sharp(f.path, { failOn: 'error' }).rotate();
    if (toJpeg) img = img.jpeg({ quality: 88 });
    await img.toFile(tmp);
    if (outName !== f.filename) fs.unlinkSync(f.path);
    fs.renameSync(tmp, path.join(UPLOAD_DIR, outName));
    return { filename: outName, mime: toJpeg ? 'image/jpeg' : f.mimetype, size: fs.statSync(path.join(UPLOAD_DIR, outName)).size };
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    // HEIC que não pôde ser convertido fica como veio; outros formatos inválidos são recusados.
    return toJpeg ? { filename: f.filename, mime: f.mimetype, size: f.size } : null;
  }
}
const MINI_DIR = path.join(UPLOAD_DIR, 'mini');
const miniFazendo = new Map(); // dois pedidos ao mesmo tempo esperam a mesma cópia
function miniDe(file) {
  const out = path.join(MINI_DIR, path.basename(file).replace(/\.[a-z0-9]+$/i, '') + '.jpg');
  if (fs.existsSync(out)) return Promise.resolve(out);
  if (!fs.existsSync(file)) return Promise.resolve(null);
  if (miniFazendo.has(out)) return miniFazendo.get(out);
  fs.mkdirSync(MINI_DIR, { recursive: true });
  const tmp = out + '.tmp-' + process.pid;
  const p = sharp(file, { failOn: 'none' }).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 80, mozjpeg: true }).toFile(tmp)
    .then(() => { fs.renameSync(tmp, out); return out; })
    .catch(() => { try { fs.unlinkSync(tmp); } catch {} return null; })
    .finally(() => miniFazendo.delete(out));
  miniFazendo.set(out, p);
  return p;
}
app.get('/api/files/:id', needUserOrGuest, (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id=?').get(req.params.id);
  if (!f) return res.status(404).end();
  if (req.guest) {
    const p = db.prepare('SELECT * FROM people WHERE id=?').get(f.person_id);
    if (!p || !isDeceased(personOut(p))) return res.status(404).end();
  }
  if (!canSeeDoc(req, f)) return res.status(404).end();
  if (req.user && f.created_by !== req.user.id) { const pr = db.prepare('SELECT * FROM people WHERE id=?').get(f.person_id); if (pr && !canSeeDetails(req, pr)) return res.status(404).end(); }
  const file = path.join(UPLOAD_DIR, path.basename(f.stored_name));
  // ?mini=1: cópia pequena (bolinhas e miniaturas). A foto do celular tem 2 a 5 MB; a cópia, uns 40 KB.
  // É feita na primeira vez que alguém pede e fica guardada em uploads/mini. A original não muda.
  if (req.query.mini && sharp && /^image\/(jpeg|png|webp|gif)$/.test(f.mime)) {
    return miniDe(file).then(mini => {
      res.set('Content-Type', mini ? 'image/jpeg' : f.mime);
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'private, max-age=86400');
      res.sendFile(mini || file);
    });
  }
  res.set('Content-Type', f.mime);
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Content-Security-Policy', "frame-ancestors 'self'");
  res.set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.original_name)}`);
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(file);
});
// Marcar como documento (só o administrador vê) ou liberar como foto: só o administrador.
app.put('/api/files/:id', needAdmin, (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id=?').get(req.params.id);
  if (!f) return res.status(404).json({ error: 'Não encontrado.' });
  if (typeof req.body.doc !== 'boolean') return res.status(400).json({ error: 'Informe doc.' });
  if (!req.body.doc && f.mime === 'application/pdf') return res.status(400).json({ error: 'PDF fica sempre como documento.' });
  db.prepare('UPDATE files SET doc=? WHERE id=?').run(req.body.doc ? 1 : 0, f.id);
  if (req.body.doc) db.prepare("UPDATE people SET photo_file_id='' WHERE photo_file_id=?").run(f.id);
  log(req, req.body.doc ? 'marcou como documento' : 'liberou como foto', f.person_id, { file: f.id, nome: f.original_name });
  res.json({ ok: true });
});
app.delete('/api/files/:id', needUser, (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id=?').get(req.params.id);
  if (!f) return res.status(404).json({ error: 'Não encontrado.' });
  if (!canRemoveOn(req, f.created_by, f.person_id) || (f.doc && req.user.role !== 'admin')) return res.status(403).json({ error: 'Você só pode remover o que você enviou.' });
  log(req, 'removeu arquivo', f.person_id, f);
  db.prepare('DELETE FROM files WHERE id=?').run(f.id);
  db.prepare("UPDATE people SET photo_file_id='' WHERE photo_file_id=?").run(f.id);
  // Vai para a lixeira (data/uploads/lixeira) em vez de sumir: o administrador pode recuperar.
  fs.mkdirSync(TRASH_DIR, { recursive: true });
  try { fs.renameSync(path.join(UPLOAD_DIR, path.basename(f.stored_name)), path.join(TRASH_DIR, path.basename(f.stored_name))); } catch { /* arquivo já não existe */ }
  res.json({ ok: true });
});

// ---------- versões da família ----------
// Quando os parentes contam diferente, cada versão fica guardada com quem contou e aparece na ficha:
// "Segundo tia Dilma, nasceu em Catuji. Segundo Sebastião, em Itaipé." Nada é descartado.
const VERSION_FIELDS = { birth: 'nascimento', birth_place: 'local de nascimento', death: 'falecimento', death_place: 'local de falecimento', marriage: 'casamento', marriage_place: 'local do casamento', father: 'pai', mother: 'mãe', name: 'nome', outro: 'outra coisa' };
// Pode ver os dados desta pessoa? Visitante: só de quem já faleceu. Conta: a mesma regra da ficha.
function canSeePerson(req, row) {
  if (!row) return false;
  if (req.guest && !req.user) return isDeceased(personOut(row));
  return canSeeDetails(req, row);
}
app.post('/api/people/:id/versions', needWriter, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (!canSeeDetails(req, p)) return res.status(403).json({ error: 'Os dados desta pessoa estão ocultos.' });
  const field = String(req.body.field || ''), value = String(req.body.value || '').trim().slice(0, 300);
  const teller = String(req.body.teller || '').trim().slice(0, 120) || req.user.name;
  if (!VERSION_FIELDS[field]) return res.status(400).json({ error: 'Escolha o que é diferente (nascimento, lugar...).' });
  if (!value) return res.status(400).json({ error: 'Escreva a outra versão.' });
  const id = db.prepare('INSERT INTO versions(person_id,field,value,teller,created_by,created_at) VALUES(?,?,?,?,?,?)').run(p.id, field, value, teller, req.user.id, now()).lastInsertRowid;
  log(req, 'acrescentou informação', p.id, { text: `Outra versão de ${VERSION_FIELDS[field]}: ${value} (segundo ${teller})` });
  res.json({ ok: true, id });
});
app.delete('/api/versions/:id', needUser, (req, res) => {
  const v = db.prepare('SELECT * FROM versions WHERE id=?').get(Number(req.params.id));
  if (!v) return res.status(404).json({ error: 'Não encontrada.' });
  if (!canRemoveOn(req, v.created_by, v.person_id)) return res.status(403).json({ error: 'Só quem escreveu ou o administrador tira uma versão.' });
  log(req, 'removeu versão', v.person_id, v); // fica a cópia no histórico
  db.prepare('DELETE FROM versions WHERE id=?').run(v.id);
  res.json({ ok: true });
});
// Usar esta versão na ficha: o valor que estava vira uma versão (não some) e esta passa a ser a principal.
app.post('/api/versions/:id/use', needUser, (req, res) => {
  const v = db.prepare('SELECT * FROM versions WHERE id=?').get(Number(req.params.id));
  if (!v) return res.status(404).json({ error: 'Não encontrada.' });
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(v.person_id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (!canManagePerson(req, p) || (req.user.role === 'viewer' && !isSelf(req, p))) return res.status(403).json({ error: 'Só quem cuida desta ficha ou o administrador escolhe a versão principal.' });
  if (['father', 'mother'].includes(v.field)) return usarPai(req, res, v, p);
  if (!(v.field in p) || ['father', 'mother', 'outro'].includes(v.field)) return res.status(400).json({ error: 'Esta versão não tem um campo na ficha. Para trocar pai ou mãe, use Editar.' });
  const old = p[v.field] || '', label = VERSION_FIELDS[v.field];
  const src = String(p.sources || '').split('\n').filter(l => norm(l).startsWith('• ' + norm(label))).pop();
  db.transaction(() => {
    if (old) db.prepare('INSERT INTO versions(person_id,field,value,teller,created_by,created_at) VALUES(?,?,?,?,?,?)').run(p.id, v.field, old, src ? src.replace(/^•\s*[^:]*:\s*/, '') : 'o que estava na ficha', req.user.id, now());
    const line = `• ${label[0].toUpperCase() + label.slice(1)}: ${v.teller || 'versão da família'}`;
    db.prepare(`UPDATE people SET ${v.field}=?, sources=?, updated_at=?, updated_by=? WHERE id=?`).run(v.value, (p.sources ? p.sources + '\n' : '') + line, now(), req.user.id, p.id);
    db.prepare('DELETE FROM versions WHERE id=?').run(v.id);
  })();
  log(req, 'editou pessoa', p.id, { antes: { [v.field]: old }, depois: { [v.field]: v.value } });
  res.json({ ok: true });
});

// Pai ou mãe contado pela família: o administrador liga com um toque. Se já existe uma pessoa com esse nome,
// liga a ela; se não existe, cria a ficha. Com dois nomes iguais ou a ficha já tendo pai/mãe, pede para usar Editar.
function usarPai(req, res, v, p) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Só o administrador liga pai ou mãe contados pela família.' });
  const slot = v.field === 'father' ? 'f' : 'm', col = v.field + '_id', label = VERSION_FIELDS[v.field], ep = effectiveParents();
  if (ep[p.id] && ep[p.id][slot]) return res.status(400).json({ error: `Esta ficha já tem ${label}. Para trocar, use Editar.` });
  const iguais = db.prepare('SELECT id,name FROM people WHERE id<>?').all(p.id).filter(x => norm(x.name) === norm(v.value));
  if (iguais.length > 1) return res.status(400).json({ error: `Há mais de uma pessoa chamada ${v.value} na árvore. Use Editar para escolher a certa.` });
  let pid = iguais[0] && iguais[0].id; const nova = !pid, t = now();
  db.transaction(() => {
    if (nova) { pid = newId(v.value); db.prepare('INSERT INTO people(id,name,sex,sources,created_by,created_at,updated_at,updated_by) VALUES(?,?,?,?,?,?,?,?)').run(pid, v.value, v.field === 'father' ? 'm' : 'f', `• Nome: ${v.teller || 'versão da família'}`, req.user.id, t, t, req.user.id); }
    const line = `• ${label[0].toUpperCase() + label.slice(1)}: ${v.teller || 'versão da família'}`;
    db.prepare(`UPDATE people SET ${col}=?, sources=?, updated_at=?, updated_by=? WHERE id=?`).run(pid, (p.sources ? p.sources + '\n' : '') + line, t, req.user.id, p.id);
    db.prepare('DELETE FROM versions WHERE id=?').run(v.id);
  })();
  if (nova) log(req, 'adicionou pessoa', pid, { name: v.value });
  log(req, 'editou pessoa', p.id, { antes: { [col]: '' }, depois: { [col]: pid } });
  alignSiblings(req, [pid]);
  res.json({ ok: true, id: pid, nova });
}

// ---------- "Quem é esse na foto?": fotos antigas sem nome ----------
// A foto fica sem dono (files.person_id = ''), aberta para o livro inteiro. Quem souber responde,
// escrevendo ou falando; o administrador liga a foto à ficha certa. Visitante do link não vê.
const noGuest = (req, res, next) => req.user ? next() : res.status(401).json({ error: 'Entre na sua conta.' });
app.get('/api/fotos-sem-nome', noGuest, (req, res) => {
  const fotos = db.prepare("SELECT id,caption,created_by createdBy,created_at createdAt FROM files WHERE person_id='' AND doc=0 AND mime LIKE 'image/%' ORDER BY created_at DESC").all();
  const ans = db.prepare('SELECT a.id,a.file_id fileId,a.text,a.person_id personId,a.created_by createdBy,a.created_at createdAt,COALESCE(u.name,r.name,\'alguém da família\') byName FROM photo_answers a LEFT JOIN users u ON u.id=a.created_by LEFT JOIN removed_users r ON r.id=a.created_by ORDER BY a.id').all();
  for (const f of fotos) { f.answers = ans.filter(a => a.fileId === f.id); f.byName = (db.prepare('SELECT name FROM users WHERE id=?').get(f.createdBy) || {}).name || 'alguém da família'; }
  res.json({ fotos });
});
app.post('/api/fotos-sem-nome', noGuest, (req, res) => {
  upload.array('files', 10)(req, res, async err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Arquivo maior que ${MAX_UPLOAD_MB} MB.` : 'Não foi possível enviar.' });
    const list = (req.files || []).filter(f => f.mimetype !== 'application/pdf');
    (req.files || []).filter(f => f.mimetype === 'application/pdf').forEach(f => fs.unlink(f.path, () => {}));
    if (!list.length) return res.status(400).json({ error: 'Escolha uma foto (JPG, PNG ou HEIC).' });
    const caption = String(req.body.caption || '').trim().slice(0, 500), ids = [];
    for (const f of list) {
      const info = await cleanImage(f);
      if (!info) { fs.unlink(f.path, () => {}); continue; }
      const fid = crypto.randomBytes(8).toString('hex'); ids.push(fid);
      db.prepare("INSERT INTO files(id,person_id,stored_name,original_name,mime,size,caption,created_by,created_at,doc,profile) VALUES(?,'',?,?,?,?,?,?,?,0,0)").run(fid, info.filename, String(f.originalname).slice(0, 200), info.mime, info.size, caption, req.user.id, now());
    }
    if (!ids.length) return res.status(400).json({ error: 'Não parece ser uma foto.' });
    log(req, 'enviou foto sem nome', null, { count: ids.length });
    notifyAdmins(req, 'Foto sem nome', `${req.user.name} pôs ${ids.length > 1 ? ids.length + ' fotos' : 'uma foto'} em "Quem é esse na foto?"${caption ? ': ' + caption : ''}.`, null);
    res.json({ ok: true, ids });
  });
});
const unknownPhoto = id => db.prepare("SELECT * FROM files WHERE id=? AND person_id=''").get(String(id));
app.post('/api/fotos-sem-nome/:id/respostas', noGuest, (req, res) => {
  const f = unknownPhoto(req.params.id); if (!f) return res.status(404).json({ error: 'Foto não encontrada.' });
  const text = String(req.body.text || '').trim().slice(0, 1000), personId = String(req.body.personId || '');
  if (personId && !exists(personId)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (!text && !personId) return res.status(400).json({ error: 'Escreva quem você acha que é.' });
  db.prepare('INSERT INTO photo_answers(file_id,text,person_id,created_by,created_at) VALUES(?,?,?,?,?)').run(f.id, text, personId, req.user.id, now());
  const nm = personId && db.prepare('SELECT name FROM people WHERE id=?').get(personId).name;
  notifyAdmins(req, 'Resposta sobre uma foto', `${req.user.name} respondeu sobre uma foto sem nome: ${[nm, text].filter(Boolean).join(', ')}.`, personId || null);
  log(req, 'respondeu sobre foto', personId || null, { file: f.id, text });
  res.json({ ok: true });
});
app.post('/api/fotos-sem-nome/:id/ligar', needAdmin, (req, res) => {
  const f = unknownPhoto(req.params.id); if (!f) return res.status(404).json({ error: 'Foto não encontrada.' });
  const personId = String(req.body.personId || '');
  if (!exists(personId)) return res.status(400).json({ error: 'Escolha de quem é a ficha.' });
  const caption = String(req.body.caption ?? f.caption).trim().slice(0, 500);
  db.prepare('UPDATE files SET person_id=?, caption=? WHERE id=?').run(personId, caption, f.id);
  log(req, 'enviou arquivos', personId, { count: 1, fotoSemNome: f.id });
  res.json({ ok: true });
});

// ---------- cozinha e ditados ----------
// Receitas da avó, ditados e músicas, cada um ligado a quem ensinou. Todo mundo com conta vê e
// acrescenta (como as lembranças); muda ou tira quem escreveu e o administrador.
const KINDS = { receita: 'Receita', ditado: 'Ditado ou expressão', musica: 'Música ou cantiga' };
const COZ_DIR = path.join(UPLOAD_DIR, 'cozinha');
fs.mkdirSync(COZ_DIR, { recursive: true });
const cozOut = c => ({ id: c.id, kind: c.kind, title: c.title, text: c.text, personId: c.person_id, hasPhoto: !!c.photo, createdBy: c.created_by, createdAt: c.created_at });
function cozVisible(req, c) {
  if (!c.person_id) return true;
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(c.person_id);
  return !p || canSeeDetails(req, p) || c.created_by === req.user.id;
}
app.get('/api/cozinha', noGuest, (req, res) => {
  res.json({ items: db.prepare('SELECT * FROM cozinha ORDER BY kind, title').all().filter(c => cozVisible(req, c)).map(cozOut) });
});
async function cozPhoto(req) {
  const f = req.file; if (!f) return null;
  if (f.mimetype === 'application/pdf') { fs.unlink(f.path, () => {}); return { error: 'Escolha uma foto (JPG, PNG ou HEIC).' }; }
  const info = await cleanImage(f);
  if (!info) { fs.unlink(f.path, () => {}); return { error: 'Não parece ser uma foto.' }; }
  fs.renameSync(path.join(UPLOAD_DIR, info.filename), path.join(COZ_DIR, info.filename));
  return info;
}
function cozFields(req, cur) {
  const kind = String(req.body.kind ?? (cur && cur.kind) ?? ''), title = String(req.body.title ?? (cur && cur.title) ?? '').trim().slice(0, 200);
  const text = String(req.body.text ?? (cur && cur.text) ?? '').trim().slice(0, 10000), personId = String(req.body.personId ?? (cur && cur.person_id) ?? '');
  if (!KINDS[kind]) return { error: 'Escolha se é receita, ditado ou música.' };
  if (!title) return { error: 'Escreva o nome (ex.: Frango da vó Floripes).' };
  if (personId && !exists(personId)) return { error: 'Pessoa não encontrada.' };
  return { kind, title, text, personId };
}
app.post('/api/cozinha', noGuest, (req, res) => {
  upload.single('foto')(req, res, async err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Foto maior que ${MAX_UPLOAD_MB} MB.` : 'Não foi possível enviar.' });
    const d = cozFields(req);
    if (d.error) { if (req.file) fs.unlink(req.file.path, () => {}); return res.status(400).json({ error: d.error }); }
    const ph = await cozPhoto(req); if (ph && ph.error) return res.status(400).json({ error: ph.error });
    const id = db.prepare('INSERT INTO cozinha(kind,title,text,person_id,photo,photo_mime,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(d.kind, d.title, d.text, d.personId, ph ? ph.filename : '', ph ? ph.mime : '', req.user.id, now(), now()).lastInsertRowid;
    log(req, 'deixou lembrança', d.personId || null, { text: `${KINDS[d.kind]}: ${d.title}` });
    res.json({ ok: true, id });
  });
});
const cozOwns = (req, c) => req.user.role === 'admin' || c.created_by === req.user.id;
app.put('/api/cozinha/:id', noGuest, (req, res) => {
  upload.single('foto')(req, res, async err => {
    if (err) return res.status(400).json({ error: 'Não foi possível enviar.' });
    const c = db.prepare('SELECT * FROM cozinha WHERE id=?').get(Number(req.params.id));
    if (!c) { if (req.file) fs.unlink(req.file.path, () => {}); return res.status(404).json({ error: 'Não encontrado.' }); }
    if (!cozOwns(req, c)) { if (req.file) fs.unlink(req.file.path, () => {}); return res.status(403).json({ error: 'Só quem escreveu ou o administrador muda.' }); }
    const d = cozFields(req, c);
    if (d.error) { if (req.file) fs.unlink(req.file.path, () => {}); return res.status(400).json({ error: d.error }); }
    const ph = await cozPhoto(req); if (ph && ph.error) return res.status(400).json({ error: ph.error });
    log(req, 'mudou receita ou ditado', c.person_id || null, { antes: c });
    db.prepare('UPDATE cozinha SET kind=?,title=?,text=?,person_id=?,photo=?,photo_mime=?,updated_at=? WHERE id=?')
      .run(d.kind, d.title, d.text, d.personId, ph ? ph.filename : c.photo, ph ? ph.mime : c.photo_mime, now(), c.id);
    res.json({ ok: true });
  });
});
app.delete('/api/cozinha/:id', noGuest, (req, res) => {
  const c = db.prepare('SELECT * FROM cozinha WHERE id=?').get(Number(req.params.id));
  if (!c) return res.status(404).json({ error: 'Não encontrado.' });
  if (!cozOwns(req, c)) return res.status(403).json({ error: 'Só quem escreveu ou o administrador tira.' });
  log(req, 'tirou receita ou ditado', c.person_id || null, c); // cópia no histórico; a foto vai para a lixeira
  if (c.photo) { fs.mkdirSync(TRASH_DIR, { recursive: true }); try { fs.renameSync(path.join(COZ_DIR, path.basename(c.photo)), path.join(TRASH_DIR, path.basename(c.photo))); } catch {} }
  db.prepare('DELETE FROM cozinha WHERE id=?').run(c.id);
  res.json({ ok: true });
});
app.get('/api/cozinha/:id/foto', noGuest, (req, res) => {
  const c = db.prepare('SELECT * FROM cozinha WHERE id=?').get(Number(req.params.id));
  if (!c || !c.photo || !cozVisible(req, c)) return res.status(404).end();
  res.set('Content-Type', c.photo_mime || 'image/jpeg').set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(COZ_DIR, path.basename(c.photo)));
});

// ---------- pergunta da semana ----------
// A árvore enxerga os buracos e faz uma pergunta por semana. Uma semana pergunta quem eram os pais
// de alguém (quem não tem pai ou mãe registrado); na outra, o que a família se lembra de um falecido
// que ainda tem poucas lembranças na ficha. Primeiro os falecidos e os mais antigos: são as histórias
// que mais correm risco de se perder.
// Cada pessoa só recebe pergunta sobre os próprios antepassados (pais, avós, bisavós...), escolha do Leo (3/12/2026).
// Quem ainda não disse qual é a sua ficha não recebe pergunta; o administrador recebe uma da árvore toda.
const WEEK = 7 * 864e5, WEEK0 = Date.UTC(2026, 0, 5); // segunda-feira
const weekNo = (ms = Date.now()) => Math.floor((ms - WEEK0) / WEEK);
// semanas pares: os pais; ímpares: lembranças. PERGUNTA_TIPO fixa um tipo (usado nos testes).
const tipoDaSemana = wk => ['pais', 'lembranca'].includes(process.env.PERGUNTA_TIPO) ? process.env.PERGUNTA_TIPO : wk % 2 ? 'lembranca' : 'pais';
function antepassados(pid, ep) {
  const out = new Set(); let gen = [pid];
  while (gen.length) { gen = gen.flatMap(x => ep[x] ? [ep[x].f, ep[x].m] : []).filter(x => x && x !== pid && !out.has(x)); gen.forEach(x => out.add(x)); }
  return out;
}
// O que ainda falta na ficha: a pergunta mostra, para a família preencher as lacunas (pedido do Leo).
const CAMPOS_FALTA = { birth: 'quando nasceu', birth_place: 'onde nasceu', death: 'quando faleceu', death_place: 'onde faleceu' };
function camposVazios(p) {
  const dead = isDeceased(p), out = [];
  if (!/\d{4}/.test(String(p.birth || ''))) out.push('birth');
  if (!String(p.birthPlace || '').trim()) out.push('birth_place');
  if (dead && !String(p.death || '').trim()) out.push('death');
  if (dead && !String(p.deathPlace || '').trim()) out.push('death_place');
  return out;
}
function faltaNaFicha(p) {
  const out = camposVazios(p).map(k => CAMPOS_FALTA[k]);
  if (!p.photoFileId) out.push('uma foto');
  return out;
}
const anoDe = p => Number((String(p.birth || '').match(/\d{4}/) || [])[0]) || 9999;
function perguntaCandidatos(tipo, ep) {
  ep = ep || effectiveParents();
  const off = new Set(db.prepare("SELECT person_id FROM research_leads WHERE status='arquivada'").all().map(r => r.person_id));
  // o administrador pode tirar alguém da pergunta (cada tipo à parte): 'nopergunta:ID' (pais) e 'nolembranca:ID'
  const pre = tipo === 'lembranca' ? 'nolembranca:' : 'nopergunta:';
  const skip = new Set(db.prepare('SELECT key FROM settings WHERE key LIKE ?').all(pre + '%').map(r => r.key.slice(pre.length)));
  const ok = p => ep[p.id] && !skip.has(p.id) && !p.private && !isMinor(p);
  const people = db.prepare('SELECT * FROM people').all().map(personOut);
  if (tipo === 'lembranca') {
    const lemb = {}; for (const r of db.prepare("SELECT person_id, COUNT(*) n FROM notes WHERE kind='memory' GROUP BY person_id").all()) lemb[r.person_id] = r.n;
    return people.filter(p => ok(p) && isDeceased(p))
      .map(p => ({ p, tipo, lembrancas: lemb[p.id] || 0, buracos: faltaNaFicha(p).length, y: anoDe(p) }))
      .sort((a, b) => (a.lembrancas - b.lembrancas) || (b.buracos - a.buracos) || (a.y - b.y) || a.p.name.localeCompare(b.p.name, 'pt'));
  }
  return people.filter(p => ok(p) && (!ep[p.id].f || !ep[p.id].m) && !off.has(p.id))
    .map(p => ({ p, tipo, falta: !ep[p.id].f && !ep[p.id].m ? 'pais' : !ep[p.id].f ? 'pai' : 'mae', dead: isDeceased(p), y: anoDe(p) }))
    .sort((a, b) => (b.dead - a.dead) || (a.y - b.y) || a.p.name.localeCompare(b.p.name, 'pt'));
}
function perguntaTexto(c) {
  const p = c.p, quem = p.nick ? `${p.name} (${p.nick})` : p.name;
  const q = c.tipo === 'lembranca' ? `O que você se lembra de ${quem}?`
    : c.falta === 'pais' ? `Quem eram os pais de ${quem}?` : c.falta === 'pai' ? `Quem era o pai de ${quem}?` : `Quem era a mãe de ${quem}?`;
  const y = (String(p.birth || '').match(/\d{4}/) || [])[0];
  let sobre = [y && `nasceu em ${y}`, p.birthPlace && `em ${p.birthPlace}`].filter(Boolean).join(', ');
  sobre = sobre ? `${p.name.split(' ')[0]} ${sobre}.` : '';
  if (c.tipo === 'lembranca') sobre = (sobre + ' ' + (c.lembrancas ? `A ficha tem ${c.lembrancas === 1 ? 'só uma lembrança' : c.lembrancas + ' lembranças'}.` : 'A ficha ainda não tem nenhuma lembrança.')).trim();
  const falta = faltaNaFicha(p);
  if (falta.length) sobre = (sobre + ` Na ficha ainda falta: ${falta.length > 1 ? falta.slice(0, -1).join(', ') + ' e ' + falta.at(-1) : falta[0]}.`).trim();
  return { pergunta: q, sobre };
}
// A pergunta de cada um fica guardada a semana toda (settings 'pergunta:<usuário>'); muda na segunda-feira
// seguinte, quando é respondida (a pessoa ganhou pai e mãe) ou quando o administrador pede outra.
// Gira por todos os antepassados antes de repetir ('perguntas_feitas:<usuário>').
function perguntaPara(u, ms = Date.now(), ep) {
  if (!u) return null;
  ep = ep || effectiveParents();
  const wk = weekNo(ms), pid = u.person_id || u.personId || '';
  const meus = pid && ep[pid] ? antepassados(pid, ep) : null;
  const daqui = tipo => perguntaCandidatos(tipo, ep).filter(c => meus ? meus.has(c.p.id) : u.role === 'admin');
  const prim = tipoDaSemana(wk);
  let cands = daqui(prim); if (!cands.length) cands = daqui(prim === 'pais' ? 'lembranca' : 'pais');
  if (!cands.length && u.role === 'admin' && meus) { cands = perguntaCandidatos(prim, ep); if (!cands.length) cands = perguntaCandidatos(prim === 'pais' ? 'lembranca' : 'pais', ep); }
  if (!cands.length) return null;
  const key = 'pergunta:' + u.id; let cur = {}; try { cur = JSON.parse(getSetting(key) || '{}'); } catch {}
  let c = cur.week === wk && cands.find(x => x.p.id === cur.pid && x.tipo === cur.tipo), nova = false;
  if (!c) {
    const fk = 'perguntas_feitas:' + u.id;
    const asked = new Set(String(getSetting(fk) || '').split(',').filter(Boolean));
    const k = x => x.tipo + ':' + x.p.id;
    c = cands.find(x => !asked.has(k(x))) || cands[0];
    if (!cands.some(x => !asked.has(k(x)))) for (const x of cands) asked.delete(k(x));
    asked.add(k(c)); setSetting(fk, [...asked].join(','));
    setSetting(key, JSON.stringify({ week: wk, pid: c.p.id, tipo: c.tipo }));
    nova = true;
  }
  const pais = ep[c.p.id] || {}, campos = [...(pais.f ? [] : ['father']), ...(pais.m ? [] : ['mother']), ...camposVazios(c.p)];
  return { personId: c.p.id, tipo: c.tipo, falta: c.falta || '', semana: wk, nova, campos, ...perguntaTexto(c) };
}
// Uma vez por semana (na primeira visita), escolhe a pergunta de cada um e avisa (também vai no resumo por e-mail).
function perguntasDaSemana(ms = Date.now()) {
  const wk = weekNo(ms);
  if (getSetting('pergunta_avisos') === String(wk)) return;
  setSetting('pergunta_avisos', String(wk));
  const ep = effectiveParents(), ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,NULL,?)');
  for (const u of db.prepare("SELECT id,role,person_id FROM users WHERE active=1 AND person_id<>''").all()) {
    const q = perguntaPara(u, ms, ep);
    if (q && q.nova) ins.run(u.id, q.personId, `Pergunta da semana: ${q.pergunta} Se você ${q.tipo === 'lembranca' ? 'lembra' : 'sabe'}, conte na ficha (escrevendo ou falando).`, now());
  }
}
function perguntaDoUsuario(req) {
  perguntasDaSemana();
  const u = db.prepare('SELECT id,role,person_id FROM users WHERE id=?').get(req.user.id);
  const q = perguntaPara(u); if (!q) return null;
  const row = db.prepare('SELECT * FROM people WHERE id=?').get(q.personId);
  if (!row || !canSeeDetails(req, row)) return null;
  delete q.nova; return q;
}
app.get('/api/pergunta', noGuest, (req, res) => res.json({ pergunta: perguntaDoUsuario(req) }));
// Resposta da pergunta em formulário (escolha do Leo, 3/12/2026): o que estava vazio na ficha entra na hora,
// com quem contou nas fontes; o que é diferente do que já está vira versão (fica guardada, quem cuida da ficha
// escolhe); pai e mãe viram versão e esperam o administrador ligar com um toque ("usar esta na ficha").
app.post('/api/pergunta/responder', needWriter, (req, res) => {
  const row = db.prepare('SELECT * FROM people WHERE id=?').get(String(req.body.personId || ''));
  if (!row) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (!canSeeDetails(req, row)) return res.status(403).json({ error: 'Os dados desta pessoa estão ocultos.' });
  const ep = effectiveParents(), u = db.prepare('SELECT person_id FROM users WHERE id=?').get(req.user.id);
  if (req.user.role !== 'admin' && !(u && u.person_id && antepassados(u.person_id, ep).has(row.id)))
    return res.status(403).json({ error: 'A pergunta é sobre os seus antepassados.' });
  const p = personOut(row), b = req.body || {}, t = now();
  const teller = String(b.teller || '').trim().slice(0, 120) || req.user.name;
  const val = k => String(b[k] || '').trim().slice(0, 300);
  const feito = { preenchido: [], versao: [], aprovar: [] };
  const ver = db.prepare('INSERT INTO versions(person_id,field,value,teller,created_by,created_at) VALUES(?,?,?,?,?,?)');
  const fill = {}, lines = [];
  db.transaction(() => {
    for (const [k, prop] of [['birth', 'birth'], ['birth_place', 'birthPlace'], ['death', 'death'], ['death_place', 'deathPlace']]) {
      const v = val(prop); if (!v) continue;
      const cur = String(row[k] || '').trim();
      if (!cur) { fill[k] = v; lines.push(`• ${VERSION_FIELDS[k][0].toUpperCase() + VERSION_FIELDS[k].slice(1)}: ${teller} (pergunta da semana)`); feito.preenchido.push(VERSION_FIELDS[k]); }
      else if (norm(cur) !== norm(v)) { ver.run(row.id, k, v, teller, req.user.id, t); feito.versao.push(VERSION_FIELDS[k]); }
    }
    for (const [k, slot] of [['father', 'f'], ['mother', 'm']]) {
      const v = val(k === 'father' ? 'pai' : 'mae'); if (!v) continue;
      ver.run(row.id, k, v, teller, req.user.id, t);
      (ep[row.id] && ep[row.id][slot] ? feito.versao : feito.aprovar).push(VERSION_FIELDS[k]);
    }
    if (Object.keys(fill).length) {
      const cols = Object.keys(fill);
      db.prepare(`UPDATE people SET ${cols.map(c => c + '=?').join(',')}, sources=?, updated_at=?, updated_by=? WHERE id=?`)
        .run(...cols.map(c => fill[c]), (row.sources ? row.sources + '\n' : '') + lines.join('\n'), t, req.user.id, row.id);
    }
    const texto = String(b.texto || '').trim().slice(0, 5000);
    if (texto) db.prepare("INSERT INTO notes(person_id,kind,text,created_by,created_at) VALUES(?,'info',?,?,?)").run(row.id, texto, req.user.id, t);
  })();
  if (!feito.preenchido.length && !feito.versao.length && !feito.aprovar.length && !String(b.texto || '').trim()) return res.status(400).json({ error: 'Escreva pelo menos uma resposta.' });
  if (feito.preenchido.length) log(req, 'editou pessoa', row.id, { antes: Object.fromEntries(Object.keys(fill).map(k => [k, ''])), depois: fill, pergunta: true });
  if (feito.versao.length || feito.aprovar.length || String(b.texto || '').trim()) log(req, 'acrescentou informação', row.id, { text: `Resposta da pergunta da semana (segundo ${teller})` });
  if (feito.aprovar.length) {
    const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
    for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all())
      if (a.id !== req.user.id) ins.run(a.id, row.id, `${req.user.name} respondeu quem ${feito.aprovar.length > 1 ? 'eram os pais' : 'era ' + (feito.aprovar[0] === 'pai' ? 'o pai' : 'a mãe')} de ${p.name}. Confira na ficha e toque em "usar esta na ficha" para ligar.`, req.user.id, t);
  }
  res.json({ ok: true, ...feito });
});
app.post('/api/admin/pergunta/outra', needAdmin, (req, res) => {
  const q = perguntaDoUsuario(req); if (q) setSetting((q.tipo === 'lembranca' ? 'nolembranca:' : 'nopergunta:') + q.personId, '1');
  setSetting('pergunta:' + req.user.id, '{}');
  res.json({ pergunta: perguntaDoUsuario(req) });
});

// ---------- mapa dos lugares ----------
const mapa = require('./src/mapa').create(db, {
  enabled: process.env.GEOCODER !== 'off',
  userAgent: `Dequem-genealogia/1.0 (+https://${process.env.DOMAIN || 'dequem.com.br'})`,
  referer: `https://${process.env.DOMAIN || 'dequem.com.br'}/`
});
app.get('/api/mapa', noGuest, (req, res) => {
  const out = mapa.list();
  if (out.pending && out.enabled) mapa.fill().catch(e => console.error('mapa:', e.message)); // procura em segundo plano
  res.json({ ...out, searching: mapa.isRunning() });
});
app.post('/api/admin/mapa/corrigir', needAdmin, async (req, res) => {
  const key = require('./src/mapa').placeKey(req.body.name), query = String(req.body.query || '').trim().slice(0, 200);
  if (!key || !query) return res.status(400).json({ error: 'Escreva o lugar de um jeito mais completo (ex.: Catuji, Minas Gerais, Brasil).' });
  try { const pos = await mapa.fix(key, query); res.json({ ok: true, found: !!pos }); }
  catch { res.status(502).json({ error: 'O mapa não respondeu agora. Tente de novo daqui a pouco.' }); }
});

// ---------- livro para imprimir, com QR de voz ----------
// O administrador abre /livro, confere e salva em PDF pelo navegador (Imprimir > Salvar como PDF).
// Cada conversa gravada guardada numa ficha ganha um QR: quem aponta o celular ouve a voz original,
// por um endereço com código secreto (/ouvir/CÓDIGO), sem precisar de conta.
const listenToken = (fileId, uid) => {
  const t = db.prepare('SELECT token FROM listen_tokens WHERE file_id=?').get(fileId); if (t) return t.token;
  const token = crypto.randomBytes(12).toString('base64url');
  db.prepare('INSERT INTO listen_tokens(token,file_id,created_by,created_at) VALUES(?,?,?,?)').run(token, fileId, uid, now());
  return token;
};
app.get('/livro', async (req, res) => {
  if (!req.user || req.user.role !== 'admin') return res.redirect(302, BASE + '/entrar');
  const html = await require('./src/livro').render({
    db, familyName: familyName(), brand: BRAND, base: BASE, siteUrl: baseUrl(req), personOut, isDeceased, isMinor, effectiveParents,
    tokenFor: fid => listenToken(fid, req.user.id)
  });
  res.set('Cache-Control', 'no-store').type('html').send(html);
});
const listenFile = t => { const r = db.prepare('SELECT f.* FROM listen_tokens l JOIN files f ON f.id=l.file_id WHERE l.token=?').get(String(t)); return r && /^audio\//.test(r.mime) ? r : null; };
app.get('/ouvir/:token', (req, res) => {
  const f = listenFile(req.params.token);
  if (!f) return res.status(404).type('html').send('<!DOCTYPE html><meta charset="utf-8"><p>Esta gravação não está mais disponível.</p>');
  const p = db.prepare('SELECT name FROM people WHERE id=?').get(f.person_id);
  res.set('Cache-Control', 'no-store').type('html').send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(BRAND.name)} · Ouvir</title><script src="/theme.js"></script><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/livro.css"></head>
<body class="ouvirpg"><main class="ouvirbox"><img src="/brand/logo.png" alt="" class="brandlogo"><h1>${escHtml(p ? p.name : 'Conversa gravada')}</h1><p>${escHtml(f.caption || 'Conversa gravada')}</p><audio controls preload="metadata" src="${BASE}/ouvir/${encodeURIComponent(req.params.token)}/audio"></audio><p class="note">${escHtml(familyName())} · ${escHtml(BRAND.name)}</p></main></body></html>`);
});
app.get('/ouvir/:token/audio', (req, res) => {
  const f = listenFile(req.params.token); if (!f) return res.status(404).end();
  res.set('Content-Type', f.mime).set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(UPLOAD_DIR, path.basename(f.stored_name)));
});

// ---------- administração ----------
app.get('/api/admin', needAdmin, (req, res) => {
  const users = db.prepare('SELECT id,name,email,role,active,person_id personId,person_ok personOk,created_at createdAt FROM users ORDER BY created_at').all();
  const invites = db.prepare('SELECT token,role,label,created_at createdAt,expires,used_by usedBy,person_id personId FROM invites ORDER BY created_at DESC LIMIT 100').all();
  const idents = db.prepare("SELECT a.action,a.target,a.detail,a.at,u.name FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.action IN ('se identificou na árvore','desfez a identificação na árvore') AND a.at>=? ORDER BY a.id DESC LIMIT 30").all(new Date(Date.now() - 30 * 864e5).toISOString())
    .map(x => { let d = {}; try { d = JSON.parse(x.detail || '{}'); } catch {} return { action: x.action, personId: x.target, at: x.at, name: x.name || 'conta removida', undone: d.desfeitas || 0 }; });
  res.json({ users, invites, idents });
});
app.post('/api/admin/invites', needAdmin, (req, res) => {
  const role = ['member', 'viewer', 'admin'].includes(req.body.role) ? req.body.role : 'member';
  const who = inviteePerson(req.body.personId); if (who.error) return res.status(400).json({ error: who.error });
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare('INSERT INTO invites(token,role,label,created_by,created_at,expires,person_id) VALUES(?,?,?,?,?,?,?)')
    .run(token, role, String(req.body.label || who.name || '').slice(0, 100), req.user.id, now(), Date.now() + 30 * 864e5, who.pid);
  res.json({ token });
});
app.delete('/api/admin/invites/:token', needAdmin, (req, res) => {
  db.prepare('DELETE FROM invites WHERE token=? AND used_by IS NULL').run(req.params.token);
  res.json({ ok: true });
});
app.put('/api/admin/users/:id', needAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (typeof req.body.personId === 'string') {
    if (req.body.personId && !exists(req.body.personId)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
    db.prepare("UPDATE users SET soma_ficha=CASE WHEN person_id=? THEN soma_ficha ELSE '' END, person_id=?, person_ok=? WHERE id=?").run(req.body.personId, req.body.personId, req.body.personId ? 1 : 0, id);
    if (req.body.personId) db.prepare("INSERT INTO activity(user_id,action,target,detail,at) VALUES(?,'ligado à ficha',?,?,?)").run(id, req.body.personId, JSON.stringify({ por: 'administrador', admin: req.user.id }), now());
    if (req.body.role === undefined && req.body.active === undefined) return res.json({ ok: true });
  }
  if (id === req.user.id) return res.status(400).json({ error: 'Você não pode mudar a sua própria conta aqui.' });
  if (req.body.role && ['member', 'viewer', 'admin'].includes(req.body.role)) db.prepare('UPDATE users SET role=? WHERE id=?').run(req.body.role, id);
  if (typeof req.body.active === 'boolean') {
    db.prepare('UPDATE users SET active=? WHERE id=?').run(req.body.active ? 1 : 0, id);
    if (!req.body.active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  }
  res.json({ ok: true });
});

// Eliminar conta: a pessoa perde o acesso e a conta some da lista. Tudo o que ela acrescentou fica,
// com o nome dela e a marca "(conta removida)". O e-mail fica livre para um novo convite.
app.delete('/api/admin/users/:id', needAdmin, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.params.id));
  if (!u) return res.status(404).json({ error: 'Conta não encontrada.' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'Você não pode eliminar a sua própria conta.' });
  if (u.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1").get().n <= 1) return res.status(400).json({ error: 'É o único administrador.' });
  db.transaction(() => {
    db.prepare('INSERT OR REPLACE INTO removed_users(id,name,email,removed_at) VALUES(?,?,?,?)').run(u.id, u.name, u.email, now());
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    db.prepare('DELETE FROM resets WHERE user_id=?').run(u.id);
    db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  })();
  log(req, 'eliminou conta', 'usuário ' + u.id, { nome: u.name, email: u.email });
  res.json({ ok: true });
});
app.post('/api/admin/users/:id/reset', needAdmin, (req, res) => {
  const u = db.prepare('SELECT id FROM users WHERE id=?').get(Number(req.params.id));
  if (!u) return res.status(404).json({ error: 'Conta não encontrada.' });
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare('DELETE FROM resets WHERE user_id=?').run(u.id);
  db.prepare('INSERT INTO resets(token,user_id,expires) VALUES(?,?,?)').run(token, u.id, Date.now() + 3 * 864e5);
  log(req, 'criou link de nova senha', 'usuário ' + u.id);
  res.json({ token });
});
app.get('/api/admin/access-requests', needAdmin, (req, res) => {
  const rows = db.prepare(`SELECT r.id,r.name,r.email,r.relation,r.message,r.status,r.created_at createdAt,r.decided_at decidedAt,r.invite_token inviteToken,u.name decidedBy
    FROM access_requests r LEFT JOIN users u ON u.id=r.decided_by ORDER BY (r.status='pending') DESC, r.id DESC LIMIT 200`).all();
  res.json({ requests: rows });
});
app.post('/api/admin/access-requests/:id/approve', needAdmin, (req, res) => {
  const r = db.prepare('SELECT * FROM access_requests WHERE id=?').get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Pedido não encontrado.' });
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(r.email)) return res.status(400).json({ error: 'Já existe uma conta com esse e-mail.' });
  const role = ['member', 'viewer'].includes(req.body.role) ? req.body.role : 'member';
  const who = inviteePerson(req.body.personId); if (who.error) return res.status(400).json({ error: who.error });
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare('INSERT INTO invites(token,role,label,email,created_by,created_at,expires,person_id) VALUES(?,?,?,?,?,?,?,?)')
    .run(token, role, `${r.name} (${r.relation})`.slice(0, 100), r.email, req.user.id, now(), Date.now() + 30 * 864e5, who.pid);
  db.prepare("UPDATE access_requests SET status='approved', decided_by=?, decided_at=?, invite_token=? WHERE id=?").run(req.user.id, now(), token, r.id);
  log(req, 'aprovou pedido de acesso', r.email, { name: r.name, relation: r.relation, role });
  const family = BRAND.name;
  mail.send(r.email, `Seu acesso ao ${family} foi aprovado`,
    `Olá, ${r.name}!\n\nSeu pedido para participar do ${family}, a árvore da família, foi aprovado.\n\n${who.name ? `Você já está na árvore como ${who.name}. ` : ''}Toque no link abaixo para criar a sua senha. Ele confirma o seu e-mail e vale 30 dias:\n${baseUrl(req)}/convite/${token}\n\nDepois, é só entrar em ${baseUrl(req)} com o e-mail ${r.email} e a sua senha.\n\nSe você não pediu este acesso, ignore este e-mail.`)
    .then(mailed => res.json({ token, email: r.email, name: r.name, mailed }));
});
app.post('/api/admin/access-requests/:id/reject', needAdmin, (req, res) => {
  const r = db.prepare('SELECT * FROM access_requests WHERE id=?').get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Pedido não encontrado.' });
  db.prepare("UPDATE access_requests SET status='rejected', decided_by=?, decided_at=? WHERE id=?").run(req.user.id, now(), r.id);
  log(req, 'recusou pedido de acesso', r.email, { name: r.name });
  res.json({ ok: true });
});
// Cancelar: um pedido aguardando ou um convite aprovado que ainda não foi usado (o link do e-mail deixa de funcionar).
app.post('/api/admin/access-requests/:id/cancel', needAdmin, (req, res) => {
  const r = db.prepare('SELECT * FROM access_requests WHERE id=?').get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Pedido não encontrado.' });
  if (!['pending', 'approved'].includes(r.status)) return res.status(400).json({ error: 'Este pedido já não pode ser cancelado.' });
  if (r.invite_token) db.prepare('DELETE FROM invites WHERE token=? AND used_by IS NULL').run(r.invite_token);
  db.prepare("UPDATE access_requests SET status='cancelled', decided_by=?, decided_at=? WHERE id=?").run(req.user.id, now(), r.id);
  log(req, 'cancelou pedido de acesso', r.email, { name: r.name, antes: r.status });
  res.json({ ok: true });
});
// Tirar da lista um pedido já resolvido (o histórico guarda o registro).
app.delete('/api/admin/access-requests/:id', needAdmin, (req, res) => {
  const r = db.prepare('SELECT * FROM access_requests WHERE id=?').get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Pedido não encontrado.' });
  if (['pending', 'approved'].includes(r.status)) return res.status(400).json({ error: 'Cancele ou recuse o pedido antes de apagar.' });
  db.prepare('DELETE FROM access_requests WHERE id=?').run(r.id);
  log(req, 'apagou pedido de acesso da lista', r.email, { name: r.name, status: r.status });
  res.json({ ok: true });
});
app.get('/api/admin/family-link', needAdmin, (req, res) => res.json({ token: getSetting('family_link') || null }));
app.post('/api/admin/family-link', needAdmin, (req, res) => {
  const token = crypto.randomBytes(24).toString('base64url');
  setSetting('family_link', token);
  log(req, 'criou novo link da família', '');
  res.json({ token });
});
app.delete('/api/admin/family-link', needAdmin, (req, res) => {
  setSetting('family_link', '');
  log(req, 'desligou o link da família', '');
  res.json({ ok: true });
});
app.get('/api/admin/activity', needAdmin, (req, res) => {
  const rows = db.prepare('SELECT a.id,a.action,a.target,a.detail,a.at,u.name FROM activity a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300').all();
  res.json({ activity: rows });
});

app.get('/api/export.json', needAdmin, (req, res) => {
  const people = db.prepare('SELECT * FROM people').all().map(p => { const o = personOut(p); delete o.createdBy; return o; });
  const users = Object.fromEntries(db.prepare('SELECT id,name FROM users').all().map(u => [u.id, u.name]));
  const notes = db.prepare('SELECT person_id personId,kind,text,created_by,created_at at FROM notes').all().map(n => ({ personId: n.personId, kind: n.kind, text: n.text, by: users[n.created_by] || '', at: n.at }));
  const media = db.prepare('SELECT person_id personId,url,title,created_by,created_at at FROM media_links').all().map(m => ({ personId: m.personId, url: m.url, title: m.title, by: users[m.created_by] || '', at: m.at }));
  const links = db.prepare('SELECT child_id child,parent_id parent,role FROM links').all();
  res.set('Content-Disposition', `attachment; filename="arvore-familia-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ format: 'arvore-familia-v1', exportedAt: now(), people, notes, links, media });
});
app.get('/api/export.ged', needAdmin, (req, res) => {
  const people = db.prepare('SELECT * FROM people').all().map(personOut);
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="arvore-familia-${new Date().toISOString().slice(0, 10)}.ged"`);
  res.send(toGedcom(people, process.env.FAMILY_NAME || 'Arvore da Familia'));
});

app.post('/api/admin/import', needAdmin, (req, res) => {
  const data = req.body;
  if (!data || !Array.isArray(data.people)) return res.status(400).json({ error: 'Arquivo inválido.' });
  let added = 0, updated = 0;
  const tx = db.transaction(() => {
    for (const raw of data.people) {
      if (!raw || typeof raw.id !== 'string' || !raw.name) continue;
      const id = raw.id.slice(0, 80), d = clean(raw), t = now();
      const cur = db.prepare('SELECT id FROM people WHERE id=?').get(id);
      const cols = Object.keys(d);
      if (cur) { db.prepare(`UPDATE people SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`).run(...cols.map(c => d[c]), t, id); updated++; }
      else { db.prepare(`INSERT INTO people(id,${cols.join(',')},created_by,created_at,updated_at) VALUES(?,${cols.map(() => '?').join(',')},NULL,?,?)`).run(id, ...cols.map(c => d[c]), t, t); added++; }
    }
    for (const n of data.notes || []) {
      if (!n || !n.personId || !n.text) continue;
      const text = (n.by ? `${String(n.text)} (por ${String(n.by)})` : String(n.text)).slice(0, 5000);
      if (!db.prepare('SELECT 1 FROM notes WHERE person_id=? AND text=?').get(n.personId, text))
        db.prepare('INSERT INTO notes(person_id,kind,text,created_by,created_at) VALUES(?,?,?,NULL,?)').run(n.personId, n.kind === 'memory' ? 'memory' : 'info', text, n.at || now());
    }
    for (const m of data.media || []) {
      const url = m && cleanUrl(m.url);
      if (url && m.personId && !db.prepare('SELECT 1 FROM media_links WHERE person_id=? AND url=?').get(m.personId, url))
        db.prepare('INSERT INTO media_links(person_id,url,title,created_by,created_at) VALUES(?,?,?,NULL,?)').run(m.personId, url, String(m.title || '').slice(0, 200), m.at || now());
    }
    for (const l of data.links || []) {
      if (l && l.child && l.parent && ['father', 'mother'].includes(l.role))
        db.prepare('INSERT INTO links(child_id,parent_id,role,created_by,created_at) VALUES(?,?,?,NULL,?)').run(l.child, l.parent, l.role, now());
    }
  });
  tx();
  alignSiblings(req);
  res.json({ added, updated });
});

// Lote dos relatórios de entrevista (tabela colada ou CSV). Sem "apply" só mostra o que faria.
app.post('/api/admin/import-lote', needAdmin, (req, res) => {
  const text = String((req.body && req.body.text) || '');
  if (!text.trim()) return res.status(400).json({ error: 'Cole a tabela do lote ou escolha um arquivo.' });
  if (text.length > 200000) return res.status(400).json({ error: 'Lote grande demais.' });
  const apply = !!req.body.apply;
  const r = runLote(db, text, { apply, userId: req.user.id, newId, now });
  if (r.error) return res.status(400).json({ error: r.error });
  if (apply) { log(req, 'importou lote', null, { linhas: r.rows.length, ok: r.ok, erros: r.erros }); r.aligned = alignSiblings(req).length; }
  res.json(r);
});

// ---------- relatos (pasta com ficha.md, relato.md, lote.csv e material/) ----------
const RELATO_DIR = path.join(UPLOAD_DIR, 'relatos');
const INBOX_DIR = path.resolve(process.env.RELATOS_INBOX || path.join(DATA_DIR, 'relatos-entrada'));
fs.mkdirSync(RELATO_DIR, { recursive: true });
fs.mkdirSync(INBOX_DIR, { recursive: true });
const staging = new Map(); // token -> { staged, at, inbox }
const stage = (staged, inbox) => {
  for (const [k, v] of staging) if (Date.now() - v.at > 3600e3) staging.delete(k);
  const token = crypto.randomBytes(16).toString('hex'); staging.set(token, { staged, at: Date.now(), inbox, user: null }); return token;
};
// Assinatura barata de uma pasta da entrada: nomes, tamanhos e datas dos arquivos.
function folderSig(dir) {
  const parts = [];
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name.startsWith('.')) continue; const p = path.join(d, e.name), r = rel + '/' + e.name; if (e.isDirectory()) walk(p, r); else { const st = fs.statSync(p); parts.push(r + ':' + st.size + ':' + Math.floor(st.mtimeMs)); } } };
  walk(dir, ''); return crypto.createHash('sha1').update(parts.sort().join('|')).digest('hex');
}
function inboxState() {
  try {
    return relatos.listInbox(INBOX_DIR).map(dir => {
      const rel = path.relative(INBOX_DIR, dir).split(path.sep).join('/'), sig = folderSig(dir), seen = getSetting('inbox:' + rel);
      return { folder: rel, state: !seen ? 'novo' : seen === sig ? 'importado' : 'mudou', sig };
    });
  } catch (e) { console.error('Entrada de relatos:', e.message); return []; }
}
function saveRelatoFile(f) {
  const stored = crypto.randomBytes(16).toString('hex') + path.extname(f.name).toLowerCase().replace(/[^.a-z0-9]/g, '');
  fs.writeFileSync(path.join(RELATO_DIR, stored), f.data);
  return stored;
}
const relatoOpts = (req, extra) => ({ userId: req.user.id, newId, now, saveFile: saveRelatoFile, ...extra });
const relatoUpload = multer({ storage: multer.memoryStorage(), preservePath: true, limits: { fileSize: 100 * 1024 * 1024, files: 200 } });

app.post('/api/admin/relatos/upload', needAdmin, (req, res) => {
  relatoUpload.array('files', 200)(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo grande demais (máx. 100 MB cada).' : 'Não foi possível enviar a pasta.' });
    try {
      const files = (req.files || []).map(f => ({ name: Buffer.from(f.originalname, 'latin1').toString('utf8'), data: f.buffer }));
      if (!files.length) return res.status(400).json({ error: 'Escolha a pasta do relato ou o .zip.' });
      const staged = relatos.readFolder(files);
      const token = stage(staged, null);
      res.json({ token, ...relatos.runRelato(db, staged, relatoOpts(req)) });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
});
// Quem pode adicionar (membro) envia o texto que a IA preparou. Nada entra na árvore sozinho:
// o relato vai para a entrada do administrador, que confere a prévia e aplica.
app.post('/api/relatos/enviar', needWriter, (req, res) => {
  relatoUpload.array('files', 1)(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo grande demais.' : 'Envie um arquivo só: o arquivo de texto que a IA preparou.' });
    try {
      const files = (req.files || []).map(f => ({ name: path.basename(Buffer.from(f.originalname, 'latin1').toString('utf8')), data: f.buffer }));
      if (!files.length) return res.status(400).json({ error: 'Escolha o arquivo da IA ou cole o texto.' });
      const st = relatos.readFolder(files);
      const parent = path.join(INBOX_DIR, 'enviados-pelo-site');
      let name = `${st.meta.id}_${slug(req.user.name || 'membro')}`.slice(0, 100), dir = path.join(parent, name);
      for (let i = 2; fs.existsSync(dir); i++) dir = path.join(parent, `${name}-${i}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'lote.csv'), st.lote);
      if (st.ficha) fs.writeFileSync(path.join(dir, 'ficha.md'), st.ficha);
      if (st.relato) fs.writeFileSync(path.join(dir, 'relato.md'), st.relato);
      fs.writeFileSync(path.join(dir, '.enviado-por.txt'), `${req.user.name} <${req.user.email}> ${now()}\n`);
      notifyAdmins(req, 'Relato enviado', `${req.user.name} enviou uma conversa de família${st.meta.fonte ? ' (' + st.meta.fonte + ')' : ''}. Confira em Administrar > Relatos de entrevista.`);
      log(req, 'enviou relato', st.meta.id, {});
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
});
// ---------- conversas gravadas (áudio) ----------
// Para quem não lê nem escreve: a pessoa grava a conversa falando, no próprio celular.
// O áudio vai para o administrador, que ouve, passa para a IA e coloca na árvore pelo caminho de sempre.
// Nada entra na árvore sozinho. O administrador também pode guardar o áudio na ficha de uma pessoa.
const AUDIO_DIR = path.join(UPLOAD_DIR, 'audios'); // dentro de uploads: entra no backup diário
fs.mkdirSync(AUDIO_DIR, { recursive: true });
const AUDIO_EXT = { 'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/aac': '.aac', 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav' };
const audioMime = m => String(m || '').split(';')[0].trim().toLowerCase();
// Confere pelos primeiros bytes que é mesmo um áudio (e não uma página ou um programa com nome de áudio).
function audioKind(buf) {
  const h = buf.subarray(0, 12);
  if (h.length < 4) return '';
  if (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) return 'audio/webm';
  if (h.toString('latin1', 0, 4) === 'OggS') return 'audio/ogg';
  if (h.toString('latin1', 4, 8) === 'ftyp') return 'audio/mp4';
  if (h.toString('latin1', 0, 4) === 'RIFF' && h.toString('latin1', 8, 12) === 'WAVE') return 'audio/wav';
  if (h.toString('latin1', 0, 3) === 'ID3' || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0)) return (h[1] & 0x06) === 0 ? 'audio/aac' : 'audio/mpeg';
  return '';
}
const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });
app.post('/api/audios', needWriter, (req, res) => {
  audioUpload.single('audio')(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `A gravação passou de ${MAX_UPLOAD_MB} MB. Grave em partes menores.` : 'Não foi possível enviar a gravação.' });
    const f = req.file;
    if (!f || !f.size) return res.status(400).json({ error: 'A gravação ficou vazia. Toque em Gravar e fale de novo.' });
    const kind = audioKind(f.buffer);
    if (!kind) return res.status(400).json({ error: 'Este arquivo não parece ser um áudio.' });
    const personId = String(req.body.personId || '').trim();
    if (personId && !exists(personId)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
    const note = String(req.body.note || '').trim().slice(0, 500), seconds = Math.max(0, Math.min(36000, Math.round(Number(req.body.seconds) || 0)));
    const mime = AUDIO_EXT[audioMime(f.mimetype)] ? audioMime(f.mimetype) : kind;
    const stored = crypto.randomBytes(16).toString('hex') + (AUDIO_EXT[mime] || '.audio');
    fs.writeFileSync(path.join(AUDIO_DIR, stored), f.buffer);
    const id = db.prepare('INSERT INTO audios(stored,mime,size,seconds,person_id,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)').run(stored, mime, f.size, seconds, personId, note, req.user.id, now()).lastInsertRowid;
    const nm = personId && (db.prepare('SELECT name FROM people WHERE id=?').get(personId) || {}).name;
    notifyAdmins(req, 'Conversa gravada', `${req.user.name} gravou uma conversa${nm ? ' sobre ' + nm : ''}${seconds ? ' (' + Math.max(1, Math.round(seconds / 60)) + ' min)' : ''}. Ouça em Administrar > Relatos de entrevista.`, personId || null);
    log(req, 'gravou conversa', personId || null, { audio: id, seconds });
    res.json({ ok: true, id });
  });
});
app.get('/api/admin/audios', needAdmin, (req, res) => {
  res.json({ audios: db.prepare(`SELECT a.id,a.mime,a.size,a.seconds,a.person_id personId,a.note,a.created_at createdAt,a.done,a.file_id fileId,COALESCE(u.name,r.name,'(conta removida)') byName
    FROM audios a LEFT JOIN users u ON u.id=a.created_by LEFT JOIN removed_users r ON r.id=a.created_by ORDER BY a.done, a.id DESC LIMIT 300`).all() });
});
app.get('/api/admin/audios/:id', needAdmin, (req, res) => {
  const a = db.prepare('SELECT * FROM audios WHERE id=?').get(Number(req.params.id));
  if (!a) return res.status(404).end();
  res.set('Content-Type', a.mime);
  res.set('Content-Security-Policy', "default-src 'none'; media-src 'self'; frame-ancestors 'self'; sandbox");
  res.set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="conversa-${a.id}${AUDIO_EXT[a.mime] || ''}"`);
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(AUDIO_DIR, path.basename(a.stored)));
});
// Marcar como "já passei para a árvore" (ou voltar para a lista de novas). Nada é apagado.
app.put('/api/admin/audios/:id', needAdmin, (req, res) => {
  const r = db.prepare('UPDATE audios SET done=? WHERE id=?').run(req.body.done ? 1 : 0, Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'Gravação não encontrada.' });
  res.json({ ok: true });
});
// Guardar o áudio na ficha de uma pessoa: a família ouve na ficha, como as fotos (pessoa viva: só quem tem convite).
app.post('/api/admin/audios/:id/ficha', needAdmin, (req, res) => {
  const a = db.prepare('SELECT * FROM audios WHERE id=?').get(Number(req.params.id));
  if (!a) return res.status(404).json({ error: 'Gravação não encontrada.' });
  const personId = String(req.body.personId || a.person_id || '');
  if (!exists(personId)) return res.status(400).json({ error: 'Escolha de quem é a ficha.' });
  const stored = crypto.randomBytes(16).toString('hex') + (AUDIO_EXT[a.mime] || '.audio');
  fs.copyFileSync(path.join(AUDIO_DIR, path.basename(a.stored)), path.join(UPLOAD_DIR, stored));
  const fid = crypto.randomBytes(8).toString('hex'), by = db.prepare('SELECT name FROM users WHERE id=?').get(a.created_by);
  const caption = String(req.body.caption || a.note || ('Conversa gravada' + (by ? ' por ' + by.name : ''))).trim().slice(0, 500);
  db.prepare('INSERT INTO files(id,person_id,stored_name,original_name,mime,size,caption,created_by,created_at,doc,profile) VALUES(?,?,?,?,?,?,?,?,?,0,0)')
    .run(fid, personId, stored, `conversa-${a.id}${AUDIO_EXT[a.mime] || ''}`, a.mime, a.size, caption, a.created_by || req.user.id, now());
  db.prepare('UPDATE audios SET file_id=? WHERE id=?').run(fid, a.id);
  log(req, 'guardou áudio na ficha', personId, { audio: a.id, file: fid });
  res.json({ ok: true, fileId: fid });
});
app.get('/api/admin/relatos', needAdmin, (req, res) => {
  res.json({
    relatos: db.prepare('SELECT id,fonte,data,imported_at importedAt,applied,skipped FROM relatos ORDER BY imported_at DESC').all(),
    inbox: inboxState().map(({ folder, state }) => ({ folder, state }))
  });
});
app.post('/api/admin/relatos/inbox', needAdmin, (req, res) => {
  const item = inboxState().find(x => x.folder === String(req.body.folder || ''));
  if (!item) return res.status(404).json({ error: 'Pasta não encontrada na entrada.' });
  try {
    const staged = relatos.readInboxFolder(path.join(INBOX_DIR, item.folder));
    const token = stage(staged, item);
    res.json({ token, ...relatos.runRelato(db, staged, relatoOpts(req)) });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/admin/relatos/run', needAdmin, (req, res) => {
  const st = staging.get(String(req.body.token || ''));
  if (!st) return res.status(400).json({ error: 'A prévia expirou. Abra o relato de novo.' });
  const decisions = {};
  for (const [k, v] of Object.entries(req.body.decisions || {})) if (typeof v === 'string' && /^(new|skip|keep|id:.+)$/.test(v)) decisions[String(k).slice(0, 300)] = v;
  try {
    const r = relatos.runRelato(db, st.staged, relatoOpts(req, { decisions, apply: !!req.body.apply }));
    if (req.body.apply) {
      if (st.inbox) setSetting('inbox:' + st.inbox.folder, st.inbox.sig);
      staging.delete(String(req.body.token));
      log(req, 'importou relato', st.staged.meta.id, { linhas: r.rows.length, aplicadas: r.rows.filter(x => x.ok).length });
      r.aligned = alignSiblings(req).length;
    }
    res.json(r);
  } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro ao importar o relato.' }); if (!e.status) console.error(e); }
});
// Marcar uma pasta da entrada como vista sem importar (ex.: relato antigo já lançado à mão).
app.post('/api/admin/relatos/inbox/ignore', needAdmin, (req, res) => {
  const item = inboxState().find(x => x.folder === String(req.body.folder || ''));
  if (!item) return res.status(404).json({ error: 'Pasta não encontrada.' });
  setSetting('inbox:' + item.folder, item.sig); res.json({ ok: true });
});
// Na ficha da pessoa: ocultar, mostrar de novo ou apagar a ligação com um relato (só o administrador).
// Apagar tira a citação da ficha e não volta ao reimportar; o relato e os dados que ele trouxe continuam.
app.post('/api/admin/relato-people', needAdmin, (req, res) => {
  const relatoId = String(req.body.relatoId || ''), personId = String(req.body.personId || ''), action = String(req.body.action || '');
  const val = { hide: 1, show: 0, remove: 2 }[action];
  if (val === undefined) return res.status(400).json({ error: 'Ação inválida.' });
  const r = db.prepare('UPDATE relato_people SET hidden=? WHERE relato_id=? AND person_id=?').run(val, relatoId, personId);
  if (!r.changes) return res.status(404).json({ error: 'Esta pessoa não está ligada a esse relato.' });
  log(req, { hide: 'ocultou relato na ficha', show: 'mostrou relato na ficha', remove: 'apagou relato da ficha' }[action], personId, { relatoId });
  res.json({ ok: true });
});
app.get('/api/relatos/:id', needWriter, (req, res) => {
  const r = db.prepare('SELECT id,fonte,data,ficha,relato,imported_at importedAt,applied,skipped FROM relatos WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Relato não encontrado.' });
  // material do relato (fotos de certidões, CTPS...): só o administrador
  r.files = req.user.role === 'admin' ? db.prepare('SELECT id,name,mime,size FROM relato_files WHERE relato_id=? ORDER BY name').all(r.id) : [];
  r.people = db.prepare('SELECT person_id FROM relato_people WHERE relato_id=? AND hidden<2').all(r.id).map(x => x.person_id);
  res.json(r);
});
app.get('/api/relatos/:id/files/:fid', needAdmin, (req, res) => {
  const f = db.prepare('SELECT * FROM relato_files WHERE id=? AND relato_id=?').get(Number(req.params.fid), req.params.id);
  if (!f) return res.status(404).end();
  res.set('Content-Type', f.mime || 'application/octet-stream');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; frame-ancestors 'self'; sandbox");
  res.set('Content-Disposition', `${/^(image|audio|video)\/|pdf/.test(f.mime) && !req.query.download ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(RELATO_DIR, path.basename(f.stored)));
});
// Pendências: alertas pulados e possíveis duplicados
app.get('/api/admin/pending', needAdmin, (req, res) => {
  res.json({ pending: db.prepare("SELECT id,kind,relato_id relatoId,title,data,created_at createdAt FROM pending WHERE status='open' AND kind NOT IN ('cross_link','cross_pairs') ORDER BY created_at DESC").all().map(p => ({ ...p, data: JSON.parse(p.data || '{}') })) });
});
app.post('/api/admin/pending/:id/close', needAdmin, (req, res) => {
  db.prepare("UPDATE pending SET status='closed' WHERE id=?").run(Number(req.params.id)); res.json({ ok: true });
});
// Ligações sugeridas a partir das notas ("Irmã do Clemente", "casada com tio Joaquim")
app.get('/api/admin/suggestions', needAdmin, (req, res) => res.json({ suggestions: sugestoes.suggest(db, effectiveParents) }));
app.post('/api/admin/suggestions/apply', needAdmin, (req, res) => {
  const keys = new Set([].concat(req.body.keys || req.body.key || []).map(String));
  const list = sugestoes.suggest(db, effectiveParents).filter(x => keys.has(x.key));
  if (!list.length) return res.status(404).json({ error: 'Sugestão não encontrada (talvez já tenha sido aplicada).' });
  const applied = [];
  db.transaction(() => {
    for (const sg of list) for (const c of sg.changes) {
      if (c.spouse) {
        const [a, b] = c.spouse.map(id => db.prepare('SELECT id,spouse_id FROM people WHERE id=?').get(id));
        if (a && b && !a.spouse_id && !b.spouse_id) { db.prepare('UPDATE people SET spouse_id=?, updated_at=? WHERE id=?').run(b.id, now(), a.id); db.prepare('UPDATE people SET spouse_id=?, updated_at=? WHERE id=?').run(a.id, now(), b.id); }
      } else {
        const cur = effectiveParents()[c.child] || {};
        if (!cur[c.role === 'father' ? 'f' : 'm']) db.prepare('INSERT INTO links(child_id,parent_id,role,created_by,created_at) VALUES(?,?,?,?,?)').run(c.child, c.parent, c.role, req.user.id, now());
      }
      applied.push(sg.describe);
    }
  })();
  log(req, 'ligou pessoas a partir das notas', null, { sugestoes: list.map(x => ({ nota: x.quote, mudancas: x.describe })) });
  const extra = alignSiblings(req).length;
  res.json({ ok: true, applied: list.length, aligned: extra });
});
app.post('/api/admin/suggestions/dismiss', needAdmin, (req, res) => { setSetting('nosug:' + String(req.body.key || '').slice(0, 40), '1'); res.json({ ok: true }); });
// ---------- pesquisa genealógica: pontas abertas (gente sem pai ou mãe) e fontes externas ----------
// Não busca nada sozinho: só acha quem falta pesquisar e monta o link certo em cada fonte.
app.get('/api/admin/pesquisa', needAdmin, (req, res) => {
  res.json({
    pontas: pesquisa.pontasAbertas(db, effectiveParents),
    fontes: pesquisa.FONTES.map(f => ({ key: f.key, label: f.label, descricao: f.descricao, dica: f.dica, distritos: f.distritos || null }))
  });
});
app.get('/api/admin/pesquisa/:id', needAdmin, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  const lead = db.prepare('SELECT * FROM research_leads WHERE person_id=?').get(p.id);
  res.json({
    person: { id: p.id, name: p.name, birth: p.birth, birthPlace: p.birth_place, death: p.death, deathPlace: p.death_place },
    status: lead ? lead.status : 'aberta', note: lead ? lead.note : '',
    checks: pesquisa.buildChecks(db, p)
  });
});
const LEAD_STATUS = new Set(['aberta', 'em_andamento', 'arquivada']);
app.post('/api/admin/pesquisa/:id/status', needAdmin, (req, res) => {
  const p = db.prepare('SELECT id FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  const status = String(req.body.status || 'aberta');
  if (!LEAD_STATUS.has(status)) return res.status(400).json({ error: 'Status inválido.' });
  const note = String(req.body.note || '').slice(0, 2000);
  db.prepare(`INSERT INTO research_leads(person_id,status,note,updated_by,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(person_id) DO UPDATE SET status=excluded.status, note=excluded.note, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .run(p.id, status, note, req.user.id, now());
  log(req, 'marcou pesquisa', p.id, { status, note });
  res.json({ ok: true });
});
const CHECK_STATUS = new Set(['pendente', 'buscando', 'encontrado', 'sem_resultado']);
app.post('/api/admin/pesquisa/:id/fonte/:source', needAdmin, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  const fonte = pesquisa.BY_KEY[req.params.source];
  if (!fonte) return res.status(404).json({ error: 'Fonte não encontrada.' });
  const status = String(req.body.status || 'pendente');
  if (!CHECK_STATUS.has(status)) return res.status(400).json({ error: 'Status inválido.' });
  const note = String(req.body.note || '').slice(0, 2000);
  // só endereço http(s): o link vira um botão "Abrir" na tela
  const url = /^https?:\/\//i.test(String(req.body.url || '')) ? String(req.body.url).slice(0, 2000) : '';
  const district = fonte.distritos && fonte.distritos.some(d => d.code === req.body.district) ? req.body.district : '';
  db.prepare(`INSERT INTO research_checks(person_id,source,status,note,url,district,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(person_id,source) DO UPDATE SET status=excluded.status, note=excluded.note, url=excluded.url, district=excluded.district, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .run(p.id, fonte.key, status, note, url, district, req.user.id, now());
  log(req, 'marcou fonte de pesquisa', p.id, { fonte: fonte.key, status });
  res.json({ ok: true, checks: pesquisa.buildChecks(db, p) });
});
// Juntar duas fichas da mesma pessoa (só o administrador, com confirmação).
// Fica a ficha "keep"; a outra é apagada depois de passar tudo para ela. Nada se perde:
// campos vazios são completados, valores diferentes viram nota, o nome da outra vira nome alternativo.
app.post('/api/admin/merge', needAdmin, async (req, res) => {
  const keep = db.prepare('SELECT * FROM people WHERE id=?').get(String(req.body.keep || ''));
  const gone = db.prepare('SELECT * FROM people WHERE id=?').get(String(req.body.remove || ''));
  if (!keep || !gone) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (keep.id === gone.id) return res.status(400).json({ error: 'Escolha duas pessoas diferentes.' });
  if ([keep.father_id, keep.mother_id].includes(gone.id) || [gone.father_id, gone.mother_id].includes(keep.id)) return res.status(400).json({ error: 'Uma é pai ou mãe da outra; não podem ser a mesma pessoa.' });
  const nm = id => { const q = id && db.prepare('SELECT name FROM people WHERE id=?').get(id); return q ? q.name : id; };
  const LBL = { name: 'nome', given: 'primeiro nome', nick: 'apelido', sex: 'sexo', birth: 'nascimento', birth_place: 'local de nascimento', death: 'falecimento', death_place: 'local de falecimento', father_id: 'pai', mother_id: 'mãe', spouse_id: 'cônjuge', relation: 'estado civil', marriage: 'casamento', marriage_place: 'local do casamento', descendants: 'descendentes', color: 'cor/raça', origin: 'origem/etnia' };
  const diffs = [], set = {};
  db.transaction(() => {
    for (const f of FIELDS) {
      let a = keep[f] || '', b = gone[f] || '';
      if (['father_id', 'mother_id', 'spouse_id'].includes(f) && b === keep.id) b = '';
      if (!b || a === b) continue;
      if (f === 'notes' || f === 'sources') { set[f] = a ? a + '\n' + b : b; continue; }
      // apelidos: o da outra ficha vira mais um apelido, sem repetir
      if (f === 'nicks' || (f === 'nick' && a)) { const cur = String(set.nicks ?? keep.nicks ?? '').split('\n').filter(Boolean); for (const x of b.split('\n')) if (x && norm(x) !== norm(keep.nick || '') && !cur.some(c => norm(c) === norm(x))) cur.push(x); set.nicks = cur.join('\n'); continue; }
      if (!a) set[f] = b; else diffs.push(`${LBL[f] || f}: "${['father_id', 'mother_id', 'spouse_id'].includes(f) ? nm(b) : b}"`);
    }
    // Solteiro(a) é o padrão de quem é cadastrado: se uma das fichas tem cônjuge, vale a relação dela.
    if ((set.relation ?? keep.relation) === 'solteiro' && (set.spouse_id ?? keep.spouse_id)) set.relation = [keep.relation, gone.relation].find(r => r && r !== 'solteiro') || '';
    if (!keep.photo_file_id && gone.photo_file_id) set.photo_file_id = gone.photo_file_id;
    // as duas tinham foto de perfil: fica a de "keep", e a outra vai para a galeria (senão ninguém mais a veria)
    else if (gone.photo_file_id) db.prepare('UPDATE files SET profile=0 WHERE id=? AND id<>?').run(gone.photo_file_id, keep.photo_file_id);
    const cols = Object.keys(set);
    if (cols.length) db.prepare(`UPDATE people SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`).run(...cols.map(c => set[c]), now(), keep.id);
    if (diffs.length) db.prepare('INSERT INTO notes(person_id,kind,text,created_by,created_at) VALUES(?,?,?,?,?)').run(keep.id, 'info', `Juntado com outra ficha ("${gone.name}"), que dizia: ${diffs.join('; ')}.`, req.user.id, now());
    // filhos, cônjuges e ligações passam para a ficha que fica
    for (const k of ['father_id', 'mother_id', 'spouse_id']) db.prepare(`UPDATE people SET ${k}=? WHERE ${k}=? AND id<>?`).run(keep.id, gone.id, keep.id);
    db.prepare('UPDATE people SET spouse_id=? WHERE id=? AND spouse_id=?').run('', keep.id, keep.id);
    db.prepare('UPDATE links SET child_id=? WHERE child_id=?').run(keep.id, gone.id);
    db.prepare('UPDATE links SET parent_id=? WHERE parent_id=?').run(keep.id, gone.id);
    db.prepare('DELETE FROM links WHERE child_id=parent_id').run();
    for (const t of ['notes', 'files', 'media_links', 'versions', 'photo_answers', 'cozinha']) db.prepare(`UPDATE ${t} SET person_id=? WHERE person_id=?`).run(keep.id, gone.id);
    db.prepare('INSERT OR IGNORE INTO relato_people(relato_id,person_id,hidden) SELECT relato_id,?,hidden FROM relato_people WHERE person_id=?').run(keep.id, gone.id);
    db.prepare('DELETE FROM relato_people WHERE person_id=?').run(gone.id);
    db.prepare('UPDATE person_aliases SET person_id=? WHERE person_id=?').run(keep.id, gone.id);
    // pesquisa genealógica: o que foi anotado na ficha apagada passa para a que fica (sem sobrescrever)
    db.prepare('INSERT OR IGNORE INTO research_leads(person_id,status,note,updated_by,updated_at) SELECT ?,status,note,updated_by,updated_at FROM research_leads WHERE person_id=?').run(keep.id, gone.id);
    db.prepare('INSERT OR IGNORE INTO research_checks(person_id,source,status,note,url,district,updated_by,updated_at) SELECT ?,source,status,note,url,district,updated_by,updated_at FROM research_checks WHERE person_id=?').run(keep.id, gone.id);
    db.prepare('DELETE FROM research_leads WHERE person_id=?').run(gone.id);
    db.prepare('DELETE FROM research_checks WHERE person_id=?').run(gone.id);
    const al = norm(gone.name); if (al && al !== norm(keep.name)) db.prepare('INSERT OR REPLACE INTO person_aliases(alias,person_id,created_at) VALUES(?,?,?)').run(al, keep.id, now());
    if (!db.prepare('SELECT 1 FROM users WHERE person_id=?').get(keep.id)) db.prepare("UPDATE users SET soma_ficha=CASE WHEN soma_ficha='' THEN '' ELSE ? END, soma_foto=CASE WHEN soma_foto='' THEN '' ELSE ? END, person_id=? WHERE person_id=?").run(keep.id, keep.id, keep.id, gone.id); else db.prepare("UPDATE users SET person_id='' WHERE person_id=?").run(gone.id);
    db.prepare('DELETE FROM not_duplicates WHERE a=? OR b=?').run(gone.id, gone.id);
    db.prepare('DELETE FROM people WHERE id=?').run(gone.id);
  })();
  log(req, 'juntou duas fichas da mesma pessoa', keep.id, { ficou: keep.name, apagada: gone });
  alignSiblings(req);
  await moverLigacoes([[gone.id, keep.id]]).then(r => { if (r.status !== 200) fusoesConferidas = false; }, () => { fusoesConferidas = false; });
  res.json({ ok: true, completed: Object.keys(set), conflicts: diffs });
});
app.get('/api/admin/duplicates', needAdmin, (req, res) => res.json({ pairs: relatos.scanDuplicates(db) }));
app.post('/api/admin/duplicates/not', needAdmin, (req, res) => {
  const a = String(req.body.a || ''), b = String(req.body.b || '');
  if (!exists(a) || !exists(b)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  const [x, y] = [a, b].sort();
  db.prepare('INSERT OR IGNORE INTO not_duplicates(a,b) VALUES(?,?)').run(x, y);
  log(req, 'marcou como pessoas diferentes', null, { a: x, b: y });
  res.json({ ok: true });
});

// ---------- ligação entre livros: rotas de cada livro ----------
// Pedidos antigos levavam a data e o lugar de nascimento também de pessoa viva: tira essa cópia de onde ficou guardada.
for (const [tab, cond] of [['pending', " WHERE kind='cross_link'"], ['cross_links', '']]) for (const r of db.prepare(`SELECT id,data FROM ${tab}${cond}`).all()) {
  let d; try { d = JSON.parse(r.data || '{}'); } catch { continue; }
  const f = d.fromPerson;
  if (!f || isDeceased(f) || !(f.birth || f.birthPlace)) continue;
  f.birth = ''; f.birthPlace = ''; db.prepare(`UPDATE ${tab} SET data=? WHERE id=?`).run(JSON.stringify(d), r.id);
}
// Foto pública de uma pessoa: sem precisar de conta, só se ela mesma (ou quem cuida da ficha)
// liberou. É o que permite a foto aparecer na ficha dela em outro livro, depois de confirmada a ligação.
app.get('/api/files/public/:personId', (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.personId);
  if (!p || !p.photo_public || !p.photo_file_id || !paraOutroLivro(p).photoUrl) return res.status(404).end();
  const f = db.prepare('SELECT * FROM files WHERE id=?').get(p.photo_file_id);
  if (!f) return res.status(404).end();
  res.set('Content-Type', f.mime);
  res.set('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(UPLOAD_DIR, path.basename(f.stored_name)));
});
// O que sai deste livro para outro (ligação entre livros). Regra dos termos (2.6): dados de pessoa viva
// ficam só no próprio livro. Do falecido vão nome, datas e lugares; do vivo, só o nome. A foto só vai
// se quem cuida da ficha liberou, e nunca de menor ou de quem pediu para ocultar os dados.
function paraOutroLivro(p) {
  const po = personOut(p), vivo = !isDeceased(po), fechado = isMinor(po) || (p.private && vivo);
  const foto = (p.photo_public && p.photo_file_id && !fechado) ? (BASE + '/api/files/public/' + encodeURIComponent(p.id)) : null;
  if (vivo) return { name: p.name, given: p.given || '', birth: '', birthPlace: '', death: '', deathPlace: '', living: true, photoUrl: foto };
  return { name: p.name, given: p.given || '', birth: p.birth || '', birthPlace: p.birth_place || '', death: p.death || '', deathPlace: p.death_place || '', photoUrl: foto };
}
// Pessoa viva: só ela mesma, pela própria conta neste livro, deixa somar as datas, os lugares e os apelidos dela nos
// livros ligados, e também a foto de perfil (soma_foto). Histórias e outras fotos de pessoa viva não vão. Ocultar os dados vale mais do que este sim.
const vivaDeixou = p => !p.private && !isMinor(personOut(p)) && !!db.prepare('SELECT 1 FROM users WHERE active=1 AND person_id=? AND soma_ficha=?').get(p.id, p.id);
const vivaFoto = p => vivaDeixou(p) && !!db.prepare('SELECT 1 FROM users WHERE active=1 AND person_id=? AND soma_foto=?').get(p.id, p.id);
app.put('/api/me/soma', needUser, (req, res) => {
  const pid = req.user.personId, on = req.body.on === true, foto = on && req.body.foto === true;
  if (!pid || !exists(pid)) return res.status(400).json({ error: 'Diga primeiro qual é a sua ficha, em "Esta pessoa sou eu".' });
  db.prepare('UPDATE users SET soma_ficha=?, soma_foto=? WHERE id=?').run(on ? pid : '', foto ? pid : '', req.user.id);
  log(req, on ? 'deixou somar a própria ficha nos livros ligados' : 'deixou de somar a própria ficha nos livros ligados', pid);
  res.json({ ok: true, on, foto });
});
const daViva = p => vivaDeixou(p) ? { birth: p.birth || '', birthPlace: p.birth_place || '', nick: p.nick || '', nicks: p.nicks || '', ...(vivaFoto(p) ? fotoPerfil(p) : {}) } : {};
// A foto de perfil, para a ficha do outro livro que não tem nenhuma (pedido do Leo, 22/12/2026). Nunca um documento.
function fotoPerfil(p) {
  const f = p.photo_file_id && db.prepare('SELECT id,mime FROM files WHERE id=? AND person_id=? AND doc=0').get(p.photo_file_id, p.id);
  return f && FOTO_LIGADA.test(f.mime) ? { foto: f.id } : {};
}
// O que o outro livro vê desta pessoa, pelo socket interno: só o básico, nunca documentos ou notas.
app.get('/api/_internal/person/:id/public-summary', needHubSecret, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Não encontrada.' });
  const viva = isDeceased(personOut(p)) ? {} : daViva(p);
  res.json({ ...paraOutroLivro(p), ...viva, ...fichaParaOutroLivro(p, req.query.ficha === '1'), ascendPublic: !!p.ascend_public });
});
// O que se soma na ficha da pessoa em comum, no outro livro. Só de quem já faleceu. Apelidos e sexo sempre;
// histórias, informações, lembranças e fotos só com "tudo" (os dois administradores ligaram). Nunca documentos,
// nem quem escreveu cada coisa (são nomes de pessoas vivas deste livro).
const falecido = p => !!p.morto || isDeceased(personOut(p));
// Na linhagem, antepassado sem data nenhuma também pode ser dado como falecido, pela conta das gerações: ninguém nasce menos
// de 15 anos depois do pai ou da mãe. "Teto" é o ano mais tarde em que ele pode ter nascido; até DEAD_BEFORE, já faleceu.
const PAI_ANTES = 15, anoEm = s => Number((String(s || '').match(/\d{4}/) || [])[0]) || 0;
const tetoNasc = (p, doFilho) => anoEm(p.birth) || Math.min(anoEm(p.death) || Infinity, doFilho - PAI_ANTES);
const tetoDaPessoa = p => tetoNasc(p, new Date().getFullYear() + PAI_ANTES);
const FOTO_LIGADA = /^image\/(jpeg|png|webp|gif)$/;
function fichaParaOutroLivro(p, tudo) {
  if (!falecido(p)) return {};
  const out = { nick: p.nick || '', nicks: p.nicks || '', sex: p.sex || '' };
  if (!tudo) return out;
  const ns = db.prepare('SELECT kind,text FROM notes WHERE person_id=? ORDER BY created_at').all(p.id);
  return { ...out, ...fotoPerfil(p), soma: {
    notes: p.notes || '', memories: ns.filter(n => n.kind === 'memory').map(n => n.text), info: ns.filter(n => n.kind !== 'memory').map(n => n.text),
    photos: db.prepare('SELECT id,mime,caption FROM files WHERE person_id=? AND doc=0 ORDER BY created_at').all(p.id).filter(f => FOTO_LIGADA.test(f.mime)).map(f => ({ id: f.id, caption: f.caption || '' }))
  } };
}
// Foto da pessoa em comum para o outro livro: cópia sem os dados escondidos da foto (lugar, aparelho).
app.get('/api/_internal/person/:id/photo/:file', needHubSecret, (req, res) => fotoLigada(req, res, db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id)));
async function fotoLigada(req, res, p) {
  const f = p && db.prepare('SELECT * FROM files WHERE id=? AND person_id=? AND doc=0').get(req.params.file, p.id);
  // Falecido: com as histórias e fotos ligadas nos dois lados. Vivo: só a foto de perfil, e só se ele mesmo deixou.
  const pode = p && (falecido(p) ? req.query.ficha === '1' : vivaFoto(p) && req.params.file === p.photo_file_id);
  if (!pode || !f || !sharp || !FOTO_LIGADA.test(f.mime)) return res.status(404).end();
  try {
    const lado = req.query.mini ? 480 : 1600;
    res.type('image/jpeg').send(await sharp(path.join(UPLOAD_DIR, path.basename(f.stored_name))).rotate().resize(lado, lado, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer());
  } catch { res.status(404).end(); }
}
// Um antepassado da linhagem, pelo caminho a partir da pessoa em comum ("f" pai, "m" mãe: "fm" é a mãe do pai). O código da
// ficha nunca sai daqui. Falecido: tudo o que o livro sabe, menos documentos (Leo, 22/12/2026), conforme o que os dois
// administradores abriram (datas, histórias). Vivo: o nome, e o resto só se ele mesmo autorizou.
function peloCaminho(id, caminho) {
  if (!/^[fm]{1,32}$/.test(caminho)) return null;
  const ep = effectiveParents(), ler = x => db.prepare('SELECT * FROM people WHERE id=?').get(x);
  let p = ler(id), teto = p && tetoDaPessoa(p);
  for (const c of caminho) { p = p && ler((ep[p.id] || {})[c]); if (!p) return null; teto = tetoNasc(p, teto); }
  if (teto <= DEAD_BEFORE) p.morto = true;
  return isMinor(personOut(p)) ? null : p;
}
app.get('/api/_internal/person/:id/antepassado/:caminho', needHubSecret, (req, res) => {
  const p = peloCaminho(req.params.id, req.params.caminho); if (!p) return res.status(404).json({ error: 'Esta pessoa não está mais no outro livro.' });
  if (!falecido(p)) return res.json({ living: true, name: p.private ? '' : p.name, ...daViva(p) });
  const datas = req.query.datas === '1', tudo = req.query.ficha === '1', outro = p.spouse_id && db.prepare('SELECT * FROM people WHERE id=?').get(p.spouse_id);
  const casamento = datas && (!outro || isDeceased(personOut(outro))) ? { marriage: p.marriage || '', marriagePlace: p.marriage_place || '' } : {}; // com cônjuge vivo, a data é dele também
  res.json({ name: p.name, ...(datas ? { birth: p.birth || '', birthPlace: p.birth_place || '', death: p.death || '', deathPlace: p.death_place || '' } : {}), ...casamento, ...fichaParaOutroLivro(p, tudo), ...(tudo ? { color: p.color || '', origin: p.origin || '' } : {}) });
});
app.get('/api/_internal/person/:id/antepassado/:caminho/photo/:file', needHubSecret, (req, res) => fotoLigada(req, res, peloCaminho(req.params.id, req.params.caminho)));
// Sobe pai e mãe (e os pais deles...) a partir de uma pessoa, até onde o livro tiver cadastrado.
function buildAscendancy(id, depth) {
  if (!id || depth > 12) return null;
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(id); if (!p) return null;
  const ep = effectiveParents()[id] || {};
  return {
    id: p.id, ...paraOutroLivro(p),
    father: ep.f ? buildAscendancy(ep.f, depth + 1) : null, mother: ep.m ? buildAscendancy(ep.m, depth + 1) : null
  };
}
app.get('/api/_internal/person/:id/ascendancy', needHubSecret, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Não encontrada.' });
  if (!p.ascend_public) return res.status(403).json({ error: 'Esta família não liberou ver os antepassados.' });
  res.json({ ascendancy: buildAscendancy(req.params.id, 0) });
});
// Parentes próximos da pessoa em comum (pais, avós, irmãos, filhos e netos), para o outro livro ver.
// Nível 1: só nomes e quem é filho de quem. Nível 2: também datas e lugares dos falecidos.
// Menor de idade não sai. Pessoa viva que pediu para ocultar os dados, ou que pode ser menor (sem ano de
// nascimento, sem filhos e sem cônjuge), sai sem o nome. Nenhum código interno da ficha vai junto.
// Cada pai e mãe leva também os pais dele, e assim para trás: a linhagem inteira, com as mesmas regras (Leo, 22/12/2026).
function familiaParaOutroLivro(id, level, ids) {
  const ep = effectiveParents(), rows = Object.fromEntries(db.prepare('SELECT * FROM people').all().map(r => [r.id, r]));
  const kids = pid => Object.keys(ep).filter(k => ep[k].f === pid || ep[k].m === pid);
  const casados = new Set(Object.values(rows).flatMap(r => r.spouse_id ? [r.id, r.spouse_id] : []));
  const out = (pid, de) => {
    const p = rows[pid]; if (!p) return null;
    const po = personOut(p), vivo = !falecido(p);
    if (isMinor(po)) return null;
    const ano = /\d{4}/.test(String(p.birth || ''));
    const semNome = vivo && (p.private || (!ano && !casados.has(pid) && !kids(pid).length));
    const x = { name: semNome ? '' : p.name, sex: p.sex || '', of: de || '' };
    if (ids) Object.assign(x, { id: p.id, living: vivo }); // só entre os servidores, nunca para a tela
    if (!vivo && level >= 2) Object.assign(x, { birth: p.birth || '', birthPlace: p.birth_place || '', death: p.death || '', deathPlace: p.death_place || '' });
    return x;
  };
  const nomeDe = pid => (out(pid) || {}).name || '';
  const lista = (ids, de) => [...new Set(ids)].map(x => out(x, de && de(x))).filter(Boolean);
  const me = ep[id] || { f: '', m: '' }, pais = [me.f, me.m].filter(Boolean), filhos = kids(id);
  const subir = (pid, n, visto, doFilho) => {
    const teto = rows[pid] ? tetoNasc(rows[pid], doFilho) : 0; if (teto && teto <= DEAD_BEFORE) rows[pid].morto = true;
    const x = out(pid); if (!x) return x;
    if (vivaDeixou(rows[pid]) && !falecido(rows[pid])) Object.assign(x, { birth: rows[pid].birth || '', birthPlace: rows[pid].birth_place || '' }); // viva, e ela mesma autorizou
    if (n > 30 || visto.includes(pid)) return x;
    for (const [k, l] of [['father', 'f'], ['mother', 'm']]) { const acima = ep[pid]?.[l] && subir(ep[pid][l], n + 1, [...visto, pid], teto); if (acima) x[k] = acima; }
    return x;
  };
  return {
    parents: ids ? lista(pais) : [...new Set(pais)].map(x => subir(x, 1, [id], tetoDaPessoa(rows[id]))).filter(Boolean),
    grandparents: lista(pais.flatMap(x => [ep[x].f, ep[x].m]).filter(Boolean), x => pais.filter(y => ep[y].f === x || ep[y].m === x).map(nomeDe).filter(Boolean).join(' e ')),
    siblings: lista(pais.flatMap(kids).filter(x => x !== id)),
    children: lista(filhos),
    grandchildren: lista(filhos.flatMap(kids), x => filhos.filter(y => ep[x].f === y || ep[x].m === y).map(nomeDe).filter(Boolean).join(' e '))
  };
}
app.get('/api/_internal/person/:id/family', needHubSecret, (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(req.params.id), level = Number(req.query.level) || 0;
  if (!p) return res.status(404).json({ error: 'Não encontrada.' });
  if (level < 1) return res.status(403).json({ error: 'As famílias ainda não abriram os nomes.' });
  res.json({ person: { name: p.name }, ...familiaParaOutroLivro(p.id, level, req.query.ids === '1') });
});
// Aviso do hub sobre uma ligação (o outro lado mudou o que abre, ou desfez): vai para os administradores.
app.post('/api/_internal/cross-link/notice', needHubSecret, (req, res) => {
  const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
  for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all()) ins.run(a.id, null, String(req.body.text || '').slice(0, 400), null, now());
  res.json({ ok: true });
});
// Chega um pedido de ligação de outro livro: vira uma pendência para o administrador decidir.
app.post('/api/_internal/cross-link/incoming', needHubSecret, (req, res) => {
  const { hubId, fromBook, fromFamily, fromPerson, guessName, requestedBy } = req.body;
  if (!hubId || !fromPerson) return res.status(400).json({ error: 'Dados incompletos.' });
  const data = JSON.stringify({ hubId, fromBook: fromBook || '', fromFamily: fromFamily || '', fromPerson, guessName: guessName || '', requestedBy: requestedBy || '' });
  const title = `${requestedBy || 'Alguém'}, do livro da família ${semFamilia(fromFamily) || fromBook}, acha que ${fromPerson.name} é a mesma pessoa que ${guessName || '(nome não informado)'}, na sua árvore.`;
  const info = db.prepare("INSERT INTO pending(kind,title,data,status,created_at) VALUES('cross_link',?,?,'open',?)").run(title, data, now());
  const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
  for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all()) ins.run(a.id, null, `Pedido de ligação entre livros: a família ${semFamilia(fromFamily) || fromBook} acha que vocês têm uma pessoa em comum.`, null, now());
  res.json({ ok: true, pendingId: info.lastInsertRowid });
});
// O outro livro decidiu (confirmou ou recusou) o pedido que este livro fez.
app.post('/api/_internal/cross-link/decided', needHubSecret, (req, res) => {
  const { status, family, junto, person } = req.body;
  const text = status === 'confirmed' ? `A família ${semFamilia(family) || 'do outro livro'} confirmou: é a mesma pessoa. ${junto ? 'Os dois livros já estão ligados.' : 'Falta só a sua autorização: em Administrar, Ligações entre livros, toque em Escolher o que passa.'}` : `A família ${semFamilia(family) || 'do outro livro'} disse que não é a mesma pessoa.`;
  const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
  for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all()) ins.run(a.id, null, text, null, now());
  if (status === 'confirmed') avisarVivo(person, family);
  res.json({ ok: true });
});
// Pedir uma ligação: quem acha que uma pessoa da própria árvore é a mesma de outro livro.
app.post('/api/cross-link/request', needWriter, async (req, res) => {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(String(req.body.personId || ''));
  if (!p) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  const toBook = String(req.body.toBook || '').trim().toUpperCase();
  if (toBook && !/^[A-Z0-9]{5}$/.test(toBook)) return res.status(400).json({ error: 'Código de livro inválido (5 letras/números).' });
  if (toBook === BOOK_CODE) return res.status(400).json({ error: 'Escolha outro livro, não este.' });
  const guessName = String(req.body.guessName || '').trim().slice(0, 200);
  if (!guessName) return res.status(400).json({ error: 'Escreva o nome dela no outro livro.' });
  // De pessoa viva só vai o nome (termos 2.6); do falecido, datas e lugares ajudam o outro lado a reconhecer.
  const fromPerson = { id: p.id, ...paraOutroLivro(p) };
  // Uma autorização só (Leo, 22/12/2026): o pedido do administrador já vale como o sim deste lado, e o sim do outro
  // livro junta tudo. Pedido de outro membro não abre o livro: o administrador daqui ainda dá o sim dele.
  // Sem "tudo" (página aberta desde antes desta mudança, com o texto antigo) abre só os nomes, como era.
  const admin = req.user.role === 'admin', tudo = admin && req.body.tudo === true, level = tudo ? 2 : admin ? 1 : 0;
  const r = await callHub('POST', '/_hub/cross-link/request', { fromBook: BOOK_CODE, fromFamily: familyName(), fromPerson, toBook, guessName, tudo, level, requestedBy: req.user.name }).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(r.status === 404 ? 404 : 503).json({ error: r.body?.error || 'Não foi possível enviar o pedido agora. Tente de novo em alguns segundos.' });
  log(req, 'pediu ligação com outro livro', p.id, { toBook, guessName });
  res.json({ ok: true });
});
// Pendências de ligação entre livros, para o administrador decidir.
app.get('/api/admin/cross-links', needAdmin, async (req, res) => {
  const pending = db.prepare("SELECT id,title,data,created_at createdAt FROM pending WHERE kind='cross_link' AND status='open' ORDER BY created_at DESC").all()
    .map(r => ({ id: r.id, title: r.title, createdAt: r.createdAt, ...JSON.parse(r.data || '{}') }));
  const pairs = db.prepare("SELECT id,title,data FROM pending WHERE kind='cross_pairs' AND status='open' ORDER BY created_at DESC").all().map(r => ({
    id: r.id, title: r.title,
    pairs: (JSON.parse(r.data || '{}').pairs || []).map(x => { const m = db.prepare('SELECT * FROM people WHERE id=?').get(String(x.toPerson)); return m && { hubId: x.hubId, rel: x.rel, name: m.name, aqui: [m.birth, m.birth_place].filter(Boolean).join(', '), otherName: x.fromPerson.name, la: [x.fromPerson.birth, x.fromPerson.birthPlace].filter(Boolean).join(', ') }; }).filter(Boolean)
  }));
  const r = await callHub('GET', '/_hub/cross-link/book?code=' + encodeURIComponent(BOOK_CODE)).catch(() => ({ status: 503 }));
  res.json({ pending, pairs, links: r.status === 200 ? r.body.list || [] : [] });
});
// O administrador escolhe até onde o próprio livro se abre (0, 1 ou 2), ou desfaz a ligação.
app.put('/api/admin/cross-links/link/:id/level', needAdmin, async (req, res) => {
  const level = Number(req.body.level);
  if (![0, 1, 2].includes(level)) return res.status(400).json({ error: 'Escolha inválida.' });
  const r = await callHub('POST', `/_hub/cross-link/${encodeURIComponent(req.params.id)}/level`, { book: BOOK_CODE, level }).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(r.status === 404 ? 404 : 503).json({ error: r.body?.error || 'O livro principal não respondeu agora. Tente de novo em alguns segundos.' });
  log(req, 'mudou o que o livro ligado pode ver', null, { nivel: level }); res.json({ ok: true });
});
// Somar (ou não) histórias, lembranças e fotos na ficha da pessoa em comum.
app.put('/api/admin/cross-links/link/:id/ficha', needAdmin, async (req, res) => {
  const r = await callHub('POST', `/_hub/cross-link/${encodeURIComponent(req.params.id)}/ficha`, { book: BOOK_CODE, on: req.body.on === true }).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(r.status === 404 ? 404 : 503).json({ error: r.body?.error || 'O livro principal não respondeu agora. Tente de novo em alguns segundos.' });
  log(req, 'mudou a soma da ficha com o livro ligado', null, { ligada: req.body.on === true }); res.json({ ok: true });
});
app.delete('/api/admin/cross-links/link/:id', needAdmin, async (req, res) => {
  const r = await callHub('POST', `/_hub/cross-link/${encodeURIComponent(req.params.id)}/undo`, { book: BOOK_CODE }).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(r.status === 404 ? 404 : 503).json({ error: r.body?.error || 'O livro principal não respondeu agora. Tente de novo em alguns segundos.' });
  log(req, 'desfez ligação entre livros', null, { ligacao: req.params.id }); res.json({ ok: true });
});
// O que o administrador marcou na janela de autorização. Sem a janela (página antiga), abre só os nomes.
// Datas dos parentes e parentes repetidos dependem dos nomes.
const escolhas = o => {
  if (!o || typeof o !== 'object') return { level: 1, ficha: 0, auto: 0 };
  const nomes = o.nomes === true;
  return { level: nomes ? (o.datas === true ? 2 : 1) : 0, ficha: o.historias === true ? 1 : 0, auto: nomes && o.repetidos === true ? 1 : 0 };
};
// A pessoa em comum está viva e tem conta: ela é avisada, e só ela decide sobre as próprias datas.
function avisarVivo(pid, familia) {
  const p = db.prepare('SELECT * FROM people WHERE id=?').get(String(pid || '')); if (!p || isDeceased(personOut(p))) return;
  const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
  for (const u of db.prepare('SELECT id FROM users WHERE active=1 AND person_id=?').all(p.id)) ins.run(u.id, p.id, `A sua ficha foi ligada ao livro da família ${semFamilia(familia) || 'do outro lado'}. Lá aparece só o seu nome. Se quiser que apareçam também as suas datas, lugares, apelidos e a foto de perfil, autorize na sua ficha.`, null, now());
}
app.post('/api/admin/cross-links/:id/decide', needAdmin, async (req, res) => {
  const row = db.prepare("SELECT * FROM pending WHERE id=? AND kind='cross_link'").get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Pedido não encontrado (talvez já resolvido).' });
  const data = JSON.parse(row.data || '{}');
  const matchId = String(req.body.matchPersonId || ''), reject = !matchId;
  let matchName = '';
  if (!reject) {
    const m = db.prepare('SELECT * FROM people WHERE id=?').get(matchId);
    if (!m) return res.status(404).json({ error: 'Pessoa não encontrada na sua árvore.' });
    matchName = m.name;
  }
  db.prepare("UPDATE pending SET status='closed' WHERE id=?").run(row.id);
  const r = await callHub('POST', `/_hub/cross-link/${data.hubId}/decide`, { status: reject ? 'rejected' : 'confirmed', toBook: BOOK_CODE, toPerson: reject ? '' : matchId, ...escolhas(req.body.opcoes) }).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(503).json({ error: 'O livro principal não respondeu agora. Tente de novo em alguns segundos.' });
  log(req, reject ? 'recusou ligação entre livros' : 'confirmou ligação entre livros', reject ? null : matchId, { outraFamilia: data.fromFamily || data.fromBook, nome: matchName });
  if (!reject) avisarVivo(matchId, data.fromFamily || data.fromBook);
  res.json({ ok: true, juntos: reject ? 0 : await juntarRepetidos().catch(() => 0) });
});
// O sim deste lado, de uma vez: nomes, datas, histórias e parentes repetidos. Serve para ligações de antes e para
// pedidos feitos por quem não é administrador.
app.post('/api/admin/cross-links/link/:id/juntar', needAdmin, async (req, res) => {
  const r = await callHub('POST', `/_hub/cross-link/${encodeURIComponent(req.params.id)}/juntar`, { book: BOOK_CODE, ...escolhas(req.body.opcoes) }).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(r.status === 404 ? 404 : 503).json({ error: r.body?.error || 'O livro principal não respondeu agora. Tente de novo em alguns segundos.' });
  log(req, 'juntou os dois livros do lado daqui', null, { ligacao: req.params.id });
  res.json({ ok: true, junto: r.body.junto, juntos: r.body.junto ? await juntarRepetidos().catch(() => 0) : 0 });
});
// ---- parentes repetidos nos dois livros ----
// A partir de uma pessoa já ligada, acha quem está nos dois livros: mesmo nome E mesmo lugar na família (o pai dela
// aqui e o pai dela lá). Só o nome não basta, porque há muitos homônimos. Só falecidos (de vivo nada se soma) e só
// com os nomes abertos pelas duas famílias. É sugestão: um administrador pede e o do outro livro confirma.
const nomeIgual = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const PARENTESCO = { parents: 'pai ou mãe', grandparents: 'avô ou avó', siblings: 'irmão ou irmã', children: 'filho ou filha', grandchildren: 'neto ou neta' };
async function parentesRepetidos() {
  const r = await callHub('GET', '/_hub/cross-link/book?code=' + encodeURIComponent(BOOK_CODE)).catch(() => ({ status: 503 }));
  if (r.status !== 200) return [];
  const conf = (r.body.list || []).filter(l => l.status === 'confirmed' && l.level >= 1), ligados = new Set((r.body.list || []).map(l => l.person)), out = [];
  for (const l of conf) {
    const f = await callHub('GET', `/_hub/cross-link/family?ids=1&book=${encodeURIComponent(BOOK_CODE)}&person=${encodeURIComponent(l.person)}`).catch(() => ({ status: 503 }));
    if (f.status !== 200 || !exists(l.person)) continue;
    const meus = familiaParaOutroLivro(l.person, 2, true), deQuem = db.prepare('SELECT name FROM people WHERE id=?').get(l.person).name;
    for (const g of Object.keys(PARENTESCO)) {
      const chave = x => nomeIgual(x.name) + '|' + nomeIgual(x.of).split(' e ').sort().join(' e ');
      const so = lista => { const n = {}; for (const x of lista) (n[chave(x)] = n[chave(x)] || []).push(x); return n; };
      const a = so(meus[g]), b = so(f.body[g] || []);
      for (const k of Object.keys(a)) {
        // Dois irmãos com o mesmo nome (comum quando o primeiro morreu criança): não dá para saber qual é, fica de fora.
        if (!a[k][0].name || a[k].length !== 1 || !b[k] || b[k].length !== 1) continue;
        const m = a[k][0], o = b[k][0];
        if (m.living || o.living || ligados.has(m.id) || (f.body.usados || []).includes(o.id) || (f.body.recusados || []).some(x => x[0] === m.id && x[1] === o.id)) continue;
        if (out.some(x => x.personId === m.id || (x.otherId === o.id && x.book === l.other.book))) continue;
        const quando = x => [x.birth, x.birthPlace].filter(Boolean).join(', ');
        out.push({ junto: l.junto, linkId: l.baseId || l.requestId, book: l.other.book, family: l.other.family, personId: m.id, otherId: o.id, name: m.name, otherName: o.name, rel: `${PARENTESCO[g]} de ${deQuem}`, aqui: quando(m), la: quando(o) });
      }
    }
  }
  return out;
}
// Quando os dois lados aceitaram juntar tudo, os repetidos já falecidos se somam sem outra pergunta. Os pais de cada um
// viram os próximos, por isso repete. Os dois administradores são avisados, e "não é a mesma pessoa" desfaz e não volta.
async function juntarRepetidos() {
  const nomes = [];
  for (let volta = 0; volta < 10; volta++) {
    const pares = (await parentesRepetidos()).filter(x => x.junto); let novos = 0;
    for (const base of new Set(pares.map(x => x.linkId))) {
      const meus = pares.filter(x => x.linkId === base);
      const r = await callHub('POST', '/_hub/cross-pairs/juntar', { base, book: BOOK_CODE, pairs: meus.map(x => ({ person: x.personId, toPerson: x.otherId, name: x.name })) }).catch(() => ({ status: 503 }));
      if (r.status === 200) { novos += r.body.names.length; nomes.push(...r.body.names); }
    }
    if (!novos) break;
  }
  if (nomes.length) {
    const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
    for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all()) ins.run(a.id, null, textoJuntos(nomes), null, now());
  }
  return nomes.length;
}
const textoJuntos = nomes => `${nomes.length === 1 ? 'Uma pessoa que está' : nomes.length + ' pessoas que estão'} nos dois livros ligados agora ${nomes.length === 1 ? 'soma a ficha' : 'somam as fichas'}: ${nomes.slice(0, 8).join(', ')}${nomes.length > 8 ? ' e outras' : ''}. Se alguém não for a mesma pessoa, desfaça em Administrar, Ligações entre livros.`;
// Quem for cadastrado depois também entra: confere uma vez por dia.
async function juntarDoDia() {
  const dia = now().slice(0, 10); if (getSetting('repetidos_dia') === dia) return;
  setSetting('repetidos_dia', dia); await juntarRepetidos();
}
app.get('/api/admin/cross-links/repetidos', needAdmin, async (req, res) => {
  const juntos = await juntarRepetidos();
  res.json({ juntos, pairs: (await parentesRepetidos()).filter(x => !x.junto).map(({ otherId, book, junto, ...x }) => x) });
});
app.post('/api/admin/cross-links/repetidos', needAdmin, async (req, res) => {
  const base = Number(req.body.linkId), quer = Array.isArray(req.body.personIds) ? req.body.personIds.map(String) : [];
  const pares = (await parentesRepetidos()).filter(x => x.linkId === base && quer.includes(x.personId));
  if (!pares.length) return res.status(400).json({ error: 'Marque pelo menos uma pessoa.' });
  const pairs = pares.map(x => ({ fromPerson: { id: x.personId, ...paraOutroLivro(db.prepare('SELECT * FROM people WHERE id=?').get(x.personId)) }, toPerson: x.otherId, rel: x.rel }));
  const r = await callHub('POST', '/_hub/cross-pairs/request', { base, book: BOOK_CODE, requestedBy: req.user.name, pairs }).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(r.status === 404 ? 404 : 503).json({ error: r.body?.error || 'O outro livro não respondeu agora. Tente de novo em alguns segundos.' });
  log(req, 'pediu para somar parentes repetidos', null, { pessoas: pares.map(x => x.name) });
  res.json({ ok: true, sent: pares.length });
});
app.post('/api/_internal/cross-link/incoming-pairs', needHubSecret, (req, res) => {
  const { fromBook, fromFamily, requestedBy, pairs } = req.body;
  const ok = (pairs || []).filter(x => x.hubId && x.fromPerson && exists(String(x.toPerson)));
  if (!ok.length) return res.status(404).json({ error: 'Estas pessoas não estão mais no outro livro.' });
  const quem = `${requestedBy || 'O administrador'}, do livro da família ${semFamilia(fromFamily) || fromBook},`;
  db.prepare("INSERT INTO pending(kind,title,data,status,created_at) VALUES('cross_pairs',?,?,'open',?)").run(`${quem} achou ${ok.length === 1 ? 'uma pessoa que parece estar' : ok.length + ' pessoas que parecem estar'} nos dois livros.`, JSON.stringify({ fromBook, fromFamily, pairs: ok }), now());
  const ins = db.prepare('INSERT INTO notifications(user_id,person_id,text,by_user,created_at) VALUES(?,?,?,?,?)');
  for (const a of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all()) ins.run(a.id, null, `${quem} pediu para somar as fichas de parentes repetidos nos dois livros. Veja em Administrar, Ligações entre livros.`, null, now());
  res.json({ ok: true, accepted: ok.map(x => x.hubId) });
});
// O administrador deste livro diz quais são mesmo a mesma pessoa. As que não marcar ficam recusadas.
app.post('/api/admin/cross-links/repetidos/:id/decide', needAdmin, async (req, res) => {
  const row = db.prepare("SELECT * FROM pending WHERE id=? AND kind='cross_pairs' AND status='open'").get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Pedido não encontrado (talvez já resolvido).' });
  const sim = new Set((Array.isArray(req.body.accept) ? req.body.accept : []).map(Number)), d = JSON.parse(row.data || '{}');
  const items = d.pairs.map(x => ({ id: x.hubId, toPerson: String(x.toPerson), ok: sim.has(x.hubId) && exists(String(x.toPerson)) }));
  const r = await callHub('POST', '/_hub/cross-pairs/decide', { book: BOOK_CODE, items }).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(503).json({ error: 'O livro principal não respondeu agora. Tente de novo em alguns segundos.' });
  db.prepare("UPDATE pending SET status='closed' WHERE id=?").run(row.id);
  log(req, 'respondeu sobre parentes repetidos nos dois livros', null, { confirmadas: r.body.confirmed });
  res.json({ ok: true, confirmed: r.body.confirmed });
});
// Ver a família da pessoa em comum, no outro livro: qualquer conta deste livro (visitante do link não).
app.get('/api/cross-link/:id/family', needUser, async (req, res) => {
  if (!exists(req.params.id)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  const r = await callHub('GET', '/_hub/cross-link/family?book=' + encodeURIComponent(BOOK_CODE) + '&person=' + encodeURIComponent(req.params.id)).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status([403, 404].includes(r.status) ? r.status : 502).json({ error: r.body?.error || 'O outro livro não respondeu agora. Tente de novo em alguns segundos.' });
  res.json(r.body);
});
// Foto que veio do outro livro para a ficha da pessoa em comum (do falecido, só com a soma ligada nos dois lados; quem confere é o livro de lá).
app.get('/api/cross-link/:id/photo/:file', needUser, async (req, res) => {
  const r = await callHub('GET', '/_hub/cross-link/for?book=' + encodeURIComponent(BOOK_CODE) + '&person=' + encodeURIComponent(req.params.id)).catch(() => ({ status: 503 }));
  if (r.status !== 200 || !r.body.found || r.body.status !== 'confirmed' || !r.body.other) return res.status(404).end();
  const { book, person } = r.body.other;
  repassarFoto(`${book ? '/' + book : ''}/api/_internal/person/${encodeURIComponent(person)}/photo/${encodeURIComponent(req.params.file)}?ficha=${r.body.ficha ? 1 : 0}${req.query.mini ? '&mini=1' : ''}`, res);
});
function repassarFoto(caminho, res) {
  const pr = http.request({ socketPath: HUB_SOCK, path: caminho, headers: { 'x-hub-secret': process.env.HUB_SECRET || '' } }, resp => {
    if (resp.statusCode !== 200) { resp.resume(); return res.status(404).end(); }
    res.set({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=600' });
    resp.pipe(res);
  });
  pr.on('error', () => { if (!res.headersSent) res.status(502).end(); else res.destroy(); });
  pr.end();
}
// A ficha de um antepassado da linhagem, no outro livro: só para ver, com os nomes autorizados dos dois lados.
async function linhagemAberta(req) {
  if (!/^[fm]{1,32}$/.test(req.params.caminho)) return null;
  const r = await callHub('GET', '/_hub/cross-link/for?book=' + encodeURIComponent(BOOK_CODE) + '&person=' + encodeURIComponent(req.params.id)).catch(() => ({ status: 503 })), b = r.body || {};
  if (r.status !== 200 || b.status !== 'confirmed' || !(b.level >= 1) || !b.other) return null;
  return { ...b, url: `/api/_internal/person/${encodeURIComponent(b.other.person)}/antepassado/${req.params.caminho}` };
}
app.get('/api/cross-link/:id/antepassado/:caminho', needUser, async (req, res) => {
  const l = await linhagemAberta(req); if (!l) return res.status(404).json({ error: 'A linhagem desta pessoa não está aberta.' });
  const r = await callBook(l.other.book, 'GET', `${l.url}?datas=${l.level >= 2 ? 1 : 0}&ficha=${l.ficha ? 1 : 0}`).catch(() => ({ status: 503 }));
  if (r.status !== 200) return res.status(r.status === 404 ? 404 : 502).json({ error: r.body?.error || 'O outro livro não respondeu agora. Tente de novo em alguns segundos.' });
  res.json(r.body);
});
app.get('/api/cross-link/:id/antepassado/:caminho/photo/:file', needUser, async (req, res) => {
  const l = await linhagemAberta(req); if (!l) return res.status(404).end();
  repassarFoto(`${l.other.book ? '/' + l.other.book : ''}${l.url}/photo/${encodeURIComponent(req.params.file)}?ficha=${l.ficha ? 1 : 0}${req.query.mini ? '&mini=1' : ''}`, res);
});
// Ver a subida de pais e avós da pessoa ligada, no outro livro: só quem desce dela, ou o administrador.
app.get('/api/cross-link/:id/ascendancy', needUser, async (req, res) => {
  const pid = req.params.id;
  if (!exists(pid)) return res.status(404).json({ error: 'Pessoa não encontrada.' });
  if (req.user.role !== 'admin' && !(req.user.personId && isAncestorOf(pid, req.user.personId))) return res.status(403).json({ error: 'Só quem desce desta pessoa, ou o administrador, vê isso.' });
  const r = await callHub('GET', '/_hub/cross-link/for?book=' + encodeURIComponent(BOOK_CODE) + '&person=' + encodeURIComponent(pid)).catch(() => ({ status: 503 }));
  if (r.status !== 200 || !r.body.found || r.body.status !== 'confirmed' || !r.body.other) return res.status(404).json({ error: 'Esta pessoa não tem ligação confirmada com outro livro.' });
  const { book, person, family } = r.body.other;
  const a = await callBook(book, 'GET', `/api/_internal/person/${encodeURIComponent(person)}/ascendancy`).catch(() => ({ status: 503 }));
  if (a.status !== 200) return res.status(a.status === 403 ? 403 : 502).json({ error: a.body?.error || 'O outro livro não respondeu agora.' });
  res.json({ family, ascendancy: a.body.ascendancy });
});

// ---------- ligação entre livros: rotas só do hub (livro principal) ----------
if (!BOOK_CODE) {
  app.post('/_hub/cross-link/request', needHubSecret, async (req, res) => {
    const { fromBook, fromFamily, fromPerson, toBook, guessName, requestedBy } = req.body, tudo = req.body.tudo === true ? 1 : 0, level = [1, 2].includes(req.body.level) ? req.body.level : 0;
    if (!fromPerson || typeof toBook !== 'string') return res.status(400).json({ error: 'Dados incompletos.' });
    if (toBook && !db.prepare("SELECT 1 FROM books WHERE code=? AND status='active'").get(toBook)) return res.status(404).json({ error: 'Livro não encontrado.' });
    const data = JSON.stringify({ guessName: guessName || '', requestedBy: requestedBy || '', fromPerson });
    const info = db.prepare('INSERT INTO cross_links(from_book,from_person,to_book,status,data,created_at,from_level,from_ficha,from_auto) VALUES(?,?,?,?,?,?,?,?,?)').run(String(fromBook || ''), String(fromPerson.id), String(toBook), 'pending', data, new Date().toISOString(), level, tudo, tudo);
    const id = info.lastInsertRowid;
    const fwd = await callBook(toBook, 'POST', '/api/_internal/cross-link/incoming', { hubId: id, fromBook: fromBook || '', fromFamily: fromFamily || bookFamilyName(fromBook || ''), fromPerson, guessName, requestedBy }).catch(() => ({ status: 503 }));
    if (fwd.status !== 200) { db.prepare('DELETE FROM cross_links WHERE id=?').run(id); return res.status(503).json({ error: 'O outro livro não respondeu agora. Tente de novo em alguns segundos.' }); }
    res.json({ ok: true, id });
  });
  const escolhido = b => ({ level: [1, 2].includes(b.level) ? b.level : 0, ficha: b.ficha === 1 ? 1 : 0, auto: b.auto === 1 ? 1 : 0 });
  app.post('/_hub/cross-link/:id/decide', needHubSecret, async (req, res) => {
    const row = db.prepare('SELECT * FROM cross_links WHERE id=?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Não encontrado.' });
    const status = req.body.status === 'confirmed' ? 'confirmed' : 'rejected', toPerson = status === 'confirmed' ? String(req.body.toPerson || '') : '';
    if (row.status !== 'pending') return res.status(404).json({ error: 'Este pedido já foi resolvido.' });
    // Quem confirma escolhe, na janela de autorização, o que passa. Como vale a escolha mais fechada, ela serve para os dois lados.
    const sim = status === 'confirmed' ? 1 : 0, { level, ficha, auto } = escolhido(req.body);
    db.prepare('UPDATE cross_links SET status=?, to_person=?, to_level=?, to_ficha=?, to_auto=?, decided_at=? WHERE id=?').run(status, toPerson, sim * level, sim * ficha, sim * auto, new Date().toISOString(), row.id);
    await callBook(row.from_book, 'POST', '/api/_internal/cross-link/decided', { hubId: row.id, status, person: row.from_person, junto: !!(sim && row.from_level), family: bookFamilyName(row.to_book) }).catch(() => {});
    res.json({ ok: true });
  });
  // Ligações (pendentes ou confirmadas) que tocam um livro, para ele mostrar o selo na ficha.
  app.get('/_hub/cross-link/book', needHubSecret, async (req, res) => {
    const code = String(req.query.code || '');
    const rows = db.prepare("SELECT * FROM cross_links WHERE status IN ('pending','confirmed') AND (from_book=? OR to_book=?) ORDER BY id").all(code, code);
    const out = {}, list = [];
    for (const row of rows) {
      const mine = row.from_book === code, myPerson = mine ? row.from_person : row.to_person;
      if (!myPerson) continue;
      const otherBook = mine ? row.to_book : row.from_book, otherPerson = mine ? row.to_person : row.from_person;
      const other = { book: otherBook, family: bookFamilyName(otherBook) };
      if (row.status === 'confirmed' && otherPerson) {
        const r = await callBook(otherBook, 'GET', `/api/_internal/person/${encodeURIComponent(otherPerson)}/public-summary${row.from_ficha && row.to_ficha ? '?ficha=1' : ''}`).catch(() => ({ status: 503 }));
        if (r.status === 200) Object.assign(other, r.body);
      } else {
        const d = JSON.parse(row.data || '{}');
        other.name = mine ? (d.guessName || '') : (d.fromPerson?.name || '');
      }
      const myLevel = mine ? row.from_level : row.to_level, otherLevel = mine ? row.to_level : row.from_level;
      const l = { requestId: row.id, status: row.status, myLevel, otherLevel, level: Math.min(myLevel, otherLevel), myFicha: !!(mine ? row.from_ficha : row.to_ficha), otherFicha: !!(mine ? row.to_ficha : row.from_ficha), meuSim: !!(mine ? row.from_auto : row.to_auto), simDeLa: !!(mine ? row.to_auto : row.from_auto), junto: !!(row.from_auto && row.to_auto), baseId: row.base_id || null, other };
      list.push({ ...l, person: myPerson });
      if (!(out[myPerson] && out[myPerson].status === 'confirmed' && row.status === 'pending')) out[myPerson] = l;
    }
    res.json({ links: out, list });
  });
  // Ligação confirmada em que este livro é uma das pontas (só quem é ponta muda ou desfaz).
  const minhaLigacao = (id, book) => db.prepare("SELECT * FROM cross_links WHERE id=? AND status='confirmed' AND (from_book=? OR to_book=?)").get(id, String(book), String(book));
  const avisarOutro = (row, book, text) => callBook(row.from_book === book ? row.to_book : row.from_book, 'POST', '/api/_internal/cross-link/notice', { text }).catch(() => {});
  // Muda a escolha de um lado, na ligação e nos parentes repetidos confirmados a partir dela.
  const mudarLado = (row, book, o, v) => {
    for (const l of [row, ...db.prepare("SELECT * FROM cross_links WHERE base_id=? AND status IN ('pending','confirmed')").all(row.id)]) db.prepare(`UPDATE cross_links SET ${l.from_book === book ? 'from' : 'to'}_${o}=? WHERE id=?`).run(v, l.id);
  };
  app.post('/_hub/cross-pairs/request', needHubSecret, async (req, res) => {
    const book = String(req.body.book || ''), base = minhaLigacao(req.body.base, book), pairs = req.body.pairs || [];
    if (!base || base.base_id || Math.min(base.from_level, base.to_level) < 1) return res.status(404).json({ error: 'Ligação não encontrada.' });
    const daqui = base.from_book === book, outro = daqui ? base.to_book : base.from_book;
    const meu = [daqui ? base.from_level : base.to_level, daqui ? base.from_ficha : base.to_ficha], dele = [daqui ? base.to_level : base.from_level, daqui ? base.to_ficha : base.from_ficha];
    const ins = db.prepare("INSERT INTO cross_links(from_book,from_person,to_book,status,data,created_at,from_level,from_ficha,to_level,to_ficha,base_id) VALUES(?,?,?,'pending',?,?,?,?,?,?,?)");
    const rows = pairs.map(x => ({ ...x, hubId: Number(ins.run(book, String(x.fromPerson.id), outro, JSON.stringify({ guessName: x.fromPerson.name, requestedBy: req.body.requestedBy || '', fromPerson: x.fromPerson, toPerson: x.toPerson }), new Date().toISOString(), ...meu, ...dele, base.id).lastInsertRowid) }));
    const r = await callBook(outro, 'POST', '/api/_internal/cross-link/incoming-pairs', { fromBook: book, fromFamily: bookFamilyName(book), requestedBy: req.body.requestedBy, pairs: rows }).catch(() => ({ status: 503 }));
    const aceitos = r.status === 200 ? r.body.accepted : [];
    for (const x of rows) if (!aceitos.includes(x.hubId)) db.prepare('DELETE FROM cross_links WHERE id=?').run(x.hubId);
    if (r.status !== 200) return res.status(503).json({ error: 'O outro livro não respondeu agora. Tente de novo em alguns segundos.' });
    res.json({ ok: true });
  });
  // Os dois lados já aceitaram juntar tudo: os repetidos entram confirmados, sem outro pedido.
  app.post('/_hub/cross-pairs/juntar', needHubSecret, async (req, res) => {
    const book = String(req.body.book || ''), base = minhaLigacao(req.body.base, book), names = [];
    if (!base || base.base_id || !base.from_auto || !base.to_auto || Math.min(base.from_level, base.to_level) < 1) return res.status(404).json({ error: 'Ligação não encontrada.' });
    const outro = base.from_book === book ? base.to_book : base.from_book, [eu, la] = base.from_book === book ? ['from', 'to'] : ['to', 'from'], hoje = new Date().toISOString();
    // Os dois livros podem procurar ao mesmo tempo: quem já tem ligação entre estes livros não entra de novo.
    const tem = db.prepare("SELECT 1 FROM cross_links WHERE status IN ('pending','confirmed') AND ((from_book=@a AND to_book=@b AND (from_person=@p OR to_person=@q)) OR (from_book=@b AND to_book=@a AND (from_person=@q OR to_person=@p)))");
    const ins = db.prepare("INSERT INTO cross_links(from_book,from_person,to_book,to_person,status,data,created_at,decided_at,from_level,from_ficha,from_auto,to_level,to_ficha,to_auto,base_id) VALUES(?,?,?,?,'confirmed',?,?,?,?,?,1,?,?,1,?)");
    for (const x of req.body.pairs || []) {
      const p = String(x.person), q = String(x.toPerson); if (tem.get({ a: book, b: outro, p, q })) continue;
      ins.run(book, p, outro, q, JSON.stringify({ guessName: x.name }), hoje, hoje, base[eu + '_level'], base[eu + '_ficha'], base[la + '_level'], base[la + '_ficha'], base.id);
      names.push(String(x.name));
    }
    if (names.length) await avisarOutro(base, book, textoJuntos(names));
    res.json({ ok: true, names });
  });
  app.post('/_hub/cross-link/:id/juntar', needHubSecret, async (req, res) => {
    const book = String(req.body.book || ''), row = minhaLigacao(req.params.id, book);
    if (!row || row.base_id) return res.status(404).json({ error: 'Ligação não encontrada.' });
    const daqui = row.from_book === book, la = daqui ? 'to' : 'from', novo = escolhido(req.body);
    for (const [o, v] of Object.entries(novo)) mudarLado(row, book, o, v);
    const falta = ['level', 'ficha', 'auto'].some(o => novo[o] > row[la + '_' + o]);
    await avisarOutro(row, book, `${comFamilia(bookFamilyName(book))} escolheu de novo o que passa entre os dois livros ligados. Vale sempre a escolha mais fechada.${falta ? ' Falta só a sua autorização para passar tudo o que foi aberto: em Administrar, Ligações entre livros, toque em Escolher o que passa.' : ''}`);
    res.json({ ok: true, junto: !!(novo.auto && row[la + '_auto']) });
  });
  app.post('/_hub/cross-pairs/moved', needHubSecret, (req, res) => {
    const book = String(req.body.book || '');
    db.transaction(() => { for (const [de, para] of req.body.pares || []) for (const l of ['from', 'to']) db.prepare(`UPDATE cross_links SET ${l}_person=? WHERE ${l}_book=? AND ${l}_person=?`).run(String(para), book, String(de)); })();
    res.json({ ok: true });
  });
  app.post('/_hub/cross-pairs/decide', needHubSecret, async (req, res) => {
    const book = String(req.body.book || ''); let confirmed = 0, de = null;
    for (const x of req.body.items || []) {
      const row = db.prepare("SELECT * FROM cross_links WHERE id=? AND status='pending' AND to_book=? AND base_id IS NOT NULL").get(x.id, book); if (!row) continue;
      de = row; const base = db.prepare("SELECT 1 FROM cross_links WHERE id=? AND status='confirmed'").get(row.base_id), sim = x.ok && base && JSON.parse(row.data || '{}').toPerson === x.toPerson;
      db.prepare('UPDATE cross_links SET status=?, to_person=?, decided_at=? WHERE id=?').run(sim ? 'confirmed' : 'rejected', sim ? x.toPerson : '', new Date().toISOString(), row.id);
      if (sim) confirmed++;
    }
    if (de) await avisarOutro(de, book, confirmed ? `${comFamilia(bookFamilyName(book))} confirmou ${confirmed === 1 ? 'uma pessoa repetida' : confirmed + ' pessoas repetidas'} nos dois livros. As fichas já se somam.` : `${comFamilia(bookFamilyName(book))} disse que os parentes do seu pedido não são as mesmas pessoas.`);
    res.json({ ok: true, confirmed });
  });
  app.post('/_hub/cross-link/:id/level', needHubSecret, async (req, res) => {
    const book = String(req.body.book || ''), level = Number(req.body.level), row = minhaLigacao(req.params.id, book);
    if (!row || ![0, 1, 2].includes(level)) return res.status(404).json({ error: 'Ligação não encontrada.' });
    const col = row.from_book === book ? 'from_level' : 'to_level';
    mudarLado(row, book, 'level', level);
    if (level < 1) mudarLado(row, book, 'auto', 0); // sem os nomes, não há repetidos
    if (row[col] !== level) await avisarOutro(row, book, `${comFamilia(bookFamilyName(book))} mudou o que os dois livros ligados podem ver: ${['só a pessoa em comum', 'os nomes da família', 'os nomes, e as datas e lugares dos falecidos'][level]}. Vale a escolha mais fechada das duas famílias. A sua está em Administrar, Ligações entre livros.`);
    res.json({ ok: true });
  });
  app.post('/_hub/cross-link/:id/ficha', needHubSecret, async (req, res) => {
    const book = String(req.body.book || ''), on = req.body.on === true ? 1 : 0, row = minhaLigacao(req.params.id, book);
    if (!row) return res.status(404).json({ error: 'Ligação não encontrada.' });
    const col = row.from_book === book ? 'from_ficha' : 'to_ficha';
    mudarLado(row, book, 'ficha', on);
    if (row[col] !== on) await avisarOutro(row, book, on
      ? `${comFamilia(bookFamilyName(book))} quer somar as histórias, lembranças e fotos da pessoa que está nos dois livros. Para aceitar, ligue também o seu lado em Administrar, Ligações entre livros.`
      : `${comFamilia(bookFamilyName(book))} deixou de somar as histórias, lembranças e fotos da pessoa que está nos dois livros. Nada foi apagado no seu livro.`);
    res.json({ ok: true });
  });
  app.post('/_hub/cross-link/:id/undo', needHubSecret, async (req, res) => {
    const book = String(req.body.book || ''), row = minhaLigacao(req.params.id, book);
    if (!row) return res.status(404).json({ error: 'Ligação não encontrada.' });
    // Desfazer a ligação principal desfaz também os parentes repetidos que vieram dela. Desfazer só um deles
    // conta como "não é a mesma pessoa", para o site não sugerir o mesmo par outra vez.
    db.prepare('UPDATE cross_links SET status=?, decided_at=? WHERE id=?').run(row.base_id ? 'rejected' : 'undone', new Date().toISOString(), row.id);
    db.prepare("UPDATE cross_links SET status='undone', decided_at=? WHERE base_id=? AND status IN ('pending','confirmed')").run(new Date().toISOString(), row.id);
    await avisarOutro(row, book, `${comFamilia(bookFamilyName(book))} desfez a ligação entre os dois livros. Nada foi apagado no seu livro.`);
    res.json({ ok: true });
  });
  app.get('/_hub/cross-link/family', needHubSecret, async (req, res) => {
    const book = String(req.query.book || ''), person = String(req.query.person || '');
    const row = db.prepare("SELECT * FROM cross_links WHERE status='confirmed' AND ((from_book=? AND from_person=?) OR (to_book=? AND to_person=?)) ORDER BY id DESC").get(book, person, book, person);
    if (!row) return res.status(404).json({ error: 'Esta pessoa não tem ligação confirmada com outro livro.' });
    const level = Math.min(row.from_level, row.to_level), mine = row.from_book === book && row.from_person === person;
    if (level < 1) return res.status(403).json({ error: 'Os administradores das duas famílias ainda não abriram os nomes.' });
    const otherBook = mine ? row.to_book : row.from_book, otherPerson = mine ? row.to_person : row.from_person;
    const r = await callBook(otherBook, 'GET', `/api/_internal/person/${encodeURIComponent(otherPerson)}/family?level=${level}${req.query.ids === '1' ? '&ids=1' : ''}`).catch(() => ({ status: 503 }));
    if (r.status !== 200) return res.status(r.status === 404 ? 404 : 503).json({ error: r.status === 404 ? 'Esta pessoa não está mais no outro livro.' : 'O outro livro não respondeu agora. Tente de novo em alguns segundos.' });
    const extra = {};
    if (req.query.ids === '1') { // para achar os repetidos: quem do outro livro já tem ligação com este, e os pares já recusados
      const entre = db.prepare('SELECT * FROM cross_links WHERE (from_book=? AND to_book=?) OR (from_book=? AND to_book=?)').all(book, otherBook, otherBook, book);
      const par = l => { const la = l.to_person || JSON.parse(l.data || '{}').toPerson || ''; return l.from_book === book ? [l.from_person, la] : [la, l.from_person]; };
      extra.usados = entre.filter(l => ['pending', 'confirmed'].includes(l.status)).map(l => par(l)[1]).filter(Boolean);
      extra.recusados = entre.filter(l => l.status === 'rejected').map(par);
    }
    res.json({ family: comFamilia(bookFamilyName(otherBook)), level, ...r.body, ...extra });
  });
  // Ligação confirmada de uma pessoa específica (usado para buscar a ascendência dela).
  app.get('/_hub/cross-link/for', needHubSecret, (req, res) => {
    const book = String(req.query.book || ''), person = String(req.query.person || '');
    const row = db.prepare("SELECT * FROM cross_links WHERE status IN ('pending','confirmed') AND ((from_book=? AND from_person=?) OR (to_book=? AND to_person=?)) ORDER BY status='confirmed' DESC, id DESC").get(book, person, book, person);
    if (!row) return res.json({ found: false });
    const mine = row.from_book === book && row.from_person === person;
    const otherBook = mine ? row.to_book : row.from_book, otherPerson = mine ? row.to_person : row.from_person;
    res.json({ found: true, status: row.status, ficha: !!(row.from_ficha && row.to_ficha), level: Math.min(row.from_level, row.to_level), other: otherPerson ? { book: otherBook, person: otherPerson, family: bookFamilyName(otherBook) } : null });
  });
}

// ---------- páginas ----------
// 'no-cache': o navegador sempre confere se há versão nova (rápido, usa ETag), então atualizações aparecem na hora.
// Página principal e manifesto com a marca do .env (BRAND_NAME, BRAND_LINE, BRAND_SLOGAN, FAMILY_SUBTITLE).
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let indexHtml = null;
// "Ocê é fi dequem?": o nome da marca dentro da frase ganha destaque
const sloganHtml = () => { const n = BRAND.name.toLowerCase(), s = escHtml(BRAND.slogan), i = s.toLowerCase().lastIndexOf(n); return i < 0 ? s : s.slice(0, i) + `<b class="sloganword">${s.slice(i, i + n.length)}</b>` + s.slice(i + n.length); };
function sendIndex(req, res) {
  if (!indexHtml || process.env.NODE_ENV === 'development') indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
  const html = indexHtml.replace(/\{\{BRAND_NAME\}\}/g, escHtml(BRAND.name)).replace(/\{\{BRAND_LINE\}\}/g, escHtml(BRAND.line))
    .replace(/\{\{BRAND_SLOGAN\}\}/g, sloganHtml()).replace(/\{\{FAMILY\}\}/g, escHtml(familyName())).replace(/\{\{BASE\}\}/g, BASE);
  res.set('Cache-Control', 'no-cache').type('html').send(html);
}
// Endereço principal do site (fora de um livro): quem ainda não entrou vê a página de entrada (/comecar);
// quem já entrou, ou é visitante pelo link da família, vê a árvore. Entrar fica em /entrar.
// Endereços com ?parâmetros (avisos, chave) continuam no app. Na primeira instalação, a conta do
// administrador também se cria em /entrar.
let comecarHtml = null;
function sendHome(req, res) {
  const fresh = !req.user && !req.guest && !Object.keys(req.query).length;
  if (!BOOK_CODE && fresh) {
    // A página de entrada pode aparecer no Google (escolha do Leo, dez/2026). A árvore, não: ela só abre depois de entrar.
    if (!comecarHtml || process.env.NODE_ENV === 'development') comecarHtml = fs.readFileSync(path.join(__dirname, 'public', 'comecar.html'), 'utf8');
    return res.set({ 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'index, follow' }).type('html')
      .send(comecarHtml.replace('</head>', `<link rel="canonical" href="${escHtml(baseUrl(req))}/">\n</head>`));
  }
  sendIndex(req, res);
}
// Blog de dicas: só no site principal, aberto para todos (src/blog.js).
if (!BOOK_CODE) ({ passe: blogPasse, sair: blogSair } = require('./src/blog').montar({ app, db, dataDir: DATA_DIR, sharp, needAdmin, siteUrl: baseUrl, maxMb: MAX_UPLOAD_MB, log, dominioComum: dominioDaEscolha, contato: () => legal().email }));
app.get(['/', '/index.html'], sendHome);
app.get(['/entrar', '/entrar/'], sendIndex);
const icone = nome => `/brand/${nome}?v=${versaoDe('brand/' + nome)}`;
app.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').set('Cache-Control', 'no-cache').send(JSON.stringify({
  name: `${BRAND.name} · ${BRAND.line}`, short_name: BRAND.name, start_url: BASE + '/', scope: BASE + '/', display: 'standalone',
  background_color: '#F8EFE6', theme_color: '#F8EFE6', lang: 'pt-BR',
  icons: [
    { src: icone('icon-192.png'), sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: icone('icon-512.png'), sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: icone('icon-maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ]
}, null, 2)));
// Aviso de cookies e Google Analytics, com o código da conta (GA_ID). Sem GA_ID o arquivo não faz nada.
let cookiesJs = null;
// O site e o blog (DOMAIN e BLOG_HOST) dividem a mesma escolha: ela fica também num cookie do domínio comum
// (ex.: dequem.com.br e blog.dequem.com.br -> .dequem.com.br), para a pessoa responder uma vez só.
function dominioDaEscolha(req) {
  const limpa = h => String(h || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const d = limpa(process.env.DOMAIN), b = limpa(process.env.BLOG_HOST), h = limpa(req.headers.host);
  if (!d || !b || (h !== d && h !== b)) return '';
  const pd = d.split('.').reverse(), pb = b.split('.').reverse(), comum = [];
  for (let i = 0; i < Math.min(pd.length, pb.length) && pd[i] === pb[i]; i++) comum.unshift(pd[i]);
  const dom = comum.join('.');
  return comum.length >= 2 && /^[a-z0-9.-]+$/.test(dom) ? dom : '';
}
app.get('/cookies.js', (req, res) => {
  if (!cookiesJs || process.env.NODE_ENV === 'development') cookiesJs = fs.readFileSync(path.join(__dirname, 'public', 'cookies.js'), 'utf8');
  res.type('application/javascript').set('Cache-Control', 'no-cache').send(cookiesJs.replace("'{{GA_ID}}'", `'${GA_ID}'`).replace("'{{DOMINIO}}'", `'${dominioDaEscolha(req)}'`));
});
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', setHeaders: res => res.set('Cache-Control', 'no-cache') }));
// Mapa: a biblioteca Leaflet, servida daqui mesmo (nada de script de outro site).
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist'), { setHeaders: res => res.set('Cache-Control', 'public, max-age=86400') }));
app.get('/familia/:token', (req, res) => {
  const current = getSetting('family_link'), t = String(req.params.token);
  if (current && t.length === current.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(current))) {
    res.setHeader('Set-Cookie', `${CK('fam')}=${current}; HttpOnly; SameSite=Lax; Path=${CPATH}; Max-Age=${GUEST_DAYS * 86400}${COOKIE_SECURE ? '; Secure' : ''}`);
    return res.redirect(302, BASE + '/');
  }
  res.redirect(302, BASE + '/?link=invalido');
});
// Código de livro que não existe: volta para a entrada com um aviso.
if (!BOOK_CODE) app.get(/^\/[A-Za-z0-9]{5}\/?$/, (req, res) => res.redirect(302, '/?livro=naoencontrado'));
// O Google só olha a página de entrada, os termos e o blog (no site principal). A árvore e os livros das famílias ficam fora da busca.
// "/$" é só o endereço / (quem não entrou vê a página de entrada; a árvore só abre depois de entrar).
const ROBOTS_ENTRADA = 'Allow: /$\nAllow: /termos$\nAllow: /style.css\nAllow: /theme.js\nAllow: /cookies.js\nAllow: /comecar.js\nAllow: /fonts/\nAllow: /brand/\n';
app.get('/robots.txt', (req, res) => res.type('text/plain').send(BOOK_CODE ? 'User-agent: *\nDisallow: /\n'
  : process.env.BLOG_HOST ? `User-agent: *\n${ROBOTS_ENTRADA}Disallow: /\n` // o blog tem endereço próprio, com o seu robots.txt
  : `User-agent: *\n${ROBOTS_ENTRADA}Allow: /blog\nDisallow: /blog/escrever\nDisallow: /\n\nSitemap: ${baseUrl(req)}/sitemap.xml\n`));
app.get(/^\/((convite|senha)\/[\w-]+)?$/, sendIndex);
app.use('/api', (req, res) => res.status(404).json({ error: 'Não encontrado.' }));
// Erros: resposta simples, sem detalhes internos.
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Dados grandes demais.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Pedido inválido.' });
  console.error(err);
  res.status(500).json({ error: 'Erro no servidor. Tente de novo.' });
});

app.locals.sendDigest = sendDigest; // usado nos testes
app.locals.books = books;
if (require.main === module) {
  setInterval(() => { try { sendDigest(); } catch (e) { console.error('resumo:', e.message); } }, 5 * 60e3);
  setInterval(() => { juntarDoDia().catch(() => {}); }, 30 * 60e3);
  if (typeof PORT === 'string') try { fs.unlinkSync(PORT); } catch { /* não existia */ }
  app.listen(PORT, () => {
    console.log(BOOK_CODE ? `Livro ${BOOK_CODE} aberto (dados em ${DATA_DIR})` : `Árvore da Família rodando em http://localhost:${PORT} (dados em ${DATA_DIR})`);
    if (process.send) process.send('pronto');
    if (BOOK_CODE) try { sendDigest(); } catch (e) { console.error('resumo:', e.message); } // o livro pode ter ficado dormindo à meia-noite
  });
  if (books) books.startTimers();
}
module.exports = { app, db };
