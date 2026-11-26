'use strict';
// Tests del validador deterministico de los casos de prueba (M4). Correr con: npm test
// Cada problema Q1-Q9 del brief se siembra sobre un set limpio (fixtures/casos-ok.txt),
// sobre el mismo requerimiento, inventario, HU y plan de las fixtures de M1/M3.
var test = require('node:test');
var assert = require('node:assert');
var fs = require('fs');
var path = require('path');
var C = require('../validators/casesValidator.js');

var FIX = path.join(__dirname, 'fixtures');
// Git puede dejar las fixtures en CRLF (Windows); los tests siembran defectos con "\n".
function readFixture(name) { return fs.readFileSync(path.join(FIX, name), 'utf8').replace(/\r\n/g, '\n'); }
var INVENTORY = readFixture('inventario.txt');
var HU = readFixture('hu-ok.txt');
var PLAN = readFixture('plan-ok.txt');
var CASES_OK = readFixture('casos-ok.txt');

function validate(traced, extra) {
  return C.validateCases(Object.assign({ traced: traced, inventory: INVENTORY, analysisTraced: HU, planTraced: PLAN }, extra || {}));
}
function seed(find, replace) {
  assert.ok(CASES_OK.indexOf(find) >= 0, 'la fixture no contiene: ' + find);
  return CASES_OK.split(find).join(replace);
}
function has(res, codigo, id) {
  return res.hallazgos.some(function(h){ return h.codigo === codigo && (!id || h.ids.indexOf(id) >= 0); });
}
function blocking(res) { return res.hallazgos.filter(function(h){ return h.severidad === 'error' || h.severidad === 'advertencia'; }); }

test('set limpio: sin errores ni advertencias y cobertura completa de HU y plan', function(){
  var res = validate(CASES_OK);
  assert.deepStrictEqual(blocking(res), [], JSON.stringify(res.hallazgos, null, 1));
  assert.strictEqual(res.cobertura.hu.cubiertos, res.cobertura.hu.total);
  assert.strictEqual(res.cobertura.plan.cubiertos, res.cobertura.plan.total);
  assert.ok(res.cobertura.plan.total >= 5);
});

