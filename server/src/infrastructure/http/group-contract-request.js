// Validación estructural del alta del contrato de un grupo (paso 15). El
// servidor no puede ver el contenido: solo comprueba que llega exactamente
// lo que produce cifrarContrato en client/src/security/contrato.js.

import { base64Length } from './base64.js';

export const CONTRACT_IV_LENGTH = 12;
// c_C = contrato (de 1 byte a 32 KiB) + 16 bytes de etiqueta.
export const MIN_CONTRACT_CIPHERTEXT = 17;
export const MAX_CONTRACT_CIPHERTEXT = 32 * 1024 + 16;
// w_C,G = AES-256-GCM(K_G, VI_w, K_C): 32 bytes de clave + 16 de etiqueta.
export const CONTRACT_WRAPPED_KEY_LENGTH = 48;
export const CONTRACT_WRAPPED_KEY_IV_LENGTH = 12;
export const CONTRACT_HASH_LENGTH = 32;

const FIELDS = new Set(['contract', 'wrappedKey', 'wrappedKeyIv', 'keyVersion', 'hash']);
const CONTRACT_FIELDS = new Set(['iv', 'ciphertext']);

const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasOnlyFields = (object, allowed) => Object.keys(object).every((key) => allowed.has(key));

/**
 * Comprueba el cuerpo de un alta de contrato. Devuelve
 * { contract: { iv, ciphertext }, wrappedKey, wrappedKeyIv, keyVersion, hash },
 * o null si sobra o falta algo, algún campo no es base64 estricto o algún
 * tamaño no cuadra.
 */
export function parseCreateContractRequest(body) {
  if (!isPlainObject(body) || !hasOnlyFields(body, FIELDS)) return null;
  const { contract } = body;
  if (!isPlainObject(contract) || !hasOnlyFields(contract, CONTRACT_FIELDS)) return null;

  if (base64Length(contract.iv) !== CONTRACT_IV_LENGTH) return null;
  const ciphertext = base64Length(contract.ciphertext);
  if (ciphertext < MIN_CONTRACT_CIPHERTEXT || ciphertext > MAX_CONTRACT_CIPHERTEXT) return null;
  if (base64Length(body.wrappedKey) !== CONTRACT_WRAPPED_KEY_LENGTH) return null;
  if (base64Length(body.wrappedKeyIv) !== CONTRACT_WRAPPED_KEY_IV_LENGTH) return null;
  if (base64Length(body.hash) !== CONTRACT_HASH_LENGTH) return null;
  if (!Number.isSafeInteger(body.keyVersion) || body.keyVersion < 1) return null;

  return {
    contract: { iv: contract.iv, ciphertext: contract.ciphertext },
    wrappedKey: body.wrappedKey,
    wrappedKeyIv: body.wrappedKeyIv,
    keyVersion: body.keyVersion,
    hash: body.hash,
  };
}
