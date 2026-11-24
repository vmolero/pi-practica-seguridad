import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Certificados que genera `npm run cert`: el del cliente (lo ve el navegador)
// y el del servidor (lo verifica el proxy de /api).
const CLIENT_CERT = fileURLToPath(new URL('./certs/cert.pem', import.meta.url));
const CLIENT_KEY = fileURLToPath(new URL('./certs/key.pem', import.meta.url));
const SERVER_CERT = fileURLToPath(new URL('../server/certs/cert.pem', import.meta.url));
// Clave pública de firma del servidor K_S (paso 11), de `npm run claves:servidor`.
const SERVER_SIGNING_PUBLIC_KEY = fileURLToPath(new URL('../server/keys/firma-publica.pem', import.meta.url));

function readPem(file, description, help = 'Genera los certificados con "npm run cert" desde la raíz del proyecto.') {
  try {
    return readFileSync(file);
  } catch (error) {
    throw new Error(`No se puede leer ${description} (${file}): ${error.code ?? error.message}. ${help}`);
  }
}

// K_S se incluye en el código del cliente al compilar (también en `vite
// build`): el navegador nunca la pide a la API.
function serverSigningKeyDefine() {
  const pem = readPem(
    SERVER_SIGNING_PUBLIC_KEY,
    'la clave pública de firma del servidor',
    'Genera el par de firma con "npm run claves:servidor" desde la raíz del proyecto.',
  ).toString('utf8');
  return { __CLAVE_PUBLICA_SERVIDOR__: JSON.stringify(pem) };
}

export default defineConfig(({ command }) => {
  const define = serverSigningKeyDefine();

  // `vite build` no sirve nada y no necesita certificados.
  if (command !== 'serve') return { plugins: [react()], define };

  return {
    plugins: [react()],
    define,
    server: {
      // Solo HTTPS: sin certificado Vite no arranca (no hay alternativa HTTP).
      https: {
        cert: readPem(CLIENT_CERT, 'el certificado del cliente'),
        key: readPem(CLIENT_KEY, 'la clave privada del cliente'),
      },
      proxy: {
        '/api': {
          // El certificado del servidor es la única autoridad de confianza:
          // si la API presenta otro, el proxy rechaza la conexión.
          target: {
            protocol: 'https:',
            host: 'localhost',
            port: 3000,
            ca: readPem(SERVER_CERT, 'el certificado del servidor'),
          },
          secure: true,
          changeOrigin: true,
        },
      },
    },
  };
});
