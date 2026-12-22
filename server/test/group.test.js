import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toAdminGroup, toMemberGroup } from '../src/domain/group.js';

// Lo que podría traer una fila si alguien ampliara la consulta por error.
const row = {
  id: 4,
  name: 'Viajes',
  createdBy: 2,
  creatorName: 'Admin',
  keyVersion: 1,
  wrappedKey: 'W_PROPIA',
  createdAt: '2026-11-25T09:00:00.000Z',
  members: [
    { id: 1, name: 'Empleado', email: 'e@x.com', isAdmin: 0, publicKey: 'K', publicKeyCertificate: 'S', loginKeyHash: 'h', wrappedGroupKey: 'W_AJENA' },
    { id: 2, name: 'Admin', email: 'a@x.com', isAdmin: 1, publicKey: 'K2' },
  ],
};

describe('toAdminGroup', () => {
  it('devuelve solo id, name, keyVersion, hasContract, createdAt y members { id, name, email }', () => {
    assert.deepEqual(toAdminGroup(row), {
      id: 4,
      name: 'Viajes',
      keyVersion: 1,
      hasContract: false,
      createdAt: '2026-11-25T09:00:00.000Z',
      members: [{ id: 1, name: 'Empleado', email: 'e@x.com' }, { id: 2, name: 'Admin', email: 'a@x.com' }],
    });
    assert.doesNotMatch(JSON.stringify(toAdminGroup(row)), /W_PROPIA|W_AJENA/);
  });
});

describe('toMemberGroup', () => {
  it('devuelve id, name, keyVersion, su propia wrappedKey, createdBy { id, name } y members, sin rol ni otras claves', () => {
    const group = toMemberGroup(row);
    assert.deepEqual(group, {
      id: 4,
      name: 'Viajes',
      keyVersion: 1,
      wrappedKey: 'W_PROPIA',
      hasContract: false,
      createdBy: { id: 2, name: 'Admin' },
      members: [{ id: 1, name: 'Empleado', email: 'e@x.com' }, { id: 2, name: 'Admin', email: 'a@x.com' }],
    });
    assert.doesNotMatch(JSON.stringify(group), /isAdmin|publicKey|Certificate|loginKey|W_AJENA|wrappedGroupKey/);
  });
});

describe('hasContract (paso 15)', () => {
  it('es un booleano y no arrastra ninguna columna del contrato', () => {
    const withContract = { ...row, hasContract: 1, contractCiphertext: 'C_SECRETO', hash: 'H_C' };
    assert.equal(toAdminGroup(withContract).hasContract, true);
    assert.equal(toMemberGroup(withContract).hasContract, true);
    assert.equal(toMemberGroup({ ...row, hasContract: 0 }).hasContract, false);
    assert.doesNotMatch(JSON.stringify([toAdminGroup(withContract), toMemberGroup(withContract)]), /C_SECRETO|H_C|contract(Iv|Ciphertext)/);
  });
});
