import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_GROUP_MEMBER_IDS, parseCreateGroupRequest, parseGroupId } from '../src/infrastructure/http/group-request.js';

const range = (n) => Array.from({ length: n }, (_, i) => i + 1);

describe('parseCreateGroupRequest', () => {
  it('acepta nombre y miembros y quita los espacios del nombre', () => {
    assert.deepEqual(parseCreateGroupRequest({ name: '  Viajes ', memberIds: [3, 1] }), { name: 'Viajes', memberIds: [3, 1] });
  });

  it('acepta un nombre de 100 caracteres y 49 miembros', () => {
    const result = parseCreateGroupRequest({ name: 'x'.repeat(100), memberIds: range(MAX_GROUP_MEMBER_IDS) });
    assert.equal(result.memberIds.length, 49);
  });

  it('rechaza campos desconocidos (no se puede elegir el creador ni la versión)', () => {
    assert.equal(parseCreateGroupRequest({ name: 'G', memberIds: [1], createdBy: 2 }), null);
    assert.equal(parseCreateGroupRequest({ name: 'G', memberIds: [1], keyVersion: 7 }), null);
  });

  it('rechaza nombres vacíos, largos o que no son texto', () => {
    for (const name of ['', '   ', 'x'.repeat(101), 42, null, undefined, ['G']]) {
      assert.equal(parseCreateGroupRequest({ name, memberIds: [1] }), null, String(name));
    }
  });

  it('rechaza listas de miembros no válidas', () => {
    const invalid = [
      [], [1, 1], [0], [-1], [1.5], ['1'], [null], [Number.MAX_SAFE_INTEGER + 1],
      range(MAX_GROUP_MEMBER_IDS + 1), '1,2', { 0: 1 }, null, undefined,
    ];
    for (const memberIds of invalid) {
      assert.equal(parseCreateGroupRequest({ name: 'G', memberIds }), null, JSON.stringify(memberIds));
    }
  });

  it('rechaza cuerpos que no son un objeto', () => {
    for (const body of [null, [], 'G', 3, undefined]) assert.equal(parseCreateGroupRequest(body), null);
  });

  it('no devuelve el mismo array que recibe', () => {
    const memberIds = [1];
    assert.notEqual(parseCreateGroupRequest({ name: 'G', memberIds }).memberIds, memberIds);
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
