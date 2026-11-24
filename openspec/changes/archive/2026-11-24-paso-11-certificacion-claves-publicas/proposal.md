# Propuesta: certificación de claves públicas por el servidor

## Why

Es el primer paso del [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md).
En el paso 13 el navegador del administrador envolverá la clave de grupo `K_G`
con la clave pública `K_U` de cada miembro, y esas claves se las da el
servidor. Hoy `USER.publicKey` es un texto más de la base de datos: quien
pueda escribir en ella (una copia robada que se restaura, un error de
permisos, un administrador de sistemas malicioso) puede poner su propia clave
pública en lugar de la de un miembro y leer todo lo que se comparta con él.
El enunciado pide expresamente «firma de claves públicas» como contramedida.

## What Changes

- **Par de firma del servidor `(K_S, k_S)`**, ECDSA P-256 con SHA-256. Un
  script nuevo (`npm run claves:servidor`) lo genera en `server/keys/`,
  excluido de git como `server/certs/`. `k_S` se lee del fichero (ruta
  configurable con `SERVER_SIGNING_KEY_FILE`), nunca de la base de datos. El
  mismo par servirá para la firma asimétrica del JWT pendiente en
  `paso-2-middleware-jwt` (ES256), aunque ese cambio no forma parte de este paso.
- **Certificado de cada clave pública**:
  `σ_U = Sig_kS("pi-tarjetas/clave-publica/v1", id_U, email_U, K_U)`,
  guardado en la columna nueva `USER.publicKeyCertificate`. El servidor lo
  firma en el alta, en la misma transacción que crea el usuario. Un script
  certifica a los usuarios que ya existen, y la semilla certifica a los suyos.
- **Ruta nueva para el administrador**:
  `GET /api/private/admin/public-keys?ids=1,2,3` devuelve
  `{ id, email, publicKey, certificate }` de cada usuario pedido.
- **El cliente verifica antes de usar.** El navegador conoce `K_S` porque
  Vite la incluye al compilar, igual que ya lee los certificados TLS. El
  módulo nuevo `client/src/security/certificados.js` comprueba `σ_U` y
  devuelve la `K_U` importada solo si la firma es válida. Si no lo es, lanza
  un error y la clave no se usa. En este paso nadie la usa todavía: el
  consumidor es el paso 13. Aquí se prueba con tests y con el script.
- **Script de ejemplo** `scripts/certificado-clave.mjs <email>`: muestra el
  mensaje firmado, `σ_U` y el resultado de verificarlo, para la memoria y
  para `docs/criptografia-implementada.md`.

**Qué queda igual.** El login, las claves del usuario, el cifrado de las
tarjetas y el JWT (sigue con HMAC provisional) no cambian. Los usuarios no
notan nada en la interfaz.

## Capabilities

### New Capabilities

- `certificacion-claves`: par de firma del servidor, certificado de cada clave
  pública, ruta de claves certificadas y verificación en el cliente.

### Modified Capabilities

Ninguna. El alta de usuarios conserva su contrato. Que además certifique la
clave se especifica en `certificacion-claves`.

## Impact

- Servidor: `config.js` (ruta de `k_S`), `infrastructure/security/` (servicio
  de firma nuevo), `user-admin-service.js` y `user-repository.js` (certificar
  en el alta), `admin-router.js` (ruta nueva), migración nueva, semilla.
- Cliente: `client/src/security/certificados.js` (nuevo), `vite.config.js`
  (inyecta `K_S`), `client/src/api/admin-users.js` (función para pedir claves
  certificadas).
- Scripts: `scripts/generar-claves-servidor.mjs`, `scripts/certificar-usuarios.mjs`
  y `scripts/certificado-clave.mjs`. `package.json` añade `claves:servidor`.
- Sin dependencias nuevas: firma y verificación con `node:crypto` y Web Crypto.

## Documentación afectada

- `README.md`: «Puesta en marcha» (`npm run claves:servidor`), «Seguridad»
  y «API» (ruta de claves certificadas).
- `docs/primera-memoria/implementacion-y-seguridad.md`: sección nueva
  «Certificación de claves públicas (paso 11)» con notación inequívoca, y
  actualización de «Lo que este paso no protege» del paso 9 (`K_U` sin firma).
- `docs/primera-memoria/manual-de-usuario.md`: generar las claves del
  servidor antes del primer arranque.
- `docs/primera-memoria/stack-tecnologico.md`: ECDSA P-256 de `node:crypto`
  y Web Crypto.
- Este cambio añade código criptográfico (firma y verificación), así que hay
  que actualizar **`docs/criptografia-implementada.md`**: tabla «Dónde está el
  código», operación paso a paso y ejemplo con valores reales reproducible
  con `scripts/certificado-clave.mjs`.
- `docs/glosario-simbolos-diagramas.md`: `K_S`, `k_S`, `σ_U`.

## Security

Mejora la seguridad: cierra la sustitución de claves públicas en la base de
datos, que es el requisito previo para compartir tarjetas en los pasos 13 a 16.

- **Secreto nuevo:** `k_S`. Va en un fichero fuera de git con permisos
  `600`. No se registra en logs ni se devuelve en ninguna respuesta. Si
  falta, el servidor no arranca y dice cómo generarla. No se crea ninguna
  clave de desarrollo pública como alternativa.
- **Superficie nueva:** una ruta de lectura solo para administradores. Expone
  claves públicas, que no son secretas, y nunca la sal, el hash ni la clave
  privada cifrada.
- **Lo que no cubre:** si el atacante controla el propio servidor (su código o
  `k_S`), puede certificar claves falsas. El certificado protege frente a
  cambios en la base de datos, no frente a un servidor comprometido. Se dirá
  en la memoria.
