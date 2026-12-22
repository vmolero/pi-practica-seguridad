// Grupos de usuarios (pasos 12 y 13). Esta capa solo transporta: K_G se
// genera, envuelve y abre en security/claves-grupo.js.
//
// Paso 15: contrato de corresponsabilidad. Se cifra y se abre en
// security/contrato.js; aquí solo se envía, se pide y se descarga.

import { ContratoError, abrirContrato, huellaHex } from '../security/contrato.js';
import { ForbiddenError } from './admin-users.js';
import { SessionExpiredError, apiFetch } from './http.js';
import { getGroupKey, setGroupKeysLoad } from './session.js';

const MY_GROUPS_PATH = '/api/private/groups';
const ADMIN_GROUPS_PATH = '/api/private/admin/groups';

export const GROUPS_FORBIDDEN_MESSAGE = 'No tienes permiso para gestionar grupos.';
export const GROUPS_CONNECTION_ERROR = 'No se ha podido completar la operación con los grupos. Inténtalo de nuevo.';

/**
 * Hace la petición y traduce los fallos: 401 → SessionExpiredError (lo hace
 * apiFetch); 403 → ForbiddenError; 400, 404 y 409 → Error con el mensaje del
 * servidor; el resto → mensaje genérico.
 */
async function request(path, options = {}) {
  let response;
  try {
    response = await apiFetch(path, options);
  } catch (error) {
    if (error instanceof SessionExpiredError) throw error;
    throw new Error(GROUPS_CONNECTION_ERROR);
  }

  if (response.status === 403) throw new ForbiddenError(GROUPS_FORBIDDEN_MESSAGE);
  if ([400, 404, 409].includes(response.status)) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || GROUPS_CONNECTION_ERROR);
  }
  if (!response.ok) throw new Error(GROUPS_CONNECTION_ERROR);
  return response;
}

/**
 * Grupos a los que pertenezco:
 * [{ id, name, keyVersion, wrappedKey, createdBy: { id, name }, members }],
 * con wrappedKey = mi envoltura de K_G (w_G,U).
 */
export async function listMyGroups() {
  return (await (await request(MY_GROUPS_PATH)).json()).groups;
}

/** Grupos que he creado (administrador): [{ id, name, keyVersion, createdAt, members }]. */
export async function listAdminGroups() {
  return (await (await request(ADMIN_GROUPS_PATH)).json()).groups;
}

/**
 * Crea un grupo. `members` = [{ id, wrappedKey }] con todos los miembros,
 * quien lo crea incluido (envolverClaveParaMiembros). Devuelve el grupo
 * creado, sin envolturas.
 */
export async function createGroup({ name, members }) {
  const response = await request(ADMIN_GROUPS_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, members: members.map(({ id, wrappedKey }) => ({ id, wrappedKey })) }),
  });
  // La carga de grupos de la sesión ya no incluye el grupo nuevo: se
  // descarta para que «Mis grupos» y «Mis tarjetas» lo vean en la siguiente.
  setGroupKeysLoad(null);
  return response.json();
}

export async function deleteGroup(id) {
  await request(`${ADMIN_GROUPS_PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

const contractPath = (base, groupId) => `${base}/${encodeURIComponent(groupId)}/contract`;

/**
 * Envía el contrato cifrado del grupo (paso 15). `datos` es lo que devuelve
 * cifrarContrato: { contract: { iv, ciphertext }, wrappedKey, wrappedKeyIv,
 * keyVersion, hash }. Solo se envían esos campos. Devuelve
 * { groupId, hash, keyVersion, createdAt }.
 */
export async function createContract(groupId, { contract, wrappedKey, wrappedKeyIv, keyVersion, hash }) {
  const response = await request(contractPath(ADMIN_GROUPS_PATH, groupId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contract: { iv: contract.iv, ciphertext: contract.ciphertext }, wrappedKey, wrappedKeyIv, keyVersion, hash,
    }),
  });
  return response.json();
}

/** Contrato cifrado de uno de mis grupos; 404 «Contrato no encontrado» si no hay o no soy miembro. */
export async function getContract(groupId) {
  return (await request(contractPath(MY_GROUPS_PATH, groupId))).json();
}

/**
 * Descarga el contrato del grupo: lo pide, lo abre con la K_G de la sesión
 * (abrirContrato comprueba h_C) y lo guarda como contrato-grupo-<G>.md con
 * un enlace temporal. La URL blob: se revoca al terminar. Devuelve la huella
 * de h_C en hexadecimal. El texto no se escribe en la consola, el
 * almacenamiento ni la URL, ni se interpreta como HTML.
 *
 * Sin K_G en la sesión, o si la apertura falla, lanza ContratoError.
 * `entorno` permite cambiar document y URL en los tests.
 */
export async function descargarContrato(groupId, { document = globalThis.document, URL = globalThis.URL } = {}) {
  const datos = await getContract(groupId);
  const K_G = getGroupKey(groupId);
  if (!K_G) throw new ContratoError();
  const texto = await abrirContrato(K_G, groupId, datos);

  const url = URL.createObjectURL(new Blob([texto], { type: 'text/markdown;charset=utf-8' }));
  try {
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `contrato-grupo-${groupId}.md`;
    enlace.rel = 'noopener';
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return huellaHex(datos.hash);
}
