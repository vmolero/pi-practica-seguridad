import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ForbiddenError } from './admin-users.js';
import { SessionExpiredError } from './http.js';
import {
  GROUPS_CONNECTION_ERROR, GROUPS_FORBIDDEN_MESSAGE, createGroup, deleteGroup, listAdminGroups, listMyGroups,
} from './groups.js';
import { clearSession, getToken, setToken } from './session.js';

const originalFetch = globalThis.fetch;
let calls;

// fetch simulado: responde lo que diga `reply` y guarda cada llamada.
function stubFetch(reply) {
  globalThis.fetch = async (path, options) => {
    calls.push({ path, options });
    const { status = 200, body } = typeof reply === 'function' ? reply(path, options) : reply;
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
}

describe('api/groups', () => {
  beforeEach(() => {
    calls = [];
    setToken('jwt-de-prueba');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearSession();
  });

  it('listMyGroups pide /api/private/groups con el token', async () => {
    stubFetch({ body: { groups: [{ id: 1, name: 'G' }] } });
    assert.deepEqual(await listMyGroups(), [{ id: 1, name: 'G' }]);
    assert.equal(calls[0].path, '/api/private/groups');
    assert.equal(new Headers(calls[0].options.headers).get('Authorization'), 'Bearer jwt-de-prueba');
  });

  it('createGroup envía solo name y members { id, wrappedKey } en JSON', async () => {
    stubFetch({ status: 201, body: { id: 3 } });
    const members = [{ id: 2, wrappedKey: 'w2', K_U: 'no se envía' }, { id: 5, wrappedKey: 'w5' }];
    assert.deepEqual(await createGroup({ name: 'G', members, extra: 'x' }), { id: 3 });
    assert.equal(calls[0].path, '/api/private/admin/groups');
    assert.equal(calls[0].options.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].options.body), { name: 'G', members: [{ id: 2, wrappedKey: 'w2' }, { id: 5, wrappedKey: 'w5' }] });
  });

  it('deleteGroup codifica el id en la ruta', async () => {
    stubFetch({ status: 204 });
    await deleteGroup('1/../users');
    assert.equal(calls[0].path, '/api/private/admin/groups/1%2F..%2Fusers');
    assert.equal(calls[0].options.method, 'DELETE');
  });

  it('401 → SessionExpiredError y se borra la sesión', async () => {
    stubFetch({ status: 401, body: { error: 'Token inválido' } });
    await assert.rejects(listMyGroups(), SessionExpiredError);
    assert.equal(getToken(), null);
  });

  it('403 → ForbiddenError con el mensaje de grupos', async () => {
    stubFetch({ status: 403, body: { error: 'Acceso denegado' } });
    await assert.rejects(listAdminGroups(), (error) => error instanceof ForbiddenError && error.message === GROUPS_FORBIDDEN_MESSAGE);
  });

  it('400, 404 y 409 muestran el mensaje del servidor', async () => {
    for (const [status, error] of [[400, 'Datos de grupo no válidos'], [404, 'Grupo no encontrado'], [409, 'El usuario pertenece a algún grupo']]) {
      stubFetch({ status, body: { error } });
      await assert.rejects(createGroup({ name: 'G', members: [{ id: 2, wrappedKey: 'w' }] }), new RegExp(error));
    }
  });

  it('500 o fallo de red → mensaje genérico, sin detalles internos', async () => {
    stubFetch({ status: 500, body: { error: 'stack trace' } });
    await assert.rejects(listMyGroups(), { message: GROUPS_CONNECTION_ERROR });
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(listMyGroups(), { message: GROUPS_CONNECTION_ERROR });
  });
});