test('marcas: src, codigos y cubre; se quitan del texto', function(){
  var cp4 = C.parseCasesTraced(CASES_OK).find(function(c){ return c.id === 'CP_4'; });
  assert.deepStrictEqual(cp4.srcCodes, ['DEP-01']);
  assert.deepStrictEqual(cp4.cubre, ['CA_4', 'ESC_4']);
  assert.strictEqual(cp4.steps.length, 2);
  assert.ok(!/\[\s*(src|cubre)\s*:/i.test(C.stripTraceMarks(CASES_OK)));
});

test('Q1/Q2 caso de un pendiente sin "Condicionado a DEP-01" -> V2', function(){
  var res = validate(seed('Caso: Notificación al Aprobador por el canal móvil de NotiPlus. Condicionado a DEP-01', 'Caso: Notificación al Aprobador por el canal móvil de NotiPlus')
    .replace('cuando DEP-01 esté definida. Condicionado a DEP-01', '').replace('según lo que defina DEP-01', ''));
  assert.ok(has(res, 'V2', 'CP_4'));
});

test('Q3 resultado esperado con alternativas -> V4', function(){
  var res = validate(seed('>> La solicitud se aprueba automáticamente\n### CP_2', '>> La solicitud se aprueba automáticamente o queda en revisión\n### CP_2'));
  assert.ok(has(res, 'V4', 'CP_1'));
  assert.ok(!has(validate(CASES_OK), 'V4'), '"menor o igual" no es una alternativa');
});

test('Q4 exclusion cubierta ejecutando la funcionalidad -> V3', function(){
  var res = validate(seed('Caso: La solicitud aprobada no se envía al sistema contable', 'Caso: Envío de la solicitud aprobada al sistema contable')
    .replace('Verificar que la aprobación de una solicitud no genera ninguna integración con el sistema contable.', 'Verificar la integración con el sistema contable.')
    .replace('>> No se genera ninguna integración con el sistema contable', '>> La solicitud aparece en el sistema contable'));
  assert.ok(has(res, 'V3', 'CP_6'));
});

test('Q5 cobertura incompleta (HU y plan) -> V1', function(){
  var cut = CASES_OK.slice(0, CASES_OK.indexOf('### CP_5'));
  var res = validate(cut);
  assert.ok(has(res, 'V1', 'RN_4'));
  assert.ok(res.hallazgos.some(function(h){ return h.codigo === 'V1' && /alcance del plan/.test(h.mensaje); }));
});

test('Q6 mas fuerte que la fuente -> V7', function(){
  var res = validate(seed('>> Los soportes quedan adjuntos a la solicitud', '>> El sistema exige adjuntar los soportes en tiempo real'));
  assert.ok(res.hallazgos.some(function(h){ return h.codigo === 'V7' && /tiempo real/.test(h.mensaje); }));
});

test('Q7 nombre propio reemplazado por generico -> V5', function(){
  var res = validate(CASES_OK.split('NotiPlus').join('el proveedor externo'));
  assert.ok(has(res, 'V5', 'CP_4'));
  assert.ok(res.hallazgos.some(function(h){ return h.codigo === 'V5' && /NotiPlus/.test(h.mensaje); }));
});

test('Q8 escenario que no existe en la HU -> V6', function(){
  assert.ok(has(validate(seed('Escenario: Máximo de soportes', 'Escenario: Carga de archivos')), 'V6', 'CP_5'));
  assert.ok(!has(validate(CASES_OK), 'V6'), 'el caso de exclusion no necesita escenario de la HU');
});

test('Q9 convenciones, Tipo invalido, cifras inventadas, pasos sin resultado -> V7, V8', function(){
  var res = validate(seed('Tipo: UI', 'Tipo: Negativo').replace('Adjuntar X soportes con X igual al máximo permitido >> Los soportes quedan adjuntos a la solicitud',
    'Adjuntar 7 soportes, por ejemplo los del cliente\n3. Guardar >> Se guarda'));
  var cods = res.hallazgos.map(function(h){ return h.codigo + ':' + h.mensaje; }).join('\n');
  assert.ok(/V7:.*Tipo "Negativo"/.test(cods), cods);
  assert.ok(/V7:.*: 7\./.test(cods), cods);
  assert.ok(/V7:.*minuscula/.test(cods), cods);
  assert.ok(/V7:.*sin coma despues/.test(cods), cods);
  assert.ok(has(res, 'V8', 'CP_5'));
  assert.ok(!has(validate(seed('Tipo: UI', 'Tipo: Func')), 'V7'), '"Func" es valido');
});

test('V9 referencia inexistente y V10 duplicado', function(){
  assert.ok(has(validate(seed('[cubre: RN_4, ESC_5]', '[cubre: RN_4, ESC_5, CA_9]')), 'V9', 'CP_5'));
  assert.ok(has(validate(seed('[src: RN_4]', '[src: RN_4, DEP-07]')), 'V9', 'CP_5'));
  var dup = CASES_OK + '\n' + CASES_OK.slice(CASES_OK.indexOf('### CP_6')).replace('### CP_6', '### CP_7');
  assert.ok(has(validate(dup), 'V10', 'CP_7'));
});

test('mergeRepairedCases: reemplaza solo los devueltos, elimina relleno y renumera', function(){
  var dup = CASES_OK + '\n' + CASES_OK.slice(CASES_OK.indexOf('### CP_1'), CASES_OK.indexOf('### CP_2')).replace('### CP_1', '### CP_7').trim();
  var fixed = '---CASOS_DE_PRUEBA---\n### CP_3 [src: CA_3] [cubre: CA_3, ESC_3]\nRequisito: CA_3\nTipo: Funcional\nComplejidad: Bajo\n' +
    'Escenario: Monto fuera del límite\nCaso: Corregido\nObjetivo: Corregido.\nPasos:\n1. Paso >> Resultado\n### CP_7\nEliminar: SI';
  var m = C.mergeRepairedCases(dup, fixed);
  assert.ok(m.ok);
  var ids = C.caseBlocks(m.traced).map(function(b){ return b.id; });
  assert.deepStrictEqual(ids, ['CP_1', 'CP_2', 'CP_3', 'CP_4', 'CP_5', 'CP_6']);
  assert.ok(/Caso: Corregido/.test(m.traced));
  assert.strictEqual(m.conservados.length, 0);
  assert.ok(!has(validate(m.traced), 'V10'));
});

test('mergeRepairedCases: no elimina el unico caso que cubre un item (caso negativo de la exclusion)', function(){
  var m = C.mergeRepairedCases(CASES_OK, '---CASOS_DE_PRUEBA---\n### CP_6\nEliminar: SI');
  assert.ok(m.ok);
  assert.strictEqual(C.caseBlocks(m.traced).length, 6);
  assert.ok(/no se elimino/.test(m.conservados[0].mensaje) && /RN_5/.test(m.conservados[0].mensaje));
  assert.ok(!has(validate(m.traced), 'V1'));
  assert.strictEqual(C.mergeRepairedCases(CASES_OK, 'texto sin casos').ok, false);
  assert.ok(C.mergeRepairedCases(CASES_OK, '---CASOS_DE_PRUEBA---\nSIN_CAMBIOS').ok);
});

// Casos extra sobre el set limpio: patrones vistos en un set real (validaciones de una
// pantalla repartidas en un caso cada una, auditoria campo por campo sin requisito que la
// pida, caso que repite lo que otro ya cubre).
function caso(id, cubre, escenario, titulo, pasos) {
  return '### ' + id + ' [src: ' + cubre[0] + '] [cubre: ' + cubre.join(', ') + ']\nRequisito: ' + cubre.filter(function(x){ return !/^ESC/.test(x); }).join(', ') +
    '\nTipo: Funcional\nComplejidad: Bajo\nEscenario: ' + escenario + '\nCaso: ' + titulo + '\nObjetivo: Verificar ' + titulo.toLowerCase() + '.\nPasos:\n' +
    pasos.map(function(p, i){ return (i + 1) + '. ' + p; }).join('\n');
}
var PREP = ['Ingresar al Portal de Reembolsos como Solicitante >> Se muestra el formulario de solicitud de reembolso',
  'Abrir una solicitud registrada con soportes adjuntos >> Se muestra el detalle de la solicitud con sus soportes'];

test('V11: casos con la misma preparacion que solo cambian la verificacion final', function(){
  var extra = '\n' + caso('CP_7', ['RN_4'], 'Máximo de soportes', 'Nombre del soporte en el detalle', PREP.concat(['Revisar el nombre del soporte >> Se muestra el nombre del archivo adjunto'])) +
    '\n' + caso('CP_8', ['RN_4'], 'Máximo de soportes', 'Fecha del soporte en el detalle', PREP.concat(['Revisar la fecha del soporte >> Se muestra la fecha de carga del archivo']));
  var res = validate(CASES_OK + extra);
  assert.ok(has(res, 'V11', 'CP_7') && has(res, 'V11', 'CP_8'));
  assert.ok(!has(validate(CASES_OK), 'V11'), 'CP_1 y CP_2 comparten solo el ingreso: son variantes, no hermanos');
});

test('V12: conjunto exacto o campo por campo sin requisito que lo exija', function(){
  var extra = '\n' + caso('CP_7', ['CA_1', 'ESC_1'], 'Monto dentro del límite', 'Auditoría campo por campo de la solicitud aprobada', PREP.concat(['Comparar cada campo con el origen >> Todos los campos coinciden']));
  assert.ok(has(validate(CASES_OK + extra), 'V12', 'CP_7'));
  var hu = HU.replace('RN_4 | El Solicitante puede adjuntar hasta 3 soportes por solicitud.', 'RN_4 | El detalle muestra exactamente los campos nombre, fecha y tamaño de cada soporte.');
  var extra2 = '\n' + caso('CP_7', ['RN_4'], 'Máximo de soportes', 'Conjunto exacto de campos del soporte', PREP.concat(['Revisar los campos del soporte >> Se muestran nombre, fecha y tamaño, ni más ni menos']));
  assert.ok(!has(validate(CASES_OK + extra2, { analysisTraced: hu }), 'V12'), 'si el requisito pide exactitud, el caso va');
});

test('V10: caso que no aporta cobertura (lo que cubre y verifica ya esta en otro del mismo escenario)', function(){
  var extra = '\n' + caso('CP_7', ['CA_1'], 'Monto dentro del límite', 'Aprobación automática (Smoke)', ['Registrar una solicitud con monto N menor o igual al máximo y enviarla >> La solicitud se aprueba automáticamente']);
  var res = validate(CASES_OK + extra);
  assert.ok(has(res, 'V10', 'CP_7') && has(res, 'V10', 'CP_1'));
  var distinto = '\n' + caso('CP_7', ['CA_1'], 'Monto dentro del límite', 'Monto igual al máximo', ['Registrar una solicitud con monto igual al máximo >> La solicitud queda en estado pendiente de revisión']);
  assert.ok(!has(validate(CASES_OK + distinto), 'V10', 'CP_7'), 'verifica algo distinto: no es duplicado');
});

test('V13: el Requisito cita un codigo de pendiente (DEP-XX)', function(){
  var res = validate(seed('Requisito: CA_4', 'Requisito: CA_4, DEP-01'));
  assert.ok(has(res, 'V13', 'CP_4'));
  assert.ok(!has(validate(CASES_OK), 'V13'));
});

test('V14: dos casos con el mismo titulo', function(){
  var res = validate(seed('Caso: Adjuntar el máximo de soportes permitido', 'Caso: Aprobación automática con monto dentro del límite'));
  assert.ok(has(res, 'V14', 'CP_1') && has(res, 'V14', 'CP_5'));
  assert.ok(!has(validate(CASES_OK), 'V14'));
});

test('V15: "Condicionado a" repetido en el titulo y en el Objetivo', function(){
  var res = validate(seed('cuando DEP-01 esté definida.', 'cuando DEP-01 esté definida. Condicionado a DEP-01'));
  assert.ok(has(res, 'V15', 'CP_4'));
  assert.ok(!has(validate(CASES_OK), 'V15'));
});

test('V16: caso cuyos pasos solo revisan un manual o documento', function(){
  var doc = [
    '### CP_1 [src: CA_1] [cubre: CA_1]',
    'Requisito: CA_1',
    'Tipo: Func',
    'Complejidad: Baja',
    'Escenario: x',
    'Caso: Revisar el soporte de mensajes',
    'Objetivo: Verificar los mensajes.',
    'Pasos:',
    '1. Abrir el manual de integración del proveedor >> Se ve la lista de mensajes.',
    '2. Revisar la documentación del servicio >> Se confirma el formato.',
    '',
  ].join('\n');
  assert.ok(has(validate(doc), 'V16', 'CP_1'));
  var mixto = doc.replace('2. Revisar la documentación del servicio', '2. Dar clic en Guardar');
  assert.ok(!has(validate(mixto), 'V16', 'CP_1'), 'con un paso sobre el sistema no aplica');
});

// ── Ajustes M4: condicion ajena, validaciones no definidas, variantes, exclusiones ──
test('CONDICION_AJENA: "Condicionado a DEP-X" que ningun item del [cubre] tiene -> error; el set limpio pasa', function(){
  assert.ok(!has(validate(CASES_OK), 'CONDICION_AJENA'));
  var res = validate(seed('Caso: Adjuntar el máximo de soportes permitido', 'Caso: Adjuntar el máximo de soportes permitido. Condicionado a DEP-07'));
  assert.ok(has(res, 'CONDICION_AJENA', 'CP_5'));
  assert.strictEqual(res.hallazgos.filter(function(h){ return h.codigo === 'CONDICION_AJENA'; })[0].severidad, 'error');
  // La condicion legitima (CP_4 cubre CA_4, condicionado a DEP-01) no se marca.
  assert.ok(!has(res, 'CONDICION_AJENA', 'CP_4'));
});

test('VALIDACION_NO_DEFINIDA: "no permite" sobre un dato sin restriccion -> advertencia; con restriccion -> pasa', function(){
  var sin = seed('2. Adjuntar X soportes con X igual al máximo permitido >> Los soportes quedan adjuntos a la solicitud',
    '2. Ingresar un código postal no numérico en el campo de dirección >> El sistema no permite continuar con el valor');
  assert.ok(has(validate(sin), 'VALIDACION_NO_DEFINIDA', 'CP_5'));
  var con = seed('2. Adjuntar X soportes con X igual al máximo permitido >> Los soportes quedan adjuntos a la solicitud',
    '2. Adjuntar un soporte adicional al máximo de soportes por solicitud >> El sistema no permite adjuntar el soporte adicional');
  assert.ok(!has(validate(con), 'VALIDACION_NO_DEFINIDA'));
  assert.ok(!has(validate(CASES_OK), 'VALIDACION_NO_DEFINIDA'));
});

test('VARIANTE_FUSIONABLE: misma condicion y [cubre] solapado con pasos casi iguales -> advertencia; condiciones distintas -> no', function(){
  var pasosA = ['Abrir el detalle de una solicitud de reembolso en el Portal de Reembolsos >> Se muestra el detalle de la solicitud',
    'Adjuntar un soporte de tipo factura a la solicitud >> El soporte queda adjunto y se muestra su nombre'];
  var pasosB = ['Abrir el detalle de una solicitud de reembolso en el Portal de Reembolsos >> Se muestra el detalle de la solicitud',
    'Adjuntar un soporte de tipo recibo a la solicitud >> El soporte queda adjunto y se muestra su fecha de carga'];
  var a = caso('CP_7', ['RN_4'], 'Soporte tipo factura', 'Adjuntar soporte factura', pasosA);
  var b = caso('CP_8', ['RN_4'], 'Soporte tipo recibo', 'Adjuntar soporte recibo', pasosB);
  assert.ok(has(validate([CASES_OK, a, b].join('\n')), 'VARIANTE_FUSIONABLE', 'CP_8'));
  var bCond = b.replace('Caso: Adjuntar soporte recibo', 'Caso: Adjuntar soporte recibo. Condicionado a DEP-01');
  assert.ok(!has(validate([CASES_OK, a, bCond].join('\n')), 'VARIANTE_FUSIONABLE'));
});

test('exclusion: el caso negativo de una exclusion nunca se marca fusionable ni como relleno (V10)', function(){
  var otraExcl = '### CP_7 [src: RN_5] [cubre: RN_5]\nRequisito: RN_5\nTipo: Funcional\nComplejidad: Bajo\nEscenario: Integración contable fuera del alcance\n' +
    'Caso: La solicitud aprobada no genera integración con el sistema contable (otra revisión)\nObjetivo: Verificar que la aprobación no genera integración con el sistema contable.\nPasos:\n' +
    '1. Aprobar una solicitud de reembolso >> La solicitud queda aprobada\n2. Revisar el menú de la solicitud aprobada >> No se genera ninguna integración con el sistema contable';
  var res = validate(CASES_OK + '\n' + otraExcl);
  assert.ok(!res.hallazgos.some(function(h){ return (h.codigo === 'VARIANTE_FUSIONABLE' || h.codigo === 'V10' || h.codigo === 'V11') && (h.ids.indexOf('CP_6') >= 0 || h.ids.indexOf('CP_7') >= 0); }));
});
