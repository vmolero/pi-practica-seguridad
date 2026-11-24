// Muestra el certificado de la clave pública de un usuario y lo verifica como
// lo hará el navegador (paso 11). Sirve para la memoria y para
// docs/criptografia-implementada.md.
//
//   M_U = UTF-8( JSON.stringify(["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U]) )
//   σ_U = Sig_kS(M_U)        Ver_KS(M_U, σ_U)
//
// Uso: node scripts/certificado-clave.mjs <email> [--alterar]
//   --alterar   cambia en memoria un carácter de K_U y muestra que deja de verificar
//
// Lee server/data/app.sqlite y server/keys/firma-publica.pem (solo la pública).

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CertificadoError, importarClaveServidor, mensajeCertificado, verificarClavePublica } from '../client/src/security/certificados.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'server', 'package.json'));
const Database = require('better-sqlite3');

const [email] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const alterar = process.argv.includes('--alterar');
if (!email) {
  console.error('Uso: node scripts/certificado-clave.mjs <email> [--alterar]');
  process.exit(1);
}

const db = new Database(join(root, 'server', 'data', 'app.sqlite'), { readonly: true });
const user = db.prepare('SELECT id, email, publicKey, publicKeyCertificate FROM USER WHERE email = ?').get(email.trim().toLowerCase());
db.close();
if (!user?.publicKey) {
  console.error(`No hay ningún usuario con clave pública para ${email} en server/data/app.sqlite`);
  process.exit(1);
}

const pem = readFileSync(join(root, 'server', 'keys', 'firma-publica.pem'), 'utf8');
const K_S = await importarClaveServidor(pem);

const datos = { id: user.id, email: user.email, publicKey: user.publicKey, certificate: user.publicKeyCertificate };
if (alterar) {
  // Un carácter base64 distinto en mitad del módulo RSA: sigue siendo una clave
  // con la forma correcta, pero ya no es la que se certificó.
  const i = 100;
  const nuevo = datos.publicKey[i] === 'A' ? 'B' : 'A';
  datos.publicKey = datos.publicKey.slice(0, i) + nuevo + datos.publicKey.slice(i + 1);
}

const corta = (texto) => (texto.length > 72 ? `${texto.slice(0, 40)}…${texto.slice(-24)} (${texto.length} caracteres)` : texto);
const M_U = new TextDecoder().decode(mensajeCertificado(datos));

console.log('K_S (clave pública de firma del servidor):');
console.log(pem.trim());
console.log(`\nM_U = ${corta(M_U)}`);
console.log(`      ${M_U.length} bytes; empieza por ${M_U.slice(0, 60)}`);
console.log(`σ_U = ${datos.certificate ?? '(sin certificado)'}`);
if (datos.certificate) console.log(`      ${Buffer.from(datos.certificate, 'base64').length} bytes (r ‖ s, P1363)`);
if (alterar) console.log('\nK_U alterada en memoria (carácter 100).');

try {
  await verificarClavePublica(K_S, datos);
  console.log('\nVer_KS(M_U, σ_U) = válida → K_U se puede usar para envolver claves.');
} catch (error) {
  if (!(error instanceof CertificadoError)) throw error;
  console.log(`\nVer_KS(M_U, σ_U) = NO válida → ${error.message}`);
  process.exitCode = 2;
}
