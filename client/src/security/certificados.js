// Capa de seguridad: verificación de claves públicas certificadas (paso 11).
//
//   K_S                 clave pública de firma del servidor (ECDSA P-256), incluida al compilar
//   M_U = UTF-8( JSON.stringify(["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U]) )
//   σ_U = Sig_kS(M_U)   certificado de la clave pública K_U de U (64 bytes, r ‖ s)
//   Ver_KS(M_U, σ_U)    válida → se puede usar K_U; no válida → se rechaza
//
// Antes de envolver nada con la clave pública de OTRO usuario (paso 13 en
// adelante), el navegador debe obtenerla con verificarClavePublica: así una
// clave cambiada en la base de datos, o el certificado de otro usuario, se
// detectan antes de usarse.
//
// Por qué ECDSA P-256 + SHA-256: ver design.md D1 del paso 11 y
// docs/codigo-explicado/paso-11-certificacion-claves.md.
//
// Solo usa globalThis.crypto (Web Crypto): funciona en el navegador y en Node 20+.
// El servidor construye el mismo M_U en
// server/src/infrastructure/security/certificate-message.js.

import { fromBase64, importarClavePublica } from './claves-usuario.js';

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();

export const ETIQUETA_CERTIFICADO = 'pi-tarjetas/clave-publica/v1';
const ECDSA_P256 = { name: 'ECDSA', namedCurve: 'P-256' };
const ECDSA_SHA256 = { name: 'ECDSA', hash: 'SHA-256' };
const LONGITUD_FIRMA = 64;
// Mismo mínimo que exige el servidor en el alta (user-request.js). El servidor
// solo certifica claves que lo cumplen, pero el cliente no depende de ello.
const BITS_MINIMOS_RSA = 2048;

export const CERTIFICADO_ERROR = 'La clave pública de este usuario no está certificada por el servidor.';

/** El certificado no verifica, falta o la clave no se puede usar. */
export class CertificadoError extends Error {
  constructor() {
    super(CERTIFICADO_ERROR);
    this.name = 'CertificadoError';
  }
}

/** M_U: bytes UTF-8 del array JSON [etiqueta, id, email, K_U en base64]. */
export function mensajeCertificado({ id, email, publicKey }) {
  if (!Number.isSafeInteger(id) || id < 1) throw new TypeError('id de usuario no válido');
  if (typeof email !== 'string' || typeof publicKey !== 'string') throw new TypeError('email o clave no válidos');
  return encoder.encode(JSON.stringify([ETIQUETA_CERTIFICADO, id, email, publicKey]));
}

/**
 * Importa K_S a partir del PEM (SPKI) o del SPKI en base64. Devuelve una
 * CryptoKey ECDSA P-256 que solo sirve para verificar.
 */
export async function importarClaveServidor(pemOBase64) {
  const base64 = String(pemOBase64)
    .replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  return subtle.importKey('spki', fromBase64(base64), ECDSA_P256, false, ['verify']);
}

/**
 * Verifica σ_U con K_S y, solo si es válida, devuelve K_U importada como
 * CryptoKey RSA-OAEP de cifrado. Lanza CertificadoError si falta algún dato,
 * si la firma no mide 64 bytes, si no verifica o si K_U tiene menos de
 * 2048 bits.
 */
export async function verificarClavePublica(K_S, { id, email, publicKey, certificate } = {}) {
  let mensaje;
  let firma;
  try {
    mensaje = mensajeCertificado({ id, email, publicKey });
    firma = fromBase64(certificate);
  } catch {
    throw new CertificadoError();
  }
  if (firma.length !== LONGITUD_FIRMA) throw new CertificadoError();

  const valida = await subtle.verify(ECDSA_SHA256, K_S, firma, mensaje);
  if (!valida) throw new CertificadoError();

  let K_U;
  try {
    K_U = await importarClavePublica(publicKey);
  } catch {
    throw new CertificadoError();
  }
  if (!(K_U.algorithm.modulusLength >= BITS_MINIMOS_RSA)) throw new CertificadoError();
  return K_U;
}
