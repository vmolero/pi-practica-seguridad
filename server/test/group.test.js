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
  createdAt: '2026-11-25T09:00:00.000Z',
  members: [
    { id: 1, name: 'Empleado', email: 'e@x.com', isAdmin: 0, publicKey: 'K', publicKeyCertificate: 'S', loginKeyHash: 'h' },
    { id: 2, name: 'Admin', email: 'a@x.com', isAdmin: 1, publicKey: 'K2' },
  ],
};

describe('toAdminGroup', () => {
  it('devuelve solo id, name, keyVersion, createdAt y members { id, name, email }', () => {
    assert.deepEqual(toAdminGroup(row), {
      id: 4,
      name: 'Viajes',
      keyVersion: 1,
      createdAt: '2026-11-25T09:00:00.000Z',
      members: [{ id: 1, name: 'Empleado', email: 'e@x.com' }, { id: 2, name: 'Admin', email: 'a@x.com' }],
    });
  });
});

describe('toMemberGroup', () => {
  it('devuelve id, name, createdBy { id, name } y members, sin rol ni claves', () => {
    const group = toMemberGroup(row);
    assert.deepEqual(group, {
      id: 4,
      name: 'Viajes',
      createdBy: { id: 2, name: 'Admin' },
      members: [{ id: 1, name: 'Empleado', email: 'e@x.com' }, { id: 2, name: 'Admin', email: 'a@x.com' }],
    });
    assert.doesNotMatch(JSON.stringify(group), /isAdmin|publicKey|Certificate|loginKey/);
  });
});
