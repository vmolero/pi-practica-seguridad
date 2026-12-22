// Contrato de corresponsabilidad de un grupo (paso 15): alta por el
// administrador creador, una sola vez, lectura por los miembros y nada en
// claro en el servidor. El contrato se cifra y se abre con los módulos del
// cliente, como en el navegador.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { abrirClavePrivada } from '../../client/src/security/claves-usuario.js';
import { abrirClaveGrupo } from '../../client/src/security/claves-grupo.js';
import { abrirContrato, cifrarContrato } from '../../client/src/security/contrato.js';
import { cifrarTarjetaGrupo } from '../../client/src/security/tarjetas-cifradas.js';
import { rellenarContrato } from '../../client/src/contrato/plantilla.js';
import { getTestUserKeys, loginKeyFor } from './helpers.js';
import { createClient, expectResponse } from './http-client.js';
import { startTestServer } from './test-app.js';

const USERS = '/api/private/admin/users';
const ADMIN_GROUPS = '/api/private/admin/groups';
const MY_GROUPS = '/api/private/groups';
const adminContract = (groupId) => `${ADMIN_GROUPS}/${groupId}/contract`;
const memberContract = (groupId) => `${MY_GROUPS}/${groupId}/contract`;
const INVALID = { error: 'Datos de contrato no válidos' };
const GROUP_NOT_FOUND = { error: 'Grupo no encontrado' };
const CONTRACT_NOT_FOUND = { error: 'Contrato no encontrado' };
const EXISTS = { error: 'El grupo ya tiene contrato' };
const VERSION_CHANGED = { error: 'La clave del grupo ha cambiado' };
const SEED_DATE = new Date('2026-12-22T12:00:00Z');
const TEXTO = '# Contrato de prueba\n\n- Ana (ana@empresa.com)\n';
const MEMBER_CONTRACT_KEYS = ['contract', 'createdAt', 'groupId', 'hash', 'keyVersion', 'wrappedKey', 'wrappedKeyIv'];

const KEYS = await getTestUserKeys();
const subtle = globalThis.crypto.subtle;
const nuevaK_G = () => subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);

