// Tests de api/cards.js con fetch simulado (paso 14): listado con tarjetas de
// grupo descifradas con la K_G de la sesión, alta, edición y borrado por las
// rutas del grupo y vista en claro.

import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { abrirClavePrivada, generarClavesUsuario, importarClavePublica } from '../security/claves-usuario.js';
import { abrirClaveGrupo, generarClaveGrupo } from '../security/claves-grupo.js';
import { TarjetaCifradaError, cifrarTarjeta, cifrarTarjetaGrupo, descifrarTarjetaGrupo } from '../security/tarjetas-cifradas.js';
import {
  GROUP_KEY_MISSING, createGroupCard, deleteGroupCard, listCards, revealCard, updateGroupCard,
} from './cards.js';
import { clearSession, setToken, setUserKeys } from './session.js';

const originalFetch = globalThis.fetch;
const PERSONAL_ID = '11111111-1111-4111-8111-111111111111';
const GROUP_CARD_ID = '22222222-2222-4222-8222-222222222222';

let keys;
let groups; // respuesta de GET /api/private/groups
let K_G;
let personalCard;
let groupCard;
let calls;

function stubFetch(routes) {
  globalThis.fetch = async (path, options = {}) => {
    calls.push({ path, method: options.method ?? 'GET', body: options.body });
    const reply = routes(path, options);
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status ?? 200 });
  };
}

// Respuestas por defecto: una tarjeta propia, una del grupo 7 y una del grupo 8 (sin K_G).
function defaultRoutes(path) {
  if (path === '/api/private/groups') return { body: { groups } };
  if (path === '/api/private/cards') {
    return {
      body: {
        cards: [{ ...personalCard, createdAt: 't1' }],
        groupCards: [
          { ...groupCard, group: { id: 7, name: 'Viajes' }, canManage: true, createdAt: 't2' },
          { ...groupCard, id: 'otra', group: { id: 8, name: 'Otro' }, canManage: false, createdAt: 't3' },
        ],
      },
    };
  }
  return { status: 404, body: { error: 'no' } };
}

before(async () => {
  const generated = await generarClavesUsuario('contraseña de prueba');
  keys = {
    publicKey: await importarClavePublica(generated.publicKey),
    privateKey: await abrirClavePrivada('contraseña de prueba', generated),
  };
  const [wrapped] = await generarClaveGrupo([{ id: 1, K_U: keys.publicKey }]);
  groups = [
    { id: 7, name: 'Viajes', keyVersion: 1, wrappedKey: wrapped.wrappedKey, createdBy: { id: 1, name: 'Admin' }, members: [] },
    { id: 8, name: 'Otro', keyVersion: 1, wrappedKey: 'AAAA', createdBy: { id: 2, name: 'Otro' }, members: [] },
  ];
  K_G = await abrirClaveGrupo(keys.privateKey, groups[0]);
  personalCard = await cifrarTarjeta(keys.publicKey, { id: PERSONAL_ID, number: '4111111111111111', expiry: '12/2030', cvv: '123' });
  groupCard = await cifrarTarjetaGrupo(K_G, 1, { id: GROUP_CARD_ID, number: '5555555555554444', expiry: '06/2029', cvv: '321' });
});

beforeEach(() => {
  calls = [];
  setToken('jwt');
  setUserKeys(keys);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearSession();
});

after(() => {
  globalThis.fetch = originalFetch;
});

