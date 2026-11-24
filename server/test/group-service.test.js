import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createGroupService } from '../src/application/group-service.js';
import {
  GroupNotFoundError, InvalidGroupError, InvalidGroupKeysError, InvalidGroupMembersError,
} from '../src/application/errors.js';
import { InvalidWrappedKeysError, MissingMembersError } from '../src/infrastructure/database/group-repository.js';

const W = 'w'.repeat(344); // la forma ya la ha comprobado group-request
const members = (...ids) => ids.map((id) => ({ id, wrappedKey: `${W}${id}` }));

function fakeRepository({ failWith } = {}) {
  const calls = [];
  return {
    calls,
    async createWithMembers(data) {
      calls.push(['createWithMembers', data]);
      if (failWith) throw failWith;
      return {
        id: 1, name: data.name, createdBy: data.createdBy, keyVersion: 1, createdAt: 't',
        members: data.members.map(({ id }) => ({ id, name: `U${id}`, email: `u${id}@x.com`, isAdmin: 0 })),
      };
    },
    async listCreatedBy(userId) {
      calls.push(['listCreatedBy', userId]);
      return [];
    },
    async listForMember(userId) {
      calls.push(['listForMember', userId]);
      return [{ id: 1, name: 'G', createdBy: 2, creatorName: 'A', keyVersion: 1, wrappedKey: 'mía', createdAt: 't', members: [] }];
    },
    async removeCreatedBy(groupId, userId) {
      calls.push(['removeCreatedBy', groupId, userId]);
      return groupId === 1;
    },
  };
}

describe('servicio de grupos', () => {
  it('pasa al repositorio los miembros con sus envolturas, creador incluido', async () => {
    const repository = fakeRepository();
    const list = members(5, 2, 3);
    const group = await createGroupService({ groupRepository: repository }).create(2, { name: 'G', members: list });
    assert.deepEqual(repository.calls[0], ['createWithMembers', { name: 'G', createdBy: 2, members: list }]);
    assert.deepEqual(group.members.map((member) => member.id), [5, 2, 3]);
  });

  it('exige que el creador venga entre los miembros, sin llamar al repositorio', async () => {
    const repository = fakeRepository();
    await assert.rejects(createGroupService({ groupRepository: repository }).create(2, { name: 'G', members: members(5, 3) }), InvalidGroupError);
    assert.equal(repository.calls.length, 0);
  });

  it('exige al menos otro miembro además del creador', async () => {
    const repository = fakeRepository();
    await assert.rejects(createGroupService({ groupRepository: repository }).create(2, { name: 'G', members: members(2) }), InvalidGroupError);
    assert.equal(repository.calls.length, 0);
  });

  it('traduce los errores del repositorio y deja pasar los demás', async () => {
    const service = (failWith) => createGroupService({ groupRepository: fakeRepository({ failWith }) });
    await assert.rejects(service(new MissingMembersError()).create(2, { name: 'G', members: members(2, 9) }), InvalidGroupMembersError);
    await assert.rejects(service(new InvalidWrappedKeysError()).create(2, { name: 'G', members: members(2, 9) }), InvalidGroupKeysError);
    await assert.rejects(service(new Error('BD caída')).create(2, { name: 'G', members: members(2, 9) }), /BD caída/);
  });

  it('lo que devuelve pasa por el dominio: sin rol ni envolturas en el alta', async () => {
    const group = await createGroupService({ groupRepository: fakeRepository() }).create(2, { name: 'G', members: members(2, 5) });
    assert.doesNotMatch(JSON.stringify(group), /isAdmin|wrapped|www/);
    const [mine] = await createGroupService({ groupRepository: fakeRepository() }).listForMember(5);
    assert.deepEqual(mine.createdBy, { id: 2, name: 'A' });
    assert.equal(mine.wrappedKey, 'mía');
    assert.equal(mine.keyVersion, 1);
  });

  it('borrar un grupo ajeno o inexistente lanza GroupNotFoundError', async () => {
    const repository = fakeRepository();
    const service = createGroupService({ groupRepository: repository });
    await service.remove(2, 1);
    await assert.rejects(service.remove(2, 99), GroupNotFoundError);
    assert.deepEqual(repository.calls.at(-1), ['removeCreatedBy', 99, 2]);
  });
});
