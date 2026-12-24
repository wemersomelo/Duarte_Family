'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      pass_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',   -- admin | member | viewer
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites (
      token TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      label TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL,
      expires INTEGER NOT NULL,
      used_by INTEGER,
      used_at TEXT
    );
    CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      nick TEXT DEFAULT '',
      sex TEXT DEFAULT '',
      birth TEXT DEFAULT '',
      birth_place TEXT DEFAULT '',
      death TEXT DEFAULT '',
      death_place TEXT DEFAULT '',
      father_id TEXT DEFAULT '',
      mother_id TEXT DEFAULT '',
      spouse_id TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      sources TEXT DEFAULT '',
      created_by INTEGER,                    -- NULL = registro inicial (só o admin altera)
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by INTEGER
    );
    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      child_id TEXT NOT NULL,
      parent_id TEXT NOT NULL,
      role TEXT NOT NULL,                    -- father | mother
      created_by INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      person_id TEXT NOT NULL,
      text TEXT NOT NULL,
      created_by INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      person_id TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      caption TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      person_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS access_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      relation TEXT,
      message TEXT,
      ip TEXT,
      status TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected | joined
      created_at TEXT NOT NULL,
      decided_by INTEGER,
      decided_at TEXT,
      invite_token TEXT
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, person_id TEXT, text TEXT NOT NULL,
      by_user INTEGER, created_at TEXT NOT NULL, read_at TEXT
    );
    CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, read_at);
    CREATE TABLE IF NOT EXISTS book_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL, family TEXT, place TEXT,
      message TEXT, ip TEXT, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, done_at TEXT
    );
    CREATE TABLE IF NOT EXISTS books (
      code TEXT PRIMARY KEY, family TEXT, place TEXT, email TEXT, request_id INTEGER, setup_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_codes (
      email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, target TEXT NOT NULL, person_id TEXT, reason TEXT NOT NULL,
      by_user INTEGER, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, closed_at TEXT, closed_by INTEGER
    );
    CREATE TABLE IF NOT EXISTS removed_users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT, removed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resets (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      action TEXT NOT NULL,
      target TEXT,
      detail TEXT,
      at TEXT NOT NULL
    );
    -- Relatos de entrevista importados (pasta com ficha.md, relato.md, lote.csv, material/)
    CREATE TABLE IF NOT EXISTS relatos (
      id TEXT PRIMARY KEY,
      fonte TEXT, data TEXT, ficha TEXT, relato TEXT,
      imported_at TEXT, imported_by INTEGER, applied INTEGER DEFAULT 0, skipped INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS relato_rows (
      relato_id TEXT NOT NULL, row_key TEXT NOT NULL, status TEXT NOT NULL, at TEXT,
      PRIMARY KEY (relato_id, row_key)
    );
    CREATE TABLE IF NOT EXISTS relato_people (
      relato_id TEXT NOT NULL, person_id TEXT NOT NULL, PRIMARY KEY (relato_id, person_id)
    );
    CREATE TABLE IF NOT EXISTS relato_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT, relato_id TEXT NOT NULL, name TEXT NOT NULL,
      stored TEXT NOT NULL, mime TEXT, size INTEGER, created_at TEXT
    );
    -- Nomes alternativos confirmados pelo administrador ("Donaldo" = pessoa X)
    CREATE TABLE IF NOT EXISTS person_aliases (
      alias TEXT PRIMARY KEY, person_id TEXT NOT NULL, created_at TEXT
    );
    -- Alertas pulados e possíveis duplicados ainda abertos
    CREATE TABLE IF NOT EXISTS pending (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, relato_id TEXT, title TEXT, data TEXT,
      status TEXT NOT NULL DEFAULT 'open', created_at TEXT
    );
    -- Pares que o administrador disse que NÃO são a mesma pessoa
    CREATE TABLE IF NOT EXISTS not_duplicates (
      a TEXT NOT NULL, b TEXT NOT NULL, PRIMARY KEY (a, b)
    );
    -- Ligações entre livros de famílias diferentes (pessoa em comum). Só existe de verdade no
    -- livro principal (o hub); nos outros livros a tabela fica criada mas vazia.
    -- from_book/to_book: '' = livro principal. status: pending | confirmed | rejected.
    CREATE TABLE IF NOT EXISTS cross_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_book TEXT NOT NULL,
      from_person TEXT NOT NULL,
      to_book TEXT NOT NULL,
      to_person TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      data TEXT,
      created_at TEXT NOT NULL,
      decided_at TEXT
    );
    -- Conversas gravadas falando (áudio), para quem não lê nem escreve. Ficam para o administrador.
    CREATE TABLE IF NOT EXISTS audios (
      id INTEGER PRIMARY KEY AUTOINCREMENT, stored TEXT NOT NULL, mime TEXT, size INTEGER, seconds INTEGER DEFAULT 0,
      person_id TEXT DEFAULT '', note TEXT DEFAULT '', created_by INTEGER, created_at TEXT, done INTEGER DEFAULT 0, file_id TEXT DEFAULT ''
    );
    -- Pesquisa genealógica: pessoa sem pai ou sem mãe na árvore é uma "ponta aberta" (calculado,
    -- não guardado). Esta tabela só guarda o status quando o administrador toca em algo; sem
    -- linha, a ponta está "aberta" por padrão.
    CREATE TABLE IF NOT EXISTS research_leads (
      person_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'aberta',   -- aberta | em_andamento | arquivada
      note TEXT DEFAULT '',
      updated_by INTEGER, updated_at TEXT NOT NULL
    );
    -- Para cada ponta aberta, o que já foi verificado em cada fonte externa (FamilySearch,
    -- Hemeroteca, Matricula Online, Museu da Imigração, Arquivo Distrital...).
    CREATE TABLE IF NOT EXISTS research_checks (
      person_id TEXT NOT NULL,
      source TEXT NOT NULL,                    -- chave fixa, ver src/pesquisa.js
      status TEXT NOT NULL DEFAULT 'pendente',  -- pendente | buscando | encontrado | sem_resultado
      note TEXT DEFAULT '',
      url TEXT DEFAULT '',
      district TEXT DEFAULT '',                -- só para digitarq: distrito escolhido
      updated_by INTEGER, updated_at TEXT NOT NULL,
      PRIMARY KEY (person_id, source)
    );
    CREATE INDEX IF NOT EXISTS relato_people_person ON relato_people(person_id);
    CREATE INDEX IF NOT EXISTS notes_person ON notes(person_id);
    CREATE INDEX IF NOT EXISTS files_person ON files(person_id);
    CREATE INDEX IF NOT EXISTS media_person ON media_links(person_id);
  `);
  // Migrações para bancos criados por versões anteriores.
  const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
  if (!cols('notes').includes('kind')) db.exec(`ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'info'`);
  if (!cols('invites').includes('email')) db.exec(`ALTER TABLE invites ADD COLUMN email TEXT`);
  for (const c of ['color', 'origin']) if (!cols('people').includes(c)) db.exec(`ALTER TABLE people ADD COLUMN ${c} TEXT DEFAULT ''`);
  if (!cols('people').includes('given')) db.exec(`ALTER TABLE people ADD COLUMN given TEXT DEFAULT ''`);
  for (const c of ['marriage', 'marriage_place', 'descendants']) if (!cols('people').includes(c)) db.exec(`ALTER TABLE people ADD COLUMN ${c} TEXT DEFAULT ''`);
  if (!cols('invites').includes('person_id')) db.exec(`ALTER TABLE invites ADD COLUMN person_id TEXT NOT NULL DEFAULT ''`);
  if (!cols('access_requests').includes('claim')) db.exec(`ALTER TABLE access_requests ADD COLUMN claim TEXT`);
  if (!cols('users').includes('person_id')) db.exec(`ALTER TABLE users ADD COLUMN person_id TEXT NOT NULL DEFAULT ''`);
  // relato_people.hidden: 0 = aparece, 1 = oculto (só o administrador vê), 2 = apagado (não volta ao reimportar)
  if (!cols('book_requests').includes('book_code')) db.exec(`ALTER TABLE book_requests ADD COLUMN book_code TEXT`);
  // notifications.book_req: aviso de pedido de livro, para mostrar o comando pronto do terminal
  if (!cols('notifications').includes('book_req')) db.exec(`ALTER TABLE notifications ADD COLUMN book_req INTEGER`);
  if (!cols('relato_people').includes('hidden')) db.exec(`ALTER TABLE relato_people ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`);
  // files.doc: 1 = documento (certidão, identidade...), visível só para a família próxima da pessoa, quem enviou e o administrador.
  // Na primeira vez, por segurança, tudo o que já existe vira documento, menos as fotos de perfil.
  if (!cols('files').includes('doc')) {
    db.exec(`ALTER TABLE files ADD COLUMN doc INTEGER NOT NULL DEFAULT 1`);
    if (cols('people').includes('photo_file_id')) db.exec(`UPDATE files SET doc=0 WHERE id IN (SELECT photo_file_id FROM people WHERE photo_file_id<>'')`);
  }
  // users.person_ok: 1 = a ligação conta-ficha foi confirmada (pelo convite ou pelo administrador). Só aí a pessoa
  // passa a administrar a própria ficha e quem a cadastrou perde o direito de alterá-la.
  if (!cols('users').includes('person_ok')) db.exec(`ALTER TABLE users ADD COLUMN person_ok INTEGER NOT NULL DEFAULT 0`);
  // users.email_updates: 1 = quer receber por e-mail os avisos da família (perguntado ao criar a conta)
  // files.profile: 1 = foto de perfil enviada pela bolinha; não aparece em "Fotos e documentos"
  if (!cols('files').includes('profile')) {
    db.exec(`ALTER TABLE files ADD COLUMN profile INTEGER NOT NULL DEFAULT 0`);
    if (cols('people').includes('photo_file_id')) db.exec(`UPDATE files SET profile=1 WHERE caption='Foto de perfil' AND id IN (SELECT photo_file_id FROM people WHERE photo_file_id<>'')`);
  }
  // aceite dos termos de uso (versão e data)
  for (const c of ['terms_version', 'terms_at']) if (!cols('users').includes(c)) db.exec(`ALTER TABLE users ADD COLUMN ${c} TEXT`);
  if (!cols('book_requests').includes('relatives')) db.exec(`ALTER TABLE book_requests ADD COLUMN relatives TEXT`);
  if (!cols('book_requests').includes('terms_version')) db.exec(`ALTER TABLE book_requests ADD COLUMN terms_version TEXT`);
  // people.private: 1 = a pessoa (viva) pediu para ocultar os seus dados dos outros membros (direito de oposição)
  if (!cols('people').includes('private')) db.exec(`ALTER TABLE people ADD COLUMN private INTEGER NOT NULL DEFAULT 0`);
  // people.minor_ok: alguém declarou ter autorização dos responsáveis para registrar este menor de idade
  if (!cols('people').includes('minor_ok')) db.exec(`ALTER TABLE people ADD COLUMN minor_ok INTEGER NOT NULL DEFAULT 0`);
  if (!cols('notifications').includes('mailed_at')) db.exec(`ALTER TABLE notifications ADD COLUMN mailed_at TEXT`);
  // users.cookies_ga: resposta ao aviso de cookies ('sim'/'nao'), para a pessoa responder uma vez só em qualquer navegador onde entrou
  if (!cols('users').includes('cookies_ga')) db.exec(`ALTER TABLE users ADD COLUMN cookies_ga TEXT NOT NULL DEFAULT ''`);
  if (!cols('users').includes('email_updates')) db.exec(`ALTER TABLE users ADD COLUMN email_updates INTEGER NOT NULL DEFAULT 1`);
  if (!cols('people').includes('photo_file_id')) db.exec(`ALTER TABLE people ADD COLUMN photo_file_id TEXT DEFAULT ''`);
  // people.photo_public: a própria pessoa (ou quem cuida da ficha) liberou a foto de perfil para
  // aparecer em outro livro, se um dia descobrirem parentesco. people.ascend_public: liberou que
  // os descendentes dela, no outro livro, vejam a subida de pais e avós. As duas começam fechadas.
  for (const c of ['photo_public', 'ascend_public']) if (!cols('people').includes(c)) db.exec(`ALTER TABLE people ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  // cross_links.from_level/to_level: até onde cada livro abre a própria família para o outro.
  // 0 = só a pessoa em comum; 1 = nomes dos parentes próximos; 2 = também datas e lugares dos falecidos.
  // Vale sempre o menor dos dois. Ligações de antes começam em 0: cada administrador abre o seu lado.
  for (const c of ['from_level', 'to_level']) if (!cols('cross_links').includes(c)) db.exec(`ALTER TABLE cross_links ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  // cross_links.from_ficha/to_ficha: 1 = este lado soma à ficha da pessoa em comum, se ela já faleceu, as histórias,
  // lembranças, informações e fotos (documentos nunca). Só vale quando os dois lados ligam.
  // cross_links.base_id: parente repetido nos dois livros, confirmado a partir de outra ligação. Segue as escolhas dela.
  if (!cols('cross_links').includes('base_id')) db.exec('ALTER TABLE cross_links ADD COLUMN base_id INTEGER');
  for (const c of ['from_ficha', 'to_ficha']) if (!cols('cross_links').includes(c)) db.exec(`ALTER TABLE cross_links ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  // cross_links.from_auto/to_auto: 1 = este lado aceitou juntar tudo com uma autorização só: nomes, datas, histórias e
  // também os parentes repetidos já falecidos, sem confirmar um por um. Só vale com os dois lados. Ligações de antes: 0.
  for (const c of ['from_auto', 'to_auto']) if (!cols('cross_links').includes(c)) db.exec(`ALTER TABLE cross_links ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  // cross_links.from_linha/to_linha: sem uso desde 22/12/2026. A linhagem inteira passa junto com os nomes (pedido do Leo).
  for (const c of ['from_linha', 'to_linha']) if (!cols('cross_links').includes(c)) db.exec(`ALTER TABLE cross_links ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  // users.soma_ficha: a própria pessoa, viva, deixou somar a ficha dela nos livros ligados. Guarda o código da ficha:
  // se a conta passar a ser de outra ficha, o sim não vai junto.
  if (!cols('users').includes('soma_ficha')) db.exec(`ALTER TABLE users ADD COLUMN soma_ficha TEXT NOT NULL DEFAULT ''`);
  // users.soma_foto: o mesmo sim, para a foto de perfil. Fica separado porque quem autorizou antes disse sim só às datas.
  if (!cols('users').includes('soma_foto')) db.exec(`ALTER TABLE users ADD COLUMN soma_foto TEXT NOT NULL DEFAULT ''`);
  // people.nicks: outros apelidos, um por linha ("Gabiru", "Fi de Zé da Venda"). O principal continua em nick.
  if (!cols('people').includes('nicks')) db.exec(`ALTER TABLE people ADD COLUMN nicks TEXT DEFAULT ''`);
  // people.relation: como era a relação com quem está em spouse_id ('' = casados, 'amigados', 'companheiros',
  // 'filhos' = só tiveram filhos juntos) ou 'solteiro'. Quem teve mais de uma família: cada outro cônjuge aponta para a pessoa
  // e guarda na própria ficha o tipo, a data e o lugar daquela união.
  if (!cols('people').includes('relation')) db.exec(`ALTER TABLE people ADD COLUMN relation TEXT DEFAULT ''`);
  db.exec(`
    -- Versões da família: quando os parentes contam diferente ("segundo tia Dilma, nasceu em Catuji;
    -- segundo Sebastião, em Itaipé"), cada versão fica guardada com quem contou. Nada é descartado.
    CREATE TABLE IF NOT EXISTS versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, person_id TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL,
      teller TEXT DEFAULT '', created_by INTEGER, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS versions_person ON versions(person_id);
    -- "Quem é esse na foto?": respostas da família para uma foto sem nome (files.person_id = '').
    CREATE TABLE IF NOT EXISTS photo_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, file_id TEXT NOT NULL, text TEXT NOT NULL, person_id TEXT DEFAULT '',
      created_by INTEGER, created_at TEXT NOT NULL
    );
    -- Cozinha e ditados: receitas, ditados e músicas, cada um ligado a quem ensinou.
    CREATE TABLE IF NOT EXISTS cozinha (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL, text TEXT DEFAULT '',
      person_id TEXT DEFAULT '', photo TEXT DEFAULT '', photo_mime TEXT DEFAULT '',
      created_by INTEGER, created_at TEXT NOT NULL, updated_at TEXT
    );
    -- Mapa: posição de cada lugar (cidade) citado nas fichas. status: ok | nao_achou | manual
    CREATE TABLE IF NOT EXISTS places (
      key TEXT PRIMARY KEY, name TEXT NOT NULL, lat REAL, lon REAL, status TEXT NOT NULL, updated_at TEXT
    );
    -- Livro impresso: cada QR toca um áudio guardado numa ficha, por um endereço com código secreto.
    CREATE TABLE IF NOT EXISTS listen_tokens (
      token TEXT PRIMARY KEY, file_id TEXT NOT NULL UNIQUE, created_by INTEGER, created_at TEXT NOT NULL
    );
  `);
  // Blog de dicas (só no site principal, aberto para todos). Por enquanto só o administrador escreve.
  db.exec(`
    -- status: rascunho | publicado | apagado (some do site, mas fica guardado)
    CREATE TABLE IF NOT EXISTS blog_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, summary TEXT DEFAULT '',
      body TEXT DEFAULT '', cover TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'rascunho',
      author_id INTEGER, author_name TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT, published_at TEXT
    );
    CREATE INDEX IF NOT EXISTS blog_posts_status ON blog_posts(status, published_at);
    -- Comentários do blog: aparecem na hora (status aprovado); vão para pendente (escondido até o administrador ler) quando
    -- têm palavra suspeita de preconceito ou recebem 3 denúncias; apagado só esconde. parent_id: resposta a outro comentário.
    CREATE TABLE IF NOT EXISTS blog_comentarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL, nome TEXT NOT NULL, texto TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendente', created_at TEXT NOT NULL
    );
    -- Sobre o autor (fim de cada texto do blog): o que o próprio autor escreveu e conferiu. Público.
    CREATE TABLE IF NOT EXISTS blog_autores (
      user_id INTEGER PRIMARY KEY, nome TEXT DEFAULT '', sobre TEXT DEFAULT '', foto TEXT DEFAULT '', mostrar INTEGER NOT NULL DEFAULT 0, updated_at TEXT
    );
    -- Fotos do blog: públicas (aparecem para todos). Arquivos em uploads/blog.
    CREATE TABLE IF NOT EXISTS blog_images (
      id TEXT PRIMARY KEY, file TEXT NOT NULL, mini TEXT DEFAULT '', mime TEXT NOT NULL, created_by INTEGER, created_at TEXT NOT NULL
    );
  `);
  // Capa sugerida em palavras (linha "capa:" do .md), enquanto não há foto de capa.
  // Enquadramento da capa: "x y" em porcentagem (o ponto da foto que o corte guarda). Vazio: o meio.
  if (!cols('blog_posts').includes('cover_focus')) db.exec(`ALTER TABLE blog_posts ADD COLUMN cover_focus TEXT DEFAULT ''`);
  if (!cols('blog_comentarios').includes('leitor_id')) db.exec(`ALTER TABLE blog_comentarios ADD COLUMN leitor_id INTEGER`);
  // Quem comenta no blog: só quem tem conta num livro (o principal ou um livro por código; escolha do Leo, para
  // incentivar a começar o livro). Entra no blog com o e-mail da conta e um código. O e-mail só o administrador vê.
  // livro: código do livro da conta ('' = principal). bloqueado=1: não comenta mais com esse e-mail.
  db.exec(`CREATE TABLE IF NOT EXISTS blog_leitores (
      id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, nome TEXT NOT NULL, user_id INTEGER,
      bloqueado INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_at TEXT);
    CREATE TABLE IF NOT EXISTS blog_sessoes (token TEXT PRIMARY KEY, leitor_id INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS blog_codigos (email TEXT PRIMARY KEY, nome TEXT NOT NULL, code_hash TEXT NOT NULL, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);`);
  // Endereços antigos de textos publicados do blog (levam para o novo endereço).
  db.exec(`CREATE TABLE IF NOT EXISTS blog_slugs_antigos (slug TEXT PRIMARY KEY, post_id INTEGER NOT NULL)`);
  if (!cols('blog_leitores').includes('livro')) db.exec(`ALTER TABLE blog_leitores ADD COLUMN livro TEXT DEFAULT ''`);
  if (!cols('blog_comentarios').includes('parent_id')) db.exec(`ALTER TABLE blog_comentarios ADD COLUMN parent_id INTEGER`);
  if (!cols('blog_comentarios').includes('denuncias')) db.exec(`ALTER TABLE blog_comentarios ADD COLUMN denuncias INTEGER NOT NULL DEFAULT 0`);
  if (!cols('blog_comentarios').includes('motivo')) db.exec(`ALTER TABLE blog_comentarios ADD COLUMN motivo TEXT DEFAULT ''`);
  if (!cols('blog_posts').includes('cover_hint')) db.exec(`ALTER TABLE blog_posts ADD COLUMN cover_hint TEXT DEFAULT ''`);
  // Página do blog organizada pelo que o leitor quer fazer (seção) e um texto de destaque no topo ("Comece por aqui").
  if (!cols('blog_posts').includes('secao')) db.exec(`ALTER TABLE blog_posts ADD COLUMN secao TEXT DEFAULT ''`);
  if (!cols('blog_posts').includes('destaque')) db.exec(`ALTER TABLE blog_posts ADD COLUMN destaque INTEGER DEFAULT 0`);
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  return db;
}

module.exports = { openDb };
