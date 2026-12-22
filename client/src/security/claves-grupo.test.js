import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { before, describe, it } from 'node:test';
import { abrirClavePrivada, fromBase64, generarClavesUsuario, importarClavePublica, toBase64 } from './claves-usuario.js';
import { importarClaveServidor, mensajeCertificado } from './certificados.js';
import {
  ClaveGrupoError, ETIQUETA_CLAVE_GRUPO, LONGITUD_CLAVE_GRUPO, MiembroNoCertificadoError,
  abrirClaveGrupo, envolverClaveGrupo, envolverClaveParaMiembros, etiquetaClaveGrupo, generarClaveGrupo,
  generarClaveGrupoYClave,
} from './claves-grupo.js';
import { abrirClaveTarjeta, cifrarTarjeta } from './tarjetas-cifradas.js';

const subtle = globalThis.crypto.subtle;

// Tres usuarios con su par RSA-OAEP de 2048 bits (paso 7). Tarda: una vez.
let ana;
let bea;
let carla;

async function usuario(password) {
  const keys = await generarClavesUsuario(password);
  return {
    publicKey: keys.publicKey,
    K_U: await importarClavePublica(keys.publicKey),
    k_U: await abrirClavePrivada(password, keys),
  };
}

// Par de firma del servidor de prueba (paso 11): firma como el servidor.
const servidor = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const K_S = await importarClaveServidor(servidor.publicKey);
const certificar = (entrada) => sign('sha256', mensajeCertificado(entrada), { key: servidor.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
// Entrada de GET /admin/public-keys para un usuario.
function entrada(id, u, email = `u${id}@empresa.com`) {
  const datos = { id, email, publicKey: u.publicKey };
  return { ...datos, certificate: certificar(datos) };
}

function alterada(base64, index = 0) {
  const data = fromBase64(base64);
  data[index] ^= 0x01;
  return toBase64(data);
}

const rechaza = (promise) => assert.rejects(promise, (error) => error instanceof ClaveGrupoError);

// Dos K_G (no exportables) son la misma si lo que envuelve una lo desenvuelve la otra.
async function mismaClave(K_G1, K_G2) {
  const prueba = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const envuelta = await subtle.wrapKey('raw', prueba, K_G1, { name: 'AES-GCM', iv });
  try {
    await subtle.unwrapKey('raw', envuelta, K_G2, { name: 'AES-GCM', iv }, 'AES-GCM', true, ['encrypt']);
    return true;
  } catch {
    return false;
  }
}

describe('claves-grupo', () => {
  before(async () => {
    [ana, bea, carla] = await Promise.all([usuario('ana-12345'), usuario('bea-12345'), usuario('carla-12345')]);
  });

  it('la etiqueta fija el propósito y la versión', () => {
    assert.equal(new TextDecoder().decode(etiquetaClaveGrupo(1)), `${ETIQUETA_CLAVE_GRUPO}:v1`);
    assert.equal(new TextDecoder().decode(etiquetaClaveGrupo(7)), 'pi-tarjetas/clave-grupo/v1:v7');
    for (const v of [0, -1, 1.5, '1', null, undefined]) assert.throws(() => etiquetaClaveGrupo(v), ClaveGrupoError);
  });

  it('genera una envoltura de 256 bytes por miembro, en orden', async () => {
    const envolturas = await generarClaveGrupo([{ id: 1, K_U: ana.K_U }, { id: 2, K_U: bea.K_U }, { id: 3, K_U: carla.K_U }]);
    assert.deepEqual(envolturas.map((e) => e.id), [1, 2, 3]);
    for (const { wrappedKey } of envolturas) assert.equal(fromBase64(wrappedKey).length, 256);
    assert.equal(new Set(envolturas.map((e) => e.wrappedKey)).size, 3);
  });

  it('cada miembro abre la misma K_G, no exportable y solo para envolver claves', async () => {
    const [wa, wb, wc] = await generarClaveGrupo([{ id: 1, K_U: ana.K_U }, { id: 2, K_U: bea.K_U }, { id: 3, K_U: carla.K_U }]);
    const K_Ga = await abrirClaveGrupo(ana.k_U, { wrappedKey: wa.wrappedKey, keyVersion: 1 });
    const K_Gb = await abrirClaveGrupo(bea.k_U, { wrappedKey: wb.wrappedKey, keyVersion: 1 });
    const K_Gc = await abrirClaveGrupo(carla.k_U, { wrappedKey: wc.wrappedKey, keyVersion: 1 });
    assert.equal(K_Ga.extractable, false);
    assert.equal(K_Ga.algorithm.name, 'AES-GCM');
    assert.equal(K_Ga.algorithm.length, LONGITUD_CLAVE_GRUPO * 8);
    assert.deepEqual([...K_Ga.usages].sort(), ['unwrapKey', 'wrapKey']);
    assert.ok(await mismaClave(K_Ga, K_Gb));
    assert.ok(await mismaClave(K_Gb, K_Gc));
    await assert.rejects(subtle.exportKey('raw', K_Ga));
    await assert.rejects(subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, K_Ga, new Uint8Array(4)));
  });

  it('cada grupo tiene una K_G distinta', async () => {
    const [g1] = await generarClaveGrupo([{ id: 1, K_U: ana.K_U }]);
    const [g2] = await generarClaveGrupo([{ id: 1, K_U: ana.K_U }]);
    const K_G1 = await abrirClaveGrupo(ana.k_U, { ...g1, keyVersion: 1 });
    const K_G2 = await abrirClaveGrupo(ana.k_U, { ...g2, keyVersion: 1 });
    assert.equal(await mismaClave(K_G1, K_G2), false);
  });

  it('no se abre con la k_U de otro miembro', async () => {
    const [wa] = await generarClaveGrupo([{ id: 1, K_U: ana.K_U }]);
    await rechaza(abrirClaveGrupo(bea.k_U, { ...wa, keyVersion: 1 }));
  });

  it('no se abre con la etiqueta de otra versión', async () => {
    const [w2] = await generarClaveGrupo([{ id: 1, K_U: ana.K_U }], 2);
    await rechaza(abrirClaveGrupo(ana.k_U, { ...w2, keyVersion: 1 }));
    await abrirClaveGrupo(ana.k_U, { ...w2, keyVersion: 2 });
  });

  it('no se abre sin etiqueta, como la clave de una tarjeta (paso 10)', async () => {
    const [wa] = await generarClaveGrupo([{ id: 1, K_U: ana.K_U }]);
    await assert.rejects(abrirClaveTarjeta(ana.k_U, wa.wrappedKey));
  });

  it('la clave de una tarjeta (paso 10) no se abre como K_G', async () => {
    const tarjeta = await cifrarTarjeta(ana.K_U, {
      id: '4f1c2a3e-5b6d-4c7e-8f90-a1b2c3d4e5f6', number: '4111111111111111', expiry: '12/2030', cvv: '123',
    });
    await rechaza(abrirClaveGrupo(ana.k_U, { wrappedKey: tarjeta.wrappedKey, keyVersion: 1 }));
  });

  it('rechaza envolturas alteradas, base64 roto, vacías o sin versión', async () => {
    const [wa] = await generarClaveGrupo([{ id: 1, K_U: ana.K_U }]);
    await rechaza(abrirClaveGrupo(ana.k_U, { wrappedKey: alterada(wa.wrappedKey), keyVersion: 1 }));
    await rechaza(abrirClaveGrupo(ana.k_U, { wrappedKey: alterada(wa.wrappedKey, 255), keyVersion: 1 }));
    await rechaza(abrirClaveGrupo(ana.k_U, { wrappedKey: '%%%no-base64%%%', keyVersion: 1 }));
    await rechaza(abrirClaveGrupo(ana.k_U, { wrappedKey: '', keyVersion: 1 }));
    await rechaza(abrirClaveGrupo(ana.k_U, { wrappedKey: wa.wrappedKey }));
    await rechaza(abrirClaveGrupo(ana.k_U));
  });

  it('rechaza una envoltura válida de algo que no mide 32 bytes', async () => {
    const corta = await envolverClaveGrupo(ana.K_U, new Uint8Array(16), 1);
    await rechaza(abrirClaveGrupo(ana.k_U, { wrappedKey: corta, keyVersion: 1 }));
  });

  it('generarClaveGrupo exige al menos un miembro', async () => {
    await rechaza(generarClaveGrupo([]));
    await rechaza(generarClaveGrupo(undefined));
  });

  it('envolverClaveParaMiembros verifica cada certificado y envuelve para todos', async () => {
    const miembros = [{ id: 1, name: 'Ana' }, { id: 2, name: 'Bea' }];
    const { envolturas, K_G } = await envolverClaveParaMiembros(K_S, miembros, [entrada(2, bea), entrada(1, ana)]);
    assert.deepEqual(envolturas.map((e) => e.id), [1, 2]);
    const K_Ga = await abrirClaveGrupo(ana.k_U, { ...envolturas[0], keyVersion: 1 });
    const K_Gb = await abrirClaveGrupo(bea.k_U, { ...envolturas[1], keyVersion: 1 });
    assert.ok(await mismaClave(K_Ga, K_Gb));
    // La K_G que se queda el administrador (paso 15) es la misma que abren los miembros.
    assert.ok(await mismaClave(K_G, K_Ga));
  });

  it('generarClaveGrupoYClave devuelve K_G no exportable, solo con wrapKey y unwrapKey (paso 15)', async () => {
    const { envolturas, K_G } = await generarClaveGrupoYClave([{ id: 1, K_U: ana.K_U }]);
    assert.equal(envolturas.length, 1);
    assert.equal(K_G.extractable, false);
    assert.deepEqual([...K_G.usages].sort(), ['unwrapKey', 'wrapKey']);
    await assert.rejects(subtle.exportKey('raw', K_G));
    assert.ok(await mismaClave(K_G, await abrirClaveGrupo(ana.k_U, { ...envolturas[0], keyVersion: 1 })));
  });

  it('envolverClaveParaMiembros nombra al miembro sin clave certificada y no envuelve', async () => {
    const miembros = [{ id: 1, name: 'Ana' }, { id: 2, name: 'Bea' }];
    await assert.rejects(
      envolverClaveParaMiembros(K_S, miembros, [entrada(1, ana)]),
      (error) => error instanceof MiembroNoCertificadoError && error.message === 'La clave de Bea no está certificada por el servidor.',
    );
    await assert.rejects(envolverClaveParaMiembros(K_S, miembros, undefined), MiembroNoCertificadoError);
  });

  it('envolverClaveParaMiembros rechaza una clave sustituida (el certificado es de otra)', async () => {
    const miembros = [{ id: 1, name: 'Ana' }, { id: 2, name: 'Bea' }];
    const sustituida = { ...entrada(2, bea), publicKey: carla.publicKey };
    await assert.rejects(
      envolverClaveParaMiembros(K_S, miembros, [entrada(1, ana), sustituida]),
      (error) => error instanceof MiembroNoCertificadoError && error.message.includes('Bea'),
    );
    // El certificado de Ana presentado como el del id 2 tampoco vale: ata el id.
    const otroId = { ...entrada(1, ana), id: 2 };
    await assert.rejects(envolverClaveParaMiembros(K_S, miembros, [entrada(1, ana), otroId]), MiembroNoCertificadoError);
  });

  it('borra los bytes de K_G aunque falle una envoltura', async () => {
    const original = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    let generados;
    globalThis.crypto.getRandomValues = (array) => {
      generados = original(array);
      return generados;
    };
    try {
      await rechaza(generarClaveGrupo([{ id: 1, K_U: ana.K_U }, { id: 2, K_U: null }]).catch(() => {
        throw new ClaveGrupoError();
      }));
    } finally {
      globalThis.crypto.getRandomValues = original;
    }
    assert.equal(generados.length, LONGITUD_CLAVE_GRUPO);
    assert.ok(generados.every((byte) => byte === 0));
  });
});
