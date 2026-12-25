'use strict';
// Nomes parecidos pelo som (public/som.js): quem fala no microfone do teclado ou escreve
// de outro jeito ainda acha a pessoa. "Vilza" acha "Maria Wilsa"; "Maria" não acha "José".
const assert = require('assert');
const { parecido, ordenar, perto } = require('../public/som.js');

const iguais = [
  ['Vilza', 'Maria Wilsa'], ['maria vilza', 'Maria Wilsa'], ['Wilian', 'William'], ['Helena', 'Elena'],
  ['Jessi', 'Gessy'], ['Conceição', 'Conseicao'], ['Tereza', 'Theresa'], ['Matos', 'Mattos'],
  ['Luiz', 'Luis'], ['Vaudir', 'Valdir'], ['Kátia', 'Catia'], ['Jorgi', 'Jorge'], ['Rafael', 'Raphael'],
  ['Isabel', 'Izabel'], ['Iara', 'Yara'], ['Luciana', 'Lussiana'], ['Sueli', 'Suely'], ['Cristina', 'Christina'],
];
for (const [a, b] of iguais) assert.equal(parecido(a, b), 0, `"${a}" soa como "${b}"`);
// Diferença pequena de escrita também vale (nome comprido aceita até duas letras).
assert.ok(parecido('Wanderlei', 'Vanderley') < Infinity);
assert.ok(parecido('Aparecda', 'Aparecida') < Infinity, 'uma letra faltando');
// Começo do nome enquanto digita.
assert.ok(parecido('Wil', 'Vilma') < Infinity);
// Não confunde pessoas diferentes.
for (const [a, b] of [['Maria', 'José Silva'], ['Maria Vilza', 'Maria Teste'], ['Ana', 'Ivone'], ['Paulo', 'Pedro'], ['Vilma', 'Wilsa'], ['de', 'Maria de Souza']])
  assert.equal(parecido(a, b), Infinity, `"${a}" não é "${b}"`);
// Ordem da busca: o mais parecido primeiro, não em ordem alfabética.
const gente = [
  { name: 'Ana Maria Duarte' }, { name: 'Maria Aparecida Melo', resto: 'Ubá' }, { name: 'Maria Wilsa Duarte' },
  { name: 'Maria' }, { name: 'José Silva', resto: 'Conversa com Maria Wilsa em 1990' }, { name: 'Wilson Melo' },
  { name: 'Mariana Souza' }, { name: 'Antônio Ubaldo', nick: 'Tonho' }, { name: 'Luiz Melo' }, { name: 'Luisa Melo' },
];
const nomes = t => ordenar(t, gente).map(x => x.p.name);
assert.deepEqual(nomes('Maria Wilsa'), ['Maria Wilsa Duarte', 'José Silva'], 'nome certo primeiro; anotação por último');
assert.deepEqual(nomes('Maria Vilza'), ['Maria Wilsa Duarte'], 'soa igual');
assert.deepEqual(nomes('maria').slice(0, 4), ['Maria', 'Maria Aparecida Melo', 'Maria Wilsa Duarte', 'Ana Maria Duarte'], 'Maria sozinha, depois quem começa com Maria, depois quem tem Maria no meio: ' + nomes('maria'));
assert.equal(nomes('maria')[4], 'Mariana Souza', 'Mariana (só começa igual) depois de quem tem a palavra Maria');
assert.equal(nomes('Luis Melo')[0], 'Luiz Melo', 'Luis Melo soa como Luiz Melo e vem antes de Luisa: ' + nomes('Luis Melo'));
assert.equal(nomes('tonho')[0], 'Antônio Ubaldo', 'apelido');
// Nome com uma palavra diferente: ainda aparece, depois dos que batem inteiros.
assert.equal(nomes('Maria Wilsa Melo')[0], 'Maria Wilsa Duarte', 'parte do nome: ' + nomes('Maria Wilsa Melo'));
assert.ok(!nomes('Maria Wilsa').includes('Maria Aparecida Melo'), 'só "Maria" não basta quando a pessoa falou dois nomes');
// Vários palpites do microfone: vale o melhor de todos.
assert.equal(ordenar(['maria vil sa', 'Maria Vilza'], gente)[0].p.name, 'Maria Wilsa Duarte');
// Microfone que troca o nome raro por palavra comum ("Wilsa" vira "valsa", "Beyoncé"):
// perto() oferece os nomes do livro mais parecidos com algum palpite.
const pertoN = t => perto(t, gente).map(x => x.p.name);
assert.equal(pertoN(['Beyoncé', 'valsa'])[0], 'Maria Wilsa Duarte', 'valsa: ' + pertoN(['Beyoncé', 'valsa']));
assert.equal(pertoN(['maria valsa'])[0], 'Maria Wilsa Duarte', 'maria valsa: ' + pertoN(['maria valsa']));
assert.equal(pertoN(['vil sa'])[0], 'Maria Wilsa Duarte', 'palavras quebradas');
assert.equal(pertoN(['maria gilson', 'Maria Gilson'])[0], 'Maria Wilsa Duarte', 'maria gilson: ' + pertoN(['maria gilson']));
// Casos reais do Léo (24/12/2026), com descrições entre parênteses que não contam como nome.
const livro = ['Maria Wilsa Alves Duarte', 'Elza (filha da tia Maria)', 'Ilson (filho da tia Maria)', 'Marilza', 'Ana Maria Duarte Melo',
  'Eusita (filha da tia Maria)', 'Maria Aparecida Melo', 'Maria José', 'Deusa Silva', 'Wilson Melo', 'Gilson Souza'].map((name, id) => ({ id, name }));
const doLivro = t => perto(t, livro, 8).map(x => x.p.name);
for (const t of [['Maria deusa'], ['maria gilson'], ['valsa'], ['Beyoncé', 'valsa'], ['Maria Wilsa'], ['maria vil sa']])
  assert.equal(doLivro(t)[0], 'Maria Wilsa Alves Duarte', t + ': ' + doLivro(t));
assert.ok(!doLivro(['Maria deusa']).slice(0, 3).some(n => n.includes('(')), 'quem só tem Maria na descrição não vem na frente');
assert.equal(doLivro(['Gilson'])[0], 'Gilson Souza', 'nome certo continua primeiro');
assert.deepEqual(pertoN(['xuxa']), [], 'nada parecido: lista vazia');
assert.ok(pertoN(['maria']).length <= 5, 'no máximo 5');
console.log('OK: busca pelo som (Vilza = Wilsa, Luiz = Luis, Helena = Elena...) sem confundir nomes diferentes');
