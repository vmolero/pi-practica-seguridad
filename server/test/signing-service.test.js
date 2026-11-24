import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  SIGNATURE_LENGTH, SigningKeyError, createSigningService, loadSigningService, parseSigningKey,
} from '../src/infrastructure/security/signing-service.js';

const pem = (type, options) => generateKeyPairSync(type, {
  ...options,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
}).privateKey;

const P256 = pem('ec', { namedCurve: 'prime256v1' });
const P384 = pem('ec', { namedCurve: 'secp384r1' });
const RSA = pem('rsa', { modulusLength: 2048 });

const directory = mkdtempSync(join(tmpdir(), 'firma-test-'));
after(() => rmSync(directory, { recursive: true, force: true }));

describe('parseSigningKey', () => {
  it('acepta una clave privada ECDSA P-256', () => {
    assert.equal(parseSigningKey(P256).asymmetricKeyDetails.namedCurve, 'prime256v1');
  });

  it('rechaza RSA, otras curvas y lo que no es una clave', () => {
    assert.throws(() => parseSigningKey(RSA), SigningKeyError);
    assert.throws(() => parseSigningKey(P384), SigningKeyError);
    assert.throws(() => parseSigningKey('no es una clave'), SigningKeyError);
  });
});

describe('createSigningService', () => {
  const service = createSigningService(P256);
  const message = Buffer.from('mensaje de prueba');

  it('firma en formato P1363 de 64 bytes y la firma verifica', () => {
    const signature = service.sign(message);
    assert.equal(signature.length, SIGNATURE_LENGTH);
    assert.equal(service.verify(message, signature), true);
  });

  it('dos firmas del mismo mensaje son distintas (nonce aleatorio) y ambas verifican', () => {
    const first = service.sign(message);
    const second = service.sign(message);
    assert.notDeepEqual(first, second);
    assert.equal(service.verify(message, second), true);
  });

  it('una firma no vale para otro mensaje ni alterada', () => {
    const signature = service.sign(message);
    assert.equal(service.verify(Buffer.from('otro mensaje'), signature), false);
    signature[10] ^= 0x01;
    assert.equal(service.verify(message, signature), false);
  });

  it('expone K_S y no expone k_S', () => {
    assert.match(service.publicKeyPem, /BEGIN PUBLIC KEY/);
    assert.doesNotMatch(JSON.stringify(service), /PRIVATE KEY/);
    assert.deepEqual(Object.keys(service).sort(), ['publicKeyPem', 'sign', 'verify']);
  });
});

describe('loadSigningService', () => {
  it('lee la clave del fichero', () => {
    const file = join(directory, 'buena.pem');
    writeFileSync(file, P256);
    assert.equal(loadSigningService(file).sign(Buffer.from('x')).length, SIGNATURE_LENGTH);
  });

  it('si falta el fichero dice la ruta y cómo generarla', () => {
    const file = join(directory, 'no-existe.pem');
    assert.throws(() => loadSigningService(file), (error) => {
      assert.ok(error instanceof SigningKeyError);
      assert.ok(error.message.includes(file));
      assert.match(error.message, /npm run claves:servidor/);
      return true;
    });
  });

  it('rechaza una clave RSA sin incluir el contenido del fichero en el error', () => {
    const file = join(directory, 'rsa.pem');
    writeFileSync(file, RSA);
    assert.throws(() => loadSigningService(file), (error) => {
      assert.match(error.message, /ECDSA P-256/);
      assert.doesNotMatch(error.message, /BEGIN/);
      return true;
    });
  });
});
