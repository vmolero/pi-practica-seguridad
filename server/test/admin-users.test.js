import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { createCardRepository } from '../src/infrastructure/database/card-repository.js';
import {
  encryptedTestCard, getTestUserKeys, loginKeyFor, TEST_SIGNING_PUBLIC_KEY_PEM, weakPublicKey,
} from './helpers.js';
import { importarClaveServidor, verificarClavePublica } from '../../client/src/security/certificados.js';
import { startTestServer } from './test-app.js';

const USERS_PATH = '/api/private/admin/users';
const FORBIDDEN = { error: 'Acceso denegado' };
const INVALID = { error: 'Datos de usuario no válidos' };
const NOT_FOUND = { error: 'Usuario no encontrado' };
const DUPLICATE = { error: 'Ya existe un usuario con ese email' };
const SELF_DELETION = { error: 'No puedes eliminar tu propia cuenta' };

const KEYS = await getTestUserKeys();
const NEW_USER_LOGIN_KEY = await loginKeyFor('inicial123');
const NEW_USER = { name: 'Ana Pérez', email: ' Ana@Empresa.com ', loginKey: NEW_USER_LOGIN_KEY, ...KEYS };
const EMPLOYEE_LOGIN_KEY = await loginKeyFor('demo1234');
const ADMIN_LOGIN_KEY = await loginKeyFor('admin1234');