describe('contrato de grupo (paso 15)', () => {
  let server;
  let client;
  let tokens;
  let ids;
  let demoGroup;
  let K_G; // del grupo de la semilla, abierta con la clave privada del empleado

  async function createUser(adminToken, { email, password, isAdmin = false }) {
    const body = { name: email, email, isAdmin, loginKey: await loginKeyFor(password), ...KEYS };
    const response = await expectResponse(client.request('POST', USERS, { token: adminToken, body }), 201);
    return (await response.json()).id;
  }

  async function openGroupKey(email, password, groupId) {
    const user = await server.knex('USER').where({ email }).first();
    const member = await server.knex('GROUP_MEMBER').where({ groupId, userId: user.id }).first();
    return abrirClaveGrupo(await abrirClavePrivada(password, user), {
      wrappedKey: member.wrappedGroupKey, keyVersion: member.keyVersion,
    });
  }

  // Grupo insertado directamente, sin contrato, con envolturas que el
  // servidor no puede comprobar por dentro (no las necesita este test).
  async function insertGroup(createdBy, memberIds, name = 'Sin contrato') {
    const [{ id }] = await server.knex('USER_GROUP').insert({ name, createdBy, keyVersion: 1 }).returning('id');
    await server.knex('GROUP_MEMBER').insert(memberIds.map((userId) => ({
      groupId: id, userId, wrappedGroupKey: randomBytes(256).toString('base64'), keyVersion: 1,
    })));
    return id;
  }

  const post = (token, groupId, body) => client.request('POST', adminContract(groupId), { token, body });
  const get = (token, groupId) => client.request('GET', memberContract(groupId), { token });
  const contractCount = async () => Number((await server.knex('GROUP_CONTRACT').count({ n: 'groupId' }).first()).n);

  before(async () => {
    server = await startTestServer();
    client = createClient(server);
    const admin = await client.adminToken();
    ids = {
      admin: (await server.knex('USER').where({ email: 'admin@empresa.com' }).first()).id,
      employee: (await server.knex('USER').where({ email: 'empleado@empresa.com' }).first()).id,
      outsider: await createUser(admin, { email: 'ajeno@empresa.com', password: 'ajeno-12345' }),
      admin2: await createUser(admin, { email: 'admin2@empresa.com', password: 'admin2-12345', isAdmin: true }),
    };
    tokens = {
      admin,
      employee: await client.employeeToken(),
      outsider: await client.loginAs('ajeno@empresa.com', 'ajeno-12345'),
      admin2: await client.loginAs('admin2@empresa.com', 'admin2-12345'),
    };
    demoGroup = await server.knex('USER_GROUP').where({ createdBy: ids.admin }).first();
    K_G = await openGroupKey('empleado@empresa.com', 'demo1234', demoGroup.id);
  });

  after(() => server.close());

  describe('lectura', () => {
    it('el empleado miembro lee el contrato de la semilla, lo abre con su K_G y coincide con la plantilla', async () => {
      const response = await expectResponse(get(tokens.employee, demoGroup.id), 200);
      const body = await response.json();
      assert.deepEqual(Object.keys(body).sort(), MEMBER_CONTRACT_KEYS);
      assert.deepEqual(Object.keys(body.contract).sort(), ['ciphertext', 'iv']);
      assert.equal(body.groupId, demoGroup.id);
      assert.equal(body.keyVersion, 1);
      const texto = await abrirContrato(K_G, demoGroup.id, body);
      const admin = { id: ids.admin, name: 'Administrador de prueba', email: 'admin@empresa.com' };
      assert.equal(texto, rellenarContrato({
        grupo: 'Viajes de empresa',
        miembros: [admin, { id: ids.employee, name: 'Empleado de prueba', email: 'empleado@empresa.com' }],
        administrador: admin,
        fecha: SEED_DATE,
      }));
    });

    it('el administrador creador lo lee igual, con su propia K_G', async () => {
      const body = await (await expectResponse(get(tokens.admin, demoGroup.id), 200)).json();
      const K_G_admin = await openGroupKey('admin@empresa.com', 'admin1234', demoGroup.id);
      assert.match(await abrirContrato(K_G_admin, demoGroup.id, body), /Viajes de empresa/);
    });

    it('quien no es miembro recibe 404, igual que para un grupo inexistente', async () => {
      await expectResponse(get(tokens.outsider, demoGroup.id), 404, CONTRACT_NOT_FOUND);
      await expectResponse(get(tokens.admin2, demoGroup.id), 404, CONTRACT_NOT_FOUND);
      await expectResponse(get(tokens.employee, 99999), 404, CONTRACT_NOT_FOUND);
      await expectResponse(get(tokens.employee, 'abc'), 404, CONTRACT_NOT_FOUND);
      await expectResponse(get(tokens.employee, '0'), 404, CONTRACT_NOT_FOUND);
    });

    it('un miembro de un grupo sin contrato recibe 404', async () => {
      const groupId = await insertGroup(ids.admin2, [ids.admin2, ids.employee]);
      await expectResponse(get(tokens.employee, groupId), 404, CONTRACT_NOT_FOUND);
    });

    it('sin token, 401', async () => {
      await expectResponse(client.request('GET', memberContract(demoGroup.id)), 401);
    });

    it('los listados de grupos indican hasContract sin datos del contrato', async () => {
      const contract = await server.knex('GROUP_CONTRACT').where({ groupId: demoGroup.id }).first();
      const mine = await (await expectResponse(client.request('GET', MY_GROUPS, { token: tokens.employee }), 200)).json();
      const created = await (await expectResponse(client.request('GET', ADMIN_GROUPS, { token: tokens.admin }), 200)).json();
      assert.equal(mine.groups.find((g) => g.id === demoGroup.id).hasContract, true);
      assert.equal(created.groups.find((g) => g.id === demoGroup.id).hasContract, true);
      const text = JSON.stringify([mine, created]);
      for (const value of [contract.contractCiphertext, contract.contractIv, contract.wrappedKey, contract.hash]) {
        assert.ok(!text.includes(value));
      }
    });
  });

  describe('alta', () => {
    it('el creador crea el contrato de un grupo sin contrato (201) y pasa a hasContract', async () => {
      const groupId = await insertGroup(ids.admin2, [ids.admin2, ids.admin], 'Del segundo');
      const K = await nuevaK_G();
      const body = await cifrarContrato(K, groupId, 1, TEXTO);
      const response = await expectResponse(post(tokens.admin2, groupId, body), 201);
      const created = await response.json();
      assert.deepEqual(Object.keys(created).sort(), ['createdAt', 'groupId', 'hash', 'keyVersion']);
      assert.equal(created.groupId, groupId);
      assert.equal(created.hash, body.hash);
      // Otro miembro (el administrador, que no es el creador) lo lee y lo abre con la misma K_G.
      const read = await (await expectResponse(get(tokens.admin, groupId), 200)).json();
      assert.equal(await abrirContrato(K, groupId, read), TEXTO);
      const { groups } = await (await client.request('GET', ADMIN_GROUPS, { token: tokens.admin2 })).json();
      assert.equal(groups.find((g) => g.id === groupId).hasContract, true);
    });

    it('un segundo contrato responde 409 y el guardado no cambia', async () => {
      const before = await server.knex('GROUP_CONTRACT').where({ groupId: demoGroup.id }).first();
      const body = await cifrarContrato(K_G, demoGroup.id, 1, TEXTO);
      await expectResponse(post(tokens.admin, demoGroup.id, body), 409, EXISTS);
      assert.deepEqual(await server.knex('GROUP_CONTRACT').where({ groupId: demoGroup.id }).first(), before);
    });

    it('un administrador que no creó el grupo, aunque sea miembro, recibe 404 y no se guarda nada', async () => {
      const groupId = await insertGroup(ids.admin2, [ids.admin2, ids.admin]);
      const count = await contractCount();
      await expectResponse(post(tokens.admin, groupId, await cifrarContrato(await nuevaK_G(), groupId, 1, TEXTO)), 404, GROUP_NOT_FOUND);
      assert.equal(await contractCount(), count);
    });

    it('grupo inexistente o id no válido: 404', async () => {
      const body = await cifrarContrato(await nuevaK_G(), 99999, 1, TEXTO);
      await expectResponse(post(tokens.admin, 99999, body), 404, GROUP_NOT_FOUND);
      await expectResponse(post(tokens.admin, 'abc', body), 404, GROUP_NOT_FOUND);
      await expectResponse(post(tokens.admin, '-1', body), 404, GROUP_NOT_FOUND);
    });

    it('un empleado miembro recibe 403 y no se guarda nada', async () => {
      const groupId = await insertGroup(ids.admin, [ids.admin, ids.employee]);
      const count = await contractCount();
      await expectResponse(post(tokens.employee, groupId, await cifrarContrato(await nuevaK_G(), groupId, 1, TEXTO)), 403);
      assert.equal(await contractCount(), count);
    });

    it('una versión de clave que no es la actual responde 409 sin guardar nada', async () => {
      const groupId = await insertGroup(ids.admin, [ids.admin, ids.employee]);
      const count = await contractCount();
      await expectResponse(post(tokens.admin, groupId, await cifrarContrato(await nuevaK_G(), groupId, 2, TEXTO)), 409, VERSION_CHANGED);
      assert.equal(await contractCount(), count);
    });

    it('sin token, 401', async () => {
      await expectResponse(client.request('POST', adminContract(demoGroup.id), { body: {} }), 401);
    });

    it('borrar el grupo borra su contrato', async () => {
      const groupId = await insertGroup(ids.admin, [ids.admin, ids.employee]);
      await expectResponse(post(tokens.admin, groupId, await cifrarContrato(await nuevaK_G(), groupId, 1, TEXTO)), 201);
      await expectResponse(client.request('DELETE', `${ADMIN_GROUPS}/${groupId}`, { token: tokens.admin }), 204);
      assert.equal(await server.knex('GROUP_CONTRACT').where({ groupId }).first(), undefined);
    });
  });

  describe('validación del alta', () => {
    let groupId;
    let valid;
    before(async () => {
      groupId = await insertGroup(ids.admin, [ids.admin, ids.employee], 'Validación');
      valid = await cifrarContrato(await nuevaK_G(), groupId, 1, TEXTO);
    });
    const b64 = (n) => randomBytes(n).toString('base64');
    const invalid = async (body) => {
      const count = await contractCount();
      await expectResponse(post(tokens.admin, groupId, body), 400, INVALID);
      assert.equal(await contractCount(), count);
    };

    it('campo de más, en el cuerpo o en contract', async () => {
      await invalid({ ...valid, plaintext: 'hola' });
      await invalid({ ...valid, contract: { ...valid.contract, extra: 1 } });
    });

    it('campos que faltan o no son objetos', async () => {
      const { hash, ...sinHash } = valid;
      assert.ok(hash);
      await invalid(sinHash);
      await invalid({ ...valid, contract: 'texto' });
      await invalid([valid]);
    });

    it('tamaños: VI 12, c_C de 17 a 32 784, w_C,G 48, VI_w 12 y h_C 32', async () => {
      await invalid({ ...valid, contract: { ...valid.contract, iv: b64(16) } });
      await invalid({ ...valid, contract: { ...valid.contract, ciphertext: b64(16) } });
      await invalid({ ...valid, contract: { ...valid.contract, ciphertext: b64(32 * 1024 + 17) } });
      await invalid({ ...valid, wrappedKey: b64(40) });
      await invalid({ ...valid, wrappedKeyIv: b64(16) });
      await invalid({ ...valid, hash: b64(20) });
    });

    it('el contrato de tamaño máximo se acepta', async () => {
      const id = await insertGroup(ids.admin, [ids.admin, ids.employee], 'Máximo');
      const body = { ...valid, contract: { ...valid.contract, ciphertext: b64(32 * 1024 + 16) } };
      await expectResponse(post(tokens.admin, id, body), 201);
    });

    it('base64 no estricto', async () => {
      await invalid({ ...valid, contract: { ...valid.contract, iv: `${valid.contract.iv.slice(0, -1)}*` } });
      await invalid({ ...valid, hash: valid.hash.replace(/=+$/, '') });
    });

    it('keyVersion que no es un entero ≥ 1', async () => {
      for (const keyVersion of [0, -1, 1.5, '1', null]) await invalid({ ...valid, keyVersion });
    });

    it('JSON ilegible', async () => {
      await invalid('{"contract":');
    });
  });

  describe('el servidor no puede leer el contrato', () => {
    it('GROUP_CONTRACT no contiene el texto de la plantilla, el grupo ni los nombres en claro', async () => {
      const rows = await server.knex('GROUP_CONTRACT').select();
      const text = JSON.stringify(rows);
      for (const plain of ['Contrato de corresponsabilidad', 'Viajes de empresa', 'Empleado de prueba', 'empleado@empresa.com', 'Cláusulas']) {
        assert.ok(!text.includes(plain), plain);
        assert.ok(!text.includes(Buffer.from(plain).toString('base64')), plain);
      }
    });

    it('una envoltura de tarjeta del mismo grupo no abre el contrato', async () => {
      const body = await (await expectResponse(get(tokens.employee, demoGroup.id), 200)).json();
      const card = await cifrarTarjetaGrupo(K_G, 1, {
        id: '4f1c2a3e-5b6d-4c7e-8f90-a1b2c3d4e5f6', number: '4111111111111111', expiry: '12/2030', cvv: '123',
      });
      await assert.rejects(abrirContrato(K_G, demoGroup.id, { ...body, wrappedKey: card.wrappedKey, wrappedKeyIv: card.wrappedKeyIv }));
    });
  });
});
