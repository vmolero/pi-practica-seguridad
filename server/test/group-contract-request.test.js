import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  CONTRACT_HASH_LENGTH, CONTRACT_IV_LENGTH, CONTRACT_WRAPPED_KEY_IV_LENGTH, CONTRACT_WRAPPED_KEY_LENGTH,
  MAX_CONTRACT_CIPHERTEXT, MIN_CONTRACT_CIPHERTEXT, parseCreateContractRequest,
} from '../src/infrastructure/http/group-contract-request.js';

const b64 = (n) => randomBytes(n).toString('base64');
const valid = () => ({
  contract: { iv: b64(12), ciphertext: b64(100) },
  wrappedKey: b64(48),
  wrappedKeyIv: b64(12),
  keyVersion: 1,
  hash: b64(32),
});

describe('parseCreateContractRequest (paso 15)', () => {
  it('los límites son los de cifrarContrato', () => {
    assert.equal(CONTRACT_IV_LENGTH, 12);
    assert.equal(MIN_CONTRACT_CIPHERTEXT, 17);
    assert.equal(MAX_CONTRACT_CIPHERTEXT, 32784);
    assert.equal(CONTRACT_WRAPPED_KEY_LENGTH, 48);
    assert.equal(CONTRACT_WRAPPED_KEY_IV_LENGTH, 12);
    assert.equal(CONTRACT_HASH_LENGTH, 32);
  });

  it('acepta un cuerpo válido y devuelve solo sus campos', () => {
    const body = valid();
    assert.deepEqual(parseCreateContractRequest(body), body);
  });

  it('acepta c_C de 17 y de 32 784 bytes, y rechaza 16 y 32 785', () => {
    for (const [n, ok] of [[17, true], [32784, true], [16, false], [32785, false]]) {
      const body = valid();
      body.contract.ciphertext = b64(n);
      assert.equal(parseCreateContractRequest(body) !== null, ok, String(n));
    }
  });

  it('rechaza tamaños distintos de VI, w_C,G, VI_w y h_C', () => {
    const cases = [
      (b) => { b.contract.iv = b64(11); },
      (b) => { b.contract.iv = b64(13); },
      (b) => { b.wrappedKey = b64(47); },
      (b) => { b.wrappedKey = b64(49); },
      (b) => { b.wrappedKeyIv = b64(16); },
      (b) => { b.hash = b64(31); },
      (b) => { b.hash = b64(64); },
    ];
    for (const change of cases) {
      const body = valid();
      change(body);
      assert.equal(parseCreateContractRequest(body), null);
    }
  });

  it('rechaza campos de más, que falten y tipos que no son objetos', () => {
    assert.equal(parseCreateContractRequest({ ...valid(), extra: 1 }), null);
    assert.equal(parseCreateContractRequest({ ...valid(), contract: { ...valid().contract, plaintext: 'x' } }), null);
    const { hash, ...sinHash } = valid();
    assert.ok(hash);
    assert.equal(parseCreateContractRequest(sinHash), null);
    for (const body of [null, undefined, 'x', [], [valid()]]) assert.equal(parseCreateContractRequest(body), null);
    assert.equal(parseCreateContractRequest({ ...valid(), contract: null }), null);
    assert.equal(parseCreateContractRequest({ ...valid(), contract: [b64(12), b64(100)] }), null);
  });

  it('rechaza base64 no estricto', () => {
    for (const bad of ['', 'a', 'aaa=', '@@@@', `${b64(12)}\n`]) {
      assert.equal(parseCreateContractRequest({ ...valid(), wrappedKeyIv: bad }), null, JSON.stringify(bad));
    }
  });

  it('rechaza keyVersion que no es un entero ≥ 1', () => {
    for (const keyVersion of [0, -1, 1.5, '1', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(parseCreateContractRequest({ ...valid(), keyVersion }), null, String(keyVersion));
    }
  });
});
