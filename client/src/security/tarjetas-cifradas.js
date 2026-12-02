// Capa de seguridad: cifrado de tarjetas (ver docs/diagrama-secuencia-crear-tarjeta.md).
//
//   K_t                      clave AES-256 aleatoria, una por tarjeta
//   w_U   = E_K_U(K_t)       K_t envuelta con la clave pública del usuario (RSA-OAEP)
//   VI_x                     vector de 12 bytes aleatorio, uno por valor y por cifrado
//   AAD_x = "<id>:<campo>"   datos asociados: ligan el valor a su tarjeta y a su campo
//   c_x   = E_K_t(m_x)       AES-256-GCM con VI_x y AAD_x; etiqueta de 128 bits
//
// Valores: number (19 caracteres, rellenado con espacios por la izquierda),
// expiry ("MM/AAAA", 7) y cvv (4, rellenado). Con el relleno todos los
// cifrados miden lo mismo (35, 23 y 20 bytes) y el servidor no aprende cuántos
// dígitos tiene la tarjeta.
//
// El servidor guarda VI_x, c_x y w_U y no puede abrir nada: K_t solo existe en
// claro en la memoria del navegador, como CryptoKey no exportable, y w_U solo
// se abre con k_U. Cualquier cambio en c_x o VI_x, o su traslado a otra
// tarjeta u otro campo, hace fallar la etiqueta de GCM: TarjetaCifradaError.
//
// Tarjetas de grupo (paso 14; ver docs/diagrama-secuencia-tarjeta-grupo.md):
//
//   K_G                         clave del grupo (paso 13), usos wrapKey/unwrapKey
//   VI_w                        vector de 12 bytes aleatorio, uno por envoltura
//   AAD_w = "tarjeta:<id>:v<v>" liga la envoltura a su tarjeta y a la versión de K_G
//   w_t,G = AES-256-GCM(K_G, VI_w, K_t, AAD_w)   32 + 16 = 48 bytes
//
// Los valores se cifran igual que en una tarjeta personal: solo cambia quién
// envuelve K_t. Al abrir, unwrapKey devuelve directamente una K_t no
// exportable, así que en el navegador del miembro nunca hay bytes de K_t.
//
// Solo usa globalThis.crypto (Web Crypto), disponible en el navegador y en
// Node 20+, de modo que la semilla, los scripts y los tests pueden importarlo.

import { fromBase64, toBase64 } from './claves-usuario.js';

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const TAG_LENGTH = 128;

/** Longitud en claro de cada valor; el cifrado mide 16 bytes más. */
export const FIELD_LENGTHS = { number: 19, expiry: 7, cvv: 4 };
export const FIELDS = Object.keys(FIELD_LENGTHS);
export const WRAPPED_KEY_LENGTH = 256; // RSA de 2048 bits
export const GROUP_WRAPPED_KEY_LENGTH = KEY_LENGTH + TAG_LENGTH / 8; // 48
export const WRAPPED_KEY_IV_LENGTH = IV_LENGTH;

export const TARJETA_CIFRADA_ERROR = 'No se ha podido descifrar la tarjeta.';

/** w_U no se abre con k_U, o algún valor está dañado o no es de esta tarjeta. */
export class TarjetaCifradaError extends Error {
  constructor() {
    super(TARJETA_CIFRADA_ERROR);
    this.name = 'TarjetaCifradaError';
  }
}

// El servidor guarda el id en minúsculas: el AAD también, para que un id
// enviado en mayúsculas no deje la tarjeta imposible de descifrar.
function aad(id, field) {
  return encoder.encode(`${String(id).toLowerCase()}:${field}`);
}

function importarClaveTarjeta(raw) {
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function cifrarValor(K_t, id, field, value) {
  const length = FIELD_LENGTHS[field];
  if (typeof value !== 'string' || value.length > length) throw new TypeError(`Valor de ${field} no válido`);
  const plaintext = encoder.encode(value.padStart(length, ' '));
  try {
    // En bytes, no en caracteres: un carácter no ASCII cambiaría el tamaño.
    if (plaintext.length !== length) throw new TypeError(`Valor de ${field} no válido`);
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const ciphertext = await subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad(id, field), tagLength: TAG_LENGTH },
      K_t,
      plaintext,
    );
    return { iv: toBase64(iv), ciphertext: toBase64(ciphertext) };
  } finally {
    plaintext.fill(0);
  }
}

async function descifrarValor(K_t, id, field, { iv, ciphertext }) {
  const plaintext = new Uint8Array(await subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(iv), additionalData: aad(id, field), tagLength: TAG_LENGTH },
    K_t,
    fromBase64(ciphertext),
  ));
  try {
    if (plaintext.length !== FIELD_LENGTHS[field]) throw new TarjetaCifradaError();
    return decoder.decode(plaintext).trimStart();
  } finally {
    plaintext.fill(0);
  }
}

/**
 * Cifra los valores indicados de la tarjeta `id` con una K_t ya abierta, con
 * un VI nuevo para cada uno. Devuelve { campo: { iv, ciphertext } } solo con
 * los campos presentes en `valores`. Es lo que usa la edición.
 */
export async function cifrarValores(K_t, id, valores) {
  const result = {};
  for (const field of FIELDS) {
    if (valores[field] !== undefined) result[field] = await cifrarValor(K_t, id, field, valores[field]);
  }
  return result;
}

