import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createGroupService } from '../src/application/group-service.js';
import { GroupNotFoundError, InvalidGroupError, InvalidGroupMembersError } from '../src/application/errors.js';
import { MissingMembersError } from '../src/infrastructure/database/group-repository.js';

function fakeRepository({ failWith } = {}) {
  const calls = [];
  return {
    calls,
    async createWithMembers(data) {
      calls.push(['createWithMembers', data]);
      if (failWith) throw failWith;
      return {
        id: 1, name: data.name, createdBy: data.createdBy, keyVersion: 1, createdAt: 't',
        members: data.memberIds.map((id) => ({ id, name: `U${id}`, email: `u${id}@x.com`, isAdmin: 0 })),
      };
    },
    async listCreatedBy(userId) {
      calls.push(['listCreatedBy', userId]);
      return [];
    },
    async listForMember(userId) {
      calls.push(['listForMember', userId]);
      return [{ id: 1, name: 'G', createdBy: 2, creatorName: 'A', keyVersion: 1, createdAt: 't', members: [] }];
    },
    async removeCreatedBy(groupId, userId) {
      calls.push(['removeCreatedBy', groupId, userId]);
      return groupId === 1;
    },
  };
}

describe('servicio de grupos', () => {
  it('añade al creador como primer miembro', async () => {
    const repository = fakeRepository();
    const group = await createGroupService({ groupRepository: repository }).create(2, { name: 'G', memberIds: [5, 3] });
    assert.deepEqual(repository.calls[0], ['createWithMembers', { name: 'G', createdBy: 2, memberIds: [2, 5, 3] }]);
    assert.deepEqual(group.members.map((member) => member.id), [2, 5, 3]);
  });

  it('no repite al creador si viene en memberIds', async () => {
    const repository = fakeRepository();
    await createGroupService({ groupRepository: repository }).create(2, { name: 'G', memberIds: [2, 5] });
    assert.deepEqual(repository.calls[0][1].memberIds, [2, 5]);
  });

  it('exige al menos otro miembro además del creador, sin llamar al repositorio', async () => {
    const repository = fakeRepository();
    await assert.rejects(createGroupService({ groupRepository: repository }).create(2, { name: 'G', memberIds: [2] }), InvalidGroupError);
    assert.equal(repository.calls.length, 0);
  });

  it('traduce MissingMembersError a InvalidGroupMembersError y deja pasar otros errores', async () => {
    const missing = createGroupService({ groupRepository: fakeRepository({ failWith: new MissingMembersError() }) });
    await assert.rejects(missing.create(2, { name: 'G', memberIds: [9] }), InvalidGroupMembersError);
    const broken = createGroupService({ groupRepository: fakeRepository({ failWith: new Error('BD caída') }) });
    await assert.rejects(broken.create(2, { name: 'G', memberIds: [9] }), /BD caída/);
  });

  it('lo que devuelve pasa por el dominio: sin rol de los miembros', async () => {
    const group = await createGroupService({ groupRepository: fakeRepository() }).create(2, { name: 'G', memberIds: [5] });
    assert.doesNotMatch(JSON.stringify(group), /isAdmin/);
    const [mine] = await createGroupService({ groupRepository: fakeRepository() }).listForMember(5);
    assert.deepEqual(mine.createdBy, { id: 2, name: 'A' });
  });

  it('borrar un grupo ajeno o inexistente lanza GroupNotFoundError', async () => {
    const repository = fakeRepository();
    const service = createGroupService({ groupRepository: repository });
    await service.remove(2, 1);
    await assert.rejects(service.remove(2, 99), GroupNotFoundError);
    assert.deepEqual(repository.calls.at(-1), ['removeCreatedBy', 99, 2]);
  });
});
