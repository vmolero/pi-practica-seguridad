import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, it } from 'node:test';
import { generarClavesUsuario } from './claves-usuario.js';
import {
  CertificadoError, ETIQUETA_CERTIFICADO, importarClaveServidor, mensajeCertificado, verificarClavePublica,
} from './certificados.js';

// Par del servidor de prueba. Se firma con node:crypto igual que el servidor
// (ECDSA P-256, SHA-256, formato P1363) y se verifica con Web Crypto.
const servidor = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const otroServidor = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

const firmar = (bytes, key = servidor.privateKey, dsaEncoding = 'ieee-p1363') => sign('sha256', bytes, { key, dsaEncoding }).toString('base64');
const certificar = (usuario, key) => firmar(mensajeCertificado(usuario), key);

const ana = { id: 3, email: 'ana@empresa.com', publicKey: (await generarClavesUsuario('ana-12345')).publicKey };
const bea = { id: 4, email: 'bea@empresa.com', publicKey: (await generarClavesUsuario('bea-12345')).publicKey };
const K_S = await importarClaveServidor(servidor.publicKey);

const rechaza = (datos) => assert.rejects(verificarClavePublica(K_S, datos), CertificadoError);

describe('verificarClavePublica', () => {
  it('acepta un certificado válido y devuelve K_U para cifrar', async () => {
    const K_U = await verificarClavePublica(K_S, { ...ana, certificate: certificar(ana) });
    assert.equal(K_U.algorithm.name, 'RSA-OAEP');
    assert.deepEqual(K_U.usages, ['encrypt']);
  });

  it('rechaza una clave pública sustituida por otra clave válida', async () => {
    await rechaza({ ...ana, publicKey: bea.publicKey, certificate: certificar(ana) });
  });

  it('rechaza el certificado de otro usuario copiado junto con su clave', async () => {
    await rechaza({ ...ana, publicKey: bea.publicKey, certificate: certificar(bea) });
  });

  it('rechaza si cambian el email o el id', async () => {
    const certificate = certificar(ana);
    await rechaza({ ...ana, email: 'otra@empresa.com', certificate });
    await rechaza({ ...ana, id: 99, certificate });
  });

  it('rechaza un certificado con un byte alterado', async () => {
    const bytes = Buffer.from(certificar(ana), 'base64');
    bytes[0] ^= 0x01;
    await rechaza({ ...ana, certificate: bytes.toString('base64') });
  });

  it('rechaza una firma válida de k_S sobre un mensaje sin la etiqueta', async () => {
    const sinEtiqueta = new TextEncoder().encode(JSON.stringify([ana.id, ana.email, ana.publicKey]));
    await rechaza({ ...ana, certificate: firmar(sinEtiqueta) });
    const otraEtiqueta = new TextEncoder().encode(JSON.stringify(['pi-tarjetas/jwt/v1', ana.id, ana.email, ana.publicKey]));
    await rechaza({ ...ana, certificate: firmar(otraEtiqueta) });
  });

  it('rechaza un certificado firmado por otra clave', async () => {
    await rechaza({ ...ana, certificate: certificar(ana, otroServidor.privateKey) });
  });

  it('rechaza una firma en formato DER (solo se acepta P1363 de 64 bytes)', async () => {
    await rechaza({ ...ana, certificate: firmar(mensajeCertificado(ana), servidor.privateKey, 'der') });
  });

  it('rechaza datos que faltan o mal formados', async () => {
    const certificate = certificar(ana);
    await rechaza({ ...ana, certificate: undefined });
    await rechaza({ ...ana, certificate: 'no-es-base64!' });
    await rechaza({ ...ana, publicKey: undefined, certificate });
    await rechaza({ ...ana, id: '3', certificate });
    await rechaza(undefined);
  });

  it('rechaza una clave que verifica pero no es RSA-OAEP', async () => {
    const ecKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey
      .export({ type: 'spki', format: 'der' }).toString('base64');
    const usuario = { ...ana, publicKey: ecKey };
    await rechaza({ ...usuario, certificate: certificar(usuario) });
  });
});

describe('importarClaveServidor', () => {
  it('acepta PEM y SPKI en base64, solo para verificar', async () => {
    const base64 = servidor.publicKey.replace(/-----(BEGIN|END) PUBLIC KEY-----|\s+/g, '');
    const key = await importarClaveServidor(base64);
    assert.deepEqual(key.usages, ['verify']);
    assert.equal(key.algorithm.namedCurve, 'P-256');
  });
});

describe('mensajeCertificado', () => {
  it('es el array JSON con la etiqueta', () => {
    const texto = new TextDecoder().decode(mensajeCertificado({ id: 1, email: 'a@b.c', publicKey: 'K' }));
    assert.equal(texto, JSON.stringify([ETIQUETA_CERTIFICADO, 1, 'a@b.c', 'K']));
  });
});
