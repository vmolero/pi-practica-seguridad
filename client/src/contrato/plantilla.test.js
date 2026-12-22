import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLANTILLA_CONTRATO, fechaContrato, rellenarContrato, textoSeguro } from './plantilla.js';

// Mediodía UTC: el mismo día en cualquier zona horaria de -11 a +11.
const FECHA = new Date('2026-12-22T12:00:00Z');
const ADMIN = { id: 2, name: 'Administrador de prueba', email: 'admin@empresa.com' };
const EMPLEADO = { id: 1, name: 'Empleado de prueba', email: 'empleado@empresa.com' };

const rellenar = (cambios = {}) => rellenarContrato({
  grupo: 'Viajes de empresa', miembros: [ADMIN, EMPLEADO], administrador: ADMIN, fecha: FECHA, ...cambios,
});

describe('plantilla del contrato (paso 15)', () => {
  it('rellena los cuatro campos y no deja ningún {{…}}', () => {
    const texto = rellenar();
    assert.match(texto, /^# Contrato de corresponsabilidad del grupo «Viajes de empresa»/);
    assert.match(texto, /\*\*Fecha:\*\* 22 de diciembre de 2026/);
    assert.match(texto, /\*\*Administrador del grupo:\*\* Administrador de prueba \(admin@empresa\.com\)/);
    assert.doesNotMatch(texto, /\{\{/);
  });

  it('una línea por miembro, ordenadas por id', () => {
    const lineas = rellenar().split('\n').filter((l) => l.startsWith('- '));
    assert.deepEqual(lineas, [
      '- Empleado de prueba (empleado@empresa.com)',
      '- Administrador de prueba (admin@empresa.com)',
    ]);
  });

  it('escapa Markdown y HTML en un nombre: no forma enlaces ni etiquetas', () => {
    const malo = { id: 3, name: '[pulsa](https://ejemplo.test) <img src=x>', email: 'm@empresa.com' };
    const texto = rellenar({ miembros: [ADMIN, malo] });
    assert.ok(texto.includes('- \\[pulsa\\]\\(https://ejemplo.test\\) \\<img src=x\\> (m@empresa.com)'));
    assert.doesNotMatch(texto, /(^|[^\\])\[pulsa\]/);
    assert.doesNotMatch(texto, /(^|[^\\])<img/);
  });

  it('un salto de línea en un nombre no abre un título ni una cláusula', () => {
    const malo = { id: 3, name: 'Ana\n# Cláusula falsa\r\n8. Otra', email: 'a@empresa.com' };
    const texto = rellenar({ miembros: [ADMIN, malo] });
    assert.ok(texto.includes('- Ana \\# Cláusula falsa 8. Otra (a@empresa.com)'));
    assert.ok(!texto.split('\n').some((l) => l.startsWith('# Cláusula')));
  });

  it('quita los caracteres de control y los separadores de línea de Unicode', () => {
    assert.equal(textoSeguro('a\u0000b\u0007c\u2028d\u2029e\u0085f\tg'), 'a b c d e f g');
  });

  it('quita los controles de dirección (bidi) que reordenan lo que se ve', () => {
    const malo = 'Ana \u202Emoc.lic\u202C \u2066x\u2069 \u200Ey\u200F\u061C';
    assert.equal(textoSeguro(malo), 'Ana moc.lic x y');
    assert.doesNotMatch(rellenar({ grupo: malo }), /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u);
  });

  it('un {{campo}} dentro de un nombre queda literal y no se sustituye', () => {
    const texto = rellenar({ grupo: '{{fecha}}', miembros: [ADMIN, { id: 3, name: '{{miembros}}', email: 'x@e.com' }] });
    assert.ok(texto.includes('«\\{\\{fecha\\}\\}»'));
    assert.ok(texto.includes('- \\{\\{miembros\\}\\} (x@e.com)'));
  });

  it('escapa todos los caracteres de Markdown de la lista', () => {
    assert.equal(textoSeguro('\\`*_{}[]<>()#!|~&'), '\\\\\\`\\*\\_\\{\\}\\[\\]\\<\\>\\(\\)\\#\\!\\|\\~\\&');
  });

  it('un campo desconocido en la plantilla es un error', () => {
    assert.throws(() => rellenarContrato(
      { grupo: 'G', miembros: [ADMIN], administrador: ADMIN, fecha: FECHA },
      'Hola {{tarjeta}}',
    ), /Campo desconocido/);
  });

  it('exige miembros y una fecha válida', () => {
    assert.throws(() => rellenar({ miembros: [] }), TypeError);
    assert.throws(() => rellenar({ fecha: 'no es fecha' }), TypeError);
  });

  it('la fecha va en español', () => {
    assert.equal(fechaContrato(FECHA), '22 de diciembre de 2026');
  });

  it('la plantilla solo usa los cuatro campos y no pide datos de tarjetas', () => {
    const campos = new Set([...PLANTILLA_CONTRATO.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]));
    assert.deepEqual([...campos].sort(), ['administrador', 'fecha', 'grupo', 'miembros']);
    assert.doesNotMatch(rellenar(), /\d{12,}/);
  });
});
