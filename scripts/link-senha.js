#!/usr/bin/env node
// Cria um link de senha nova para uma conta, direto no servidor.
// Serve para quando ninguém consegue entrar (por exemplo, o próprio administrador
// esqueceu a senha e o site não tem envio de e-mail configurado).
//
// No servidor:
//   cd ~/arvore && docker compose exec arvore node scripts/link-senha.js email@exemplo.com
// Para a conta de um livro por código (ex.: K7P2Q):
//   cd ~/arvore && docker compose exec arvore node scripts/link-senha.js email@exemplo.com K7P2Q
//
// O link vale 1 hora e só funciona uma vez.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { openDb } = require('../src/db');

const email = String(process.argv[2] || '').trim().toLowerCase();
const code = String(process.argv[3] || '').trim().toUpperCase();
if (!email) { console.error('Uso: node scripts/link-senha.js email@exemplo.com [CODIGO_DO_LIVRO]'); process.exit(1); }
if (code && !/^[A-Z0-9]{5}$/.test(code)) { console.error('O código do livro tem 5 letras e números (ex.: K7P2Q).'); process.exit(1); }

const dataRoot = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const dir = code ? path.join(dataRoot, 'livros-codigo', code) : dataRoot;
const file = path.join(dir, 'arvore.db');
if (!fs.existsSync(file)) { console.error('Não achei o banco de dados em ' + file); process.exit(1); }

const db = openDb(file);
const u = db.prepare('SELECT id,name,active FROM users WHERE email=?').get(email);
if (!u) { console.error('Nenhuma conta com o e-mail ' + email + (code ? ' no livro ' + code : '') + '.'); process.exit(1); }
if (!u.active) console.error('Aviso: esta conta está bloqueada. O link troca a senha, mas a pessoa só entra depois de desbloqueada.');

const token = crypto.randomBytes(24).toString('hex');
db.prepare('DELETE FROM resets WHERE user_id=?').run(u.id);
db.prepare('INSERT INTO resets(token,user_id,expires) VALUES(?,?,?)').run(token, u.id, Date.now() + 3600e3);
db.prepare('INSERT INTO activity(user_id,action,target,detail,at) VALUES(?,?,?,?,?)')
  .run(null, 'criou link de nova senha (servidor)', 'usuário ' + u.id, null, new Date().toISOString());
db.close();

const site = process.env.DOMAIN ? 'https://' + process.env.DOMAIN : 'http://localhost:' + (process.env.PORT || 3000);
console.log(`Link de senha nova para ${u.name} (vale 1 hora):`);
console.log(`${site}${code ? '/' + code : ''}/senha/${token}`);
