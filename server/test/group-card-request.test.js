import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CIPHERTEXT_LENGTHS } from '../src/infrastructure/http/card-request.js';
import {
  GROUP_WRAPPED_KEY_LENGTH, WRAPPED_KEY_IV_LENGTH, parseCreateGroupCardRequest,
} from '../src/infrastructure/http/group-card-request.js';

const ID = 'b6f1c2de-0000-4000-8000-000000000001';
const base64Of = (length, fill = 7) => Buffer.alloc(length, fill).toString('base64');
const value = (field) => ({ iv: base64Of(12), ciphertext: base64Of(CIPHERTEXT_LENGTHS[field]) });

function validBody() {
  return {
    id: ID,
    number: value('number'),
    expiry: value('expiry'),
    cvv: value('cvv'),
    wrappedKey: base64Of(GROUP_WRAPPED_KEY_LENGTH),
    wrappedKeyIv: base64Of(WRAPPED_KEY_IV_LENGTH),
    keyVersion: 1,
  };
}

describe('parseCreateGroupCardRequest (paso 14)', () => {
  it('acepta un alta válida y pasa el id a minúsculas', () => {
    assert.equal(GROUP_WRAPPED_KEY_LENGTH, 48);
    assert.deepEqual(parseCreateGroupCardRequest(validBody()), validBody());
    assert.equal(parseCreateGroupCardRequest({ ...validBody(), id: ID.toUpperCase() }).id, ID);
  });

  it('rechaza una envoltura que no mide 48 bytes o un VI que no mide 12', () => {
    for (const bytes of [0, 32, 47, 49, 256]) {
      assert.equal(parseCreateGroupCardRequest({ ...validBody(), wrappedKey: base64Of(bytes) }), null);
    }
    for (const bytes of [0, 11, 13, 16]) {
      assert.equal(parseCreateGroupCardRequest({ ...validBody(), wrappedKeyIv: base64Of(bytes) }), null);
    }
    assert.equal(parseCreateGroupCardRequest({ ...validBody(), wrappedKey: `${base64Of(48).slice(0, -1)}*` }), null);
  });

  it('rechaza versiones que no son enteros positivos', () => {
    for (const keyVersion of [0, -1, 1.5, '1', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(parseCreateGroupCardRequest({ ...validBody(), keyVersion }), null, String(keyVersion));
    }
    assert.equal(parseCreateGroupCardRequest({ ...validBody(), keyVersion: 7 }).keyVersion, 7);
  });

  it('rechaza campos de más o que faltan', () => {
    for (const extra of ['groupId', 'userId', 'isOwner', 'createdBy']) {
      assert.equal(parseCreateGroupCardRequest({ ...validBody(), [extra]: 1 }), null, extra);
    }
    for (const missing of Object.keys(validBody())) {
      const body = validBody();
      delete body[missing];
      assert.equal(parseCreateGroupCardRequest(body), null, missing);
    }
  });

  it('rechaza un id que no es UUID v4, valores con otra forma y cuerpos que no son objetos', () => {
    assert.equal(parseCreateGroupCardRequest({ ...validBody(), id: 'b6f1c2de-0000-1000-8000-000000000001' }), null);
    assert.equal(parseCreateGroupCardRequest({ ...validBody(), cvv: value('number') }), null);
    for (const body of [null, [], 'x', 1]) assert.equal(parseCreateGroupCardRequest(body), null);
  });
});
