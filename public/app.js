'use strict';
(() => {
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const kinOpen = new Set(); // seções de tios/primos que a pessoa deixou abertas
let me = null, people = {}, notes = [], files = [], media = [], versions = [], cozinha = [], relatoLinks = [], crossLinks = {}, userNames = {}, focus = null, editing = null, ctx = {};
const P = id => (id && people[id]) ? people[id] : null;
const canWrite = () => !!me && (me.role === 'member' || me.role === 'admin');
const isGuest = () => !!me && me.role === 'guest';
const canContribute = () => !!me && !isGuest();
const isSelfP = p => !!p && !!me && !!me.personId && me.personId === p.id;
// Quem cadastrou perde a edição quando a própria pessoa assume a ficha (conta ligada e confirmada).
const ownsP = p => !!p && canWrite() && (me.role === 'admin' || (p.createdBy != null && p.createdBy === me.id && (!p.managedBy || p.managedBy === me.id)));
// Editar: quem criou, o administrador, a própria pessoa e, se já faleceu, os parentes diretos (kinEdit vem do servidor).
const canEdit = p => ownsP(p) || (isSelfP(p) && !isGuest()) || (!!p && !!p.kinEdit);
const y4 = s => (String(s || '').match(/\d{4}/) || [''])[0];
const isDead = p => !!(p.death || p.deathPlace || (y4(p.birth) && +y4(p.birth) <= 1915));
const yr = p => { const b = y4(p.birth), d = y4(p.death), out = []; if (b) out.push('★\uFE0E ' + b); if (isDead(p)) out.push(d ? '✝\uFE0E ' + d : '✝\uFE0E'); return out.join('  ') || '—'; };
const dn = (p, n = p.name) => n + (isDead(p) ? '\u00a0✝\uFE0E' : '');
// Primeiro nome: o campo próprio ou a primeira palavra do nome completo.
const firstName = p => (p.given || '').trim() || String(p.name).split(' ')[0];
// Nome curto: primeiro nome + último sobrenome (ex.: Maria Wilsa Duarte).
const shortName = p => { const f = firstName(p), w = String(p.name).trim().split(/\s+/), last = w[w.length - 1]; return w.length > 1 && !f.split(' ').includes(last) ? f + ' ' + last : f; };
// Apelidos de parentesco dependem de quem vê: "Vó Floripes" só para os netos, "Tia Fulô" só para os sobrinhos.
// Para os outros, mostra o apelido sem o parentesco ("Floripes", "Fulô"). Padrinho, Madrinha etc. ficam sempre.
const GRAN = /^(av[óô]|v[óô]|vov[óô])\s+/i, UNCLE = /^(tio|tia|titio|titia)\s+/i;
function isGrandOf(p, r) { return [r.fatherId, r.motherId].some(id => P(id) && (P(id).fatherId === p.id || P(id).motherId === p.id)); }
function isUncleOf(p, r) {
  const parents = [r.fatherId, r.motherId].filter(id => P(id));
  const sibs = new Set(parents.flatMap(id => siblingsOf(id).map(q => q.id)));
  return sibs.has(p.id) || [...sibs].some(id => spousesOf(id).includes(p.id));
}
function nickOf(p) {
  const n = String(p.nick || '').trim(), g = n.match(GRAN), u = n.match(UNCLE), m = g || u; if (!m) return n;
  const r = P(rootPerson());
  if (r && (g ? isGrandOf(p, r) : isUncleOf(p, r))) return n;
  const rest = n.slice(m[0].length); return norm(rest) === norm(firstName(p)) ? '' : rest;
}
const callName = p => nickOf(p) || firstName(p);
// Todos os apelidos: o principal e os outros (um por linha). Sem apelido: [''].
const outrosApelidos = p => String(p.nicks || '').split('\n').map(x => x.trim()).filter(Boolean);
const apelidos = p => { const l = [p.nick, ...outrosApelidos(p)].map(x => String(x || '').trim()).filter(Boolean); return l.length ? l : ['']; };
const byName = (a, b) => norm(a.name).localeCompare(norm(b.name));
// Tipo da relação entre duas pessoas: fica na ficha de quem aponta para o outro em spouseId
// (quem teve mais de uma família: cada outro cônjuge aponta para a pessoa, com o tipo, a data e o lugar daquela união).
const sps0 = p => spousesOf(p.id);
const REL = { '': 'Casados', amigados: 'Amigados', companheiros: 'Companheiros', filhos: 'Tiveram filhos juntos' };
function uniao(a, b) {
  const pa = P(a), pb = P(b), da = pa && pa.spouseId === b ? pa : null, db = pb && pb.spouseId === a ? pb : null;
  const src = [da, db].filter(Boolean), dado = src.find(x => x.marriage || x.marriagePlace) || src[0] || {};
  const rel = (src.find(x => x.relation && x.relation !== 'solteiro') || {}).relation || '';
  return { rel, label: REL[rel], date: dado.marriage || '', place: dado.marriagePlace || '' };
}
const childrenOf = id => Object.values(people).filter(p => p.fatherId === id || p.motherId === id);
const spousesOf = id => {
  const s = new Set(), p = P(id); if (p?.spouseId && P(p.spouseId)) s.add(p.spouseId);
  for (const q of Object.values(people)) if (q.spouseId === id) s.add(q.id);
  for (const c of childrenOf(id)) { const o = c.fatherId === id ? c.motherId : c.fatherId; if (o && P(o)) s.add(o); }
  s.delete(id); return [...s];
};
// Pessoa de quem está vendo: a ligada à conta; visitantes e contas sem ligação começam pela pessoa do administrador.
const myPerson = () => (me && P(me.personId)) ? me.personId : '';
const rootPerson = () => myPerson() || (P(defaultPerson) ? defaultPerson : '');
// Família de alguém: antepassados, todos os descendentes deles (irmãos, tios, primos, filhos, netos) e os cônjuges.
function familyOf(root) {
  if (!P(root)) return null;
  const kids = {};
  for (const q of Object.values(people)) for (const par of [q.fatherId, q.motherId]) if (par) (kids[par] ||= []).push(q.id);
  const anc = new Set(), st = [root];
  while (st.length) { const id = st.pop(); if (!id || anc.has(id) || !P(id)) continue; anc.add(id); st.push(P(id).fatherId, P(id).motherId); }
  const fam = new Set(), q = [...anc];
  while (q.length) { const id = q.pop(); if (fam.has(id)) continue; fam.add(id); q.push(...(kids[id] || [])); }
  for (const id of [...fam]) for (const sp of spousesOf(id)) fam.add(sp);
  return fam;
}
let showAll = false, listaAberta = false; // a lista de pessoas chega fechada; abre quem quiser (pedido do Leo, 22/12/2026)
const siblingsOf = id => { const p = P(id); if (!p) return []; return Object.values(people).filter(q => q.id !== id && ((p.fatherId && q.fatherId === p.fatherId) || (p.motherId && q.motherId === p.motherId))); };
const who = id => id == null ? 'Registro inicial' : (userNames[id] || 'alguém da família');
const fmtDate = s => { try { return new Date(s).toLocaleDateString('pt-BR'); } catch { return ''; } };

// Livro por código (ex.: /K7P2Q): tudo do livro fica debaixo desse endereço.
const BASE = (m => m && /^\/[A-Z0-9]{4,8}$/.test(m.content) ? m.content : '')(document.querySelector('meta[name=book-base]'));
// Cópia pequena da foto (bolinhas e miniaturas): a original, de 2 a 5 MB, só abre quando a pessoa toca nela.
const miniUrl = id => `${BASE}/api/files/${encodeURIComponent(id)}?mini=1`;
const PATH = () => location.pathname.slice(BASE.length) || '/';
async function api(path, opts = {}) {
  if (path.startsWith('/api')) path = BASE + path;
  const o = { credentials: 'same-origin', ...opts };
  if (o.body && !(o.body instanceof FormData)) { o.headers = { 'Content-Type': 'application/json', ...(o.headers || {}) }; o.body = JSON.stringify(o.body); }
  const r = await fetch(path, o);
  let data = {}; try { data = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(data.error || 'Algo deu errado.'); e.status = r.status; e.code = data.code; throw e; }
  const metodo = (o.method || 'GET').toUpperCase();
  if (metodo !== 'GET' && !opts.quieto) avisoPadrao(metodo, path);
  return data;
}

/* ---------- aviso rápido (toast) ----------
   Pedido do Leo (dez/2026): quando alguém ativa uma função, aparece um aviso curto embaixo da tela,
   para a pessoa ver que deu certo. Toda gravação que dá certo mostra um aviso padrão (avisoPadrao);
   onde há um texto melhor, o código chama toast() logo depois, e o texto novo toma o lugar. */
let toastTimer = 0;
function toast(msg, ms = 3500) {
  const t = document.getElementById('toast'); if (!t || !msg) return;
  t.textContent = msg; t.hidden = false; t.classList.remove('sai'); void t.offsetWidth; t.classList.add('entra');
  // Por cima de uma janela aberta, o aviso vai junto para dentro dela (senão ficaria escondido atrás).
  const lugar = () => { const d = [...document.querySelectorAll('dialog[open]')].pop(); const alvo = d || document.body; if (t.parentElement !== alvo) alvo.appendChild(t); };
  lugar(); setTimeout(lugar, 0);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.classList.remove('entra'); t.classList.add('sai'); toastTimer = setTimeout(() => { t.hidden = true; }, 300); }, ms);
}
// Pedidos que não são "ativar uma função" (entrar, sair, marcar avisos como lidos...) não mostram aviso.
// Janela fechou com o aviso dentro: o aviso volta para a página e continua à vista.
document.addEventListener('close', e => { const t = document.getElementById('toast'); if (t && e.target.contains(t)) document.body.appendChild(t); }, true);
const SEM_AVISO = /\/api\/(login|logout|setup|forgot|notifications\/read|me\/accept-terms|me\/delete|invite|reset)/;
function avisoPadrao(metodo, path) {
  if (SEM_AVISO.test(path)) return;
  const p = path.replace(BASE, '');
  const msg =
    /\/notes$/.test(p) ? 'Pronto! Ficou guardado na ficha.' :
    /\/links$/.test(p) ? 'Pronto! Vídeo ou link guardado.' :
    /\/files$/.test(p) ? 'Pronto! Enviado.' :
    /\/versions$/.test(p) ? 'Pronto! Versão guardada.' :
    /\/versions\/[^/]+\/use$/.test(p) ? 'Pronto! Esta versão agora está na ficha.' :
    /\/photo$/.test(p) ? 'Pronto! Foto principal trocada.' :
    /\/(private|public-settings)$/.test(p) ? 'Pronto! Mudou quem pode ver.' :
    /^\/api\/people$/.test(p) && metodo === 'POST' ? 'Pronto! Pessoa adicionada.' :
    /^\/api\/people\/[^/]+$/.test(p) && metodo === 'PUT' ? 'Pronto! Ficha salva.' :
    /\/me\/person$/.test(p) ? 'Pronto! Feito.' :
    /\/password$/.test(p) ? 'Pronto! Senha trocada.' :
    /\/reports$/.test(p) ? 'Denúncia enviada. Obrigado.' :
    /\/audios$/.test(p) ? 'Pronto! Gravação enviada.' :
    /\/admin\/merge$/.test(p) ? 'Pronto! Fichas juntadas.' :
    /\/admin\/audios\/[^/]+\/ficha$/.test(p) ? 'Pronto! Áudio guardado na ficha.' :
    /\/admin\/relatos\/run$/.test(p) ? 'Pronto! Relato passado para a árvore.' :
    /\/cozinha$/.test(p) ? 'Pronto! Guardado na Cozinha e ditados.' :
    /\/fotos-sem-nome$/.test(p) ? 'Pronto! Foto enviada.' :
    /\/fotos-sem-nome\/[^/]+\/respostas$/.test(p) ? 'Obrigado! Resposta enviada.' :
    /\/fotos-sem-nome\/[^/]+\/ligar$/.test(p) ? 'Pronto! Foto posta na ficha.' :
    /\/cross-link\/request$/.test(p) ? 'Pronto! Pedido enviado ao outro livro.' :
    /\/cross-links\/\d+\/decide$/.test(p) ? 'Pronto! Resposta enviada ao outro livro.' :
    /\/me\/soma$/.test(p) ? 'Pronto! Mudou o que aparece no outro livro.' :
    metodo === 'DELETE' ? 'Pronto! Removido.' :
    'Pronto! Feito.';
  toast(msg);
}

/* ---------- entrar / convite / instalação ---------- */
let authMode = 'login', codeSent = false, codeLogin = false, isBook = false, inviteToken = null, resetToken = null, familyName = '', familySuggestion = '', defaultPerson = '';
function showAuth(mode, info = {}) {
  authMode = mode;
  $('#main').hidden = true; $('#auth').hidden = false;
  $('#authFamily').textContent = familyName;
  const f = $('#authForm');
  $('#fName').hidden = mode === 'login' || mode === 'reset';
  f.querySelector('input[name=email]').closest('label').hidden = mode === 'reset';
  f.elements.password.closest('label').hidden = mode === 'code' || mode === 'forgot'; f.elements.password.required = mode !== 'code' && mode !== 'forgot';
  if (mode !== 'code') codeSent = false;
  $('#fCode').hidden = !(mode === 'code' && codeSent); f.elements.code.required = mode === 'code' && codeSent;
  $('#codeSwitch').hidden = !(codeLogin && ['login', 'code'].includes(mode));
  $('#forgotSwitch').hidden = !['login', 'code', 'forgot'].includes(mode);
  $('#forgotBtn').textContent = mode === 'forgot' ? 'Voltar para entrar com senha' : 'Esqueci a senha';
  $('#codeBtn').textContent = mode === 'code' ? 'Entrar com e-mail e senha' : 'Entrar com um código por e-mail, sem senha';
  $('#bookCodeForm').hidden = isBook || mode !== 'login';
  if (mode === 'setup') { const k = new URLSearchParams(location.search).get('chave'); if (k) f.elements.setupKey.value = k; }
  f.elements.email.required = mode !== 'reset';
  $('#fKey').hidden = mode !== 'setup';
  $('#fFamily').hidden = mode !== 'setup'; if (mode === 'setup' && !$('#authForm').elements.family.value) $('#authForm').elements.family.value = familySuggestion;
  $('#fMail').hidden = mode !== 'invite';
  $('#fTerms').hidden = !(mode === 'invite' || mode === 'setup'); $('#fAdult').hidden = $('#fTerms').hidden; $('#authForm').elements.adult.required = !$('#fAdult').hidden; $('#authForm').elements.terms.required = mode === 'invite' || mode === 'setup';
  f.elements.name.required = !['login', 'reset', 'code', 'forgot'].includes(mode);
  f.elements.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('#authBtn').textContent = mode === 'forgot' ? (codeLogin ? 'Mandar o link' : 'Pedir senha nova') : mode === 'code' ? (codeSent ? 'Entrar' : 'Mandar o código') : mode === 'login' ? 'Entrar' : mode === 'reset' ? 'Salvar nova senha' : 'Criar conta';
  $('#authSub').textContent = mode === 'reset' ? `Olá, ${info.name || ''}. Escolha uma senha nova (mínimo 8 caracteres).` : mode === 'setup' ? 'Primeira vez: crie a conta do administrador.' :
    mode === 'invite' ? (info.personName ? `Olá! Você já está na árvore como ${info.personName}. Só falta criar uma senha para ${info.role === 'viewer' ? 'ver' : 'ver e completar'} a árvore da família.` : `Você foi convidado${info.label ? ' (' + info.label + ')' : ''}. Crie sua conta para ${info.role === 'viewer' ? 'ver' : 'ver e completar'} a árvore da família.`) :
    mode === 'forgot' ? (codeLogin ? 'Escreva o seu e-mail. Mandamos um link para você criar uma senha nova (vale 1 hora).' : 'Escreva o e-mail da sua conta. O administrador da árvore recebe o pedido e manda para você um link de senha nova (por WhatsApp, por exemplo).') :
    mode === 'code' ? (codeSent ? 'Se o e-mail tiver conta aqui, o código chegou nele (olhe também no spam). Ele vale 10 minutos.' : 'Escreva o seu e-mail. Mandamos um código de 6 números para você entrar.') :
    'Entre com seu e-mail e senha.';
  $('#authHelp').hidden = !['login', 'code'].includes(mode);
  $('#authNew').hidden = mode !== 'login' || isBook;
  $('#authErr').textContent = '';
}
$('#authForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, body = { name: f.elements.name.value, email: f.elements.email.value, password: f.elements.password.value, setupKey: f.elements.setupKey.value, family: f.elements.family.value, terms: f.elements.terms.checked, adult: f.elements.adult.checked, emailUpdates: f.elements.emailUpdates.checked };
  $('#authErr').textContent = '';
  try {
    if (authMode === 'forgot') { await api('/api/forgot', { method: 'POST', body: { email: body.email } }); $('#authSub').textContent = codeLogin ? 'Se o e-mail tiver conta aqui, o link chegou nele. Olhe também no spam.' : 'Pedido enviado. Se o e-mail tiver conta aqui, o administrador vai mandar um link de senha nova para você.'; return; }
    if (authMode === 'code' && !codeSent) { await api('/api/login/code', { method: 'POST', body: { email: body.email } }); codeSent = true; showAuth('code'); f.elements.code.focus(); return; }
    if (authMode === 'code') await api('/api/login/code/verify', { method: 'POST', body: { email: body.email, code: f.elements.code.value } });
    else if (authMode === 'login') await api('/api/login', { method: 'POST', body });
    else if (authMode === 'setup') await api('/api/setup', { method: 'POST', body });
    else if (authMode === 'reset') await api('/api/reset/' + encodeURIComponent(resetToken), { method: 'POST', body: { password: body.password } });
    else await api('/api/invites/' + encodeURIComponent(inviteToken), { method: 'POST', body });
    if (authMode === 'invite' || authMode === 'reset' || authMode === 'setup') history.replaceState(null, '', BASE + '/');
    start();
  } catch (err) { $('#authErr').textContent = err.message; }
});

$('#forgotBtn').addEventListener('click', () => { const em = $('#authForm').elements.email.value; showAuth(authMode === 'forgot' ? 'login' : 'forgot'); $('#authForm').elements.email.value = em; });
$('#codeBtn').addEventListener('click', () => { const em = $('#authForm').elements.email.value; showAuth(authMode === 'code' ? 'login' : 'code'); $('#authForm').elements.email.value = em; });
$('#bookCodeForm').addEventListener('submit', e => {
  e.preventDefault(); const c = e.target.elements.code.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length === 5) location.href = '/' + c; else $('#authErr').textContent = 'O código do livro tem 5 letras e números (ex.: K7P2Q).';
});

// Aviso para quem pediu acesso neste aparelho.
function showRequest(r) {
  const n = $('#notice'), msg = !r ? '' :
    r.status === 'pending' ? 'Seu pedido para participar está aguardando a aprovação do administrador.' :
    r.status === 'approved' ? (r.mailed ? `<b>Seu pedido foi aprovado!</b> Enviamos um e-mail para ${esc(r.email)}. Abra e toque no link para criar a sua senha. Se não encontrar, olhe na pasta de spam.` : '<b>Seu pedido foi aprovado!</b> O administrador vai te mandar o link para criar a sua senha.') :
    r.status === 'rejected' ? 'Seu pedido não foi aprovado. Se achar que é um engano, fale com o administrador.' :
    r.status === 'cancelled' ? 'Seu pedido foi cancelado. Se achar que é um engano, fale com o administrador.' : '';
  n.innerHTML = msg; n.hidden = !msg;
}
async function start() {
  const st = await api('/api/status');
  if (st.hubUrl) $('#comecarLink').href = st.hubUrl.replace(/\/$/, '') + '/comecar';
  codeLogin = !!st.codeLogin; isBook = !!st.book;
  familyName = st.familyName || familyName; familySuggestion = st.familySuggestion || ''; defaultPerson = st.defaultPerson || '';
  showRequest(st.request);
  document.title = (st.brand ? st.brand.name : document.title.split(' · ')[0]) + ' · ' + familyName; $('#hsub').textContent = familyName;
  const rm = PATH().match(/^\/senha\/([\w-]+)/);
  if (rm) {
    resetToken = rm[1];
    try { const info = await api('/api/reset/' + encodeURIComponent(resetToken)); return showAuth('reset', info); }
    catch (err) { history.replaceState(null, '', BASE + '/'); showAuth('login'); $('#authErr').textContent = err.message; return; }
  }
  const m = PATH().match(/^\/convite\/([\w-]+)/);
  if (m && !st.user) {
    inviteToken = m[1];
    try { const info = await api('/api/invites/' + encodeURIComponent(inviteToken)); showAuth('invite', info); const em = $('#authForm').elements.email; em.value = info.email || ''; em.readOnly = !!info.email; if (info.name) $('#authForm').elements.name.value = info.name; showRequest(null); return; }
    catch (err) { showAuth('login'); $('#authErr').textContent = err.message; return; }
  }
  if (st.needsSetup) return showAuth('setup');
  if (!st.user) { showAuth('login'); if (/livro=naoencontrado/.test(location.search)) { $('#authErr').textContent = 'Não achamos um livro com esse código. Confira as letras e os números.'; history.replaceState(null, '', '/'); }
    if (/link=invalido/.test(location.search)) { $('#authErr').textContent = 'Este link da família não funciona mais. Peça o link novo a quem te enviou.'; history.replaceState(null, '', BASE + '/'); } return; }
  // Veio de um rascunho do blog ("entre na sua conta"): depois de entrar, volta para o texto.
  { const v = new URLSearchParams(location.search).get('volta'); if (!BASE && v && /^\/blog\/(comentar\/)?[\w-]+$/.test(v)) { location.replace(v); return; } }
  if (m || /^\/entrar\/?$/.test(PATH())) history.replaceState(null, '', BASE + '/');
  me = st.user;
  // A página aparece só depois de a árvore estar desenhada e as letras do site carregadas:
  // assim nada "pula" de lugar enquanto a pessoa vai tocar num botão. O espaço já é calculado
  // por baixo (visibility), então as medidas da árvore continuam certas.
  $('#auth').hidden = true; $('#main').classList.add('abrindo'); $('#main').hidden = false;
  if (st.needsTerms && !isGuest()) $('#termsdlg').showModal();
  $('#whoami').textContent = me.name;
  $('#adminBtn').hidden = me.role !== 'admin';
  $('#relBtn').hidden = !canWrite();
  $('#pwBtn').hidden = isGuest();
  $('#notifBtn').hidden = isGuest();
  if (!isGuest()) loadNotifCount();
  $('#askBtn').hidden = !isGuest();
  { const n = (st.pendingRequests || 0) + (st.inboxNew || 0) + (st.suggestions || 0) + (st.bookRequests || 0) + (st.crossLinks || 0) + (st.reports || 0); $('#adminBtn').textContent = n ? `Administrar (${n})` : 'Administrar'; menuSinal(); }
  $('#howBtn').hidden = isGuest();
  $('#addBtn').hidden = !canWrite();
  $('#mFamilia').hidden = isGuest();
  $('#efArvore').hidden = $('#efMapa').hidden = isGuest();
  $('#livroLink').href = BASE + '/livro';
  $('.asec[data-sec="blog"]').hidden = isBook; // o blog é só do site principal
  // A pergunta da semana e o número de fotos sem nome entram antes de a página aparecer: assim nada pula.
  try { await load(); await Promise.race([Promise.all([document.fonts?.ready, loadPergunta(), loadFotos()]), new Promise(r => setTimeout(r, 1500))]); }
  finally { $('#main').classList.remove('abrindo'); }
  if (me.role === 'admin' && st.crossLinks) pedidoDeLigacao().catch(() => {});
}

async function load() {
  try {
    const d = await api('/api/tree');
    people = Object.fromEntries(d.people.map(p => [p.id, p]));
    notes = d.notes; files = d.files; media = d.media || []; versions = d.versions || []; cozinha = d.cozinha || []; relatoLinks = d.relatoLinks || []; crossLinks = d.crossLinks || {}; laCache = {};
    userNames = Object.fromEntries(d.users.map(u => [u.id, u.name]));
    me = d.me;
    const n = d.people.length;
    $('#status').textContent = `${n} pessoas na árvore. ` + (isGuest() ? 'Você está vendo pelo link da família: das pessoas vivas aparecem só o nome e as ligações. Para deixar lembranças ou fotos, peça um convite ao administrador.' : canWrite() ? 'Você pode adicionar pessoas, informações e documentos; só altera o que você mesmo adicionou.' : 'Você pode ver a árvore e deixar lembranças, fotos, vídeos e links.');
    renderAll();
  } catch (err) {
    if (err.status === 401) return start();
    $('#status').textContent = 'Não foi possível carregar a árvore: ' + err.message;
  }
}

// Caminho percorrido: o botão "Voltar" e o voltar do celular desfazem um passo de cada vez (usam o mesmo histórico).
const trail = [];
let firstFocus = null;
function setFocus(id, back) {
  if (!P(id)) return;
  if (!firstFocus) firstFocus = focus || id;
  if (!back && focus && focus !== id) { trail.push(focus); if (trail.length > 100) trail.shift(); history.pushState({ arvore: true }, '', '#' + id); }
  else if (location.hash !== '#' + id) history.replaceState(history.state, '', '#' + id);
  const changed = focus && focus !== id;
  focus = id;
  smoothRender(changed);
}
// Troca de pessoa com transição suave: os cartões que continuam na árvore deslizam para o lugar novo
// (a mãe sobe para o topo, os avós dela aparecem embaixo) e a ficha se renova com um leve esmaecer.
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function smoothRender(changed) {
  if (!changed || reduceMotion()) { renderAll(); return; }
  if (document.startViewTransition) { document.startViewTransition(() => renderAll()); return; }
  renderAll();
  for (const el of [$('#fig'), $('#slip'), $('#kin')]) { el.classList.remove('fadein'); void el.offsetWidth; el.classList.add('fadein'); }
}
function goBack() {
  if (history.state && history.state.arvore) { history.back(); return true; } // o popstate faz o resto
  while (trail.length) { const id = trail.pop(); if (P(id) && id !== focus) { setFocus(id, true); return true; } }
  return false;
}
function go(id) { setFocus(id); $('#fig').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }
addEventListener('popstate', () => {
  const h = decodeURIComponent(location.hash.slice(1)), id = P(h) ? h : firstFocus;
  if (!P(id) || id === focus) return;
  if (trail[trail.length - 1] === id) trail.pop();
  setFocus(id, true);
});

/* ---------- gráfico de antepassados ---------- */
const fig = $('#fig');
const isMobile = () => innerWidth < 700;
// No celular a Pergunta da semana fica logo depois da árvore (assim a árvore aparece na primeira tela);
// no computador, no topo, logo abaixo da busca.
const celMQ = matchMedia('(max-width: 699px)');
function lugarPergunta() { const pg = $('#pergunta'), alvo = celMQ.matches ? $('#perguntaCel') : $('#perguntaTopo'); if (pg && alvo && pg.parentElement !== alvo) alvo.appendChild(pg); }
lugarPergunta(); celMQ.addEventListener('change', lugarPergunta);
// Árvore de cima para baixo: a pessoa procurada no topo e os antepassados descendo.
// Celular: sempre 3 gerações. Computador: 3, 4 ou 5.
const vtName = id => String(id).replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^(\d)/, '_$1');
function drawChart(cresce) {
  cresce = cresce && !(cresce instanceof Event) ? cresce : {}; // altura a mais por geração, medida depois de desenhar (nada de nome ou data cortados)
  const mob = isMobile();
  $('#gensWrap').hidden = mob;
  const G = mob ? 3 : +$('#gens').value, p = P(focus);
  if (!p) { fig.innerHTML = '<p class="none" style="padding:20px 0">Nenhuma pessoa selecionada.</p>'; fig.style.cssText = ''; return; }
  $('#chartTitle').textContent = 'Antepassados de ' + callName(p);
  const slots = 2 ** (G - 1), M = mob ? 4 : 8, GX = mob ? 6 : 10;
  const avail = (fig.parentElement.clientWidth || innerWidth) - 2;
  const CW = Math.max(mob ? 78 : 104, Math.min(200, Math.floor((avail - 2 * M) / slots) - GX));
  const CH = mob ? 118 : 84, RH = CH + (mob ? 46 : 54), TOP = mob ? 4 : 22;
  const PW = Math.min(avail - 2 * M, mob ? 230 : 300), PH = mob ? 90 : 92;
  const W = Math.max(slots * (CW + GX) + 2 * M, avail);
  // Cada geração tem a sua altura: se algum cartão precisa de mais espaço (foto em cima do nome, nome comprido),
  // a fileira inteira cresce (cresce[g]).
  const hOf = g => (g === 0 ? PH : CH) + (cresce[g] || 0), GAP = mob ? 46 : 54;
  const rowY = g => { let y = TOP; for (let k = 0; k < g; k++) y += hOf(k) + GAP; return y; };
  const H = rowY(G - 1) + hOf(G - 1) + 12;
  fig.style.cssText = `--cw:${CW}px;width:${W}px;height:${H}px`;
  const labels = ['', 'Pais', 'Avós', 'Bisavós', 'Tataravós'];
  let html = '', lines = ''; const vtSeen = new Set();
  if (!mob) for (let g = 1; g < G; g++) html += `<div class="gen" style="left:${M}px;top:${rowY(g) - 20}px">${labels[g]}</div>`;
  // Antepassado que só está no livro ligado: cartão tracejado, que abre a família de lá.
  const placeLa = (x, g, i, dono, cx0, cy0, caminho) => {
    const h = hOf(g), cx = (i + .5) * (W - 2 * M) / 2 ** g + M, y = rowY(g), mid = cy0 + (y - cy0) / 2, dead = !!x.death;
    lines += `<path d="M${cx0} ${cy0}V${mid}H${cx}V${y}" fill="none" stroke="currentColor" stroke-opacity=".35" stroke-width="1.5" stroke-dasharray="4 4"/>`;
    html += `<button type="button" class="card td la" data-xlfam="${esc(dono)}" data-caminho="${caminho}" data-g="${g}" style="left:${cx - CW / 2}px;top:${y}px;width:${CW}px;height:${h}px" title="${esc(xfNome(x))}, no ${esc(laDe(crossLinks[dono]))}"><span class="tx"><span class="nm">${esc(x.name ? (mob ? shortName(x) : x.name) : 'Pessoa viva')}${dead ? '<span class="x">\u00a0✝\uFE0E</span>' : ''}</span>${yr(x) !== '—' ? `<span class="meta">${esc(yr(x))}</span>` : ''}<span class="meta">outro livro</span></span></button>`;
    if (g >= G - 1) return;
    if (x.father) placeLa(x.father, g + 1, i * 2, dono, cx, y + h, caminho + 'f');
    if (x.mother) placeLa(x.mother, g + 1, i * 2 + 1, dono, cx, y + h, caminho + 'm');
  };
  const place = (id, g, i, childId, role, cx0, cy0) => {
    const n = 2 ** g, w = g === 0 ? PW : CW, h = hOf(g);
    const cx = g === 0 ? W / 2 : (i + .5) * (W - 2 * M) / n + M, y = rowY(g), x = cx - w / 2;
    const q = P(id); if (!q && !(childId && canWrite())) return;
    if (g > 0) { const mid = cy0 + (y - cy0) / 2; lines += `<path d="M${cx0} ${cy0}V${mid}H${cx}V${y}" fill="none" stroke="currentColor" stroke-opacity=".35" stroke-width="1.5"/>`; }
    if (q) {
      // Foto em cima do nome (escolha do Leo, 17/12/2026); a fileira cresce para o nome e a data caberem inteiros.
      const av = fotoMini(q) ? `<img class="av" src="${esc(fotoMini(q))}" alt="" loading="lazy">` : '';
      const meta = q.living ? '—' : [yr(q), g === 0 ? q.birthPlace : ''].filter(Boolean).join(' · ');
      // Com apelido: apelido em destaque e o nome na segunda linha. Sem apelido: primeiro nome + sobrenome (completo no computador).
      const full = mob && g > 0 ? shortName(q) : (g === 0 || !mob ? q.name : shortName(q));
      const nk = nickOf(q), nm = nk || full, sub = nk ? (mob ? shortName(q) : q.name) : '';
      const mt = mob && g > 0 ? meta.replace(/([★✝]\uFE0E?) /g, '$1') : meta;
      const vt = vtSeen.has(q.id) ? '' : (vtSeen.add(q.id), `view-transition-name:p-${vtName(q.id)};`);
      html += `<button type="button" class="card td${g === 0 ? ' focus main' : ''}${av ? ' comfoto' : ''}" data-id="${esc(q.id)}" data-g="${g}" style="${vt}left:${x}px;top:${y}px;width:${w}px;height:${h}px" title="${esc(q.name)}">${av}<span class="tx"><span class="nm">${esc(nm)}${isDead(q) ? '<span class="x">\u00a0✝\uFE0E</span>' : ''}</span>${sub ? `<span class="fn">${esc(sub)}</span>` : ''}${mt ? `<span class="meta">${esc(mt)}</span>` : ''}</span></button>`;
      if (g < G - 1) {
        const la = P(q.fatherId) && P(q.motherId) ? {} : casalDeLa(novosDeLa(q, 'parents'));
        for (const [k, role, n] of [['fatherId', 'father', 0], ['motherId', 'mother', 1]]) if (!P(q[k]) && la[role]) placeLa(la[role], g + 1, i * 2 + n, q.id, cx, y + h, casalDeLa(laCache[q.id].parents).father === la[role] ? 'f' : 'm'); else place(q[k], g + 1, i * 2 + n, q.id, role, cx, y + h);
      }
    } else {
      html += `<button type="button" class="card td empty" data-add="${role}" data-child="${esc(childId)}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">+ ${role === 'father' ? 'Pai' : 'Mãe'}</button>`;
    }
  };
  place(focus, 0, 0, null, null, 0, 0);
  fig.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true" style="color:var(--ink)">${lines}</svg>` + html;
  const sc = fig.parentElement; sc.scrollLeft = (W - sc.clientWidth) / 2;
  // Mede o que cada cartão precisa (texto e foto) e, se faltar espaço numa geração, desenha de novo com ela maior.
  const falta = {};
  for (const c of fig.querySelectorAll('.card.td[data-g]')) {
    const tx = c.querySelector('.tx'), av = c.querySelector(':scope > .av'); if (!tx) continue;
    const cs = getComputedStyle(c), borda = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    const gap = av ? parseFloat(cs.rowGap) || 0 : 0;
    const precisa = Math.ceil(tx.scrollHeight + (av ? av.offsetHeight + gap : 0) + borda + 2), g = +c.dataset.g;
    if (precisa > c.offsetHeight) falta[g] = Math.max(falta[g] || 0, precisa - hOf(g) + (cresce[g] || 0));
  }
  if (Object.keys(falta).length && !cresce.feito) return drawChart({ ...cresce, ...falta, feito: true });
  // Letras ainda carregando: mede de novo quando chegarem.
  if (document.fonts && document.fonts.status !== 'loaded' && !drawChart.esperando) { drawChart.esperando = true; document.fonts.ready.then(() => { drawChart.esperando = false; drawChart(); }); }
}
fig.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.id) { if (b.dataset.id === focus) $('#slip').scrollIntoView({ behavior: 'smooth', block: 'start' }); else setFocus(b.dataset.id); }
  else if (b.dataset.add) openForm(null, { parentOf: b.dataset.child, parentRole: b.dataset.add });
});
$('#gens').addEventListener('change', () => drawChart());
let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => drawChart(), 150); });

