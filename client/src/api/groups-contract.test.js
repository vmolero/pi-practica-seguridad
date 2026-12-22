import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ContratoError, CONTRATO_ERROR, cifrarContrato, huellaHex } from '../security/contrato.js';
import { createContract, createGroup, descargarContrato, getContract } from './groups.js';
import { clearSession, getGroupKeysLoad, setGroupKey, setGroupKeysLoad, setToken } from './session.js';

const subtle = globalThis.crypto.subtle;
const G = 7;
const TEXTO = '# Contrato de corresponsabilidad del grupo «Viajes»\n';
const originalFetch = globalThis.fetch;
let calls;

function stubFetch(reply) {
  globalThis.fetch = async (path, options) => {
    calls.push({ path, options });
    const { status = 200, body } = typeof reply === 'function' ? reply(path, options) : reply;
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
}

// document y URL simulados: guardan el enlace, el Blob y la revocación.
function entorno() {
  const registro = { enlaces: [], blobs: [], revocadas: [], appended: 0 };
  const document = {
    body: { appendChild: () => { registro.appended += 1; } },
    createElement: (tag) => {
      const enlace = { tag, click() { registro.enlaces.push({ ...this }); }, remove() { registro.appended -= 1; } };
      return enlace;
    },
  };
  const URL = {
    createObjectURL: (blob) => { registro.blobs.push(blob); return `blob:prueba/${registro.blobs.length}`; },
    revokeObjectURL: (url) => registro.revocadas.push(url),
  };
  return { registro, entorno: { document, URL } };
}

const nuevaK_G = () => subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);

describe('api/groups: contrato (paso 15)', () => {
  let consola;
  const original = { ...console };

  beforeEach(() => {
    calls = [];
    consola = [];
    setToken('jwt-de-prueba');
    for (const m of ['log', 'info', 'warn', 'error', 'debug']) console[m] = (...a) => consola.push(a);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.assign(console, original);
    clearSession();
  });

  it('createContract envía solo los campos del contrato cifrado a la ruta del administrador', async () => {
    stubFetch({ status: 201, body: { groupId: G, hash: 'h', keyVersion: 1, createdAt: 't' } });
    const datos = { contract: { iv: 'iv', ciphertext: 'c', texto: 'no' }, wrappedKey: 'w', wrappedKeyIv: 'vw', keyVersion: 1, hash: 'h', K_C: 'no' };
    assert.deepEqual(await createContract(G, datos), { groupId: G, hash: 'h', keyVersion: 1, createdAt: 't' });
    assert.equal(calls[0].path, '/api/private/admin/groups/7/contract');
    assert.equal(calls[0].options.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      contract: { iv: 'iv', ciphertext: 'c' }, wrappedKey: 'w', wrappedKeyIv: 'vw', keyVersion: 1, hash: 'h',
    });
  });

  it('createContract: 409 muestra el mensaje del servidor', async () => {
    stubFetch({ status: 409, body: { error: 'El grupo ya tiene contrato' } });
    await assert.rejects(
      createContract(G, { contract: { iv: 'a', ciphertext: 'b' }, wrappedKey: 'c', wrappedKeyIv: 'd', keyVersion: 1, hash: 'e' }),
      { message: 'El grupo ya tiene contrato' },
    );
  });

  it('getContract pide la ruta del miembro y codifica el id', async () => {
    stubFetch({ status: 404, body: { error: 'Contrato no encontrado' } });
    await assert.rejects(getContract('1/../x'), { message: 'Contrato no encontrado' });
    assert.equal(calls[0].path, '/api/private/groups/1%2F..%2Fx/contract');
  });

  it('createGroup descarta la carga de grupos de la sesión', async () => {
    setGroupKeysLoad(Promise.resolve({ groups: [], estado: new Map() }));
    stubFetch({ status: 201, body: { id: G } });
    await createGroup({ name: 'G', members: [{ id: 1, wrappedKey: 'w' }] });
    assert.equal(getGroupKeysLoad(), null);
  });

  it('descargarContrato abre, descarga contrato-grupo-<G>.md, revoca la URL y devuelve la huella', async () => {
    const K_G = await nuevaK_G();
    setGroupKey(G, K_G);
    const cifrado = await cifrarContrato(K_G, G, 1, TEXTO);
    stubFetch({ body: { groupId: G, ...cifrado, createdAt: 't' } });
    const { registro, entorno: e } = entorno();

    assert.equal(await descargarContrato(G, e), huellaHex(cifrado.hash));
    assert.equal(registro.enlaces.length, 1);
    assert.equal(registro.enlaces[0].download, 'contrato-grupo-7.md');
    assert.equal(registro.enlaces[0].href, 'blob:prueba/1');
    assert.deepEqual(registro.revocadas, ['blob:prueba/1']);
    assert.equal(registro.appended, 0);
    assert.equal(registro.blobs[0].type, 'text/markdown;charset=utf-8');
    assert.equal(await registro.blobs[0].text(), TEXTO);
    assert.deepEqual(consola, []);
  });

  it('descargarContrato: sin K_G en la sesión no descarga nada', async () => {
    const cifrado = await cifrarContrato(await nuevaK_G(), G, 1, TEXTO);
    stubFetch({ body: { groupId: G, ...cifrado } });
    const { registro, entorno: e } = entorno();
    await assert.rejects(descargarContrato(G, e), (err) => err instanceof ContratoError && err.message === CONTRATO_ERROR);
    assert.equal(registro.blobs.length, 0);
  });

  it('descargarContrato: si la apertura falla no crea Blob ni enlace y no escribe en la consola', async () => {
    const K_G = await nuevaK_G();
    setGroupKey(G, K_G);
    const cifrado = await cifrarContrato(K_G, G, 1, TEXTO);
    const otro = await cifrarContrato(K_G, G, 1, `${TEXTO}x`);
    stubFetch({ body: { groupId: G, ...cifrado, hash: otro.hash } });
    const { registro, entorno: e } = entorno();
    await assert.rejects(descargarContrato(G, e), ContratoError);
    assert.equal(registro.blobs.length, 0);
    assert.equal(registro.enlaces.length, 0);
    assert.deepEqual(consola, []);
  });

  it('descargarContrato: 404 muestra «Contrato no encontrado»', async () => {
    setGroupKey(G, await nuevaK_G());
    stubFetch({ status: 404, body: { error: 'Contrato no encontrado' } });
    const { registro, entorno: e } = entorno();
    await assert.rejects(descargarContrato(G, e), { message: 'Contrato no encontrado' });
    assert.equal(registro.blobs.length, 0);
  });

  it('descargarContrato revoca la URL aunque falle el clic', async () => {
    const K_G = await nuevaK_G();
    setGroupKey(G, K_G);
    stubFetch({ body: { groupId: G, ...(await cifrarContrato(K_G, G, 1, TEXTO)) } });
    const { registro, entorno: e } = entorno();
    e.document.createElement = () => { throw new Error('sin DOM'); };
    await assert.rejects(descargarContrato(G, e), /sin DOM/);
    assert.deepEqual(registro.revocadas, ['blob:prueba/1']);
  });
});
