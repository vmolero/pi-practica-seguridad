// Ejemplo reproducible de la clave de grupo K_G (paso 13) para la memoria y
// docs/criptografia-implementada.md. Usa las mismas funciones que el navegador.
//
//   L_v   = "pi-tarjetas/clave-grupo/v1:v<v>"
//   w_G,U = RSA-OAEP-SHA256(K_U, K_G, label = L_v)
//
// Uso:
//   node scripts/clave-grupo.mjs envolver <nombre del grupo> <email>…
//       Verifica σ_U de cada email con K_S, genera K_G, la envuelve para cada
//       uno e imprime el cuerpo de POST /api/private/admin/groups. El primer
//       email debe ser el del administrador que vaya a crear el grupo.
//   node scripts/clave-grupo.mjs abrir <email> <contraseña> <id del grupo> [--etiqueta-mal]
//       Abre k_U con la contraseña y después la envoltura de ese usuario en
//       ese grupo, leída de la base de datos. --etiqueta-mal usa la etiqueta
//       de otra versión y muestra que no se abre.
//
// AVISO: imprime K_G en hexadecimal para poder comparar las dos operaciones.
// Es una herramienta de demostración para la base de datos de desarrollo; la
// aplicación nunca muestra, guarda ni envía K_G.
//
// Lee server/data/app.sqlite y server/keys/firma-publica.pem (solo la pública).

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CertificadoError, importarClaveServidor, verificarClavePublica } from '../client/src/security/certificados.js';
import { ClaveGrupoError, abrirClaveGrupo, envolverClaveGrupo, etiquetaClaveGrupo } from '../client/src/security/claves-grupo.js';
import { abrirClavePrivada, fromBase64 } from '../client/src/security/claves-usuario.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'server', 'package.json'));
const Database = require('better-sqlite3');

const USO = 'Uso: node scripts/clave-grupo.mjs envolver <nombre> <email>… | abrir <email> <contraseña> <id del grupo> [--etiqueta-mal]';
const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const etiquetaMal = process.argv.includes('--etiqueta-mal');
const [orden, ...resto] = args;

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const corta = (texto) => (texto.length > 72 ? `${texto.slice(0, 40)}…${texto.slice(-16)} (${texto.length} caracteres)` : texto);
const decoder = new TextDecoder();

function abrirBaseDeDatos() {
  return new Database(join(root, 'server', 'data', 'app.sqlite'), { readonly: true });
}

function fallar(mensaje) {
  console.error(mensaje);
  process.exit(1);
}

async function envolver(nombre, emails) {
  if (!nombre || emails.length < 2) fallar(USO);
  const db = abrirBaseDeDatos();
  const consulta = db.prepare('SELECT id, name, email, publicKey, publicKeyCertificate AS certificate FROM USER WHERE email = ?');
  const usuarios = emails.map((email) => consulta.get(email.trim().toLowerCase()) ?? fallar(`No existe ${email}`));
  db.close();

  const K_S = await importarClaveServidor(readFileSync(join(root, 'server', 'keys', 'firma-publica.pem'), 'utf8'));
  const verificados = [];
  for (const usuario of usuarios) {
    try {
      verificados.push({ ...usuario, K_U: await verificarClavePublica(K_S, usuario) });
      console.log(`Ver_KS(M_U, σ_U) de ${usuario.email} (id ${usuario.id}) = válida`);
    } catch (error) {
      if (!(error instanceof CertificadoError)) throw error;
      fallar(`La clave de ${usuario.email} no está certificada: no se envuelve nada.`);
    }
  }

  const v = 1;
  const K_G = globalThis.crypto.getRandomValues(new Uint8Array(32));
  console.log(`\nK_G = ${hex(K_G)}   (32 bytes; solo para la demostración)`);
  console.log(`L_v = "${decoder.decode(etiquetaClaveGrupo(v))}"`);
  const members = [];
  for (const { id, email, K_U } of verificados) {
    const wrappedKey = await envolverClaveGrupo(K_U, K_G, v);
    members.push({ id, wrappedKey });
    console.log(`w_G,U de ${email} = ${corta(wrappedKey)}, ${fromBase64(wrappedKey).length} bytes`);
  }
  K_G.fill(0);

  console.log('\nCuerpo de POST /api/private/admin/groups:');
  console.log(JSON.stringify({ name: nombre, members }));
}

async function abrir(email, contrasena, grupo) {
  if (!email || !contrasena || !grupo) fallar(USO);
  const db = abrirBaseDeDatos();
  const usuario = db.prepare('SELECT id, publicKey, encryptedPrivateKey, privateKeyIv FROM USER WHERE email = ?').get(email.trim().toLowerCase());
  if (!usuario) fallar(`No existe ${email}`);
  const fila = db.prepare(`SELECT m.wrappedGroupKey, m.keyVersion, g.name FROM GROUP_MEMBER m
    JOIN USER_GROUP g ON g.id = m.groupId WHERE m.groupId = ? AND m.userId = ?`).get(Number(grupo), usuario.id);
  db.close();
  if (!fila) fallar(`${email} no es miembro del grupo ${grupo}`);

  const k_U = await abrirClavePrivada(contrasena, usuario);
  const v = etiquetaMal ? fila.keyVersion + 1 : fila.keyVersion;
  console.log(`Grupo ${grupo} («${fila.name}»), keyVersion = ${fila.keyVersion}`);
  console.log(`w_G,U = ${corta(fila.wrappedGroupKey)}`);
  console.log(`L_v usada al abrir = "${decoder.decode(etiquetaClaveGrupo(v))}"${etiquetaMal ? '   (otra versión, a propósito)' : ''}`);

  // Lo que hace abrirClaveGrupo por dentro, pero conservando los bytes para mostrarlos.
  try {
    const raw = new Uint8Array(await globalThis.crypto.subtle.decrypt(
      { name: 'RSA-OAEP', label: etiquetaClaveGrupo(v) }, k_U, fromBase64(fila.wrappedGroupKey),
    ));
    console.log(`\nK_G = ${hex(raw)}   (${raw.length} bytes; solo para la demostración)`);
    raw.fill(0);
    const K_G = await abrirClaveGrupo(k_U, { wrappedKey: fila.wrappedGroupKey, keyVersion: v });
    console.log(`abrirClaveGrupo → CryptoKey ${K_G.algorithm.name}-${K_G.algorithm.length}, exportable: ${K_G.extractable}, usos: ${K_G.usages.join(', ')}`);
  } catch (error) {
    if (error instanceof ClaveGrupoError || error.name === 'OperationError') {
      console.log('\nRSA-OAEP⁻¹ falla: la envoltura no se abre con esta etiqueta → «No se ha podido abrir la clave de este grupo».');
      process.exitCode = 2;
      return;
    }
    throw error;
  }
}

if (orden === 'envolver') await envolver(resto[0], resto.slice(1));
else if (orden === 'abrir') await abrir(resto[0], resto[1], resto[2]);
else fallar(USO);
