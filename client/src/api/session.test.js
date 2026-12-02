import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  clearGroupKeys,
  clearSession,
  getGroupKey,
  getDataKey,
  getGroupKeysLoad,
  getToken,
  getUserKeys,
  setDataKey,
  setGroupKey,
  setGroupKeysLoad,
  setToken,
  setUserKeys,
} from './session.js';

describe('sesión en memoria', () => {
  beforeEach(() => clearSession());

  it('empieza vacía', () => {
    assert.equal(getToken(), null);
    assert.equal(getDataKey(), null);
    assert.equal(getUserKeys(), null);
  });

  it('devuelve lo guardado', () => {
    const keys = { publicKey: { type: 'public' }, privateKey: { type: 'private' } };
    setToken('jwt');
    setUserKeys(keys);
    assert.equal(getToken(), 'jwt');
    assert.equal(getUserKeys(), keys);
  });

  it('clearSession borra el token, rellena K_D a ceros y suelta las claves', () => {
    const K_D = new Uint8Array(16).fill(9);
    setToken('jwt');
    setDataKey(K_D);
    setUserKeys({ publicKey: {}, privateKey: {} });
    clearSession();
    assert.equal(getToken(), null);
    assert.equal(getDataKey(), null);
    assert.equal(getUserKeys(), null);
    assert.deepEqual(K_D, new Uint8Array(16));
  });

  it('guarda las claves de grupo por id y clearSession las suelta todas', () => {
    const K_G1 = { type: 'secret', id: 1 };
    setGroupKey(1, K_G1);
    setGroupKey(2, { type: 'secret', id: 2 });
    assert.equal(getGroupKey(1), K_G1);
    assert.equal(getGroupKey(3), null);
    clearSession();
    assert.equal(getGroupKey(1), null);
    assert.equal(getGroupKey(2), null);
  });

  it('clearGroupKeys suelta solo las claves de grupo', () => {
    setToken('jwt');
    setGroupKey(1, { type: 'secret' });
    clearGroupKeys();
    assert.equal(getGroupKey(1), null);
    assert.equal(getToken(), 'jwt');
  });

  it('clearSession descarta la carga compartida de grupos (paso 14)', () => {
    const carga = Promise.resolve({ groups: [] });
    setGroupKeysLoad(carga);
    assert.equal(getGroupKeysLoad(), carga);
    clearSession();
    assert.equal(getGroupKeysLoad(), null);
  });
});
