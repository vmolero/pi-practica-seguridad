import assert from 'node:assert/strict';
import { afterEach, before, describe, it } from 'node:test';
import { abrirClavePrivada, generarClavesUsuario, importarClavePublica } from '../security/claves-usuario.js';
import { generarClaveGrupo } from '../security/claves-grupo.js';
import { abrirClavesDeGrupos, cargarClavesDeGrupos } from './group-keys.js';
import { clearSession, getGroupKey, setToken, setUserKeys } from './session.js';

let keys;
let grupos;

before(async () => {
  const generadas = await generarClavesUsuario('contraseña de prueba');
  keys = {
    publicKey: await importarClavePublica(generadas.publicKey),
    privateKey: await abrirClavePrivada('contraseña de prueba', generadas),
  };
  const [g1] = await generarClaveGrupo([{ id: 1, K_U: keys.publicKey }]);
  const [g2] = await generarClaveGrupo([{ id: 1, K_U: keys.publicKey }]);
  grupos = [
    { id: 7, keyVersion: 1, wrappedKey: g1.wrappedKey },
    { id: 8, keyVersion: 1, wrappedKey: g2.wrappedKey },
    { id: 9, keyVersion: 2, wrappedKey: g2.wrappedKey }, // otra versión: no se abre
  ];
});

afterEach(() => clearSession());

describe('abrirClavesDeGrupos', () => {
  it('abre y guarda en la sesión las que se pueden abrir, sin afectar a las demás', async () => {
    setUserKeys(keys);
    const estado = await abrirClavesDeGrupos(grupos);
    assert.deepEqual([...estado.entries()].sort(), [[7, true], [8, true], [9, false]]);
    assert.ok(getGroupKey(7));
    assert.ok(getGroupKey(8));
    assert.equal(getGroupKey(9), null);
  });

  it('sin k_U en la sesión no abre nada', async () => {
    const estado = await abrirClavesDeGrupos(grupos);
    assert.equal(estado.size, 0);
    assert.equal(getGroupKey(7), null);
  });

  it('si se cierra la sesión mientras se abren, no guarda ninguna K_G', async () => {
    setUserKeys(keys);
    const pendiente = abrirClavesDeGrupos(grupos);
    clearSession();
    await pendiente;
    assert.equal(getGroupKey(7), null);
    assert.equal(getGroupKey(8), null);
  });

  it('si entra otro usuario mientras se abren, no le deja las K_G del anterior', async () => {
    setUserKeys(keys);
    const pendiente = abrirClavesDeGrupos(grupos);
    clearSession();
    setUserKeys({ publicKey: keys.publicKey, privateKey: { otra: true } });
    await pendiente;
    assert.equal(getGroupKey(7), null);
  });
});

describe('cargarClavesDeGrupos (paso 14)', () => {
  const originalFetch = globalThis.fetch;
  let peticiones;

  function stubFetch(status = 200) {
    peticiones = 0;
    globalThis.fetch = async () => {
      peticiones += 1;
      return new Response(JSON.stringify(status === 200 ? { groups: grupos } : {}), { status });
    };
  }

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('carga y abre una sola vez por sesión y comparte la promesa', async () => {
    setToken('jwt');
    setUserKeys(keys);
    stubFetch();
    const [a, b] = await Promise.all([cargarClavesDeGrupos(), cargarClavesDeGrupos()]);
    assert.equal(a, b);
    await cargarClavesDeGrupos();
    assert.equal(peticiones, 1);
    assert.equal(a.groups.length, 3);
    assert.equal(a.estado.get(7), true);
    assert.ok(getGroupKey(7));
  });

  it('clearSession descarta la carga: la sesión siguiente vuelve a cargar', async () => {
    setToken('jwt');
    setUserKeys(keys);
    stubFetch();
    await cargarClavesDeGrupos();
    clearSession();
    assert.equal(getGroupKey(7), null);
    setToken('jwt');
    setUserKeys(keys);
    await cargarClavesDeGrupos();
    assert.equal(peticiones, 2);
  });

  it('si la carga falla se descarta y se puede reintentar', async () => {
    setToken('jwt');
    setUserKeys(keys);
    stubFetch(500);
    await assert.rejects(cargarClavesDeGrupos());
    stubFetch();
    assert.equal((await cargarClavesDeGrupos()).estado.get(7), true);
  });
});