/* ---------- ficha da pessoa ---------- */
const chip = q => `<button type="button" class="chip" data-go="${esc(q.id)}">${esc(dn(q, nickOf(q) ? q.name + ' (' + nickOf(q) + ')' : q.name))}</button>`;
const chips = list => list.length ? `<div class="chips">${list.sort(byName).map(chip).join('')}</div>` : '<p class="none">Ninguém registrado ainda.</p>';
// Selo de ligação com outro livro: pedido pendente, ou confirmado (com a foto pública, se liberada,
// e um link para ver a subida de pais e avós, se a outra família liberou isso também).
function crossBadge(p) {
  const xl = crossLinks[p.id];
  if (!xl) { // o cônjuge está ligado a outro livro, mas esta pessoa não: a família dela só aparece com a ligação dela
    const c = canWrite() ? spousesOf(p.id).map(id => crossLinks[id]).find(x => x?.status === 'confirmed') : null; if (!c) return '';
    return `<p class="hint">O cônjuge desta pessoa está ligado ao livro da família <b>${esc((c.other.family || c.other.book || '').replace(/^fam[ií]lia\s+/i, '') || 'do outro lado')}</b>, mas ela ainda não. Se ela também está lá, peça a ligação: depois que o administrador de lá confirmar, dá para ver os pais e irmãos dela.</p><div class="actions small"><button type="button" data-xlpedir="${esc(c.other.book || '')}">Pedir a ligação desta pessoa</button></div>`;
  }
  const fam = esc((xl.other.family || xl.other.book || '').replace(/^fam[ií]lia\s+/i, '') || 'do outro livro'); // "Família Lopes" já vem escrito assim em alguns livros
  if (xl.status === 'pending') return `<p class="hint">Pedido de ligação enviado para o livro da família ${fam}: aguardando confirmação do administrador de lá.</p>`;
  // O que ainda falta abrir: de quem já faleceu, as histórias e fotos.
  const quer = isDead(p) && !(xl.myFicha && xl.otherFicha), oque = 'as histórias, lembranças e fotos', faltaEu = quer && !xl.myFicha;
  const somar = me?.role === 'admin' && xl.level >= 1 && quer ? `<p class="hint">${faltaEu ? `Para ver também ${oque}, autorize embaixo. O administrador de lá também precisa autorizar.` : `Falta o administrador de lá autorizar ${oque}.`}</p>${faltaEu ? `<div class="actions small"><button type="button" data-xlopc="${xl.baseId || xl.requestId}">Escolher o que passa</button></div>` : ''}` : '';
  const ver = xl.level >= 1 ? `<div class="actions small"><button type="button" data-xlfam="${esc(p.id)}">Ver a família no outro livro</button></div>`
    : me?.role === 'admin' ? `<p class="hint">Para ver os pais, irmãos e outros parentes de ${esc(p.given || p.name.split(' ')[0])} no outro livro, os dois administradores precisam autorizar. ${xl.myLevel >= 1 ? 'Você já autorizou. Falta o administrador de lá.' : `${xl.otherLevel >= 1 ? 'O de lá já autorizou. ' : ''}Falta a sua autorização.`}</p>${xl.myLevel >= 1 ? '' : `<div class="actions small"><button type="button" class="primary" data-xlopc="${xl.requestId}">Ver o que passa e autorizar</button></div>`}` : '';
  return `<div class="xlbadge"><p class="note">Esta pessoa também está na árvore da família <b>${fam}</b>${xl.other.name ? ` (lá: ${esc(xl.other.name)})` : ''}.${xl.other.photoUrl ? ` <img src="${esc(xl.other.photoUrl)}" alt="" style="height:28px;width:28px;border-radius:50%;object-fit:cover;vertical-align:middle">` : ''}${xl.other.ascendPublic ? ` <button type="button" class="link" data-xlascend="${esc(p.id)}">ver também os antepassados dessa família</button>` : ''}</p>${ver}${somar}<div id="xlAscendBox"></div></div>`;
}
function ascendHtml(a) {
  if (!a) return '';
  const line = [a.name, a.birth, a.birthPlace].filter(Boolean).join(' · ');
  return `<li>${esc(line)}${(a.father || a.mother) ? `<ul>${ascendHtml(a.father)}${ascendHtml(a.mother)}</ul>` : ''}</li>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-xlascend]'); if (!b) return;
  const box = $('#xlAscendBox'); box.innerHTML = 'Buscando…';
  try { const r = await api(`/api/cross-link/${encodeURIComponent(b.dataset.xlascend)}/ascendancy`); box.innerHTML = `<ul class="notes">${ascendHtml(r.ascendancy)}</ul>`; }
  catch (err) { box.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-xlpedir]'), p = b && P(focus); if (!p) return;
  const f = $('#xform'); f.reset(); f.elements.toBook.value = b.dataset.xlpedir; f.elements.guessName.value = p.name; $('#xErr').textContent = ''; textoPedido(); f.closest('dialog').showModal();
});
function textoPedido() { $('#xTudo').textContent = me?.role === 'admin' ? 'O seu pedido já vale como a sua autorização. Depois do sim de lá, passam de um livro para o outro: os nomes dos parentes próximos (também dos vivos) e da linhagem inteira, e dos falecidos as datas, os lugares, as histórias e as fotos. Você pode mudar isso em Administrar.' : 'Depois, o administrador do seu livro também autoriza.'; }
// Ficha somada: a pessoa que está nos dois livros junta, na tela, o que cada família sabe. Nada é gravado
// de um livro no outro: o que veio de lá aparece com o nome da família, e some se a ligação for desfeita.
const SOMA_CAMPOS = ['birth', 'birthPlace', 'death', 'deathPlace'];
function somaDe(p) {
  const xl = p && !p.restricted && me && !isGuest() ? crossLinks[p.id] : null;
  if (!xl || xl.status !== 'confirmed') return null;
  const o = xl.other, s = o.soma || {}, tem = new Set([p.nick, ...String(p.nicks || '').split('\n')].map(x => norm(x || '').trim()).filter(Boolean));
  return {
    de: 'livro da família ' + ((o.family || o.book || '').replace(/^fam[ií]lia\s+/i, '') || 'do outro lado'), o,
    nicks: [o.nick, ...String(o.nicks || '').split('\n')].map(x => (x || '').trim()).filter(x => x && !tem.has(norm(x))),
    notes: s.notes && norm(s.notes).trim() !== norm(p.notes || '').trim() ? s.notes : '', memories: s.memories || [], info: s.info || [], photos: (s.photos || []).filter(f => p.photoFileId || f.id !== o.foto) // a que já está na bolinha não se repete
  };
}
// Foto de perfil: a desta árvore; se não tem, a do outro livro (pedido do Leo, 22/12/2026), com o nome de onde veio.
function fotoLa(p) {
  const xl = p && !p.photoFileId && !p.restricted && me && !isGuest() ? crossLinks[p.id] : null, o = xl?.status === 'confirmed' ? xl.other : null; if (!o) return null;
  const u = o.foto ? `${BASE}/api/cross-link/${encodeURIComponent(p.id)}/photo/${encodeURIComponent(o.foto)}` : '';
  return u ? { url: u, mini: u + '?mini=1' } : o.photoUrl && !o.living ? { url: o.photoUrl, mini: o.photoUrl } : null;
}
const fotoMini = p => p.photoFileId ? miniUrl(p.photoFileId) : fotoLa(p)?.mini || '';
// Cópia da ficha com os campos vazios preenchidos pelo outro livro (para ler em voz alta).
function comSoma(p) { const s = somaDe(p); if (!s) return p; const q = { ...p }; for (const k of SOMA_CAMPOS) if (!q[k]) q[k] = s.o[k] || ''; if (!q.notes) q.notes = s.notes; return q; }
// Na própria ficha, a pessoa viva decide sobre as datas dela: quando está ligada, ou quando é antepassada de alguém ligado
// (aí ela aparece na linhagem que o outro livro vê). Fica nos três pontinhos, com as outras permissões (pedido do Leo, 24/12/2026).
function somaViva(p) {
  if (!isSelfP(p) || isDead(p) || p.private) return '';
  let xl = crossLinks[p.id]?.status === 'confirmed' ? crossLinks[p.id] : null, de = '';
  for (const [id, l] of xl ? [] : Object.entries(crossLinks)) if (l.status === 'confirmed' && l.level >= 1) {
    let ger = [P(id)]; for (let n = 0; ger.length && n < 32 && !xl; n++) { ger = ger.flatMap(q => q ? [P(q.fatherId), P(q.motherId)] : []).filter(Boolean); if (ger.some(q => q.id === p.id)) { xl = l; de = `, na linhagem de ${P(id).name}`; } }
    if (xl) break;
  }
  if (!xl) return '';
  return `<div class="somaviva"><p class="note">${me.soma ? `As suas <b>datas, lugares e apelidos</b>${me.somaFoto ? ' e a sua <b>foto de perfil</b>' : ''} aparecem também no ${esc(laDe(xl))}${esc(de)}.` : `Você também aparece no ${esc(laDe(xl))}${esc(de)}. Lá aparece só o seu nome. Quer que apareçam também as suas <b>datas, lugares, apelidos e a foto de perfil</b>?`}</p><div class="actions small">${me.soma && !me.somaFoto ? '<button type="button" class="primary" data-act="soma" data-to="foto">Mostrar também a minha foto</button>' : ''}<button type="button"${me.soma ? '' : ' class="primary"'} data-act="soma" data-to="${me.soma ? 0 : 1}">${me.soma ? 'Parar de mostrar lá' : 'Sim, pode mostrar'}</button></div></div>`;
}
// A família da pessoa em comum, como está no outro livro: só para ver, nada se muda por aqui.
const XF_GRUPOS = [['grandparents', 'Avós'], ['parents', 'Pais'], ['siblings', 'Irmãos'], ['children', 'Filhos'], ['grandchildren', 'Netos']];
let xfTexto = '';
const xfNome = x => x.name || 'Pessoa viva (nome não mostrado)';
const XF_PAR = { grandparents: ['avô', 'avó'], parents: ['pai', 'mãe'], siblings: ['irmão', 'irmã'], children: ['filho', 'filha'], grandchildren: ['neto', 'neta'] };
// A linhagem que veio de lá, em gerações (a mais antiga primeiro). O caminho ("fm" = a mãe do pai) serve para abrir a ficha
// de cada um sem o código dela.
function linhagemDe(r) {
  const out = []; let n = 1, ger = casalDeLa(r.parents); ger = [['f', ger.father], ['m', ger.mother]].filter(([, x]) => x).map(([c, x]) => ({ ...x, path: c, of: r.person.name }));
  while (ger.length) {
    out.unshift([['', 'Pais', 'Avós', 'Bisavós', 'Tataravós'][n] || `Antepassados, ${n} gerações acima`, ger]);
    ger = ger.flatMap(x => [['f', x.father], ['m', x.mother]].filter(([, a]) => a).map(([c, a]) => ({ ...a, path: x.path + c, of: xfNome(x) }))); n++;
  }
  return out;
}
const xfPar = (k, x) => k === 'linhagem' ? '' : /^m/i.test(x.sex) ? XF_PAR[k][0] : /^f/i.test(x.sex) ? XF_PAR[k][1] : '';
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-xlfam]'); if (!b) return;
  const box = $('#xfBody'); $('#xfTitle').textContent = 'A família no outro livro'; box.innerHTML = '<p class="note">Buscando…</p>'; xfTexto = ''; $('#xfdlg').showModal();
  try {
    const r = await api(`/api/cross-link/${encodeURIComponent(b.dataset.xlfam)}/family`), g = XF_GRUPOS.filter(([k]) => r[k].length && !/parents$/.test(k));
    $('#xfTitle').textContent = r.family;
    const antigas = linhagemDe(r), linha = (k, x) => {
      const de = x.of ? (k === 'linhagem' ? (/^f/i.test(x.sex) ? 'mãe de ' : /^m/i.test(x.sex) ? 'pai de ' : 'pai ou mãe de ') : k === 'grandparents' ? 'pai ou mãe de ' : 'filho ou filha de ') + x.of : '';
      const v = [x.birth || x.birthPlace ? 'Nasceu: ' + [x.birth, x.birthPlace].filter(Boolean).join(', ') : '', x.death || x.deathPlace ? 'Faleceu: ' + [x.death, x.deathPlace].filter(Boolean).join(', ') : ''].filter(Boolean).join(' · ');
      const s = [xfPar(k, x), de, v].filter(Boolean).join(' · ');
      return `<li>${esc(xfNome(x))}${s ? `<small>${esc(s)}</small>` : ''}${x.path && x.name ? `<div class="actions small"><button type="button" data-xlant="${x.path}" data-dono="${esc(b.dataset.xlfam)}" aria-expanded="false">Ver a ficha</button></div><div hidden></div>` : ''}</li>`;
    };
    box.innerHTML = `<p>Parentes de <b>${esc(r.person.name)}</b> no outro livro:</p>` + antigas.map(([t, l]) => `<h4>${t} (${l.length})</h4><ul class="notes">${l.map(x => linha('linhagem', x)).join('')}</ul>`).join('') + (g.length ? g.map(([k, t]) => `<h4>${t} (${r[k].length})</h4><ul class="notes">${r[k].map(x => linha(k, x)).join('')}</ul>`).join('') : antigas.length ? '' : '<p class="none">Nenhum parente para mostrar.</p>')
      + '<p class="note">Aqui dá para ver, mas não para mudar. Menores de idade não aparecem.</p>';
    xfTexto = `${r.family}. Parentes de ${r.person.name} no outro livro. ` + [...antigas].reverse().map(([t, l]) => `${t}: ${l.map(xfNome).join(', ')}.`).join(' ') + ' ' + g.map(([k, t]) => `${t}: ${r[k].map(xfNome).join(', ')}.`).join(' ');
    // Veio de um cartão da árvore: já abre a ficha daquele antepassado.
    const alvo = b.dataset.caminho && box.querySelector(`[data-xlant="${b.dataset.caminho}"]`); if (alvo) { alvo.click(); alvo.closest('li').scrollIntoView({ block: 'start' }); }
  } catch (err) { box.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
});
// A ficha de um antepassado de lá: do falecido, tudo o que os dois livros abriram; do vivo, só o que ele mesmo autorizou.
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-xlant]'); if (!b) return;
  const cx = b.closest('li').lastElementChild, abrir = cx.hidden;
  cx.hidden = !abrir; b.setAttribute('aria-expanded', abrir); b.textContent = abrir ? 'Fechar a ficha' : 'Ver a ficha'; if (!abrir) return;
  cx.innerHTML = '<p class="note">Buscando…</p>';
  try {
    const u = `/api/cross-link/${encodeURIComponent(b.dataset.dono)}/antepassado/${b.dataset.xlant}`, a = await api(u), s = a.soma || {};
    const l = (t, v) => v ? `<dt>${t}</dt><dd class="plain">${esc(v)}</dd>` : '', junto = (...v) => v.filter(Boolean).join(', '), lista = (t, v) => v?.length ? `<p class="note"><b>${t}</b></p>${v.map(x => `<p class="plain">${esc(x)}</p>`).join('')}` : '';
    const dl = l('Apelidos', junto(a.nick, ...String(a.nicks || '').split('\n'))) + l('Nascimento', junto(a.birth, a.birthPlace)) + l('Casamento', junto(a.marriage, a.marriagePlace)) + l('Falecimento', junto(a.death, a.deathPlace)) + l('Cor/raça', COLOR[a.color]) + l('Origem/etnia', a.origin) + l('Histórias', s.notes);
    const mais = lista('Lembranças da família', s.memories) + lista('Informações da família', s.info) + (s.photos?.length ? `<div class="docs somafotos">${s.photos.map(f => { const v = `${BASE}${u}/photo/${encodeURIComponent(f.id)}`; return `<div class="doc"><a class="thumb" href="${v}" target="_blank" rel="noopener" style="background-image:url('${v}?mini=1')" aria-label="Abrir a foto${f.caption ? ': ' + esc(f.caption) : ''}"></a><small>${esc(f.caption || '')}</small></div>`; }).join('')}</div>` : '');
    const fp = a.living && a.foto ? `${BASE}${u}/photo/${encodeURIComponent(a.foto)}` : ''; // do falecido, a foto já vem na galeria
    cx.innerHTML = (fp ? `<div class="docs somafotos"><div class="doc"><a class="thumb" href="${fp}" target="_blank" rel="noopener" style="background-image:url('${fp}?mini=1')" aria-label="Abrir a foto"></a></div></div>` : '') + (dl ? `<dl>${dl}</dl>` : '') + mais + (a.living ? `<p class="note">${dl ? 'Pessoa viva. Ela mesma autorizou mostrar estas informações.' : 'Pessoa viva. O resto só aparece se ela mesma autorizar.'}</p>` : dl || mais ? '' : '<p class="none">O outro livro não abriu, ou ainda não tem, outras informações.</p>');
  } catch (err) { cx.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
});
// A família do outro livro direto na árvore e na ficha (pedido do Leo, 22/12/2026: não achava o botão). Vem do outro livro
// na hora, fica só na memória desta página, e aparece tracejada: dá para ver, não para mudar. Quem já está aqui não se repete.
let laCache = {};
const laDe = xl => 'livro da família ' + ((xl.other.family || xl.other.book || '').replace(/^fam[ií]lia\s+/i, '') || 'do outro lado');
function familiaLa(id) {
  const xl = me && !isGuest() ? crossLinks[id] : null;
  if (!xl || xl.status !== 'confirmed' || !(xl.level >= 1)) return null;
  if (!laCache[id]) {
    const guarda = laCache, r = guarda[id] = { esperando: true };
    api(`/api/cross-link/${encodeURIComponent(id)}/family`).then(f => Object.assign(r, f, { ok: true }), e => { r.erro = e.message; }).finally(() => {
      r.esperando = false; if (guarda !== laCache) return;
      drawChart(); if (focus === id) renderRecord();
    });
  }
  return laCache[id];
}
// Parentes de lá que ainda não estão aqui: k = parents, siblings ou children.
function novosDeLa(p, k) {
  const f = familiaLa(p.id); if (!f?.ok) return [];
  const chave = s => norm(s).replace(/\s+/g, ' ').trim(), sexo = x => (x.sex || '')[0] || '';
  const aqui = k === 'parents' ? [P(p.fatherId), P(p.motherId)].filter(Boolean) : k === 'siblings' ? siblingsOf(p.id) : childrenOf(p.id), nomes = new Set(aqui.map(q => chave(q.name)));
  return f[k].filter(x => !(x.name && nomes.has(chave(x.name))) && !(k === 'parents' && (aqui.length > 1 || (sexo(x) === 'm' && P(p.fatherId)) || (sexo(x) === 'f' && P(p.motherId)))));
}
// Pai e mãe de lá, cada um no seu lugar da árvore (quem não tem o sexo preenchido fica no lugar que sobrar).
function casalDeLa(lista) {
  const pai = lista.find(x => /^m/i.test(x.sex)), mae = lista.find(x => /^f/i.test(x.sex)), resto = lista.filter(x => x !== pai && x !== mae);
  return { father: pai || resto.shift() || null, mother: mae || resto.shift() || null };
}
// Versões da família: as guardadas na tabela e as antigas que vieram dos relatos em nota
// ("Outra versão de nascimento: 1947 (fonte). Mantido "1946"."). Nada é descartado.
const VFIELD = { birth: 'Nascimento', birth_place: 'Local de nascimento', death: 'Falecimento', death_place: 'Local de falecimento', marriage: 'Casamento', marriage_place: 'Local do casamento', father: 'Pai', mother: 'Mãe', name: 'Nome', outro: 'Outra coisa' };
const VKEY = Object.fromEntries(Object.entries(VFIELD).map(([k, v]) => [norm(v), k]));
const NOTA_OUTRA = /^Outra versão de (.+?): ([\s\S]*?)(?: \(([^()]*)\))?\. Mantido "([\s\S]*)"\.$/;
const NOTA_ANTES = /^Versão anterior de (.+?): ([\s\S]*)\. Trocado por "([\s\S]*)" no lote(?: \(([^()]*)\))?\.$/;
const cap = t => t ? t[0].toUpperCase() + t.slice(1) : t;
function versoesDe(p) {
  const list = versions.filter(v => v.personId === p.id).map(v => ({ ...v, label: VFIELD[v.field] || v.field })), fromNotes = new Set();
  for (const n of notes.filter(n => n.personId === p.id && n.kind !== 'memory')) {
    const a = n.text.match(NOTA_OUTRA), b = !a && n.text.match(NOTA_ANTES), m = a || b; if (!m) continue;
    const key = VKEY[norm(m[1])];
    list.push({ note: n.id, field: key || 'n:' + norm(m[1]), label: key ? VFIELD[key] : cap(m[1]), value: m[2], teller: a ? (m[3] || '') : 'estava na ficha antes', createdBy: n.createdBy, createdAt: n.createdAt });
    fromNotes.add(n.id);
  }
  return { list, fromNotes };
}
const fieldNow = (p, f) => ({ birth: p.birth, birth_place: p.birthPlace, death: p.death, death_place: p.deathPlace, marriage: p.marriage, marriage_place: p.marriagePlace, name: p.name, father: P(p.fatherId)?.name, mother: P(p.motherId)?.name })[f] || '';
// Quem contou o valor que está na ficha: a linha das Fontes ("• Local de nascimento: relato da tia Dilma").
const fonteDe = (p, label) => { const l = String(p.sources || '').split('\n').filter(x => norm(x).startsWith('• ' + norm(label))).pop(); return l ? l.replace(/^•\s*[^:]*:\s*/, '') : ''; };
function versoesHtml(p, vs, ed) {
  if (!vs.length) return '';
  const groups = new Map(); for (const v of vs) groups.set(v.field, [...(groups.get(v.field) || []), v]);
  const canRm = v => !!me && !isGuest() && v.id && (me.role === 'admin' || (canWrite() && v.createdBy === me.id) || (!!p.managedBy && p.managedBy === me.id));
  return `<h4>Versões da família (${vs.length}) ${sayBtn('sec:versoes')}</h4><ul class="versoes">${[...groups].map(([f, list]) => {
    const cur = fieldNow(p, f), src = cur ? fonteDe(p, list[0].label) : '';
    return `<li><span class="vf">${esc(list[0].label)}</span><ul>${cur ? `<li class="vmain">Na ficha: ${esc(cur)}${src ? ` <small>(segundo ${esc(src)})</small>` : ''}</li>` : ''}${list.map(v => `<li>${esc(v.value)}${v.teller ? ` <small>(segundo ${esc(v.teller)})</small>` : ''}${v.id && ed && !['father', 'mother', 'outro'].includes(v.field) ? ` · <button type="button" class="link" data-veruse="${v.id}">usar esta na ficha</button>` : ''}${v.id && me?.role === 'admin' && ['father', 'mother'].includes(v.field) && !(v.field === 'father' ? p.fatherId : p.motherId) ? ` · <button type="button" class="link" data-veruse="${v.id}">ligar como ${v.field === 'father' ? 'pai' : 'mãe'}</button>` : ''}${canRm(v) ? ` · <button type="button" class="link" data-verrm="${v.id}">remover</button>` : ''}</li>`).join('')}</ul></li>`;
  }).join('')}</ul>`;
}
function renderRecord() {
  const p = P(focus), slip = $('#slip'), kin = $('#kin');
  if (!p) { slip.innerHTML = '<p class="none">Procure ou escolha uma pessoa na lista abaixo.</p>'; kin.innerHTML = ''; return; }
  const row = (k, v, plain) => v ? `<dt>${k}</dt><dd${plain ? ' class="plain"' : ''}>${esc(v)}</dd>` : '';
  const sm = somaDe(p), smDe = sm ? `<small class="somade">do ${esc(sm.de)}</small>` : '';
  // Linha somada: vazio aqui, mostra o do outro livro; diferente, mostra os dois; igual, um só.
  const rowS = (k, f) => {
    const a = p[f], b = sm ? sm.o[f] || '' : '';
    if (!b || (a && norm(a).trim() === norm(b).trim())) return row(k, a);
    return a ? `<dt>${k}</dt><dd>${esc(a)}<small class="somade">No ${esc(sm.de)}: ${esc(b)}</small></dd>` : `<dt>${k}</dt><dd>${esc(b)}${smDe}</dd>`;
  };
  const somaLista = list => list.length ? `<ul class="notes">${list.map(x => `<li>${esc(x)}${smDe}</li>`).join('')}</ul>` : '';
  const pn = notes.filter(n => n.personId === p.id);
  const isAudio = f => /^audio\//.test(f.mime);
  const pf = files.filter(f => f.personId === p.id && !f.profile && !isAudio(f)); // a foto de perfil fica só na bolinha
  const pa = files.filter(f => f.personId === p.id && isAudio(f)); // conversas gravadas que o administrador guardou na ficha
  const ed = canEdit(p);
  const prel = relatoLinks.filter(r => r.personId === p.id);
  // Casamento: guardado na ficha da pessoa ou na do cônjuge.
  const sp = P(p.spouseId), back = sp && (!sp.spouseId || sp.spouseId === p.id) ? sp : null;
  const mD = p.marriage || back?.marriage || '', mP = p.marriagePlace || back?.marriagePlace || '';
  const marr = (mD || mP) ? [mD, mP].filter(Boolean).join(' · ') + (sp ? ' (com ' + sp.name + ')' : '') : '';
  const marrLbl = sp && uniao(p.id, sp.id).rel ? 'União' : 'Casamento';
  const mine = x => !!me && !isGuest() && (me.role === 'admin' || (canWrite() && x.createdBy === me.id) || (!!p.managedBy && p.managedBy === me.id));
  const vers = versoesDe(p), info = pn.filter(n => n.kind !== 'memory' && !vers.fromNotes.has(n.id)), mem = pn.filter(n => n.kind === 'memory');
  const pc = cozinha.filter(c => c.personId === p.id);
  const pm = media.filter(m => m.personId === p.id);
  const isImg = f => /^image\/(jpeg|png|webp)$/.test(f.mime);
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const kindOf = u => /youtu\.?be/.test(u) ? 'YouTube' : /drive\.google|photos\.google/.test(u) ? 'Google' : /instagram/.test(u) ? 'Instagram' : /facebook|fb\.watch/.test(u) ? 'Facebook' : /vimeo/.test(u) ? 'Vimeo' : /whatsapp/.test(u) ? 'WhatsApp' : 'Link';
  const rep = (k, id) => me && !isGuest() ? ` · <button type="button" class="link" data-report="${k}" data-target="${esc(id)}">denunciar</button>` : '';
  const noteList = list => list.length ? `<ul class="notes">${list.map(n => `<li>${esc(n.text)}<small>${esc(who(n.createdBy))}, ${esc(fmtDate(n.createdAt))}${mine(n) ? ` · <button type="button" class="link" data-rmnote="${n.id}">remover</button>` : ''}${n.createdBy !== me?.id ? rep('note', n.id) : ''}</small></li>`).join('')}</ul>` : '';
  const initials = (nickOf(p) || p.name || '?').replace(/\([^)]*\)/g, '').trim().split(/\s+/).filter(w => w.length > 2 || /^[A-ZÀ-Ú]/.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
  const canPhoto = !!ed;
  const deLa = fotoLa(p);
  const avatar = `<div class="avatar${p.photoFileId || deLa ? ' has' : ''}">${p.photoFileId ? `<button type="button" class="pphoto" data-view="${esc(p.photoFileId)}" aria-label="Ampliar a foto"><img src="${miniUrl(p.photoFileId)}" alt="Foto de ${esc(p.name)}"></button>` : deLa ? `<a class="pphoto" href="${esc(deLa.url)}" target="_blank" rel="noopener" aria-label="Ampliar a foto"><img src="${esc(deLa.mini)}" alt="Foto de ${esc(p.name)}, do ${esc(laDe(crossLinks[p.id]))}"></a>` : canPhoto ? `<label class="pphoto empty" aria-label="Pôr foto de perfil"><span>${esc(initials)}</span><input type="file" id="photoinput-empty-${esc(p.id)}" accept="image/*" data-profilephoto hidden></label>` : `<div class="pphoto empty"><span>${esc(initials)}</span></div>`}${canPhoto ? `<label class="pcam" title="${p.photoFileId ? 'Trocar a foto de perfil' : 'Pôr foto de perfil'}" aria-label="${p.photoFileId ? 'Trocar a foto de perfil' : 'Pôr foto de perfil'}">+<input type="file" id="photoinput-cam-${esc(p.id)}" accept="image/*" data-profilephoto hidden></label>` : ''}</div>`;
  const photoToggle = canPhoto && p.photoFileId ? `<p class="note">Foto de perfil: ${p.photoPublic ? '<b>pública</b> (pode aparecer para outra família, se descobrirem parentesco)' : '<b>só para esta família</b>'} · <button type="button" class="link" data-act="photopub" data-to="${p.photoPublic ? 0 : 1}">${p.photoPublic ? 'tornar só desta família' : 'tornar pública'}</button></p>` : '';
  const ascendToggle = ed ? `<p class="note">Pais e avós: ${p.ascendPublic ? '<b>visíveis para quem descer dela em outro livro</b>, se um dia ligarem os livros' : '<b>só para esta família</b>'} · <button type="button" class="link" data-act="ascendpub" data-to="${p.ascendPublic ? 0 : 1}">${p.ascendPublic ? 'tornar só desta família' : 'liberar para descendentes de outro livro'}</button></p>` : '';
  // Quem vê, quem registrou e o outro livro: informação que não precisa ficar à vista; fica em Mais, "Sobre esta ficha" (pedido do Leo, 22/12/2026).
  // Nada do outro livro fica solto na ficha, nem o que pede autorização (pedido do Leo, 24/12/2026): isso já aparece em Administrar.
  // Permissões do perfil (foto, pais e avós, ocultar os dados): juntas no botão de três pontinhos ao lado do nome (pedido do Leo, 22/12/2026).
  const perfilCfg = [somaViva(p), photoToggle, ascendToggle, me && !isGuest() && (isSelfP(p) || me.role === 'admin') && !isDead(p) ? `<p class="note">${p.private ? '<b>Dados ocultos:</b> os outros membros veem só o nome e as ligações.' : 'Os membros da família veem os dados desta ficha.'} <button type="button" class="link" data-act="private" data-to="${p.private ? 0 : 1}">${p.private ? 'mostrar de novo' : (isSelfP(p) ? 'ocultar meus dados' : 'ocultar os dados')}</button></p>` : ''].join('').trim();
  const infoFicha = [
    isGuest() ? '' : `<p class="by">Registrado por ${esc(who(p.createdBy))}${p.managedBy ? ` · ficha administrada pela própria pessoa${p.managedBy === me.id ? ' (você)' : ''}` : ''}</p>`,
    crossBadge(p)].join('').trim();
  slip.innerHTML = `<div class="phead">${avatar}<div><h3 class="person">${esc(dn(p, nickOf(p) || p.name))} ${sayBtn('person')}</h3><p class="nick">${nickOf(p) ? esc(p.name) : '&nbsp;'}</p>${deLa ? `<small class="somade">Foto do ${esc(laDe(crossLinks[p.id]))}</small>` : ''}</div>${perfilCfg ? '<button type="button" class="perfilbtn" data-act="perfilcfg" aria-expanded="false" aria-controls="perfilCfg" aria-label="Configurações do perfil: quem vê" title="Configurações do perfil">⋮</button>' : ''}</div>
  ${perfilCfg ? `<div class="fichainfo" id="perfilCfg" hidden><h4>Configurações do perfil</h4>${perfilCfg}<div class="actions small"><button type="button" class="link" data-act="perfilcfg">Fechar</button></div></div>` : ''}
  <dl>${row('Outros apelidos', outrosApelidos(p).join(', '))}${sm?.nicks.length ? `<dt>Também chamado</dt><dd>${esc(sm.nicks.join(', '))}${smDe}</dd>` : ''}${rowS('Nascimento', 'birth')}${rowS('Local', 'birthPlace')}${row(marrLbl, marr)}${p.relation === 'solteiro' && !sps0(p).length ? row('Estado civil', p.sex === 'f' ? 'Solteira' : p.sex === 'm' ? 'Solteiro' : 'Solteiro(a)') : ''}${rowS('Falecimento', 'death')}${rowS('Local', 'deathPlace')}${row('Descendentes', DESC[p.descendants])}${row('Cor/raça', COLOR[p.color])}${row('Origem/etnia', p.origin)}${row('Histórias', p.notes, 1)}${sm?.notes ? `<dt>Histórias</dt><dd class="plain">${esc(sm.notes)}${smDe}</dd>` : ''}${row('Fontes', p.sources, 1)}</dl>
  ${p.restricted ? '' : versoesHtml(p, vers.list, ed)}
  ${me && !isGuest() ? (myPerson() === p.id ? '' : !myPerson() ? '<div class="actions small"><button type="button" class="primary" data-act="isme">Esta pessoa sou eu</button></div>' : '') : ''}
  ${p.restricted ? `<p class="hint">${p.private ? 'Esta pessoa pediu para ocultar os dados dela.' : 'Esta pessoa é menor de idade.'} Você vê só o nome e as ligações de família.</p>` : ''}
  ${!p.restricted && !p.birth && !p.birthPlace && !p.notes && !(sm && (sm.o.birth || sm.o.birthPlace || sm.notes)) ? '<p class="none">Ainda faltam informações sobre esta pessoa. Se você sabe algo, acrescente.</p>' : ''}
  ${p.living ? '<p class="none">Dados de pessoas vivas (datas, lugares, fotos e lembranças) ficam visíveis só para quem tem convite.</p>' : ''}
  ${fichaAcoes(p, ed, !!infoFicha)}
  ${infoFicha ? `<div class="fichainfo" id="fichaInfo" hidden><h4>Sobre esta ficha</h4>${infoFicha}<div class="actions small"><button type="button" class="link" data-act="fichainfo">Minimizar</button></div></div>` : ''}
  ${p.living ? '' : `${sm?.photos.length ? `<h4>Fotos do ${esc(sm.de)} (${sm.photos.length})</h4><div class="docs somafotos">${sm.photos.map(f => { const u = `${BASE}/api/cross-link/${encodeURIComponent(p.id)}/photo/${encodeURIComponent(f.id)}`; return `<div class="doc"><a class="thumb" href="${u}" target="_blank" rel="noopener" style="background-image:url('${u}?mini=1')" aria-label="Abrir a foto${f.caption ? ': ' + esc(f.caption) : ''}"></a><small>${esc(f.caption || '')}</small></div>`; }).join('')}</div>` : ''}<h4>Fotos e documentos (${pf.length}) ${sayBtn('sec:fotos')}</h4>
  ${pf.length ? `<div class="docs">${pf.map(f => `<div class="doc${f.id === p.photoFileId ? ' main' : ''}"><button type="button" class="thumb${f.mime === 'application/pdf' ? ' pdf' : ''}" data-view="${esc(f.id)}" ${isImg(f) ? `style="background-image:url('${miniUrl(f.id)}')"` : ''} aria-label="Abrir ${esc(f.name)}">${f.mime === 'application/pdf' ? 'PDF' : /hei[cf]/.test(f.mime) ? 'HEIC' : ''}</button><small title="${esc(f.caption || f.name)}">${esc(f.caption || f.name)}</small>${f.doc ? '<small class="docb" title="Só o administrador vê">documento · só você vê</small>' : ''}${f.id === p.photoFileId ? '<small class="star">foto principal</small>' : ed && isImg(f) && !f.doc ? `<button type="button" class="link" data-mainphoto="${esc(f.id)}">usar como foto principal</button>` : ''}${me.role === 'admin' && f.mime !== 'application/pdf' ? `<button type="button" class="link" data-docflag="${esc(f.id)}" data-to="${f.doc ? 0 : 1}">${f.doc ? 'liberar como foto' : 'marcar como documento'}</button>` : ''}${mine(f) ? `<button type="button" class="link" data-rmfile="${esc(f.id)}">remover</button>` : ''}${f.createdBy !== me?.id && me && !isGuest() ? `<button type="button" class="link" data-report="file" data-target="${esc(f.id)}">denunciar</button>` : ''}</div>`).join('')}</div>` : '<p class="none">Nenhum ainda.</p>'}
  <h4>Vídeos e links (${pm.length}) ${sayBtn('sec:videos')}</h4>
  ${pm.length ? `<ul class="mlinks">${pm.map(m => `<li><a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer"><span class="tag">${esc(kindOf(m.url))}</span>${esc(m.title || host(m.url))}</a><small>${esc(host(m.url))} · ${esc(who(m.createdBy))}, ${esc(fmtDate(m.createdAt))}${mine(m) ? ` · <button type="button" class="link" data-rmlink="${m.id}">remover</button>` : ''}${m.createdBy !== me?.id ? rep('media', m.id) : ''}</small></li>`).join('')}</ul>` : '<p class="none">Nenhum ainda.</p>'}
  ${pa.length ? `<h4>Conversas gravadas (${pa.length}) ${sayBtn('sec:audios')}</h4><ul class="audios">${pa.map(f => `<li><audio controls preload="none" src="${BASE}/api/files/${encodeURIComponent(f.id)}"></audio><small>${esc(f.caption || 'Conversa gravada')} · ${esc(fmtDate(f.createdAt))}${mine(f) ? ` · <button type="button" class="link" data-rmfile="${esc(f.id)}">remover</button>` : ''}</small></li>`).join('')}</ul>` : ''}
  <h4>Lembranças da família (${mem.length + (sm ? sm.memories.length : 0)}) ${sayBtn('sec:memorias')}</h4>
  ${mem.length || sm?.memories.length ? noteList(mem) + somaLista(sm?.memories || []) : '<p class="none">Nenhuma ainda. Conte uma história, uma lembrança ou algo que você aprendeu com esta pessoa.</p>'}
  ${pc.length ? `<h4>Cozinha e ditados (${pc.length}) ${sayBtn('sec:cozinha')}</h4><ul class="mlinks">${pc.map(c => `<li><button type="button" class="link" data-coz="${c.id}">${esc(c.title)}</button><small>${esc({ receita: 'receita', ditado: 'ditado', musica: 'música' }[c.kind] || '')}</small></li>`).join('')}</ul>` : ''}
  <h4>Informações da família (${info.length + (sm ? sm.info.length : 0)}) ${sayBtn('sec:info')}</h4>
  ${info.length || sm?.info.length ? noteList(info) + somaLista(sm?.info || []) : '<p class="none">Nenhuma ainda.</p>'}`}
  ${me && me.role === 'admin' ? `<div class="relmore" id="dupBox" hidden><h4>Esta pessoa está duplicada?</h4><p class="note">Escolha a outra ficha da mesma pessoa. Fica esta ficha; a outra passa para ela os filhos, pais, notas, fotos e relatos e depois é apagada. Dados diferentes ficam em nota.</p><div class="actions"><select id="mergesel" data-mergesel>${Object.values(people).filter(q => q.id !== p.id).sort(byName).map(q => `<option value="${esc(q.id)}">${esc(q.name)}${yr(q) !== '—' ? ' (' + esc(yr(q)) + ')' : ''}</option>`).join('')}</select><button type="button" data-act="merge">Juntar nesta ficha</button></div></div>` : ''}
  ${prel.length ? `<h4>Relatos que citam esta pessoa (${prel.length}) ${sayBtn('sec:relatos')}</h4><ul class="mlinks">${prel.map(r => `<li${r.hidden ? ' class="muted"' : ''}><button type="button" class="link" data-relato="${esc(r.relatoId)}">${esc(r.fonte || r.relatoId)}</button><small>${esc(r.data || '')}${r.hidden ? ' · oculto: só você vê' : ''}${me.role === 'admin' ? ` · <button type="button" class="link" data-relp="${r.hidden ? 'show' : 'hide'}" data-rel="${esc(r.relatoId)}">${r.hidden ? 'mostrar' : 'ocultar'}</button> · <button type="button" class="link" data-relp="remove" data-rel="${esc(r.relatoId)}">apagar</button>` : ''}</small></li>`).join('')}</ul>${me.role === 'admin' ? '<p class="note">Ocultar tira o relato da ficha para os outros, e você continua vendo. Apagar tira a citação desta ficha de vez, e ela não volta se o relato for importado de novo. Nos dois casos, o relato e os dados que ele trouxe continuam no site.</p>' : ''}` : ''}`;
  const par = [P(p.fatherId), P(p.motherId)].filter(Boolean);
  const sibs = siblingsOf(p.id), skip = new Set([p.id, ...sibs.map(q => q.id)]);
  // Tios: irmãos do pai e da mãe. Primos: filhos desses tios.
  const uncles = parId => P(parId) ? siblingsOf(parId) : [];
  const cousins = parId => { const seen = new Set(); return uncles(parId).flatMap(u => childrenOf(u.id)).filter(c => !skip.has(c.id) && !seen.has(c.id) && seen.add(c.id)); };
  const kids = childrenOf(p.id), descNote = p.descendants ? `<p class="none">${DESC[p.descendants]}.</p>` : '';
  const fold = (key, label, list) => { sayLists[key] = { label, list }; return `<div class="kfoldbox"><details class="kfold" data-k="${key}"${kinOpen.has(key) ? ' open' : ''}><summary>${label} (${list.length})</summary>${chips(list)}</details>${sayBtn('kin:' + key)}</div>`; };
  // Cada pessoa tem um pai e uma mãe, casados ou não. Irmãos por parte de pai ou de mãe e filhos com pessoas diferentes
  // aparecem do mesmo jeito, só separados para ficar claro de quem é cada um.
  const other = q => q.fatherId === p.id ? q.motherId : q.fatherId;
  const sps = spousesOf(p.id), coparents = [...new Set(kids.map(other).filter(id => id && P(id) && !sps.includes(id)))];
  const byOther = new Map(); for (const k of kids) { const o = P(other(k)) ? other(k) : ''; byOther.set(o, [...(byOther.get(o) || []), k]); }
  const kidsHtml = byOther.size > 1 ? [...byOther].map(([o, list]) => `<p class="klabel">${o ? 'Com ' + esc(P(o).name) : (p.sex === 'f' ? 'Pai' : p.sex === 'm' ? 'Mãe' : 'Pai ou mãe') + ' não informado'}</p>${chips(list)}`).join('') : chips(kids);
  const half = (q, side) => { const a = side === 'f' ? p.motherId : p.fatherId, b = side === 'f' ? q.motherId : q.fatherId; return a && b && a !== b; };
  const sibF = sibs.filter(q => p.fatherId && q.fatherId === p.fatherId && half(q, 'f')), sibM = sibs.filter(q => p.motherId && q.motherId === p.motherId && half(q, 'm'));
  const sibFull = sibs.filter(q => !sibF.includes(q) && !sibM.includes(q));
  const sibHtml = (sibF.length || sibM.length ? (sibFull.length ? chips(sibFull) : '') : chips(sibFull)) + (sibF.length ? `<p class="klabel">Por parte de pai</p>${chips(sibF)}` : '') + (sibM.length ? `<p class="klabel">Por parte de mãe</p>${chips(sibM)}` : '');
  // Para o botão de ouvir: as listas desta ficha, já separadas.
  sayLists = { pais: { list: par }, conjuge: { list: sps.map(P) }, cop: { list: coparents.map(P) }, filhos: { list: kids, groups: byOther.size > 1 ? [...byOther].map(([o, list]) => ({ label: o ? 'Com ' + P(o).name : '', list })) : null }, irmaos: { list: sibFull, f: sibF, m: sibM } };
  // Cada cônjuge ou companheiro(a) com o tipo da relação, a data e o lugar daquela união.
  const conjugesHtml = sps.length ? sps.map(id => { const u = uniao(p.id, id); return `<p class="klabel">${esc([u.label, u.date, u.place].filter(Boolean).join(' · '))}</p>${chips([P(id)])}`; }).join('')
    : p.relation === 'solteiro' ? `<p class="none">${p.sex === 'f' ? 'Solteira' : p.sex === 'm' ? 'Solteiro' : 'Solteiro(a)'}.</p>` : chips([]);
  // Parentes que só estão no livro ligado: logo abaixo dos daqui, com o nome do livro.
  const lig = familiaLa(p.id), semNinguem = '<p class="none">Ninguém registrado ainda.</p>';
  const comLa = (k, html) => { const l = novosDeLa(p, k); return l.length ? (html.trim() === semNinguem ? '' : html) + `<p class="klabel">No ${esc(laDe(crossLinks[p.id]))}, só para ver</p><div class="chips">${l.map(x => `<button type="button" class="chip la" data-xlfam="${esc(p.id)}">${esc(xfNome(x))}</button>`).join('')}</div>` : html; };
  const avisoLa = lig?.esperando ? '<p class="note">Buscando a família no outro livro…</p>' : lig?.erro ? `<p class="hint">A família no outro livro não apareceu agora: ${esc(lig.erro)}</p>` : '';
  kin.innerHTML = `${avisoLa}<h4>Pais ${sayBtn('kin:pais')}</h4>${comLa('parents', chips(par))}<h4>${sps.length > 1 ? 'Cônjuges e companheiros' : 'Cônjuge'} ${sayBtn('kin:conjuge')}</h4>${conjugesHtml}${coparents.length ? `<h4>Teve filhos com ${sayBtn('kin:cop')}</h4>${chips(coparents.map(P))}` : ''}<h4>Filhos ${sayBtn('kin:filhos')}</h4>${comLa('children', kids.length ? kidsHtml + descNote : descNote || chips(kids))}<h4>Irmãos ${sayBtn('kin:irmaos')}</h4>${comLa('siblings', sibHtml)}`
    + (P(p.fatherId) ? fold('tp', 'Tios paternos', uncles(p.fatherId)) : '') + (P(p.motherId) ? fold('tm', 'Tios maternos', uncles(p.motherId)) : '')
    + (P(p.fatherId) ? fold('pp', 'Primos do lado do pai', cousins(p.fatherId)) : '') + (P(p.motherId) ? fold('pm', 'Primos do lado da mãe', cousins(p.motherId)) : '');
}
// Foto de perfil: antes de enviar, abre a tela de recortar (arrastar e aumentar).
// O recorte é feito no próprio aparelho (canvas) e só a parte escolhida vai ao servidor.
const crop = { file: null, person: null, box: null, img: null, w: 0, h: 0, F: 0, base: 1, z: 1, x: 0, y: 0, ptrs: new Map(), pinch: null, ok: false };
document.addEventListener('change', e => {
  const inp = e.target.closest('[data-profilephoto]'); if (!inp || !inp.files.length) return;
  const file = inp.files[0]; inp.value = '';
  openCrop(file, focus, inp.closest('.avatar'));
});
function openCrop(file, personId, box) {
  Object.assign(crop, { file, person: personId, box, ok: false, z: 1, ptrs: new Map(), pinch: null });
  const img = $('#cropImg'); crop.img = img;
  $('#cropform').reset(); $('#cropErr').textContent = ''; $('#cropZoom').value = 1;
  $('#cropBox').hidden = true; $('#cropZoomL').hidden = true; $('#cropOk').hidden = true; $('#cropHelp').textContent = 'Abrindo a foto...';
  if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  img.onload = () => {
    crop.ok = true; crop.w = img.naturalWidth; crop.h = img.naturalHeight;
    $('#cropBox').hidden = false; $('#cropZoomL').hidden = false; $('#cropOk').hidden = false;
    $('#cropHelp').textContent = 'Arraste a foto com o dedo para pôr o rosto no meio do círculo. Para aumentar ou diminuir, use a barra embaixo.';
    requestAnimationFrame(() => {
      crop.F = $('#cropBox').clientWidth || 300; crop.base = Math.max(crop.F / crop.w, crop.F / crop.h);
      img.style.width = crop.w + 'px'; img.style.height = crop.h + 'px';
      const s = crop.base; crop.x = (crop.F - crop.w * s) / 2; crop.y = (crop.F - crop.h * s) / 2; cropDraw();
    });
  };
  img.onerror = () => { crop.ok = false; $('#cropHelp').textContent = 'Esta foto não dá para recortar aqui (por exemplo, foto HEIC do iPhone). Toque em Usar a foto inteira.'; };
  img.src = URL.createObjectURL(file);
  $('#cropdlg').showModal();
}
function cropDraw() {
  const s = crop.base * crop.z, F = crop.F;
  crop.x = Math.min(0, Math.max(F - crop.w * s, crop.x)); crop.y = Math.min(0, Math.max(F - crop.h * s, crop.y));
  crop.img.style.transform = `translate(${crop.x}px,${crop.y}px) scale(${s})`;
}
function cropZoomTo(z, cx = crop.F / 2, cy = crop.F / 2) {
  z = Math.min(4, Math.max(1, z)); const s0 = crop.base * crop.z, s1 = crop.base * z;
  crop.x = cx - (cx - crop.x) * s1 / s0; crop.y = cy - (cy - crop.y) * s1 / s0; crop.z = z; $('#cropZoom').value = z; cropDraw();
}
$('#cropZoom').addEventListener('input', e => cropZoomTo(+e.target.value));
const cropBox = $('#cropBox');
cropBox.addEventListener('pointerdown', e => { if (!crop.ok) return; cropBox.setPointerCapture(e.pointerId); crop.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); cropBox.classList.add('drag'); crop.pinch = null; });
cropBox.addEventListener('pointermove', e => {
  const old = crop.ptrs.get(e.pointerId); if (!old) return;
  const cur = { x: e.clientX, y: e.clientY };
  if (crop.ptrs.size === 1) { crop.x += cur.x - old.x; crop.y += cur.y - old.y; crop.ptrs.set(e.pointerId, cur); cropDraw(); return; }
  crop.ptrs.set(e.pointerId, cur);
  const [a, b] = [...crop.ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), r = cropBox.getBoundingClientRect();
  if (crop.pinch) cropZoomTo(crop.pinch.z * d / crop.pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
  else crop.pinch = { d: d || 1, z: crop.z };
});
const cropUp = e => { crop.ptrs.delete(e.pointerId); crop.pinch = null; if (!crop.ptrs.size) cropBox.classList.remove('drag'); };
cropBox.addEventListener('pointerup', cropUp); cropBox.addEventListener('pointercancel', cropUp);
cropBox.addEventListener('wheel', e => { if (!crop.ok) return; e.preventDefault(); const r = cropBox.getBoundingClientRect(); cropZoomTo(crop.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
cropBox.addEventListener('keydown', e => {
  const k = { ArrowLeft: [10, 0], ArrowRight: [-10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key]; if (!k || !crop.ok) return;
  e.preventDefault(); crop.x += k[0]; crop.y += k[1]; cropDraw();
});
cropBox.tabIndex = 0; cropBox.setAttribute('aria-label', 'Foto para recortar. Use as setas para mover.');
function cropBlob() {
  const s = crop.base * crop.z, sw = crop.F / s, out = Math.round(Math.min(1200, Math.max(200, sw)));
  const c = document.createElement('canvas'); c.width = out; c.height = out;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(crop.img, -crop.x / s, -crop.y / s, sw, sw, 0, 0, out, out);
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
}
async function sendProfilePhoto(blob, name) {
  const photoPublic = $('#cropform').elements.pub.value === '1', box = crop.box, personId = crop.person;
  const fd = new FormData(); fd.append('files', blob, name); fd.append('caption', 'Foto de perfil'); fd.append('doc', '0'); fd.append('profile', '1');
  $('#cropdlg').close(); if (box) box.classList.add('busy');
  try {
    const r = await api(`/api/people/${encodeURIComponent(personId)}/files`, { method: 'POST', body: fd });
    if (r.ids && r.ids[0]) await api(`/api/people/${encodeURIComponent(personId)}/photo`, { method: 'PUT', body: { fileId: r.ids[0], photoPublic } });
    await load();
  } catch (err) { alertStatus(err); if (box) box.classList.remove('busy'); }
}
$('#cropOk').addEventListener('click', async () => {
  if (!crop.ok) return;
  const blob = await cropBlob().catch(() => null);
  if (!blob) { $('#cropErr').textContent = 'Não foi possível recortar. Toque em Usar a foto inteira.'; return; }
  sendProfilePhoto(blob, String(crop.file.name || 'foto').replace(/\.[^.]*$/, '') + '.jpg');
});
$('#cropAll').addEventListener('click', () => sendProfilePhoto(crop.file, crop.file.name || 'foto'));
document.addEventListener('toggle', e => { const d = e.target; if (d.classList && d.classList.contains('kfold')) d.open ? kinOpen.add(d.dataset.k) : kinOpen.delete(d.dataset.k); }, true);
document.addEventListener('click', async e => {
  const g = e.target.closest('[data-go]'); if (g) { closeAll(); go(g.dataset.go); return; }
  const v = e.target.closest('[data-view]'); if (v) { openViewer(v.dataset.view); return; }
  const rv = e.target.closest('[data-relato]'); if (rv) { openRelato(rv.dataset.relato); return; }
  const vu = e.target.closest('[data-veruse]'); if (vu) { if (await confirmBtn(vu)) { await api(`/api/versions/${vu.dataset.veruse}/use`, { method: 'POST' }).catch(err => alertStatus(err)); load(); } return; }
  const vr = e.target.closest('[data-verrm]'); if (vr) { if (await confirmBtn(vr)) { await api('/api/versions/' + vr.dataset.verrm, { method: 'DELETE' }).catch(err => alertStatus(err)); load(); } return; }
  const cz = e.target.closest('[data-coz]'); if (cz) { openCozinha(Number(cz.dataset.coz)); return; }
  const rn = e.target.closest('[data-rmnote]'); if (rn) { if (await confirmBtn(rn)) { await api('/api/notes/' + rn.dataset.rmnote, { method: 'DELETE' }).catch(err => alertStatus(err)); load(); } return; }
  const rl = e.target.closest('[data-rmlink]'); if (rl) { if (await confirmBtn(rl)) { await api('/api/media-links/' + rl.dataset.rmlink, { method: 'DELETE' }).catch(err => alertStatus(err)); load(); } return; }
  const mp = e.target.closest('[data-mainphoto]'); if (mp) { await api(`/api/people/${encodeURIComponent(focus)}/photo`, { method: 'PUT', body: { fileId: mp.dataset.mainphoto } }).catch(err => alertStatus(err)); load(); return; }
  const df = e.target.closest('[data-docflag]'); if (df) { if (df.dataset.to === '0' && !(await confirmBtn(df))) return; await api('/api/files/' + df.dataset.docflag, { method: 'PUT', body: { doc: df.dataset.to === '1' } }).catch(err => alertStatus(err)); load(); return; }
  const rf = e.target.closest('[data-rmfile]'); if (rf) { if (await confirmBtn(rf)) { await api('/api/files/' + rf.dataset.rmfile, { method: 'DELETE' }).catch(err => alertStatus(err)); load(); } return; }
  const rp = e.target.closest('[data-relp]'); if (rp) { if (rp.dataset.relp === 'remove' && !(await confirmBtn(rp))) return; await api('/api/admin/relato-people', { method: 'POST', body: { relatoId: rp.dataset.rel, personId: focus, action: rp.dataset.relp } }).catch(err => alertStatus(err)); load(); return; }
  const rpb = e.target.closest('[data-report]'); if (rpb) { repTarget = { kind: rpb.dataset.report, target: rpb.dataset.target }; $('#repform').reset(); $('#repErr').textContent = ''; $('#repdlg').showModal(); return; }
  const c = e.target.closest('.closeDlg'); if (c) { c.closest('dialog').close(); return; }
  const a = e.target.closest('[data-act]'); if (!a) return; const p = P(focus); if (!p) return;
  if (a.dataset.act === 'edit') openForm(p.id);
  if (a.dataset.act === 'child') openForm(null, { childOf: p.id });
  if (a.dataset.act === 'sibling') openForm(null, { siblingOf: p.id });
  if (a.dataset.act === 'perfilcfg') { const bx = $('#perfilCfg'); if (bx) { bx.hidden = !bx.hidden; $('#slip .perfilbtn')?.setAttribute('aria-expanded', String(!bx.hidden)); } return; }
  if (a.dataset.act === 'fichainfo') { const bx = $('#fichaInfo'); if (bx) { bx.hidden = !bx.hidden; if (!bx.hidden) bx.scrollIntoView({ block: 'nearest' }); } return; }
  if (a.dataset.act === 'dupshow') { const bx = $('#dupBox'); if (bx) { bx.hidden = false; bx.scrollIntoView({ block: 'center' }); bx.querySelector('select')?.focus(); } return; }
  if (a.dataset.act === 'merge') {
    const other = a.parentElement.querySelector('[data-mergesel]').value;
    confirmBtn(a).then(ok => ok && api('/api/admin/merge', { method: 'POST', body: { keep: p.id, remove: other } }).then(r => { load(); if (r.conflicts.length) alert('Juntado. Dados diferentes guardados em nota: ' + r.conflicts.join('; ')); }).catch(err => alertStatus(err)));
  }
  if (a.dataset.act === 'spouse') openForm(null, { spouseOf: p.id });
  if (a.dataset.act === 'del') openForm(p.id, { confirmDel: true });
  if (a.dataset.act === 'note') openNote(p.id, 'info');
  if (a.dataset.act === 'memory') openNote(p.id, 'memory');
  if (a.dataset.act === 'link') openLink(p.id);
  if (a.dataset.act === 'files') openFiles(p.id);
  if (a.dataset.act === 'voice') openVoice(p.id);
  if (a.dataset.act === 'versao') openVersao(p.id);
  if (a.dataset.act === 'private') { api(`/api/people/${encodeURIComponent(p.id)}/private`, { method: 'PUT', body: { on: a.dataset.to === '1' } }).then(load).catch(err => alertStatus(err)); return; }
  if (a.dataset.act === 'photopub') { api(`/api/people/${encodeURIComponent(p.id)}/public-settings`, { method: 'PUT', body: { photoPublic: a.dataset.to === '1' } }).then(load).catch(err => alertStatus(err)); return; }
  if (a.dataset.act === 'soma') { api('/api/me/soma', { method: 'PUT', body: { on: a.dataset.to !== '0', foto: a.dataset.to !== '0' } }).then(load).catch(err => alertStatus(err)); return; }
  if (a.dataset.act === 'ascendpub') { api(`/api/people/${encodeURIComponent(p.id)}/public-settings`, { method: 'PUT', body: { ascendPublic: a.dataset.to === '1' } }).then(load).catch(err => alertStatus(err)); return; }
  if (a.dataset.act === 'crosslink') { $('#xform').reset(); $('#xErr').textContent = ''; textoPedido(); $('#xdlg').showModal(); return; }
  if (a.dataset.act === 'kinask') {
    api(`/api/people/${encodeURIComponent(p.id)}/kin-contacts`).then(r => {
      $('#kinMsg').innerHTML = `<div class="hint"><p><b>Só os parentes diretos de ${esc(p.name)}</b> (cônjuge, pais, irmãos, filhos, netos e bisnetos) ou o administrador podem alterar esta ficha.</p>
        <p>${r.contacts.length ? 'Entre em contato com: <b>' + r.contacts.map(esc).join(', ') + '</b>' + (r.admins.length ? ', ou com o administrador (' + r.admins.map(esc).join(', ') + ')' : '') + '.' : 'Nenhum parente direto tem conta ainda. Fale com o administrador' + (r.admins.length ? ' (' + r.admins.map(esc).join(', ') + ')' : '') + '.'}</p>
        <p>Enquanto isso, toque em <b>+ Acrescentar</b> e em <b>Informação</b> para deixar a correção registrada na ficha, com a fonte.</p></div>`;
    }).catch(err => alertStatus(err));
    return;
  }
  if (a.dataset.act === 'isme' || a.dataset.act === 'notme') {
    (async () => {
      const pid = a.dataset.act === 'isme' ? p.id : '';
      if (pid && !confirm(`Tem certeza de que você é ${p.name}?\n\nVocê vai administrar esta ficha: corrigir datas, lugares e a foto. O administrador recebe um aviso.`)) return;
      if (!pid) {
        const { count } = await api('/api/me/person/changes').catch(() => ({ count: 0 }));
        const msg = count ? `Tem certeza de que quer apagar todas as alterações que você fez neste perfil (${count})?\n\nDatas, fotos, notas e o que você removeu voltam a ser como eram antes de você dizer que era esta pessoa. O que você corrigiu nas fichas de parentes falecidos também é desfeito.` : 'Tem certeza de que esta pessoa não é você?';
        if (!confirm(msg)) return;
      }
      try { const r = await api('/api/me/person', { method: 'PUT', body: { personId: pid } }); me.personId = pid; await load(); if (r.undone) $('#status').textContent = `${r.undone} alteração(ões) desfeita(s).`; }
      catch (err) { alertStatus(err); }
    })();
  }
});
function closeAll() { document.querySelectorAll('dialog[open]').forEach(d => d.close()); }
function alertStatus(err) { $('#status').textContent = err.message; }
// Pede um segundo clique para confirmar remoções (sem janelas do navegador).
function confirmBtn(btn) {
  if (btn.dataset.armed) return Promise.resolve(true);
  btn.dataset.armed = '1'; const t = btn.textContent; btn.textContent = 'clique de novo para confirmar';
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = t; }, 4000);
  return Promise.resolve(false);
}

/* ---------- índice e busca ---------- */
function renderIndex() {
  const all = Object.values(people), root = rootPerson(), fam = familyOf(root);
  const list = (fam && !showAll ? all.filter(p => fam.has(p.id)) : all).sort(byName);
  const first = root ? callName(P(root)) : '';
  $('#indexTitle').textContent = fam && !showAll ? (root === myPerson() ? 'Sua família' : 'Família de ' + first) : 'Todas as pessoas';
  $('#count').textContent = list.length ? `(${list.length})` : '';
  $('#allBtn').hidden = !listaAberta || !fam || fam.size >= all.length;
  $('#index').hidden = !listaAberta;
  $('#listaBtn').textContent = listaAberta ? 'Esconder a lista' : 'Ver a lista';
  $('#listaBtn').setAttribute('aria-expanded', String(listaAberta));
  $('#allBtn').textContent = showAll ? (root === myPerson() ? 'Ver só a sua família' : 'Ver só a família de ' + first) : `Ver todas as pessoas (${all.length})`;
  $('#index').innerHTML = list.length ? list.map(p => `<li><button type="button" data-go="${esc(p.id)}"${p.id === root ? ' class="me"' : ''}>${esc(dn(p))} <span>${esc(yr(p))}</span></button></li>`).join('') : '<li class="none">A árvore ainda está vazia. Comece adicionando alguém.</li>';
  $('#backBtn').hidden = !trail.some(id => P(id) && id !== focus);
  const home = $('#homeBtn'), r = rootPerson();
  home.hidden = !r || r === focus;
  home.textContent = r && r === myPerson() ? 'Voltar para mim' : 'Voltar ao início';
  $('#whoHint').hidden = !(me && !isGuest() && !myPerson());
}
$('#allBtn').addEventListener('click', () => { showAll = !showAll; renderIndex(); });
$('#listaBtn').addEventListener('click', () => { listaAberta = !listaAberta; renderIndex(); });
$('#backBtn').addEventListener('click', () => { if (goBack()) scrollTo({ top: $('#chartTitle').offsetTop - 10, behavior: 'smooth' }); });
$('#homeBtn').addEventListener('click', () => { const r = rootPerson(); if (r) { setFocus(r); scrollTo({ top: $('#chartTitle').offsetTop - 10, behavior: 'smooth' }); } });
const q = $('#q'), res = $('#results');
// alts: as várias formas que o microfone do site entendeu (até 5). falar: ler a lista em voz alta.
function search(alts, falar) {
  const raw = q.value.trim(), terms = (alts && alts.length ? alts : [raw]).map(x => String(x).trim()).filter(Boolean);
  if (!terms.length) { res.style.display = 'none'; return; }
  // Ordem por proximidade (public/som.js): nome igual, depois começa assim, depois tem as palavras,
  // depois soa parecido (Vilza = Wilsa), por último quem só tem o texto no lugar ou nas anotações.
  // Cada apelido conta: "Gabiru" e "Fi de Zé da Venda" acham a mesma pessoa (fica a melhor nota de cada um).
  const seen = new Set();
  const r = Som.ordenar(terms, Object.values(people).flatMap(p => { const resto = [p.birthPlace, p.deathPlace, p.origin, COLOR[p.color], p.notes].join(' '); return apelidos(p).map(nick => ({ ...p, nick, resto })); }))
    .filter(x => !seen.has(x.p.id) && seen.add(x.p.id)).slice(0, 30);
  const soa = x => x.nota === 2.5 || (x.nota >= 5 && x.nota < 20);
  const nome = r.filter(x => x.nota < 20), lugar = r.filter(x => x.nota >= 20);
  // Microfone: o reconhecimento de voz troca nome raro por palavra comum ("Wilsa" vira "valsa").
  // Com poucos nomes achados, junta os nomes do livro que mais parecem com algum palpite (Som.perto).
  if (alts && nome.length < 3 && !nome.some(x => x.nota <= 2.5)) {   // nome que bateu certo: mostra só ele
    const ja = new Set(nome.map(x => x.p.id));
    for (const x of Som.perto(terms, Object.values(people).flatMap(p => apelidos(p).map(nick => ({ ...p, nick }))), 8))
      if (!ja.has(x.p.id) && nome.length < 8) { ja.add(x.p.id); nome.push({ p: x.p, nota: 7 }); }
  }
  // Cada nome com a foto (ou as iniciais) e um alto-falante que fala o nome: quem não lê ouve e toca no certo.
  const row = x => { const p = people[x.p.id]; return `<div class="hit"><button type="button" data-hit="${esc(p.id)}">${fotoMini(p) ? `<img class="av" src="${esc(fotoMini(p))}" alt="" loading="lazy">` : `<span class="av ini">${esc(iniciais(p))}</span>`}<span class="hn">${esc(dn(p))}<small>${esc([x.nota >= 10 && x.nota < 20 ? 'parte do nome' : soa(x) && 'nome parecido', nickOf(p), yr(p), p.birthPlace].filter(Boolean).join(' · '))}</small></span></button>${canSay ? sayBtn('hit:' + p.id) : ''}</div>`; };
  // Ninguém com o nome escrito assim, mas há nomes que soam igual: avisa em cima.
  const head = nome.length && nome.every(soa) ? `<p class="simhead">${esc(alts ? `Ouvi “${raw}”. Será uma destas pessoas?` : `Não achei “${raw}” escrito assim. Será uma destas pessoas?`)}</p>` : '';
  res.innerHTML = head + nome.map(row).join('')
    + (lugar.length ? `<p class="simhead">${esc(nome.length ? 'Aparece no lugar ou nas anotações:' : `Não achei “${raw}” no nome. Aparece no lugar ou nas anotações de:`)}</p>` + lugar.map(row).join('') : '')
    || '<p class="none" style="padding:12px 14px;margin:0">Ninguém encontrado. Você pode adicionar essa pessoa.</p>';
  res.style.display = 'block';
  if (falar) {
    const all = [...nome, ...lugar].slice(0, 8).map(x => people[x.p.id]), rows = [...res.querySelectorAll('.hit')];
    say(all.length ? [[all.length === 1 ? 'Achei esta pessoa:' : `Achei ${all.length} pessoas:`, null], ...all.map((p, i) => [hitFala(p), rows[i]]), ['Toque na pessoa certa. Se não for nenhuma, toque no microfone e fale de novo, ou fale o apelido.', null]]
      : `Não achei ninguém com o nome ${raw}. Toque no microfone e fale de novo, ou fale o apelido.`);
  }
}
const iniciais = p => (nickOf(p) || p.name || '?').replace(/\([^)]*\)/g, '').trim().split(/\s+/).filter(w => w.length > 2 || /^[A-ZÀ-Ú]/.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
const hitFala = p => [p.name, nickOf(p) && `conhecido como ${nickOf(p)}`, p.birth && `nasceu em ${p.birth}`, p.birthPlace && `em ${p.birthPlace}`].filter(Boolean).join(', ') + '.';
q.addEventListener('input', () => search()); q.addEventListener('focus', () => search());
q.addEventListener('keydown', e => { if (e.key === 'Escape') { q.value = ''; res.style.display = 'none'; } if (e.key === 'Enter') { const f = res.querySelector('[data-hit]'); if (f) f.click(); } });
res.addEventListener('click', e => { const b = e.target.closest('[data-hit]'); if (!b) return; res.style.display = 'none'; q.value = ''; go(b.dataset.hit); });
document.addEventListener('click', e => { if (!e.target.closest('.searchwrap,#qMic')) res.style.display = 'none'; });
/* Microfone da busca: o próprio site escuta o nome (reconhecimento de voz do navegador, em português
   do Brasil, mesmo que o celular esteja em outra língua) e recebe até 5 palpites do que foi dito.
   Junto com a busca pelo som, o sotaque atrapalha menos. Depois lê em voz alta quem achou. */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const qMic = $('#qMic'); let ouvindo = null, frasesOk = true, umaSemLista = false;
// Palavras soltas dos nomes e apelidos do livro, para o reconhecimento de voz preferir (escolha do Leo,
// 24/12/2026): nunca o nome completo, porque o Chrome pode mandar a lista ao Google junto com a voz.
// Em ordem alfabética, para não dar para remontar quem é quem.
function nomesDoLivro() {
  // Primeiro os primeiros nomes e apelidos (os que mais diferenciam); se passar de 500, sobram de fora só sobrenomes.
  const out = new Set(), pal = t => String(t || '').replace(/\([^)]*\)/g, ' ').split(/\s+/).filter(w => w.length > 2 && !/^(das|dos)$/i.test(w));
  for (const p of Object.values(people)) { const [w1, w2] = pal(p.name); if (w1) out.add(w1); if (w2) out.add(w2); for (const n of apelidos(p)) pal(n).forEach(w => out.add(w)); }
  for (const p of Object.values(people)) pal(p.name).forEach(w => out.add(w));
  return [...out].slice(0, 500).sort((a, b) => a.localeCompare(b, 'pt'));
}
qMic.hidden = !SR;
function avisoBusca(t) { res.innerHTML = `<p class="none" style="padding:12px 14px;margin:0">${esc(t)}</p>`; res.style.display = 'block'; say(t); }
qMic.addEventListener('click', () => {
  if (ouvindo) { ouvindo.abort(); return; }
  stopSay();
  const r = ouvindo = new SR(), ph = q.placeholder;
  r.lang = 'pt-BR'; r.maxAlternatives = 5; r.interimResults = false; r.continuous = false;
  // Navegador novo (Chrome) aceita uma lista de palavras que podem ser ditas: os nomes e apelidos do livro
  // ganham preferência sobre palavras comuns. Se o navegador recusar, escuta de novo sem a lista.
  const pular = umaSemLista; umaSemLista = false;
  if (!pular && frasesOk && !localStorage.getItem('micSemLista') && window.SpeechRecognitionPhrase && 'phrases' in r) {
    try { r.phrases = nomesDoLivro().map(t => new SpeechRecognitionPhrase(t, 5)); } catch { frasesOk = false; }
  }
  qMic.classList.add('ouvindo'); qMic.setAttribute('aria-pressed', 'true'); q.value = ''; q.placeholder = 'Fale o nome agora…'; res.style.display = 'none';
  // A lista de nomes nunca pode impedir o microfone de funcionar: se a escuta com a lista falhar de qualquer
  // jeito (erro ou fim sem ouvir nada), o site escuta de novo sem ela e não usa mais a lista neste aparelho.
  const comLista = !!(r.phrases && r.phrases.length);
  let teve = false;
  const fechar = () => { if (ouvindo === r) ouvindo = null; qMic.classList.remove('ouvindo'); qMic.setAttribute('aria-pressed', 'false'); q.placeholder = ph; };
  // Erro da própria lista: não usa mais a lista neste aparelho. Fim calado: só esta vez escuta sem a lista.
  const semLista = sempre => { if (sempre) { frasesOk = false; try { localStorage.setItem('micSemLista', '1'); } catch {} } else umaSemLista = true; teve = true; r.onend = () => {}; fechar(); setTimeout(() => qMic.click(), 300); };
  r.onresult = e => { teve = true; const alts = [...e.results[0]].map(x => x.transcript.trim()).filter(Boolean); if (!alts.length) { avisoBusca('Não entendi. Toque no microfone e fale de novo.'); return; } q.value = alts[0]; search(alts, true); };
  r.onerror = e => {
    if (e.error === 'aborted') { teve = true; return; }
    if (comLista && !['not-allowed', 'service-not-allowed', 'no-speech', 'network', 'audio-capture'].includes(e.error)) { semLista(true); return; }
    teve = true;
    avisoBusca(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'O celular não deixou usar o microfone. Peça a alguém para liberar o microfone para este site.'
      : e.error === 'no-speech' ? 'Não ouvi nada. Toque no microfone e fale o nome.' : e.error === 'network' ? 'Sem internet para entender a fala. Tente de novo daqui a pouco.'
      : e.error === 'audio-capture' ? 'Não achei o microfone. Veja se ele está ligado e toque de novo.'
      : `Não entendi. Toque no microfone e fale de novo. (código: ${e.error || 'sem código'})`);
  };
  // Terminou sem ouvir nada e sem erro: avisa, nunca fica calado.
  r.onend = () => { fechar(); if (!teve) { if (comLista) semLista(false); else avisoBusca('Não ouvi nada. Toque no microfone e fale o nome.'); } };
  try { r.start(); } catch (err) { teve = true; fechar(); avisoBusca(`Não consegui ligar o microfone. Toque de novo. (código: ${err && err.name || 'erro'})`); }
});

/* ---------- formulário de pessoa ---------- */
const FIELDS = ['name', 'given', 'nick', 'nicks', 'sex', 'birth', 'birthPlace', 'death', 'deathPlace', 'fatherId', 'motherId', 'spouseId', 'marriage', 'marriagePlace', 'relation', 'descendants', 'color', 'origin', 'notes', 'sources'];
const DESC = { nao_teve: 'Não teve descendentes', nao_deixou: 'Não deixou descendentes' };
const COLOR = { branca: 'Branca', preta: 'Preta', parda: 'Parda', amarela: 'Amarela', indigena: 'Indígena' };
const dlg = $('#dlg'), form = $('#form');
// Pai, mãe e cônjuge: a lista mostra só quem faz sentido. Para pai e mãe: o sexo certo (ou não informado),
// ninguém da própria descendência e ninguém que não possa ter nascido pelo menos 10 anos antes.
// Sem data de nascimento, o ano é estimado pela família: quem tem pais nasceu pelo menos 10 anos depois deles,
// quem tem filhos nasceu pelo menos 10 anos antes deles, e ninguém nasce depois de falecer.
// Ex.: neto de quem nasceu em 1927 nasceu em 1947 ou depois; não pode ser pai de quem nasceu em 1933.
// Quem já está escolhido continua na lista. "+ Adicionar pessoa nova" fica logo no começo.
function descendentesDe(id) { const out = new Set(), fila = [id]; while (fila.length) for (const k of childrenOf(fila.shift())) if (!out.has(k.id)) { out.add(k.id); fila.push(k.id); } return out; }
function fillSelect(sel, val, excl, addNew, role) {
  const desc = excl ? descendentesDe(excl) : new Set(), fx = faixasNasc();
  const filhoAte = anoCampo('birth') || (excl && fx.hi[excl]) || new Date().getFullYear();
  const ok = p => {
    if (p.id === val) return true;
    if (p.id === excl || desc.has(p.id)) return false;
    if (role === 'father' && p.sex === 'f') return false;
    if (role === 'mother' && p.sex === 'm') return false;
    if ((role === 'father' || role === 'mother') && fx.lo[p.id] > filhoAte - 10) return false;
    return true;
  };
  const opts = Object.values(people).filter(ok).sort(byName);
  sel.innerHTML = '<option value="">Não informado</option>' + (addNew ? '<option value="__new__">+ Adicionar pessoa nova</option>' : '') + opts.map(p => `<option value="${esc(p.id)}">${esc(dn(p))}${yr(p) !== '—' ? ' (' + esc(yr(p)) + ')' : ''}</option>`).join('');
  sel.value = val || '';
}
/* ---------- datas: dia, mês e ano em listas (no celular abrem como rolagem) ---------- */
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const pad2 = n => String(n).padStart(2, '0');
function parseDate(v) {
  v = String(v || '').trim(); if (!v) return { d: '', m: '', y: '', c: false };
  const c = /^c\.\s*/i.test(v), r = v.replace(/^c\.\s*/i, '');
  let x;
  if ((x = r.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\?{4})$/))) return { d: +x[1], m: +x[2], y: x[3] === '????' ? '' : x[3], c };
  if ((x = r.match(/^(\d{1,2})\/(\d{4}|\?{4})$/))) return { d: '', m: +x[1], y: x[2] === '????' ? '' : x[2], c };
  if ((x = r.match(/^(\d{4})$/))) return { d: '', m: '', y: x[1], c };
  return null; // texto livre: fica no modo "escrever"
}
function formatDate({ d, m, y, c }) {
  if (!d && !m && !y) return '';
  const yy = y || '????';
  const s = d && m ? `${pad2(d)}/${pad2(m)}/${yy}` : m ? `${pad2(m)}/${yy}` : y; if (!s) return '';
  return (c ? 'c. ' : '') + s;
}
function setupDatePickers() {
  const years = []; for (let y = new Date().getFullYear(); y >= 1700; y--) years.push(y);
  for (const box of document.querySelectorAll('.datef')) {
    const inp = box.querySelector('input');
    const w = document.createElement('div'); w.className = 'dsel';
    w.innerHTML = `<select id="${inp.name}-d" data-p="d" aria-label="Dia"><option value="">Dia</option>${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}</select>
      <select id="${inp.name}-m" data-p="m" aria-label="Mês"><option value="">Mês</option>${MESES.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('')}</select>
      <select id="${inp.name}-y" data-p="y" aria-label="Ano"><option value="">Ano</option>${years.map(y => `<option>${y}</option>`).join('')}</select>
      <label class="aprox"><input type="checkbox" id="${inp.name}-aprox" data-p="c"> aproximada</label>`;
    const tog = document.createElement('button'); tog.type = 'button'; tog.className = 'link dtog';
    box.insertBefore(w, inp); box.appendChild(tog);
    const sel = k => w.querySelector(`[data-p="${k}"]`);
    const sync = () => { inp.value = formatDate({ d: sel('d').value, m: sel('m').value, y: sel('y').value, c: sel('c').checked }); };
    w.addEventListener('change', sync);
    box.setMode = manual => { box.classList.toggle('manual', manual); tog.textContent = manual ? 'escolher na lista' : 'escrever de outro jeito'; };
    // Lista de anos dentro de um intervalo (ex.: o pai nasceu pelo menos 10 anos antes do filho). Um ano já salvo fora dele continua na lista.
    box.setYears = (min = 1700, max = new Date().getFullYear(), subindo = false) => {
      const ys = sel('y'), cur = String((parseDate(inp.value) || {}).y || ys.value || ''); const list = []; for (let y = max; y >= min; y--) list.push(y);
      if (cur && !list.includes(+cur)) list.push(+cur);
      list.sort((a, b) => subindo ? a - b : b - a);
      ys.innerHTML = '<option value="">Ano</option>' + list.map(y => `<option>${y}</option>`).join(''); ys.value = cur;
    };
    box.load = () => { const p = parseDate(inp.value); box.setMode(!p); const q = p || { d: '', m: '', y: '', c: false }; sel('d').value = q.d; sel('m').value = q.m; sel('y').value = q.y; sel('c').checked = q.c; };
    tog.addEventListener('click', () => { const manual = !box.classList.contains('manual'); if (!manual) { const p = parseDate(inp.value); if (!p) inp.value = ''; } box.load(); box.setMode(manual); if (manual) inp.focus(); });
  }
}
setupDatePickers();
// Quem é pai ou mãe nasceu pelo menos 10 anos antes dos filhos; quem é filho, pelo menos 10 anos depois dos pais.
// E ninguém falece antes de nascer. As listas de anos já começam nesses limites.
// "Escrever de outro jeito" continua aceitando qualquer data (registros antigos às vezes discordam).
const anoDe = p => Number((String(p?.birth || '').match(/\d{4}/) || [])[0]) || 0;
const anoCampo = n => Number((String(form.elements[n].value).match(/\d{4}/) || [])[0]) || 0;
// Faixa possível do ano de nascimento de cada pessoa: lo (mais cedo) e hi (mais tarde), pela própria data,
// pela data de falecimento e pelos pais, avós, filhos e netos. Calculado na hora, nada é guardado.
function faixasNasc() {
  const hoje = new Date().getFullYear(), lo = {}, hi = {}, todos = Object.values(people);
  for (const p of todos) { const a = anoDe(p), m = Number((String(p.death || '').match(/\d{4}/) || [])[0]) || 0; lo[p.id] = a || 1500; hi[p.id] = a || Math.min(hoje, m || hoje); }
  for (let volta = 0, mudou = true; mudou && volta < 60; volta++) {
    mudou = false;
    for (const p of todos) for (const f of ['fatherId', 'motherId']) {
      const pai = P(p[f]); if (!pai) continue;
      if (!anoDe(p) && lo[pai.id] + 10 > lo[p.id]) { lo[p.id] = lo[pai.id] + 10; mudou = true; }
      if (!anoDe(pai) && hi[p.id] - 10 < hi[pai.id]) { hi[pai.id] = hi[p.id] - 10; mudou = true; }
    }
  }
  return { lo, hi };
}
function limitesDatas() {
  const fx = faixasNasc(), kids = editing ? childrenOf(editing) : [];
  if (ctx.parentOf && P(ctx.parentOf)) kids.push(P(ctx.parentOf));
  const pais = ['fatherId', 'motherId'].map(f => P(form.elements[f].value)).filter(Boolean);
  const nasc = anoCampo('birth'), morte = anoCampo('death'), hoje = new Date().getFullYear();
  const max = Math.min(hoje, morte || hoje, ...kids.map(k => fx.hi[k.id] - 10)), min = Math.max(1700, ...pais.map(q => fx.lo[q.id] + 10));
  form.elements.birth.closest('.datef').setYears(Math.min(min, max), max);
  // Falecimento: a lista começa no ano de nascimento e vai subindo (o ano mais provável fica logo no começo).
  form.elements.death.closest('.datef').setYears(nasc || 1700, hoje, !!nasc);
}
form.elements.fatherId.addEventListener('change', limitesDatas); form.elements.motherId.addEventListener('change', limitesDatas);
for (const n of ['birth', 'death']) form.elements[n].closest('.datef').addEventListener('change', limitesDatas);
form.elements.birth.closest('.datef').addEventListener('change', () => { for (const [f, r] of [['fatherId', 'father'], ['motherId', 'mother']]) fillSelect(form.elements[f], form.elements[f].value, editing, !!editing, r); });
function openForm(id, c = {}) {
  const p = id ? P(id) : {}; if (id ? !canEdit(p) : !canWrite()) return; if (c.confirmDel && !ownsP(p)) return;
  editing = id; ctx = c;
  $('#formTitle').textContent = c.confirmDel ? 'Excluir ' + p.name + '?' : id ? 'Editar ' + p.name : c.parentOf ? (c.parentRole === 'father' ? 'Pai de ' : 'Mãe de ') + P(c.parentOf).name : c.childOf ? 'Filho ou filha de ' + P(c.childOf).name : c.spouseOf ? 'Cônjuge de ' + P(c.spouseOf).name : c.siblingOf ? 'Irmão ou irmã de ' + P(c.siblingOf).name : 'Adicionar pessoa';
  for (const f of FIELDS) { const el = form.elements[f]; if (el.tagName !== 'SELECT' || f === 'sex' || f === 'color' || f === 'descendants' || f === 'relation') el.value = p[f] || ''; }
  document.querySelectorAll('.datef').forEach(b => b.load());
  form.elements.minorConsent.checked = false; formRules();
  fillSelect(form.elements.fatherId, p.fatherId, id, !!id, 'father'); fillSelect(form.elements.motherId, p.motherId, id, !!id, 'mother'); fillSelect(form.elements.spouseId, p.spouseId, id, !!id, 'spouse');
  $('#parentHint').hidden = !c.childOf;
  // Só preenche o outro pai/mãe quando a pessoa tem um único cônjuge ou companheiro conhecido.
  if (c.childOf) { const par = P(c.childOf), sp = [...new Set([...spousesOf(par.id), ...childrenOf(par.id).map(k => k.fatherId === par.id ? k.motherId : k.fatherId).filter(x => x && P(x))])]; form.elements[par.sex === 'f' ? 'motherId' : 'fatherId'].value = par.id; if (sp.length === 1) form.elements[par.sex === 'f' ? 'fatherId' : 'motherId'].value = sp[0]; }
  if (c.parentOf) { form.elements.sex.value = c.parentRole === 'father' ? 'm' : 'f'; const ch = P(c.parentOf), other = c.parentRole === 'father' ? ch.motherId : ch.fatherId; if (P(other)) form.elements.spouseId.value = other; }
  // Irmãos: os mesmos pais por padrão; para meio-irmãos, é só trocar o pai ou a mãe aqui.
  if (c.siblingOf) { const sb = P(c.siblingOf); form.elements.fatherId.value = sb.fatherId || ''; form.elements.motherId.value = sb.motherId || ''; }
  if (c.spouseOf) { form.elements.spouseId.value = c.spouseOf; const o = P(c.spouseOf); if (o.sex) form.elements.sex.value = o.sex === 'm' ? 'f' : 'm'; }
  // Estado civil: pessoa nova começa como solteiro(a), menos quando já vem ligada a um cônjuge. Ficha que já existe mostra o
  // que está guardado; se alguém foi cadastrado depois como cônjuge dela, deixa de aparecer como solteiro(a).
  if (!id) form.elements.relation.value = form.elements.spouseId.value ? '' : 'solteiro';
  else if (p.relation === 'solteiro' && Object.values(people).some(q => q.spouseId === id && q.relation !== 'filhos')) form.elements.relation.value = '';
  limitesDatas();
  relRules();
  rascAbrir();
  $('#delBtn').hidden = !c.confirmDel; $('#saveBtn').hidden = !!c.confirmDel;
  [...form.querySelectorAll('input,select,textarea')].forEach(el => { el.disabled = !!c.confirmDel; });
  $('#formErr').textContent = c.confirmDel ? 'A pessoa será removida para toda a família. As informações e documentos ligados a ela continuam guardados.' : '';
  dlg.showModal(); if (c.confirmDel) $('#delBtn').focus(); else form.elements.name.focus();
}
// Regras dos termos no formulário: menor de idade e dados sensíveis de pessoas vivas.
const yNow = new Date().getFullYear();
function formRules() {
  const b = Number((String(form.elements.birth.value).match(/\d{4}/) || [])[0]), dead = !!(form.elements.death.value.trim() || form.elements.deathPlace.value.trim()) || (b && b <= 1915);
  const minor = !dead && b && b > yNow - 18;
  $('#minorWrap').hidden = !minor || (editing && P(editing)?.minorOk);
  const p = editing ? P(editing) : null, selfOrDead = dead || (p && isSelfP(p));
  for (const k of ['color', 'origin']) form.elements[k].disabled = !selfOrDead && !(p && p[k]);
  $('#sensHint').hidden = selfOrDead;
}
// Estado civil: solteiro(a) esconde o cônjuge; amigados e companheiros falam de união em vez de casamento.
function relRules() {
  const r = form.elements.relation.value, solteiro = r === 'solteiro';
  $('#spouseWrap').hidden = solteiro; $('#unionWrap').hidden = solteiro || r === 'filhos';
  if (solteiro) form.elements.spouseId.value = '';
  $('#unionDateLbl').textContent = r ? 'Desde quando' : 'Data do casamento';
  $('#unionPlaceLbl').textContent = r ? 'Onde viveram juntos' : 'Local do casamento';
}
form.elements.relation.addEventListener('change', relRules);
form.addEventListener('input', formRules); form.addEventListener('change', formRules);
// Pai/Mãe/Cônjuge só listam quem já está cadastrado; "+ Pessoa nova" manda para o formulário certo em vez de travar a busca.
for (const [field, role] of [['fatherId', 'father'], ['motherId', 'mother'], ['spouseId', 'spouse']]) {
  form.elements[field].addEventListener('change', e => {
    if (e.target.value !== '__new__' || !editing) return;
    // Guarda o que já foi escrito nesta ficha antes de abrir a pessoa nova (volta quando abrir esta ficha de novo).
    e.target.value = rascBase ? rascBase[field] : ''; clearTimeout(rascT); rascGuardar();
    const who = editing;
    openForm(null, role === 'spouse' ? { spouseOf: who } : { parentOf: who, parentRole: role });
  });
}
/* ---------- rascunho: o que a pessoa escreve fica guardado neste aparelho até salvar ---------- */
// Nada vai para o servidor antes do Salvar (cada gravação avisa os parentes, e meia ficha não deve aparecer
// para a família). Mas se a janela fechar, a bateria acabar ou ela tocar em "+ Adicionar pessoa nova",
// o que já escreveu volta quando abrir a mesma ficha de novo. O rascunho some ao salvar ou ao descartar.
let rascBase = null, rascT = null;
const rascChave = () => 'rascunho' + BASE + ':' + (me?.id || '') + ':' + (editing || 'nova:' + ['parentOf', 'childOf', 'spouseOf', 'siblingOf'].map(k => ctx[k] ? k + '=' + ctx[k] + (ctx.parentRole || '') : '').join(''));
const rascValores = () => Object.fromEntries(FIELDS.filter(f => form.elements[f]).map(f => [f, String(form.elements[f].value || '')]));
const rascLer = () => { try { const r = JSON.parse(localStorage.getItem(rascChave()) || 'null'); return r && Date.now() - r.t < 60 * 864e5 ? r : null; } catch { return null; } };
const rascApagar = () => { try { localStorage.removeItem(rascChave()); } catch {} };
function rascGuardar() {
  if (!rascBase || ctx.confirmDel) return;
  const v = rascValores(), mudou = Object.fromEntries(Object.entries(v).filter(([f, x]) => x !== rascBase[f]));
  try {
    if (!Object.keys(mudou).length) { rascApagar(); $('#rascStatus').textContent = ''; return; }
    localStorage.setItem(rascChave(), JSON.stringify({ t: Date.now(), v: mudou }));
    $('#rascStatus').textContent = 'Rascunho guardado neste aparelho. Toque em Salvar para mandar para a família.';
  } catch { $('#rascStatus').textContent = ''; }
}
function rascAbrir() {
  rascBase = null; $('#rascHint').hidden = true; $('#rascStatus').textContent = '';
  if (ctx.confirmDel) return;
  const base = rascValores(), r = rascLer();
  if (r) {
    for (const [f, x] of Object.entries(r.v)) {
      const el = form.elements[f]; if (!el) continue;
      const role = { fatherId: 'father', motherId: 'mother', spouseId: 'spouse' }[f];
      if (role) fillSelect(el, x, editing, !!editing, role); else el.value = x;
    }
    // Rascunho com cônjuge escolhido, de antes de "Solteiro(a)" ser o padrão: não perde o cônjuge.
    if (r.v.spouseId && !('relation' in r.v) && form.elements.relation.value === 'solteiro') form.elements.relation.value = '';
    document.querySelectorAll('.datef').forEach(b => b.load());
    formRules(); limitesDatas(); relRules();
    $('#rascHint').hidden = false;
  }
  rascBase = base;
}
form.addEventListener('input', () => { clearTimeout(rascT); rascT = setTimeout(rascGuardar, 400); });
form.addEventListener('change', () => { clearTimeout(rascT); rascGuardar(); });
dlg.addEventListener('close', () => { clearTimeout(rascT); rascGuardar(); rascBase = null; });
$('#rascDescartar').addEventListener('click', () => { rascApagar(); const id = editing, c = ctx; rascBase = null; dlg.close(); openForm(id, c); });
form.addEventListener('submit', async e => {
  e.preventDefault(); if (ctx.confirmDel) return;
  const d = {}; for (const f of FIELDS) d[f] = String(form.elements[f].value || '').trim();
  if (form.elements.minorConsent.checked) d.minorConsent = true;
  if (!d.name) { $('#formErr').textContent = 'Escreva pelo menos o nome.'; return; }
  $('#saveBtn').disabled = true; $('#formErr').textContent = 'Salvando…';
  try {
    if (editing) await api('/api/people/' + encodeURIComponent(editing), { method: 'PUT', body: d });
    else {
      const r = await api('/api/people', { method: 'POST', body: { ...d, parentOf: ctx.parentOf, parentRole: ctx.parentRole } });
      if (!ctx.parentOf && !ctx.childOf && !ctx.spouseOf && !ctx.siblingOf) focus = r.id;
    }
    rascApagar(); rascBase = null; dlg.close(); await load();
  } catch (err) { $('#formErr').textContent = err.message; if (err.code === 'minor') $('#minorWrap').hidden = false; }
  finally { $('#saveBtn').disabled = false; }
});
$('#delBtn').addEventListener('click', async () => {
  const p = P(editing); if (!p) return;
  try { await api('/api/people/' + encodeURIComponent(p.id), { method: 'DELETE' }); dlg.close(); focus = p.fatherId || p.motherId || null; await load(); }
  catch (err) { $('#formErr').textContent = err.message; }
});
$('#addBtn').addEventListener('click', () => openForm(null, {}));

/* ---------- informação ---------- */
const ndlg = $('#ndlg'), nform = $('#nform'); let notePerson = null, noteKind = 'info';
function openNote(id, kind) {
  if (!canContribute()) return;
  notePerson = id; noteKind = kind;
  $('#nTitle').textContent = (kind === 'memory' ? 'Lembrança de ' : 'Informação sobre ') + P(id).name;
  $('#nHelp').textContent = kind === 'memory' ? 'Conte uma lembrança, uma história, um ensinamento ou um recado sobre esta pessoa. Fica com o seu nome.' : 'Escreva o que você sabe: datas, lugares, correções. Diga de onde veio a informação, se souber.';
  $('#nVoiceBtn').parentElement.hidden = !(canWrite() && canRecord());
  nform.reset(); $('#nErr').textContent = ''; ndlg.showModal(); nform.elements.text.focus();
}
nform.addEventListener('submit', async e => {
  e.preventDefault();
  try { await api(`/api/people/${encodeURIComponent(notePerson)}/notes`, { method: 'POST', body: { text: nform.elements.text.value, kind: noteKind } }); ndlg.close(); await load(); }
  catch (err) { $('#nErr').textContent = err.message; }
});

/* ---------- vídeos e links ---------- */
const ldlg = $('#ldlg'), lform = $('#lform'); let linkPerson = null;
function openLink(id) { if (!canContribute()) return; linkPerson = id; $('#lTitle').textContent = 'Vídeo ou link de ' + P(id).name; lform.reset(); $('#lErr').textContent = ''; ldlg.showModal(); lform.elements.url.focus(); }
lform.addEventListener('submit', async e => {
  e.preventDefault();
  try { await api(`/api/people/${encodeURIComponent(linkPerson)}/links`, { method: 'POST', body: { url: lform.elements.url.value, title: lform.elements.title.value } }); ldlg.close(); await load(); }
  catch (err) { $('#lErr').textContent = err.message; }
});

/* ---------- ligação com outro livro ---------- */
$('#xform').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target, p = P(focus); if (!p) return;
  try {
    await api('/api/cross-link/request', { method: 'POST', body: { personId: p.id, tudo: me.role === 'admin', toBook: f.elements.toBook.value, guessName: f.elements.guessName.value } });
    $('#xdlg').close(); await load();
  } catch (err) { $('#xErr').textContent = err.message; }
});

/* ---------- documentos ---------- */
const fdlg = $('#fdlg'), fform = $('#fform'); let filePerson = null;
function openFiles(id) { if (!canContribute()) return; filePerson = id; $('#fTitle').textContent = 'Fotos e documentos de ' + P(id).name; fform.reset(); $('#fErr').textContent = ''; fdlg.showModal(); }
fform.addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(fform); fd.set('doc', fform.elements.doc.checked ? '1' : '0');
  $('#fSave').disabled = true; $('#fErr').textContent = 'Enviando…';
  try { await api(`/api/people/${encodeURIComponent(filePerson)}/files`, { method: 'POST', body: fd }); fdlg.close(); await load(); $('#status').textContent = fd.get('doc') === '1' ? 'Documento enviado ao administrador. Por segurança, só ele tem acesso à imagem; os dados do documento entram na ficha.' : 'Foto enviada.'; toast(fd.get('doc') === '1' ? 'Pronto! Documento enviado ao administrador.' : 'Pronto! Foto enviada.'); }
  catch (err) { $('#fErr').textContent = err.message; }
  finally { $('#fSave').disabled = false; }
});
function openViewer(id) {
  const f = files.find(x => x.id === id); if (!f) return;
  const url = BASE + '/api/files/' + encodeURIComponent(id);
  $('#vCap').textContent = (f.caption ? f.caption + ' · ' : '') + f.name + ' · enviado por ' + who(f.createdBy);
  $('#vDl').href = url + '?download=1';
  const body = $('#vBody');
  body.innerHTML = f.mime.startsWith('image/') && !/hei[cf]/.test(f.mime) ? `<img src="${url}" alt="${esc(f.caption || f.name)}">` :
    f.mime === 'application/pdf' ? `<iframe src="${url}" title="${esc(f.name)}"></iframe>` : '<p class="none" style="padding:20px">Este formato não abre no navegador. Use "Baixar".</p>';
  $('#vdlg').showModal();
}

$('#famform').addEventListener('submit', async e => {
  e.preventDefault();
  try { const r = await api('/api/admin/family-name', { method: 'PUT', body: { name: e.target.elements.name.value } }); familyName = r.name; $('#hsub').textContent = r.name; document.title = document.title.split(' · ')[0] + ' · ' + r.name; $('#aErr').textContent = ''; }
  catch (err) { $('#aErr').textContent = err.message; }
});

$('#termsOk').addEventListener('click', async () => { try { await api('/api/me/accept-terms', { method: 'POST' }); $('#termsdlg').close(); } catch (err) { $('#termsErr').textContent = err.message; } });
$('#termsNo').addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); });
$('#termsdlg').addEventListener('cancel', e => e.preventDefault()); // não fecha com Esc

let repTarget = null;
$('#repform').addEventListener('submit', async e => {
  e.preventDefault();
  try { await api('/api/reports', { method: 'POST', body: { ...repTarget, reason: e.target.elements.reason.value } }); $('#repdlg').close(); $('#status').textContent = 'Denúncia enviada ao administrador. Obrigado.'; toast('Denúncia enviada. Obrigado.'); }
  catch (err) { $('#repErr').textContent = err.message; }
});

/* ---------- avisos ---------- */
async function loadNotifCount() {
  try { const d = await api('/api/notifications'); $('#notifBtn').textContent = d.unread ? `Avisos (${d.unread})` : 'Avisos'; $('#notifBtn').classList.toggle('hot', !!d.unread); menuSinal(); return d; } catch { return null; }
}
$('#notifBtn').addEventListener('click', async () => {
  const d = await loadNotifCount(); if (!d) return;
  $('#avList').innerHTML = d.notifications.length ? `<ul class="notes">${d.notifications.map(n => `<li class="${n.readAt ? '' : 'unread'}">${esc(n.text)}${n.bookRequest ? (n.bookRequest.pending ? approveBox(n.bookRequest.id, '') : n.bookRequest.code ? bookDone(n.bookRequest) : '') : ''}<small>${esc(fmtDate(n.createdAt))}${n.personId && P(n.personId) ? ` · <button type="button" class="link" data-go="${esc(n.personId)}">ver a ficha</button>` : ''}</small></li>`).join('')}</ul>` : '<p class="none">Nenhum aviso ainda.</p>';
  $('#avMail').checked = !!d.emailUpdates;
  $('#avdlg').showModal();
  if (d.unread) { await api('/api/notifications/read', { method: 'POST' }).catch(() => {}); $('#notifBtn').textContent = 'Avisos'; $('#notifBtn').classList.remove('hot'); menuSinal(); }
});

$('#avList').addEventListener('click', e => { const cu = e.target.closest('[data-copyurl]'); if (cu) copy(cu.dataset.copyurl, cu); const ab = e.target.closest('[data-bookapprove]'); if (ab) approveBook(ab); });
$('#avMail').addEventListener('change', e => api('/api/me/email-updates', { method: 'PUT', body: { on: e.target.checked } }).catch(err => alertStatus(err)));

document.addEventListener('click', e => { const b = e.target.closest('[data-themebtn]'); if (b) { window.cycleTheme(); toast(b.textContent.replace('Tema: auto', 'Tema: automático (como o aparelho)')); } });

/* ---------- senha ---------- */
$('#pwBtn').addEventListener('click', () => { $('#pform').reset(); $('#pErr').textContent = ''; $('#pdlg').showModal(); });
$('#pform').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  try { await api('/api/password', { method: 'POST', body: { current: f.elements.current.value, password: f.elements.password.value } }); $('#pdlg').close(); $('#status').textContent = 'Senha alterada.'; toast('Pronto! Senha trocada.'); }
  catch (err) { $('#pErr').textContent = err.message; }
});
$('#delform').addEventListener('submit', async e => {
  e.preventDefault(); const b = e.target.querySelector('button.danger');
  if (!(await confirmBtn(b))) return;
  try { await api('/api/me/delete', { method: 'POST', body: { password: e.target.elements.password.value } }); location.href = BASE + '/'; }
  catch (err) { $('#delErr').textContent = err.message; }
});
// Ao sair, apaga os rascunhos desta conta neste aparelho (podem ter dados pessoais, e o celular pode ser emprestado).
$('#logoutBtn').addEventListener('click', async () => { try { const pre = 'rascunho' + BASE + ':' + (me?.id || '') + ':'; Object.keys(localStorage).filter(k => k.startsWith(pre)).forEach(k => localStorage.removeItem(k)); } catch {} await api('/api/logout', { method: 'POST' }).catch(() => {}); me = null; location.href = BASE + '/'; });

/* ---------- pedir para participar ---------- */
$('#askBtn').addEventListener('click', () => { $('#rform').reset(); $('#rErr').textContent = ''; $('#rdlg').showModal(); });
$('#rform').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  try {
    const r = await api('/api/access-requests', { method: 'POST', body: { name: f.elements.name.value, email: f.elements.email.value, relation: f.elements.relation.value, message: f.elements.message.value } });
    $('#rdlg').close();
    $('#notice').innerHTML = r.mail ? '<b>Pedido enviado.</b> Quando o administrador aprovar, você recebe um e-mail com o link para criar a sua senha. Ao voltar a este site, você também verá aqui se já foi aprovado.' : '<b>Pedido enviado.</b> Você vai receber o link para criar a sua senha quando o administrador aprovar.';
    $('#notice').hidden = false; scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) { $('#rErr').textContent = err.message; }
});

/* ---------- administração ---------- */
// Pessoas que ainda podem receber conta: vivas e sem conta ligada. "guess" pré-seleciona quem tem o nome igual.
let linkedIds = new Set();
function personOptions(guess) {
  const g = norm(guess || '').trim();
  const list = Object.values(people).filter(p => !isDead(p) && !linkedIds.has(p.id)).sort(byName);
  const pick = g && (list.find(p => norm(p.name) === g) || list.find(p => { const w = g.split(/\s+/); return w.length > 1 && w.every(x => norm(p.name).split(/\s+/).includes(x)); }));
  return `<option value="">Quem é na árvore? (opcional)</option>` + list.map(p => `<option value="${esc(p.id)}"${pick && pick.id === p.id ? ' selected' : ''}>${esc(p.name)}${nickOf(p) ? ' (' + esc(nickOf(p)) + ')' : ''}</option>`).join('');
}
const REQ_STATUS = { pending: 'aguardando', approved: 'aprovado, falta criar a senha', rejected: 'recusado', joined: 'entrou', cancelled: 'cancelado' };
async function loadRequests() {
  const d = await api('/api/admin/access-requests'), box = $('#requests');
  const pend = d.requests.filter(r => r.status === 'pending');
  $('#reqCount').textContent = pend.length ? `(${pend.length} aguardando)` : '';
  $('#adminBtn').textContent = pend.length ? `Administrar (${pend.length})` : 'Administrar'; menuSinal();
  box.innerHTML = d.requests.length ? `<table class="tbl"><tbody>${d.requests.map(r => `<tr><td><b>${esc(r.name)}</b><br><span class="note">${esc(r.email)}</span></td><td>${esc(r.relation)}${r.message ? `<br><span class="note">${esc(r.message)}</span>` : ''}</td><td class="note">${esc(fmtDate(r.createdAt))}</td><td>${r.status === 'pending'
    ? `<select id="reqperson-${r.id}" data-reqperson="${r.id}">${personOptions(r.name)}</select> <select id="reqrole-${r.id}" data-reqrole="${r.id}"><option value="member">Pode adicionar</option><option value="viewer">Ver e deixar lembranças</option></select> <button type="button" class="primary" data-approve="${r.id}">Aprovar</button> <button type="button" class="link" data-reject="${r.id}">recusar</button>`
    : `${esc(REQ_STATUS[r.status] || r.status)}${r.status === 'approved' && r.inviteToken ? ` <button type="button" class="link" data-copyurl="${esc(inviteUrl(r.inviteToken))}">copiar convite</button> <button type="button" class="link" data-reqcancel="${r.id}">cancelar convite</button>` : ''}${['rejected', 'cancelled', 'joined'].includes(r.status) ? ` <button type="button" class="link" data-reqdel="${r.id}">apagar da lista</button>` : ''}`}</td></tr>`).join('')}</tbody></table>` : '<p class="none">Nenhum pedido. Quem entra pelo link da família pode pedir para participar.</p>';
}
async function loadActivity() {
  const box = $('#activity');
  try {
    const d = await api('/api/admin/activity');
    box.innerHTML = d.activity.length ? `<table class="tbl"><tbody>${d.activity.map(a => `<tr><td>${esc(new Date(a.at).toLocaleString('pt-BR'))}</td><td>${esc(a.name || 'sistema')}</td><td>${esc(a.action)}</td><td>${P(a.target) ? `<button type="button" class="link" data-go="${esc(a.target)}">${esc(dn(P(a.target)))}</button>` : esc(a.target || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="none">Nada registrado ainda.</p>';
  } catch (err) { box.textContent = err.message; }
}
const ROLE = { admin: 'Administrador', member: 'Pode adicionar', viewer: 'Ver e deixar lembranças' };
async function loadFamilyLink() {
  const d = await api('/api/admin/family-link'), box = $('#famLink');
  const url = d.token ? `${location.origin}${BASE}/familia/${d.token}` : '';
  box.innerHTML = url ? `<div class="newinv"><b>Link ativo:</b><br><span>${esc(url)}</span><br><button type="button" class="primary" data-copyurl="${esc(url)}">Copiar link</button></div>
    <div class="actions"><button type="button" id="famNew">Trocar link (o atual para de funcionar)</button><button type="button" class="danger" id="famOff">Desligar link</button></div>`
    : `<p class="none">Nenhum link ativo.</p><div class="actions"><button type="button" class="primary" id="famNew">Criar link da família</button></div>`;
}
async function loadReports() {
  const d = await api('/api/admin/reports'); const open = d.reports.filter(r => r.status === 'open');
  $('#repCount').textContent = open.length ? `(${open.length} abertas)` : '';
  const K = { person: 'a ficha', note: 'uma informação', file: 'uma foto ou documento', media: 'um link' };
  const quem = r => `<b>${esc(r.byName || 'conta removida')}</b> denunciou ${K[r.kind]}${r.personId && P(r.personId) ? ` de ${esc(P(r.personId).name)}` : ''}`;
  $('#repList').innerHTML = d.reports.length ? d.reports.map(r => r.status === 'open'
    ? `<div class="alert"><p><b>${esc(r.byName || 'conta removida')}</b> denunciou ${K[r.kind]}${r.personId && P(r.personId) ? ` de <button type="button" class="link" data-go="${esc(r.personId)}">${esc(P(r.personId).name)}</button>` : ''} <span class="note">${esc(fmtDate(r.createdAt))}</span></p><p>"${esc(r.reason)}"</p><div class="actions small"><button type="button" data-repclose="${r.id}">Marcar como resolvida</button></div></div>`
    : minimizado(`${quem(r)} <span class="note">${esc(fmtDate(r.createdAt))} · resolvida</span>`, `<p>"${esc(r.reason)}"</p>${r.personId && P(r.personId) ? `<p><button type="button" class="link" data-go="${esc(r.personId)}">Abrir a ficha de ${esc(P(r.personId).name)}</button></p>` : ''}`)).join('') : '<p class="none">Nenhuma denúncia.</p>';
}
/* Item já resolvido (pedido atendido, denúncia resolvida, gravação já passada): aparece minimizado numa linha só,
   para não ocupar a janela (pedido do Leo, 22/12/2026). Tocar abre; "Minimizar" fecha de novo. */
const VER = '<span class="fver"><span class="abre">ver</span><span class="fecha">minimizar</span></span>';
const BOTAO_MIN = '<div class="actions small"><button type="button" class="link" data-minimizar>Minimizar</button></div>';
const minimizado = (resumo, corpo, attrs = '') => `<details class="feito"${attrs}><summary><span class="fres">${resumo}</span>${VER}</summary><div class="fcorpo">${corpo}${BOTAO_MIN}</div></details>`;
// "Como usar o site" em categorias, com uma lição para cada coisa (pedido do Leo, 24/12/2026).
// Cada lição ganha o "ver"/"minimizar" e o próprio alto-falante; o texto mora no index.html.
for (const d of document.querySelectorAll('#ajuda .feito')) {
  d.querySelector('summary').insertAdjacentHTML('beforeend', VER);
  d.querySelector('.fcorpo').insertAdjacentHTML('afterbegin', `<p class="sayrow"><button type="button" class="say" data-say="ajuda:${d.dataset.aj}" aria-label="Ouvir"></button><span>Ouvir esta parte</span></p>`);
  d.querySelector('.fcorpo').insertAdjacentHTML('beforeend', BOTAO_MIN);
}
// Cada um vê só o que a conta dele pode fazer. Chega tudo fechado, para a lista ficar curta.
function abrirAjuda() {
  const pode = { escreve: canWrite(), admin: me?.role === 'admin', principal: !isBook };
  for (const d of document.querySelectorAll('#ajuda [data-para]')) d.hidden = !pode[d.dataset.para];
  for (const d of document.querySelectorAll('#ajuda details')) d.open = false;
  for (const c of document.querySelectorAll('#ajuda .asec')) c.querySelector('.ajn').textContent = `(${c.querySelectorAll('.feito:not([hidden])').length})`;
  $('#howdlg').showModal(); $('#howdlg').scrollTop = 0;
}
// Cada seção de Administrar abre e minimiza do mesmo jeito: no título e no fim (pedido do Leo, 22/12/2026).
for (const d of document.querySelectorAll('.asec')) { d.querySelector('summary').insertAdjacentHTML('beforeend', VER); d.insertAdjacentHTML('beforeend', BOTAO_MIN); }
document.addEventListener('click', e => { const b = e.target.closest('[data-minimizar]'); if (b) { const d = b.closest('details.feito, .asec'); d.open = false; d.querySelector('summary').focus(); } });
// Aprovar um pedido de livro: o site cria o livro com código e manda o e-mail para a pessoa.
const approveBox = (id, name) => `<div class="cmdbox"><button type="button" class="primary" data-bookapprove="${id}">Aprovar e criar o livro</button><p class="note">Cria o livro da ${esc(name || 'família')} com um código curto e manda para a pessoa o endereço e a chave de instalação. Nada é misturado com o seu livro.</p></div>`;
const bookDone = r => `<div class="cmdbox"><p><b>Livro criado:</b> código <b>${esc(r.code)}</b> · <a href="${esc(r.url)}" target="_blank">${esc(r.url)}</a></p>${r.setupUrl ? `<p class="note">${r.mailed ? 'O e-mail com o endereço e a chave de instalação já foi para a pessoa.' : 'O e-mail não está configurado: mande você mesmo este link para a pessoa.'} Link de instalação (só para ela): <code>${esc(r.setupUrl)}</code></p><button type="button" data-copyurl="${esc(r.setupUrl)}">Copiar link de instalação</button>` : ''}</div>`;
async function approveBook(btn) {
  btn.disabled = true; btn.textContent = 'Criando…';
  try { const r = await api(`/api/admin/book-requests/${btn.dataset.bookapprove}/approve`, { method: 'POST' }); btn.closest('.cmdbox').outerHTML = bookDone(r); return r; }
  catch (err) { btn.disabled = false; btn.textContent = 'Aprovar e criar o livro'; btn.insertAdjacentHTML('afterend', `<p class="err">${esc(err.message)}</p>`); }
}
async function loadBookRequests() {
  const d = await api('/api/admin/book-requests');
  const pend = d.requests.filter(r => r.status === 'pending');
  $('#bookCount').textContent = pend.length ? `(${pend.length} aguardando)` : '';
  const pedido = r => `<p>${esc(r.name)} · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>${r.place ? ' · ' + esc(r.place) : ''}</p>${r.relatives ? `<p class="note">Parentes que já usam: ${esc(r.relatives)}</p>` : ''}${r.message ? `<p class="note">${esc(r.message)}</p>` : ''}
    ${r.maybeSame && r.maybeSame.length ? `<div class="hint"><b>Pode ser a mesma família:</b><ul>${r.maybeSame.map(m => `<li>${esc(m.label)}${m.strong ? ' <span class="tag">mesmo sobrenome e cidade</span>' : ' <span class="note">(mesmo sobrenome, cidade não informada)</span>'}</li>`).join('')}</ul>Antes de criar outro livro, pergunte se a pessoa não quer entrar no que já existe.</div>` : ''}
    ${r.bookCode ? bookDone({ code: r.bookCode, url: r.bookUrl }) : r.status === 'pending' ? approveBox(r.id, r.family) : ''}
    <div class="actions small">${r.status === 'pending' ? `<button type="button" data-bookreq="${r.id}" data-act2="done">Marcar como atendido</button>` : `<button type="button" class="link" data-bookreq="${r.id}" data-act2="reopen">reabrir</button>`}<button type="button" class="link danger" data-bookreq="${r.id}" data-act2="delete">apagar</button></div>`;
  $('#bookList').innerHTML = d.requests.length ? d.requests.map(r => r.status === 'pending'
    ? `<div class="alert"><p><b>${esc(r.family || '')}</b> <span class="note">${esc(fmtDate(r.createdAt))}</span></p>${pedido(r)}</div>`
    : minimizado(`<b>${esc(r.family || '')}</b> <span class="note">${esc(fmtDate(r.createdAt))} · atendido${r.bookCode ? ' · livro ' + esc(r.bookCode) : ''}</span>`, pedido(r))).join('') : '<p class="none">Nenhum pedido ainda. Divulgue o endereço /comecar.</p>';
  $('#codeBooks').innerHTML = d.codeBooks && d.codeBooks.length ? `<p class="note"><b>Livros criados (${d.codeBooks.length}):</b></p><ul class="notes">${d.codeBooks.map(b => `<li><b>${esc(b.code)}</b> · ${esc(b.family)}${b.place ? ' · ' + esc(b.place) : ''} · <a href="${esc(b.url)}" target="_blank">abrir</a><small>${esc(b.email)} · ${esc(fmtDate(b.createdAt))}</small></li>`).join('')}</ul>` : '';
}
// ---- autorização da ligação: uma janela com tudo o que pode passar, e o administrador autoriza ou não ----
// Abre sozinha quando chega um pedido (uma vez por visita), pelo botão em Administrar, ou para mudar as escolhas depois.
let xaPedidos = [], xaLigacoes = [], xaAtual = null;
const XA_OPC = ['nomes', 'datas', 'historias', 'repetidos'];
// Cada opção, de cada lado. Só passa o que os dois abriram.
const XA_NOME = { nomes: 'nomes dos parentes próximos e da linhagem', datas: 'datas e lugares dos falecidos', historias: 'histórias, lembranças e fotos', repetidos: 'soma dos parentes repetidos' };
const ladoAbriu = (l, k, meu) => k === 'historias' ? !!(meu ? l.myFicha : l.otherFicha) : (meu ? l.myLevel : l.otherLevel) >= (k === 'datas' ? 2 : 1) && (k === 'repetidos' ? !!(meu ? l.meuSim : l.simDeLa) : true);
const faltaEu = l => XA_OPC.some(k => ladoAbriu(l, k, false) && !ladoAbriu(l, k, true));
// Cada ligação abre e minimiza (pedido do Leo, 22/12/2026); o aparelho lembra a que ficou fechada.
const ligFechada = id => { try { return localStorage.getItem('xlFechada' + BASE + ':' + id) === '1'; } catch { return false; } };
// Guarda na hora: o evento toggle chega depois, e recarregar a página em seguida perdia a escolha.
new MutationObserver(l => {
  for (const { target: d } of l) if (d.dataset.xllig) try { const k = 'xlFechada' + BASE + ':' + d.dataset.xllig; if (d.open) localStorage.removeItem(k); else localStorage.setItem(k, '1'); } catch {}
}).observe($('#xlLinks'), { subtree: true, attributeFilter: ['open'] });
// Em Administrar, só um resumo; as escolhas ficam todas na janela (pedido do Leo, 22/12/2026).
function resumoLigacao(l) {
  const quais = (eu, la) => XA_OPC.filter(k => ladoAbriu(l, k, true) === eu && ladoAbriu(l, k, false) === la).map(k => XA_NOME[k]).join('; ');
  const passa = quais(true, true), faltaMeu = quais(false, true), faltaLa = quais(true, false);
  return `<p class="note"><b>Passa agora:</b> ${passa || 'só a pessoa em comum'}.</p>${faltaMeu ? `<p class="note"><b>Falta você autorizar:</b> ${faltaMeu}.</p>` : ''}${faltaLa ? `<p class="note"><b>Falta a outra família autorizar:</b> ${faltaLa}.</p>` : ''}`;
}
function xaDepende() { const f = $('#xaform').elements; for (const k of ['datas', 'repetidos']) { f[k].disabled = !f.nomes.checked; if (!f.nomes.checked) f[k].checked = false; } }
function abrirAutorizacao(o) {
  const f = $('#xaform'), pedido = !!o.pedido; f.reset(); xaAtual = o; $('#xaErr').textContent = '';
  $('#xaTitle').textContent = pedido ? 'Autorizar a ligação?' : 'O que passa entre os dois livros';
  $('#xaNao').hidden = !pedido; $('#xaPessoaL').hidden = !pedido; f.elements.pessoa.required = pedido;
  $('#xaSim').textContent = pedido ? 'Autorizar' : 'Salvar';
  $('#xaform .closeDlg').textContent = pedido ? 'Decidir depois' : 'Cancelar';
  if (pedido) {
    $('#xaQuem').textContent = o.pedido.title;
    const todos = Object.values(people).sort(byName), alvo = norm(o.pedido.guessName).trim(), iguais = todos.filter(p => norm(p.name).trim() === alvo);
    $('#xaPessoa').innerHTML = '<option value="">Escolha a pessoa</option>' + todos.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${yr(p) !== '—' ? ' (' + esc(yr(p)) + ')' : ''}</option>`).join('');
    if (iguais.length === 1) $('#xaPessoa').value = iguais[0].id; // dois com o mesmo nome: quem decide é a pessoa
  } else {
    const l = o.ligacao; $('#xaQuem').textContent = `Ligação com o ${laDe(l)}. Vale sempre a escolha mais fechada das duas famílias.`;
    // Mostra como está hoje. Do lado que nunca abriu nada, vem tudo marcado, como num pedido novo.
    if (XA_OPC.some(k => ladoAbriu(l, k, true))) for (const k of XA_OPC) f.elements[k].checked = ladoAbriu(l, k, true);
  }
  for (const k of XA_OPC) $(`#xaform [data-xala="${k}"]`).textContent = pedido ? '' : ladoAbriu(o.ligacao, k, false) ? 'A outra família já autorizou.' : 'A outra família ainda não autorizou.';
  xaDepende(); xaTudo(); f.closest('dialog').showModal();
}
$('#xaform').elements.nomes.addEventListener('change', e => { xaDepende(); if (e.target.checked) for (const k of ['datas', 'repetidos']) $('#xaform').elements[k].checked = true; });
function xaTudo() { $('#xaTudo').hidden = XA_OPC.every(k => $('#xaform').elements[k].checked); }
$('#xaTudo').addEventListener('click', () => { for (const k of XA_OPC) $('#xaform').elements[k].checked = true; xaDepende(); xaTudo(); });
$('#xaform').addEventListener('change', xaTudo);
async function xaResponder(url, body, btn) {
  btn.disabled = true; $('#xaErr').textContent = '';
  try { await api(url, { method: 'POST', body }); $('#xadlg').close(); await load(); if ($('#adlg')?.open) loadCrossLinks(); }
  catch (err) { $('#xaErr').textContent = err.message; }
  btn.disabled = false;
}
$('#xaform').addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.elements, opcoes = Object.fromEntries(XA_OPC.map(k => [k, f[k].checked]));
  if (xaAtual.pedido) xaResponder(`/api/admin/cross-links/${xaAtual.pedido.id}/decide`, { matchPersonId: f.pessoa.value, opcoes }, $('#xaSim'));
  else xaResponder(`/api/admin/cross-links/link/${xaAtual.ligacao.requestId}/juntar`, { opcoes }, $('#xaSim'));
});
$('#xaNao').addEventListener('click', async e => { const b = e.currentTarget; if (await confirmBtn(b)) xaResponder(`/api/admin/cross-links/${xaAtual.pedido.id}/decide`, {}, b); });
document.addEventListener('click', e => {
  const v = e.target.closest('[data-xlver]'); if (v) { const pedido = xaPedidos.find(x => String(x.id) === v.dataset.xlver); if (pedido) abrirAutorizacao({ pedido }); return; }
  const o = e.target.closest('[data-xlopc]'); if (o) { const ligacao = [...xaLigacoes, ...Object.values(crossLinks)].find(x => String(x.requestId) === o.dataset.xlopc); if (ligacao) abrirAutorizacao({ ligacao }); }
});
async function pedidoDeLigacao() {
  let visto = ''; try { visto = sessionStorage.getItem('xaVisto' + BASE) || ''; } catch { /* navegador sem memória */ }
  xaPedidos = (await api('/api/admin/cross-links')).pending;
  const p = xaPedidos[0]; if (!p || visto === String(p.id) || document.querySelector('dialog[open]')) return;
  try { sessionStorage.setItem('xaVisto' + BASE, String(p.id)); } catch { /* idem */ }
  abrirAutorizacao({ pedido: p });
}
async function loadCrossLinks() {
  const d = await api('/api/admin/cross-links'); xaPedidos = d.pending; xaLigacoes = d.links || [];
  $('#xlCount').textContent = d.pending.length ? `(${d.pending.length} aguardando)` : '';
  $('#xlList').innerHTML = d.pending.length ? d.pending.map(x => `<div class="alert"><p>${esc(x.title)}</p>${x.fromPerson?.photoUrl ? `<img src="${esc(x.fromPerson.photoUrl)}" alt="" style="height:60px;width:60px;border-radius:50%;object-fit:cover">` : ''}
    <p class="note">${esc(fmtDate(x.createdAt))}</p>
    <div class="actions small"><button type="button" class="primary" data-xlver="${x.id}">Ver o que passa e decidir</button></div></div>`).join('') : '<p class="none">Nenhum pedido de ligação aguardando.</p>';
  const par = (x, v, marcada) => `<label class="check"><input type="checkbox" value="${esc(v)}"${marcada ? ' checked' : ''}> <span><b>${esc(x.name)}</b>, ${esc(x.rel)}<small class="somade">Aqui: ${esc(x.aqui || 'sem nascimento')}. No outro livro: ${esc(x.la || 'sem nascimento')}.</small></span></label>`;
  $('#xlList').insertAdjacentHTML('afterbegin', (d.pairs || []).map(r => `<div class="alert" data-xlpairs="${r.id}"><p>${esc(r.title)}</p><p class="note">Deixe marcadas só as que são mesmo a mesma pessoa. As fichas delas passam a se somar nos dois livros, com as mesmas escolhas da ligação que já existe entre vocês.</p>
    ${r.pairs.map(x => par(x, x.hubId, false)).join('')}<div class="actions small"><button type="button" class="primary" data-xlpairsok>Confirmar as marcadas</button><button type="button" class="link danger" data-xlpairsno>Nenhuma é a mesma pessoa</button></div></div>`).join(''));
  if (d.pairs?.length) { $('#xlCount').textContent = `(${d.pending.length + d.pairs.length} aguardando)`; if (!d.pending.length) $('#xlList > .none')?.remove(); }
  $('#xlLinks').innerHTML = (d.links || []).filter(l => l.status === 'confirmed' && !l.baseId).map(l => minimizado(`<b>${esc(/^fam[ií]lia\b/i.test(l.other.family) ? l.other.family : 'Família ' + (l.other.family || l.other.book))}</b>: ${esc(P(l.person)?.name || 'pessoa em comum')}${l.other.name ? ` (lá: ${esc(l.other.name)})` : ''}${faltaEu(l) ? ' <span class="note">· falta você autorizar</span>' : ''}`, `    ${resumoLigacao(l)}
    <div class="actions small"><button type="button"${faltaEu(l) ? ' class="primary"' : ''} data-xlopc="${l.requestId}">Escolher o que passa</button><button type="button" class="link danger" data-xlundo="${l.requestId}">Desfazer a ligação</button></div>
    ${(f => f.length ? `<p class="note"><b>Parentes repetidos já confirmados (${f.length})</b></p><ul class="notes">${f.map(x => `<li>${esc(P(x.person)?.name || '')} <button type="button" class="link danger" data-xlundo="${x.requestId}">não é a mesma pessoa</button></li>`).join('')}</ul>` : '')((d.links || []).filter(x => x.baseId === l.requestId && x.status === 'confirmed'))}
    <div data-xlrep="${l.requestId}"></div>`, ` data-xllig="${l.requestId}"${ligFechada(l.requestId) ? '' : ' open'}`)).join('');
  // Parentes com o mesmo nome e no mesmo lugar da família, nos dois livros: o administrador marca e o de lá confirma.
  const rep = await api('/api/admin/cross-links/repetidos').catch(() => ({ pairs: [] }));
  if (rep.juntos) { load(); return loadCrossLinks(); } // entraram agora: mostra a lista já com eles
  for (const box of document.querySelectorAll('[data-xlrep]')) {
    const l = rep.pairs.filter(x => String(x.linkId) === box.dataset.xlrep);
    box.innerHTML = l.length ? `<p class="note"><b>Parecem estar nos dois livros (${l.length})</b></p><p class="note">Têm o mesmo nome e o mesmo lugar na família. Confira e marque quem é a mesma pessoa. O administrador de lá confirma, e as fichas passam a se somar.</p>${l.map(x => par(x, x.personId, false)).join('')}<div class="actions small"><button type="button" class="primary" data-xlrepok>Pedir para somar as marcadas</button></div>` : '';
  }
}
async function loadAdmin() {
  loadBookRequests().catch(() => {}); loadReports().catch(() => {}); loadCrossLinks().catch(() => {});
  $('#famform').elements.name.value = familyName;
  $('#aErr').textContent = '';
  loadFamilyLink().catch(err => $('#aErr').textContent = err.message);
  const d = await api('/api/admin');
  linkedIds = new Set([...d.users.map(u => u.personId), ...d.invites.filter(i => !i.usedBy && i.expires > Date.now()).map(i => i.personId)].filter(Boolean));
  $('#iform').elements.personId.innerHTML = personOptions();
  loadRequests().catch(err => $('#aErr').textContent = err.message);
  loadRelatos().catch(err => $('#aErr').textContent = err.message);
  await loadAudios().catch(err => $('#aErr').textContent = err.message);
  loadSuggestions().catch(err => $('#aErr').textContent = err.message);
  loadPesquisa().catch(err => $('#aErr').textContent = err.message);
  $('#idents').innerHTML = (d.idents || []).length ? `<p class="note"><b>Identificações dos últimos 30 dias:</b></p><ul class="notes">${d.idents.map(x => `<li>${esc(x.name)} ${x.action === 'se identificou na árvore' ? 'disse que é' : 'disse que não é'} <button type="button" class="link" data-go="${esc(x.personId)}">${esc(P(x.personId)?.name || x.personId)}</button>${x.undone ? ` · ${x.undone} alteração(ões) desfeita(s)` : ''}<small>${esc(fmtDate(x.at))}</small></li>`).join('')}</ul>` : '';
  $('#users').innerHTML = `<table class="tbl"><thead><tr><th>Nome</th><th>E-mail</th><th>Acesso</th><th>Na árvore</th><th></th></tr></thead><tbody>${d.users.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${u.id === me.id ? ROLE[u.role] : `<select id="role-${u.id}" data-role="${u.id}">${Object.entries(ROLE).map(([k, v]) => `<option value="${k}"${k === u.role ? ' selected' : ''}>${v}</option>`).join('')}</select>`}</td><td><select id="person-${u.id}" data-person="${u.id}"><option value="">—</option>${Object.values(people).sort(byName).map(p => `<option value="${esc(p.id)}"${p.id === u.personId ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>${u.personId && !u.personOk ? `<br><span class="note">ela mesma se identificou; ainda não administra a ficha</span> <button type="button" class="link" data-personok="${u.id}" data-pid="${esc(u.personId)}">confirmar</button>` : ''}</td><td>${u.id === me.id ? 'você' : `<button type="button" class="link" data-reset="${u.id}">link de nova senha</button> <button type="button" class="link" data-active="${u.id}" data-to="${u.active ? 0 : 1}">${u.active ? 'bloquear' : 'desbloquear'}</button> <button type="button" class="link danger" data-deluser="${u.id}">eliminar conta</button>`}</td></tr>`).join('')}</tbody></table>`;
  const open = d.invites.filter(i => !i.usedBy && i.expires > Date.now());
  $('#invites').innerHTML = open.length ? `<p class="note">Convites ainda não usados (valem 30 dias):</p><table class="tbl"><tbody>${open.map(i => `<tr><td>${esc(i.label || 'sem nome')}</td><td>${ROLE[i.role]}</td><td><button type="button" class="link" data-copy="${esc(i.token)}">copiar link</button> <button type="button" class="link" data-revoke="${esc(i.token)}">cancelar</button></td></tr>`).join('')}</tbody></table>` : '';
}
$('#adminBtn').addEventListener('click', async () => { $('#newInvite').hidden = true; $('#adlg').showModal(); try { await loadAdmin(); for (const [sec, id] of [['relatos', '#relCount'], ['relatos', '#audCount'], ['pedidos', '#reqCount'], ['sugestoes', '#sugCount'], ['livros', '#bookCount'], ['ligacoes', '#xlCount'], ['denuncias', '#repCount']]) if ($(id).textContent.trim()) $(`.asec[data-sec="${sec}"]`).open = true; } catch (err) { $('#aErr').textContent = err.message; } });
const inviteUrl = t => `${location.origin}${BASE}/convite/${t}`;
async function copy(text, btn) { try { await navigator.clipboard.writeText(text); if (btn) { const t = btn.textContent; btn.textContent = 'copiado'; setTimeout(() => btn.textContent = t, 2000); } } catch {} }
// Enviar conversa: o arquivo (ou o texto colado) que a IA preparou. O administrador vai direto
// para a prévia em Administrar; quem pode adicionar manda para o administrador conferir.
// Blog no topo, à vista de todos (pedido do Leo, dez/2026): mesmo /blog dentro de um livro, porque o blog é só do site principal.
$('#blogBtn').addEventListener('click', () => { location.href = '/blog'; });

// Botões da ficha, em menus curtos (pedido do Leo, dez/2026): à vista só "+ Acrescentar",
// "Contar falando" e "Editar"; o resto fica dentro de "+ Acrescentar" (em grupos) e de "Mais".
// Cada opção continua com o seu data-act, então o clique segue o mesmo caminho de antes.
function fichaAcoes(p, ed, temInfo) {
  const b = (act, txt, cls) => `<button type="button" role="menuitem"${cls ? ` class="${cls}"` : ''} data-act="${act}">${txt}</button>`;
  const grupo = (tit, itens) => itens.length ? `<div class="mgrupo"><p class="mtit">${tit}</p>${itens.join('')}</div>` : '';
  const drop = (id, rotulo, cls, corpo) => `<div class="drop"><button type="button"${cls ? ` class="${cls}"` : ''} data-drop="${id}" aria-expanded="false" aria-controls="${id}">${rotulo}<span class="dropseta" aria-hidden="true"></span></button><div class="droppainel" id="${id}" role="menu" hidden>${corpo}</div></div>`;
  const sobre = [], parentes = [], mais = [];
  if (canContribute()) {
    if (canWrite()) sobre.push(b('note', 'Informação'));
    sobre.push(b('memory', 'Lembrança'), b('files', 'Fotos e documentos'), b('link', 'Vídeo ou link'));
  }
  if (canWrite()) {
    if (!p.restricted) sobre.push(b('versao', 'Outra versão'));
    if (p.fatherId || p.motherId) parentes.push(b('sibling', 'Irmão ou irmã'));
    parentes.push(b('child', 'Filho ou filha'), b('spouse', 'Cônjuge'));
    mais.push(b('crosslink', 'Esta pessoa está em outro livro?'));
  }
  // Juntar fichas repetidas: só o administrador; a opção fica no Mais, logo abaixo de "outro livro" (pedido do Leo).
  if (me && me.role === 'admin') mais.push(b('dupshow', 'Esta pessoa está duplicada?'));
  if (temInfo) mais.push(b('fichainfo', 'Sobre esta ficha'));
  // "Não sou eu" e "Denunciar" também moram no Mais (pedido do Leo, 24/12/2026: ficha limpa, cada coisa num lugar).
  if (me && !isGuest() && myPerson() === p.id) mais.push(b('notme', 'Esta pessoa não sou eu'));
  if (me && !isGuest()) mais.push(`<button type="button" role="menuitem" data-report="person" data-target="${esc(p.id)}">Denunciar algo falso ou ofensivo</button>`);
  if (ownsP(p)) mais.push(b('del', 'Excluir', 'danger'));
  const vis = [];
  if (sobre.length || parentes.length) vis.push(drop('acAdd', '+ Acrescentar', 'primary', grupo('Sobre esta pessoa', sobre) + grupo('Parentes', parentes)));
  if (canContribute() && canWrite() && canRecord()) vis.push('<button type="button" class="micbtn" data-act="voice">Contar falando</button>');
  if (ed) vis.push(`<button type="button"${isSelfP(p) ? ' class="primary"' : ''} data-act="edit">${isSelfP(p) ? 'Editar meus dados' : 'Editar'}</button>`);
  if (!ed && isDead(p) && canContribute() && !isGuest()) vis.push('<button type="button" data-act="kinask">Corrigir dados</button>');
  if (mais.length) vis.push(drop('acMais', 'Mais', '', grupo('Mais opções', mais)));
  return (vis.length ? `<div class="actions fichaacoes">${vis.join('')}</div>` : '') + (!ed && isDead(p) && canContribute() && !isGuest() ? '<div id="kinMsg"></div>' : '');
}
// Abre e fecha os menus da ficha (e fecha ao tocar fora, numa opção ou com Esc).
function fecharDrops(exceto) { document.querySelectorAll('[data-drop][aria-expanded="true"]').forEach(x => { if (x !== exceto) { x.setAttribute('aria-expanded', 'false'); const d = document.getElementById(x.dataset.drop); if (d) d.hidden = true; } }); }
document.addEventListener('click', e => {
  const t = e.target.closest('[data-drop]');
  if (t) { const d = document.getElementById(t.dataset.drop), abrir = d.hidden; fecharDrops(t); d.hidden = !abrir; t.setAttribute('aria-expanded', String(abrir)); if (abrir) { d.classList.remove('adireita'); if (d.getBoundingClientRect().right > document.documentElement.clientWidth - 8) d.classList.add('adireita'); d.querySelector('button')?.focus(); } return; }
  fecharDrops();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const t = document.querySelector('[data-drop][aria-expanded="true"]'); if (t) { fecharDrops(); t.focus(); } } });