// Cliente HTTP mínimo contra un servidor de pruebas.
function createClient(server) {
  async function login(email, loginKey) {
    const response = await fetch(`${server.baseUrl}/api/public/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, loginKey }),
    });
    return { status: response.status, token: response.ok ? (await response.json()).token : null };
  }

  function request(method, path, { token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(`${server.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  return {
    login,
    request,
    adminToken: async () => (await login('admin@empresa.com', ADMIN_LOGIN_KEY)).token,
    employeeToken: async () => (await login('empleado@empresa.com', EMPLOYEE_LOGIN_KEY)).token,
  };
}

async function expectResponse(responsePromise, status, body) {
  const response = await responsePromise;
  assert.equal(response.status, status);
  if (body !== undefined) assert.deepEqual(await response.json(), body);
  return response;
}

async function listUsers(client, token) {
  const response = await client.request('GET', USERS_PATH, { token });
  return (await response.json()).users;
}

describe('administración de usuarios: acceso', () => {
  let server;
  let client;

  before(async () => {
    server = await startTestServer();
    client = createClient(server);
  });

  after(() => server.close());

  it('responde 401 sin token', async () => {
    await expectResponse(client.request('GET', USERS_PATH), 401, { error: 'No autenticado' });
  });

  it('responde 403 a un empleado que pide la lista', async () => {
    await expectResponse(client.request('GET', USERS_PATH, { token: await client.employeeToken() }), 403, FORBIDDEN);
  });

  it('responde 403 a un empleado que intenta crear un usuario y no lo crea', async () => {
    await expectResponse(
      client.request('POST', USERS_PATH, { token: await client.employeeToken(), body: NEW_USER }),
      403,
      FORBIDDEN,
    );
    const emails = (await listUsers(client, await client.adminToken())).map((user) => user.email);
    assert.equal(emails.includes('ana@empresa.com'), false);
  });

  it('responde 403, no 400, a un empleado que envía JSON ilegible', async () => {
    await expectResponse(
      client.request('POST', USERS_PATH, { token: await client.employeeToken(), body: '{roto' }),
      403,
      FORBIDDEN,
    );
  });

  it('lista los usuarios ordenados por id, sin sal, hash ni claves', async () => {
    const response = await expectResponse(client.request('GET', USERS_PATH, { token: await client.adminToken() }), 200);
    const { users } = await response.json();
    assert.deepEqual(users.map((user) => user.email), ['empleado@empresa.com', 'admin@empresa.com']);
    for (const user of users) {
      assert.deepEqual(Object.keys(user).sort(), ['email', 'id', 'isAdmin', 'name']);
    }
    assert.deepEqual(users.map((user) => user.isAdmin), [false, true]);
  });
});

describe('administración de usuarios: operaciones', () => {
  let server;
  let client;
  let adminToken;

  beforeEach(async () => {
    server = await startTestServer();
    client = createClient(server);
    adminToken = await client.adminToken();
  });

  afterEach(() => server.close());

  async function findUser(email) {
    return (await listUsers(client, adminToken)).find((user) => user.email === email);
  }

  it('da de alta un empleado con el email normalizado y puede iniciar sesión', async () => {
    const response = await expectResponse(client.request('POST', USERS_PATH, { token: adminToken, body: NEW_USER }), 201);
    const created = await response.json();
    assert.deepEqual(Object.keys(created).sort(), ['email', 'id', 'isAdmin', 'name']);
    assert.equal(created.email, 'ana@empresa.com');
    assert.equal(created.name, 'Ana Pérez');
    assert.equal(created.isAdmin, false);
    assert.equal((await client.login('ana@empresa.com', NEW_USER_LOGIN_KEY)).status, 200);
    // La fila guarda sal y hash (nunca la clave de login) y las claves tal como llegaron.
    const row = await server.knex('USER').where({ email: 'ana@empresa.com' }).first();
    assert.ok(row.loginKeySalt);
    assert.ok(row.loginKeyHash);
    assert.notEqual(row.loginKeyHash, NEW_USER_LOGIN_KEY);
    assert.equal('password' in row, false);
    assert.equal(JSON.stringify(created).includes('loginKey'), false);
    assert.equal(row.publicKey, KEYS.publicKey);
    assert.equal(row.encryptedPrivateKey, KEYS.encryptedPrivateKey);
    assert.equal(row.privateKeyIv, KEYS.privateKeyIv);
  });

  it('da de alta otro administrador que puede acceder al panel', async () => {
    const body = { ...NEW_USER, isAdmin: true };
    const created = await (await expectResponse(client.request('POST', USERS_PATH, { token: adminToken, body }), 201)).json();
    assert.equal(created.isAdmin, true);
    const { token } = await client.login('ana@empresa.com', NEW_USER_LOGIN_KEY);
    await expectResponse(client.request('GET', USERS_PATH, { token }), 200);
  });

  it('responde 409 a un email repetido aunque cambien las mayúsculas', async () => {
    const body = { ...NEW_USER, email: 'ADMIN@empresa.com' };
    await expectResponse(client.request('POST', USERS_PATH, { token: adminToken, body }), 409, DUPLICATE);
    assert.equal((await listUsers(client, adminToken)).length, 2);
  });

  it('responde 400 a altas no válidas sin crear nada', async () => {
    const { loginKey: _loginKey, ...withoutLoginKey } = NEW_USER;
    const { publicKey: _publicKey, ...withoutPublicKey } = NEW_USER;
    const { encryptedPrivateKey: _encrypted, ...withoutEncryptedKey } = NEW_USER;
    const { privateKeyIv: _iv, ...withoutIv } = NEW_USER;
    const invalidBodies = [
      withoutLoginKey,
      { ...withoutLoginKey, password: 'inicial123' }, // como en los pasos anteriores
      { ...NEW_USER, password: 'inicial123' },
      { ...NEW_USER, loginKey: Buffer.alloc(15, 1).toString('base64') },
      withoutPublicKey,
      withoutEncryptedKey,
      withoutIv,
      { ...NEW_USER, publicKey: weakPublicKey() },
      { ...NEW_USER, privateKeyIv: Buffer.alloc(12, 1).toString('base64') },
      { ...NEW_USER, email: 'ana.empresa.com' },
      { ...NEW_USER, isAdmin: 'sí' },
      '{roto',
    ];
    for (const body of invalidBodies) {
      await expectResponse(client.request('POST', USERS_PATH, { token: adminToken, body }), 400, INVALID);
    }
    assert.equal((await listUsers(client, adminToken)).length, 2);
  });

  it('renombra un usuario quitando los espacios de los extremos', async () => {
    const employee = await findUser('empleado@empresa.com');
    const response = await expectResponse(
      client.request('PATCH', `${USERS_PATH}/${employee.id}`, { token: adminToken, body: { name: '  Ana García ' } }),
      200,
    );
    assert.deepEqual(await response.json(), { ...employee, name: 'Ana García' });
    assert.equal((await findUser('empleado@empresa.com')).name, 'Ana García');
  });

  it('responde 400 a un cambio que incluye algo más que el nombre y no cambia nada', async () => {
    const employee = await findUser('empleado@empresa.com');
    await expectResponse(
      client.request('PATCH', `${USERS_PATH}/${employee.id}`, { token: adminToken, body: { name: 'Ana', isAdmin: true } }),
      400,
      INVALID,
    );
    assert.deepEqual(await findUser('empleado@empresa.com'), employee);
  });

  it('responde 404 al renombrar un id inexistente o no numérico', async () => {
    const body = { name: 'Nadie' };
    await expectResponse(client.request('PATCH', `${USERS_PATH}/9999`, { token: adminToken, body }), 404, NOT_FOUND);
    await expectResponse(client.request('PATCH', `${USERS_PATH}/abc`, { token: adminToken, body }), 404, NOT_FOUND);
  });

  it('elimina un empleado, que ya no puede iniciar sesión', async () => {
    const employee = await findUser('empleado@empresa.com');
    const response = await expectResponse(client.request('DELETE', `${USERS_PATH}/${employee.id}`, { token: adminToken }), 204);
    assert.equal(await response.text(), '');
    assert.equal(await findUser('empleado@empresa.com'), undefined);
    assert.equal((await client.login('empleado@empresa.com', EMPLOYEE_LOGIN_KEY)).status, 401);
  });

  it('al eliminar un usuario borra sus tarjetas y no toca las de otros', async () => {
    const { knex } = server;
    const cards = createCardRepository(knex);
    const admin = await findUser('admin@empresa.com');
    const employee = await findUser('empleado@empresa.com');
    const { publicKey } = await getTestUserKeys();
    const card = () => encryptedTestCard(publicKey);
    const owned = [await cards.createForOwner(employee.id, await card()), await cards.createForOwner(employee.id, await card())];
    const adminCard = await cards.createForOwner(admin.id, await card());

    await expectResponse(client.request('DELETE', `${USERS_PATH}/${employee.id}`, { token: adminToken }), 204);

    for (const { id } of owned) assert.equal(await knex('CARD').where({ id }).first(), undefined);
    assert.equal((await knex('USER_CARD').where({ userId: employee.id })).length, 0);
    assert.deepEqual((await cards.listForUser(admin.id)).map(({ id }) => id), [adminCard.id]);
  });

  it('responde 404 al eliminar un id inexistente', async () => {
    await expectResponse(client.request('DELETE', `${USERS_PATH}/9999`, { token: adminToken }), 404, NOT_FOUND);
  });

  it('impide que un administrador se elimine a sí mismo', async () => {
    const admin = await findUser('admin@empresa.com');
    await expectResponse(client.request('DELETE', `${USERS_PATH}/${admin.id}`, { token: adminToken }), 400, SELF_DELETION);
    assert.ok(await findUser('admin@empresa.com'));
  });

  it('responde 403 a un administrador eliminado cuyo token aún no ha caducado', async () => {
    await client.request('POST', USERS_PATH, { token: adminToken, body: { ...NEW_USER, isAdmin: true } });
    const { token: secondAdminToken } = await client.login('ana@empresa.com', NEW_USER_LOGIN_KEY);
    const admin = await findUser('admin@empresa.com');

    await expectResponse(client.request('DELETE', `${USERS_PATH}/${admin.id}`, { token: secondAdminToken }), 204);
    await expectResponse(client.request('GET', USERS_PATH, { token: adminToken }), 403, FORBIDDEN);
  });
});

describe('claves públicas certificadas (paso 11)', () => {
  const KEYS_PATH = '/api/private/admin/public-keys';
  const INVALID_IDS = { error: 'Lista de usuarios no válida' };
  let server;
  let client;
  let K_S;

  before(async () => {
    server = await startTestServer();
    client = createClient(server);
    K_S = await importarClaveServidor(TEST_SIGNING_PUBLIC_KEY_PEM);
  });

  after(() => server.close());

  const seededIds = async () => (await server.knex('USER').select('id').orderBy('id')).map((row) => row.id);

  it('responde 401 sin token o con un token no válido', async () => {
    await expectResponse(client.request('GET', `${KEYS_PATH}?ids=1`), 401);
    await expectResponse(client.request('GET', `${KEYS_PATH}?ids=1`, { token: 'no.es.valido' }), 401);
  });

  it('responde 403 a un empleado y no devuelve claves', async () => {
    const ids = (await seededIds()).join(',');
    await expectResponse(client.request('GET', `${KEYS_PATH}?ids=${ids}`, { token: await client.employeeToken() }), 403, FORBIDDEN);
  });

  it('devuelve id, email, publicKey y certificate, y cada certificado verifica con K_S', async () => {
    const ids = await seededIds();
    const response = await expectResponse(
      client.request('GET', `${KEYS_PATH}?ids=${ids.join(',')}`, { token: await client.adminToken() }),
      200,
    );
    const { keys } = await response.json();
    assert.deepEqual(keys.map((key) => key.id), ids);
    for (const key of keys) {
      assert.deepEqual(Object.keys(key).sort(), ['certificate', 'email', 'id', 'publicKey']);
      await verificarClavePublica(K_S, key);
    }
  });

  it('no incluye sal, hash ni clave privada cifrada', async () => {
    const ids = (await seededIds()).join(',');
    const response = await client.request('GET', `${KEYS_PATH}?ids=${ids}`, { token: await client.adminToken() });
    const text = await response.text();
    for (const secret of ['loginKeySalt', 'loginKeyHash', 'encryptedPrivateKey', 'privateKeyIv']) {
      assert.equal(text.includes(secret), false, secret);
    }
    const rows = await server.knex('USER').select('loginKeyHash', 'encryptedPrivateKey');
    for (const row of rows) {
      assert.equal(text.includes(row.loginKeyHash), false);
      assert.equal(text.includes(row.encryptedPrivateKey), false);
    }
  });

  it('omite ids inexistentes y usuarios sin certificado', async () => {
    const [employeeId] = await seededIds();
    await server.knex('USER').insert({ name: 'Sin certificado', email: 'sin@empresa.com', isAdmin: false, ...KEYS });
    const { id: uncertifiedId } = await server.knex('USER').where({ email: 'sin@empresa.com' }).first();
    const response = await client.request(
      'GET',
      `${KEYS_PATH}?ids=${employeeId},${uncertifiedId},99999`,
      { token: await client.adminToken() },
    );
    assert.deepEqual((await response.json()).keys.map((key) => key.id), [employeeId]);
  });

  it('responde 400 a listas mal formadas', async () => {
    const token = await client.adminToken();
    const tooMany = Array.from({ length: 51 }, (_, i) => i + 1).join(',');
    for (const query of ['', '?ids=', '?ids=1,1', '?ids=abc', '?ids=1&ids=2', `?ids=${tooMany}`, "?ids=1%27%20OR%201%3D1"]) {
      await expectResponse(client.request('GET', `${KEYS_PATH}${query}`, { token }), 400, INVALID_IDS);
    }
  });

  it('un usuario dado de alta por el panel queda certificado', async () => {
    const token = await client.adminToken();
    const created = await (await expectResponse(
      client.request('POST', USERS_PATH, { token, body: { ...NEW_USER, email: 'certificada@empresa.com' } }),
      201,
    )).json();
    const { keys } = await (await client.request('GET', `${KEYS_PATH}?ids=${created.id}`, { token })).json();
    assert.equal(keys.length, 1);
    const K_U = await verificarClavePublica(K_S, keys[0]);
    assert.equal(K_U.algorithm.name, 'RSA-OAEP');
  });

  it('renombrar a un usuario no invalida su certificado (el nombre no forma parte de M_U)', async () => {
    const token = await client.adminToken();
    const created = await (await expectResponse(
      client.request('POST', USERS_PATH, { token, body: { ...NEW_USER, email: 'renombrada@empresa.com' } }),
      201,
    )).json();
    await expectResponse(
      client.request('PATCH', `${USERS_PATH}/${created.id}`, { token, body: { name: 'Otro nombre' } }),
      200,
    );
    const { keys } = await (await client.request('GET', `${KEYS_PATH}?ids=${created.id}`, { token })).json();
    await verificarClavePublica(K_S, keys[0]);
  });

  it('detecta una clave pública cambiada directamente en la base de datos', async () => {
    const token = await client.adminToken();
    const [employeeId] = await seededIds();
    const admin = await server.knex('USER').where({ email: 'admin@empresa.com' }).first();
    // Ataque: alguien con acceso a la BD pone la clave del administrador en el empleado.
    await server.knex('USER').where({ id: employeeId }).update({ publicKey: admin.publicKey });
    const { keys } = await (await client.request('GET', `${KEYS_PATH}?ids=${employeeId}`, { token })).json();
    await assert.rejects(verificarClavePublica(K_S, keys[0]), /no está certificada/);
  });
});
