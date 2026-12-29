'use strict';
// Tests de "Verificar con IA" sobre un Word con capturas (M5): extractDocx debe devolver las
// imagenes en orden con marcadores [IMAGEN N], y el prompt debe referenciarlas y pedir contrastar
// leyenda con captura. Correr con: npm test
var test = require('node:test');
var assert = require('node:assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var zlib = require('zlib');
var docx = require('docx');
var proxy = require('../proxy.js');

// PNG solido de 4x4 de un color; se generan 3 distintos para comprobar que el orden de
// las rutas devueltas coincide con el orden del documento (no solo la cantidad).
function solidPng(r, g, b) {
  function chunk(type, data) {
    var len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    var td = Buffer.concat([Buffer.from(type), data]);
    var crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  }
  var ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(4, 4); ihdr[8] = 8; ihdr[9] = 2;
  var row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(4).fill([r, g, b]).flat())]);
  var raw = Buffer.concat(Array(4).fill(row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
var COLORS = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];
var LEYENDAS = ['Paso 1: se muestra el formulario de login', 'Paso 2: el check queda marcado', 'Paso 3: mensaje Exitoso'];

async function buildDocx(file) {
  var children = [];
  LEYENDAS.forEach(function(txt, i) {
    children.push(new docx.Paragraph({ children: [new docx.TextRun(txt)] }));
    children.push(new docx.Paragraph({ children: [new docx.ImageRun({
      type: 'png', data: solidPng.apply(null, COLORS[i]), transformation: { width: 40, height: 40 },
    })] }));
  });
  var doc = new docx.Document({ sections: [{ children: children }] });
  fs.writeFileSync(file, await docx.Packer.toBuffer(doc));
}

test('extractDocx con imageMarkers devuelve las imagenes en orden y los marcadores [IMAGEN 1..3]', async function() {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evtest-'));
  try {
    var f = path.join(dir, 'caso.docx');
    await buildDocx(f);
    var r = await proxy.extractDocx(f, { imageMarkers: true, imgDir: dir });
    assert.strictEqual(r.imagePaths.length, 3);
    // mismo orden que el documento: el color de cada PNG extraido coincide con el insertado
    r.imagePaths.forEach(function(p, i) {
      var png = fs.readFileSync(p);
      assert.ok(png.equals(solidPng.apply(null, COLORS[i])), 'la imagen ' + (i + 1) + ' no es la del documento');
    });
    var pos = [1, 2, 3].map(function(n) { return r.text.indexOf('[IMAGEN ' + n + ']'); });
    assert.ok(pos.every(function(p) { return p >= 0; }), 'faltan marcadores en: ' + r.text);
    assert.ok(pos[0] < pos[1] && pos[1] < pos[2]);
    // cada marcador aparece despues de su leyenda y antes de la siguiente
    LEYENDAS.forEach(function(l, i) {
      var li = r.text.indexOf(l);
      assert.ok(li >= 0 && li < pos[i], 'la leyenda ' + (i + 1) + ' debe preceder a [IMAGEN ' + (i + 1) + ']');
      if (i < 2) assert.ok(pos[i] < r.text.indexOf(LEYENDAS[i + 1]));
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('extractDocx con markerOffset numera a partir del offset (varios Word en un caso)', async function() {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evtest-'));
  try {
    var f = path.join(dir, 'caso.docx');
    await buildDocx(f);
    var r = await proxy.extractDocx(f, { imageMarkers: true, markerOffset: 3, imgDir: dir });
    assert.ok(r.text.indexOf('[IMAGEN 4]') >= 0 && r.text.indexOf('[IMAGEN 6]') >= 0);
    assert.strictEqual(r.text.indexOf('[IMAGEN 1]'), -1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('extractDocx sin opciones NO agrega marcadores (comportamiento de M1/M3/M4)', async function() {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evtest-'));
  try {
    var f = path.join(dir, 'caso.docx');
    await buildDocx(f);
    var r = await proxy.extractDocx(f);
    try {
      assert.strictEqual(r.imagePaths.length, 3);
      assert.ok(r.text.indexOf('[IMAGEN') === -1);
      assert.ok(r.text.indexOf(LEYENDAS[0]) >= 0);
    } finally { if (r.imgDir) fs.rmSync(r.imgDir, { recursive: true, force: true }); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

var CASE = { objetivo: 'Login exitoso', steps: [{ paso: 'Abrir login', resultado: 'Se ve el formulario' }, { paso: 'Marcar check', resultado: 'Check marcado' }] };

test('el prompt con 3 imagenes de Word lista las 3 rutas numeradas y pide contrastar leyenda con captura', function() {
  var images = [1, 2, 3].map(function(n) { return { n: n, path: 'C:\\tmp\\evidence-x\\img_00' + n + '.png' }; });
  var p = proxy.buildEvidenceVerdictPrompt(CASE, [], 'claude', [{ filename: 'caso.docx', text: 'Paso 1 [IMAGEN 1]\nPaso 2 [IMAGEN 2]\nPaso 3 [IMAGEN 3]', images: images }]);
  images.forEach(function(im) { assert.ok(p.indexOf('IMAGEN ' + im.n + ': ' + im.path) >= 0, 'falta la ruta de la imagen ' + im.n); });
  assert.ok(/herramienta de lectura de archivos, en paralelo/.test(p));
  assert.ok(/Contrasta la leyenda de cada paso con la captura/.test(p));
  assert.ok(/NO se puede ver lo que la leyenda afirma/.test(p));
  assert.ok(/numero de IMAGEN y el dato visible/.test(p));
  assert.ok(/Leyendas sin respaldo visual/.test(p));
  // sigue el formato binario y de secciones
  ['---EVIDENCIA_VALIDA---', '---VEREDICTO---', '---PASOS_VERDICTO---', '---OBSERVACIONES---'].forEach(function(t) { assert.ok(p.indexOf(t) >= 0, t); });
  assert.ok(/BINARIO: PASS solo si TODOS/.test(p));
});

test('el prompt sin imagenes de Word no cambia: sin bloque de IMAGEN ni instrucciones de contraste', function() {
  var p = proxy.buildEvidenceVerdictPrompt(CASE, ['C:\\tmp\\a.png'], 'claude', [{ filename: 'n.txt', text: 'nota' }]);
  assert.ok(p.indexOf('C:\\tmp\\a.png') >= 0);
  assert.strictEqual(p.indexOf('IMAGEN 1'), -1);
  assert.strictEqual(p.indexOf('Leyendas sin respaldo visual'), -1);
  assert.strictEqual(p.indexOf('Contrasta la leyenda'), -1);
});

// Word que SOLO tiene capturas, sin una sola linea de texto, y con las imagenes flotantes
// (ancladas): mammoth las puede perder, pero extractDocx las debe recuperar del paquete.
async function buildImageOnlyDocx(file, floating) {
  var children = COLORS.map(function(c) {
    var opts = { type: 'png', data: solidPng.apply(null, c), transformation: { width: 40, height: 40 } };
    if (floating) opts.floating = { horizontalPosition: { offset: 100000 }, verticalPosition: { offset: 100000 } };
    return new docx.Paragraph({ children: [new docx.ImageRun(opts)] });
  });
  var doc = new docx.Document({ sections: [{ children: children }] });
  fs.writeFileSync(file, await docx.Packer.toBuffer(doc));
}
[false, true].forEach(function(floating) {
  test('Word solo con imagenes (' + (floating ? 'flotantes' : 'en linea') + '): extractDocx devuelve las 3 y sus marcadores', async function() {
    var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evtest-'));
    try {
      var f = path.join(dir, 'solo-imagenes.docx');
      await buildImageOnlyDocx(f, floating);
      var r = await proxy.extractDocx(f, { imageMarkers: true, imgDir: dir });
      assert.strictEqual(r.imagePaths.length, 3);
      [1, 2, 3].forEach(function(n) { assert.ok(r.text.indexOf('[IMAGEN ' + n + ']') >= 0, 'falta [IMAGEN ' + n + ']'); });
      COLORS.forEach(function(c, i) {
        assert.ok(fs.readFileSync(r.imagePaths[i]).equals(solidPng.apply(null, c)), 'imagen ' + (i + 1) + ' distinta o fuera de orden');
      });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

// ── Orden y marcadores junto a su leyenda ─────────────────────────────────────
var JSZip = require('jszip');
// Caso real de un Word de evidencias: mammoth no ve las imagenes (aqui, dentro de un bloque
// alternativo mc:Choice) y extractDocx tiene que rehacer el contenido en el orden del documento.
async function buildCaptionedDocx(file, hideFromMammoth) {
  var children = [];
  LEYENDAS.forEach(function(txt, i) {
    children.push(new docx.Paragraph({ children: [new docx.TextRun('Paso ' + (i + 1) + '. ' + txt)] }));
    children.push(new docx.Paragraph({ children: [new docx.ImageRun({ type: 'png', data: solidPng.apply(null, COLORS[i]), transformation: { width: 40, height: 40 } })] }));
    children.push(new docx.Paragraph({ children: [new docx.TextRun('Imagen ' + (i + 1) + ' de 3. Leyenda de la captura ' + (i + 1))] }));
  });
  var buf = await docx.Packer.toBuffer(new docx.Document({ sections: [{ children: children }] }));
  if (hideFromMammoth) {
    var zip = await JSZip.loadAsync(buf);
    var xml = await zip.file('word/document.xml').async('string');
    // la libreria docx ya declara el espacio de nombres mc en la raiz
    xml = xml.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/g, function(d) { return '<mc:AlternateContent><mc:Choice Requires="wps">' + d + '</mc:Choice></mc:AlternateContent>'; });
    zip.file('word/document.xml', xml);
    buf = await zip.generateAsync({ type: 'nodebuffer' });
  }
  fs.writeFileSync(file, buf);
}
test('Word con imagenes que mammoth no ve: cada [IMAGEN N] queda junto a su paso y su leyenda, en orden', async function() {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evtest-'));
  try {
    var f = path.join(dir, 'caso.docx');
    await buildCaptionedDocx(f, true);
    var r = await proxy.extractDocx(f, { imageMarkers: true, imgDir: dir });
    assert.strictEqual(r.imagePaths.length, 3);
    var lines = r.text.split('\n');
    [1, 2, 3].forEach(function(n) {
      var at = lines.indexOf('[IMAGEN ' + n + ']');
      assert.ok(at > 0, 'falta [IMAGEN ' + n + '] en: ' + r.text);
      assert.ok(lines[at - 1].indexOf('Paso ' + n + '.') === 0, 'el marcador ' + n + ' debe ir despues de su paso: ' + lines[at - 1]);
      assert.ok(lines[at + 1].indexOf('Imagen ' + n + ' de 3') === 0, 'la leyenda ' + n + ' debe ir justo despues: ' + lines[at + 1]);
      assert.ok(fs.readFileSync(r.imagePaths[n - 1]).equals(solidPng.apply(null, COLORS[n - 1])), 'imagen ' + n + ' fuera de orden');
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('Word normal (mammoth ve las imagenes): no cambia nada, sin imagenes duplicadas', async function() {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evtest-'));
  try {
    var f = path.join(dir, 'caso.docx');
    await buildCaptionedDocx(f, false);
    var r = await proxy.extractDocx(f, { imageMarkers: true, imgDir: dir });
    assert.strictEqual(r.imagePaths.length, 3);
    assert.strictEqual(fs.readdirSync(dir).filter(function(n) { return /^img_/.test(n); }).length, 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('docxOrderedContent: tablas por fila y sin marcadores cuando no se piden', async function() {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evtest-'));
  try {
    var f = path.join(dir, 'tabla.docx');
    function cells(a) { return new docx.TableRow({ children: a.map(function(t) { return new docx.TableCell({ children: [new docx.Paragraph(t)] }); }) }); }
    var doc = new docx.Document({ sections: [{ children: [new docx.Paragraph('Titulo'), new docx.Table({ rows: [cells(['Paso', 'Esperado']), cells(['1', 'Se muestra la pantalla'])] })] }] });
    fs.writeFileSync(f, await docx.Packer.toBuffer(doc));
    var r = await proxy.docxOrderedContent(f, { imgDir: dir, markers: false });
    assert.strictEqual(r.text, 'Titulo\nPaso | Esperado\n1 | Se muestra la pantalla');
    assert.strictEqual(r.imagePaths.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('buildEvidenceLabelPrompt lista las capturas numeradas, pide solo etiquetar (sin veredicto) y JSON', function() {
  var p = proxy.buildEvidenceLabelPrompt(
    { objetivo: 'Validar el login', steps: [{ paso: 'Abrir login', resultado: 'Se ve el formulario' }, { paso: 'Marcar el check', resultado: 'Queda marcado' }] },
    [{ n: 1, path: '/tmp/a.png' }, { n: 2, path: '/tmp/b.png' }],
    [{ filename: 'caso.docx', text: 'Paso 1 [IMAGEN 1] Paso 2 [IMAGEN 2]' }]
  );
  assert.ok(p.indexOf('IMAGEN 1: /tmp/a.png') >= 0 && p.indexOf('IMAGEN 2: /tmp/b.png') >= 0);
  assert.ok(p.indexOf('1. Abrir login -- Resultado esperado: Se ve el formulario') >= 0);
  assert.ok(p.indexOf('NO des veredicto') >= 0);
  assert.ok(p.indexOf('"imagenes"') >= 0 && p.indexOf('[IMAGEN 1]') >= 0);
  assert.ok(p.indexOf('PASS o FAIL') < 0, 'no debe pedir veredicto');
});

test('buildEvidenceVerdictPrompt con etiquetas numera todas las capturas, incluye el bloque de etiquetas y exige captura de prueba', function() {
  var labeled = {
    images: [{ n: 2, path: '/tmp/b.png' }, { n: 1, path: '/tmp/a.png' }],
    labels: { contexto: 'Flujo de ejemplo', items: [{ n: 2, pasos: [2], rol: 'prueba', leyenda: 'Mensaje' }, { n: 1, pasos: [1], rol: 'preparacion', leyenda: 'Formulario' }] },
  };
  var p = proxy.buildEvidenceVerdictPrompt({ objetivo: 'x', steps: [{ paso: 'a', resultado: 'b' }, { paso: 'c', resultado: 'd' }] }, [], 'claude', [], labeled);
  assert.ok(p.indexOf('ETIQUETAS DE LA EVIDENCIA') >= 0);
  assert.ok(p.indexOf('IMAGEN 1 | pasos: 1 | rol: preparacion | leyenda: Formulario') >= 0);
  assert.ok(p.indexOf('IMAGEN 1: /tmp/a.png') < p.indexOf('IMAGEN 2: /tmp/b.png'), 'las rutas van ordenadas por numero');
  assert.ok(p.indexOf('rol "prueba"') >= 0 && p.indexOf('2.2 Marca FAIL') >= 0);
  // sin etiquetas el prompt no cambia: no aparece el bloque
  var q = proxy.buildEvidenceVerdictPrompt({ objetivo: 'x', steps: [] }, ['/tmp/a.png'], 'claude', []);
  assert.ok(q.indexOf('ETIQUETAS DE LA EVIDENCIA') < 0 && q.indexOf('2.3 Usa las ETIQUETAS') < 0);
});

test('stepsLabelEs: Paso 3 / Pasos 1 y 2 / Pasos 1, 2 y 3 / Evidencia de apoyo', function() {
  assert.strictEqual(proxy.stepsLabelEs([3]), 'Paso 3');
  assert.strictEqual(proxy.stepsLabelEs([1, 2]), 'Pasos 1 y 2');
  assert.strictEqual(proxy.stepsLabelEs([1, 2, 3]), 'Pasos 1, 2 y 3');
  assert.strictEqual(proxy.stepsLabelEs([]), 'Evidencia de apoyo');
});

test('buildLabeledEvidenceDocxBuffer arma el Word con bloques por paso, imagenes en el orden del QA y tabla Esperado vs Obtenido', async function() {
  var JSZip = require('jszip');
  var steps = [{ paso: 'Abrir', resultado: 'Se ve el formulario' }, { paso: 'Marcar', resultado: 'Queda marcado' }, { paso: 'Enviar', resultado: 'Mensaje Exitoso' }];
  var items = [
    { n: 2, pasos: [3], rol: 'prueba', leyenda: 'Leyenda del mensaje', buffer: solidPng(0, 255, 0) },
    { n: 1, pasos: [1, 2], rol: 'prueba', leyenda: 'Leyenda del formulario', buffer: solidPng(255, 0, 0) },
    { n: 3, pasos: [], rol: 'contexto', leyenda: 'Apoyo', buffer: solidPng(0, 0, 255) },
  ];
  var c = { id: 'CP_9', caso: 'Caso de prueba', objetivo: 'Objetivo del caso', steps: steps, contexto: 'Linea de contexto', items: items,
    verdict: 'FAIL', stepVerdicts: [true, true, false], stepReasons: ['Se ve', 'Marcado', 'No hay mensaje'], verdictNote: 'Observacion final' };
  var buf = await proxy.buildLabeledEvidenceDocxBuffer([c], {});
  var zip = await JSZip.loadAsync(buf);
  var xml = await zip.file('word/document.xml').async('string');
  var text = xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  ['CP_9 -- Caso de prueba', 'Linea de contexto', 'Paso 3', 'Pasos 1 y 2', 'Evidencia de apoyo', 'Esperado vs Obtenido', 'No hay mensaje', 'Fallido', 'Observacion final'].forEach(function(s) {
    assert.ok(text.indexOf(s) >= 0, 'falta en el Word: ' + s);
  });
  // se respeta el orden del QA (el paso 3 va antes que los pasos 1 y 2) y la numeracion "Imagen N de M" es por posicion
  assert.ok(text.indexOf('Imagen 1 de 3 -- Leyenda del mensaje') >= 0 && text.indexOf('Imagen 2 de 3 -- Leyenda del formulario') >= 0);
  assert.ok(text.indexOf('Paso 3') < text.indexOf('Pasos 1 y 2'));
  assert.ok(text.indexOf('(contexto)') >= 0);
  // 3 capturas en el cuerpo (el logo del encabezado vive en otro archivo)
  assert.strictEqual((xml.match(/<pic:pic[ >]/g) || []).length, 3);
});

test('buildLabeledEvidenceDocxBuffer con varios casos arma el consolidado con portada', async function() {
  var JSZip = require('jszip');
  var mk = function(id) { return { id: id, caso: 'Caso ' + id, steps: [{ paso: 'a', resultado: 'b' }], items: [{ n: 1, pasos: [1], rol: 'prueba', leyenda: 'x', buffer: solidPng(1, 2, 3) }] }; };
  var buf = await proxy.buildLabeledEvidenceDocxBuffer([mk('CP_1'), mk('CP_2')], { proyecto: 'Proyecto X', fecha: '2026-12-29' });
  var xml = await (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
  var text = xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(text.indexOf('Evidencia por caso -- Proyecto X') >= 0 && text.indexOf('Casos incluidos') >= 0);
  assert.ok(text.indexOf('CP_1 -- Caso CP_1') >= 0 && text.indexOf('CP_2 -- Caso CP_2') >= 0);
  assert.ok(text.indexOf('Sin verificar') >= 0);
});

test('buildEvidenceLabelPrompt pide respetar un Word ya etiquetado y reportar discrepancias', function() {
  var p = proxy.buildEvidenceLabelPrompt({ objetivo: 'x', steps: [{ paso: 'a', resultado: 'b' }] }, [{ n: 1, path: '/tmp/a.png' }], [{ filename: 'c.docx', text: 'Paso 1 [IMAGEN 1]' }]);
  assert.ok(p.indexOf('RESPETALAS') >= 0 && p.indexOf('"origen":"documento"') >= 0 && p.indexOf('"discrepancia"') >= 0);
});

test('shrinkImagesForAI reduce a 1600 px lo grande, no toca lo chico; thumbDataUrl devuelve un JPEG chico', async function() {
  var sharp = require('sharp');
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evshrink-'));
  try {
    var big = path.join(dir, 'grande.png'), small = path.join(dir, 'chica.png');
    await sharp({ create: { width: 3200, height: 1800, channels: 3, background: '#336699' } }).png().toFile(big);
    await sharp({ create: { width: 800, height: 600, channels: 3, background: '#993366' } }).png().toFile(small);
    var smallBefore = fs.readFileSync(small);
    var n = await proxy.shrinkImagesForAI([big, small, path.join(dir, 'x.pdf')]);
    assert.strictEqual(n, 1);
    var m = await sharp(big).metadata();
    assert.strictEqual(Math.max(m.width, m.height), 1600);
    assert.strictEqual(m.width / m.height, 3200 / 1800);
    assert.ok(fs.readFileSync(small).equals(smallBefore));
    var du = await proxy.thumbDataUrl(big);
    assert.ok(/^data:image\/jpeg;base64,/.test(du));
    var tm = await sharp(Buffer.from(du.split(',')[1], 'base64')).metadata();
    assert.ok(Math.max(tm.width, tm.height) <= 480);
    assert.strictEqual(await proxy.thumbDataUrl(path.join(dir, 'x.pdf')), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
