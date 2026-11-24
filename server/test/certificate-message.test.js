import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CERTIFICATE_LABEL, certificateMessage, createPublicKeyCertifier,
} from '../src/infrastructure/security/certificate-message.js';
import { loadSigningService } from '../src/infrastructure/security/signing-service.js';
import {
  ETIQUETA_CERTIFICADO, importarClaveServidor, mensajeCertificado, verificarClavePublica,
} from '../../client/src/security/certificados.js';
import { getTestUserKeys, TEST_SIGNING_KEY_FILE, TEST_SIGNING_PUBLIC_KEY_PEM } from './helpers.js';

const { publicKey } = await getTestUserKeys();

describe('certificateMessage (M_U)', () => {
  it('servidor y cliente construyen exactamente los mismos bytes', () => {
    const users = [
      { id: 1, email: 'empleado@empresa.com', publicKey },
      { id: 42, email: 'a|b@empresa.com', publicKey: 'AAAA' },
      { id: 7, email: 'comillas"y\\barra@empresa.com', publicKey: 'BBBB' },
      { id: 9007199254740991, email: 'ñandú@empresa.es', publicKey: 'CCCC' },
    ];
    for (const user of users) {
      assert.deepEqual(new Uint8Array(certificateMessage(user)), mensajeCertificado(user), user.email);
    }
  });

  it('empieza por la etiqueta de contexto, igual en los dos lados', () => {
    assert.equal(CERTIFICATE_LABEL, ETIQUETA_CERTIFICADO);
    const decoded = JSON.parse(certificateMessage({ id: 3, email: 'x@y.z', publicKey: 'K' }).toString('utf8'));
    assert.deepEqual(decoded, [CERTIFICATE_LABEL, 3, 'x@y.z', 'K']);
  });

  it('un "|" en el email no permite desplazar campos', () => {
    const a = certificateMessage({ id: 1, email: 'a|b', publicKey: 'c' });
    const b = certificateMessage({ id: 1, email: 'a', publicKey: 'b|c' });
    assert.notDeepEqual(a, b);
  });

  it('rechaza ids que no son enteros positivos', () => {
    for (const id of [0, -1, 1.5, '1', null]) {
      assert.throws(() => certificateMessage({ id, email: 'x@y.z', publicKey: 'K' }), TypeError);
    }
  });
});

describe('certificado firmado en Node y verificado con Web Crypto', () => {
  const certify = createPublicKeyCertifier(loadSigningService(TEST_SIGNING_KEY_FILE));
  const user = { id: 5, email: 'ana@empresa.com', publicKey };

  it('σ_U mide 64 bytes y el cliente lo acepta', async () => {
    const certificate = certify(user);
    assert.equal(Buffer.from(certificate, 'base64').length, 64);
    const K_S = await importarClaveServidor(TEST_SIGNING_PUBLIC_KEY_PEM);
    const K_U = await verificarClavePublica(K_S, { ...user, certificate });
    assert.equal(K_U.type, 'public');
    assert.deepEqual(K_U.usages, ['encrypt']);
  });
});
