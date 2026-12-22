// Ejemplo reproducible del contrato de un grupo (paso 15) para la memoria y
// docs/criptografia-implementada.md. Usa las mismas funciones que el navegador.
//
//   K_C   clave AES-256 aleatoria del contrato
//   c_C   = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:<G>")     n + 16 bytes
//   w_C,G = AES-256-GCM(K_G, VI_w, K_C, AAD = "contrato:<G>:v<v>")    48 bytes
//   h_C   = SHA-256(contrato)                                         32 bytes
//
// Uso:
//   node scripts/contrato-grupo.mjs [--grupo-mal] [--version-mal] [--alterado]
//       Genera una K_G de prueba, rellena la plantilla con datos de prueba
//       fijos (grupo 1, fecha 22-dic-2026), cifra el contrato, lo abre y
//       comprueba h_C. --grupo-mal intenta abrirlo como si fuera del grupo 2,
//       --version-mal con otra versión de K_G y --alterado con un byte de c_C
//       cambiado: los tres fallan con ContratoError.
//
// AVISO: imprime K_G y K_C en hexadecimal para poder comparar las
// operaciones. Son claves generadas para la demostración, no las de ningún
// usuario ni grupo real; la aplicación nunca muestra, guarda ni envía K_G ni K_C.
// No lee ni escribe la base de datos.

import { fromBase64, toBase64 } from '../client/src/security/claves-usuario.js';
import { rellenarContrato } from '../client/src/contrato/plantilla.js';
import {
  ContratoError, aadContrato, aadEnvolturaContrato, abrirContrato, cifrarContrato, huellaHex,
} from '../client/src/security/contrato.js';

const subtle = globalThis.crypto.subtle;
const grupoMal = process.argv.includes('--grupo-mal');
const versionMal = process.argv.includes('--version-mal');
const alterado = process.argv.includes('--alterado');
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const b64hex = (base64) => hex(fromBase64(base64));
const corto = (h) => (h.length > 64 ? `${h.slice(0, 32)}…${h.slice(-32)}` : h);

const G = 1;
const VERSION = 1;
const ADMIN = { id: 2, name: 'Administrador de prueba', email: 'admin@empresa.com' };
const EMPLEADO = { id: 1, name: 'Empleado de prueba', email: 'empleado@empresa.com' };

console.warn('AVISO: imprime claves de demostración en hexadecimal. No uses estos valores para nada real.\n');

// K_G de prueba. En la aplicación se genera en el navegador del administrador
// (paso 13) y nunca es exportable; aquí se importa a partir de bytes solo
// para poder imprimirla.
const rawG = globalThis.crypto.getRandomValues(new Uint8Array(32));
const K_G = await subtle.importKey('raw', rawG, 'AES-GCM', false, ['wrapKey', 'unwrapKey']);
console.log('K_G                ', hex(rawG));
rawG.fill(0);

const texto = rellenarContrato({
  grupo: 'Viajes de empresa', miembros: [ADMIN, EMPLEADO], administrador: ADMIN, fecha: new Date('2026-12-22T12:00:00Z'),
});
const n = new TextEncoder().encode(texto).length;
console.log('contrato           ', `${n} bytes UTF-8, empieza por «${texto.split('\n')[0]}»`);

const cifrado = await cifrarContrato(K_G, G, VERSION, texto);
console.log('AAD_C              ', new TextDecoder().decode(aadContrato(G)));
console.log('AAD_w              ', new TextDecoder().decode(aadEnvolturaContrato(G, VERSION)));
console.log('VI_C   (12 bytes)  ', b64hex(cifrado.contract.iv));
console.log(`c_C    (${fromBase64(cifrado.contract.ciphertext).length} bytes)`.padEnd(20), corto(b64hex(cifrado.contract.ciphertext)));
console.log('VI_w   (12 bytes)  ', b64hex(cifrado.wrappedKeyIv));
console.log('w_C,G  (48 bytes)  ', b64hex(cifrado.wrappedKey));
console.log('h_C    (32 bytes)  ', b64hex(cifrado.hash));
console.log('huella             ', huellaHex(cifrado.hash));

// Solo para la demostración: abrir la envoltura como exportable para ver K_C.
// abrirContrato la abre siempre como no exportable y solo con decrypt.
const K_C_demo = await subtle.unwrapKey(
  'raw', fromBase64(cifrado.wrappedKey), K_G,
  { name: 'AES-GCM', iv: fromBase64(cifrado.wrappedKeyIv), additionalData: aadEnvolturaContrato(G, VERSION), tagLength: 128 },
  'AES-GCM', true, ['decrypt'],
);
console.log('K_C                ', hex(await subtle.exportKey('raw', K_C_demo)));

let groupId = G;
const intento = { ...cifrado, contract: { ...cifrado.contract } };
if (grupoMal) groupId = G + 1;
if (versionMal) intento.keyVersion = VERSION + 1;
if (alterado) {
  const c = fromBase64(intento.contract.ciphertext);
  c[10] ^= 0x01;
  intento.contract.ciphertext = toBase64(c);
}
try {
  const claro = await abrirContrato(K_G, groupId, intento);
  console.log('\nAbierto: h_C coincide y el texto es el mismo =', claro === texto);
} catch (error) {
  if (!(error instanceof ContratoError)) throw error;
  const causa = [grupoMal && `el grupo ${groupId}`, versionMal && `la versión ${intento.keyVersion}`, alterado && 'un byte de c_C cambiado']
    .filter(Boolean).join(', ');
  console.log(`\nNo se abre con ${causa}: ${error.message}`);
  process.exitCode = 1;
}