/* ---------- Fechar sempre à vista nas janelas ----------
   Pedido do Leo (dez/2026): a pessoa não precisa rolar para achar como fechar. Em cada janela,
   a linha de cima com "Fechar" fica presa no alto; onde o Fechar/Cancelar fica embaixo, a linha
   de baixo fica presa no pé da janela. */
document.querySelectorAll('dialog').forEach(d => {
  const linhas = [...d.querySelectorAll('.closeDlg')].map(b => b.closest('.actions, .vhead')).filter(Boolean);
  if (!linhas.length) return;
  const primeiraLinha = d.querySelector('.actions, .vhead'), campo = d.querySelector('input:not([type=hidden]), select, textarea, ul, .docs');
  const noAlto = primeiraLinha && linhas.includes(primeiraLinha) && (!campo || (primeiraLinha.compareDocumentPosition(campo) & Node.DOCUMENT_POSITION_FOLLOWING));
  if (noAlto) primeiraLinha.classList.add('dlghead');
  else { const baixo = linhas.pop(); if (!baixo.closest('.savebar')) baixo.classList.add('dlgfoot'); }
});

/* ---------- menu do topo ----------
   Tudo o que não é procurar ou adicionar fica num menu só, em grupos (A família, Ler e aprender,
   Sua conta). O botão Menu ganha um número quando há avisos novos ou pedidos para o administrador. */
