// Certifica las claves públicas de los usuarios ya existentes (paso 11):
// σ_U = Sig_kS(M_U) para cada usuario con publicKey y sin certificado.
//
// Uso: node scripts/certificar-usuarios.mjs [--todos]
//   --todos   vuelve a certificar a todos (tras regenerar el par con --force)
//
// Usa la clave de SERVER_SIGNING_KEY_FILE o server/keys/firma-privada.pem y la
// base de datos server/data/app.sqlite (hay que haber migrado antes).

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/src/config.js';
import { createPublicKeyCertifier } from '../server/src/infrastructure/security/certificate-message.js';
import { loadSigningService } from '../server/src/infrastructure/security/signing-service.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'server', 'package.json'));
const Database = require('better-sqlite3');

const todos = process.argv.includes('--todos');

let certify;
try {
  certify = createPublicKeyCertifier(loadSigningService(loadConfig(process.env, { warn: () => {} }).signingKeyFile));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const db = new Database(join(root, 'server', 'data', 'app.sqlite'));
const users = db.prepare(
  `SELECT id, email, publicKey FROM USER WHERE publicKey IS NOT NULL${todos ? '' : ' AND publicKeyCertificate IS NULL'}`,
).all();
const update = db.prepare('UPDATE USER SET publicKeyCertificate = ? WHERE id = ?');
db.transaction(() => {
  for (const user of users) update.run(certify(user), user.id);
})();
db.close();

console.log(`Usuarios certificados: ${users.length}${users.length ? ` (${users.map((user) => user.email).join(', ')})` : ''}`);
