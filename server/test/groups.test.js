// Tests HTTP de los grupos de usuarios (pasos 12 y 13): los escenarios de las
// specs grupos-usuarios y clave-grupo y el 409 al borrar a un miembro.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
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
const INVALID_KEYS = { error: 'Alguna clave de grupo envuelta no es válida' };
const NOT_FOUND = { error: 'Grupo no encontrado' };
const IN_GROUP = { error: 'El usuario pertenece a algún grupo' };

const KEYS = await getTestUserKeys();

// Envoltura de K_G de prueba: bytes aleatorios del tamaño del módulo RSA de
// las claves de prueba (2048 bits). El servidor no puede distinguirla de una real.
const wrapped = (bytes = 256) => randomBytes(bytes).toString('base64');
// Cuerpo del alta: el creador y los demás, cada uno con su envoltura.
const body = (creatorId, name, otherIds) => ({
  name,
  members: [creatorId, ...otherIds].map((id) => ({ id, wrappedKey: wrapped() })),
});

describe('grupos de usuarios y clave de grupo (pasos 12 y 13)', () => {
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
      await expectResponse(createGroup(undefined, body(ids.admin, 'G', [ids.employee])), 401);
      await expectResponse(client.request('GET', MY_GROUPS, { token: 'no.es.valido' }), 401);
      assert.equal(await groupCount(), 0);
    });

    it('responde 403 a un empleado en las rutas de administración y no crea nada', async () => {
      await expectResponse(client.request('GET', ADMIN_GROUPS, { token: tokens.employee }), 403, FORBIDDEN);
      await expectResponse(createGroup(tokens.employee, body(ids.employee, 'G', [ids.ana])), 403, FORBIDDEN);
      assert.equal(await groupCount(), 0);
    });

    it('responde 403, no 400, a un empleado que envía JSON ilegible', async () => {
      await expectResponse(createGroup(tokens.employee, '{no es json'), 403, FORBIDDEN);
    });
  });

  describe('alta', () => {
    it('crea el grupo con el creador y los miembros, ordenados por id', async () => {
      const response = await expectResponse(createGroup(tokens.admin, body(ids.admin, '  Viajes ', [ids.ana, ids.employee])), 201);
      const group = await response.json();
      assert.deepEqual(Object.keys(group).sort(), ['createdAt', 'hasContract', 'id', 'keyVersion', 'members', 'name']);
      assert.equal(group.name, 'Viajes');
      assert.equal(group.keyVersion, 1);
      assert.deepEqual(group.members.map((member) => member.id), [ids.admin, ids.employee, ids.ana].sort((a, b) => a - b));
      for (const member of group.members) assert.deepEqual(Object.keys(member).sort(), ['email', 'id', 'name']);
    });

    it('responde 400 si el creador no está entre los miembros', async () => {
      await expectResponse(createGroup(tokens.admin, body(ids.ana, 'G', [ids.employee])), 400, INVALID);
      assert.equal(await groupCount(), 0);
    });

    it('responde 400 si el único miembro es el propio creador', async () => {
      await expectResponse(createGroup(tokens.admin, { name: 'G', members: [{ id: ids.admin, wrappedKey: wrapped() }] }), 400, INVALID);
      assert.equal(await groupCount(), 0);
    });

    it('responde 400 a datos mal formados sin crear nada', async () => {
      const valid = () => body(ids.admin, 'G', [ids.ana]);
      const withMember = (member) => ({ name: 'G', members: [{ id: ids.admin, wrappedKey: wrapped() }, member] });
      const tooMany = body(ids.admin, 'G', Array.from({ length: 50 }, (_, i) => i + 1000));
      const bodies = [
        { ...valid(), name: '   ' },
        { ...valid(), name: 'x'.repeat(101) },
        { name: 'G', members: [] },
        { name: 'G', memberIds: [ids.ana] },
        { ...valid(), memberIds: [ids.ana] },
        { ...valid(), createdBy: ids.admin2 },
        { ...valid(), keyVersion: 9 },
        body(ids.admin, 'G', [ids.ana, ids.ana]),
        tooMany,
        { name: 'G', members: ids.ana },
        withMember({ id: String(ids.ana), wrappedKey: wrapped() }),
        withMember({ id: ids.ana }),
        withMember({ id: ids.ana, wrappedKey: 'no es base64!' }),
        withMember({ id: ids.ana, wrappedKey: wrapped(128) }),
        withMember({ id: ids.ana, wrappedKey: wrapped(513) }),
        withMember({ id: ids.ana, wrappedKey: wrapped(), keyVersion: 2 }),
        [ids.ana],
        '{no es json',
      ];
      for (const sent of bodies) {
        await expectResponse(createGroup(tokens.admin, sent), 400, INVALID);
      }
      assert.equal(await groupCount(), 0);
    });

    it('responde 400 si una envoltura no mide lo que el módulo RSA del miembro, sin crear nada', async () => {
      // Forma válida (256 a 512 bytes) pero no el tamaño de una clave de 2048 bits.
      for (const bytes of [257, 384, 512]) {
        const sent = { name: 'G', members: [{ id: ids.admin, wrappedKey: wrapped() }, { id: ids.ana, wrappedKey: wrapped(bytes) }] };
        await expectResponse(createGroup(tokens.admin, sent), 400, INVALID_KEYS);
      }
      assert.equal(await groupCount(), 0);
      assert.deepEqual(await server.knex('GROUP_MEMBER'), []);
    });

    it('guarda la envoltura de cada miembro con keyVersion = 1 y no la devuelve en el alta', async () => {
      const sent = body(ids.admin, 'Viajes', [ids.ana, ids.employee]);
      const response = await expectResponse(createGroup(tokens.admin, sent), 201);
      const text = await response.text();
      const { id } = JSON.parse(text);
      const rows = await server.knex('GROUP_MEMBER').select('userId', 'wrappedGroupKey', 'keyVersion').where({ groupId: id });
      assert.equal(rows.length, 3);
      for (const member of sent.members) {
        assert.deepEqual(rows.find((row) => row.userId === member.id), { userId: member.id, wrappedGroupKey: member.wrappedKey, keyVersion: 1 });
        assert.equal(text.includes(member.wrappedKey), false);
      }
      assert.doesNotMatch(text, /wrapped/i);
    });

    it('responde 400 si un miembro no existe o no tiene clave certificada, sin crear nada', async () => {
      await expectResponse(createGroup(tokens.admin, body(ids.admin, 'G', [ids.ana, 99999])), 400, INVALID_MEMBERS);
      await expectResponse(createGroup(tokens.admin, body(ids.admin, 'G', [ids.ana, ids.uncertified])), 400, INVALID_MEMBERS);
      assert.equal(await groupCount(), 0);
      assert.deepEqual(await server.knex('GROUP_MEMBER'), []);
    });
  });

  describe('lo que ve cada uno', () => {
    it('cada administrador solo ve los grupos que ha creado', async () => {
      await expectResponse(createGroup(tokens.admin, body(ids.admin, 'Del primero', [ids.ana])), 201);
      await expectResponse(createGroup(tokens.admin2, body(ids.admin2, 'Del segundo', [ids.employee])), 201);
      const mine = await (await client.request('GET', ADMIN_GROUPS, { token: tokens.admin })).json();
      const theirs = await (await client.request('GET', ADMIN_GROUPS, { token: tokens.admin2 })).json();
      assert.deepEqual(mine.groups.map((group) => group.name), ['Del primero']);
      assert.deepEqual(theirs.groups.map((group) => group.name), ['Del segundo']);
    });

    it('un miembro ve sus grupos con el creador y los miembros', async () => {
      const created = await (await createGroup(tokens.admin, body(ids.admin, 'Viajes', [ids.ana, ids.employee]))).json();
      const { groups } = await (await expectResponse(client.request('GET', MY_GROUPS, { token: tokens.ana }), 200)).json();
      const anaKey = await server.knex('GROUP_MEMBER').where({ groupId: created.id, userId: ids.ana }).first();
      assert.deepEqual(groups, [{
        id: created.id,
        name: 'Viajes',
        keyVersion: 1,
        wrappedKey: anaKey.wrappedGroupKey,
        hasContract: false,
        createdBy: { id: ids.admin, name: 'Administrador de prueba' },
        members: created.members,
      }]);
    });

    it('el creador también ve el grupo en «Mis grupos»', async () => {
      await createGroup(tokens.admin, body(ids.admin, 'Viajes', [ids.ana]));
      const { groups } = await (await client.request('GET', MY_GROUPS, { token: tokens.admin })).json();
      assert.deepEqual(groups.map((group) => group.name), ['Viajes']);
    });

    it('un usuario que no es miembro no ve el grupo', async () => {
      await createGroup(tokens.admin, body(ids.admin, 'Viajes', [ids.ana]));
      await expectResponse(client.request('GET', MY_GROUPS, { token: tokens.outsider }), 200, { groups: [] });
    });

    it('cada miembro recibe su propia envoltura y ninguna otra', async () => {
      const sent = body(ids.admin, 'Viajes', [ids.ana, ids.employee]);
      await createGroup(tokens.admin, sent);
      const keyOf = (id) => sent.members.find((member) => member.id === id).wrappedKey;
      for (const [who, token] of [[ids.ana, tokens.ana], [ids.employee, tokens.employee], [ids.admin, tokens.admin]]) {
        const text = await (await client.request('GET', MY_GROUPS, { token })).text();
        const [group] = JSON.parse(text).groups;
        assert.equal(group.wrappedKey, keyOf(who));
        for (const other of sent.members.filter((member) => member.id !== who)) {
          assert.equal(text.includes(other.wrappedKey), false);
        }
      }
      const adminList = await (await client.request('GET', ADMIN_GROUPS, { token: tokens.admin })).text();
      for (const member of sent.members) assert.equal(adminList.includes(member.wrappedKey), false);
      assert.doesNotMatch(adminList, /wrapped/i);
    });

    it('la respuesta no contiene rol ni material de claves', async () => {
      await createGroup(tokens.admin, body(ids.admin, 'Viajes', [ids.ana, ids.employee]));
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
      const { id } = await (await createGroup(tokens.admin, body(ids.admin, 'Viajes', [ids.ana]))).json();
      const response = await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${id}`, { token: tokens.admin }), 204);
      assert.equal(await response.text(), '');
      await expectResponse(client.request('GET', MY_GROUPS, { token: tokens.ana }), 200, { groups: [] });
      await expectResponse(client.request('GET', ADMIN_GROUPS, { token: tokens.admin }), 200, { groups: [] });
    });

    it('otro administrador recibe 404, igual que con un id inexistente, y el grupo sigue', async () => {
      const { id } = await (await createGroup(tokens.admin, body(ids.admin, 'Viajes', [ids.ana]))).json();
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
      const { id } = await (await createGroup(tokens.admin, body(ids.admin, 'Viajes', [ids.employee]))).json();
      await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${id}`, { token: tokens.employee }), 403, FORBIDDEN);
      assert.equal(await groupCount(), 1);
    });
  });

  describe('borrar usuarios que pertenecen a grupos', () => {
    it('responde 409 al borrar a un miembro o al creador; sin grupo ya se puede', async () => {
      const { id } = await (await createGroup(tokens.admin, body(ids.admin, 'Viajes', [ids.outsider]))).json();
      await expectResponse(client.request('DELETE', `${USERS_PATH}/${ids.outsider}`, { token: tokens.admin }), 409, IN_GROUP);
      await expectResponse(client.request('DELETE', `${USERS_PATH}/${ids.admin}`, { token: tokens.admin2 }), 409, IN_GROUP);
      assert.ok(await server.knex('USER').where({ id: ids.outsider }).first());

      await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${id}`, { token: tokens.admin }), 204);
      await expectResponse(client.request('DELETE', `${USERS_PATH}/${ids.outsider}`, { token: tokens.admin }), 204);
    });
  });
});
