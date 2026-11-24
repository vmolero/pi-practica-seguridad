// Genera el par de firma del servidor (paso 11): ECDSA P-256.
//
//   k_S  server/keys/firma-privada.pem   PKCS#8, permisos 600, nunca en git
//   K_S  server/keys/firma-publica.pem   SPKI; Vite la incluye en el cliente
//
// Con k_S el servidor firma el certificado de cada clave pública de usuario,
// σ_U = Sig_kS(M_U). Si se regenera el par, los certificados anteriores dejan
// de valer: hay que ejecutar `node scripts/certificar-usuarios.mjs --todos`.
//
// Uso: npm run claves:servidor [-- --force]
// Solo usa node:crypto, así que funciona igual en Windows y en Linux.

import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KEYS_DIR = join(ROOT, 'server', 'keys');
const PRIVATE_FILE = join(KEYS_DIR, 'firma-privada.pem');
const PUBLIC_FILE = join(KEYS_DIR, 'firma-publica.pem');

const force = process.argv.includes('--force');

if (!force && (existsSync(PRIVATE_FILE) || existsSync(PUBLIC_FILE))) {
  console.error(
    `Ya existen claves de firma en ${relative(ROOT, KEYS_DIR)}. No se sobrescriben.\n`
      + 'Si de verdad quieres un par nuevo, usa "npm run claves:servidor -- --force" y '
      + 'después "node scripts/certificar-usuarios.mjs --todos": los certificados actuales dejarán de valer.',
  );
  process.exit(1);
}

// prime256v1 es el nombre de OpenSSL para P-256 (secp256r1).
const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

mkdirSync(KEYS_DIR, { recursive: true });
writeFileSync(PRIVATE_FILE, privateKey, { mode: 0o600 });
// En Windows chmod solo cambia el atributo de solo lectura; los permisos los
// controla la ACL de la carpeta del usuario.
chmodSync(PRIVATE_FILE, 0o600);
writeFileSync(PUBLIC_FILE, publicKey);

console.log(`Clave privada de firma (k_S): ${relative(ROOT, PRIVATE_FILE)}`);
console.log(`Clave pública de firma (K_S): ${relative(ROOT, PUBLIC_FILE)}`);
if (force) {
  console.log('Par regenerado: ejecuta "node scripts/certificar-usuarios.mjs --todos" para volver a certificar a los usuarios.');
}
