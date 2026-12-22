// Capa de seguridad: clave de grupo K_G (paso 13; ver
// docs/diagrama-secuencia-clave-grupo.md).
//
//   K_G    clave AES-256 aleatoria, una por grupo (y por versión)
//   v      versión de la clave (USER_GROUP.keyVersion); 1 hasta el paso 16
//   L_v    = "pi-tarjetas/clave-grupo/v1:v<v>"   etiqueta OAEP
//   w_G,U  = RSA-OAEP-SHA256(K_U, K_G, label = L_v)   K_G envuelta para el miembro U
//
// La etiqueta separa los usos de K_U: una w_G,U no se abre como la clave de
// una tarjeta del paso 10 (que va sin etiqueta), ni al revés, ni como la de
// otra versión. Si al abrir no coincide, RSA-OAEP falla.
//
// K_G solo existe en claro dentro de estas funciones: los bytes se
// sobrescriben al terminar, también si algo falla. Abierta, es una CryptoKey
// AES-GCM no exportable con usos wrapKey y unwrapKey y nada más: sirve para
// envolver claves (K_t en el paso 14, K_C en el paso 15), no para cifrar datos.
//
// Solo usa globalThis.crypto (Web Crypto): navegador, Node 20+, scripts y tests.

import { CertificadoError, verificarClavePublica } from './certificados.js';
import { fromBase64, toBase64 } from './claves-usuario.js';

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();

export const ETIQUETA_CLAVE_GRUPO = 'pi-tarjetas/clave-grupo/v1';
export const LONGITUD_CLAVE_GRUPO = 32; // AES-256
export const USOS_CLAVE_GRUPO = ['wrapKey', 'unwrapKey'];
export const CLAVE_GRUPO_ERROR = 'No se ha podido abrir la clave de este grupo.';

export class ClaveGrupoError extends Error {
  constructor() {
    super(CLAVE_GRUPO_ERROR);
    this.name = 'ClaveGrupoError';
  }
}

const esVersion = (v) => Number.isSafeInteger(v) && v >= 1;

/** L_v: bytes UTF-8 de "pi-tarjetas/clave-grupo/v1:v<v>". */
export function etiquetaClaveGrupo(keyVersion) {
  if (!esVersion(keyVersion)) throw new ClaveGrupoError();
  return encoder.encode(`${ETIQUETA_CLAVE_GRUPO}:v${keyVersion}`);
}

/** w = RSA-OAEP(K_U, raw, label = L_v), en base64. */
export async function envolverClaveGrupo(K_U, raw, keyVersion) {
  const label = etiquetaClaveGrupo(keyVersion);
  return toBase64(await subtle.encrypt({ name: 'RSA-OAEP', label }, K_U, raw));
}

/**
 * Genera K_G y la envuelve para cada miembro. `miembros` = [{ id, K_U }],
 * con cada K_U ya verificada con su certificado (verificarClavePublica).
 * Devuelve { envolturas: [{ id, wrappedKey }] en el mismo orden, K_G }, con
 * K_G importada como CryptoKey AES-GCM no exportable (wrapKey, unwrapKey)
 * antes de borrar sus bytes (paso 15: el administrador la necesita para
 * cifrar el contrato del grupo que acaba de crear).
 */
export async function generarClaveGrupoYClave(miembros, keyVersion = 1) {
  if (!Array.isArray(miembros) || miembros.length === 0) throw new ClaveGrupoError();
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(LONGITUD_CLAVE_GRUPO));
  try {
    const envolturas = [];
    for (const { id, K_U } of miembros) {
      envolturas.push({ id, wrappedKey: await envolverClaveGrupo(K_U, raw, keyVersion) });
    }
    const K_G = await subtle.importKey('raw', raw, 'AES-GCM', false, USOS_CLAVE_GRUPO);
    return { envolturas, K_G };
  } finally {
    raw.fill(0);
  }
}

/** Como generarClaveGrupoYClave, pero solo devuelve las envolturas [{ id, wrappedKey }]. */
export async function generarClaveGrupo(miembros, keyVersion = 1) {
  return (await generarClaveGrupoYClave(miembros, keyVersion)).envolturas;
}

/**
 * K_G = RSA-OAEP⁻¹(k_U, w_G,U, label = L_v). Devuelve la CryptoKey AES-GCM no
 * exportable con usos wrapKey y unwrapKey. Lanza ClaveGrupoError ante
 * cualquier fallo (base64 roto, otra k_U, otra versión, envoltura alterada,
 * longitud distinta de 32 bytes), sin distinguir la causa.
 */
export async function abrirClaveGrupo(k_U, { wrappedKey, keyVersion } = {}) {
  let raw;
  try {
    const label = etiquetaClaveGrupo(keyVersion);
    raw = new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP', label }, k_U, fromBase64(wrappedKey)));
    if (raw.length !== LONGITUD_CLAVE_GRUPO) throw new ClaveGrupoError();
    return await subtle.importKey('raw', raw, 'AES-GCM', false, USOS_CLAVE_GRUPO);
  } catch {
    throw new ClaveGrupoError();
  } finally {
    if (raw) raw.fill(0);
  }
}

/** La clave pública de un miembro falta o su certificado σ_U no verifica. */
export class MiembroNoCertificadoError extends Error {
  constructor(nombre) {
    super(`La clave de ${nombre} no está certificada por el servidor.`);
    this.name = 'MiembroNoCertificadoError';
  }
}

/**
 * Alta de un grupo en el navegador del administrador (paso 13):
 * para cada usuario de `miembros` ([{ id, name }], el administrador incluido)
 * busca su entrada en `clavesCertificadas` (la respuesta de
 * GET /admin/public-keys), verifica σ_U con K_S y, solo si todas verifican,
 * genera K_G y la envuelve para cada uno. Si a alguno le falta la clave o no
 * verifica, lanza MiembroNoCertificadoError con su nombre y no genera nada.
 * Devuelve { envolturas: [{ id, wrappedKey }], K_G } (K_G no exportable).
 */
export async function envolverClaveParaMiembros(K_S, miembros, clavesCertificadas, keyVersion = 1) {
  const porId = new Map((clavesCertificadas ?? []).map((clave) => [clave.id, clave]));
  const verificados = [];
  for (const { id, name } of miembros) {
    const clave = porId.get(id);
    if (!clave) throw new MiembroNoCertificadoError(name);
    try {
      verificados.push({ id, K_U: await verificarClavePublica(K_S, clave) });
    } catch (error) {
      if (error instanceof CertificadoError) throw new MiembroNoCertificadoError(name);
      throw error;
    }
  }
  return generarClaveGrupoYClave(verificados, keyVersion);
}
