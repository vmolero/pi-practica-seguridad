// Capa de seguridad: mensaje que firma el servidor para certificar la clave
// pública de un usuario (paso 11).
//
//   M_U = UTF-8( JSON.stringify(["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U]) )
//
// - El array JSON evita ambigüedades al concatenar: ningún carácter del email
//   puede desplazar los campos.
// - La etiqueta separa este uso de k_S de cualquier otro (JWT, registro de
//   operaciones): una firma de otro contexto no vale como certificado.
// - id y email atan la clave a un usuario: copiar publicKey y certificado a
//   otra fila no verifica.
//
// El cliente construye el mismo mensaje en client/src/security/certificados.js
// (mensajeCertificado). server/test/certificate-message.test.js comprueba que
// los dos producen los mismos bytes.

export const CERTIFICATE_LABEL = 'pi-tarjetas/clave-publica/v1';

/**
 * Devuelve M_U como Buffer. `id` es el entero de USER.id, `email` el email
 * normalizado y `publicKey` el SPKI en base64 tal como está en USER.publicKey.
 */
export function certificateMessage({ id, email, publicKey }) {
  if (!Number.isSafeInteger(id) || id < 1) throw new TypeError('id de usuario no válido');
  if (typeof email !== 'string' || typeof publicKey !== 'string') throw new TypeError('email o clave no válidos');
  return Buffer.from(JSON.stringify([CERTIFICATE_LABEL, id, email, publicKey]), 'utf8');
}

/**
 * Certificador de claves públicas: devuelve una función
 * ({ id, email, publicKey }) → σ_U = Sig_kS(M_U) en base64 (64 bytes).
 * `signingService` es el de signing-service.js.
 */
export function createPublicKeyCertifier(signingService) {
  return function certifyPublicKey(user) {
    return signingService.sign(certificateMessage(user)).toString('base64');
  };
}
