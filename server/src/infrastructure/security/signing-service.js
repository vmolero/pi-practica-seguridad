// Capa de seguridad: firma del servidor (paso 11).
//
//   (K_S, k_S)  par ECDSA P-256 del servidor
//   Sig_kS(M)   firma ECDSA con SHA-256 sobre M, formato IEEE P1363 (r ‖ s, 64 bytes)
//
// Por qué ECDSA P-256 + SHA-256 (ver design.md D1 del paso 11): firma
// asimétrica con ~128 bits de seguridad, firmas de 64 bytes, soportada por Web
// Crypto en todos los navegadores (el cliente verifica) y por node:crypto, y es
// la misma curva de ES256 para el JWT. El nonce de cada firma lo genera OpenSSL
// con el generador aleatorio del sistema.
//
// Formato: Web Crypto solo acepta P1363; node:crypto usa DER por defecto, así
// que se fija dsaEncoding: 'ieee-p1363'.

import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const CURVE = 'prime256v1'; // P-256
const HASH = 'sha256';
const ENCODING = 'ieee-p1363';
export const SIGNATURE_LENGTH = 64;

export class SigningKeyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SigningKeyError';
  }
}

/**
 * Comprueba que `pem` es una clave privada ECDSA P-256 y la devuelve como
 * KeyObject. Lanza SigningKeyError si no lo es; el mensaje no incluye la clave.
 */
export function parseSigningKey(pem) {
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new SigningKeyError('El fichero no contiene una clave privada válida');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== CURVE) {
    throw new SigningKeyError('La clave de firma debe ser ECDSA P-256');
  }
  return key;
}

/**
 * Servicio de firma con k_S. La clave queda encerrada en el cierre: no hay
 * forma de leerla desde fuera.
 *   sign(bytes)   → Buffer de 64 bytes, Sig_kS(bytes)
 *   publicKeyPem  → K_S en SPKI/PEM (no es secreta)
 */
export function createSigningService(privateKeyPem) {
  const privateKey = parseSigningKey(privateKeyPem);
  const publicKey = createPublicKey(privateKey);

  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),

    sign(bytes) {
      return sign(HASH, bytes, { key: privateKey, dsaEncoding: ENCODING });
    },

    // Solo para tests y scripts: la verificación de verdad la hace el cliente.
    verify(bytes, signature) {
      return verify(HASH, bytes, { key: publicKey, dsaEncoding: ENCODING }, signature);
    },
  };
}

export const SIGNING_KEY_HELP = 'Genera el par de firma del servidor con "npm run claves:servidor" desde la raíz del proyecto.';

/**
 * Lee k_S del fichero `file` y crea el servicio de firma. Si el fichero no
 * existe o no contiene una clave ECDSA P-256, lanza SigningKeyError con la
 * ruta y cómo generarla (nunca con el contenido del fichero).
 */
export function loadSigningService(file) {
  let pem;
  try {
    pem = readFileSync(file);
  } catch (error) {
    throw new SigningKeyError(
      `No se puede leer la clave de firma del servidor (${file}): ${error.code ?? 'error de lectura'}. ${SIGNING_KEY_HELP}`,
    );
  }
  try {
    return createSigningService(pem);
  } catch (error) {
    throw new SigningKeyError(`Clave de firma del servidor no válida (${file}): ${error.message}. ${SIGNING_KEY_HELP}`);
  }
}