describe('api/cards con tarjetas de grupo (paso 14)', () => {
  it('listCards descifra las propias con k_U y las de grupo con K_G; sin K_G, dañada', async () => {
    stubFetch(defaultRoutes);
    const { cards, groupCards, groups: loadedGroups } = await listCards();
    assert.equal(cards[0].last4, '1111');
    assert.equal(groupCards[0].last4, '4444');
    assert.deepEqual(groupCards[0].group, { id: 7, name: 'Viajes' });
    assert.equal(groupCards[0].canManage, true);
    assert.equal(groupCards[0].expiryMonth, 6);
    assert.equal(groupCards[1].damaged, true); // la K_G del grupo 8 no se abre
    assert.equal(groupCards[1].last4, undefined);
    assert.deepEqual(loadedGroups.map((group) => group.id), [7, 8]);
    // Los resúmenes no llevan el número completo ni el CVV.
    const text = JSON.stringify({ cards, groupCards });
    for (const secret of ['4111111111111111', '5555555555554444', '"321"', '"123"']) assert.ok(!text.includes(secret));
  });

  it('carga los grupos y abre las K_G una sola vez por sesión', async () => {
    stubFetch(defaultRoutes);
    await listCards();
    await listCards();
    assert.equal(calls.filter((call) => call.path === '/api/private/groups').length, 1);
  });

  it('si falla la carga de grupos, las tarjetas propias se ven y las de grupo quedan dañadas', async () => {
    stubFetch((path) => (path === '/api/private/groups' ? { status: 500 } : defaultRoutes(path)));
    const { cards, groupCards } = await listCards();
    assert.equal(cards[0].last4, '1111');
    assert.ok(groupCards.every((card) => card.damaged));
  });

  it('createGroupCard cifra con la K_G de la sesión y envía a la ruta del grupo, sin datos en claro', async () => {
    stubFetch((path, options) => {
      if (path === '/api/private/admin/groups/7/cards' && options.method === 'POST') {
        const body = JSON.parse(options.body);
        return { status: 201, body: { ...body, group: { id: 7, name: 'Viajes' }, canManage: true, createdAt: 't' } };
      }
      return defaultRoutes(path);
    });
    await listCards();
    const created = await createGroupCard(groups[0], { number: '4000056655665556', expiryMonth: 3, expiryYear: 2031, cvv: '987' });
    const post = calls.find((call) => call.method === 'POST');
    const body = JSON.parse(post.body);
    assert.deepEqual(Object.keys(body).sort(), ['cvv', 'expiry', 'id', 'keyVersion', 'number', 'wrappedKey', 'wrappedKeyIv']);
    assert.equal(body.keyVersion, 1);
    for (const secret of ['4000056655665556', '987', '03/2031']) assert.ok(!post.body.includes(secret));
    assert.equal((await descifrarTarjetaGrupo(K_G, body)).number, '4000056655665556');
    assert.equal(created.last4, '5556');
  });

  it('createGroupCard sin la K_G del grupo no envía nada', async () => {
    stubFetch(defaultRoutes);
    await listCards();
    await assert.rejects(createGroupCard(groups[1], { number: '4111111111111111', expiryMonth: 1, expiryYear: 2030, cvv: '1' }), {
      message: GROUP_KEY_MISSING,
    });
    assert.ok(!calls.some((call) => call.method === 'POST'));
  });

  it('updateGroupCard envía solo los valores cambiados por PATCH a la ruta del grupo', async () => {
    stubFetch((path, options) => {
      if (options.method === 'PATCH') {
        return { body: { ...groupCard, ...JSON.parse(options.body), group: { id: 7, name: 'Viajes' }, canManage: true, createdAt: 't' } };
      }
      return defaultRoutes(path);
    });
    const { groupCards } = await listCards();
    const updated = await updateGroupCard(groupCards[0], { expiryMonth: 9, expiryYear: 2032 });
    const patch = calls.find((call) => call.method === 'PATCH');
    assert.equal(patch.path, `/api/private/admin/groups/7/cards/${GROUP_CARD_ID}`);
    assert.deepEqual(Object.keys(JSON.parse(patch.body)), ['expiry']);
    assert.equal(updated.expiryMonth, 9);
  });

  it('deleteGroupCard borra por la ruta del grupo', async () => {
    stubFetch((path, options) => (options.method === 'DELETE' ? { status: 204 } : defaultRoutes(path)));
    const { groupCards } = await listCards();
    await deleteGroupCard(groupCards[0]);
    assert.deepEqual(calls.at(-1), { path: `/api/private/admin/groups/7/cards/${GROUP_CARD_ID}`, method: 'DELETE', body: undefined });
  });

  it('revealCard descifra en el momento una propia y una de grupo; una dañada no', async () => {
    stubFetch(defaultRoutes);
    const { cards, groupCards } = await listCards();
    assert.deepEqual(await revealCard(cards[0]), { number: '4111111111111111', expiry: '12/2030', cvv: '123' });
    assert.deepEqual(await revealCard(groupCards[0]), { number: '5555555555554444', expiry: '06/2029', cvv: '321' });
    await assert.rejects(revealCard(groupCards[1]), TarjetaCifradaError);
  });

  it('revealCard no funciona tras cerrar la sesión', async () => {
    stubFetch(defaultRoutes);
    const { cards, groupCards } = await listCards();
    clearSession();
    await assert.rejects(revealCard(groupCards[0]));
    await assert.rejects(revealCard(cards[0]));
  });
});
