// Capa de seguridad: contrato de corresponsabilidad de un grupo (paso 15;
// ver docs/diagrama-secuencia-contrato.md).
//
//   K_C     clave AES-256 aleatoria, una por contrato
//   VI_C    vector de 12 bytes aleatorio
//   c_C     = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:<G>")      |contrato| + 16 bytes
//   VI_w    vector de 12 bytes aleatorio
//   w_C,G   = AES-256-GCM(K_G, VI_w, K_C, AAD = "contrato:<G>:v<v>")     32 + 16 = 48 bytes
//   h_C     = SHA-256(contrato)                                          32 bytes
//
// El AAD de c_C liga el contrato a su grupo; el de w_C,G, al grupo y a la
// versión de K_G. El prefijo "contrato:" separa este uso de K_G del de las
// tarjetas ("tarjeta:<id>:v<v>", paso 14): una envoltura de tarjeta no se
// abre como si fuera la del contrato, ni al revés.
//
// h_C se guarda para la firma de los miembros (fase siguiente). Al abrir, el
// navegador lo recalcula y lo compara con el guardado.
//
// Solo usa globalThis.crypto (Web Crypto): navegador, Node 20+, semilla,
// scripts y tests.

import { fromBase64, toBase64 } from './claves-usuario.js';

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const TAG_LENGTH = 128;
const TAG_BYTES = TAG_LENGTH / 8;

/** El contrato en claro mide como mucho 32 KiB. */
export const MAX_CONTRATO_BYTES = 32 * 1024;
export const CONTRATO_IV_LENGTH = IV_LENGTH;
export const CONTRATO_WRAPPED_KEY_LENGTH = KEY_LENGTH + TAG_BYTES; // 48
export const CONTRATO_HASH_LENGTH = 32;
export const CONTRATO_MIN_CIPHERTEXT = 1 + TAG_BYTES; // 17
export const CONTRATO_MAX_CIPHERTEXT = MAX_CONTRATO_BYTES + TAG_BYTES; // 32 784

export const CONTRATO_ERROR = 'No se ha podido abrir el contrato.';

/** El contrato no se abre: otra K_G, otro grupo, otra versión, bytes cambiados o h_C distinto. */
export class ContratoError extends Error {
  constructor() {
    super(CONTRATO_ERROR);
    this.name = 'ContratoError';
  }
}

const esId = (g) => Number.isSafeInteger(g) && g >= 1;
const esVersion = (v) => Number.isSafeInteger(v) && v >= 1;

/** AAD de c_C: bytes UTF-8 de "contrato:<G>". */
export function aadContrato(groupId) {
  if (!esId(groupId)) throw new TypeError('Grupo no válido');
  return encoder.encode(`contrato:${groupId}`);
}

/** AAD de w_C,G: bytes UTF-8 de "contrato:<G>:v<v>". */
export function aadEnvolturaContrato(groupId, keyVersion) {
  if (!esId(groupId)) throw new TypeError('Grupo no válido');
  if (!esVersion(keyVersion)) throw new TypeError('Versión de clave no válida');
  return encoder.encode(`contrato:${groupId}:v${keyVersion}`);
}

const gcm = (iv, additionalData) => ({ name: 'AES-GCM', iv, additionalData, tagLength: TAG_LENGTH });

/** h_C = SHA-256(bytes) como Uint8Array de 32 bytes. */
async function resumen(bytes) {
  return new Uint8Array(await subtle.digest('SHA-256', bytes));
}

/**
 * Cifra el contrato del grupo `groupId` con una K_C nueva y la envuelve con
 * K_G (versión `keyVersion`). Devuelve, en base64,
 * { contract: { iv, ciphertext }, wrappedKey, wrappedKeyIv, keyVersion, hash }.
 *
 * Grupo, versión y tamaño se comprueban antes de generar K_C. wrapKey exige
 * una clave exportable: se importa una copia solo para envolverla, y los
 * bytes de K_C se borran al terminar, también si algo falla.
 */
export async function cifrarContrato(K_G, groupId, keyVersion, texto) {
  const aadW = aadEnvolturaContrato(groupId, keyVersion);
  const aadC = aadContrato(groupId);
  if (typeof texto !== 'string' || texto.length === 0) throw new TypeError('Contrato vacío');
  const claro = encoder.encode(texto);
  if (claro.length > MAX_CONTRATO_BYTES) throw new RangeError('Contrato demasiado largo');

  const raw = globalThis.crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  try {
    const K_C = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    const ivC = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const ciphertext = await subtle.encrypt(gcm(ivC, aadC), K_C, claro);

    const exportable = await subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt']);
    const ivW = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const wrapped = await subtle.wrapKey('raw', exportable, K_G, gcm(ivW, aadW));

    return {
      contract: { iv: toBase64(ivC), ciphertext: toBase64(ciphertext) },
      wrappedKey: toBase64(wrapped),
      wrappedKeyIv: toBase64(ivW),
      keyVersion,
      hash: toBase64(await resumen(claro)),
    };
  } finally {
    raw.fill(0);
  }
}

// Igualdad de dos Uint8Array (h_C no es secreto: no hace falta tiempo constante).
const iguales = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Abre el contrato del grupo `groupId`: K_C = D_K_G(w_C,G) (no exportable,
 * solo decrypt), contrato = D_K_C(c_C) y SHA-256(contrato) = h_C. Devuelve el
 * texto. Ante cualquier fallo lanza ContratoError, sin distinguir la causa y
 * sin devolver nada parcial.
 */
export async function abrirContrato(K_G, groupId, { contract, wrappedKey, wrappedKeyIv, keyVersion, hash } = {}) {
  try {
    const wrapped = fromBase64(wrappedKey);
    const ivW = fromBase64(wrappedKeyIv);
    const ivC = fromBase64(contract?.iv);
    const esperado = fromBase64(hash);
    if (wrapped.length !== CONTRATO_WRAPPED_KEY_LENGTH || ivW.length !== IV_LENGTH
      || ivC.length !== IV_LENGTH || esperado.length !== CONTRATO_HASH_LENGTH) {
      throw new ContratoError();
    }
    const K_C = await subtle.unwrapKey(
      'raw', wrapped, K_G, gcm(ivW, aadEnvolturaContrato(groupId, keyVersion)),
      'AES-GCM', false, ['decrypt'],
    );
    const claro = new Uint8Array(await subtle.decrypt(gcm(ivC, aadContrato(groupId)), K_C, fromBase64(contract.ciphertext)));
    if (!iguales(await resumen(claro), esperado)) throw new ContratoError();
    return decoder.decode(claro);
  } catch {
    throw new ContratoError();
  }
}

/** h_C en hexadecimal en grupos de 4 («3f2a 9c01 …»), para comparar copias. */
export function huellaHex(hash) {
  const hex = Array.from(fromBase64(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.match(/.{1,4}/g)?.join(' ') ?? '';
}