function numDe(b) { return (!b.hidden && +(b.textContent.match(/\((\d+)\)/) || [])[1]) || 0; }
function menuSinal() {
  const n = numDe($('#notifBtn')) + numDe($('#adminBtn'));
  $('#menuSinal').hidden = !n; $('#menuSinal').textContent = n || '';
  $('#menuBtn').setAttribute('aria-label', n ? `Menu, ${n} ${n === 1 ? 'novidade' : 'novidades'}` : 'Menu');
}
function abrirMenu(abrir) {
  $('#menuPainel').hidden = !abrir; $('#menuBtn').setAttribute('aria-expanded', String(abrir));
  if (abrir) $('#menuPainel .mgrupo:not([hidden]) button:not([hidden])')?.focus();
}
$('#menuBtn').addEventListener('click', () => abrirMenu($('#menuPainel').hidden));
// Tocar numa opção fecha o menu (o Tema fica aberto, para ver a troca e tocar de novo).
$('#menuPainel').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.matches('[data-themebtn]')) abrirMenu(false); });
document.addEventListener('click', e => { if (!$('#menuPainel').hidden && !e.target.closest('.menu')) abrirMenu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#menuPainel').hidden) { abrirMenu(false); $('#menuBtn').focus(); } });
$('#howBtn').addEventListener('click', abrirAjuda);
$('#relBtn').addEventListener('click', () => {
  $('#rdForm').reset(); $('#rdErr').textContent = ''; $('#rdOk').hidden = true;
  $('#rdAdminTip').hidden = me.role !== 'admin'; $('#envdlg').showModal();
});
async function sendRelato(blob, name) {
  $('#rdErr').textContent = ''; $('#rdOk').hidden = true;
  const fd = new FormData(); fd.append('files', blob, name);
  if (me.role === 'admin') {
    $('#envdlg').close(); $('#adminBtn').click();
    relStart(api('/api/admin/relatos/upload', { method: 'POST', body: fd }));
    return;
  }
  try { await api('/api/relatos/enviar', { method: 'POST', body: fd }); $('#rdForm').reset(); $('#rdOk').hidden = false; }
  catch (err) { $('#rdErr').textContent = err.message; }
}
$('#rdFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) sendRelato(f, f.name); });
$('#rdForm').addEventListener('submit', e => {
  e.preventDefault(); const t = $('#rdText').value.trim();
  if (!t) { $('#rdErr').textContent = 'Cole o texto que a IA devolveu, ou toque em "Enviar o arquivo da IA".'; return; }
  sendRelato(new Blob([t], { type: 'text/plain' }), 'relato.txt');
});
// Enviar conversa: copia o prompt para a IA.
// Se o navegador não deixar copiar, o texto fica selecionado para a pessoa copiar à mão.
$('#copyPrompt').addEventListener('click', async e => {
  const btn = e.currentTarget, pre = $('#relPrompt');
  try { await navigator.clipboard.writeText(pre.textContent.trim()); btn.textContent = 'Prompt copiado'; setTimeout(() => btn.textContent = 'Copiar prompt', 2500); }
  catch { const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); btn.textContent = 'Texto selecionado: copie com Ctrl+C'; }
});
$('#iform').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  try {
    const r = await api('/api/admin/invites', { method: 'POST', body: { label: f.elements.label.value, role: f.elements.role.value, personId: f.elements.personId.value } });
    const url = inviteUrl(r.token), box = $('#newInvite');
    box.hidden = false;
    box.innerHTML = `<b>Link do convite</b> (mande por WhatsApp ou e-mail; vale 30 dias e serve para uma pessoa):<br><span>${esc(url)}</span><br><button type="button" class="primary" data-copy="${esc(r.token)}">Copiar link</button>`;
    f.reset(); await loadAdmin();
  } catch (err) { $('#aErr').textContent = err.message; }
});
$('#adlg').addEventListener('click', async e => {
  const c = e.target.closest('[data-copy]'); if (c) { copy(inviteUrl(c.dataset.copy), c); return; }
  const r = e.target.closest('[data-revoke]'); if (r) { await api('/api/admin/invites/' + encodeURIComponent(r.dataset.revoke), { method: 'DELETE' }); loadAdmin(); return; }
  const rs = e.target.closest('[data-reset]'); if (rs) {
    try { const r = await api('/api/admin/users/' + rs.dataset.reset + '/reset', { method: 'POST' }); const url = `${location.origin}${BASE}/senha/${r.token}`, box = $('#newInvite'); box.hidden = false;
      box.innerHTML = `<b>Link de nova senha</b> (vale 3 dias; mande só para a própria pessoa):<br><span>${esc(url)}</span><br><button type="button" class="primary" data-copyurl="${esc(url)}">Copiar link</button>`; box.scrollIntoView({ block: 'nearest' }); }
    catch (err) { $('#aErr').textContent = err.message; } return; }
  const cu = e.target.closest('[data-copyurl]'); if (cu) { copy(cu.dataset.copyurl, cu); return; }
  const sh = e.target.closest('#showActivity'); if (sh) { loadActivity(); return; }
  const ap = e.target.closest('[data-approve]'); if (ap) {
    try {
      const role = $(`[data-reqrole="${ap.dataset.approve}"]`).value, personId = $(`[data-reqperson="${ap.dataset.approve}"]`).value;
      const r = await api(`/api/admin/access-requests/${ap.dataset.approve}/approve`, { method: 'POST', body: { role, personId } });
      const url = inviteUrl(r.token), box = $('#newInvite'); box.hidden = false;
      const msg = `Oi, ${r.name}! Seu acesso à árvore da família foi aprovado. Crie sua conta com o e-mail ${r.email} neste link (vale 30 dias): ${url}`;
      box.innerHTML = r.mailed ? `<b>Aprovado.</b> Enviamos um e-mail para <b>${esc(r.email)}</b> com o link para ${esc(r.name)} criar a senha. Se a pessoa não receber, mande você mesmo:<br><span>${esc(url)}</span><br><div class="actions"><button type="button" data-copyurl="${esc(msg)}">Copiar mensagem pronta</button></div>` : `<b>Aprovado.</b> O e-mail automático não está configurado. Mande este convite para ${esc(r.name)} (só funciona com o e-mail <b>${esc(r.email)}</b>):<br><span>${esc(url)}</span><br><div class="actions"><button type="button" class="primary" data-copyurl="${esc(msg)}">Copiar mensagem pronta</button><a class="btn" href="mailto:${encodeURIComponent(r.email)}?subject=${encodeURIComponent('Convite: árvore da família')}&body=${encodeURIComponent(msg)}">Abrir e-mail</a></div>`;
      box.scrollIntoView({ block: 'nearest' }); loadRequests();
    } catch (err) { $('#aErr').textContent = err.message; }
    return; }
  const rc = e.target.closest('[data-reqcancel]'); if (rc) { if (!(await confirmBtn(rc))) return; await api(`/api/admin/access-requests/${rc.dataset.reqcancel}/cancel`, { method: 'POST' }).catch(err => $('#aErr').textContent = err.message); loadRequests(); return; }
  const rd = e.target.closest('[data-reqdel]'); if (rd) { if (!(await confirmBtn(rd))) return; await api(`/api/admin/access-requests/${rd.dataset.reqdel}`, { method: 'DELETE' }).catch(err => $('#aErr').textContent = err.message); loadRequests(); return; }
  const rj = e.target.closest('[data-reject]'); if (rj) { if (!(await confirmBtn(rj))) return; await api(`/api/admin/access-requests/${rj.dataset.reject}/reject`, { method: 'POST' }).catch(err => $('#aErr').textContent = err.message); loadRequests(); return; }
  if (e.target.closest('#famNew')) { if (e.target.closest('#famNew').textContent.startsWith('Trocar') && !(await confirmBtn(e.target.closest('#famNew')))) return; await api('/api/admin/family-link', { method: 'POST' }).catch(err => $('#aErr').textContent = err.message); loadFamilyLink(); return; }
  if (e.target.closest('#famOff')) { if (!(await confirmBtn(e.target.closest('#famOff')))) return; await api('/api/admin/family-link', { method: 'DELETE' }).catch(err => $('#aErr').textContent = err.message); loadFamilyLink(); return; }
  const rpc = e.target.closest('[data-repclose]'); if (rpc) { await api(`/api/admin/reports/${rpc.dataset.repclose}/close`, { method: 'POST' }).catch(err => $('#aErr').textContent = err.message); loadReports(); return; }
  const ab = e.target.closest('[data-bookapprove]'); if (ab) { await approveBook(ab); return; }
  const xp = e.target.closest('[data-xlrepok],[data-xlpairsok],[data-xlpairsno]'); if (xp) {
    const box = xp.closest('[data-xlrep],[data-xlpairs]'), v = [...box.querySelectorAll('input:checked')].map(i => i.value), nenhuma = xp.matches('[data-xlpairsno]');
    $('#aErr').textContent = '';
    if (nenhuma ? !(await confirmBtn(xp)) : !v.length) { if (!nenhuma) $('#aErr').textContent = 'Marque pelo menos uma pessoa.'; return; }
    const [url, body] = box.dataset.xlrep ? ['/api/admin/cross-links/repetidos', { linkId: Number(box.dataset.xlrep), personIds: v }] : [`/api/admin/cross-links/repetidos/${box.dataset.xlpairs}/decide`, { accept: nenhuma ? [] : v.map(Number) }];
    await api(url, { method: 'POST', body }).catch(err => $('#aErr').textContent = err.message);
    await loadCrossLinks(); load(); return;
  }
  const xu = e.target.closest('[data-xlundo]'); if (xu) { if (!(await confirmBtn(xu))) return; await api(`/api/admin/cross-links/link/${xu.dataset.xlundo}`, { method: 'DELETE' }).catch(err => $('#aErr').textContent = err.message); await loadCrossLinks(); load(); return; }
  const br = e.target.closest('[data-bookreq]'); if (br) { if (br.dataset.act2 === 'delete' && !(await confirmBtn(br))) return; await api(`/api/admin/book-requests/${br.dataset.bookreq}/${br.dataset.act2}`, { method: 'POST' }).catch(err => $('#aErr').textContent = err.message); loadBookRequests(); return; }
  const pk = e.target.closest('[data-personok]'); if (pk) { await api('/api/admin/users/' + pk.dataset.personok, { method: 'PUT', body: { personId: pk.dataset.pid } }).catch(err => $('#aErr').textContent = err.message); await loadAdmin(); load(); return; }
  const du = e.target.closest('[data-deluser]'); if (du) { if (!(await confirmBtn(du))) return; await api('/api/admin/users/' + du.dataset.deluser, { method: 'DELETE' }).catch(err => $('#aErr').textContent = err.message); await loadAdmin(); load(); return; }
  const a = e.target.closest('[data-active]'); if (a) { await api('/api/admin/users/' + a.dataset.active, { method: 'PUT', body: { active: a.dataset.to === '1' } }).catch(err => $('#aErr').textContent = err.message); loadAdmin(); }
});
$('#adlg').addEventListener('change', async e => {
  const pp = e.target.closest('[data-person]');
  if (pp) { try { await api('/api/admin/users/' + pp.dataset.person, { method: 'PUT', body: { personId: pp.value } }); if (+pp.dataset.person === me.id) { me.personId = pp.value; await load(); } } catch (err) { $('#aErr').textContent = err.message; } return; }
  const s = e.target.closest('[data-role]'); if (!s) return;
  try { await api('/api/admin/users/' + s.dataset.role, { method: 'PUT', body: { role: s.value } }); } catch (err) { $('#aErr').textContent = err.message; }
});
$('#impform').addEventListener('submit', async e => {
  e.preventDefault(); const file = e.target.elements.file.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const r = await api('/api/admin/import', { method: 'POST', body: data });
    $('#aErr').textContent = `Importado: ${r.added} novas pessoas, ${r.updated} atualizadas.`;
    e.target.reset(); await load();
  } catch (err) { $('#aErr').textContent = err instanceof SyntaxError ? 'O arquivo não é um JSON válido.' : err.message; }
});

