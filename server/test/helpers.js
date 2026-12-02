import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { derivarClaves, generarClavesUsuario, toBase64 } from '../../client/src/security/claves-usuario.js';
import { createDatabase } from '../src/infrastructure/database/knex.js';

let testUserKeys;

// Par de firma del servidor solo para los tests (paso 11): se genera uno por
// proceso en una carpeta temporal y se fuerza SERVER_SIGNING_KEY_FILE, así
// que la semilla y el servidor de pruebas nunca usan las claves de server/keys/.
const signingKeyDirectory = mkdtempSync(join(tmpdir(), 'tarjetas-firma-'));
const testSigningPair = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
export const TEST_SIGNING_KEY_FILE = join(signingKeyDirectory, 'firma-privada.pem');
export const TEST_SIGNING_PUBLIC_KEY_PEM = testSigningPair.publicKey;
writeFileSync(TEST_SIGNING_KEY_FILE, testSigningPair.privateKey, { mode: 0o600 });
process.env.SERVER_SIGNING_KEY_FILE = TEST_SIGNING_KEY_FILE;
process.on('exit', () => rmSync(signingKeyDirectory, { recursive: true, force: true }));

/**
 * Material de claves válido para las altas de prueba, generado una sola vez
 * por proceso con el mismo módulo que usa el navegador (RSA 2048 tarda).
 * Devuelve { publicKey, encryptedPrivateKey, privateKeyIv } en base64.
 */
export function getTestUserKeys(password = 'inicial123') {
  testUserKeys ??= generarClavesUsuario(password);
  return testUserKeys;
}

/**
 * Clave de login K_L de una contraseña, en base64, tal como la envía el
 * navegador (misma derivación que el cliente y la semilla).
 */
export async function loginKeyFor(password) {
  const { K_L, K_D } = await derivarClaves(password);
  K_D.fill(0);
  return toBase64(K_L);
}

/** Clave pública RSA de 1024 bits (SPKI en base64): demasiado corta. */
export function weakPublicKey() {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
  return publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
}

/**
 * Crea una base de datos SQLite temporal con las migraciones y el seed aplicados.
 * Devuelve { knex, cleanup }.
 */
export async function createTestDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'tarjetas-test-'));
  const knex = createDatabase({ filename: join(directory, 'test.sqlite') });
  await knex.migrate.latest();
  await knex.seed.run();

  return {
    knex,
    async cleanup() {
      await knex.destroy();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

/**
 * Cuerpo cifrado de un alta de tarjeta, tal como lo envía el navegador,
 * generado con el módulo del cliente y envuelto con `publicKey` (SPKI en
 * base64). `overrides` permite fijar id, number, expiry (MM/AAAA) y cvv.
 */
export async function encryptedTestCard(publicKey, overrides = {}) {
  const { importarClavePublica } = await import('../../client/src/security/claves-usuario.js');
  const { cifrarTarjeta } = await import('../../client/src/security/tarjetas-cifradas.js');
  const card = { id: randomUUID(), number: '5555555555554444', expiry: '12/2030', cvv: '123', ...overrides };
  return cifrarTarjeta(await importarClavePublica(publicKey), card);
}

/**
 * Material de claves del empleado de la semilla, leído de USER:
 * { publicKey, encryptedPrivateKey, privateKeyIv }.
 */
export async function employeeKeys(knex) {
  const row = await knex('USER').where({ email: 'empleado@empresa.com' }).first();
  return { publicKey: row.publicKey, encryptedPrivateKey: row.encryptedPrivateKey, privateKeyIv: row.privateKeyIv };
}

/**
 * Borra el grupo de demostración de la semilla (paso 14) con su tarjeta. Lo
 * usan los tests que necesitan usuarios sin grupos (borrar un usuario que es
 * miembro de un grupo responde 409) o una base de datos sin grupos.
 */
export async function removeDemoGroup(knex) {
  await knex('CARD').whereIn('id', knex('GROUP_CARD').select('cardId')).del();
  await knex('USER_GROUP').del();
}
