// Grupos de usuarios (paso 12). Sin criptografía: la clave de grupo K_G
// llega en el paso 13.

import { ForbiddenError } from './admin-users.js';
import { SessionExpiredError, apiFetch } from './http.js';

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

/** Grupos a los que pertenezco: [{ id, name, createdBy: { id, name }, members }]. */
export async function listMyGroups() {
  return (await (await request(MY_GROUPS_PATH)).json()).groups;
}

/** Grupos que he creado (administrador): [{ id, name, keyVersion, createdAt, members }]. */
export async function listAdminGroups() {
  return (await (await request(ADMIN_GROUPS_PATH)).json()).groups;
}

/**
 * Crea un grupo. `memberIds` son los otros miembros: el servidor añade
 * siempre a quien lo crea. Devuelve el grupo creado.
 */
export async function createGroup({ name, memberIds }) {
  const response = await request(ADMIN_GROUPS_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, memberIds }),
  });
  return response.json();
}

export async function deleteGroup(id) {
  await request(`${ADMIN_GROUPS_PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
