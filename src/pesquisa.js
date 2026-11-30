'use strict';
// Assistente de pesquisa genealógica. Não busca nada sozinho: nenhum destes sites deixa
// robô raspando (o FamilySearch proíbe isso nos termos, por exemplo, e vários pedem
// captcha ou login). O que este módulo faz é achar as pontas abertas da árvore (gente sem
// pai ou sem mãe conhecidos) e montar o link certo, pronto, para cada pessoa em cada fonte.
// O administrador clica, confere e cola o que achou.

function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { given: '', surname: '' };
  return { given: parts[0], surname: parts.slice(1).join(' ') };
}

// Último sobrenome (o que mais se repete nos registros antigos): "Ferraz Bastos" -> "Bastos".
function lastWord(text) {
  const w = String(text || '').trim().split(/\s+/).filter(x => x.length > 2);
  return w.length ? w[w.length - 1] : '';
}

// Primeiro ano plausível (1500-2029) achado no texto livre do campo de data.
function yearOf(text) {
  const m = String(text || '').match(/\b(1[5-9]\d\d|20[0-2]\d)\b/);
  return m ? Number(m[1]) : null;
}

// Distritos de Portugal com arquivo DigitArq conferido (endereço real testado). Lista curta
// de propósito: só o que foi conferido. Fora da lista, manda para o portal central.
const DISTRITOS_PT = [
  { code: 'adavr', label: 'Aveiro' },
  { code: 'adlra', label: 'Leiria' },
  { code: 'adgrd', label: 'Guarda' },
  { code: 'advis', label: 'Viseu' },
  { code: 'advrl', label: 'Vila Real' },
  { code: 'adporto', label: 'Porto' }
];

function digitarqHost(code) {
  const d = DISTRITOS_PT.find(x => x.code === code);
  if (!d) return null;
  return d.code === 'adporto' ? 'pesquisa.adporto.arquivos.pt' : `digitarq.${d.code}.arquivos.pt`;
}

// Cada fonte: como montar o link para a pessoa (auto:true = já é uma busca pronta;
// auto:false = só a porta de entrada, com a dica de como procurar à mão).
const FONTES = [
  {
    key: 'familysearch',
    label: 'FamilySearch',
    descricao: 'Registros de nascimento, casamento e óbito, muitos de livros de paróquia anteriores a 1889. Gratuito, pede conta.',
    dica: 'Se não achar em "Registros", procure em Catálogo, pelo lugar (nome da cidade), para ver se o livro da paróquia dessa cidade já foi fotografado.',
    link(p) {
      const { given, surname } = splitName(p.name);
      const q = new URLSearchParams();
      if (given) q.set('q.givenName', given);
      if (surname) q.set('q.surname', surname);
      if (p.birth_place) q.set('q.birthLikePlace', p.birth_place);
      const y = yearOf(p.birth);
      if (y) { q.set('q.birthLikeDate.from', String(y - 2)); q.set('q.birthLikeDate.to', String(y + 2)); }
      if (p.death_place) q.set('q.deathLikePlace', p.death_place);
      return { url: 'https://www.familysearch.org/search/record/results?' + q.toString(), auto: true };
    }
  },
  {
    key: 'hemeroteca',
    label: 'Hemeroteca Digital Brasileira',
    descricao: 'Jornais antigos digitalizados pela Biblioteca Nacional. Útil para nota de falecimento, casamento ou chegada de navio.',
    dica: 'Não tem busca pronta por pessoa: escolha o estado (ex.: Minas Gerais) e o período, marque os jornais e digite o nome completo no campo de busca.',
    link() { return { url: 'https://memoria.bn.gov.br/hdb/periodico.aspx', auto: false }; }
  },
  {
    key: 'matricula',
    label: 'Matricula Online',
    descricao: 'Livros de paróquia católica digitalizados (Áustria, Alemanha, Eslovênia e outros países de língua alemã).',
    dica: 'Não dá para buscar por nome: ache a paróquia da cidade de nascimento (ou de onde a família emigrou) e procure o nome à mão, pelo índice no começo do livro.',
    link() { return { url: 'https://data.matricula-online.eu/en/', auto: false }; }
  },
  {
    key: 'museu_imigracao',
    label: 'Museu da Imigração (Memorial do Imigrante)',
    descricao: 'Livros de matrícula da Hospedaria de Imigrantes de São Paulo e listas de navio.',
    dica: 'Útil se a família chegou pelo porto de Santos. Na página, entre em "Acervo Digital" e busque pelo nome completo; o sobrenome às vezes está escrito diferente, erro de quem escreveu o livro. O acervo digital deles às vezes sai do ar: tente de novo mais tarde.',
    link() { return { url: 'https://museudaimigracao.org.br/acervo-e-pesquisa/acervo', auto: false }; }
  },
  {
    key: 'digitarq',
    label: 'Arquivo Distrital (Portugal) · pedidos de passaporte',
    descricao: 'Livros de passaporte dos distritos de Portugal: trazem filiação e naturalidade de quem emigrou.',
    dica: 'Escolha o distrito de onde a família saiu. Sem certeza de qual foi? Abra o portal central e procure pelo sobrenome.',
    distritos: DISTRITOS_PT,
    link(p, opts) {
      const host = digitarqHost(opts && opts.district);
      const { surname } = splitName(p.name);
      const termo = encodeURIComponent(surname || p.name || '');
      if (!host) return { url: 'https://digitarq.arquivos.pt/', auto: false };
      return { url: `https://${host}/results?t=${termo}`, auto: true };
    }
  },
  {
    key: 'apm',
    label: 'Arquivo Público Mineiro (busca geral)',
    descricao: 'Documentos de Minas desde o tempo da Colônia: requerimentos, sesmarias, câmaras municipais, Casa dos Contos, jornais e fotos.',
    dica: 'A busca já vai com o sobrenome. Para achar uma pessoa só, troque pelo nome completo no campo de busca. Em cada grupo de resultados, toque em "Exibir todos os resultados".',
    link(p) {
      const { surname } = splitName(p.name);
      const q = new URLSearchParams({ action: 'results', query: lastWord(surname) || p.name || '' });
      return { url: 'https://www.siaapm.cultura.mg.gov.br/modules/brtbusca/?' + q.toString(), auto: true };
    }
  },
  {
    key: 'apm_imigrantes',
    label: 'Arquivo Público Mineiro · Imigrantes',
    descricao: 'Livros de registro de imigrantes que chegaram a Minas (Hospedaria de Imigrantes), com nacionalidade e navio.',
    dica: 'A busca vai com o sobrenome. Se não achar, tente outra grafia (ex.: Souza e Sousa) ou só o primeiro nome.',
    link(p) {
      const { surname } = splitName(p.name);
      const q = new URLSearchParams({ query: lastWord(surname) || p.name || '', andor: 'AND', action: 'results', submit: 'Executar pesquisa' });
      return { url: 'https://www.siaapm.cultura.mg.gov.br/modules/imigrantes/search.php?' + q.toString(), auto: true };
    }
  },
  {
    key: 'arquivo_publico',
    label: 'Arquivo Público / cartório / paróquia (Brasil)',
    descricao: 'Certidão em inteiro teor no cartório da cidade onde casou ou nasceu; antes de 1889, livro da paróquia.',
    dica: 'Peça sempre em inteiro teor: é a cópia de tudo o que está escrito no livro, com o nome dos pais dos dois noivos.',
    link(p) {
      const place = p.birth_place || p.death_place || '';
      const termo = encodeURIComponent(['Arquivo Público', place].filter(Boolean).join(' '));
      return { url: `https://www.google.com/search?q=${termo}`, auto: false };
    }
  }
];
const BY_KEY = Object.fromEntries(FONTES.map(f => [f.key, f]));

