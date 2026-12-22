import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  GroupNotCreatedByUserError, KeyVersionMismatchError,
} from '../src/infrastructure/database/group-card-repository.js';
import {
  ContractExistsError, createGroupContractRepository,
} from '../src/infrastructure/database/group-contract-repository.js';
import { createTestDatabase } from './helpers.js';

const DATA = { contract: { iv: 'iv', ciphertext: 'c' }, wrappedKey: 'w', wrappedKeyIv: 'vw', keyVersion: 1, hash: 'h' };

describe('repositorio de contratos de grupo (paso 15)', () => {
  let database;
  let knex;
  let repository;
  let users;

  // Grupo sin contrato creado por `createdBy` con los miembros dados.
  async function newGroup(createdBy, memberIds, keyVersion = 1) {
    const [{ id }] = await knex('USER_GROUP').insert({ name: 'G', createdBy, keyVersion }).returning('id');
    await knex('GROUP_MEMBER').insert(memberIds.map((userId) => ({ groupId: id, userId, wrappedGroupKey: 'x', keyVersion })));
    return id;
  }

  before(async () => {
    database = await createTestDatabase();
    knex = database.knex;
    repository = createGroupContractRepository(knex);
    users = {
      admin: (await knex('USER').where({ email: 'admin@empresa.com' }).first()).id,
      employee: (await knex('USER').where({ email: 'empleado@empresa.com' }).first()).id,
    };
  });

  after(() => database.cleanup());

  it('createForCreator guarda el contrato y lo devuelve', async () => {
    const groupId = await newGroup(users.admin, [users.admin, users.employee]);
    const row = await repository.createForCreator(groupId, users.admin, DATA);
    assert.deepEqual({ ...row, createdAt: undefined }, {
      groupId, contractIv: 'iv', contractCiphertext: 'c', wrappedKey: 'w', wrappedKeyIv: 'vw',
      keyVersion: 1, hash: 'h', createdAt: undefined,
    });
    assert.match(row.createdAt, /^\d{4}-\d{2}-\d{2}T/);
  });

  it('createForCreator: grupo de otro, versión distinta o contrato existente no guardan nada', async () => {
    const groupId = await newGroup(users.admin, [users.admin, users.employee], 2);
    await assert.rejects(repository.createForCreator(groupId, users.employee, { ...DATA, keyVersion: 2 }), GroupNotCreatedByUserError);
    await assert.rejects(repository.createForCreator(99999, users.admin, DATA), GroupNotCreatedByUserError);
    await assert.rejects(repository.createForCreator(groupId, users.admin, DATA), KeyVersionMismatchError);
    assert.equal(await knex('GROUP_CONTRACT').where({ groupId }).first(), undefined);
    await repository.createForCreator(groupId, users.admin, { ...DATA, keyVersion: 2 });
    await assert.rejects(repository.createForCreator(groupId, users.admin, { ...DATA, keyVersion: 2, hash: 'otro' }), ContractExistsError);
    assert.equal((await knex('GROUP_CONTRACT').where({ groupId }).first()).hash, 'h');
  });

  it('dos altas simultáneas: solo una gana, la otra es ContractExistsError', async () => {
    const groupId = await newGroup(users.admin, [users.admin, users.employee]);
    const results = await Promise.allSettled([
      repository.createForCreator(groupId, users.admin, DATA),
      repository.createForCreator(groupId, users.admin, { ...DATA, hash: 'otro' }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.ok(results.find((r) => r.status === 'rejected').reason instanceof ContractExistsError);
  });

  it('findForMember solo devuelve el contrato a los miembros', async () => {
    const groupId = await newGroup(users.admin, [users.admin, users.employee]);
    await repository.createForCreator(groupId, users.admin, DATA);
    assert.equal((await repository.findForMember(groupId, users.employee)).groupId, groupId);
    assert.equal((await repository.findForMember(groupId, users.admin)).groupId, groupId);
    const soloAdmin = await newGroup(users.admin, [users.admin]);
    await repository.createForCreator(soloAdmin, users.admin, DATA);
    assert.equal(await repository.findForMember(soloAdmin, users.employee), undefined);
    assert.equal(await repository.findForMember(99999, users.employee), undefined);
  });
});
