'use strict';
// Modelo paso-imagen de la evidencia (M5): una imagen respalda varios pasos y un paso tiene varias imagenes.
var test = require('node:test');
var assert = require('node:assert');
var M = require('../validators/evidenceModel.js');

var RAW = [
  { n: 1, pasos: [1, 2, 5], rol: 'prueba', leyenda: 'Pantalla inicial' },
  { n: 2, pasos: [4], rol: 'preparacion', leyenda: 'Paso previo' },
  { n: 3, pasos: [4], rol: 'preparacion', leyenda: 'Otro paso previo' },
  { n: 4, pasos: [4, 5], rol: 'prueba', leyenda: 'Resultado final' },
  { n: 5, pasos: [], rol: 'contexto', leyenda: 'Pantalla de apoyo' },
];

test('normalizeItems: limpia pasos fuera de rango, repetidos y roles invalidos', function() {
  var out = M.normalizeItems([
    { n: '2', pasos: [3, 3, 9, 'x', 1], rol: 'otro', leyenda: '  hola ' },
    { n: 2, pasos: [1] },                       // numero repetido: se ignora
    { n: 1, pasos: [], leyenda: 'sin paso' },
    { n: 0, pasos: [1] },                       // numero invalido
  ], 5);
  assert.deepStrictEqual(out.map(function(i) { return i.n; }), [1, 2]);
  assert.deepStrictEqual(out[1].pasos, [1, 3]);
  assert.strictEqual(out[1].rol, 'prueba');     // rol invalido con pasos -> prueba
  assert.strictEqual(out[1].leyenda, 'hola');
  assert.strictEqual(out[0].rol, 'contexto');   // sin pasos -> contexto
});

test('coverage: muchas imagenes por paso, una imagen en varios pasos, pasos sin captura de prueba', function() {
  var items = M.normalizeItems(RAW, 5);
  var c = M.coverage(items, 5);
  assert.deepStrictEqual(c.porPaso[4].preparacion, [2, 3]);
  assert.deepStrictEqual(c.porPaso[4].prueba, [4]);
  assert.deepStrictEqual(c.porPaso[5].prueba, [1, 4]);   // la imagen 1 respalda los pasos 1, 2 y 5
  assert.deepStrictEqual(c.sinCaptura, [3]);              // el paso 3 no tiene captura de prueba
  assert.deepStrictEqual(c.sinPaso, [5]);
});

test('groupByStep: agrupa consecutivas con los mismos pasos, como los bloques del Word', function() {
  var g = M.groupByStep(M.normalizeItems(RAW, 5));
  assert.deepStrictEqual(g.map(function(x) { return x.items.map(function(i) { return i.n; }); }), [[1], [2, 3], [4], [5]]);
  assert.deepStrictEqual(g[1].pasos, [4]);
});

// ── Etiquetado (fase 2): lectura de la respuesta de la IA ──────────────────
test('parseLabels: acepta JSON con ``` alrededor, normaliza pasos y completa las imagenes omitidas', function() {
  var raw = 'Aqui va:\n```json\n{"contexto":" Flujo de login ","imagenes":[{"n":1,"pasos":[1,9],"rol":"prueba","leyenda":"Formulario"},{"n":3,"pasos":2,"rol":"rara","leyenda":"Mensaje"},{"n":7,"pasos":[1]}]}\n```';
  var r = M.parseLabels(raw, 3, 3);
  assert.strictEqual(r.contexto, 'Flujo de login');
  assert.deepStrictEqual(r.items.map(function(i) { return i.n; }), [1, 2, 3]);
  assert.deepStrictEqual(r.items[0].pasos, [1]);          // el paso 9 no existe
  assert.deepStrictEqual(r.omitidas, [2]);                 // la IA no devolvio la 2; la 7 se descarta
  assert.deepStrictEqual(r.items[1], { n: 2, pasos: [], rol: 'contexto', leyenda: '' });
  assert.strictEqual(r.items[2].rol, 'prueba');            // rol invalido con paso -> prueba
});

test('parseLabels: sin JSON legible lanza error', function() {
  assert.throws(function() { M.parseLabels('no se pudo', 2, 2); }, /JSON/);
  assert.throws(function() { M.parseLabels('{malo', 2, 2); }, /JSON/);
});

test('normalizeItems conserva origen "documento" y la discrepancia solo cuando vienen; sin ellos el item queda igual que antes', function() {
  var r = M.normalizeItems([
    { n: 1, pasos: [1], rol: 'prueba', leyenda: 'a', origen: 'documento' },
    { n: 2, pasos: [2], rol: 'prueba', leyenda: 'b', origen: 'ia', discrepancia: ' El documento dice X y se ve Y ' },
    { n: 3, pasos: [], rol: 'contexto', leyenda: 'c' },
  ], 3);
  assert.deepStrictEqual(r[0], { n: 1, pasos: [1], rol: 'prueba', leyenda: 'a', origen: 'documento' });
  assert.deepStrictEqual(r[1], { n: 2, pasos: [2], rol: 'prueba', leyenda: 'b', discrepancia: 'El documento dice X y se ve Y' });
  assert.deepStrictEqual(r[2], { n: 3, pasos: [], rol: 'contexto', leyenda: 'c' });
});
