import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { abrirClavePrivada, fromBase64, generarClavesUsuario, importarClavePublica, toBase64 } from './claves-usuario.js';
import { abrirClaveGrupo, generarClaveGrupo } from './claves-grupo.js';
import { cifrarTarjetaGrupo } from './tarjetas-cifradas.js';
import {
  CONTRATO_ERROR, CONTRATO_HASH_LENGTH, CONTRATO_WRAPPED_KEY_LENGTH, ContratoError, MAX_CONTRATO_BYTES,
  aadContrato, aadEnvolturaContrato, abrirContrato, cifrarContrato, huellaHex,
} from './contrato.js';

const subtle = globalThis.crypto.subtle;
const G = 7;
const TEXTO = '# Contrato de corresponsabilidad del grupo «Viajes»\n\n- Ana (ana@empresa.com)\n';

const nuevaK_G = () => subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
const bytes = (b64) => fromBase64(b64).length;
const rechaza = (promise) => assert.rejects(promise, (e) => e instanceof ContratoError && e.message === CONTRATO_ERROR);

function alterado(base64, index = 0) {
  const data = fromBase64(base64);
  data[index] ^= 0x01;
  return toBase64(data);
}

let K_G;
before(async () => {
  K_G = await nuevaK_G();
});

describe('contrato cifrado (paso 15)', () => {
  it('AAD de c_C y de w_C,G', () => {
    assert.equal(new TextDecoder().decode(aadContrato(G)), 'contrato:7');
    assert.equal(new TextDecoder().decode(aadEnvolturaContrato(G, 3)), 'contrato:7:v3');
    assert.throws(() => aadContrato(0), TypeError);
    assert.throws(() => aadEnvolturaContrato(G, 1.5), TypeError);
  });

  it('tamaños: c_C = n + 16, VI 12, w_C,G 48, VI_w 12 y h_C 32', async () => {
    const cifrado = await cifrarContrato(K_G, G, 1, TEXTO);
    const n = new TextEncoder().encode(TEXTO).length;
    assert.equal(bytes(cifrado.contract.ciphertext), n + 16);
    assert.equal(bytes(cifrado.contract.iv), 12);
    assert.equal(bytes(cifrado.wrappedKey), CONTRATO_WRAPPED_KEY_LENGTH);
    assert.equal(CONTRATO_WRAPPED_KEY_LENGTH, 48);
    assert.equal(bytes(cifrado.wrappedKeyIv), 12);
    assert.equal(bytes(cifrado.hash), CONTRATO_HASH_LENGTH);
    assert.equal(cifrado.keyVersion, 1);
    assert.deepEqual(Object.keys(cifrado).sort(), ['contract', 'hash', 'keyVersion', 'wrappedKey', 'wrappedKeyIv']);
  });

  it('h_C es SHA-256 del texto en UTF-8', async () => {
    const cifrado = await cifrarContrato(K_G, G, 1, TEXTO);
    const esperado = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(TEXTO)));
    assert.deepEqual(fromBase64(cifrado.hash), esperado);
  });

  it('dos cifrados del mismo contrato: todo distinto salvo h_C', async () => {
    const a = await cifrarContrato(K_G, G, 1, TEXTO);
    const b = await cifrarContrato(K_G, G, 1, TEXTO);
    assert.notEqual(a.contract.iv, b.contract.iv);
    assert.notEqual(a.contract.ciphertext, b.contract.ciphertext);
    assert.notEqual(a.wrappedKey, b.wrappedKey);
    assert.notEqual(a.wrappedKeyIv, b.wrappedKeyIv);
    assert.equal(a.hash, b.hash);
  });

  it('el texto en claro no aparece en lo que se envía', async () => {
    const cifrado = await cifrarContrato(K_G, G, 1, TEXTO);
    const enviado = JSON.stringify(cifrado);
    assert.ok(!enviado.includes('Viajes'));
    assert.ok(!enviado.includes(toBase64(new TextEncoder().encode(TEXTO))));
  });

  it('se abre con la misma K_G y devuelve el mismo texto', async () => {
    const cifrado = await cifrarContrato(K_G, G, 1, TEXTO);
    assert.equal(await abrirContrato(K_G, G, cifrado), TEXTO);
  });

  it('dos miembros con su propia copia de K_G leen lo mismo', async () => {
    const ana = await generarClavesUsuario('ana-1234');
    const bea = await generarClavesUsuario('bea-1234');
    const k_ana = await abrirClavePrivada('ana-1234', ana);
    const k_bea = await abrirClavePrivada('bea-1234', bea);
    const [wa, wb] = await generarClaveGrupo([
      { id: 1, K_U: await importarClavePublica(ana.publicKey) },
      { id: 2, K_U: await importarClavePublica(bea.publicKey) },
    ]);
    const K_Ga = await abrirClaveGrupo(k_ana, { ...wa, keyVersion: 1 });
    const K_Gb = await abrirClaveGrupo(k_bea, { ...wb, keyVersion: 1 });
    const cifrado = await cifrarContrato(K_Ga, G, 1, TEXTO);
    assert.equal(await abrirContrato(K_Gb, G, cifrado), TEXTO);
  });

  it('falla con otro grupo, otra versión u otra K_G', async () => {
    const cifrado = await cifrarContrato(K_G, G, 1, TEXTO);
    await rechaza(abrirContrato(K_G, G + 1, cifrado));
    await rechaza(abrirContrato(K_G, G, { ...cifrado, keyVersion: 2 }));
    await rechaza(abrirContrato(await nuevaK_G(), G, cifrado));
  });

  it('una envoltura de tarjeta (w_t,G) no se abre como la del contrato', async () => {
    const cifrado = await cifrarContrato(K_G, G, 1, TEXTO);
    const tarjeta = await cifrarTarjetaGrupo(K_G, 1, {
      id: '4f1c2a3e-5b6d-4c7e-8f90-a1b2c3d4e5f6', number: '4111111111111111', expiry: '12/2030', cvv: '123',
    });
    await rechaza(abrirContrato(K_G, G, { ...cifrado, wrappedKey: tarjeta.wrappedKey, wrappedKeyIv: tarjeta.wrappedKeyIv }));
  });

  it('falla si cambia un byte de c_C, de su VI, de w_C,G o de su VI', async () => {
    const c = await cifrarContrato(K_G, G, 1, TEXTO);
    await rechaza(abrirContrato(K_G, G, { ...c, contract: { ...c.contract, ciphertext: alterado(c.contract.ciphertext, 5) } }));
    await rechaza(abrirContrato(K_G, G, { ...c, contract: { ...c.contract, iv: alterado(c.contract.iv) } }));
    await rechaza(abrirContrato(K_G, G, { ...c, wrappedKey: alterado(c.wrappedKey, 40) }));
    await rechaza(abrirContrato(K_G, G, { ...c, wrappedKeyIv: alterado(c.wrappedKeyIv) }));
  });

  it('falla si h_C no es el de ese contrato', async () => {
    const c = await cifrarContrato(K_G, G, 1, TEXTO);
    const otro = await cifrarContrato(K_G, G, 1, `${TEXTO}x`);
    await rechaza(abrirContrato(K_G, G, { ...c, hash: otro.hash }));
    await rechaza(abrirContrato(K_G, G, { ...c, hash: alterado(c.hash) }));
  });

  it('falla con datos ausentes, base64 roto o tamaños distintos', async () => {
    const c = await cifrarContrato(K_G, G, 1, TEXTO);
    await rechaza(abrirContrato(K_G, G, undefined));
    await rechaza(abrirContrato(K_G, G, { ...c, contract: undefined }));
    await rechaza(abrirContrato(K_G, G, { ...c, wrappedKey: '%%%' }));
    await rechaza(abrirContrato(K_G, G, { ...c, hash: toBase64(new Uint8Array(20)) }));
  });

  it('K_C abierta no es exportable: unwrapKey la crea solo con decrypt', async () => {
    const c = await cifrarContrato(K_G, G, 1, TEXTO);
    const K_C = await subtle.unwrapKey(
      'raw', fromBase64(c.wrappedKey), K_G,
      { name: 'AES-GCM', iv: fromBase64(c.wrappedKeyIv), additionalData: aadEnvolturaContrato(G, 1), tagLength: 128 },
      'AES-GCM', false, ['decrypt'],
    );
    assert.equal(K_C.extractable, false);
    await assert.rejects(subtle.exportKey('raw', K_C));
  });

  it('con una versión o un grupo no válidos no genera K_C ni cifra nada', async () => {
    const original = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    let llamadas = 0;
    globalThis.crypto.getRandomValues = (a) => { llamadas += 1; return original(a); };
    try {
      await assert.rejects(cifrarContrato(K_G, G, 0, TEXTO), TypeError);
      await assert.rejects(cifrarContrato(K_G, G, 1.5, TEXTO), TypeError);
      await assert.rejects(cifrarContrato(K_G, 'abc', 1, TEXTO), TypeError);
      await assert.rejects(cifrarContrato(K_G, G, 1, ''), TypeError);
      await assert.rejects(cifrarContrato(K_G, G, 1, 'x'.repeat(MAX_CONTRATO_BYTES + 1)), RangeError);
    } finally {
      globalThis.crypto.getRandomValues = original;
    }
    assert.equal(llamadas, 0);
  });

  it('borra los bytes de K_C aunque falle la envoltura', async () => {
    const original = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    let raw;
    globalThis.crypto.getRandomValues = (a) => {
      const r = original(a);
      if (!raw && a.length === 32) raw = a;
      return r;
    };
    // Una K_G sin uso wrapKey hace fallar wrapKey.
    const sinWrap = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['unwrapKey']);
    try {
      await assert.rejects(cifrarContrato(sinWrap, G, 1, TEXTO));
    } finally {
      globalThis.crypto.getRandomValues = original;
    }
    assert.ok(raw);
    assert.ok(raw.every((b) => b === 0));
  });

  it('huella en hexadecimal en grupos de 4', () => {
    const hash = toBase64(Uint8Array.from({ length: 32 }, (_, i) => i));
    const huella = huellaHex(hash);
    assert.equal(huella.split(' ').length, 16);
    assert.ok(huella.startsWith('0001 0203'));
  });
});