// Lote: prévia primeiro, depois aplicar.
let loteText = '';
const loteTable = r => `<p><b>${r.applied ? 'Aplicado' : 'Prévia'}:</b> ${r.ok} linha(s) ${r.applied ? 'aplicadas' : 'prontas'}${r.erros ? `, <span class="err">${r.erros} com problema (${r.applied ? 'não aplicadas' : 'serão puladas'})</span>` : ''}.</p>
  <table class="tbl"><tbody>${r.rows.map(x => `<tr><td class="note">${x.n}</td><td><b>${esc(x.pessoa)}</b><br><span class="note">${esc(x.acao)} · ${esc(x.campo)}</span></td><td>${x.erro ? `<span class="err">${esc(x.erro)}</span>` : esc(x.ok)}</td></tr>`).join('')}</tbody></table>`;
$('#loteform').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target, file = f.elements.file.files[0];
  try {
    loteText = file ? await file.text() : f.elements.text.value;
    const r = await api('/api/admin/import-lote', { method: 'POST', body: { text: loteText } });
    $('#lotePrev').innerHTML = loteTable(r) + (r.ok ? '<div class="actions"><button type="button" class="primary" id="loteApply">Aplicar</button><button type="button" id="loteCancel">Cancelar</button></div>' : '');
    $('#lotePrev').scrollIntoView({ block: 'nearest' });
  } catch (err) { $('#lotePrev').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
});
$('#lotePrev').addEventListener('click', async e => {
  if (e.target.closest('#loteCancel')) { $('#lotePrev').innerHTML = ''; return; }
  if (!e.target.closest('#loteApply')) return;
  try {
    const r = await api('/api/admin/import-lote', { method: 'POST', body: { text: loteText, apply: true } });
    $('#lotePrev').innerHTML = loteTable(r); $('#loteform').reset(); await load();
  } catch (err) { $('#lotePrev').innerHTML += `<p class="err">${esc(err.message)}</p>`; }
});

