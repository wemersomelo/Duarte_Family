'use strict';
// Nomes parecidos pelo som (public/som.js): quem fala no microfone do teclado ou escreve
// de outro jeito ainda acha a pessoa. "Vilza" acha "Maria Wilsa"; "Maria" não acha "José".
const assert = require('assert');
const { parecido } = require('../public/som.js');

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
console.log('OK: busca pelo som (Vilza = Wilsa, Luiz = Luis, Helena = Elena...) sem confundir nomes diferentes');
