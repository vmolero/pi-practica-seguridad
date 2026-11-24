// Tests HTTP de los grupos de usuarios (paso 12): todos los escenarios de la
// spec grupos-usuarios y el 409 al borrar a un miembro.

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { getTestUserKeys, loginKeyFor } from './helpers.js';
import { createClient, expectResponse } from './http-client.js';
import { startTestServer } from './test-app.js';

const ADMIN_GROUPS = '/api/private/admin/groups';
const MY_GROUPS = '/api/private/groups';
const USERS_PATH = '/api/private/admin/users';
const FORBIDDEN = { error: 'Acceso denegado' };
const INVALID = { error: 'Datos de grupo no válidos' };
const INVALID_MEMBERS = { error: 'Algún miembro no existe o no tiene clave certificada' };
const NOT_FOUND = { error: 'Grupo no encontrado' };
const IN_GROUP = { error: 'El usuario pertenece a algún grupo' };

const KEYS = await getTestUserKeys();

describe('grupos de usuarios (paso 12)', () => {
  let server;
  let client;
  let tokens;
  let ids;

  // Alta por la API, como lo haría el panel; devuelve el id.
  async function createUser(adminToken, { name, email, password, isAdmin = false }) {
    const body = { name, email, isAdmin, loginKey: await loginKeyFor(password), ...KEYS };
    const response = await expectResponse(client.request('POST', USERS_PATH, { token: adminToken, body }), 201);
    return (await response.json()).id;
  }

  const createGroup = (token, body) => client.request('POST', ADMIN_GROUPS, { token, body });
  const groupCount = async () => (await server.knex('USER_GROUP').count({ n: 'id' }).first()).n;

  before(async () => {
    server = await startTestServer();
    client = createClient(server);
    const admin = await client.adminToken();
    ids = {
      admin: (await server.knex('USER').where({ email: 'admin@empresa.com' }).first()).id,
      employee: (await server.knex('USER').where({ email: 'empleado@empresa.com' }).first()).id,
      ana: await createUser(admin, { name: 'Ana', email: 'ana@empresa.com', password: 'ana-12345' }),
      outsider: await createUser(admin, { name: 'Ajeno', email: 'ajeno@empresa.com', password: 'ajeno-12345' }),
      admin2: await createUser(admin, { name: 'Admin Dos', email: 'admin2@empresa.com', password: 'admin2-12345', isAdmin: true }),
    };
    const [{ id: uncertified }] = await server.knex('USER')
      .insert({ name: 'Sin certificado', email: 'sin@empresa.com', isAdmin: false, ...KEYS })
      .returning('id');
    ids.uncertified = uncertified;
    tokens = {
      admin,
      employee: await client.employeeToken(),
      ana: await client.loginAs('ana@empresa.com', 'ana-12345'),
      outsider: await client.loginAs('ajeno@empresa.com', 'ajeno-12345'),
      admin2: await client.loginAs('admin2@empresa.com', 'admin2-12345'),
    };
  });

  beforeEach(() => server.knex('USER_GROUP').del());

  after(() => server.close());

  describe('autenticación y rol', () => {
    it('responde 401 sin token o con un token no válido', async () => {
      await expectResponse(client.request('GET', MY_GROUPS), 401);
      await expectResponse(client.request('GET', ADMIN_GROUPS), 401);
      await expectResponse(createGroup(undefined, { name: 'G', memberIds: [ids.employee] }), 401);
      await expectResponse(client.request('GET', MY_GROUPS, { token: 'no.es.valido' }), 401);
      assert.equal(await groupCount(), 0);
    });

    it('responde 403 a un empleado en las rutas de administración y no crea nada', async () => {
      await expectResponse(client.request('GET', ADMIN_GROUPS, { token: tokens.employee }), 403, FORBIDDEN);
      await expectResponse(createGroup(tokens.employee, { name: 'G', memberIds: [ids.ana] }), 403, FORBIDDEN);
      assert.equal(await groupCount(), 0);
    });

    it('responde 403, no 400, a un empleado que envía JSON ilegible', async () => {
      await expectResponse(createGroup(tokens.employee, '{no es json'), 403, FORBIDDEN);
    });
  });

  describe('alta', () => {
    it('crea el grupo con el creador y los miembros, ordenados por id', async () => {
      const response = await expectResponse(createGroup(tokens.admin, { name: '  Viajes ', memberIds: [ids.ana, ids.employee] }), 201);
      const group = await response.json();
      assert.deepEqual(Object.keys(group).sort(), ['createdAt', 'id', 'keyVersion', 'members', 'name']);
      assert.equal(group.name, 'Viajes');
      assert.equal(group.keyVersion, 1);
      assert.deepEqual(group.members.map((member) => member.id), [ids.admin, ids.employee, ids.ana].sort((a, b) => a - b));
      for (const member of group.members) assert.deepEqual(Object.keys(member).sort(), ['email', 'id', 'name']);
    });

    it('si el creador viene en memberIds aparece una sola vez', async () => {
      const group = await (await expectResponse(createGroup(tokens.admin, { name: 'G', memberIds: [ids.admin, ids.ana] }), 201)).json();
      assert.equal(group.members.filter((member) => member.id === ids.admin).length, 1);
      assert.equal(group.members.length, 2);
    });

    it('responde 400 si el único miembro es el propio creador', async () => {
      await expectResponse(createGroup(tokens.admin, { name: 'G', memberIds: [ids.admin] }), 400, INVALID);
      assert.equal(await groupCount(), 0);
    });

    it('responde 400 a datos mal formados sin crear nada', async () => {
      const tooMany = Array.from({ length: 50 }, (_, i) => i + 1);
      const bodies = [
        { name: '   ', memberIds: [ids.ana] },
        { name: 'x'.repeat(101), memberIds: [ids.ana] },
        { name: 'G', memberIds: [] },
        { name: 'G', memberIds: [ids.ana, ids.ana] },
        { name: 'G', memberIds: [String(ids.ana)] },
        { name: 'G', memberIds: tooMany },
        { name: 'G', memberIds: ids.ana },
        { name: 'G', memberIds: [ids.ana], createdBy: ids.admin2 },
        { name: 'G', memberIds: [ids.ana], keyVersion: 9 },
        [ids.ana],
        '{no es json',
      ];
      for (const body of bodies) {
        await expectResponse(createGroup(tokens.admin, body), 400, INVALID);
      }
      assert.equal(await groupCount(), 0);
    });

    it('responde 400 si un miembro no existe o no tiene clave certificada, sin crear nada', async () => {
      await expectResponse(createGroup(tokens.admin, { name: 'G', memberIds: [ids.ana, 99999] }), 400, INVALID_MEMBERS);
      await expectResponse(createGroup(tokens.admin, { name: 'G', memberIds: [ids.ana, ids.uncertified] }), 400, INVALID_MEMBERS);
      assert.equal(await groupCount(), 0);
      assert.deepEqual(await server.knex('GROUP_MEMBER'), []);
    });
  });

  describe('lo que ve cada uno', () => {
    it('cada administrador solo ve los grupos que ha creado', async () => {
      await expectResponse(createGroup(tokens.admin, { name: 'Del primero', memberIds: [ids.ana] }), 201);
      await expectResponse(createGroup(tokens.admin2, { name: 'Del segundo', memberIds: [ids.employee] }), 201);
      const mine = await (await client.request('GET', ADMIN_GROUPS, { token: tokens.admin })).json();
      const theirs = await (await client.request('GET', ADMIN_GROUPS, { token: tokens.admin2 })).json();
      assert.deepEqual(mine.groups.map((group) => group.name), ['Del primero']);
      assert.deepEqual(theirs.groups.map((group) => group.name), ['Del segundo']);
    });

    it('un miembro ve sus grupos con el creador y los miembros', async () => {
      const created = await (await createGroup(tokens.admin, { name: 'Viajes', memberIds: [ids.ana, ids.employee] })).json();
      const { groups } = await (await expectResponse(client.request('GET', MY_GROUPS, { token: tokens.ana }), 200)).json();
      assert.deepEqual(groups, [{
        id: created.id,
        name: 'Viajes',
        createdBy: { id: ids.admin, name: 'Administrador de prueba' },
        members: created.members,
      }]);
    });

    it('el creador también ve el grupo en «Mis grupos»', async () => {
      await createGroup(tokens.admin, { name: 'Viajes', memberIds: [ids.ana] });
      const { groups } = await (await client.request('GET', MY_GROUPS, { token: tokens.admin })).json();
      assert.deepEqual(groups.map((group) => group.name), ['Viajes']);
    });

    it('un usuario que no es miembro no ve el grupo', async () => {
      await createGroup(tokens.admin, { name: 'Viajes', memberIds: [ids.ana] });
      await expectResponse(client.request('GET', MY_GROUPS, { token: tokens.outsider }), 200, { groups: [] });
    });

    it('la respuesta no contiene rol ni material de claves', async () => {
      await createGroup(tokens.admin, { name: 'Viajes', memberIds: [ids.ana, ids.employee] });
      for (const [token, path] of [[tokens.ana, MY_GROUPS], [tokens.admin, ADMIN_GROUPS]]) {
        const text = await (await client.request('GET', path, { token })).text();
        for (const field of ['isAdmin', 'publicKey', 'publicKeyCertificate', 'loginKeySalt', 'loginKeyHash', 'encryptedPrivateKey', 'privateKeyIv']) {
          assert.equal(text.includes(field), false, `${path}: ${field}`);
        }
        assert.equal(text.includes(KEYS.publicKey), false);
      }
    });
  });

  describe('borrado', () => {
    it('el creador borra su grupo y desaparece para todos', async () => {
      const { id } = await (await createGroup(tokens.admin, { name: 'Viajes', memberIds: [ids.ana] })).json();
      const response = await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${id}`, { token: tokens.admin }), 204);
      assert.equal(await response.text(), '');
      await expectResponse(client.request('GET', MY_GROUPS, { token: tokens.ana }), 200, { groups: [] });
      await expectResponse(client.request('GET', ADMIN_GROUPS, { token: tokens.admin }), 200, { groups: [] });
    });

    it('otro administrador recibe 404, igual que con un id inexistente, y el grupo sigue', async () => {
      const { id } = await (await createGroup(tokens.admin, { name: 'Viajes', memberIds: [ids.ana] })).json();
      await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${id}`, { token: tokens.admin2 }), 404, NOT_FOUND);
      await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/99999`, { token: tokens.admin2 }), 404, NOT_FOUND);
      assert.equal(await groupCount(), 1);
    });

    it('responde 404 a ids no válidos', async () => {
      for (const id of ['abc', '0', '-1', '1.5', '1%20OR%201%3D1']) {
        await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${id}`, { token: tokens.admin }), 404, NOT_FOUND);
      }
    });

    it('un empleado miembro recibe 403 y el grupo sigue', async () => {
      const { id } = await (await createGroup(tokens.admin, { name: 'Viajes', memberIds: [ids.employee] })).json();
      await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${id}`, { token: tokens.employee }), 403, FORBIDDEN);
      assert.equal(await groupCount(), 1);
    });
  });

  describe('borrar usuarios que pertenecen a grupos', () => {
    it('responde 409 al borrar a un miembro o al creador; sin grupo ya se puede', async () => {
      const { id } = await (await createGroup(tokens.admin, { name: 'Viajes', memberIds: [ids.outsider] })).json();
      await expectResponse(client.request('DELETE', `${USERS_PATH}/${ids.outsider}`, { token: tokens.admin }), 409, IN_GROUP);
      await expectResponse(client.request('DELETE', `${USERS_PATH}/${ids.admin}`, { token: tokens.admin2 }), 409, IN_GROUP);
      assert.ok(await server.knex('USER').where({ id: ids.outsider }).first());

      await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${id}`, { token: tokens.admin }), 204);
      await expectResponse(client.request('DELETE', `${USERS_PATH}/${ids.outsider}`, { token: tokens.admin }), 204);
    });
  });
});
