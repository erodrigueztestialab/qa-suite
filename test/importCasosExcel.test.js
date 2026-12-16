// "Importar desde Excel" en Casos QA añade casos sin tocar los existentes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'qa-suite.html'), 'utf8');
const fuente = html.match(/function mergeImportedCases\([\s\S]*?\r?\n}\r?\n/)[0];
const merge = vm.runInNewContext(fuente + 'mergeImportedCases', { Set });

const caso = (id, titulo, extra) => Object.assign({ id, escenario: 'E', caso: titulo, steps: [{ paso: 'Abrir', resultado: 'Ok' }] }, extra);

test('los nuevos siguen la numeracion y los actuales no cambian', () => {
  const actuales = [caso('CP_1', 'A', { status: 'pass' }), caso('CP_7', 'B', { status: 'blocked' })];
  const copia = JSON.stringify(actuales);
  const res = merge(actuales, [caso('CP_1', 'C'), caso('CP_2', 'D')]);
  assert.strictEqual(res.nuevos.map(c => c.id).join(), 'CP_8,CP_9');
  assert.strictEqual(res.omitidos, 0);
  assert.strictEqual(JSON.stringify(actuales), copia);
});

test('omite los que ya existen aunque cambien espacios o mayusculas', () => {
  const res = merge([caso('CP_1', 'Crear  registro')], [caso('CP_1', 'crear registro'), caso('CP_2', 'Otro')]);
  assert.strictEqual(res.nuevos.length, 1);
  assert.strictEqual(res.nuevos[0].id, 'CP_2');
  assert.strictEqual(res.omitidos, 1);
});
