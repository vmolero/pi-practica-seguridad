import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GroupContractExistsError, GroupContractNotFoundError, GroupKeyVersionError, GroupNotFoundError,
} from '../src/application/errors.js';
import { createGroupContractService } from '../src/application/group-contract-service.js';
import {
  GroupNotCreatedByUserError, KeyVersionMismatchError,
} from '../src/infrastructure/database/group-card-repository.js';
import { ContractExistsError } from '../src/infrastructure/database/group-contract-repository.js';

const ROW = {
  groupId: 7, contractIv: 'iv', contractCiphertext: 'c', wrappedKey: 'w', wrappedKeyIv: 'vw',
  keyVersion: 1, hash: 'h', createdAt: 't', extra: 'no debe salir',
};
const DATA = { contract: { iv: 'iv', ciphertext: 'c' }, wrappedKey: 'w', wrappedKeyIv: 'vw', keyVersion: 1, hash: 'h' };

function service(createError) {
  const calls = [];
  const repository = {
    async createForCreator(groupId, userId, data) {
      calls.push(['create', groupId, userId, data]);
      if (createError) throw createError;
      return ROW;
    },
    async findForMember(groupId, userId) {
      calls.push(['find', groupId, userId]);
      return groupId === 7 && userId === 2 ? ROW : undefined;
    },
  };
  return { calls, service: createGroupContractService({ groupContractRepository: repository }) };
}

describe('servicio de contratos de grupo (paso 15)', () => {
  it('create pasa el usuario del token y el grupo de la URL, y devuelve solo groupId, hash, keyVersion y createdAt', async () => {
    const { calls, service: s } = service();
    assert.deepEqual(await s.create({ id: 1 }, 7, DATA), { groupId: 7, hash: 'h', keyVersion: 1, createdAt: 't' });
    assert.deepEqual(calls, [['create', 7, 1, DATA]]);
  });

  it('create traduce los errores del repositorio', async () => {
    for (const [error, expected] of [
      [new GroupNotCreatedByUserError(), GroupNotFoundError],
      [new KeyVersionMismatchError(), GroupKeyVersionError],
      [new ContractExistsError(), GroupContractExistsError],
    ]) {
      await assert.rejects(service(error).service.create({ id: 1 }, 7, DATA), expected);
    }
    const other = new Error('otro');
    await assert.rejects(service(other).service.create({ id: 1 }, 7, DATA), (e) => e === other);
  });

  it('findForMember devuelve el contrato cifrado sin columnas de más', async () => {
    const { service: s } = service();
    assert.deepEqual(await s.findForMember({ id: 2 }, 7), {
      groupId: 7, contract: { iv: 'iv', ciphertext: 'c' }, wrappedKey: 'w', wrappedKeyIv: 'vw',
      keyVersion: 1, hash: 'h', createdAt: 't',
    });
  });

  it('findForMember: quien no es miembro y el grupo sin contrato dan el mismo error', async () => {
    const { service: s } = service();
    await assert.rejects(s.findForMember({ id: 3 }, 7), GroupContractNotFoundError);
    await assert.rejects(s.findForMember({ id: 2 }, 8), GroupContractNotFoundError);
  });
});
