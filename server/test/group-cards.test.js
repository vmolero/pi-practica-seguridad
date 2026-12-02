// Tests HTTP de las tarjetas de grupo (paso 14): los escenarios de la spec
// tarjetas-grupo y los dos requisitos modificados de panel-tarjetas. Usan el
// grupo de demostración de la semilla (creado por el administrador, con el
// empleado como miembro) y su K_G real, abierta como lo haría el navegador.

import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { abrirClavePrivada } from '../../client/src/security/claves-usuario.js';
import { abrirClaveGrupo } from '../../client/src/security/claves-grupo.js';
import {
  cifrarTarjetaGrupo, cifrarValores, abrirClaveTarjetaGrupo, descifrarTarjetaGrupo,
} from '../../client/src/security/tarjetas-cifradas.js';
import { getTestUserKeys, loginKeyFor } from './helpers.js';
import { createClient, expectResponse } from './http-client.js';
import { startTestServer } from './test-app.js';

const CARDS = '/api/private/cards';
const USERS = '/api/private/admin/users';
const groupCardsPath = (groupId) => `/api/private/admin/groups/${groupId}/cards`;
const INVALID = { error: 'Datos de tarjeta no válidos' };
const GROUP_NOT_FOUND = { error: 'Grupo no encontrado' };
const CARD_NOT_FOUND = { error: 'Tarjeta no encontrada' };
const FORBIDDEN = { error: 'Acceso denegado' };
const VERSION_CHANGED = { error: 'La clave del grupo ha cambiado' };
const DUPLICATE = { error: 'La tarjeta ya existe' };
const GROUP_CARD_KEYS = [
  'canManage', 'createdAt', 'cvv', 'expiry', 'group', 'id', 'keyVersion', 'number', 'wrappedKey', 'wrappedKeyIv',
];

const KEYS = await getTestUserKeys();

