// K_S, la clave pública de firma del servidor (paso 11), tal como la incluye
// Vite al compilar desde server/keys/firma-publica.pem (vite.config.js,
// constante __CLAVE_PUBLICA_SERVIDOR__). No llega nunca desde la API: si la
// diera el servidor, quien controlara las respuestas podría cambiarla.

import { importarClaveServidor } from './certificados.js';

let claveServidor;

/** Devuelve K_S importada (CryptoKey ECDSA de verificación), una sola vez. */
export function obtenerClaveServidor() {
  // eslint-disable-next-line no-undef
  if (typeof __CLAVE_PUBLICA_SERVIDOR__ === 'undefined') {
    return Promise.reject(new Error('Falta la clave pública del servidor en el cliente compilado'));
  }
  // eslint-disable-next-line no-undef
  claveServidor ??= importarClaveServidor(__CLAVE_PUBLICA_SERVIDOR__);
  return claveServidor;
}