// Monta a lista de fontes para uma pessoa, já com o status e a nota guardados (se houver).
function buildChecks(db, person) {
  const rows = db.prepare('SELECT * FROM research_checks WHERE person_id=?').all(person.id);
  const by = Object.fromEntries(rows.map(r => [r.source, r]));
  return FONTES.map(f => {
    const row = by[f.key] || { status: 'pendente', note: '', url: '', district: '' };
    const built = f.link(person, { district: row.district });
    return {
      source: f.key, label: f.label, descricao: f.descricao, dica: f.dica,
      distritos: f.distritos || null, district: row.district || '',
      status: row.status, note: row.note || '',
      url: row.url || built.url, auto: built.auto
    };
  });
}

// Pessoas sem pai ou sem mãe conhecidos (considerando people e a tabela links, como o resto
// do site). Ordena pontas em andamento/abertas antes das arquivadas.
function pontasAbertas(db, effectiveParents) {
  const people = db.prepare('SELECT * FROM people').all();
  const par = effectiveParents();
  const leads = Object.fromEntries(db.prepare('SELECT * FROM research_leads').all().map(l => [l.person_id, l]));
  const checkCounts = {};
  for (const r of db.prepare('SELECT person_id, status, COUNT(*) n FROM research_checks GROUP BY person_id, status').all()) {
    (checkCounts[r.person_id] ||= {})[r.status] = r.n;
  }
  const out = [];
  for (const p of people) {
    const pp = par[p.id] || {};
    const missing = [];
    if (!pp.f) missing.push('pai');
    if (!pp.m) missing.push('mãe');
    if (!missing.length) continue;
    const lead = leads[p.id];
    out.push({
      id: p.id, name: p.name, birth: p.birth, birthPlace: p.birth_place, death: p.death,
      missing, status: lead ? lead.status : 'aberta', note: lead ? lead.note : '',
      checks: checkCounts[p.id] || {}
    });
  }
  out.sort((a, b) => (a.status === 'arquivada') - (b.status === 'arquivada') || a.name.localeCompare(b.name, 'pt'));
  return out;
}

module.exports = { FONTES, BY_KEY, DISTRITOS_PT, splitName, yearOf, buildChecks, pontasAbertas };