/* ---------- relatos de entrevista ---------- */
// Texto do relato: markdown simples (títulos, negrito, listas, tabelas viram texto legível).
function mdLite(t) {
  return esc(t || '').split('\n').map(l => {
    if (/^\s*\|?\s*:?-{3,}/.test(l)) return '';
    const h = l.match(/^(#{1,4})\s+(.*)$/); if (h) return `<h${Math.min(h[1].length + 2, 5)}>${h[2]}</h${Math.min(h[1].length + 2, 5)}>`;
    return (l.trim() ? `<p>${l}</p>` : '');
  }).join('').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
}
async function openRelato(id) {
  try {
    const r = await api('/api/relatos/' + encodeURIComponent(id));
    $('#relTitle').textContent = `${r.fonte || r.id}${r.data ? ' · ' + r.data : ''}`;
    const img = f => /^image\//.test(f.mime);
    $('#relBody').innerHTML = `<p class="note">Importado em ${esc(fmtDate(r.importedAt))} · ${r.applied} linha(s) aplicadas${r.skipped ? `, ${r.skipped} pulada(s)` : ''}</p>
      ${r.people.length ? `<h4>Pessoas citadas</h4><div class="chips">${r.people.filter(P).map(id => chip(P(id))).join('')}</div>` : ''}
      ${r.files.length ? `<h4>Material (${r.files.length})</h4><div class="relfiles">${r.files.map(f => { const u = `/api/relatos/${encodeURIComponent(r.id)}/files/${f.id}`; return `<a class="relfile" href="${u}" target="_blank" rel="noopener">${img(f) ? `<img src="${u}" alt="" loading="lazy">` : '<span class="relicon">📄</span>'}<span>${esc(f.name)}</span></a>`; }).join('')}</div>` : ''}
      ${r.ficha ? `<h4>Ficha</h4><div class="mdtext">${mdLite(r.ficha)}</div>` : ''}
      ${r.relato ? `<h4>Relato</h4><div class="mdtext">${mdLite(r.relato)}</div>` : ''}`;
    $('#reldlg').showModal();
  } catch (err) { alertStatus(err); }
}
let rel = null; // { token, decisions, data }
const relNames = {};
async function loadRelatos() {
  const d = await api('/api/admin/relatos');
  const fresh = d.inbox.filter(x => x.state !== 'importado');
  $('#relCount').textContent = fresh.length ? `(${fresh.length} novo${fresh.length > 1 ? 's' : ''})` : '';
  $('#inbox').innerHTML = fresh.length ? `<p class="note">Na pasta de entrada do servidor:</p><table class="tbl"><tbody>${fresh.map(x => `<tr><td><b>${esc(x.folder)}</b><br><span class="note">${x.state === 'mudou' ? 'mudou desde a última importação' : 'novo'}</span></td><td><button type="button" class="primary" data-inbox="${esc(x.folder)}">Abrir</button> <button type="button" class="link" data-inboxignore="${esc(x.folder)}">já lancei, ignorar</button></td></tr>`).join('')}</tbody></table>`
    : '<p class="note">Nenhum relato novo na pasta de entrada. Também pode escolher a pasta de um relato ou um .zip:</p>';
  $('#relList').innerHTML = d.relatos.length ? `<table class="tbl"><tbody>${d.relatos.map(r => `<tr><td><button type="button" class="link" data-relato="${esc(r.id)}">${esc(r.fonte || r.id)}</button><br><span class="note">${esc(r.id)}</span></td><td class="note">relato de ${esc(r.data || '?')}<br>importado ${esc(fmtDate(r.importedAt))}</td><td class="note">${r.applied} aplicada(s)${r.skipped ? `<br>${r.skipped} pulada(s)` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="none">Nenhum relato importado ainda.</p>';
  const pd = await api('/api/admin/pending');
  $('#pendList').innerHTML = pd.pending.length ? `<table class="tbl"><tbody>${pd.pending.map(x => `<tr><td>${esc(x.title)}<br><span class="note">relato ${esc(x.relatoId || '')} · ${esc(fmtDate(x.createdAt))}. Para resolver, abra o relato de novo.</span></td><td><button type="button" class="link" data-pendclose="${x.id}">resolvido</button></td></tr>`).join('')}</tbody></table>` : '<p class="none">Nenhuma pendência.</p>';
}
const SUG_KIND = { sibling: 'irmãos', child: 'filho(a)', parent: 'pai/mãe', spouse: 'cônjuges' };
async function loadSuggestions() {
  const d = await api('/api/admin/suggestions');
  $('#sugCount').textContent = d.suggestions.length ? `(${d.suggestions.length})` : '';
  $('#sugList').innerHTML = d.suggestions.length ? d.suggestions.map(x => `<div class="alert"><p><b>${esc(x.person.name)}</b> <span class="tag">${SUG_KIND[x.kind]}</span><br><span class="note">Nota: "${esc(x.quote)}" → ${esc(x.target.name)}</span></p>
      <ul>${x.describe.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      <div class="actions small"><button type="button" class="primary" data-sugok="${esc(x.key)}">Ligar</button><button type="button" class="link" data-sugno="${esc(x.key)}">Não é isso</button></div></div>`).join('')
    + (d.suggestions.length > 1 ? `<div class="actions"><button type="button" id="sugAll" data-keys="${esc(d.suggestions.map(x => x.key).join(','))}">Ligar todas (${d.suggestions.length})</button></div>` : '')
    : '<p class="none">Nenhuma sugestão: as notas já batem com as ligações da árvore.</p>';
}

/* ---------- pesquisa genealógica ---------- */
const LEAD_STATUS = { aberta: 'aberta', em_andamento: 'em andamento', arquivada: 'arquivada' };
const PESQ_STATUS = { pendente: 'pendente', buscando: 'buscando', encontrado: 'encontrado', sem_resultado: 'sem resultado' };
async function loadPesquisa() {
  const d = await api('/api/admin/pesquisa');
  pesqPontas = d.pontas;
  const abertas = d.pontas.filter(x => x.status !== 'arquivada');
  $('#pesqCount').textContent = abertas.length ? `(${abertas.length})` : '';
  $('#pesqList').innerHTML = d.pontas.length ? `<table class="tbl"><tbody>${d.pontas.map(x => `<tr><td><button type="button" class="link" data-pesqopen="${esc(x.id)}">${esc(x.name)}</button><br><span class="note">falta ${x.missing.join(' e ')}${x.birthPlace ? ' · ' + esc(x.birthPlace) : ''}</span></td><td class="note">${LEAD_STATUS[x.status]}${x.checks.encontrado ? `<br>${x.checks.encontrado} fonte(s) com resultado` : ''}</td></tr>`).join('')}</tbody></table>`
    : '<p class="none">Nenhuma ponta aberta: todo mundo na árvore tem pai e mãe conhecidos.</p>';
}
let pesqPontas = [], pesqPid = null;
const pesqRow = c => `<div class="alert" data-fonte="${esc(c.source)}">
  <p><b>${esc(c.label)}</b>${c.auto ? '' : ' <span class="tag">só a porta de entrada</span>'}<br><span class="note">${esc(c.descricao)}</span></p>
  ${c.distritos ? `<label class="f">Distrito<select data-pesqdist="${esc(c.source)}"><option value="">— escolha —</option>${c.distritos.map(dd => `<option value="${esc(dd.code)}"${dd.code === c.district ? ' selected' : ''}>${esc(dd.label)}</option>`).join('')}</select></label>` : ''}
  <div class="actions small">
    <a class="btn" href="${esc(c.url)}" target="_blank" rel="noopener">Abrir</a>
    <select data-pesqstatus="${esc(c.source)}">${Object.entries(PESQ_STATUS).map(([k, v]) => `<option value="${k}"${k === c.status ? ' selected' : ''}>${v}</option>`).join('')}</select>
  </div>
  <p class="note">${esc(c.dica)}</p>
  <textarea data-pesqnote="${esc(c.source)}" rows="2" placeholder="O que achou (ou por que não achou)">${esc(c.note)}</textarea>
  <div class="actions small"><button type="button" class="link" data-pesqsave="${esc(c.source)}">Salvar nota</button></div>
</div>`;
async function openPesquisa(id) {
  pesqPid = id;
  const d = await api('/api/admin/pesquisa/' + encodeURIComponent(id));
  $('#pesqTitle').textContent = d.person.name;
  $('#pesqBody').innerHTML = `<p class="note">${esc([d.person.birth, d.person.birthPlace].filter(Boolean).join(' · ') || 'sem data de nascimento na ficha')}</p>
    <label class="f">Status da pesquisa<select id="pesqLeadStatus">${Object.entries(LEAD_STATUS).map(([k, v]) => `<option value="${k}"${k === d.status ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <textarea id="pesqLeadNote" rows="2" placeholder="Nota geral sobre esta pessoa (ex.: onde já procurou, o que falta)">${esc(d.note)}</textarea>
    <div class="actions small"><button type="button" class="link" id="pesqLeadSave">Salvar</button></div>
    <h4>Fontes para procurar</h4>
    ${d.checks.map(pesqRow).join('')}`;
  $('#pesqdlg').showModal();
}
async function pesqSaveLead() {
  await api(`/api/admin/pesquisa/${encodeURIComponent(pesqPid)}/status`, { method: 'POST', body: { status: $('#pesqLeadStatus').value, note: $('#pesqLeadNote').value } }).catch(err => alertStatus(err));
  await loadPesquisa();
}
async function pesqSaveFonte(source, extra) {
  const row = $(`[data-fonte="${source}"]`);
  const body = { status: row.querySelector('[data-pesqstatus]').value, note: row.querySelector('[data-pesqnote]').value, ...extra };
  const dist = row.querySelector('[data-pesqdist]'); if (dist) body.district = dist.value;
  const r = await api(`/api/admin/pesquisa/${encodeURIComponent(pesqPid)}/fonte/${encodeURIComponent(source)}`, { method: 'POST', body }).catch(err => { alertStatus(err); return null; });
  if (r) { row.outerHTML = pesqRow(r.checks.find(c => c.source === source)); await loadPesquisa(); }
}
$('#pesqdlg').addEventListener('change', e => {
  if (e.target.closest('[data-pesqstatus]')) pesqSaveFonte(e.target.closest('[data-pesqstatus]').dataset.pesqstatus);
  else if (e.target.closest('[data-pesqdist]')) pesqSaveFonte(e.target.closest('[data-pesqdist]').dataset.pesqdist);
});
$('#pesqdlg').addEventListener('click', e => {
  const s = e.target.closest('[data-pesqsave]'); if (s) pesqSaveFonte(s.dataset.pesqsave);
  if (e.target.closest('#pesqLeadSave')) pesqSaveLead();
});
const cand = c => `<div class="cand"><b>${esc(c.name)}</b>${c.nick ? ` (${esc(c.nick)})` : ''}${c.why ? ` <span class="tag">${esc(c.why)}</span>` : ''}
  <div class="note">${[c.birth && '★\uFE0E ' + c.birth, c.death && '✝\uFE0E ' + c.death, c.father && 'pai: ' + c.father, c.mother && 'mãe: ' + c.mother, c.spouse && 'cônjuge: ' + c.spouse, c.relatos && c.relatos.length && 'relatos: ' + c.relatos.join(', ')].filter(Boolean).map(esc).join(' · ') || 'sem outros dados'}</div>`;
// Atalhos para muitos alertas iguais: pessoas que o relato diz serem novas, ou citadas e ainda ausentes.
function bulkHtml(alerts) {
  const dup = alerts.filter(a => a.type === 'duplicate'), miss = alerts.filter(a => a.type === 'missing');
  if (dup.length < 2 && miss.length < 2) return '';
  return `<div class="alert"><p><b>Atalhos</b> <span class="note">confira a lista antes; dá para desfazer cada decisão</span></p><div class="actions">
    ${dup.length > 1 ? `<button type="button" data-bulk="${esc(dup.map(a => a.key).join('\n'))}">Criar as ${dup.length} pessoas novas do relato (não são as parecidas)</button>` : ''}
    ${miss.length > 1 ? `<button type="button" data-bulk="${esc(miss.map(a => a.key).join('\n'))}">Criar as ${miss.length} pessoas citadas que faltam</button>` : ''}</div>
    <p class="note">${dup.length > 1 ? 'Novas com nome parecido a alguém da árvore: ' + dup.map(a => esc(a.name)).join(', ') + '. ' : ''}${miss.length > 1 ? 'Citadas e ainda ausentes: ' + miss.map(a => esc(a.name)).join(', ') + '.' : ''}</p></div>`;
}
function renderRel() {
  const d = rel.data, R = d.relato, decided = Object.entries(rel.decisions);
  const label = v => v === 'new' ? 'criar pessoa nova' : v === 'skip' ? 'pular por enquanto' : v === 'keep' ? 'manter o atual' : v.startsWith('id:') ? 'é ' + (P(v.slice(3))?.name || relNames[v.slice(3)] || 'a pessoa escolhida') : v;
  const rowById = n => d.rows.find(r => r.n === n);
  const rowLine = r => r ? `<li><button type="button" class="link note" data-jump="${r.n}">linha ${r.n}</button> <b>${esc(r.pessoa)}</b> · ${esc(r.acao)} · ${esc(r.campo)}${r.valor ? ': ' + esc(r.valor) : ''}${r.fonte ? `<br><span class="note">fonte: ${esc(r.fonte)}${r.conf ? ' (' + esc(r.conf) + ')' : ''}</span>` : ''}</li>` : '';
  const ctxHtml = a => { const c = a.context || { related: [], excerpts: [] };
    return `<details class="ctx"><summary>Ver o que o relato diz</summary>
      <p class="note">Linhas deste alerta:</p><ul>${a.rows.map(n => rowLine(rowById(n))).join('')}</ul>
      ${c.related.length ? `<p class="note">Outras linhas que citam o mesmo nome:</p><ul>${c.related.map(n => rowLine(rowById(n))).join('')}</ul>` : ''}
      ${c.excerpts.length ? `<p class="note">Trechos do relato:</p>${c.excerpts.map(x => `<blockquote>${x.section ? `<span class="note">${esc(x.section)}</span><br>` : ''}${esc(x.text)}</blockquote>`).join('')}${c.more ? `<p class="note">e mais ${c.more} trecho(s) com o mesmo nome.</p>` : ''}` : `<p class="note">${R.hasRelato ? 'O nome não aparece no texto do relato.' : 'Este relato veio sem relato.md.'}</p>`}
    </details>`; };
  const rowRefs = a => a.rows.map(n => `<button type="button" class="link" data-jump="${n}">${n}</button>`).join(', ');
  const alertHtml = a => a.type === 'divergence'
    ? `<div class="alert"><p><b>${esc(a.title)}</b> <span class="note">(linha ${rowRefs(a)})</span></p>
        <div class="cand"><b>Atual:</b> ${esc(a.current)}<div class="note">${esc(a.currentSource || 'sem fonte registrada')}</div></div>
        <div class="cand"><b>Novo:</b> ${esc(a.proposed)}<div class="note">${esc(a.proposedSource || 'sem fonte')}</div></div>
        <div class="actions"><button type="button" class="primary" data-dec="${esc(a.key)}" data-val="new">Usar o novo</button><button type="button" data-dec="${esc(a.key)}" data-val="keep">Manter o atual</button></div>
        <p class="note">O outro valor fica guardado em nota, com a fonte.</p>${ctxHtml(a)}</div>`
    : `<div class="alert"><p><b>${esc(a.title)}</b> <span class="note">(linha${a.rows.length > 1 ? 's' : ''} ${rowRefs(a)})</span></p>
        ${ctxHtml(a)}
        ${a.candidates.map(c => { relNames[c.id] = c.name; return `${cand(c)}<div class="actions small"><button type="button" class="primary" data-dec="${esc(a.key)}" data-val="id:${esc(c.id)}">É esta pessoa</button></div></div>`; }).join('')}
        <div class="actions"><button type="button" data-dec="${esc(a.key)}" data-val="new">${a.candidates.length ? 'É outra pessoa: criar nova' : 'Criar pessoa nova'}</button><button type="button" class="link" data-dec="${esc(a.key)}" data-val="skip">Pular por enquanto</button></div></div>`;
  const rowTxt = r => r.done ? `<span class="note">${esc(r.done)}</span>` : r.alert ? '<span class="note">aguardando o alerta acima</span>' : r.erro ? `<span class="err">${esc(r.erro)}</span>` : r.skipped ? `<span class="note">${esc(r.skipped)}</span>` : esc(r.ok);
  const nOk = d.rows.filter(r => r.ok).length;
  $('#relWork').innerHTML = `<div class="relbox">
    <p><b>${esc(R.fonte || R.id)}</b>${R.data ? ' · ' + esc(R.data) : ''} <span class="note">(${esc(R.id)})</span></p>
    ${R.existing ? `<p class="hint">Este relato já foi importado${R.importedAt ? ' em ' + esc(fmtDate(R.importedAt)) : ''}. Só as linhas que ainda não entraram serão aplicadas.</p>` : ''}
    ${R.material.length ? `<p class="note">Material: ${R.material.map(f => esc(f.name)).join(', ')} (fica guardado no relato; só o administrador vê).</p>` : ''}
    ${d.applied ? `<p class="hint"><b>Aplicado.</b> ${nOk} linha(s) entraram na árvore.</p>` : d.alerts.length ? `<h4>Primeiro, resolva ${d.alerts.length} alerta${d.alerts.length > 1 ? 's' : ''}</h4>${bulkHtml(d.alerts)}${d.alerts.map(alertHtml).join('')}` : `<p class="hint">Sem alertas. Confira as linhas e toque em Aplicar.</p>`}
    ${decided.length && !d.applied ? `<p class="note">Decisões: ${decided.map(([k, v]) => `${esc(k.includes('|') ? 'divergência' : k)} → ${esc(label(v))} <button type="button" class="link" data-undo="${esc(k)}">desfazer</button>`).join(' · ')}</p>` : ''}
    <h4>Linhas do lote</h4>
    <table class="tbl"><tbody>${d.rows.map(r => `<tr id="rl-${r.n}"><td class="note">${r.n}</td><td><b>${esc(r.pessoa)}</b><br><span class="note">${esc(r.acao)} · ${esc(r.campo)}${r.valor ? ': ' + esc(r.valor) : ''}${r.fonte ? ' · fonte: ' + esc(r.fonte) : ''}</span></td><td>${rowTxt(r)}</td></tr>`).join('')}</tbody></table>
    <div class="actions">${d.applied ? '<button type="button" id="relClose">Fechar</button>' : `<button type="button" class="primary" id="relApply"${d.alerts.length || !nOk ? ' disabled' : ''}>Aplicar ${nOk} linha(s)</button><button type="button" id="relClose">Cancelar</button>`}</div>
  </div>`;
  $('#relWork').scrollIntoView({ block: 'start' });
}
async function relRun(apply) {
  try { rel.data = await api('/api/admin/relatos/run', { method: 'POST', body: { token: rel.token, decisions: rel.decisions, apply } }); renderRel(); if (apply) { await load(); loadRelatos(); } }
  catch (err) { $('#relWork').insertAdjacentHTML('afterbegin', `<p class="err">${esc(err.message)}</p>`); }
}
async function relStart(promise) {
  $('.asec[data-sec="relatos"]').open = true;
  $('#relWork').innerHTML = '<p class="note">Lendo o relato…</p>';
  try { const d = await promise; rel = { token: d.token, decisions: {}, data: d }; renderRel(); }
  catch (err) { $('#relWork').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
}
$('#relform').addEventListener('change', e => {
  const list = [...(e.target.files || [])]; if (!list.length) return;
  const fd = new FormData();
  for (const f of list) fd.append('files', f, f.webkitRelativePath || f.name);
  e.target.value = '';
  relStart(api('/api/admin/relatos/upload', { method: 'POST', body: fd }));
});
$('#adlg').addEventListener('click', async e => {
  const ib = e.target.closest('[data-inbox]'); if (ib) { relStart(api('/api/admin/relatos/inbox', { method: 'POST', body: { folder: ib.dataset.inbox } })); return; }
  const ig = e.target.closest('[data-inboxignore]'); if (ig) { if (!(await confirmBtn(ig))) return; await api('/api/admin/relatos/inbox/ignore', { method: 'POST', body: { folder: ig.dataset.inboxignore } }).catch(err => $('#aErr').textContent = err.message); loadRelatos(); return; }
  const jp = e.target.closest('[data-jump]'); if (jp) { const tr = document.getElementById('rl-' + jp.dataset.jump); if (tr) { tr.scrollIntoView({ block: 'center' }); tr.classList.add('flash'); setTimeout(() => tr.classList.remove('flash'), 1600); } return; }
  const dc = e.target.closest('[data-dec]'); if (dc) { rel.decisions[dc.dataset.dec] = dc.dataset.val; relRun(false); return; }
  const bk = e.target.closest('[data-bulk]'); if (bk) { if (!(await confirmBtn(bk))) return; for (const k of bk.dataset.bulk.split('\n')) rel.decisions[k] = 'new'; relRun(false); return; }
  const un = e.target.closest('[data-undo]'); if (un) { delete rel.decisions[un.dataset.undo]; relRun(false); return; }
  if (e.target.closest('#relApply')) { relRun(true); return; }
  if (e.target.closest('#relClose')) { rel = null; $('#relWork').innerHTML = ''; return; }
  const so = e.target.closest('[data-sugok]'); if (so) { try { await api('/api/admin/suggestions/apply', { method: 'POST', body: { key: so.dataset.sugok } }); await load(); loadSuggestions(); } catch (err) { $('#aErr').textContent = err.message; } return; }
  const sn = e.target.closest('[data-sugno]'); if (sn) { await api('/api/admin/suggestions/dismiss', { method: 'POST', body: { key: sn.dataset.sugno } }); loadSuggestions(); return; }
  const sa = e.target.closest('#sugAll'); if (sa) { if (!(await confirmBtn(sa))) return; try { await api('/api/admin/suggestions/apply', { method: 'POST', body: { keys: sa.dataset.keys.split(',') } }); await load(); loadSuggestions(); } catch (err) { $('#aErr').textContent = err.message; } return; }
  const pc = e.target.closest('[data-pendclose]'); if (pc) { await api(`/api/admin/pending/${pc.dataset.pendclose}/close`, { method: 'POST' }); loadRelatos(); return; }
  const po = e.target.closest('[data-pesqopen]'); if (po) { openPesquisa(po.dataset.pesqopen).catch(err => $('#aErr').textContent = err.message); return; }
  if (e.target.closest('#dupBtn')) {
    $('#dupList').innerHTML = '<p class="note">Procurando…</p>';
    const d = await api('/api/admin/duplicates');
    $('#dupList').innerHTML = d.pairs.length ? d.pairs.map(x => `<div class="alert"><p class="note">${esc(x.why)}</p>${cand(x.a)}<div class="actions small"><button type="button" data-go="${esc(x.a.id)}">Abrir</button></div></div>${cand(x.b)}<div class="actions small"><button type="button" data-go="${esc(x.b.id)}">Abrir</button></div></div><div class="actions"><button type="button" data-merge="${esc(x.a.id)}|${esc(x.b.id)}">São a mesma: juntar na 1ª</button><button type="button" data-merge="${esc(x.b.id)}|${esc(x.a.id)}">juntar na 2ª</button><button type="button" class="link" data-notdup="${esc(x.a.id)}|${esc(x.b.id)}">São pessoas diferentes</button></div></div>`).join('')
      + '<p class="note">Juntar passa filhos, pais, notas, fotos e relatos para a ficha escolhida; dados diferentes ficam guardados em nota. O site nunca junta sozinho.</p>' : '<p class="none">Nenhum possível duplicado.</p>';
    return; }
  const mg = e.target.closest('[data-merge]'); if (mg) { if (!(await confirmBtn(mg))) return; const [keep, remove] = mg.dataset.merge.split('|'); try { const r = await api('/api/admin/merge', { method: 'POST', body: { keep, remove } }); mg.closest('.alert').outerHTML = `<p class="hint">Juntado.${r.conflicts.length ? ' Dados diferentes guardados em nota: ' + esc(r.conflicts.join('; ')) : ''}</p>`; await load(); } catch (err) { $('#aErr').textContent = err.message; } return; }
  const nd = e.target.closest('[data-notdup]'); if (nd) { const [a, b] = nd.dataset.notdup.split('|'); await api('/api/admin/duplicates/not', { method: 'POST', body: { a, b } }); nd.closest('.alert').remove(); return; }
});

// Primeira vez numa árvore vazia: "Ocê é fi dequem?" começa pela pessoa e pelos pais.
let onboardShown = false;
function maybeOnboard() {
  if (onboardShown || !me || !canWrite() || Object.keys(people).length) return;
  onboardShown = true; $('#onform').reset(); $('#onform').elements.me.value = me.name || ''; $('#onErr').textContent = ''; $('#ondlg').showModal();
}
$('#onform').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target.elements;
  try {
    const mk = async (name, extra) => name.trim() ? (await api('/api/people', { method: 'POST', body: { name: name.trim(), ...extra } })).id : '';
    const fatherId = await mk(f.father.value, { sex: 'm' }), motherId = await mk(f.mother.value, { sex: 'f' });
    if (fatherId && motherId) await api('/api/people/' + encodeURIComponent(fatherId), { method: 'PUT', body: { spouseId: motherId } });
    const meId = await mk(f.me.value, { nick: f.nick.value, birth: f.birth.value, fatherId, motherId });
    await api('/api/me/person', { method: 'PUT', body: { personId: meId } });
    me.personId = meId; $('#ondlg').close(); focus = meId; await load();
  } catch (err) { $('#onErr').textContent = err.message; }
});
/* ---------- ouvir: o celular lê em voz alta cada parte do site ----------
   Para quem não lê (ou lê com dificuldade). Usa a voz do próprio aparelho (Web Speech API):
   não custa nada e não manda nada para fora. Cada parte tem um botão com o desenho de um
   alto-falante; tocar de novo faz parar. Se o navegador não tiver voz, os botões somem. */
const MESES_FALA = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
// Datas e sinais do jeito que se fala: "21/12/1940" vira "21 de dezembro de 1940".
function spoken(t) {
  const mes = m => MESES_FALA[+m - 1] || m;
  return String(t || '')
    .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (_, d, m, y) => `${+d} de ${mes(m)} de ${y}`)
    .replace(/\b(\d{1,2})\/(\d{1,2})\/\?{4}/g, (_, d, m) => `${+d} de ${mes(m)}, ano desconhecido`)
    .replace(/\b(\d{1,2})\/(\d{4})\b/g, (_, m, y) => `${mes(m)} de ${y}`)
    .replace(/\bc\.\s*(\d{4})/g, 'por volta de $1')
    .replace(/[✝★]︎?/g, '').replace(/ /g, ' ').replace(/[*_#>|]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const canSay = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
document.documentElement.classList.toggle('nosay', !canSay);
let sayLists = {}, sayingBtn = null, ptVoice = null;
const sayBtn = key => `<button type="button" class="say" data-say="${esc(key)}" aria-label="Ouvir"></button>`;
function pickVoice() { const v = speechSynthesis.getVoices(); ptVoice = v.find(x => /^pt[-_]BR/i.test(x.lang)) || v.find(x => /^pt/i.test(x.lang)) || null; }
if (canSay) { pickVoice(); speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', pickVoice); }
// Marcador: enquanto o celular fala, o pedaço da página que está sendo lido (o nome, a linha da ficha,
// a lembrança) fica marcado, como com caneta marca-texto, e a página rola até ele.
let marked = [];
function unmark() { marked.forEach(el => el.classList.remove('lendo')); marked = []; }
function mark(els) {
  unmark(); marked = (Array.isArray(els) ? els : [els]).filter(Boolean); marked.forEach(el => el.classList.add('lendo'));
  const r = marked[0] && marked[0].getBoundingClientRect();
  if (r && (r.top < 0 || r.bottom > innerHeight)) marked[0].scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
// Título da parte (ao lado do alto-falante): é o que fica marcado quando o texto não é um pedaço da página.
// Tios e primos: o alto-falante fica ao lado do título recolhível, fora dele (botão dentro de botão confunde o leitor de tela).
const sayHead = btn => btn && (btn.closest('h2,h3,h4,summary,.hbrand,.sayrow,.howbox') || (btn.parentElement?.classList.contains('kfoldbox') && btn.parentElement.querySelector(':scope>details>summary'))) || (btn && btn.previousElementSibling) || btn;
function stopSay() {
  if (sayingBtn) sayingBtn.classList.remove('saying');
  sayingBtn = null; say.run = null; unmark(); if (canSay) speechSynthesis.cancel();
}
// segs: um texto só, ou uma lista de [texto, pedaço da página que ele lê].
function say(segs, btn) {
  stopSay(); if (!canSay) return;
  if (!Array.isArray(segs)) segs = [[segs, null]];
  const head = sayHead(btn), parts = [];
  for (const [t, el] of segs) {
    const txt = spoken(t); if (!txt) continue;
    // Frases curtas, uma depois da outra: alguns celulares cortam uma fala comprida no meio.
    for (const f of (txt.match(/[^.!?;]+[.!?;]*/g) || [txt]).flatMap(x => x.length > 220 ? x.match(/[^,]+,?/g) : [x]).map(x => x.trim()).filter(Boolean)) parts.push([f, el || head]);
  }
  if (!parts.length) return;
  sayingBtn = btn || null; if (btn) btn.classList.add('saying');
  const run = Symbol(); say.run = run;
  parts.forEach(([t, el], i) => {
    const u = new SpeechSynthesisUtterance(t); u.lang = ptVoice ? ptVoice.lang : 'pt-BR'; if (ptVoice) u.voice = ptVoice; u.rate = 0.9;
    u.onstart = () => { if (say.run === run) mark(el); };
    if (i === parts.length - 1) u.onend = () => { if (say.run !== run) return; unmark(); say.run = null; if (btn && sayingBtn === btn) { btn.classList.remove('saying'); sayingBtn = null; } };
    speechSynthesis.speak(u);
  });
}
addEventListener('pagehide', stopSay);
const names = list => { const n = (list || []).filter(Boolean).map(q => nickOf(q) ? `${q.name}, conhecido como ${nickOf(q)}` : q.name); return n.length > 1 ? n.slice(0, -1).join('; ') + '; e ' + n[n.length - 1] : n[0] || ''; };
// Notas e lembranças: cada uma marca o próprio item da lista, na ordem da tela.
const noteSegs = (intro, list, box, head) => { const lis = box.flatMap(n => [...n.querySelectorAll('li')]); return [[intro, head], ...list.map((n, i) => [`${who(n.createdBy)} escreveu: ${n.text}`, lis[i]])]; };
// Pedaços da página para marcar: a linha da ficha (rótulo e valor), o chip de uma pessoa, a seção.
const slipRow = (label, after) => { const dts = [...document.querySelectorAll('#slip dl dt')]; let i = dts.findIndex(d => d.textContent === label); if (i < 0) return null; const out = [dts[i], dts[i].nextElementSibling]; if (after && dts[i + 1] && dts[i + 1].textContent === after) out.push(dts[i + 1], dts[i + 1].nextElementSibling); return out; };
// Tudo o que vem depois de um título, até o próximo título.
const afterHead = h => { const out = []; for (let n = h && h.nextElementSibling; n && !/^H[1-4]$/.test(n.tagName); n = n.nextElementSibling) out.push(n); return out; };
const chipIn = (box, q) => box && q ? (Array.isArray(box) ? box.map(b => b.querySelector(`[data-go="${CSS.escape(q.id)}"]`) || (b.matches && b.matches(`[data-go="${CSS.escape(q.id)}"]`) ? b : null)).find(Boolean) : box.querySelector(`[data-go="${CSS.escape(q.id)}"]`)) : null;
const nameSeg = (q, box) => [nickOf(q) ? `${q.name}, conhecido como ${nickOf(q)}.` : q.name + '.', chipIn(box, q)];
// Lista de pessoas: o título da seção, depois cada nome marcando o chip dele.
const peopleSegs = (intro, list, box, head) => [[intro, head], ...[...list].sort(byName).map(q => nameSeg(q, box))];
// O que cada botão fala. Os textos das fichas vêm dos dados da tela, na hora.
function sayText(key, btn) {
  const head = sayHead(btn), box = head ? (head.tagName === 'SUMMARY' ? [head.parentElement] : afterHead(head)) : [];
  const p = P(focus), nm = p ? callName(p) : '', fam = familyName || 'família';
  const pn = p ? notes.filter(n => n.personId === p.id) : [];
  const lists = sayLists[key.slice(4)] || {};
  // Depois dos parentes daqui, lê os que só estão no livro ligado.
  const lidoDeLa = (k, daqui) => { const l = novosDeLa(p, k), r = daqui(); return l.length ? [...(typeof r === 'string' ? [[r, head]] : r), [`No ${laDe(crossLinks[p.id])}: ${l.map(xfNome).join(', ')}.`, box.find(n => n.querySelector?.('.la')) || null]] : r; };
  const T = {
    auth: () => `Esta é a entrada do site da ${fam}. ${$('#authSub').textContent} Escreva o seu e-mail e a sua senha, e toque em ${$('#authBtn').textContent}. Se precisar, peça ajuda a alguém da família.`,
    site: () => `Este é o livro da ${fam}, a árvore da família. Em cima, você procura uma pessoa pelo nome. No botão Menu, lá em cima, ficam o mapa, as fotos, a cozinha, o blog e a sua conta. Logo abaixo fica a árvore, e depois a ficha da pessoa escolhida. Toque no nome de uma pessoa para ver a ficha dela. Em cada parte tem um alto-falante como este: toque nele para ouvir o que está ali.${canWrite() && canRecord() ? ' Para contar uma história falando, abra a ficha da pessoa e toque em Contar falando.' : ''}`,
    // O alto-falante de "Como usar o site" explica o site todo e depois como mexer na ficha.
    how: () => 'Como usar o site. ' + T.site() + ' ' + $('#howText').textContent + ' As partes são: ' + [...document.querySelectorAll('#ajuda .asec:not([hidden])')].map(c => c.querySelector('summary').firstChild.textContent.trim()).join('; ') + '.',
    search: () => `Aqui você procura uma pessoa da família. Toque no espaço de escrever e digite o nome ou o apelido. ${SR ? 'Se não quiser escrever, toque no microfone ao lado e fale o nome. Eu leio quem achei.' : 'Se não quiser escrever, toque no microfone do teclado do celular e fale o nome.'} Se o nome sair diferente, aparecem também os nomes parecidos. Cada nome tem um alto-falante para ouvir. Depois toque na pessoa certa.`,
    chart: () => {
      if (!p) return 'Aqui fica a árvore. Escolha uma pessoa para ver os pais, os avós e os bisavós dela.';
      const fb = id => document.querySelector(`#fig [data-id="${CSS.escape(id)}"]`);
      return [[`Esta é a árvore de ${nm}. Mostra os pais, os avós e os bisavós.`, fb(p.id) || head],
        [P(p.fatherId) ? 'O pai é ' + names([P(p.fatherId)]) + '.' : 'O pai ainda não está na árvore.', P(p.fatherId) ? fb(p.fatherId) : null],
        [P(p.motherId) ? 'A mãe é ' + names([P(p.motherId)]) + '.' : 'A mãe ainda não está na árvore.', P(p.motherId) ? fb(p.motherId) : null],
        ...(la => la.length ? [[`No ${laDe(crossLinks[p.id])}, os pais são: ${la.map(xfNome).join(' e ')}.`, document.querySelector('#fig .card.la')]] : [])(novosDeLa(p, 'parents')),
        ['Toque numa pessoa para ver a ficha dela.', null]];
    },
    index: () => `Aqui está a lista das pessoas da árvore. São ${$('#index').children.length} pessoas. ${listaAberta ? 'Toque num nome para ver a ficha.' : 'Para ver os nomes, toque em Ver a lista.'}`,
    person: () => {
      const p = comSoma(P(focus)); // com o que veio do outro livro
      if (!p) return 'Escolha uma pessoa para ver a ficha dela.';
      const out = [[`Esta é a ficha de ${p.name}.`, $('#slip h3.person')]];
      if (nickOf(p)) out.push([`Conhecido como ${nickOf(p)}.`, $('#slip h3.person')]);
      if (isSelfP(p)) out.push(['Esta pessoa é você.', $('#slip .mine')]);
      if (p.restricted) out.push([p.private ? 'Esta pessoa pediu para ocultar os dados dela.' : 'Esta pessoa é menor de idade, e os dados ficam ocultos.', $('#slip .hint')]);
      if (p.birth || p.birthPlace) out.push([`Nasceu${p.birth ? ' em ' + p.birth : ''}${p.birthPlace ? ', em ' + p.birthPlace : ''}.`, slipRow(p.birth ? 'Nascimento' : 'Local', p.birth ? 'Local' : '')]);
      const sp = P(p.spouseId), un = sp && uniao(p.id, sp.id).rel; if (p.marriage || p.marriagePlace) out.push([`${un ? 'Viveu junto' : 'Casou'}${sp ? ' com ' + sp.name : ''}${p.marriage ? (un ? ' desde ' : ' em ') + p.marriage : ''}${p.marriagePlace ? ', em ' + p.marriagePlace : ''}.`, slipRow(un ? 'União' : 'Casamento')]);
      if (p.death || p.deathPlace) out.push([`Faleceu${p.death ? ' em ' + p.death : ''}${p.deathPlace ? ', em ' + p.deathPlace : ''}.`, p.death ? slipRow('Falecimento', 'Local') : null]);
      else if (isDead(p)) out.push(['Já faleceu.', $('#slip h3.person')]);
      if (p.descendants) out.push([DESC[p.descendants] + '.', slipRow('Descendentes')]);
      if (p.notes) out.push(['História: ' + p.notes, slipRow('Histórias')]);
      if (!p.restricted && !p.birth && !p.birthPlace && !p.notes) out.push(['Ainda faltam informações sobre esta pessoa. Se você sabe algo, conte.', [...document.querySelectorAll('#slip p.none')][0]]);
      out.push(['Mais abaixo ficam a família, as fotos e as lembranças. Toque nos alto-falantes para ouvir cada parte.', null]);
      return out;
    },
    'kin:pais': () => lidoDeLa('parents', () => lists.list?.length ? peopleSegs(`Os pais de ${nm} são:`, lists.list, box, head) : `Os pais de ${nm} ainda não estão na árvore.`),
    'kin:conjuge': () => lists.list?.length ? peopleSegs(`${lists.list.length > 1 ? 'Os cônjuges' : 'O cônjuge, o marido ou a esposa,'} de ${nm}:`, lists.list, box, head) : `O marido ou a esposa de ${nm} ainda não está na árvore.`,
    'kin:cop': () => peopleSegs(`${nm} teve filhos com:`, lists.list, box, head),
    'kin:filhos': () => lidoDeLa('children', () => !lists.list?.length ? (p.descendants ? DESC[p.descendants] + '.' : `Nenhum filho de ${nm} está na árvore ainda.`)
      : [[`${nm} tem ${lists.list.length} ${lists.list.length > 1 ? 'filhos' : 'filho'} na árvore.`, head],
        ...(lists.groups ? lists.groups.flatMap(g => { const t = g.label || 'Com pai ou mãe não informado'; const lab = box.find(n => n.classList.contains('klabel') && (g.label ? n.textContent === g.label : !n.textContent.startsWith('Com '))); return [[t + ':', lab], ...[...g.list].sort(byName).map(q => nameSeg(q, box))]; })
          : [...lists.list].sort(byName).map(q => nameSeg(q, box)))]),
    'kin:irmaos': () => lidoDeLa('siblings', () => {
      const lab = t => box.find(n => n.classList.contains('klabel') && n.textContent === t);
      const out = [];
      if (lists.list?.length) out.push(...peopleSegs(`Os irmãos de ${nm}:`, lists.list, box, head));
      if (lists.f?.length) out.push(['Por parte de pai:', lab('Por parte de pai')], ...[...lists.f].sort(byName).map(q => nameSeg(q, box)));
      if (lists.m?.length) out.push(['Por parte de mãe:', lab('Por parte de mãe')], ...[...lists.m].sort(byName).map(q => nameSeg(q, box)));
      return out.length ? out : `Nenhum irmão de ${nm} está na árvore ainda.`;
    }),
    'sec:fotos': () => { const n = files.filter(f => f.personId === p.id && !f.profile && !/^audio\//.test(f.mime)).length; return `Aqui ficam as fotos e os documentos de ${nm}. ${n ? 'Tem ' + n + '. Toque numa foto para ver maior.' : 'Ainda não tem nenhum.'}`; },
    'sec:videos': () => { const l = media.filter(m => m.personId === p.id), lis = box.flatMap(n => [...n.querySelectorAll('li')]); return l.length ? [[`Aqui ficam vídeos e links sobre ${nm}. Tem ${l.length}:`, head], ...l.map((m, i) => [(m.title || 'um link') + '.', lis[i]]), ['Toque para abrir.', null]] : `Aqui ficam vídeos e links sobre ${nm}. Ainda não tem nenhum.`; },
    'sec:audios': () => `Aqui ficam conversas gravadas sobre ${nm}. Toque no botão de tocar, o triângulo, para ouvir.`,
    'sec:memorias': () => { const l = [...pn.filter(n => n.kind === 'memory'), ...(somaDe(p)?.memories || []).map(text => ({ text, deLa: somaDe(p).de }))]; return l.length ? noteSegs(`Lembranças de ${nm}.`, l, box, head) : `Ainda não tem lembranças de ${nm}. Toque em Acrescentar e depois em Lembrança${canWrite() && canRecord() ? ', ou em Contar falando,' : ''} para deixar a sua.`; },
    'sec:info': () => { const l = [...pn.filter(n => n.kind !== 'memory'), ...(somaDe(p)?.info || []).map(text => ({ text, deLa: somaDe(p).de }))]; return l.length ? noteSegs(`Informações sobre ${nm}.`, l, box, head) : `Ainda não tem informações da família sobre ${nm}.`; },
    'sec:relatos': () => `Aqui ficam as conversas de família que falam de ${nm}. Toque numa delas para ler.`,
    'dlg:form': () => `${$('#formTitle').textContent}. Aqui você cadastra ou corrige uma pessoa. Escreva o nome completo. As datas e os lugares, só se souber. Depois toque em Salvar.`,
    'dlg:note': () => `${$('#nTitle').textContent}. ${$('#nHelp').textContent} Se não quiser escrever, toque no microfone do teclado do celular e fale.${canWrite() && canRecord() ? ' Ou toque em Gravar falando.' : ''} Depois toque em Salvar.`,
    'dlg:link': () => 'Aqui você guarda o link de um vídeo ou de uma página sobre esta pessoa, por exemplo do YouTube ou do WhatsApp. Cole o link e toque em Salvar.',
    'dlg:recorte': () => 'Aqui você escolhe a parte da foto que vai aparecer no círculo. Arraste a foto com o dedo para pôr o rosto no meio. Para aumentar, use a barra embaixo da foto. Depois escolha quem pode ver e toque em Usar esta parte. Se não quiser recortar, toque em Usar a foto inteira.',
    'dlg:files': () => 'Aqui você manda fotos e documentos desta pessoa. Toque em escolher arquivos e escolha as fotos no celular. Documentos, como certidões e carteiras, só o administrador vê. Depois toque em Enviar.',
    'dlg:env': () => 'Aqui você coloca na árvore uma conversa com um parente. Se não quiser escrever, toque em Gravar falando e conte tudo falando.',
    pergunta: () => pergunta ? `Pergunta da semana. ${pergunta.pergunta} ${pergunta.sobre || ''} ${$('#pgDet').open ? '' : 'Para participar, toque em Pergunta da semana para abrir. '}${pergunta.tipo === 'lembranca' ? 'Se você lembra, toque em Eu lembro, vou contar' : 'Se você sabe, toque em Eu sei, vou contar'}${canWrite() && canRecord() ? ', ou em Contar falando' : ''}. ${pergunta.tipo === 'lembranca' ? 'Se não lembra, toque em Não lembro, fechar' : 'Se não sabe, toque em Não sei, fechar'}: ela some até a semana que vem.` : '',
    'dlg:pergunta': () => 'Aqui você responde a pergunta da semana. Escreva só o que você sabe: o nome do pai, da mãe, o ano e o lugar. O que está em branco na ficha entra na hora, com o seu nome. Pai e mãe o administrador confere antes. Depois toque em Enviar resposta.',
    'sec:versoes': () => { const v = p ? versoesDe(p).list : []; return [[`Aqui ficam as versões diferentes que a família contou sobre ${nm}. Todas ficam guardadas.`, head], ...v.map(x => [`${x.label}: ${x.value}${x.teller ? ', segundo ' + x.teller : ''}.`, null])]; },
    'sec:cozinha': () => { const l = p ? cozinha.filter(c => c.personId === p.id) : []; return `Receitas, ditados e músicas que ${nm} ensinou: ${l.map(c => c.title).join(', ')}. Toque num nome para ver.`; },
    'dlg:versao': () => 'Aqui você guarda uma versão diferente do que está na ficha. Escolha o que é diferente, por exemplo o local de nascimento, escreva a outra versão e quem contou. Depois toque em Salvar. A versão da ficha continua guardada.',
    'dlg:fotos': () => `Aqui ficam fotos antigas sem nome. ${fotos.length ? 'Tem ' + fotos.length + '.' : 'Ainda não tem nenhuma.'} Se você reconhece alguém, escolha a pessoa ou escreva quem é, e toque em Responder.${canWrite() && canRecord() ? ' Ou toque em Responder falando.' : ''} Para pôr uma foto, toque em Pôr uma foto sem nome.`,
    'dlg:cozinha': () => `Aqui ficam as receitas, os ditados e as músicas da família. ${cozItems.length ? 'Tem ' + cozItems.length + ': ' + cozItems.map(c => c.title).join(', ') + '.' : 'Ainda não tem nada.'} Para acrescentar, toque em Acrescentar.`,
    'dlg:xautoriza': () => `${$('#xaTitle').textContent}. ${$('#xaQuem').textContent} ${xaAtual?.pedido ? 'Escolha quem é essa pessoa na sua árvore. ' : ''}Deixe marcado só o que pode passar entre os dois livros: ${[...document.querySelectorAll('#xaform .opcoes b')].map(b => b.textContent).join('; ')}. Documentos e dados de menores nunca passam. Depois toque em ${$('#xaSim').textContent}${xaAtual?.pedido ? ', ou em Não autorizar' : ''}.`,
    'dlg:xfam': () => xfTexto || 'Aqui aparece a família desta pessoa, como está no outro livro.',
    'dlg:mapa': () => mapTab === 'linhas' && P(focus) ? `Este é o mapa das linhas da família. Toque no pai ou na mãe para seguir aquela linha; cada número no mapa é uma geração. ${$('#mapRouteText').textContent.replace(/\b(\d+) /g, '')}` : 'Este é o mapa dos lugares da família. Cada bolinha é uma cidade onde alguém nasceu, casou ou faleceu. Toque numa bolinha para ver quem.',
    'dlg:foto': () => `Aqui você envia a árvore ou o mapa como foto, para mandar no WhatsApp, por exemplo. Escolha a árvore, o mapa ou os dois. ${$('#efMapaBox').hidden ? '' : 'No mapa, escolha todos os lugares ou as linhas da família. Nas linhas, toque no pai ou na mãe para escolher quem aparece, e escolha nascimento, casamento ou falecimento. '}${$('#efNota').textContent} A foto aparece embaixo para você conferir. ${$('#efEnviar').hidden ? 'Depois toque em Baixar a foto, e ela fica guardada no aparelho para você enviar.' : 'Depois toque em Enviar e escolha para quem mandar.'}`,
    'dlg:voice': () => 'Aqui você conta falando. Toque no botão Gravar e fale o que você lembra: nomes, apelidos, lugares, datas e histórias. Quando terminar, toque em Parar. Depois toque em Enviar. A gravação vai para o administrador da árvore, que coloca na árvore.'
  };
  // Tios e primos (seções recolhíveis): o nome da seção e quem está nela.
  if (key.startsWith('hit:')) { const h = P(key.slice(4)); return h ? [[hitFala(h), btn && btn.previousElementSibling]] : ''; }
  // Lição de "Como usar o site": lê o título e cada passo, marcando o que está lendo.
  if (key.startsWith('ajuda:')) { const d = document.querySelector(`#ajuda [data-aj="${key.slice(6)}"]`); let n = 0; return [[d.querySelector('.fres').textContent + '.', d.querySelector('.fres')], ...[...d.querySelectorAll('.fcorpo>p:not(.sayrow), .fcorpo li')].map(x => [(x.tagName === 'LI' ? `Passo ${++n}: ` : '') + x.textContent, x])]; }
  if (!T[key] && lists.label) return lists.list.length ? peopleSegs(`${lists.label} de ${nm}:`, lists.list, box, head) : `Nenhum ${lists.label.split(' ')[0].toLowerCase().replace(/s$/, '')} do lado ${/pat|pai/.test(key + lists.label) ? 'do pai' : 'da mãe'} está na árvore ainda.`;
  return (T[key] || (() => ''))();
}
document.addEventListener('click', e => {
  const b = e.target.closest('.say'); if (!b) return;
  e.preventDefault(); e.stopPropagation(); // dentro de um "summary", não abre nem fecha a seção
  if (sayingBtn === b) { stopSay(); return; }
  say(sayText(b.dataset.say, b), b);
}, true);

/* ---------- contar falando: gravar uma conversa em áudio ---------- */
// Grava no próprio navegador (MediaRecorder) e manda para o administrador. Até 20 minutos por gravação.
const canRecord = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
const MAX_REC = 20 * 60;
let voiceNote = '', rec = null, recStream = null, recChunks = [], recBlob = null, recStartAt = 0, recSecs = 0, recTick = null;
const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function recReset() {
  if (rec && rec.state !== 'inactive') { rec.onstop = null; rec.stop(); }
  if (recStream) recStream.getTracks().forEach(t => t.stop());
  clearInterval(recTick); rec = recStream = recBlob = null; recChunks = []; recSecs = 0;
  const pl = $('#vcPlay'); if (pl.src) { URL.revokeObjectURL(pl.src); pl.removeAttribute('src'); }
  $('#vcDone').hidden = true; $('#vcRec').hidden = false; $('#vcRec').classList.remove('on'); $('#vcRecLabel').textContent = 'Gravar'; $('#vcTime').textContent = '0:00';
  $('#vcErr').textContent = ''; $('#vcSend').disabled = false;
}
function openVoice(pid, note) {
  if (!canWrite()) return;
  voiceNote = note || ''; // ex.: "Pergunta da semana: ..." ou "Foto sem nome ...": vai junto para o administrador
  recReset(); $('#vcOk').hidden = true;
  $('#vcPerson').innerHTML = '<option value="">Ninguém em especial</option>' + Object.values(people).sort(byName).map(q => `<option value="${esc(q.id)}">${esc(q.name)}${nickOf(q) ? ' (' + esc(nickOf(q)) + ')' : ''}</option>`).join('');
  $('#vcPerson').value = P(pid) ? pid : '';
  $('#vcRec').disabled = !canRecord();
  if (!canRecord()) $('#vcErr').textContent = 'Este navegador não consegue gravar. No Android, use o Chrome; no iPhone, o Safari.';
  closeAll(); $('#voicedlg').showModal();
}
async function recStart() {
  $('#vcErr').textContent = '';
  try { recStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { $('#vcErr').textContent = 'O celular não deixou usar o microfone. Toque no cadeado ao lado do endereço do site, permita o microfone e tente de novo.'; return; }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
  try { rec = new MediaRecorder(recStream, type ? { mimeType: type, audioBitsPerSecond: 48000 } : undefined); }
  catch { rec = new MediaRecorder(recStream); }
  recChunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) recChunks.push(e.data); };
  rec.onstop = () => {
    clearInterval(recTick); recStream.getTracks().forEach(t => t.stop());
    recBlob = new Blob(recChunks, { type: (rec.mimeType || type || 'audio/webm').split(';')[0] });
    $('#vcPlay').src = URL.createObjectURL(recBlob);
    $('#vcRec').classList.remove('on'); $('#vcRec').hidden = true; $('#vcDone').hidden = false;
    say('Pronto, gravou. Toque em Enviar para mandar a gravação.');
  };
  rec.start(1000); recStartAt = Date.now();
  $('#vcRec').classList.add('on'); $('#vcRecLabel').textContent = 'Parar';
  recTick = setInterval(() => { recSecs = Math.round((Date.now() - recStartAt) / 1000); $('#vcTime').textContent = mmss(recSecs); if (recSecs >= MAX_REC) rec.stop(); }, 500);
}
$('#vcRec').addEventListener('click', () => { stopSay(); if (rec && rec.state === 'recording') rec.stop(); else recStart(); });
$('#vcAgain').addEventListener('click', recReset);
$('#vcSend').addEventListener('click', async () => {
  if (!recBlob || !recBlob.size) { $('#vcErr').textContent = 'A gravação ficou vazia. Toque em Gravar de novo.'; return; }
  const ext = /mp4|aac/.test(recBlob.type) ? 'm4a' : /ogg/.test(recBlob.type) ? 'ogg' : 'webm';
  const fd = new FormData(); fd.append('audio', recBlob, 'conversa.' + ext); fd.append('personId', $('#vcPerson').value); fd.append('seconds', String(recSecs)); if (voiceNote) fd.append('note', voiceNote);
  $('#vcSend').disabled = true; $('#vcErr').textContent = '';
  try {
    await api('/api/audios', { method: 'POST', body: fd });
    recReset(); $('#vcOk').hidden = false; say('Gravação enviada. Obrigado!');
    if (me.role === 'admin') loadAudios().catch(() => {});
  } catch (err) { $('#vcErr').textContent = err.message; $('#vcSend').disabled = false; }
});
$('#voicedlg').addEventListener('close', () => { if (rec && rec.state === 'recording') rec.stop(); });
$('#voiceFromEnv').addEventListener('click', () => openVoice(''));
$('#nVoiceBtn').addEventListener('click', () => openVoice(notePerson));
// Administrar: conversas gravadas. Ouvir, baixar, guardar na ficha, marcar como feita. Nada é apagado.
async function loadAudios() {
  const { audios } = await api('/api/admin/audios'), fresh = audios.filter(a => !a.done);
  $('#audCount').textContent = fresh.length ? `(${fresh.length} nova${fresh.length > 1 ? 's' : ''})` : '';
  const opts = sel => '<option value="">De quem é a ficha?</option>' + Object.values(people).sort(byName).map(q => `<option value="${esc(q.id)}"${q.id === sel ? ' selected' : ''}>${esc(q.name)}</option>`).join('');
  const linha = a => `<tr><td><b>${esc(a.byName)}</b> · ${esc(fmtDate(a.createdAt))}${a.seconds ? ' · ' + esc(mmss(a.seconds)) : ''}${P(a.personId) ? `<br><span class="note">sobre</span> <button type="button" class="link" data-go="${esc(a.personId)}">${esc(P(a.personId).name)}</button>` : ''}<br><audio controls preload="none" src="${BASE}/api/admin/audios/${a.id}"></audio></td>
    <td><a class="btn small" href="${BASE}/api/admin/audios/${a.id}?download=1">Baixar</a>
    ${a.fileId ? '<p class="note">já está na ficha</p>' : `<div class="actions small"><select id="audp-${a.id}" data-audp="${a.id}" aria-label="De quem é a ficha">${opts(a.personId)}</select><button type="button" class="small" data-audficha="${a.id}">Guardar na ficha</button></div>`}
    <button type="button" class="link" data-auddone="${a.id}" data-to="${a.done ? 0 : 1}">${a.done ? 'voltar para as novas' : 'já passei para a árvore'}</button></td></tr>`;
  // Gravação já passada para a árvore: minimizada numa linha (tocar abre).
  $('#audList').innerHTML = audios.length ? `<table class="tbl"><tbody>${audios.map(a => a.done
    ? `<tr><td colspan="2">${minimizado(`<b>${esc(a.byName)}</b> <span class="note">${esc(fmtDate(a.createdAt))}${P(a.personId) ? ' · sobre ' + esc(P(a.personId).name) : ''} · já passada</span>`, `<table class="tbl"><tbody>${linha(a)}</tbody></table>`)}</td></tr>`
    : linha(a)).join('')}</tbody></table>` : '<p class="none">Nenhuma gravação ainda.</p>';
}
$('#audList').addEventListener('click', async e => {
  const d = e.target.closest('[data-auddone]'), f = e.target.closest('[data-audficha]');
  try {
    if (d) { await api('/api/admin/audios/' + d.dataset.auddone, { method: 'PUT', body: { done: d.dataset.to === '1' } }); await loadAudios(); }
    if (f) {
      const pid = $('#audp-' + f.dataset.audficha).value; if (!pid) { $('#aErr').textContent = 'Escolha de quem é a ficha.'; return; }
      await api(`/api/admin/audios/${f.dataset.audficha}/ficha`, { method: 'POST', body: { personId: pid } }); await loadAudios(); await load();
    }
  } catch (err) { $('#aErr').textContent = err.message; }
});

/* ---------- versões da família ---------- */
const verdlg = $('#verdlg'), verform = $('#verform'); let verPerson = null;
function openVersao(pid) {
  if (!canWrite() || !P(pid)) return;
  verPerson = pid; verform.reset(); $('#verErr').textContent = '';
  $('#verTitle').textContent = 'Outra versão sobre ' + P(pid).name;
  verdlg.showModal(); verform.elements.value.focus();
}
verform.addEventListener('submit', async e => {
  e.preventDefault();
  const f = verform.elements;
  try { await api(`/api/people/${encodeURIComponent(verPerson)}/versions`, { method: 'POST', body: { field: f.field.value, value: f.value.value, teller: f.teller.value } }); verdlg.close(); await load(); }
  catch (err) { $('#verErr').textContent = err.message; }
});

/* ---------- pergunta da semana ---------- */
let pergunta = null;
// "Não sei, fechar": a pergunta some neste aparelho até a semana seguinte (ou até vir outra pergunta)
const pgChave = () => 'pgFechada' + BASE + ':' + (me?.id || '');
const pgMarca = q => q.semana + ':' + q.personId;
async function loadPergunta() {
  pergunta = null; $('#pergunta').hidden = true; $('#pgDet').open = false;
  if (!me || isGuest()) return;
  try { pergunta = (await api('/api/pergunta')).pergunta; } catch { return; }
  if (!pergunta || !P(pergunta.personId)) return;
  try { if (localStorage.getItem(pgChave()) === pgMarca(pergunta)) return; } catch {}
  $('#pgText').textContent = pergunta.pergunta; $('#pgSobre').textContent = pergunta.sobre || '';
  // uma semana pergunta os pais, na outra o que a família se lembra de um falecido
  const lemb = pergunta.tipo === 'lembranca';
  $('#pgAnswer').textContent = lemb ? 'Eu lembro, vou contar' : 'Eu sei, vou contar';
  $('#pgFechar').textContent = lemb ? 'Não lembro, fechar' : 'Não sei, fechar';
  // "Completar a ficha": formulário com o que falta (na semana dos pais, é o próprio "Eu sei, vou contar")
  $('#pgFill').hidden = !(lemb && canWrite() && (pergunta.campos || []).length);
  $('#pgVoice').hidden = !(canWrite() && canRecord());
  $('#pgOther').hidden = me.role !== 'admin';
  $('#pergunta').hidden = false;
}
$('#pgSee').addEventListener('click', () => pergunta && go(pergunta.personId));
$('#pgFechar').addEventListener('click', () => {
  if (!pergunta) return;
  try { localStorage.setItem(pgChave(), pgMarca(pergunta)); } catch {}
  $('#pergunta').hidden = true;
});
$('#pgAnswer').addEventListener('click', () => {
  if (!pergunta) return;
  const lemb = pergunta.tipo === 'lembranca';
  go(pergunta.personId);
  if (!lemb && canWrite()) return openResposta();
  openNote(pergunta.personId, lemb || !canWrite() ? 'memory' : 'info');
  if (!lemb) nform.elements.text.value = pergunta.pergunta + ' ';
});
$('#pgFill').addEventListener('click', () => { if (pergunta) { go(pergunta.personId); openResposta(); } });
// Formulário de resposta: só os campos que faltam na ficha; o que estava vazio entra na hora.
const pgform = $('#pgform');
function openResposta() {
  const campos = pergunta.campos || [];
  pgform.reset(); $('#pgErr').textContent = '';
  for (const l of pgform.querySelectorAll('[data-pg]')) l.hidden = !campos.includes(l.dataset.pg);
  $('#pgdTitle').textContent = pergunta.tipo === 'lembranca' ? 'Completar a ficha de ' + P(pergunta.personId).name : pergunta.pergunta;
  pgform.elements.teller.value = me.name || '';
  $('#pgdlg').showModal();
  (pgform.querySelector('[data-pg]:not([hidden]) input') || pgform.elements.texto).focus();
}
pgform.addEventListener('submit', async e => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(pgform)); body.personId = pergunta.personId;
  try {
    const r = await api('/api/pergunta/responder', { method: 'POST', body });
    $('#pgdlg').close();
    const partes = [r.preenchido.length && 'Entrou na ficha: ' + r.preenchido.join(', ') + '.', r.versao.length && 'Ficou guardado como outra versão: ' + r.versao.join(', ') + '.', r.aprovar.length && 'O administrador vai conferir: ' + r.aprovar.join(' e ') + '.'].filter(Boolean);
    await load(); await loadPergunta();
    $('#status').textContent = 'Obrigado! ' + (partes.join(' ') || 'Sua resposta ficou na ficha.');
    toast('Obrigado! Sua resposta foi enviada.');
  } catch (err) { $('#pgErr').textContent = err.message || 'Não deu certo. Tente de novo.'; }
});
$('#pgVoice').addEventListener('click', () => pergunta && openVoice(pergunta.personId, 'Pergunta da semana: ' + pergunta.pergunta));
$('#pgOther').addEventListener('click', async () => { try { await api('/api/admin/pergunta/outra', { method: 'POST' }); await loadPergunta(); $('#pgDet').open = true; } catch (err) { alertStatus(err); } });

/* ---------- quem é esse na foto? ---------- */
let fotos = [];
const personOpts = (sel, empty) => `<option value="">${esc(empty)}</option>` + Object.values(people).sort(byName).map(q => `<option value="${esc(q.id)}"${q.id === sel ? ' selected' : ''}>${esc(q.name)}${nickOf(q) ? ' (' + esc(nickOf(q)) + ')' : ''}</option>`).join('');
async function loadFotos() {
  if (!me || isGuest()) return;
  try { fotos = (await api('/api/fotos-sem-nome')).fotos; } catch { fotos = []; }
  $('#fotosBtn').textContent = 'Quem é esse na foto?' + (fotos.length ? ` (${fotos.length})` : '');
  renderFotos();
}
function renderFotos() {
  const adm = me && me.role === 'admin';
  $('#fotoList').innerHTML = fotos.length ? `<div class="fotos">${fotos.map(f => `<div class="foto" data-foto="${esc(f.id)}">
    <img src="${BASE}/api/files/${encodeURIComponent(f.id)}" alt="Foto sem nome${f.caption ? ': ' + esc(f.caption) : ''}" loading="lazy">
    ${f.caption ? `<p>${esc(f.caption)}</p>` : ''}<p class="note">Enviada por ${esc(f.byName)}, ${esc(fmtDate(f.createdAt))}${f.createdBy === me.id || adm ? ` · <button type="button" class="link" data-rmfoto="${esc(f.id)}">remover</button>` : ''}</p>
    ${f.answers.length ? `<ul class="notes">${f.answers.map(a => `<li>${P(a.personId) ? `<button type="button" class="link" data-go="${esc(a.personId)}">${esc(P(a.personId).name)}</button>${a.text ? ': ' : ''}` : ''}${esc(a.text)}<small>${esc(a.byName)}, ${esc(fmtDate(a.createdAt))}</small></li>`).join('')}</ul>` : '<p class="none">Ninguém respondeu ainda.</p>'}
    <form data-fotoans="${esc(f.id)}"><select name="personId" aria-label="Quem é, na árvore">${personOpts('', 'Quem é? (se está na árvore)')}</select><input name="text" maxlength="1000" placeholder="O que você sabe (ex.: é a tia Dilma, no casamento dela)" autocomplete="off"><div class="actions small"><button type="submit" class="primary">Responder</button>${canWrite() && canRecord() ? `<button type="button" class="micbtn" data-fotovoz="${esc(f.id)}">Responder falando</button>` : ''}</div></form>
    ${adm ? `<form data-fotolink="${esc(f.id)}"><select name="personId" aria-label="De quem é a ficha">${personOpts((f.answers.find(a => a.personId) || {}).personId, 'De quem é a ficha?')}</select><div class="actions small"><button type="submit">Pôr na ficha</button></div></form>` : ''}
  </div>`).join('')}</div>` : '<p class="none">Nenhuma foto sem nome por enquanto.</p>';
}
$('#fotosBtn').addEventListener('click', async () => { closeAll(); $('#fotoErr').textContent = ''; $('#fotosdlg').showModal(); await loadFotos(); });
$('#fotoform').addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(e.target); $('#fotoErr').textContent = 'Enviando…';
  try { await api('/api/fotos-sem-nome', { method: 'POST', body: fd }); e.target.reset(); $('#fotoErr').textContent = ''; $('#fotoAddBox').open = false; await loadFotos(); }
  catch (err) { $('#fotoErr').textContent = err.message; }
});
$('#fotoList').addEventListener('submit', async e => {
  const ans = e.target.closest('[data-fotoans]'), lk = e.target.closest('[data-fotolink]'); if (!ans && !lk) return;
  e.preventDefault();
  try {
    if (ans) await api(`/api/fotos-sem-nome/${encodeURIComponent(ans.dataset.fotoans)}/respostas`, { method: 'POST', body: { personId: ans.elements.personId.value, text: ans.elements.text.value } });
    if (lk) { if (!lk.elements.personId.value) throw new Error('Escolha de quem é a ficha.'); await api(`/api/fotos-sem-nome/${encodeURIComponent(lk.dataset.fotolink)}/ligar`, { method: 'POST', body: { personId: lk.elements.personId.value } }); await load(); }
    await loadFotos();
  } catch (err) { $('#fotoErr').textContent = err.message; }
});
$('#fotoList').addEventListener('click', async e => {
  const v = e.target.closest('[data-fotovoz]'); if (v) { const f = fotos.find(x => x.id === v.dataset.fotovoz); openVoice('', 'Foto sem nome' + (f && f.caption ? ' (' + f.caption + ')' : '') + ' · ' + v.dataset.fotovoz); return; }
  const r = e.target.closest('[data-rmfoto]'); if (r && await confirmBtn(r)) { await api('/api/files/' + encodeURIComponent(r.dataset.rmfoto), { method: 'DELETE' }).catch(err => { $('#fotoErr').textContent = err.message; }); await loadFotos(); }
});

