import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  CardConflictError, CardNotFoundError, GroupKeyVersionError, GroupNotFoundError,
} from '../src/application/errors.js';
import { createGroupCardService } from '../src/application/group-card-service.js';
import { DuplicateCardError } from '../src/infrastructure/database/card-repository.js';
import {
  GroupNotCreatedByUserError, KeyVersionMismatchError,
} from '../src/infrastructure/database/group-card-repository.js';

const ADMIN = { id: 1, isAdmin: true };
const CARD_ID = 'b6f1c2de-0000-4000-8000-000000000001';
const value = (tag) => ({ iv: `iv-${tag}`, ciphertext: `c-${tag}` });
const STORED = {
  id: CARD_ID, number: value('n'), expiry: value('e'), cvv: value('c'),
  wrappedKey: 'wG', wrappedKeyIv: 'vi', keyVersion: 1,
  group: { id: 7, name: 'Viajes' }, createdBy: 1, createdAt: 't', updatedAt: 't',
};

// Grupo 7 creado por el usuario 1. createError simula lo que lanza el repositorio.
function fakeRepository() {
  return {
    calls: [],
    createError: null,
    async findGroupCreatedBy(groupId, userId) {
      return groupId === 7 && userId === 1 ? { id: 7, name: 'Viajes', keyVersion: 1 } : undefined;
    },
    async createForCreator(groupId, userId, data) {
      this.calls.push(['create', groupId, userId, data.id]);
      if (this.createError) throw this.createError;
      return STORED;
    },
    async updateForCreator(groupId, cardId, userId) {
      this.calls.push(['update', groupId, cardId, userId]);
      return cardId === CARD_ID ? STORED : undefined;
    },
    async removeForCreator(groupId, cardId, userId) {
      this.calls.push(['remove', groupId, cardId, userId]);
      return cardId === CARD_ID;
    },
  };
}

describe('groupCardService (paso 14)', () => {
  let repository;
  let service;

  beforeEach(() => {
    repository = fakeRepository();
    service = createGroupCardService({ groupCardRepository: repository });
  });

  it('crea la tarjeta en un grupo propio y la devuelve con canManage, sin createdBy', async () => {
    const card = await service.create(ADMIN, 7, { id: CARD_ID });
    assert.equal(card.canManage, true);
    assert.equal(card.createdBy, undefined);
    assert.deepEqual(repository.calls, [['create', 7, 1, CARD_ID]]);
  });

  it('trata un grupo ajeno o inexistente como no encontrado, sin llegar a escribir', async () => {
    await assert.rejects(service.create({ id: 2, isAdmin: true }, 7, { id: CARD_ID }), GroupNotFoundError);
    await assert.rejects(service.create(ADMIN, 8, { id: CARD_ID }), GroupNotFoundError);
    await assert.rejects(service.update({ id: 2, isAdmin: true }, 7, CARD_ID, {}), GroupNotFoundError);
    await assert.rejects(service.remove({ id: 2, isAdmin: true }, 7, CARD_ID), GroupNotFoundError);
    assert.deepEqual(repository.calls, []);
  });

  it('traduce los errores del repositorio', async () => {
    for (const [error, expected] of [
      [new KeyVersionMismatchError(), GroupKeyVersionError],
      [new DuplicateCardError(), CardConflictError],
      [new GroupNotCreatedByUserError(), GroupNotFoundError],
    ]) {
      repository.createError = error;
      await assert.rejects(service.create(ADMIN, 7, { id: CARD_ID }), expected);
    }
  });

  it('modifica y borra solo tarjetas del grupo; las demás no existen', async () => {
    assert.equal((await service.update(ADMIN, 7, CARD_ID, {})).id, CARD_ID);
    await service.remove(ADMIN, 7, CARD_ID);
    const other = 'b6f1c2de-0000-4000-8000-000000000002';
    await assert.rejects(service.update(ADMIN, 7, other, {}), CardNotFoundError);
    await assert.rejects(service.remove(ADMIN, 7, other), CardNotFoundError);
  });
});