describe('tarjetas de grupo (paso 14)', () => {
  let server;
  let client;
  let tokens;
  let ids;
  let K_G; // clave del grupo de demostración, abierta con la clave privada del empleado
  let demoGroup;
  let otherGroup; // creado por admin2, con el administrador como miembro

  async function createUser(adminToken, { email, password, isAdmin = false }) {
    const body = { name: email, email, isAdmin, loginKey: await loginKeyFor(password), ...KEYS };
    const response = await expectResponse(client.request('POST', USERS, { token: adminToken, body }), 201);
    return (await response.json()).id;
  }

  async function openGroupKey(email, password, groupId) {
    const user = await server.knex('USER').where({ email }).first();
    const member = await server.knex('GROUP_MEMBER').where({ groupId, userId: user.id }).first();
    const k_U = await abrirClavePrivada(password, user);
    return abrirClaveGrupo(k_U, { wrappedKey: member.wrappedGroupKey, keyVersion: member.keyVersion });
  }

  const newCard = (overrides = {}) => cifrarTarjetaGrupo(K_G, 1, {
    id: randomUUID(), number: '4000056655665556', expiry: '03/2031', cvv: '987', ...overrides,
  });
  const listAs = async (token) => (await expectResponse(client.request('GET', CARDS, { token }), 200)).json();
  const post = (token, groupId, body) => client.request('POST', groupCardsPath(groupId), { token, body });
  const cardCount = async () => Number((await server.knex('CARD').count({ n: 'id' }).first()).n);

  // Tarjeta grupal insertada directamente (para el grupo de otro administrador).
  async function insertGroupCard(groupId) {
    const card = await newCard();
    await server.knex('CARD').insert({
      id: card.id,
      numberIv: card.number.iv, numberCiphertext: card.number.ciphertext,
      expiryIv: card.expiry.iv, expiryCiphertext: card.expiry.ciphertext,
      cvvIv: card.cvv.iv, cvvCiphertext: card.cvv.ciphertext,
    });
    await server.knex('GROUP_CARD').insert({
      cardId: card.id, groupId, wrappedKey: card.wrappedKey, wrappedKeyIv: card.wrappedKeyIv, keyVersion: 1,
    });
    return card;
  }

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

    [{ id: otherGroup }] = await server.knex('USER_GROUP').insert({ name: 'Otro', createdBy: ids.admin2 }).returning('id');
    await server.knex('GROUP_MEMBER').insert([ids.admin2, ids.admin].map((userId) => ({
      groupId: otherGroup, userId, wrappedGroupKey: randomBytes(256).toString('base64'), keyVersion: 1,
    })));
  });

  after(() => server.close());

  describe('lectura (groupCards)', () => {
    it('el empleado miembro ve la tarjeta de la semilla sin poder gestionarla y la descifra con su K_G', async () => {
      const { cards, groupCards } = await listAs(tokens.employee);
      assert.equal(cards.length, 1); // su tarjeta personal, solo en cards
      assert.equal(groupCards.length, 1);
      const [card] = groupCards;
      assert.deepEqual(Object.keys(card).sort(), GROUP_CARD_KEYS);
      assert.deepEqual(card.group, { id: demoGroup.id, name: 'Viajes de empresa' });
      assert.equal(card.canManage, false);
      assert.equal(card.keyVersion, 1);
      const clear = await descifrarTarjetaGrupo(K_G, card);
      assert.deepEqual(clear, { id: card.id, number: '5555555555554444', expiry: '06/2029', cvv: '321' });
    });

    it('el administrador creador la ve con canManage y abre la misma K_t con su propia envoltura', async () => {
      const { cards, groupCards } = await listAs(tokens.admin);
      assert.deepEqual(cards, []);
      assert.equal(groupCards[0].canManage, true);
      const K_G_admin = await openGroupKey('admin@empresa.com', 'admin1234', demoGroup.id);
      assert.equal((await descifrarTarjetaGrupo(K_G_admin, groupCards[0])).number, '5555555555554444');
    });

    it('quien no es miembro no ve las tarjetas del grupo', async () => {
      assert.deepEqual(await listAs(tokens.outsider), { cards: [], groupCards: [] });
    });

    it('un miembro que no es el creador ve canManage false aunque sea administrador', async () => {
      await insertGroupCard(otherGroup);
      const { groupCards } = await listAs(tokens.admin);
      const other = groupCards.find((card) => card.group.id === otherGroup);
      assert.equal(other.canManage, false);
      assert.equal((await listAs(tokens.admin2)).groupCards[0].canManage, true);
    });

    it('la respuesta no incluye envolturas de K_G ni datos de otros miembros', async () => {
      const text = JSON.stringify(await listAs(tokens.employee));
      const wraps = await server.knex('GROUP_MEMBER').select('wrappedGroupKey');
      for (const { wrappedGroupKey } of wraps) assert.ok(!text.includes(wrappedGroupKey));
      assert.ok(!text.includes('createdBy'));
    });
  });

  describe('alta', () => {
    it('crea la tarjeta (201) y todos los miembros la ven y la descifran', async () => {
      const body = await newCard();
      const response = await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      const created = await response.json();
      assert.deepEqual(Object.keys(created).sort(), GROUP_CARD_KEYS);
      assert.equal(created.canManage, true);
      assert.equal(created.wrappedKey, body.wrappedKey);
      assert.equal(await server.knex('USER_CARD').where({ cardId: body.id }).first(), undefined);
      const seen = (await listAs(tokens.employee)).groupCards.find((card) => card.id === body.id);
      assert.equal((await descifrarTarjetaGrupo(K_G, seen)).number, '4000056655665556');
    });

    it('responde 404 en un grupo de otro administrador aunque sea miembro, o inexistente, sin crear nada', async () => {
      const before = await cardCount();
      for (const groupId of [otherGroup, 99999, 'abc', 0, -1]) {
        await expectResponse(post(tokens.admin, groupId, await newCard()), 404, GROUP_NOT_FOUND);
      }
      assert.equal(await cardCount(), before);
    });

    it('responde 403 a un empleado miembro y 401 sin sesión, sin crear nada', async () => {
      const before = await cardCount();
      await expectResponse(post(tokens.employee, demoGroup.id, await newCard()), 403, FORBIDDEN);
      await expectResponse(post(undefined, demoGroup.id, await newCard()), 401);
      await expectResponse(post('no-es-un-token', demoGroup.id, await newCard()), 401);
      assert.equal(await cardCount(), before);
    });

    it('responde 409 si la versión de la clave no es la actual, sin crear nada', async () => {
      const body = await cifrarTarjetaGrupo(K_G, 2, { id: randomUUID(), number: '4111111111111111', expiry: '01/2030', cvv: '111' });
      await expectResponse(post(tokens.admin, demoGroup.id, body), 409, VERSION_CHANGED);
      assert.equal(await server.knex('CARD').where({ id: body.id }).first(), undefined);
    });

    it('responde 409 si el id ya existe, también si es el de una tarjeta personal', async () => {
      const body = await newCard();
      await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      await expectResponse(post(tokens.admin, demoGroup.id, await newCard({ id: body.id })), 409, DUPLICATE);
      const personal = await server.knex('USER_CARD').where({ userId: ids.employee }).first();
      await expectResponse(post(tokens.admin, demoGroup.id, await newCard({ id: personal.cardId })), 409, DUPLICATE);
      assert.equal(await server.knex('GROUP_CARD').where({ cardId: personal.cardId }).first(), undefined);
    });
  });

  describe('validación', () => {
    const expectInvalid = async (body) => expectResponse(post(tokens.admin, demoGroup.id, body), 400, INVALID);

    it('rechaza una envoltura de 256 bytes (como una del paso 10) o un VI que no mide 12', async () => {
      const body = await newCard();
      await expectInvalid({ ...body, wrappedKey: randomBytes(256).toString('base64') });
      await expectInvalid({ ...body, wrappedKey: randomBytes(47).toString('base64') });
      await expectInvalid({ ...body, wrappedKeyIv: randomBytes(16).toString('base64') });
      const { wrappedKeyIv, ...withoutIv } = body;
      assert.ok(wrappedKeyIv);
      await expectInvalid(withoutIv);
    });

    it('rechaza campos de más', async () => {
      const body = await newCard();
      for (const extra of [{ groupId: demoGroup.id }, { userId: ids.admin }, { isOwner: true }]) {
        await expectInvalid({ ...body, ...extra });
      }
    });

    it('rechaza versiones que no son enteros positivos', async () => {
      const body = await newCard();
      for (const keyVersion of [0, -1, 1.5, '1', null]) await expectInvalid({ ...body, keyVersion });
    });

    it('rechaza un id que no es UUID v4 y valores con otra forma', async () => {
      const body = await newCard();
      await expectInvalid({ ...body, id: '123' });
      await expectInvalid({ ...body, cvv: body.number });
      await expectInvalid({ ...body, number: { ...body.number, extra: 'x' } });
    });

    it('responde 400 a un JSON ilegible', async () => {
      await expectResponse(client.request('POST', groupCardsPath(demoGroup.id), { token: tokens.admin, body: '{ roto' }), 400, INVALID);
    });
  });

  describe('modificación y borrado', () => {
    const patch = (token, groupId, cardId, body) => client.request('PATCH', `${groupCardsPath(groupId)}/${cardId}`, { token, body });
    const del = (token, groupId, cardId) => client.request('DELETE', `${groupCardsPath(groupId)}/${cardId}`, { token });
    const row = (id) => server.knex('CARD').where({ id }).first();

    it('cambia solo expiry y updatedAt, y conserva la envoltura', async () => {
      const body = await newCard();
      await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      const before = await row(body.id);
      const wrapBefore = await server.knex('GROUP_CARD').where({ cardId: body.id }).first();
      const K_t = await abrirClaveTarjetaGrupo(K_G, body);
      const changes = await cifrarValores(K_t, body.id, { expiry: '09/2032' });
      const response = await expectResponse(patch(tokens.admin, demoGroup.id, body.id, changes), 200);
      assert.deepEqual(Object.keys(await response.json()).sort(), GROUP_CARD_KEYS);
      const after = await row(body.id);
      assert.notEqual(after.expiryCiphertext, before.expiryCiphertext);
      assert.equal(after.numberCiphertext, before.numberCiphertext);
      assert.equal(after.cvvCiphertext, before.cvvCiphertext);
      assert.equal(after.createdAt, before.createdAt);
      assert.notEqual(after.updatedAt, before.updatedAt);
      assert.deepEqual(await server.knex('GROUP_CARD').where({ cardId: body.id }).first(), wrapBefore);
      const seen = (await listAs(tokens.employee)).groupCards.find((card) => card.id === body.id);
      assert.equal((await descifrarTarjetaGrupo(K_G, seen)).expiry, '09/2032');
    });

    it('rechaza en la modificación la envoltura, la versión o un cuerpo vacío', async () => {
      const body = await newCard();
      await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      for (const extra of [{ wrappedKey: body.wrappedKey }, { keyVersion: 1 }, {}]) {
        await expectResponse(patch(tokens.admin, demoGroup.id, body.id, { ...extra }), 400, INVALID);
      }
      await expectResponse(patch(tokens.admin, demoGroup.id, body.id, { cvv: body.cvv, keyVersion: 1 }), 400, INVALID);
    });

    it('borra la tarjeta (204) y desaparece de groupCards de los miembros', async () => {
      const body = await newCard();
      await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      await expectResponse(del(tokens.admin, demoGroup.id, body.id), 204);
      assert.equal(await row(body.id), undefined);
      assert.ok(!(await listAs(tokens.employee)).groupCards.some((card) => card.id === body.id));
    });

    it('responde 404 a una tarjeta de otro grupo por la ruta de su grupo, sin cambiarla', async () => {
      const foreign = await insertGroupCard(otherGroup);
      const before = await row(foreign.id);
      await expectResponse(patch(tokens.admin, demoGroup.id, foreign.id, { cvv: foreign.cvv }), 404, CARD_NOT_FOUND);
      await expectResponse(del(tokens.admin, demoGroup.id, foreign.id), 404, CARD_NOT_FOUND);
      assert.deepEqual(await row(foreign.id), before);
    });

    it('responde 404 a una tarjeta personal por la ruta del grupo, sin cambiarla', async () => {
      const personal = await server.knex('USER_CARD').where({ userId: ids.employee }).first();
      const before = await row(personal.cardId);
      const value = { iv: before.cvvIv, ciphertext: before.cvvCiphertext };
      await expectResponse(patch(tokens.admin, demoGroup.id, personal.cardId, { cvv: value }), 404, CARD_NOT_FOUND);
      await expectResponse(del(tokens.admin, demoGroup.id, personal.cardId), 404, CARD_NOT_FOUND);
      assert.deepEqual(await row(personal.cardId), before);
    });

    it('responde 404 en un grupo ajeno, 403 a un empleado y 404 a un id que no es UUID', async () => {
      const body = await newCard();
      await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      await expectResponse(patch(tokens.admin2, demoGroup.id, body.id, { cvv: body.cvv }), 404, GROUP_NOT_FOUND);
      await expectResponse(del(tokens.admin2, demoGroup.id, body.id), 404, GROUP_NOT_FOUND);
      await expectResponse(patch(tokens.employee, demoGroup.id, body.id, { cvv: body.cvv }), 403, FORBIDDEN);
      await expectResponse(del(tokens.employee, demoGroup.id, body.id), 403, FORBIDDEN);
      await expectResponse(del(tokens.admin, demoGroup.id, '123'), 404, CARD_NOT_FOUND);
      assert.ok(await row(body.id));
    });
  });

  describe('las rutas personales no escriben tarjetas grupales', () => {
    const personalPatch = (token, id, body) => client.request('PATCH', `${CARDS}/${id}`, { token, body });
    const personalDelete = (token, id) => client.request('DELETE', `${CARDS}/${id}`, { token });

    it('responde 403 a un miembro, también al creador, y la tarjeta no cambia', async () => {
      const body = await newCard();
      await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      const before = await server.knex('CARD').where({ id: body.id }).first();
      for (const token of [tokens.employee, tokens.admin]) {
        await expectResponse(personalPatch(token, body.id, { cvv: body.cvv }), 403, FORBIDDEN);
        await expectResponse(personalDelete(token, body.id), 403, FORBIDDEN);
      }
      assert.deepEqual(await server.knex('CARD').where({ id: body.id }).first(), before);
    });

    it('responde 404 a quien no es miembro, igual que a una tarjeta inexistente', async () => {
      const body = await newCard();
      await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      await expectResponse(personalPatch(tokens.outsider, body.id, { cvv: body.cvv }), 404, CARD_NOT_FOUND);
      await expectResponse(personalDelete(tokens.outsider, body.id), 404, CARD_NOT_FOUND);
      await expectResponse(personalDelete(tokens.outsider, randomUUID()), 404, CARD_NOT_FOUND);
    });
  });

  describe('el servidor no puede leer las tarjetas grupales', () => {
    it('ni CARD ni GROUP_CARD contienen datos en claro ni claves sin envolver', async () => {
      const body = await newCard({ number: '4111111111111111', expiry: '11/2033', cvv: '4321' });
      await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
      const dump = JSON.stringify([
        await server.knex('CARD').where({ id: body.id }),
        await server.knex('GROUP_CARD').where({ cardId: body.id }),
      ]);
      for (const secret of ['4111111111111111', '11/2033', '4321']) assert.ok(!dump.includes(secret));
      const group = await server.knex('GROUP_CARD').where({ cardId: body.id }).first();
      assert.equal(Buffer.from(group.wrappedKey, 'base64').length, 48);
    });
  });

  describe('borrado del grupo', () => {
    it('borra el grupo con sus tarjetas: GROUP_CARD y CARD', async () => {
      const cards = [];
      for (let index = 0; index < 2; index += 1) {
        const body = await newCard();
        await expectResponse(post(tokens.admin, demoGroup.id, body), 201);
        cards.push(body.id);
      }
      const groupCardIds = (await server.knex('GROUP_CARD').where({ groupId: demoGroup.id })).map((r) => r.cardId);
      assert.ok(groupCardIds.length >= 3);
      await expectResponse(client.request('DELETE', `/api/private/admin/groups/${demoGroup.id}`, { token: tokens.admin }), 204);
      assert.deepEqual(await server.knex('GROUP_CARD').where({ groupId: demoGroup.id }), []);
      assert.deepEqual(await server.knex('CARD').whereIn('id', groupCardIds), []);
      // Las de otros grupos y las personales siguen.
      assert.ok((await server.knex('GROUP_CARD').where({ groupId: otherGroup })).length > 0);
      assert.equal((await listAs(tokens.employee)).cards.length, 1);
      assert.deepEqual((await listAs(tokens.employee)).groupCards, []);
    });
  });
});