/* ---------- cozinha e ditados ---------- */
let cozItems = [], cozEditing = null;
const COZK = { receita: 'Receitas', ditado: 'Ditados e expressões', musica: 'Músicas e cantigas' };
async function openCozinha(alvo) {
  closeAll(); $('#cozform').hidden = true; $('#cozErr').textContent = ''; $('#cozdlg').showModal();
  try { cozItems = (await api('/api/cozinha')).items; } catch (err) { $('#cozList').innerHTML = `<p class="err">${esc(err.message)}</p>`; return; }
  renderCozinha(alvo);
}
function renderCozinha(alvo) {
  const own = c => me.role === 'admin' || c.createdBy === me.id;
  $('#cozList').innerHTML = cozItems.length ? Object.keys(COZK).map(k => { const l = cozItems.filter(c => c.kind === k); return l.length ? `<h3 class="cozk">${COZK[k]} (${l.length})</h3>` + l.map(c => `<div class="cozi${c.id === alvo ? ' alvo' : ''}" id="coz-${c.id}"><h4>${esc(c.title)}</h4>${P(c.personId) ? `<p class="note">Ensinado por <button type="button" class="link" data-go="${esc(c.personId)}">${esc(P(c.personId).name)}</button></p>` : ''}${c.hasPhoto ? `<img src="${BASE}/api/cozinha/${c.id}/foto" alt="" loading="lazy">` : ''}${c.text ? `<p class="cozt">${esc(c.text)}</p>` : ''}<p class="note">${esc(who(c.createdBy))}, ${esc(fmtDate(c.createdAt))}${own(c) ? ` · <button type="button" class="link" data-cozedit="${c.id}">mudar</button> · <button type="button" class="link" data-cozrm="${c.id}">tirar</button>` : ''}</p></div>`).join('') : ''; }).join('') : '<p class="none">Nada ainda. Que tal a receita mais famosa da família?</p>';
  if (alvo) { const el = $('#coz-' + alvo); if (el) el.scrollIntoView({ block: 'center' }); }
}
function cozForm(c) {
  const f = $('#cozform'); f.reset(); cozEditing = c ? c.id : null; $('#cozErr').textContent = '';
  $('#cozFormTitle').textContent = c ? 'Mudar' : 'Acrescentar';
  f.elements.personId.innerHTML = personOpts(c ? c.personId : (P(focus) && isDead(P(focus)) ? focus : ''), 'Quem ensinou? (se quiser)');
  if (c) { f.elements.kind.value = c.kind; f.elements.title.value = c.title; f.elements.text.value = c.text; }
  f.hidden = false; f.elements.title.focus();
}
$('#cozBtn').addEventListener('click', () => openCozinha());
$('#cozNew').addEventListener('click', () => cozForm(null));
$('#cozCancel').addEventListener('click', () => { $('#cozform').hidden = true; });
$('#cozform').addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(e.target); if (!e.target.elements.foto.files.length) fd.delete('foto');
  try {
    await api(cozEditing ? '/api/cozinha/' + cozEditing : '/api/cozinha', { method: cozEditing ? 'PUT' : 'POST', body: fd });
    e.target.hidden = true; cozItems = (await api('/api/cozinha')).items; renderCozinha(); load();
  } catch (err) { $('#cozErr').textContent = err.message; }
});
$('#cozList').addEventListener('click', async e => {
  const ed = e.target.closest('[data-cozedit]'); if (ed) { cozForm(cozItems.find(c => c.id === Number(ed.dataset.cozedit))); $('#cozform').scrollIntoView({ block: 'start' }); return; }
  const rm = e.target.closest('[data-cozrm]'); if (rm && await confirmBtn(rm)) { try { await api('/api/cozinha/' + rm.dataset.cozrm, { method: 'DELETE' }); cozItems = (await api('/api/cozinha')).items; renderCozinha(); load(); } catch (err) { $('#cozErr').textContent = err.message; } }
});