/**
 * Cifra una tarjeta nueva: genera K_t, cifra number, expiry y cvv y envuelve
 * K_t con K_U. Devuelve, en base64,
 * { id, number: { iv, ciphertext }, expiry: {…}, cvv: {…}, wrappedKey }.
 */
export async function cifrarTarjeta(K_U, { id, number, expiry, cvv }) {
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  try {
    const K_t = await importarClaveTarjeta(raw);
    const wrappedKey = toBase64(await subtle.encrypt({ name: 'RSA-OAEP' }, K_U, raw));
    const values = await cifrarValores(K_t, id, { number, expiry, cvv });
    return { id, ...values, wrappedKey };
  } finally {
    raw.fill(0);
  }
}

/**
 * K_t = D_k_U(w_U). Devuelve la CryptoKey AES-GCM no exportable, con usos
 * encrypt y decrypt. Lanza TarjetaCifradaError si no se abre.
 */
export async function abrirClaveTarjeta(k_U, wrappedKey) {
  let raw;
  try {
    raw = new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP' }, k_U, fromBase64(wrappedKey)));
    if (raw.length !== KEY_LENGTH) throw new TarjetaCifradaError();
    return await importarClaveTarjeta(raw);
  } catch {
    throw new TarjetaCifradaError();
  } finally {
    if (raw) raw.fill(0);
  }
}

async function descifrarValores(K_t, id, values) {
  const card = { id };
  try {
    for (const field of FIELDS) card[field] = await descifrarValor(K_t, id, field, values[field]);
  } catch {
    throw new TarjetaCifradaError();
  }
  return card;
}

/**
 * Abre K_t con k_U y descifra los tres valores. Devuelve
 * { id, number, expiry, cvv } en claro. Lanza TarjetaCifradaError ante
 * cualquier fallo, sin distinguir la causa ni devolver datos parciales.
 */
export async function descifrarTarjeta(k_U, { id, wrappedKey, ...values }) {
  const K_t = await abrirClaveTarjeta(k_U, wrappedKey);
  return descifrarValores(K_t, id, values);
}

// ---------------------------------------------------------------------------
// Tarjetas de grupo (paso 14)

const esVersion = (v) => Number.isSafeInteger(v) && v >= 1;

/** AAD_w: bytes UTF-8 de "tarjeta:<id en minúsculas>:v<v>". */
export function aadEnvolturaGrupo(id, keyVersion) {
  if (!esVersion(keyVersion)) throw new TypeError('Versión de clave no válida');
  return encoder.encode(`tarjeta:${String(id).toLowerCase()}:v${keyVersion}`);
}

function algoritmoEnvoltura(id, keyVersion, iv) {
  return { name: 'AES-GCM', iv, additionalData: aadEnvolturaGrupo(id, keyVersion), tagLength: TAG_LENGTH };
}

/**
 * Cifra una tarjeta nueva de un grupo: genera K_t, cifra number, expiry y cvv
 * como una tarjeta personal y envuelve K_t con K_G. Devuelve, en base64,
 * { id, number, expiry, cvv, wrappedKey, wrappedKeyIv, keyVersion }.
 *
 * wrapKey exige una clave exportable: se importa una copia solo para eso y se
 * suelta en seguida. Los valores se cifran con la copia no exportable.
 */
export async function cifrarTarjetaGrupo(K_G, keyVersion, { id, number, expiry, cvv }) {
  // La versión se comprueba antes de generar K_t: con una versión no válida
  // no se genera ni se cifra nada (revisión del paso 14, H2).
  aadEnvolturaGrupo(id, keyVersion);
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  try {
    const K_t = await importarClaveTarjeta(raw);
    const values = await cifrarValores(K_t, id, { number, expiry, cvv });
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const exportable = await subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt']);
    const wrapped = await subtle.wrapKey('raw', exportable, K_G, algoritmoEnvoltura(id, keyVersion, iv));
    return { id, ...values, wrappedKey: toBase64(wrapped), wrappedKeyIv: toBase64(iv), keyVersion };
  } finally {
    raw.fill(0);
  }
}

/**
 * K_t = D_K_G(w_t,G) con el AAD de esta tarjeta y versión. Devuelve la
 * CryptoKey AES-GCM no exportable, con usos encrypt y decrypt. Lanza
 * TarjetaCifradaError si no se abre (otra K_G, otro id, otra versión o bytes
 * cambiados), sin distinguir la causa.
 */
export async function abrirClaveTarjetaGrupo(K_G, { id, wrappedKey, wrappedKeyIv, keyVersion }) {
  try {
    const wrapped = fromBase64(wrappedKey);
    const iv = fromBase64(wrappedKeyIv);
    if (wrapped.length !== GROUP_WRAPPED_KEY_LENGTH || iv.length !== IV_LENGTH) throw new TarjetaCifradaError();
    return await subtle.unwrapKey(
      'raw', wrapped, K_G, algoritmoEnvoltura(id, keyVersion, iv),
      'AES-GCM', false, ['encrypt', 'decrypt'],
    );
  } catch {
    throw new TarjetaCifradaError();
  }
}

/**
 * Abre K_t con K_G y descifra los tres valores de una tarjeta grupal.
 * Devuelve { id, number, expiry, cvv } en claro o lanza TarjetaCifradaError.
 */
export async function descifrarTarjetaGrupo(K_G, card) {
  const K_t = await abrirClaveTarjetaGrupo(K_G, card);
  const { number, expiry, cvv } = card;
  return descifrarValores(K_t, card.id, { number, expiry, cvv });
}
