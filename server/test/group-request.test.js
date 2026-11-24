import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_GROUP_MEMBERS, parseCreateGroupRequest, parseGroupId } from '../src/infrastructure/http/group-request.js';

const range = (n) => Array.from({ length: n }, (_, i) => i + 1);
// base64 estricto de `bytes` bytes (2048 bits → 256).
const b64 = (bytes = 256) => Buffer.alloc(bytes, 7).toString('base64');
const member = (id, wrappedKey = b64()) => ({ id, wrappedKey });
const members = (...ids) => ids.map((id) => member(id));

describe('parseCreateGroupRequest', () => {
  it('acepta nombre y miembros con su envoltura y quita los espacios del nombre', () => {
    const list = members(3, 1);
    assert.deepEqual(parseCreateGroupRequest({ name: '  Viajes ', members: list }), { name: 'Viajes', members: list });
  });

  it('acepta un nombre de 100 caracteres, 50 miembros y envolturas de 256 a 512 bytes', () => {
    const result = parseCreateGroupRequest({ name: 'x'.repeat(100), members: members(...range(MAX_GROUP_MEMBERS)) });
    assert.equal(result.members.length, 50);
    assert.ok(parseCreateGroupRequest({ name: 'G', members: [member(1, b64(512)), member(2, b64(384))] }));
  });

  it('rechaza campos desconocidos (no se puede elegir el creador, la versión ni usar memberIds)', () => {
    for (const extra of [{ createdBy: 2 }, { keyVersion: 7 }, { memberIds: [1, 2] }]) {
      assert.equal(parseCreateGroupRequest({ name: 'G', members: members(1, 2), ...extra }), null, JSON.stringify(extra));
    }
  });

  it('rechaza campos desconocidos dentro de un miembro', () => {
    for (const extra of [{ keyVersion: 2 }, { email: 'x@x.com' }, { publicKey: 'K' }]) {
      assert.equal(parseCreateGroupRequest({ name: 'G', members: [member(1), { ...member(2), ...extra }] }), null, JSON.stringify(extra));
    }
  });

  it('rechaza nombres vacíos, largos o que no son texto', () => {
    for (const name of ['', '   ', 'x'.repeat(101), 42, null, undefined, ['G']]) {
      assert.equal(parseCreateGroupRequest({ name, members: members(1, 2) }), null, String(name));
    }
  });

  it('rechaza listas de miembros no válidas', () => {
    const invalid = [
      [], members(1), members(1, 1), [member(0), member(1)], [member(-1), member(1)], [member(1.5), member(1)],
      [member('1'), member(2)], [member(null), member(2)], [member(Number.MAX_SAFE_INTEGER + 1), member(1)],
      members(...range(MAX_GROUP_MEMBERS + 1)), [1, 2], [null, member(1)], '1,2', { 0: member(1) }, null, undefined,
    ];
    for (const list of invalid) {
      assert.equal(parseCreateGroupRequest({ name: 'G', members: list }), null, JSON.stringify(list)?.slice(0, 80));
    }
  });

  it('rechaza envolturas que faltan, no son base64 estricto o no miden de 256 a 512 bytes', () => {
    const valid = b64();
    const invalid = [
      undefined, null, 42, '', b64(255), b64(513), b64(128),
      `${valid.slice(0, -4)}!!!!`, valid.slice(1), `${valid} `, `${'-_'.repeat(171)}==`, `${valid}====`,
    ];
    for (const wrappedKey of invalid) {
      const list = [member(1), wrappedKey === undefined ? { id: 2 } : { id: 2, wrappedKey }];
      assert.equal(parseCreateGroupRequest({ name: 'G', members: list }), null, String(wrappedKey).slice(0, 20));
    }
  });

  it('rechaza cuerpos que no son un objeto', () => {
    for (const body of [null, [], 'G', 3, undefined]) assert.equal(parseCreateGroupRequest(body), null);
  });

  it('no devuelve los objetos que recibe', () => {
    const list = members(1, 2);
    const result = parseCreateGroupRequest({ name: 'G', members: list });
    assert.notEqual(result.members, list);
    assert.notEqual(result.members[0], list[0]);
  });
});

describe('parseGroupId', () => {
  it('acepta enteros positivos y rechaza el resto', () => {
    assert.equal(parseGroupId('7'), 7);
    for (const value of ['0', '-1', 'abc', '1.5', '01', '1e3', '', '9007199254740993', undefined]) {
      assert.equal(parseGroupId(value), null, String(value));
    }
  });
});