/* ---------- mapa dos lugares ---------- */
// Leaflet (servido pelo próprio site) com o mapa do OpenStreetMap. Cada cidade das fichas vira um
// ponto; o tamanho cresce com o número de pessoas. O caminho mostra, geração por geração, de onde
// vieram os antepassados da pessoa da ficha até onde ela nasceu.
const placeKey = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
let leaflet = null, mapObj = null, mapLayer = null, mapData = null, mapTimer = null;
function loadLeaflet() {
  if (leaflet) return leaflet;
  leaflet = new Promise((ok, fail) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/vendor/leaflet/leaflet.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = '/vendor/leaflet/leaflet.js'; js.onload = () => ok(window.L); js.onerror = () => { leaflet = null; fail(new Error('O mapa não carregou.')); }; document.head.appendChild(js);
  });
  return leaflet;
}
// Duas abas. "Todos os lugares": cada cidade é uma bolinha, maior quanto mais gente. "Linhas da família":
// a pessoa da ficha escolhe o pai ou a mãe, depois o avô ou a avó, e assim por diante; o mapa numera
// cada geração (1 é ela) e liga os lugares, do mais antigo até ela. A linha escolhida fica em `linha`
// (ids, da pessoa para cima). Fora do Brasil a linha fica tracejada.
const GEN = ['', 'Pais', 'Avós', 'Bisavós', 'Trisavós', 'Tetravós'];
const PARENTE = { m: ['Pai', 'Avô', 'Bisavô', 'Trisavô', 'Tetravô'], f: ['Mãe', 'Avó', 'Bisavó', 'Trisavó', 'Tetravó'], '': ['Pai ou mãe', 'Avô ou avó', 'Bisavô ou bisavó', 'Trisavô ou trisavó', 'Tetravô ou tetravó'] };
// Homem ou mulher: o que está na ficha ou, se não está, o papel na linha (é o pai ou a mãe do filho).
const sexoNaLinha = (q, filho) => q.sex === 'f' || q.sex === 'm' ? q.sex : filho && filho.fatherId === q.id ? 'm' : filho && filho.motherId === q.id ? 'f' : '';
const parente = (q, g, filho) => g === 0 ? callName(q) : (PARENTE[sexoNaLinha(q, filho)][g - 1] || `Antepassado (${g}ª geração)`);
const MAPEV = { birth: ['birthPlace', 'birth', 'nasceu', 'Nascimento'], marriage: ['marriagePlace', 'marriage', 'casou', 'Casamento'], death: ['deathPlace', 'death', 'faleceu', 'Falecimento'] };
const noBrasil = pl => pl.lat > -34.5 && pl.lat < 5.5 && pl.lon > -74.5 && pl.lon < -34;
let mapTab = 'linhas', linha = [];
async function openMapa() {
  closeAll(); $('#mapdlg').showModal(); $('#mapInfo').textContent = 'Carregando o mapa…';
  if (!P(focus)) mapTab = 'todos';
  if (linha[0] !== focus) linha = P(focus) ? [focus] : [];
  try { await loadLeaflet(); mapData = await api('/api/mapa'); } catch (err) { $('#mapInfo').textContent = err.message; return; }
  drawMapa();
}
const mapEvNow = () => MAPEV[($('#mapEv input:checked') || {}).value] || MAPEV.birth;
function drawMapa() {
  const L = window.L, pos = {}; for (const pl of mapData.places) if (pl.lat != null) pos[pl.key] = pl;
  if (!mapObj) {
    mapObj = L.map('mapa', { scrollWheelZoom: false }).setView([-15, -45], 4);
    // Os mapas do OpenStreetMap recusam (403) quem não diz de que site vem. O site manda só o endereço, sem a página.
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(mapObj);
  }
  setTimeout(() => mapObj.invalidateSize(), 0);
  if (mapLayer) mapLayer.remove();
  mapLayer = L.layerGroup().addTo(mapObj);
  const linhas = mapTab === 'linhas' && !!P(focus);
  for (const b of document.querySelectorAll('[data-maptab]')) { const on = b.dataset.maptab === (linhas ? 'linhas' : 'todos'); b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
  $('#mapdlg .mapgrid').classList.toggle('so-mapa', !linhas);
  $('#mapSide').hidden = $('#mapEv').hidden = !linhas;
  $('#mapLonge').textContent = '';
  const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#C45E3A';
  const pts = linhas ? drawLinha(L, pos, color) : drawTodos(L, pos, color);
  if (pts.length) mapObj.fitBounds(pts, { padding: [40, 40], maxZoom: 9 });
  const semPos = mapData.places.filter(pl => pl.lat == null);
  const total = Object.keys(pos).length;
  $('#mapInfo').textContent = linhas ? '' : total ? `${pts.length} lugar${pts.length > 1 ? 'es' : ''} da família no mapa. Toque num ponto para ver quem nasceu, casou ou faleceu ali.` : 'Ainda não há lugares no mapa. Os lugares vêm das fichas (local de nascimento, casamento e falecimento).';
  if (mapData.pending) $('#mapInfo').textContent += ` Procurando mais ${mapData.pending} lugar${mapData.pending > 1 ? 'es' : ''}…`;
  if (!mapData.enabled && mapData.pending) $('#mapInfo').textContent += ' (a busca de lugares está desligada neste servidor)';
  $('#mapFix').innerHTML = me.role === 'admin' && semPos.length ? `<h4>Lugares que o mapa não achou (${semPos.length})</h4><p class="note">Escreva de um jeito mais completo, com o estado e o país, e toque em Procurar.</p>${semPos.map(pl => `<form class="inline" data-mapfix="${esc(pl.name)}"><span>${esc(pl.name)}</span><input name="q" value="${esc(pl.name)}" maxlength="200" aria-label="Lugar"><button type="submit">Procurar</button></form>`).join('')}` : '';
  clearTimeout(mapTimer);
  if (mapData.pending && mapData.enabled && $('#mapdlg').open) mapTimer = setTimeout(async () => { try { mapData = await api('/api/mapa'); drawMapa(); } catch {} }, 8000);
}
// Todos os lugares: quem nasceu, casou ou faleceu em cada cidade.
function drawTodos(L, pos, color) {
  const at = {};
  const add = (place, p, what) => { const k = placeKey(place); if (!k || !pos[k]) return; (at[k] ||= []).push([p, what]); };
  for (const p of Object.values(people)) { add(p.birthPlace, p, 'nasceu'); add(p.marriagePlace, p, 'casou'); add(p.deathPlace, p, 'faleceu'); }
  const pts = [];
  for (const [k, list] of Object.entries(at)) {
    const pl = pos[k], ll = [pl.lat, pl.lon]; pts.push(ll);
    const html = `<b>${esc(pl.name)}</b><ul>${list.slice(0, 40).map(([p, w]) => `<li><button type="button" class="link" data-go="${esc(p.id)}">${esc(p.name)}</button> ${w}</li>`).join('')}</ul>${list.length > 40 ? `<p>e mais ${list.length - 40}</p>` : ''}`;
    L.circleMarker(ll, { radius: 6 + Math.min(14, Math.sqrt(list.length) * 2.5), color, weight: 2, fillColor: color, fillOpacity: .55 }).bindPopup(html).bindTooltip(`${pl.name} (${list.length})`).addTo(mapLayer);
  }
  $('#mapRouteText').innerHTML = '';
  return pts;
}
// De que lado é a linha escolhida ("mãe", "pai" ou, sem linha, nada).
const ladoDaLinha = root => linha[1] ? { f: 'mãe', m: 'pai', '': '' }[sexoNaLinha(P(linha[1]), root)] : '';
// Os pais, avós e bisavós para escolher a linha, ao lado do mapa e na janela de enviar como foto.
function escolhaDaLinha(nota) {
  const ev = mapEvNow(), root = P(focus), lado = ladoDaLinha(root);
  const card = (q, g, on) => `<button type="button" class="mcard${on ? ' on' : ''}" data-linha="${g}:${esc(q.id)}" aria-pressed="${on}">${fotoMini(q) ? `<img class="av" src="${esc(fotoMini(q))}" alt="" loading="lazy">` : `<span class="av ini">${esc(iniciais(q))}</span>`}<span class="mtx"><b>${esc(dn(q))}</b><small>${esc(q[ev[0]] || 'sem lugar')}</small></span>${on ? `<span class="mnum">${g + 1}</span>` : ''}</button>`;
  let h = `<p class="note">${nota}</p><div class="mgen">${esc(callName(root))}</div>${card(root, 0, true)}`;
  for (let g = 1; g <= linha.length && g < 30; g++) {
    const c = P(linha[g - 1]), pair = [P(c.fatherId), P(c.motherId)];
    if (!pair[0] && !pair[1]) { h += `<div class="mfim">Ainda não sabemos quem são os pais de ${esc(callName(c))}. <button type="button" class="link" data-go="${esc(c.id)}">Sabe? Conte na ficha.</button></div>`; break; }
    h += `<div class="mgen">${GEN[g] || g + 'ª geração'}${g >= 2 && lado ? ` por parte de ${lado}` : ''}</div><div class="mpair">${pair.map((q, i) => q ? card(q, g, linha[g] === q.id) : `<div class="mfim">Ainda não sabemos quem é ${i ? 'a mãe' : 'o pai'} de ${esc(callName(c))}. <button type="button" class="link" data-go="${esc(c.id)}">Sabe? Conte na ficha.</button></div>`).join('')}</div>`;
  }
  return h;
}
const seguirLinha = botao => { const [g, id] = botao.dataset.linha.split(/:(.*)/s); linha = linha.slice(0, +g).concat(id); };
// Linhas da família: a árvore para escolher (ao lado) e a linha escolhida, numerada, no mapa.
function drawLinha(L, pos, color) {
  const ev = mapEvNow(), root = P(focus);
  linha = linha.filter(P);
  if (linha[0] !== root.id) linha = [root.id];
  const lado = ladoDaLinha(root);
  $('#mapSide').innerHTML = escolhaDaLinha(`Toque no pai ou na mãe para seguir aquela linha. O mapa mostra onde cada um ${ev[2]}, do mais antigo até ${esc(callName(root))}.`);
  // No mapa: do mais antigo para a pessoa. Quem é do mesmo lugar divide o ponto ("2 · 3").
  const passos = linha.map((id, g) => ({ q: P(id), g, filho: P(linha[g - 1]) })).reverse(), grupos = new Map(), ordem = [];
  for (const s of passos) {
    const pl = pos[placeKey(s.q[ev[0]])]; if (!pl) continue;
    if (!grupos.has(pl.key)) grupos.set(pl.key, { pl, list: [] });
    grupos.get(pl.key).list.push(s);
    if (ordem[ordem.length - 1] !== pl) ordem.push(pl);
  }
  for (let i = 0; i < ordem.length - 1; i++) {
    const a = ordem[i], b = ordem[i + 1], fora = !noBrasil(a) || !noBrasil(b);
    L.polyline([[a.lat, a.lon], [b.lat, b.lon]], { color, weight: 4, opacity: .85, dashArray: fora ? '8 8' : null, className: 'mlinha' }).addTo(mapLayer);
  }
  const poucos = grupos.size <= 8;
  for (const { pl, list } of grupos.values()) {
    const nums = list.map(s => s.g + 1).sort((x, y) => x - y), velho = Math.max(...nums) === linha.length && linha.length > 1;
    const icon = L.divIcon({ className: 'mmark', html: `<span class="mnum${velho ? ' velho' : ''}">${nums.join(' · ')}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
    L.marker([pl.lat, pl.lon], { icon, keyboard: true, title: pl.name }).bindPopup(`<b>${esc(pl.name)}</b><ul>${list.map(s => `<li>${s.g + 1}. ${esc(parente(s.q, s.g, s.filho))}: <button type="button" class="link" data-go="${esc(s.q.id)}">${esc(s.q.name)}</button> ${ev[2]} aqui</li>`).join('')}</ul>`)
      .bindTooltip(pl.name, { permanent: poucos, direction: 'right', offset: [14, 0], className: 'mtip' }).addTo(mapLayer);
  }
  // O que fica longe (Portugal, Itália...) não espreme o Brasil: o mapa mostra o Brasil e avisa.
  const todos = [...grupos.values()].map(x => x.pl), br = todos.filter(noBrasil), longe = todos.filter(x => !noBrasil(x));
  const pts = (longe.length && br.length >= 2 ? br : todos).map(x => [x.lat, x.lon]);
  if (longe.length && br.length >= 2) $('#mapLonge').textContent = `A linha tracejada vai até ${longe.map(x => x.name).join(', ')}. Afaste o mapa para ver.`;
  // O texto da linha, do mais antigo até a pessoa (o número é o mesmo do mapa).
  const quando = q => { const y = y4(q[ev[1]]); return y ? `, em ${y}` : ''; };
  const frase = s => s.q[ev[0]] ? `${ev[2]} em ${esc(s.q[ev[0]])}${quando(s.q)}.` : ev[0] === 'deathPlace' && !isDead(s.q) ? 'está vivo.' : `não sabemos onde ${ev[2]}.`;
  $('#mapRouteText').innerHTML = linha.length < 2 ? `<p class="note">Toque no pai ou na mãe de ${esc(callName(root))} para ver de onde veio a família.</p>`
    : `<div class="mstory"><h4>De onde veio a linha ${lado === 'mãe' ? 'da mãe' : lado === 'pai' ? 'do pai' : 'da família'} de ${esc(callName(root))}</h4><ol>${passos.map(s => `<li><span class="mnum">${s.g + 1}</span> <b>${esc(parente(s.q, s.g, s.filho))}</b>${s.g ? `, <button type="button" class="link" data-go="${esc(s.q.id)}">${esc(s.q.name)}</button>,` : ''} ${frase(s)}</li>`).join('')}</ol></div>`;
  return pts;
}

/* ---------- enviar a árvore ou o mapa como foto ----------
   Pedido do Leo (24/12/2026). A foto sai do site, então mostra menos do que a tela: de quem está vivo, só o
   primeiro nome (o resto só se a pessoa marcar, e datas nunca); menor de idade, sempre só o primeiro nome;
   quem pediu para ocultar os dados aparece como "Pessoa viva". Quem só está no outro livro não entra.
   A foto é desenhada no aparelho (public/enviar-foto.js) e nada é guardado no servidor. */
let efVez = 0, efFotos = [], efDaTela = null, efTab = 'todos';
// O ano mais tarde em que a pessoa pode ter nascido: o dela ou, sem data, 15 anos antes do filho (a mesma conta do servidor).
function efTeto(p, vistos = new Set()) {
  if (vistos.has(p.id)) return Infinity; vistos.add(p.id);
  return y4(p.birth) ? +y4(p.birth) : Math.min(Infinity, ...childrenOf(p.id).map(f => efTeto(f, vistos) - 15));
}
const efMorto = p => isDead(p) || efTeto(p) <= 1915;
const efMenor = p => !efMorto(p) && (!!y4(p.birth) && +y4(p.birth) > new Date().getFullYear() - 18 || (!!p.restricted && !p.private));
// O que pode sair da pessoa: 'tudo' (falecida), 'vivo' (com a licença marcada), 'nome' (só o primeiro nome) ou 'nada'.
const efNivel = p => efMorto(p) ? 'tudo' : p.private ? 'nada' : efMenor(p) || !$('#efVivos').checked ? 'nome' : 'vivo';
const efNome = p => ({ nada: 'Pessoa viva', nome: firstName(p) })[efNivel(p)] || p.name;
function efPessoa(p, g, G) {
  const n = efNivel(p), aberto = n === 'tudo' || n === 'vivo';
  // Apelido sem o parentesco ("Vó Floripes" vira "Floripes"): quem recebe pode não ser neto.
  const nk = String(p.nick || '').trim().replace(GRAN, '').replace(UNCLE, '');
  return { nome: efNome(p) + (isDead(p) ? '\u00a0✝\uFE0E' : ''), apelido: aberto && nk && norm(nk) !== norm(firstName(p)) ? `“${nk}”` : '', datas: n === 'tudo' && yr(p) !== '—' ? yr(p) : '', foto: aberto && p.photoFileId ? miniUrl(p.photoFileId) : '',
    pais: g < G - 1 ? [P(p.fatherId), P(p.motherId)].filter(Boolean).map(q => efPessoa(q, g + 1, G)) : [] };
}
const efBase = () => ({ sub: familyName, marca: document.title.split(' · ')[0] + ' · dequem.com.br', logo: '/brand/logo.png' });
const efLinha = () => efTab === 'linhas';
// O que o mapa da foto mostra: a linha escolhida (no mapa ou na janela da foto) ou todos os lugares (só cidades, sem nomes).
function efMapaDados() {
  const pos = {}; for (const pl of mapData.places) if (pl.lat != null) pos[pl.key] = pl;
  const d = { ...efBase(), pontos: [], linhas: [], lista: [] }, ev = mapEvNow(), usados = new Map();
  if (efLinha() && linha.length < 2) throw new Error('Toque no pai ou na mãe para escolher a linha que vai na foto.');
  if (efLinha()) {
    const pessoas = linha.map((id, g) => ({ q: P(id), g, filho: P(linha[g - 1]) })).filter(s => s.q).reverse(), fim = linha.length;
    let antes = null;
    d.titulo = `De onde veio a família de ${efNome(P(focus))}`; d.sub = `${familyName} · ${ev[3]}`;
    for (const s of pessoas) {
      const n = efNivel(s.q), aberto = n === 'tudo' || n === 'vivo', lugar = aberto ? s.q[ev[0]] : '', pl = lugar && pos[placeKey(lugar)], ano = n === 'tudo' ? y4(s.q[ev[1]]) : '';
      const quem = s.g && n !== 'nada' ? `${parente(s.q, s.g, s.filho)}, ${efNome(s.q)}` : efNome(s.q);
      d.lista.push({ num: String(s.g + 1), verde: s.g + 1 === fim, texto: lugar ? `${quem}, ${ev[2]} em ${lugar}${ano ? `, em ${ano}` : ''}` : quem });
      if (!pl) continue;
      if (!usados.has(pl)) usados.set(pl, []); usados.get(pl).push(s.g + 1);
      if (antes && antes !== pl) d.linhas.push({ de: [antes.lat, antes.lon], ate: [pl.lat, pl.lon], tracejada: !noBrasil(antes) || !noBrasil(pl) });
      antes = pl;
    }
    d.pontos = [...usados].map(([pl, ns]) => ({ lat: pl.lat, lon: pl.lon, nome: pl.name, texto: ns.sort((a, b) => a - b).join(' · '), verde: ns.includes(fim) }));
  } else {
    for (const p of Object.values(people)) { if (['nada', 'nome'].includes(efNivel(p)) && (p.private || efMenor(p))) continue; for (const l of new Set([p.birthPlace, p.marriagePlace, p.deathPlace].map(placeKey))) if (pos[l]) usados.set(pos[l], (usados.get(pos[l]) || 0) + 1); }
    d.titulo = 'Os lugares da família'; d.sub = `${familyName} · ${usados.size} ${usados.size === 1 ? 'lugar' : 'lugares'}`;
    d.pontos = [...usados].sort((a, b) => b[1] - a[1]).map(([pl, n]) => ({ lat: pl.lat, lon: pl.lon, nome: pl.name, texto: String(n), raio: 14 + Math.min(12, Math.sqrt(n) * 1.5) }));
  }
  if (!d.pontos.length) throw new Error(efLinha() ? ($('#efVivos').checked ? `Nesta linha ainda não há lugar de ${ev[3].toLowerCase()} para pôr no mapa.` : 'Nesta linha não há lugar de quem já faleceu para pôr no mapa.') : 'Ainda não há lugares no mapa para mandar.');
  // Veio do mapa aberto: a foto sai com o mesmo pedaço que está na tela (na linha, só se os vivos também vão;
  // sem eles, a tela ficaria com um vazio no lugar deles). Senão, cabe a família (o Brasil, se há dois lugares nele).
  const br = d.pontos.filter(noBrasil);
  if (efDaTela && (!efLinha() || $('#efVivos').checked)) { d.ver = efDaTela; d.semFolga = true; } else d.ver = (br.length >= 2 ? br : d.pontos).map(x => [x.lat, x.lon]);
  return d;
}
const efArquivo = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.png';
async function efDesenhar() {
  const vez = ++efVez, oque = document.querySelector('#efOque input:checked').value, querMapa = oque !== 'arvore', querArv = oque !== 'mapa';
  efLimpar(); $('#efEnviar').disabled = $('#efBaixar').disabled = true;
  // A altura fica até a foto nova chegar, para nada pular de lugar.
  const previa = $('#efPrevia'); previa.style.minHeight = previa.offsetHeight + 'px';
  previa.innerHTML = '<p class="note">Preparando a foto…</p>';
  efEscolhas(querMapa);
  $('#efGerBox').hidden = !querArv; $('#efVivosBox').hidden = !querArv && !efLinha();
  const vivos = $('#efVivos').checked;
  $('#efNota').textContent = [querArv || efLinha() ? (vivos ? 'As datas de quem está vivo não aparecem. Criança e quem pediu para ocultar os dados continuam protegidos.' : 'De quem está vivo aparece só o primeiro nome.') : '',
    querMapa && !efLinha() ? 'O mapa mostra só as cidades e quantas pessoas, sem nomes.' : '', querArv && $('#fig .card.la') ? 'Quem está só no outro livro não entra na foto.' : ''].filter(Boolean).join(' ');
  try {
    const feitas = [], p = P(focus);
    if (querArv) feitas.push([efNivel(p) === 'nada' ? 'Árvore da família' : 'Árvore de ' + efNome(p), await EnviarFoto.arvore({ ...efBase(), titulo: efNivel(p) === 'nada' ? 'Antepassados' : 'Antepassados de ' + efNome(p), raiz: efPessoa(p, 0, +$('#efGer').value) })]);
    if (querMapa) {
      if (!mapData) mapData = await api('/api/mapa');
      const d = efMapaDados(); feitas.push(['Mapa: ' + d.titulo, await EnviarFoto.mapa(d)]);
    }
    const prontas = await Promise.all(feitas.map(([nome, cv]) => new Promise((ok, erro) => cv.toBlob(b => b ? ok({ nome, arq: new File([b], efArquivo(nome), { type: 'image/png' }) }) : erro(new Error('Não deu para fazer a foto neste aparelho.')), 'image/png'))));
    if (vez !== efVez || !$('#efdlg').open) return; // a pessoa já mudou a escolha ou fechou
    efFotos = prontas.map(x => ({ ...x, url: URL.createObjectURL(x.arq) }));
    $('#efPrevia').innerHTML = efFotos.map(x => `<img src="${x.url}" alt="${esc(x.nome)}">`).join('');
    let pode = false; try { pode = !!navigator.canShare && navigator.canShare({ files: efFotos.map(x => x.arq) }); } catch {}
    $('#efEnviar').hidden = !pode; $('#efEnviar').disabled = $('#efBaixar').disabled = false;
    $('#efBaixar').classList.toggle('primary', !pode); $('#efBaixar').textContent = efFotos.length > 1 ? 'Baixar as fotos' : 'Baixar a foto';
  } catch (err) { if (vez === efVez) $('#efPrevia').innerHTML = `<p class="note">${esc(err.message)}</p>`; }
  if (vez === efVez) { await Promise.all([...previa.querySelectorAll('img')].map(i => i.decode().catch(() => {}))); if (vez === efVez) previa.style.minHeight = ''; }
}
// As mesmas escolhas do mapa (pedido do Leo, 24/12/2026): todos os lugares ou uma linha, o que mostrar e quais parentes.
function efEscolhas(querMapa) {
  const linhas = querMapa && efLinha(), foco = document.activeElement?.closest?.('#efSide [data-linha]')?.dataset.linha;
  $('#efMapaBox').hidden = !querMapa || !P(focus);
  $('#efEvBox').hidden = $('#efSideBox').hidden = !linhas;
  document.querySelector(`#efTab input[value="${efTab}"]`).checked = true;
  document.querySelector(`#efEv input[value="${$('#mapEv input:checked').value}"]`).checked = true;
  $('#efSide').innerHTML = linhas ? escolhaDaLinha('Toque no pai ou na mãe para pôr na foto.') : '';
  if (foco) [...document.querySelectorAll('#efSide [data-linha]')].find(b => b.dataset.linha === foco)?.focus();
}
// Mudou a escolha do mapa na janela da foto: o mapa aberto atrás acompanha, e a foto volta a enquadrar tudo.
function efMudouMapa() {
  efDaTela = null; mapTab = efTab;
  if ($('#mapdlg').open && mapData) drawMapa();
}
function efLimpar() { for (const x of efFotos) URL.revokeObjectURL(x.url); efFotos = []; }
function abrirFoto(oque) {
  if (!P(focus) && oque === 'arvore') return;
  if (linha[0] !== focus) linha = P(focus) ? [focus] : [];
  efTab = mapTab === 'linhas' && linha.length > 1 ? 'linhas' : 'todos';
  // Do mapa aberto, vale o pedaço que está na tela, se é o mesmo mapa que vai para a foto.
  const b = oque === 'mapa' && mapObj && (mapTab === 'todos' || efLinha()) ? mapObj.getBounds() : null;
  efDaTela = b ? [[b.getNorth(), b.getWest()], [b.getSouth(), b.getEast()]] : null;
  document.querySelector(`#efOque input[value="${oque}"]`).checked = true;
  $('#efVivos').checked = false; $('#efGer').value = isMobile() ? 3 : $('#gens').value;
  $('#efEnviar').hidden = true;
  $('#efdlg').showModal(); efDesenhar();
}
$('#efArvore').addEventListener('click', () => abrirFoto('arvore'));
$('#efMapa').addEventListener('click', () => abrirFoto('mapa'));
$('#efdlg').addEventListener('change', e => {
  if (e.target.name === 'efTab') { efTab = e.target.value; efMudouMapa(); }
  if (e.target.name === 'efEv') { document.querySelector(`#mapEv input[value="${e.target.value}"]`).checked = true; efMudouMapa(); }
  efDesenhar();
});
$('#efSide').addEventListener('click', e => { const c = e.target.closest('[data-linha]'); if (c) { seguirLinha(c); efMudouMapa(); efDesenhar(); } });
$('#efdlg').addEventListener('close', () => { efVez++; efLimpar(); $('#efPrevia').innerHTML = ''; $('#efPrevia').style.minHeight = ''; });
$('#efEnviar').addEventListener('click', async () => {
  try { await navigator.share({ files: efFotos.map(x => x.arq) }); toast('Pronto! Foto enviada.'); }
  catch (err) { if (err.name !== 'AbortError') toast('Não deu para abrir o envio. Toque em Baixar a foto e envie depois.'); }
});
$('#efBaixar').addEventListener('click', () => {
  for (const x of efFotos) { const a = document.createElement('a'); a.href = x.url; a.download = x.arq.name; document.body.appendChild(a); a.click(); a.remove(); }
  toast(efFotos.length > 1 ? 'Pronto! Fotos baixadas.' : 'Pronto! Foto baixada.');
});

$('#mapBtn').addEventListener('click', openMapa);
$('#mapdlg').addEventListener('click', e => {
  const t = e.target.closest('[data-maptab]'); if (t) { mapTab = t.dataset.maptab; if (mapData) drawMapa(); return; }
  const c = e.target.closest('[data-linha]'); if (c) { seguirLinha(c); if (mapData) drawMapa(); }
});
$('#mapEv').addEventListener('change', () => mapData && drawMapa());
$('#mapdlg').addEventListener('close', () => clearTimeout(mapTimer));
// Os balões do mapa param o clique antes de chegar na página: o nome da pessoa é tratado aqui.
$('#mapa').addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) { e.stopPropagation(); closeAll(); go(g.dataset.go); } }, true);
$('#mapFix').addEventListener('submit', async e => {
  const f = e.target.closest('[data-mapfix]'); if (!f) return; e.preventDefault();
  try { const r = await api('/api/admin/mapa/corrigir', { method: 'POST', body: { name: f.dataset.mapfix, query: f.elements.q.value } }); if (!r.found) throw new Error('Ainda não achei. Tente com a cidade, o estado e o país.'); mapData = await api('/api/mapa'); drawMapa(); }
  catch (err) { $('#mapInfo').textContent = err.message; }
});

function renderAll() {
  if (!P(focus)) { const h = decodeURIComponent(location.hash.slice(1)); focus = P(h) ? h : rootPerson() || (Object.values(people).find(p => p.createdBy === me?.id)?.id || Object.keys(people)[0] || null); }
  drawChart(); renderRecord(); renderIndex(); maybeOnboard();
}
// ---------- sugestões de lugares ----------
// Ao escrever um lugar, aparece uma lista para escolher: primeiro os lugares que já estão na árvore,
// depois as 5.570 cidades do Brasil (lista do IBGE, em /cidades-br.json, baixada uma vez só).
// Não depende de serviço de fora. A pessoa pode escrever qualquer outro lugar (outro país, distrito, fazenda).
let cidadesBR = null;
const loadCidades = () => cidadesBR || (cidadesBR = fetch('/cidades-br.json').then(r => r.ok ? r.json() : []).catch(() => { cidadesBR = null; return []; }));
const lugarKey = s => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();
function lugaresDaArvore() {
  const n = new Map();
  for (const p of Object.values(people)) for (const l of [p.birthPlace, p.deathPlace, p.marriagePlace]) {
    const v = String(l || '').trim(); if (!v) continue;
    const k = lugarKey(v); const cur = n.get(k); n.set(k, { name: cur ? cur.name : v, count: (cur ? cur.count : 0) + 1 });
  }
  return [...n.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt'));
}
function sugerirLugares(q, cidades) {
  const k = lugarKey(q); if (k.length < 2) return [];
  const ws = k.split(' ');
  // nota: 0 começa igual, 1 alguma palavra começa assim, 2 tem as palavras em qualquer ordem
  const nota = nome => { const c = lugarKey(nome); if (c.startsWith(k)) return 0; if ((' ' + c).includes(' ' + k)) return 1; return ws.every(w => (' ' + c).includes(' ' + w)) ? 2 : -1; };
  const seen = new Set(), out = [];
  const add = (list, tree) => { const hits = []; for (const it of list) { const name = tree ? it.name : it; const s = nota(name); if (s >= 0 && !seen.has(lugarKey(name))) hits.push({ name, s, tree, count: tree ? it.count : 0 }); } hits.sort((a, b) => a.s - b.s); for (const h of hits) { if (out.length >= 8) break; if (seen.has(lugarKey(h.name))) continue; seen.add(lugarKey(h.name)); out.push(h); } };
  add(lugaresDaArvore(), true);
  add(cidades || [], false);
  return out;
}
let lugarBox = null, lugarInput = null, lugarSel = -1, lugarT = null;
function fecharLugares() { if (lugarBox) lugarBox.remove(); if (lugarInput) lugarInput.setAttribute('aria-expanded', 'false'); lugarBox = null; lugarSel = -1; }
async function abrirLugares(inp) {
  const cidades = await loadCidades();
  if (document.activeElement !== inp) return;
  const list = sugerirLugares(inp.value, cidades);
  if (!list.length || (list.length === 1 && lugarKey(list[0].name) === lugarKey(inp.value))) { fecharLugares(); return; }
  if (!lugarBox || lugarInput !== inp) { fecharLugares(); lugarBox = document.createElement('ul'); lugarBox.className = 'lugares'; lugarBox.id = 'lugaresLista'; lugarBox.setAttribute('role', 'listbox'); inp.insertAdjacentElement('afterend', lugarBox); }
  lugarInput = inp; lugarSel = -1;
  inp.setAttribute('aria-expanded', 'true'); inp.setAttribute('aria-controls', 'lugaresLista');
  lugarBox.innerHTML = list.map((x, i) => `<li role="option" id="lugar${i}" data-lugar="${esc(x.name)}">${esc(x.name)}${x.tree ? `<small>já na árvore${x.count > 1 ? ` (${x.count})` : ''}</small>` : ''}</li>`).join('');
}
function escolherLugar(name) { if (!lugarInput) return; lugarInput.value = name; lugarInput.dispatchEvent(new Event('input', { bubbles: true })); fecharLugares(); }
const ehLugar = el => el && el.matches && (el.matches('input[data-lugares]') || (el.name === 'value' && el.form === verform && /_place$/.test(verform.elements.field.value)));
document.addEventListener('input', e => { if (!ehLugar(e.target) || !e.isTrusted) return; const inp = e.target; clearTimeout(lugarT); lugarT = setTimeout(() => abrirLugares(inp), 120); });
document.addEventListener('focusin', e => { if (ehLugar(e.target)) loadCidades(); });
document.addEventListener('focusout', e => { if (e.target === lugarInput) setTimeout(() => { if (document.activeElement !== lugarInput) fecharLugares(); }, 150); });
document.addEventListener('keydown', e => {
  if (!lugarBox || e.target !== lugarInput) return;
  const items = [...lugarBox.children];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); lugarSel = (lugarSel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach((li, i) => li.classList.toggle('on', i === lugarSel)); lugarInput.setAttribute('aria-activedescendant', 'lugar' + lugarSel); }
  else if (e.key === 'Enter' && lugarSel >= 0) { e.preventDefault(); escolherLugar(items[lugarSel].dataset.lugar); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharLugares(); }
}, true);
// pointerdown para escolher antes de o campo perder o foco (no celular e no computador)
document.addEventListener('pointerdown', e => { const li = e.target.closest && e.target.closest('.lugares [data-lugar]'); if (li) { e.preventDefault(); escolherLugar(li.dataset.lugar); } });

addEventListener('hashchange', () => { const h = decodeURIComponent(location.hash.slice(1)); if (P(h) && h !== focus) setFocus(h); });

start().catch(() => { $('#auth').hidden = false; $('#authErr').textContent = 'Não foi possível conectar ao servidor.'; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
