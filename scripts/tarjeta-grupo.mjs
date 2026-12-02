// Ejemplo reproducible de una tarjeta de grupo (paso 14) para la memoria y
// docs/criptografia-implementada.md. Usa las mismas funciones que el navegador.
//
//   K_t   clave AES-256 aleatoria de la tarjeta
//   AAD_w = "tarjeta:<id>:v<v>"
//   w_t,G = AES-256-GCM(K_G, VI_w, K_t, AAD_w)   48 bytes
//   c_x   = AES-256-GCM(K_t, VI_x, m_x, "<id>:<campo>")   como en el paso 10
//
// Uso:
//   node scripts/tarjeta-grupo.mjs [--id-mal] [--version-mal]
//       Genera una K_G de prueba, cifra una tarjeta de prueba fija para el
//       grupo, abre la envoltura y descifra. --id-mal intenta abrirla con el
//       id de otra tarjeta y --version-mal con otra versión de K_G: las dos
//       fallan con TarjetaCifradaError.
//
// AVISO: imprime K_G y K_t en hexadecimal para poder comparar las
// operaciones. Son claves generadas para la demostración, no las de ningún
// usuario ni grupo real; la aplicación nunca muestra, guarda ni envía K_G ni K_t.
// No lee ni escribe la base de datos.

import { fromBase64 } from '../client/src/security/claves-usuario.js';
import {
  TarjetaCifradaError, aadEnvolturaGrupo, abrirClaveTarjetaGrupo, cifrarTarjetaGrupo, descifrarTarjetaGrupo,
} from '../client/src/security/tarjetas-cifradas.js';

const subtle = globalThis.crypto.subtle;
const idMal = process.argv.includes('--id-mal');
const versionMal = process.argv.includes('--version-mal');
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const b64hex = (base64) => hex(fromBase64(base64));

// Tarjeta de prueba fija (número de prueba de Mastercard).
const TARJETA = { id: '3f2b6c1a-8d4e-4f7a-9b2c-5e6d7f8a9b0c', number: '5555555555554444', expiry: '06/2029', cvv: '321' };
const VERSION = 1;

console.warn('AVISO: imprime claves de demostración en hexadecimal. No uses estos valores para nada real.\n');

// K_G de prueba. En la aplicación se genera en el navegador del administrador
// (paso 13) y nunca es exportable; aquí se importa dos veces solo para
// poder imprimirla.
const rawG = globalThis.crypto.getRandomValues(new Uint8Array(32));
const K_G = await subtle.importKey('raw', rawG, 'AES-GCM', false, ['wrapKey', 'unwrapKey']);
console.log('K_G               ', hex(rawG));
rawG.fill(0);

const cifrada = await cifrarTarjetaGrupo(K_G, VERSION, TARJETA);
console.log('id                ', cifrada.id);
console.log('AAD_w             ', new TextDecoder().decode(aadEnvolturaGrupo(cifrada.id, VERSION)));
console.log('VI_w   (12 bytes) ', b64hex(cifrada.wrappedKeyIv));
console.log('w_t,G  (48 bytes) ', b64hex(cifrada.wrappedKey));
for (const campo of ['number', 'expiry', 'cvv']) {
  console.log(`c_${campo.padEnd(6)} (${fromBase64(cifrada[campo].ciphertext).length} B)`.padEnd(18), b64hex(cifrada[campo].ciphertext));
}

// Solo para la demostración: abrir la envoltura como exportable para ver K_t.
// abrirClaveTarjetaGrupo la abre siempre como no exportable.
const K_t_demo = await subtle.unwrapKey(
  'raw', fromBase64(cifrada.wrappedKey), K_G,
  { name: 'AES-GCM', iv: fromBase64(cifrada.wrappedKeyIv), additionalData: aadEnvolturaGrupo(cifrada.id, VERSION), tagLength: 128 },
  'AES-GCM', true, ['decrypt'],
);
console.log('K_t               ', hex(await subtle.exportKey('raw', K_t_demo)));

const K_t = await abrirClaveTarjetaGrupo(K_G, cifrada);
console.log('K_t abierta: exportable =', K_t.extractable, '| usos =', K_t.usages.join(', '));

const intento = { ...cifrada };
if (idMal) intento.id = '0a1b2c3d-4e5f-4a6b-9c8d-7e6f5a4b3c2d';
if (versionMal) intento.keyVersion = VERSION + 1;
try {
  const claro = await descifrarTarjetaGrupo(K_G, intento);
  console.log('\nDescifrada:', claro.number, claro.expiry, claro.cvv);
} catch (error) {
  if (!(error instanceof TarjetaCifradaError)) throw error;
  const causa = [idMal && `id ${intento.id}`, versionMal && `versión ${intento.keyVersion}`].filter(Boolean).join(' y ');
  console.log(`\nNo se abre con ${causa}: ${error.message}`);
  process.exitCode = 1;
}
