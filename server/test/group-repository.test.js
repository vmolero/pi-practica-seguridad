import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { randomBytes } from 'node:crypto';
import {
  InvalidWrappedKeysError, MissingMembersError, createGroupRepository, isGroupMember,
} from '../src/infrastructure/database/group-repository.js';
import { createTestDatabase, getTestUserKeys } from './helpers.js';

const KEYS = await getTestUserKeys();

// Envolturas de K_G de prueba: bytes aleatorios del tamaño del módulo (2048
// bits). El servidor no puede distinguirlas de una envoltura real.
const wrapped = (bytes = 256) => randomBytes(bytes).toString('base64');
const members = (...ids) => ids.map((id) => ({ id, wrappedKey: wrapped() }));

describe('repositorio de grupos', () => {
  let database;
  let repository;
  let admin;
  let employee;
  let uncertified;

  before(async () => {
    database = await createTestDatabase();
    repository = createGroupRepository(database.knex);
    admin = await database.knex('USER').where({ email: 'admin@empresa.com' }).first();
    employee = await database.knex('USER').where({ email: 'empleado@empresa.com' }).first();
    // Usuario con clave pero sin certificado (anterior al paso 11).
    const [{ id }] = await database.knex('USER')
      .insert({ name: 'Sin certificado', email: 'sin@empresa.com', isAdmin: false, ...KEYS })
      .returning('id');
    uncertified = id;
  });

  beforeEach(() => database.knex('USER_GROUP').del());

  after(() => database.cleanup());

  it('crea el grupo con sus miembros ordenados por id y solo id, name y email', async () => {
    const group = await repository.createWithMembers({ name: 'Viajes', createdBy: admin.id, members: members(admin.id, employee.id) });
    assert.equal(group.name, 'Viajes');
    assert.equal(group.createdBy, admin.id);
    assert.equal(group.keyVersion, 1);
    assert.deepEqual(group.members, [admin, employee]
      .sort((a, b) => a.id - b.id)
      .map(({ id, name, email }) => ({ id, name, email })));
  });

  it('miembro inexistente: MissingMembersError y no queda nada (transacción)', async () => {
    await assert.rejects(
      repository.createWithMembers({ name: 'X', createdBy: admin.id, members: members(admin.id, 99999) }),
      MissingMembersError,
    );
    assert.deepEqual(await database.knex('USER_GROUP'), []);
    assert.deepEqual(await database.knex('GROUP_MEMBER'), []);
  });

  it('miembro sin certificado de clave pública: MissingMembersError', async () => {
    await assert.rejects(
      repository.createWithMembers({ name: 'X', createdBy: admin.id, members: members(admin.id, uncertified) }),
      MissingMembersError,
    );
    assert.deepEqual(await database.knex('USER_GROUP'), []);
  });

  it('guarda la envoltura y la versión de cada miembro', async () => {
    const list = members(admin.id, employee.id);
    const { id } = await repository.createWithMembers({ name: 'Viajes', createdBy: admin.id, members: list });
    const rows = await database.knex('GROUP_MEMBER').select('userId', 'wrappedGroupKey', 'keyVersion').where({ groupId: id }).orderBy('userId');
    assert.deepEqual(rows, list
      .map((member) => ({ userId: member.id, wrappedGroupKey: member.wrappedKey, keyVersion: 1 }))
      .sort((a, b) => a.userId - b.userId));
  });

  it('envoltura que no mide el módulo RSA del miembro: InvalidWrappedKeysError y no queda nada', async () => {
    for (const bytes of [255, 257, 384, 512]) {
      const list = [{ id: admin.id, wrappedKey: wrapped() }, { id: employee.id, wrappedKey: wrapped(bytes) }];
      await assert.rejects(
        repository.createWithMembers({ name: 'X', createdBy: admin.id, members: list }),
        InvalidWrappedKeysError,
        String(bytes),
      );
    }
    assert.deepEqual(await database.knex('USER_GROUP'), []);
    assert.deepEqual(await database.knex('GROUP_MEMBER'), []);
  });

  it('listCreatedBy solo devuelve los grupos del creador', async () => {
    await repository.createWithMembers({ name: 'A', createdBy: admin.id, members: members(admin.id, employee.id) });
    assert.equal((await repository.listCreatedBy(admin.id)).length, 1);
    assert.deepEqual(await repository.listCreatedBy(employee.id), []);
  });

  it('listForMember devuelve los grupos del miembro con el nombre del creador', async () => {
    const { id } = await repository.createWithMembers({ name: 'A', createdBy: admin.id, members: members(admin.id, employee.id) });
    const [group] = await repository.listForMember(employee.id);
    assert.equal(group.id, id);
    assert.equal(group.creatorName, admin.name);
    assert.equal(group.keyVersion, 1);
    assert.equal(group.members.length, 2);
    assert.deepEqual(await repository.listForMember(uncertified), []);
  });

  it('listForMember devuelve a cada miembro su propia envoltura y ninguna otra', async () => {
    const list = members(admin.id, employee.id);
    await repository.createWithMembers({ name: 'A', createdBy: admin.id, members: list });
    const [forEmployee] = await repository.listForMember(employee.id);
    const [forAdmin] = await repository.listForMember(admin.id);
    assert.equal(forEmployee.wrappedKey, list.find((m) => m.id === employee.id).wrappedKey);
    assert.equal(forAdmin.wrappedKey, list.find((m) => m.id === admin.id).wrappedKey);
    for (const member of [...forEmployee.members, ...forAdmin.members]) {
      assert.deepEqual(Object.keys(member).sort(), ['email', 'id', 'name']);
    }
    assert.equal(JSON.stringify(await repository.listCreatedBy(admin.id)).includes(list[1].wrappedKey), false);
  });

  it('removeCreatedBy solo borra si lo pide el creador', async () => {
    const { id } = await repository.createWithMembers({ name: 'A', createdBy: admin.id, members: members(admin.id, employee.id) });
    assert.equal(await repository.removeCreatedBy(id, employee.id), false);
    assert.equal(await repository.removeCreatedBy(99999, admin.id), false);
    assert.equal(await repository.removeCreatedBy(id, admin.id), true);
    assert.deepEqual(await database.knex('GROUP_MEMBER').where({ groupId: id }), []);
  });

  it('isMember e isGroupMember dicen si el usuario está en algún grupo', async () => {
    assert.equal(await repository.isMember(employee.id), false);
    await repository.createWithMembers({ name: 'A', createdBy: admin.id, members: members(admin.id, employee.id) });
    assert.equal(await repository.isMember(employee.id), true);
    assert.equal(await isGroupMember(database.knex, admin.id), true);
    assert.equal(await isGroupMember(database.knex, uncertified), false);
  });
});
