// Validación estructural de las altas de tarjetas de grupo (paso 14). Como en
// las tarjetas personales, el servidor no puede ver el contenido: solo
// comprueba que llega exactamente lo que produce cifrarTarjetaGrupo en
// client/src/security/tarjetas-cifradas.js. La modificación usa
// parseUpdateCardRequest tal cual (solo valores, sin envoltura ni versión).

import { base64Length } from './base64.js';
import { parseEncryptedCard } from './card-request.js';

// w_t,G = AES-256-GCM(K_G, VI_w, K_t): 32 bytes de clave + 16 de etiqueta.
export const GROUP_WRAPPED_KEY_LENGTH = 48;
export const WRAPPED_KEY_IV_LENGTH = 12;

const CREATE_FIELDS = new Set(['id', 'number', 'expiry', 'cvv', 'wrappedKey', 'wrappedKeyIv', 'keyVersion']);

/**
 * Comprueba el cuerpo de un alta de tarjeta de grupo. Devuelve
 * { id, number, expiry, cvv, wrappedKey, wrappedKeyIv, keyVersion } con el id
 * en minúsculas, o null si sobra o falta algo o algún tamaño no cuadra.
 */
export function parseCreateGroupCardRequest(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  if (!Object.keys(body).every((key) => CREATE_FIELDS.has(key))) return null;
  if (base64Length(body.wrappedKey) !== GROUP_WRAPPED_KEY_LENGTH) return null;
  if (base64Length(body.wrappedKeyIv) !== WRAPPED_KEY_IV_LENGTH) return null;
  if (!Number.isSafeInteger(body.keyVersion) || body.keyVersion < 1) return null;

  const card = parseEncryptedCard(body);
  return card && {
    ...card,
    wrappedKey: body.wrappedKey,
    wrappedKeyIv: body.wrappedKeyIv,
    keyVersion: body.keyVersion,
  };
}
