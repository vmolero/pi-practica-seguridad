import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { DuplicateCardError } from '../src/infrastructure/database/card-repository.js';
import {
  GroupNotCreatedByUserError, KeyVersionMismatchError, createGroupCardRepository,
} from '../src/infrastructure/database/group-card-repository.js';
import { createGroupRepository } from '../src/infrastructure/database/group-repository.js';
import { createTestDatabase } from './helpers.js';

const b64 = (bytes) => randomBytes(bytes).toString('base64');
const value = (bytes) => ({ iv: b64(12), ciphertext: b64(bytes) });
const newCard = (overrides = {}) => ({
  id: randomUUID(), number: value(35), expiry: value(23), cvv: value(20),
  wrappedKey: b64(48), wrappedKeyIv: b64(12), keyVersion: 1, ...overrides,
});

describe('repositorio de tarjetas de grupo (paso 14)', () => {
  let database;
  let knex;
  let repository;
  let admin;
  let employee;
  let outsider;
  let demoGroup;

  before(async () => {
    database = await createTestDatabase();
    knex = database.knex;
    repository = createGroupCardRepository(knex);
    admin = await knex('USER').where({ email: 'admin@empresa.com' }).first();
    employee = await knex('USER').where({ email: 'empleado@empresa.com' }).first();
    [{ id: outsider }] = await knex('USER').insert({ name: 'Ajeno', email: 'ajeno@empresa.com', isAdmin: true }).returning('id');
    demoGroup = await knex('USER_GROUP').where({ createdBy: admin.id }).first();
  });

  after(() => database.cleanup());

  const count = async (table) => Number((await knex(table).count({ n: '*' }).first()).n);

  it('crea la tarjeta en CARD y GROUP_CARD, sin fila en USER_CARD', async () => {
    const data = newCard();
    const card = await repository.createForCreator(demoGroup.id, admin.id, data);
    assert.equal(card.id, data.id);
    assert.deepEqual(card.group, { id: demoGroup.id, name: 'Viajes de empresa' });
    assert.equal(card.createdBy, admin.id);
    assert.deepEqual(card.number, data.number);
    assert.equal(card.wrappedKey, data.wrappedKey);
    assert.equal(await knex('USER_CARD').where({ cardId: data.id }).first(), undefined);
  });

  it('comprueba dentro de la transacción el creador y la versión, sin guardar nada si fallan', async () => {
    const before = await count('CARD');
    await assert.rejects(repository.createForCreator(demoGroup.id, employee.id, newCard()), GroupNotCreatedByUserError);
    await assert.rejects(repository.createForCreator(demoGroup.id, outsider, newCard()), GroupNotCreatedByUserError);
    await assert.rejects(repository.createForCreator(99999, admin.id, newCard()), GroupNotCreatedByUserError);
    await assert.rejects(repository.createForCreator(demoGroup.id, admin.id, newCard({ keyVersion: 2 })), KeyVersionMismatchError);
    assert.equal(await count('CARD'), before);
  });

  it('lanza DuplicateCardError con un id repetido y no deja nada a medias', async () => {
    const data = newCard();
    await repository.createForCreator(demoGroup.id, admin.id, data);
    const before = await count('GROUP_CARD');
    await assert.rejects(repository.createForCreator(demoGroup.id, admin.id, newCard({ id: data.id })), DuplicateCardError);
    assert.equal(await count('GROUP_CARD'), before);
  });

  it('lista para cada miembro las tarjetas de sus grupos por orden de alta, y nada a quien no es miembro', async () => {
    const forEmployee = await repository.listForMember(employee.id);
    const forAdmin = await repository.listForMember(admin.id);
    assert.ok(forEmployee.length >= 1);
    assert.deepEqual(forEmployee.map((card) => card.id), forAdmin.map((card) => card.id));
    const dates = forEmployee.map((card) => card.createdAt);
    assert.deepEqual(dates, [...dates].sort());
    assert.deepEqual(await repository.listForMember(outsider), []);
  });

  it('modifica y borra solo si la tarjeta es del grupo y el grupo es de quien escribe', async () => {
    const data = newCard();
    await repository.createForCreator(demoGroup.id, admin.id, data);
    const personal = await knex('USER_CARD').where({ userId: employee.id }).first();
    const cvv = value(20);
    assert.equal(await repository.updateForCreator(demoGroup.id, data.id, employee.id, { cvv }), undefined);
    assert.equal(await repository.updateForCreator(99999, data.id, admin.id, { cvv }), undefined);
    assert.equal(await repository.updateForCreator(demoGroup.id, personal.cardId, admin.id, { cvv }), undefined);
    assert.equal(await repository.removeForCreator(demoGroup.id, data.id, outsider), false);
    assert.equal(await repository.removeForCreator(demoGroup.id, personal.cardId, admin.id), false);
    assert.ok(await knex('CARD').where({ id: personal.cardId }).first());

    const updated = await repository.updateForCreator(demoGroup.id, data.id, admin.id, { cvv });
    assert.deepEqual(updated.cvv, cvv);
    assert.equal(updated.wrappedKey, data.wrappedKey);
    assert.equal(await repository.removeForCreator(demoGroup.id, data.id, admin.id), true);
    assert.equal(await knex('GROUP_CARD').where({ cardId: data.id }).first(), undefined);
  });

  it('isVisibleTo solo es true para los miembros del grupo de la tarjeta', async () => {
    const [seedCard] = await repository.listForMember(employee.id);
    assert.equal(await repository.isVisibleTo(seedCard.id, employee.id), true);
    assert.equal(await repository.isVisibleTo(seedCard.id, admin.id), true);
    assert.equal(await repository.isVisibleTo(seedCard.id, outsider), false);
    const personal = await knex('USER_CARD').where({ userId: employee.id }).first();
    assert.equal(await repository.isVisibleTo(personal.cardId, employee.id), false);
  });

  it('borrar el grupo borra en la misma transacción sus filas de CARD; otro usuario no puede', async () => {
    const groups = createGroupRepository(knex);
    const ids = (await knex('GROUP_CARD').where({ groupId: demoGroup.id })).map((row) => row.cardId);
    assert.ok(ids.length >= 1);
    assert.equal(await groups.removeCreatedBy(demoGroup.id, employee.id), false);
    assert.equal((await knex('CARD').whereIn('id', ids)).length, ids.length);
    assert.equal(await groups.removeCreatedBy(demoGroup.id, admin.id), true);
    assert.deepEqual(await knex('CARD').whereIn('id', ids), []);
    assert.deepEqual(await knex('GROUP_CARD').where({ groupId: demoGroup.id }), []);
    assert.ok(await knex('USER_CARD').where({ userId: employee.id }).first());
  });
});
