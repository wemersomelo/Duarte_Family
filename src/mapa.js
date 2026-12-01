'use strict';
// Mapa dos lugares da família: cada cidade citada nas fichas (nascimento, casamento, falecimento)
// ganha uma posição no mapa. A posição vem do Nominatim, o buscador gratuito do OpenStreetMap, e fica
// guardada na tabela places: cada lugar é procurado uma vez só. Vai para o OpenStreetMap só o nome
// do lugar, nunca o nome de uma pessoa. Regras do Nominatim: no máximo 1 busca por segundo e um
// nome de programa que identifique o site (User-Agent).

// Chave do lugar: sem acento, minúsculas, só letras e números ("Catuji, MG" = "catuji mg").
const placeKey = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Estados do Brasil: "Catuji, MG" é procurado como "Catuji, Minas Gerais, Brasil", para não cair noutro país.
const UF = { AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins' };
function searchText(name) {
  const t = String(name || '').trim();
  const m = t.match(/^(.*?)[\s,/-]+([A-Za-z]{2})\.?$/);
  if (m && UF[m[2].toUpperCase()]) return `${m[1].trim()}, ${UF[m[2].toUpperCase()]}, Brasil`;
  return t;
}

// Lugares de todas as fichas (nome como foi escrito pela primeira vez, chave sem acento).
function placesOf(db) {
  const out = new Map();
  for (const p of db.prepare('SELECT birth_place a, death_place b, marriage_place c FROM people').all())
    for (const v of [p.a, p.b, p.c]) { const k = placeKey(v); if (k && !out.has(k)) out.set(k, String(v).trim()); }
  return out;
}

function create(db, { userAgent, referer, enabled = true, fetchFn = (...a) => fetch(...a) } = {}) {
  let running = false;
  const now = () => new Date().toISOString();
  const wait = ms => new Promise(r => setTimeout(r, ms));
  async function lookup(query) {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=pt-BR&q=' + encodeURIComponent(query);
    const r = await fetchFn(url, { headers: { 'User-Agent': userAgent, 'Accept': 'application/json', ...(referer ? { 'Referer': referer } : {}) }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('Nominatim ' + r.status);
    const j = await r.json();
    return Array.isArray(j) && j[0] ? { lat: Number(j[0].lat), lon: Number(j[0].lon) } : null;
  }
  const save = (key, name, pos, status) => db.prepare('INSERT INTO places(key,name,lat,lon,status,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET name=excluded.name, lat=excluded.lat, lon=excluded.lon, status=excluded.status, updated_at=excluded.updated_at')
    .run(key, name, pos ? pos.lat : null, pos ? pos.lon : null, status, now());
  // Procura, em segundo plano e devagar, os lugares que ainda não têm posição.
  async function fill(max = 100) {
    if (running || !enabled) return 0;
    running = true; let n = 0;
    try {
      const known = new Set(db.prepare('SELECT key FROM places').all().map(r => r.key));
      for (const [key, name] of placesOf(db)) {
        if (known.has(key)) continue;
        if (n++ >= max) break;
        try { const pos = await lookup(searchText(name)); save(key, name, pos, pos ? 'ok' : 'nao_achou'); }
        catch (e) { console.error('mapa:', e.message); break; } // sem internet agora: tenta outra hora
        await wait(1100);
      }
    } finally { running = false; }
    return n;
  }
  // O administrador corrige um lugar que não foi achado (ou caiu no lugar errado), escrevendo melhor o nome.
  async function fix(key, query) {
    const row = db.prepare('SELECT name FROM places WHERE key=?').get(key) || { name: placesOf(db).get(key) };
    if (!row.name) return null;
    const pos = enabled ? await lookup(searchText(query)) : null;
    save(key, row.name, pos, pos ? 'manual' : 'nao_achou');
    return pos;
  }
  function list() {
    const all = placesOf(db), rows = db.prepare('SELECT key,name,lat,lon,status FROM places').all().filter(r => all.has(r.key));
    return { places: rows.map(r => ({ key: r.key, name: all.get(r.key), lat: r.lat, lon: r.lon, status: r.status })), pending: [...all.keys()].filter(k => !rows.some(r => r.key === k)).length, enabled };
  }
  return { fill, fix, list, save, isRunning: () => running };
}

module.exports = { create, placeKey, searchText };
