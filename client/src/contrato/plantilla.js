// Contrato de corresponsabilidad de un grupo (paso 15; ver
// docs/diagrama-secuencia-contrato.md).
//
// La plantilla es Markdown con cuatro campos: {{grupo}}, {{miembros}},
// {{administrador}} y {{fecha}}. Los valores vienen de datos que escriben los
// usuarios (nombres, correos), así que se insertan como texto:
//
//   1. sin saltos de línea, caracteres de control ni controles de dirección
//      (no pueden abrir un título, una lista ni una cláusula nueva, ni
//      invertir cómo se ve el texto);
//   2. con los caracteres de Markdown escapados con "\" (no pueden formar un
//      enlace, una imagen, HTML ni un campo {{…}});
//   3. en una sola pasada: lo que se inserta no se vuelve a procesar.
//
// El contrato no lleva datos de las tarjetas. Es un módulo JS, no un .md, para
// que lo usen igual el navegador, la semilla y los scripts de Node.

export const PLANTILLA_CONTRATO = `# Contrato de corresponsabilidad del grupo «{{grupo}}»

**Fecha:** {{fecha}}

**Administrador del grupo:** {{administrador}}

## Participantes

{{miembros}}

## Cláusulas

1. **Objeto.** Los participantes comparten, a través de la aplicación de
   tarjetas de la empresa, el acceso a las tarjetas de pago asignadas al
   grupo «{{grupo}}». Este contrato fija sus obligaciones sobre ellas.
2. **Uso autorizado.** Cada participante se compromete a usar las tarjetas del
   grupo solo para los fines de la empresa para los que se asignaron y dentro
   de los límites que haya fijado el administrador del grupo.
3. **Confidencialidad.** Los participantes no copiarán, anotarán, fotografiarán
   ni comunicarán a terceros el número, la fecha de caducidad ni el código de
   seguridad de las tarjetas, y solo los consultarán en la aplicación cuando
   vayan a usarlos.
4. **Corresponsabilidad.** Los participantes responden solidariamente, frente a
   la empresa, del uso de las tarjetas del grupo que no se ajuste a este
   contrato, salvo que se identifique al responsable concreto.
5. **Comunicación de incidencias.** Cualquier participante que sospeche de un
   uso indebido, una pérdida o una filtración de los datos de una tarjeta lo
   comunicará de inmediato al administrador del grupo, que solicitará su
   bloqueo a la entidad emisora.
6. **Altas y bajas.** El administrador puede añadir o retirar participantes.
   Quien deja el grupo pierde el acceso a las tarjetas desde ese momento, pero
   sigue obligado por la cláusula 3 respecto de lo que conoció mientras fue
   participante.
7. **Vigencia.** Este contrato rige mientras exista el grupo. Su resumen
   SHA-256 identifica este texto exacto.
`;

const CAMPOS = new Set(['grupo', 'miembros', 'administrador', 'fecha']);

// Caracteres de control (C0, DEL, C1), separadores de línea y párrafo de
// Unicode y controles de dirección del texto (bidi: LRM, RLM, ALM, LRE…RLO y
// LRI…PDI), que harían que el contrato se viera en un orden distinto del real.
const CONTROL = /[\p{Cc}\u2028\u2029\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
// Caracteres con significado en Markdown o HTML dentro de una línea.
const MARKDOWN = /[\\`*_{}[\]<>()#!|~&]/g;

/**
 * Convierte un valor escrito por un usuario en texto inerte para la
 * plantilla: control → espacio, espacios colapsados y Markdown escapado.
 */
export function textoSeguro(valor) {
  return String(valor ?? '')
    .replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(MARKDOWN, (c) => `\\${c}`);
}

const persona = ({ name, email }) => `${textoSeguro(name)} (${textoSeguro(email)})`;

/** Fecha larga en español: «22 de diciembre de 2026». */
export function fechaContrato(fecha) {
  const date = fecha instanceof Date ? fecha : new Date(fecha);
  if (Number.isNaN(date.getTime())) throw new TypeError('Fecha del contrato no válida');
  return new Intl.DateTimeFormat('es-ES', { dateStyle: 'long' }).format(date);
}

/**
 * Rellena la plantilla. `miembros` = [{ id, name, email }] (todos, el
 * administrador incluido), `administrador` = { name, email }, `fecha` = Date.
 * Devuelve el texto del contrato. Un campo de la plantilla que no sea uno de
 * los cuatro lanza un error: nunca queda un {{…}} sin rellenar.
 */
export function rellenarContrato({ grupo, miembros, administrador, fecha }, plantilla = PLANTILLA_CONTRATO) {
  if (!Array.isArray(miembros) || miembros.length === 0) throw new TypeError('El contrato necesita miembros');
  const valores = {
    grupo: textoSeguro(grupo),
    miembros: [...miembros].sort((a, b) => a.id - b.id).map((m) => `- ${persona(m)}`).join('\n'),
    administrador: persona(administrador ?? {}),
    fecha: fechaContrato(fecha),
  };
  return plantilla.replace(/\{\{(\w+)\}\}/g, (_, campo) => {
    if (!CAMPOS.has(campo)) throw new Error(`Campo desconocido en la plantilla del contrato: ${campo}`);
    return valores[campo];
  });
}
