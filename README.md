# Tarjetas de empresa

Práctica de la asignatura Protección de la Información: una aplicación web SaaS para que los empleados de una empresa guarden sus tarjetas de forma segura.

Es una única base de código JavaScript con un cliente Vite + React y una API Express, gestionados desde la raíz del proyecto mediante npm workspaces.

## Estado actual

- **Cliente:** vista de login y vista de sesión, con los textos en español. El login llama al servidor real y la vista de sesión consulta la sección privada de la API con el token de sesión. Todos los usuarios tienen un dashboard **Mis tarjetas** para dar de alta, ver (enmascaradas), modificar y eliminar sus tarjetas. Los administradores ven además un panel para dar de alta, renombrar y eliminar usuarios. Al dar de alta, el formulario pide la contraseña dos veces y el navegador genera el par de claves RSA del nuevo usuario antes de enviar el alta.
- **Servidor:** Express con SQLite, organizado por capas en `server/src/`. Expone una sección pública (`POST /api/public/login`), una sección privada protegida por un middleware de autenticación con JWT (`GET /api/private/me`), las tarjetas del propio usuario (`/api/private/cards`), una sección de administración de usuarios solo para administradores (`/api/private/admin/users` y las claves públicas certificadas en `/api/private/admin/public-keys`) y un endpoint de salud. Las tarjetas se guardan en `CARD` y la relación N:N `USER_CARD`.
- **Seguridad:** el canal está cifrado: cliente y servidor solo atienden por **HTTPS**, cada uno con su propio certificado autofirmado generado con OpenSSL (ver [HTTPS y certificados](#https-y-certificados)). **La contraseña nunca sale del navegador** (paso 8): el cliente la resume (`h = H(pw)`) y la parte en dos mitades de 128 bits, la **clave de login** `K_L`, que es lo único que viaja al servidor, y la **clave de datos** `K_D`, que nunca sale del navegador. El servidor guarda de `K_L` solo una sal por usuario y un hash lento con pimienta (`h_L = scrypt(K_L ‖ pimienta, sal)`, **provisional** hasta que el equipo elija la KDF definitiva) y lo compara en tiempo constante; la pimienta se lee de `LOGIN_PEPPER`. Desde el paso 7, al dar de alta un usuario el navegador genera además el **par de claves RSA-OAEP de 2048 bits** del usuario y guarda en `USER` la clave pública y la clave privada cifrada con AES-128-CBC bajo `K_D` (`client/src/security/claves-usuario.js`), que el servidor no puede abrir. Desde el paso 9, el login devuelve ese material al propio usuario y **el navegador abre su clave privada** con `K_D`, comprueba que corresponde a la pública, se queda con el par en memoria (`CryptoKey` no exportables) y borra `K_D`; si no puede abrirla, no entra en la sesión. **PROVISIONAL:** el resumen de la contraseña es SHA-256 hasta que el equipo entregue SHA3-256. Desde el paso 10 **las tarjetas se cifran en el navegador y el servidor nunca puede leerlas**: por tarjeta se genera una clave aleatoria `K_t` (AES-256), cada valor (número, caducidad, CVV) se cifra con ella en modo GCM con datos asociados que lo ligan a su tarjeta y a su campo, y `K_t` viaja y se guarda envuelta con la clave pública del usuario (`w_U = E_K_U(K_t)`, RSA-OAEP); solo `k_U`, abierta en el login, puede recuperarla (`client/src/security/tarjetas-cifradas.js`). Desde el paso 11 **el servidor certifica la clave pública de cada usuario**: con su par de firma ECDSA P-256 (`server/keys/`) firma `σ_U = Sig_kS(M_U)`, que ata `K_U` al `id` y al email del usuario, y el navegador lo verifica con `K_S`, que va incluida en su código, antes de usar la clave de otro usuario (`client/src/security/certificados.js`). Así una clave pública cambiada en la base de datos se detecta. Desde el paso 12 hay **grupos de usuarios**: un administrador crea un grupo eligiendo a los miembros (todos con clave certificada; él siempre es miembro), cada miembro lo ve en «Mis grupos» y solo su creador lo puede borrar; un usuario que pertenece a un grupo no se puede borrar (`409`). La pertenencia y el nombre del grupo van en claro porque el servidor los necesita para autorizar. Desde el paso 13 **cada grupo tiene una clave de grupo `K_G`** que el servidor no puede leer: el navegador del administrador verifica el certificado de cada miembro, genera `K_G` (AES-256 aleatoria) y la envuelve para cada uno con su clave pública (`w_G,U = RSA-OAEP(K_U, K_G)`, con una etiqueta OAEP que fija el propósito y la versión); el servidor solo guarda las envolturas, y el navegador de cada miembro abre la suya al iniciar sesión y la guarda en memoria como `CryptoKey` no exportable (`client/src/security/claves-grupo.js`). Desde el paso 14 hay **tarjetas de grupo**: el administrador que creó un grupo guarda en él una tarjeta, cifrada igual que una personal, pero con su `K_t` envuelta con `K_G` (`w_t,G = AES-256-GCM(K_G, VI_w, K_t)`, con datos asociados `tarjeta:<id>:v<v>` que la atan a la tarjeta y a la versión de `K_G`); todos los miembros la ven y la descifran en «Mis tarjetas», pero solo el creador la modifica o la borra (`403` para los demás por las rutas personales). El panel permite además **ver en claro** el número completo y el CVV de una tarjeta durante 30 segundos, sin copiarlos a ningún sitio. Desde el paso 15 cada grupo tiene un **contrato de corresponsabilidad** que el servidor no puede leer: el navegador del administrador rellena una plantilla (`client/src/contrato/plantilla.js`) con el nombre del grupo, los miembros, el administrador y la fecha, insertando cada valor como texto inerte; lo cifra con una clave aleatoria `K_C` (`c_C = AES-256-GCM(K_C, VI_C, contrato)`, con datos asociados `contrato:<G>`), envuelve `K_C` con `K_G` (`w_C,G`, con datos asociados `contrato:<G>:v<v>`) y guarda además el resumen `h_C = SHA-256(contrato)` para la fase de firmas (`client/src/security/contrato.js`). Se genera una sola vez, justo después de crear el grupo (o con «Generar contrato»), y cada miembro lo descarga como `.md` desde «Mis grupos», tras comprobar `h_C`, y ve su huella para comparar copias. Todavía no se firma. Lo que sigue sin proteger, a propósito: el token se firma con un secreto HMAC **provisional** hasta que el equipo entregue la firma asimétrica.
- **Planificación:** el trabajo se divide en pasos pequeños propuestos como cambios de OpenSpec. Consulta la sección [Planificación](#planificación).

## Estructura

```text
.
├── client/          # Frontend: Vite + React (JavaScript, sin TypeScript)
├── server/          # Backend: Node.js + Express + Knex + SQLite (better-sqlite3)
├── docs/            # Memoria de la práctica y planes de diseño
├── scripts/         # Utilidades del proyecto (generación de certificados)
└── openspec/        # Propuestas de cambio y especificaciones (OpenSpec)
```

## Requisitos

- Node.js 20 o posterior
- npm
- OpenSSL, para generar los certificados. En Linux suele venir instalado (si no, `sudo apt install openssl`). En Windows viene con Git for Windows (`C:\Program Files\Git\usr\bin\openssl.exe`, añádelo al `PATH`) o se instala con `winget install ShiningLight.OpenSSL.Light`

## Desarrollo

```sh
npm install
npm run claves:servidor
npm run db:migrate --workspace=server
npm run db:seed --workspace=server
npm run cert
npm run dev
```

`npm run claves:servidor` genera el par de firma del servidor (ECDSA P-256) en `server/keys/`, que está fuera de git, como `certs/`. Con la clave privada `k_S` el servidor firma el certificado de la clave pública de cada usuario (paso 11). La clave pública `K_S` la incluye Vite en el código del cliente al compilar. Sin estas claves no arrancan ni el servidor ni el cliente, y tampoco funciona la semilla. Si ya tenías una base de datos de antes del paso 11, migra y ejecuta `node scripts/certificar-usuarios.mjs` para certificar a los usuarios existentes. Si regeneras el par (`npm run claves:servidor -- --force`), los certificados anteriores dejan de valer: vuelve a certificar con `node scripts/certificar-usuarios.mjs --todos`.

La semilla (`db:seed`) deriva la clave de login y genera las claves de los dos usuarios de prueba con el mismo módulo que usa el navegador, así que después de aplicar una migración nueva hay que volver a sembrar para que los usuarios puedan iniciar sesión. La semilla y el servidor deben usar la misma pimienta: o los dos sin `LOGIN_PEPPER` (pimienta de desarrollo, con aviso en consola) o los dos con el mismo valor, por ejemplo `LOGIN_PEPPER=... npm run db:seed --workspace=server` y después `LOGIN_PEPPER=... npm run dev`; con pimientas distintas el login responde `401`. La derivación solo usa Web Crypto y `scrypt` de Node (20 o posterior); está comprobada en Linux y queda pendiente comprobarla en Windows.

`npm run cert` genera los certificados autofirmados del cliente y del servidor (solo hace falta la primera vez). `npm run dev` arranca a la vez el cliente y el servidor. Abre el cliente en <https://localhost:5173>: la primera vez el navegador avisará de que el certificado no es de confianza (ver [HTTPS y certificados](#https-y-certificados)). El cliente envía las solicitudes a la API mediante el proxy de Vite; el servidor escucha en <https://localhost:3000>.

## HTTPS y certificados

Cliente y servidor **solo** atienden por HTTPS y no abren ningún puerto HTTP. Cada uno tiene su propio par de claves y su propio certificado X.509 autofirmado (RSA 2048, SHA-256, 365 días, válido para `localhost`, `127.0.0.1` y `::1`):

| Parte | Certificado y clave | Quién lo verifica |
| --- | --- | --- |
| Cliente (Vite, puerto 5173) | `client/certs/cert.pem`, `client/certs/key.pem` | El navegador |
| Servidor (API, puerto 3000) | `server/certs/cert.pem`, `server/certs/key.pem` | El proxy de Vite, que usa `server/certs/cert.pem` como única autoridad de confianza |

- `npm run cert` los genera con OpenSSL (`scripts/generar-certificados.mjs`) y muestra la huella SHA-256 de cada uno. Si ya existen no los toca; `npm run cert -- --force` los regenera (por ejemplo, cuando caducan).
- Los directorios `certs/` están en `.gitignore`: cada persona genera los suyos y las claves privadas nunca se suben al repositorio.
- Sin certificado, ni el cliente ni el servidor arrancan: muestran un error que pide ejecutar `npm run cert`. Nunca vuelven a HTTP.
- Si el servidor presenta un certificado distinto de `server/certs/cert.pem`, el proxy rechaza la conexión.

El proceso completo (qué hace cada opción de OpenSSL, cómo comprobar los certificados y cómo hacer que el navegador confíe en el del cliente) está en [certificados autofirmados](docs/primera-memoria/certificados-autofirmados.md).

## Comandos disponibles

```sh
npm run cert         # Genera los certificados autofirmados (--force para regenerarlos)
npm run claves:servidor  # Genera el par de firma del servidor en server/keys/ (--force para regenerarlo)
npm run dev          # Inicia el cliente y el servidor en modo desarrollo
npm run build        # Compila el cliente en client/dist/
npm run start:server # Inicia solo el servidor
npm test --workspace=server  # Ejecuta los tests del servidor (node:test)
npm test --workspace=client  # Ejecuta los tests de la validación del cliente (node:test)
```

### Variables de entorno

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `PORT` | `3000` | Puerto del servidor |
| `JWT_SECRET` | aleatorio por proceso | Secreto **provisional** para firmar los tokens. Mínimo 32 caracteres |
| `JWT_TTL_SECONDS` | `3600` | Tiempo de vida del token de sesión, en segundos |
| `LOGIN_PEPPER` | pimienta de desarrollo (pública) | Pimienta del hash de la clave de login. Mínimo 16 caracteres. Debe ser la misma para la semilla y el servidor |
| `TLS_CERT_FILE` | `server/certs/cert.pem` | Certificado del servidor |
| `TLS_KEY_FILE` | `server/certs/key.pem` | Clave privada del servidor |
| `SERVER_SIGNING_KEY_FILE` | `server/keys/firma-privada.pem` | Clave privada de firma `k_S` (ECDSA P-256) con la que el servidor certifica las claves públicas. No tiene valor de desarrollo: si falta, el servidor no arranca |

Si `JWT_SECRET` no está definido, el servidor genera un secreto aleatorio y lo avisa en la consola. Entonces los tokens dejan de valer cada vez que el servidor se reinicia, también cuando `npm run dev` lo recarga tras un cambio de código: habrá que volver a iniciar sesión. Para no perder la sesión al desarrollar, define un secreto propio. Para probar la caducidad, usa un tiempo de vida corto:

```sh
JWT_SECRET=un-secreto-de-desarrollo-de-al-menos-32-caracteres JWT_TTL_SECONDS=10 npm run dev
```

## Vista de login

La vista de login es un formulario con email y contraseña. El usuario se identifica con su email. La contraseña no sale del navegador. Las llamadas de autenticación están encapsuladas en `client/src/api/auth.js`:

- `login({ email, password })` deriva `{ K_L, K_D }` de la contraseña con `derivarClaves` (`client/src/security/claves-usuario.js`), llama a `POST /api/public/login` con `{ email, loginKey }` (`K_L` en base64) y, si responde `200` con el token y las claves del usuario, abre la clave privada `k_U` con `K_D` (`abrirClavePrivadaConKD`), comprueba que corresponde a la pública (`comprobarParDeClaves`) y guarda el token y el par de claves **solo en memoria** (`client/src/api/session.js`), como `CryptoKey` no exportables. `K_D` se borra en todos los casos. Si la clave privada no se puede abrir, descarta el token sin usarlo y muestra `No se ha podido abrir tu clave privada. Vuelve a intentarlo.`.
- `getCurrentUser()` llama a `GET /api/private/me` con el token mediante `apiFetch` (`client/src/api/http.js`), que añade la cabecera `Authorization: Bearer <token>`.
- `logout()` descarta el token y las claves del usuario. No hay nada que cerrar en el servidor. Un `401` de la sección privada hace lo mismo.

La vista de sesión muestra la fila **Clave privada: Abierta en este navegador** cuando el par está cargado. Al recargar la página se pierde todo y hay que volver a iniciar sesión.

El seed crea dos usuarios de prueba para desarrollo:

| Email | Contraseña | Rol |
| --- | --- | --- |
| `empleado@empresa.com` | `demo1234` | Empleado |
| `admin@empresa.com` | `admin1234` | Administrador |

Con credenciales incorrectas, la vista muestra el error genérico `Email o contraseña incorrectos.`; si el servidor no responde, `No se ha podido iniciar sesión. Inténtalo de nuevo.`. Tras iniciar sesión se muestran el nombre y el email que devuelve `GET /api/private/me`, y un botón para cerrar sesión. La vista vuelve a consultar `/me` cada vez que la ventana recupera el foco. Si el token ha caducado o no es válido, vuelve al login con el aviso `Tu sesión ha caducado. Vuelve a iniciar sesión.`. El token solo se guarda en memoria, así que al recargar la página vuelve a aparecer el login.

Debajo aparece el dashboard **Mis tarjetas**, para todos los usuarios:

- La lista muestra cada tarjeta con el número enmascarado (`•••• 1111`) y la caducidad (`MM/AA`), o `Todavía no has guardado ninguna tarjeta.` si no hay ninguna. El servidor devuelve cada tarjeta cifrada y con su clave envuelta; el navegador la abre con `k_U`, calcula el resumen (últimos 4 dígitos y caducidad) y descarta el número completo y el CVV. Si una tarjeta no se puede descifrar o no supera la comprobación de integridad, la fila muestra `Tarjeta dañada: no se ha podido descifrar.` y solo se puede eliminar.
- El formulario **Añadir una tarjeta** pide número, caducidad (mes y año) y CVV, con los `autocomplete` de tarjeta del navegador. Valida en el cliente (Luhn, caducidad no vencida, CVV de 3 o 4 dígitos), que es ya la única validación de contenido porque el servidor solo recibe cifrado, y muestra el error junto al campo sin enviar nada. Antes de enviar, genera el `id` de la tarjeta y la cifra (`cifrarTarjeta`). El CVV se borra del formulario tras cada envío.
- **Editar** abre un formulario en la fila con la caducidad rellenada y el número y el CVV vacíos: un campo vacío no se cambia y solo se envía lo modificado, cifrado con la misma `K_t` de la tarjeta y vectores nuevos. **Eliminar** pide confirmación en la misma fila.
- Si la tarjeta se ha borrado desde otra sesión, se muestra `Tarjeta no encontrada` y desaparece de la lista.

Las llamadas y el cifrado y descifrado están en `client/src/api/cards.js` (sobre `client/src/security/tarjetas-cifradas.js`), la validación en `client/src/validation/card.js` y el dashboard en `client/src/components/CardDashboard.jsx`. El panel solo ve resúmenes; los datos descifrados no se escriben en la consola ni en el almacenamiento del navegador.

Si el usuario es administrador, debajo aparece el panel **Usuarios**: una tabla con el nombre, el email y el rol de cada cuenta, un formulario para dar de alta usuarios (nombre, email, contraseña inicial y si es administrador), un botón para editar el nombre en la propia fila y otro para eliminar, que pide confirmación en la misma fila. La fila propia no tiene botón de eliminar. Los errores del servidor (por ejemplo, `Ya existe un usuario con ese email`) se muestran encima de la tabla. Si el servidor deja de reconocer al usuario como administrador, el panel muestra `No tienes permiso para gestionar usuarios.` y oculta las acciones. Los empleados no ven el panel. Las llamadas están en `client/src/api/admin-users.js` y el panel en `client/src/components/UserAdminPanel.jsx`.

El comportamiento de la pantalla se describe en el [manual de usuario](docs/primera-memoria/manual-de-usuario.md), y sus medidas de seguridad en [implementación y seguridad](docs/primera-memoria/implementacion-y-seguridad.md).

## API

La API del servidor incluye:

- `POST /api/public/login`: comprueba un email y la clave de login. Envía `{ "email": "...", "loginKey": "..." }`, donde `loginKey` son los 16 bytes de `K_L` en base64 estándar (24 caracteres); la contraseña no viaja y un cuerpo con `password` o con cualquier otro campo responde `400`. Responde `200` con `{ "token", "user": { "email", "name", "isAdmin" }, "keys": { "publicKey", "privateKeyIv", "encryptedPrivateKey" } }`, donde `token` es el JWT de sesión y `keys` es el material de claves del usuario tal como está guardado en `USER` (o `null` si no tiene), que solo recibe el propio usuario una vez verificada su clave de login; `401` con `{ "error": "Credenciales inválidas" }` (tanto si el email no existe como si la clave no coincide o el usuario no tiene clave de login, y en los tres casos tras calcular un hash) o `400` si la petición está mal formada. El servidor recalcula `scrypt(K_L ‖ pimienta, sal)` con la sal del usuario y lo compara con `loginKeyHash` en tiempo constante.
- `GET /api/private/me`: devuelve `{ "email", "name", "isAdmin" }` del usuario del token. Requiere `Authorization: Bearer <token>`.
- `GET /api/private/admin/users`: lista los usuarios. Responde `200` con `{ "users": [{ "id", "name", "email", "isAdmin" }] }` ordenados por `id`, nunca la contraseña.
- `POST /api/private/admin/users`: da de alta un usuario. Envía `{ "name", "email", "loginKey", "isAdmin", "publicKey", "encryptedPrivateKey", "privateKeyIv" }` (`isAdmin` es opcional y por defecto `false`). `loginKey` es `K_L` en base64, como en el login: el servidor genera una sal de 16 bytes, guarda `loginKeySalt` y `loginKeyHash` y descarta `K_L`. Las tres claves las genera el navegador y van en base64: `publicKey` es la clave pública RSA del usuario en formato SPKI, `encryptedPrivateKey` la clave privada (PKCS#8) cifrada con AES-128-CBC y `privateKeyIv` el vector de inicialización. Responde `201` con el usuario creado (nunca las claves), `409` con `{ "error": "Ya existe un usuario con ese email" }` o `400` con `{ "error": "Datos de usuario no válidos" }`. Reglas: nombre de 1 a 100 caracteres, email con una sola `@` y hasta 254 caracteres (se guarda en minúsculas y sin espacios), `loginKey` de exactamente 16 bytes, clave pública RSA de al menos 2048 bits, vector de 16 bytes y clave cifrada de 16 a 4096 bytes en bloques de 16. La longitud de la contraseña (8 a 128 caracteres) la comprueba el cliente, porque el servidor ya no la ve; un cuerpo con `password` responde `400`. `GET` tampoco devuelve nunca la sal, el hash ni las claves.
- `PATCH /api/private/admin/users/:id`: cambia el nombre. Envía `{ "name" }` y nada más. Cualquier otro campo da `400`. Responde `200` con el usuario actualizado, o `404` con `{ "error": "Usuario no encontrado" }`.
- `DELETE /api/private/admin/users/:id`: elimina el usuario y responde `204`. Un administrador no puede eliminarse a sí mismo (`400` con `{ "error": "No puedes eliminar tu propia cuenta" }`). Si el usuario no existe responde `404`. Si pertenece a algún grupo responde `409` con `{ "error": "El usuario pertenece a algún grupo" }` y no borra nada: hay que borrar antes el grupo (paso 12).
- `POST /api/private/admin/groups`: crea un grupo con su clave `K_G` (pasos 12 y 13). Envía `{ "name", "members": [{ "id", "wrappedKey" }] }` y nada más: `name` de 1 a 100 caracteres sin contar los espacios de los extremos; `members` de 2 a 50 miembros con ids distintos, **quien lo crea incluido**; `wrappedKey` es `K_G` envuelta para ese miembro (`RSA-OAEP(K_U, K_G)` con la etiqueta `pi-tarjetas/clave-grupo/v1:v1`), en base64 estricto, de 256 a 512 bytes. La genera el navegador del administrador tras verificar el certificado de cada miembro. Responde `201` con `{ "id", "name", "keyVersion", "hasContract", "createdAt", "members": [{ "id", "name", "email" }] }`, sin envolturas (`hasContract` es `false` hasta que el navegador envía el contrato, paso 15). Sin guardar nada, responde `400` con `{ "error": "Datos de grupo no válidos" }` si la forma no es válida, sobra algún campo (también el `memberIds` del paso 12) o falta el creador; `400` con `{ "error": "Algún miembro no existe o no tiene clave certificada" }`; o `400` con `{ "error": "Alguna clave de grupo envuelta no es válida" }` si una envoltura no mide lo mismo que el módulo RSA de la clave de su miembro.
- `GET /api/private/admin/groups`: `200` con `{ "groups": [...] }`, solo los grupos que ha creado quien pregunta, con la forma del alta. `hasContract` (paso 15) dice si el grupo tiene contrato, sin ningún dato de él.
- `DELETE /api/private/admin/groups/:id`: borra un grupo propio y sus miembros y responde `204`. Si no existe, el id no es un entero positivo o lo creó otro administrador responde `404` con `{ "error": "Grupo no encontrado" }`, sin distinguir el caso.
- `GET /api/private/groups`: cualquier usuario autenticado. `200` con `{ "groups": [{ "id", "name", "keyVersion", "wrappedKey", "hasContract", "createdBy": { "id", "name" }, "members": [{ "id", "name", "email" }] }] }`, solo los grupos a los que pertenece. `wrappedKey` es **su propia** envoltura de `K_G` (paso 13), que solo su `k_U` abre; nunca las de los demás miembros, el rol ni otro material de claves. `hasContract` (paso 15) es un booleano que se calcula sin leer ninguna columna del contrato.
- `POST /api/private/admin/groups/:groupId/contract`: el administrador que creó el grupo guarda su contrato de corresponsabilidad cifrado (paso 15), una sola vez. Envía `{ "contract": { "iv", "ciphertext" }, "wrappedKey", "wrappedKeyIv", "keyVersion", "hash" }` y nada más, en base64 estricto: `contract.iv` es `VI_C` (12 bytes), `contract.ciphertext` es `c_C` (de 17 a 32 784 bytes: el contrato, de como mucho 32 KiB, más la etiqueta GCM), `wrappedKey` es `w_C,G`, `K_C` envuelta con `K_G` (48 bytes), `wrappedKeyIv` su VI (12 bytes), `keyVersion` la versión de `K_G` con la que se envolvió (entero ≥ 1) y `hash` es `h_C = SHA-256(contrato)` (32 bytes). Responde `201` con `{ "groupId", "hash", "keyVersion", "createdAt" }`; `400` con `{ "error": "Datos de contrato no válidos" }` si sobra o falta algo, un campo no es base64 estricto o un tamaño no cuadra; `404` con `{ "error": "Grupo no encontrado" }` si el grupo no existe, el id no es un entero positivo o lo creó otro administrador; `409` con `{ "error": "La clave del grupo ha cambiado" }` si `keyVersion` no es la actual, o `{ "error": "El grupo ya tiene contrato" }` si ya lo tiene: el contrato no se sustituye. Las tres comprobaciones se hacen en una transacción y nada se guarda si algo falla. Un empleado recibe `403`.
- `GET /api/private/groups/:groupId/contract`: cualquier miembro del grupo (paso 15). `200` con `{ "groupId", "contract": { "iv", "ciphertext" }, "wrappedKey", "wrappedKeyIv", "keyVersion", "hash", "createdAt" }`, todo cifrado o en forma de resumen: el navegador abre `K_C` con su `K_G`, descifra el contrato y comprueba `h_C`. Responde `404` con `{ "error": "Contrato no encontrado" }`, sin distinguir el caso, si quien pregunta no es miembro, el grupo no existe, no tiene contrato o el id no es válido.
- `GET /api/private/cards`: lista las tarjetas del usuario del token por orden de alta, tal como están guardadas: `200` con `{ "cards": [{ "id", "number": { "iv", "ciphertext" }, "expiry": { "iv", "ciphertext" }, "cvv": { "iv", "ciphertext" }, "wrappedKey", "createdAt" }], "groupCards": [...] }`. Todo en base64; el servidor no puede descifrar nada, así que tampoco devuelve `last4` ni la caducidad en claro: los calcula el navegador. `cards` son solo las personales. `groupCards` (paso 14) son las tarjetas de los grupos de los que es miembro: `{ "id", "number", "expiry", "cvv", "wrappedKey", "wrappedKeyIv", "keyVersion", "group": { "id", "name" }, "canManage", "createdAt" }`, donde `wrappedKey` es `w_t,G` (48 bytes) y `canManage` es `true` solo para el administrador que creó el grupo; solo sirve a la interfaz.
- `POST /api/private/admin/groups/:groupId/cards`: el administrador que creó el grupo da de alta una tarjeta en él (paso 14). Envía `{ "id", "number", "expiry", "cvv", "wrappedKey", "wrappedKeyIv", "keyVersion" }`: el id y los valores como en `POST /api/private/cards`, `wrappedKey` es `K_t` envuelta con `K_G` (48 bytes), `wrappedKeyIv` su VI (12 bytes) y `keyVersion` la versión de `K_G` con la que se envolvió. Responde `201` con la tarjeta en la forma de `groupCards`; `400` con `{ "error": "Datos de tarjeta no válidos" }` si sobra o falta algo o un tamaño no cuadra; `404` con `{ "error": "Grupo no encontrado" }` si el grupo no existe o lo creó otro (aunque quien pregunta sea miembro); `409` con `{ "error": "La clave del grupo ha cambiado" }` si `keyVersion` no es la actual del grupo, o `{ "error": "La tarjeta ya existe" }` si el id está en uso. Nada se guarda si algo falla.
- `PATCH /api/private/admin/groups/:groupId/cards/:cardId` y `DELETE …/:cardId`: el mismo administrador modifica los valores (cuerpo como el `PATCH` personal; la envoltura no cambia) o borra la tarjeta (`204`). Una tarjeta que no es de ese grupo, personal incluida, responde `404` con `{ "error": "Tarjeta no encontrada" }`.
- `POST /api/private/cards`: da de alta una tarjeta con el usuario del token como único propietario. Envía `{ "id", "number": { "iv", "ciphertext" }, "expiry": { "iv", "ciphertext" }, "cvv": { "iv", "ciphertext" }, "wrappedKey" }`, donde `id` es un UUID v4 generado por el navegador, cada `iv` mide 12 bytes, los `ciphertext` miden exactamente 35, 23 y 20 bytes (AES-256-GCM sobre textos de tamaño fijo: número de 19 caracteres, caducidad `MM/AAAA`, CVV de 4) y `wrappedKey` es la clave de la tarjeta envuelta con RSA-OAEP (256 bytes). Responde `201` con la tarjeta tal como se ha guardado (la misma forma que el listado), `400` con `{ "error": "Datos de tarjeta no válidos" }` si la estructura o los tamaños no cuadran o sobra algún campo, o `409` con `{ "error": "La tarjeta ya existe" }` si el `id` ya está en uso (sea de quien sea). El servidor ya no valida el contenido (Luhn, caducidad): no puede verlo.
- `PATCH /api/private/cards/:id`: modifica solo los valores enviados (subconjunto no vacío de `number`, `expiry` y `cvv`, cada uno `{ "iv", "ciphertext" }` con los tamaños anteriores; `id` o `wrappedKey` en el cuerpo dan `400`). Responde `200` con la tarjeta completa, `400`, `403` con `{ "error": "Acceso denegado" }` si el usuario la ve pero no es su propietario (también una tarjeta de un grupo suyo: esas se escriben por la ruta del grupo) o `404` con `{ "error": "Tarjeta no encontrada" }` (también la tarjeta de un grupo ajeno).
- `DELETE /api/private/cards/:id`: elimina la tarjeta y responde `204`, o `403`/`404` como el anterior.
- `GET /api/health`: comprueba que el servidor responde.

`/api/public` agrupa los endpoints que no requieren sesión. Todo lo que hay bajo `/api/private` pasa antes por el middleware de autenticación, que verifica la firma, el emisor y la caducidad del token y deja el usuario y su rol en `request.user`. Ante cualquier fallo responde `401` con `{ "error": "No autenticado" }` y la cabecera `WWW-Authenticate: Bearer`, sin indicar la causa.

Las rutas de `/api/private/admin` exigen además que el usuario sea administrador. Se comprueba el claim `isAdmin` del token y también, en cada petición, que el usuario siga existiendo y siga siendo administrador en la base de datos. Si no se cumple, responden `403` con `{ "error": "Acceso denegado" }`.

Las rutas de `/api/private/admin/groups` solo operan sobre los grupos que ha creado el administrador del token: un grupo de otro administrador no aparece en su lista y al borrarlo responde `404`. `/api/private/groups` solo devuelve los grupos de los que es miembro el usuario del token; el usuario nunca se toma de la petición.

Las rutas de `/api/private/cards` solo operan sobre las tarjetas relacionadas con el usuario del token en `USER_CARD`; ser administrador no da acceso a las de otros. Una tarjeta ajena, inexistente o con un identificador que no es un UUID responde `404`, sin distinguir el caso.

Ejemplo con `curl` (con el servidor en marcha y el seed aplicado, desde la raíz del proyecto). `--cacert` le dice a `curl` que confíe en el certificado autofirmado del servidor; sin él, rechaza la conexión, y por `http://` el servidor no responde:

```sh
# 1. Deriva la clave de login de la contraseña (lo que hace el navegador), inicia sesión y guarda el token
LOGIN_KEY=$(node scripts/derivar-clave-login.mjs demo1234)
TOKEN=$(curl -s --cacert server/certs/cert.pem -X POST https://localhost:3000/api/public/login \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"empleado@empresa.com\",\"loginKey\":\"$LOGIN_KEY\"}" \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).token))')

# 1b. La misma respuesta trae las claves del usuario: token, user y keys { publicKey, privateKeyIv, encryptedPrivateKey }
curl -s --cacert server/certs/cert.pem -X POST https://localhost:3000/api/public/login \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"empleado@empresa.com\",\"loginKey\":\"$LOGIN_KEY\"}" \
  | node -e 'process.stdin.on("data", (d) => { const r = JSON.parse(d); console.log(Object.keys(r), Object.keys(r.keys)); })'
# → [ 'token', 'user', 'keys' ] [ 'publicKey', 'privateKeyIv', 'encryptedPrivateKey' ]

# 2. Consulta la sección privada con el token → 200
curl -s --cacert server/certs/cert.pem https://localhost:3000/api/private/me -H "Authorization: Bearer $TOKEN"

# 3. Sin token → 401 {"error":"No autenticado"}
curl -s --cacert server/certs/cert.pem -i https://localhost:3000/api/private/me
```

Administración de usuarios con `curl`, como administrador:

```sh
ADMIN_KEY=$(node scripts/derivar-clave-login.mjs admin1234)
ADMIN_TOKEN=$(curl -s --cacert server/certs/cert.pem -X POST https://localhost:3000/api/public/login \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"admin@empresa.com\",\"loginKey\":\"$ADMIN_KEY\"}" \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).token))')

# Alta de un empleado → 201. La clave de login y las claves del usuario las genera
# el navegador; para curl, el script de ayuda imprime el cuerpo completo
BODY=$(node scripts/generar-claves-usuario.mjs inicial123 'Ana Pérez' ana@empresa.com)
curl -s --cacert server/certs/cert.pem -X POST https://localhost:3000/api/private/admin/users \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d "$BODY"

# Lista de usuarios → 200
curl -s --cacert server/certs/cert.pem https://localhost:3000/api/private/admin/users -H "Authorization: Bearer $ADMIN_TOKEN"

# Con el token de un empleado → 403 {"error":"Acceso denegado"}
curl -s --cacert server/certs/cert.pem -i https://localhost:3000/api/private/admin/users -H "Authorization: Bearer $TOKEN"

# Claves públicas certificadas (paso 11) → 200 {"keys":[{"id","email","publicKey","certificate"}]}
# ids: de 1 a 50 enteros distintos separados por comas; si no, 400. Solo administradores.
curl -s --cacert server/certs/cert.pem 'https://localhost:3000/api/private/admin/public-keys?ids=1,2' -H "Authorization: Bearer $ADMIN_TOKEN"

# Verifica el certificado de un usuario como lo hará el navegador (y con --alterar, que una clave cambiada no verifica)
node scripts/certificado-clave.mjs empleado@empresa.com

# Grupo con el empleado (id 41 en el seed) y el administrador (id 42) → 201 (paso 13).
# El script hace lo que el navegador: verifica los dos certificados, genera K_G y la
# envuelve para cada uno; la última línea es el cuerpo. Imprime K_G solo para la demostración.
CUERPO=$(node scripts/clave-grupo.mjs envolver "Equipo de prueba" admin@empresa.com empleado@empresa.com | tail -1)
curl -s --cacert server/certs/cert.pem -X POST https://localhost:3000/api/private/admin/groups \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' -d "$CUERPO"

# El empleado ve sus grupos → 200 {"groups":[{"id":1,"name":"Equipo de prueba","keyVersion":1,"wrappedKey":"…","createdBy":{…},"members":[…]}]}
curl -s --cacert server/certs/cert.pem https://localhost:3000/api/private/groups -H "Authorization: Bearer $TOKEN"

# El empleado abre su envoltura con su contraseña → la misma K_G; con --etiqueta-mal no se abre
node scripts/clave-grupo.mjs abrir empleado@empresa.com demo1234 1

# Borrar al empleado mientras es miembro → 409 {"error":"El usuario pertenece a algún grupo"}
curl -s --cacert server/certs/cert.pem -X DELETE https://localhost:3000/api/private/admin/users/41 -H "Authorization: Bearer $ADMIN_TOKEN"

# Borrar el grupo → 204; con un id ajeno o inexistente → 404 {"error":"Grupo no encontrado"}
curl -s --cacert server/certs/cert.pem -X DELETE https://localhost:3000/api/private/admin/groups/1 -H "Authorization: Bearer $ADMIN_TOKEN"
```

Contrato de corresponsabilidad (paso 15), con los tokens de los ejemplos anteriores y la semilla recién aplicada. La semilla crea también el contrato del grupo «Viajes de empresa». El contrato solo lo puede cifrar quien tiene `K_G`, así que con `curl` se ve lo que guarda y devuelve el servidor; la operación criptográfica se reproduce con el script, que usa las mismas funciones que el navegador e imprime las claves **solo para la demostración**:

```sh
# Rellena la plantilla con datos fijos, genera K_G y K_C de prueba, cifra el contrato, lo abre y comprueba h_C
node scripts/contrato-grupo.mjs
# Abrirlo como si fuera de otro grupo, con otra versión de K_G o con un byte de c_C cambiado → no se abre
node scripts/contrato-grupo.mjs --grupo-mal
node scripts/contrato-grupo.mjs --version-mal
node scripts/contrato-grupo.mjs --alterado

# Id del grupo de la semilla y si tiene contrato, tal como lo ve el empleado → {"id":…,"hasContract":true}
GROUP_ID=$(curl -s --cacert server/certs/cert.pem https://localhost:3000/api/private/groups -H "Authorization: Bearer $TOKEN" \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).groups[0].id))')

# El empleado lee el contrato cifrado → 200 {"groupId":…,"contract":{"iv":"…","ciphertext":"…"},"wrappedKey":"…","wrappedKeyIv":"…","keyVersion":1,"hash":"…","createdAt":"…"}
curl -s --cacert server/certs/cert.pem "https://localhost:3000/api/private/groups/$GROUP_ID/contract" -H "Authorization: Bearer $TOKEN"

# El administrador intenta guardar un segundo contrato → 409 {"error":"El grupo ya tiene contrato"}
# (se reenvía el mismo cuerpo que devuelve la lectura, sin groupId ni createdAt)
CONTRATO=$(curl -s --cacert server/certs/cert.pem "https://localhost:3000/api/private/groups/$GROUP_ID/contract" -H "Authorization: Bearer $ADMIN_TOKEN" \
  | node -e 'process.stdin.on("data", (d) => { const { groupId, createdAt, ...cuerpo } = JSON.parse(d); console.log(JSON.stringify(cuerpo)); })')
curl -s --cacert server/certs/cert.pem -i -X POST "https://localhost:3000/api/private/admin/groups/$GROUP_ID/contract" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' -d "$CONTRATO"

# El empleado intenta crearlo → 403 {"error":"Acceso denegado"}
# Leer el contrato de un grupo ajeno o inexistente → 404 {"error":"Contrato no encontrado"}, sin distinguir el caso
curl -s --cacert server/certs/cert.pem -i -X POST "https://localhost:3000/api/private/admin/groups/$GROUP_ID/contract" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$CONTRATO"
curl -s --cacert server/certs/cert.pem -i https://localhost:3000/api/private/groups/99999/contract -H "Authorization: Bearer $TOKEN"
```

Tarjetas con `curl`, con el token del empleado del primer ejemplo. Como la API solo acepta tarjetas cifradas, el cuerpo se genera con `scripts/cifrar-tarjeta.mjs`, que cifra igual que el navegador usando la clave pública del usuario guardada en `server/data/app.sqlite` (hace falta haber sembrado):

```sh
# Lista de tarjetas → 200 con la tarjeta de prueba, cifrada: {"cards":[{"id":"…","number":{"iv":"…","ciphertext":"…"},…,"wrappedKey":"…"}]}
curl -s --cacert server/certs/cert.pem https://localhost:3000/api/private/cards -H "Authorization: Bearer $TOKEN"

# Cuerpo cifrado de una tarjeta nueva (id, tres valores cifrados y la clave envuelta)
BODY=$(node scripts/cifrar-tarjeta.mjs empleado@empresa.com demo1234 '5555 5555 5555 4444' 11/2029 456)

# Alta → 201 con la tarjeta tal como se ha guardado
curl -s --cacert server/certs/cert.pem -X POST https://localhost:3000/api/private/cards \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$BODY"

# El mismo cuerpo otra vez → 409 {"error":"La tarjeta ya existe"} (el id ya está en uso)
curl -s --cacert server/certs/cert.pem -i -X POST https://localhost:3000/api/private/cards \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$BODY"

# Descifra lo que devuelve el servidor con la clave privada del empleado (abierta con su contraseña)
CARD_ID=$(echo "$BODY" | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).id))')
curl -s --cacert server/certs/cert.pem https://localhost:3000/api/private/cards -H "Authorization: Bearer $TOKEN" \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.stringify(JSON.parse(d).cards.find((c) => c.id === process.argv[1]))))' "$CARD_ID" \
  | node scripts/cifrar-tarjeta.mjs empleado@empresa.com demo1234 --abrir
# {"id":"…","number":"5555555555554444","expiry":"11/2029","cvv":"456"}

# Borra la tarjeta → 204
curl -s --cacert server/certs/cert.pem -i -X DELETE "https://localhost:3000/api/private/cards/$CARD_ID" -H "Authorization: Bearer $TOKEN"
```

Para modificar un valor con `PATCH` hace falta cifrarlo con la misma clave de la tarjeta; el navegador lo hace abriendo `wrappedKey` con `k_U` (`updateCard` en `client/src/api/cards.js`).

Tarjetas de grupo (paso 14). La semilla crea el grupo «Viajes de empresa» con el administrador y el empleado de prueba y una tarjeta grupal (Mastercard de test `5555 5555 5555 4444`, 06/2029, CVV `321`). Con el token del empleado aparece en `groupCards`, con `canManage: false`. La operación criptográfica se reproduce con el script, que usa las mismas funciones que el navegador e imprime las claves **solo para la demostración**:

```sh
# Genera K_G y K_t de prueba, envuelve K_t, la abre y descifra una tarjeta fija
node scripts/tarjeta-grupo.mjs
# La misma envoltura con el id de otra tarjeta o con otra versión de K_G → no se abre
node scripts/tarjeta-grupo.mjs --id-mal
node scripts/tarjeta-grupo.mjs --version-mal

# Id de la tarjeta del grupo, tal como la ve el empleado
GROUP_CARD_ID=$(curl -s --cacert server/certs/cert.pem https://localhost:3000/api/private/cards -H "Authorization: Bearer $TOKEN" \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).groupCards[0].id))')
# El empleado intenta borrarla por la ruta personal → 403 {"error":"Acceso denegado"}; no se borra nada
curl -s --cacert server/certs/cert.pem -i -X DELETE "https://localhost:3000/api/private/cards/$GROUP_CARD_ID" -H "Authorization: Bearer $TOKEN"
```

El servidor sigue una arquitectura por capas (dominio, aplicación e infraestructura) descrita en [implementación y seguridad](docs/primera-memoria/implementacion-y-seguridad.md).

## Persistencia con SQLite

La base de datos es el archivo `server/data/app.sqlite`, gestionado con Knex. El directorio `server/data/` se crea automáticamente cuando hace falta. El archivo de la base de datos está excluido de Git para no subir los datos locales.

Las tablas `USER`, `CARD`, `USER_CARD`, `USER_GROUP`, `GROUP_MEMBER`, `GROUP_CARD` y `GROUP_CONTRACT` se administran mediante migraciones de Knex. `USER` guarda `id`, `name`, `email`, `isAdmin`, la sal y el hash de la clave de login (`loginKeySalt`, `loginKeyHash`) y las claves del usuario (`publicKey`, `encryptedPrivateKey`, `privateKeyIv`); no guarda la contraseña. El historial de migraciones también se guarda en esta base de datos, en las tablas `knex_migrations` y `knex_migrations_lock`.

Iniciar el servidor no ejecuta automáticamente las migraciones pendientes; aplícalas con el comando `db:migrate`.

Cada conexión activa las claves foráneas de SQLite (`PRAGMA foreign_keys = ON`, en `pool.afterCreate` de `server/knexfile.cjs`), que SQLite ignora por defecto.

### Tablas de tarjetas

Las tarjetas y los usuarios se relacionan como **N:N**, aunque en la fase 1 cada tarjeta tenga un único usuario, para que compartir tarjetas en la fase 2 consista en añadir filas y no en migrar datos:

- `CARD`: `id` (UUID v4 generado en el navegador), los pares `numberIv`/`numberCiphertext`, `expiryIv`/`expiryCiphertext` y `cvvIv`/`cvvCiphertext` (texto en base64: vector de 12 bytes y cifrado AES-256-GCM de cada valor, paso 10), `createdAt` y `updatedAt` (ISO 8601 en UTC). No tiene ninguna columna de propietario ni ningún dato en claro.
- `USER_CARD`: `userId`, `cardId`, `isOwner`, `wrappedKey` (la clave de la tarjeta envuelta con la clave pública de ese usuario, base64 de 256 bytes) y `createdAt`, con clave primaria `(userId, cardId)` y claves foráneas con borrado en cascada. El índice único parcial `user_card_one_owner` impide que una tarjeta tenga dos propietarios.

El repositorio (`server/src/infrastructure/database/card-repository.js`) lee las tarjetas siempre a través de `USER_CARD`, solo deja modificarlas o borrarlas a su propietario y no tiene ninguna operación para dar acceso a otro usuario. Al eliminar un usuario se eliminan también las tarjetas de las que es propietario.

Número, caducidad y CVV se guardan cifrados con una clave que el servidor no tiene: con acceso a `app.sqlite` solo se ven los cifrados y las claves envueltas. Guardar el CVV, aunque sea cifrado, incumple PCI DSS a sabiendas: es un ejercicio docente.

### Tablas de grupos

Desde el paso 12:

- `USER_GROUP`: `id`, `name` (en claro, hasta 100 caracteres), `createdBy` (el administrador que lo creó), `keyVersion` (empieza en 1; la usará la clave de grupo de los pasos 13 y 16) y `createdAt`. Se llama así porque `GROUP` es palabra reservada de SQL.
- `GROUP_MEMBER`: `groupId`, `userId`, `wrappedGroupKey` (la `K_G` del grupo envuelta para ese miembro, en base64; paso 13), `keyVersion` (la versión con la que se envolvió) y `createdAt`, con clave primaria `(groupId, userId)`. Las dos columnas de clave son obligatorias: la migración del paso 13 se niega a aplicarse si quedan grupos del paso 12 sin clave (hay que borrarlos antes desde el panel y crearlos de nuevo). Borrar un grupo borra sus miembros (`CASCADE`); borrar a un usuario que es miembro o creador lo impide la base de datos (`RESTRICT`), además del `409` del servidor.
- `GROUP_CARD` (paso 14): `cardId` (clave primaria y clave foránea a `CARD`), `groupId` (indexado), `wrappedKey` (`w_t,G`, `K_t` envuelta con `K_G`, 48 bytes en base64), `wrappedKeyIv` (12 bytes), `keyVersion` y `createdAt`. Los valores cifrados de la tarjeta siguen en `CARD`; una tarjeta de grupo no tiene filas en `USER_CARD`. Borrar la tarjeta borra su fila (`CASCADE`); borrar el grupo borra sus tarjetas de `CARD` y de `GROUP_CARD` en una transacción.
- `GROUP_CONTRACT` (paso 15): `groupId` (clave primaria y clave foránea a `USER_GROUP`: un contrato por grupo), `contractIv` (`VI_C`, 12 bytes en base64), `contractCiphertext` (`c_C`, el contrato cifrado con `K_C`, de 17 a 32 784 bytes), `wrappedKey` (`w_C,G`, `K_C` envuelta con `K_G`, 48 bytes), `wrappedKeyIv` (12 bytes), `keyVersion` (la versión de `K_G` con la que se envolvió), `hash` (`h_C = SHA-256(contrato)`, 32 bytes, para la fase de firmas) y `createdAt`. No hay ningún dato en claro del contrato. Borrar el grupo borra su contrato (`CASCADE`).

## Migraciones de base de datos

Ejecuta estos comandos desde la raíz del proyecto:

```sh
# Genera una migración con marca de tiempo
npm run db:make --workspace=server -- add_table_name

# Aplica todas las migraciones pendientes
npm run db:migrate --workspace=server

# Revierte el último lote de migraciones aplicado
npm run db:rollback --workspace=server

# Borra usuarios, grupos y tarjetas y crea los datos de prueba
npm run db:seed --workspace=server
```

`db:make` crea un archivo CommonJS en `server/migrations/`. Define el cambio de esquema en `up` y su reversión en `down`. Knex registra cada migración aplicada y no la vuelve a ejecutar.

La primera migración crea la tabla `USER` con `name`, `email` e `isAdmin` (booleano, `false` por defecto). La segunda añade la clave primaria `id`, la columna `password` (en texto claro en aquel paso) y hace único el `email`, que se guarda siempre en minúsculas. La tercera borra la antigua tabla `notes`, y la cuarta crea `CARD` y `USER_CARD`. La quinta añade a `USER` las claves del usuario (`publicKey`, `encryptedPrivateKey`, `privateKeyIv`, paso 7) y la sexta sustituye `password` por `loginKeySalt` y `loginKeyHash` (paso 8); los usuarios creados antes quedan con esas columnas a `NULL` y no pueden iniciar sesión, así que hay que volver a sembrar. Su `down` restaura `password` vacía. La séptima (paso 10) **vacía `USER_CARD` y `CARD`**, sustituye las columnas en claro de `CARD` por los pares `*Iv`/`*Ciphertext` y añade `USER_CARD.wrappedKey`: cifrar las tarjetas en claro desde el servidor contradiría el modelo (tendría que leerlas) y las únicas que existían eran las de la semilla, así que tras aplicarla hay que volver a sembrar. El seed está en `server/seeds/`, solo debe usarse en desarrollo y crea, además de los usuarios de prueba, una tarjeta de prueba del empleado (número de test de Visa `4111 1111 1111 1111`, caducidad 12/2030, CVV `123`), cifrada con el mismo módulo que el navegador y la clave pública recién generada del empleado. Desde el paso 14 crea también el grupo «Viajes de empresa» (administrador y empleado) con su `K_G` envuelta para los dos y una tarjeta grupal (Mastercard de test `5555 5555 5555 4444`, 06/2029, CVV `321`). La migración del paso 14 (`20261202120000_create_group_card_table.cjs`) crea `GROUP_CARD` sin tocar datos; su `down` borra antes las tarjetas grupales de `CARD`. Desde el paso 15 la semilla genera además el contrato de «Viajes de empresa» con la plantilla y el módulo del cliente y una fecha fija (22-dic-2026), así que su texto y su `h_C` son siempre los mismos (la huella empieza por `b4d3 fe92`); `K_C` y los VI cambian en cada siembra. La migración del paso 15 (`20261222120000_create_group_contract_table.cjs`) crea `GROUP_CONTRACT` sin tocar datos: los grupos anteriores quedan sin contrato y su creador lo puede generar desde el panel; su `down` borra la tabla. Para cambios posteriores, crea una migración nueva en vez de modificar una que ya se haya aplicado.

## Planificación

El proyecto usa [OpenSpec](https://github.com/Fission-AI/OpenSpec) (instalado como dependencia de desarrollo) para proponer y seguir los cambios. Los comandos `/opsx:*` de Claude Code y las skills de `.claude/` trabajan sobre la carpeta `openspec/`.

- [`openspec/specs/autenticacion/`](openspec/specs/autenticacion/spec.md): especificación vigente del login.
- [`openspec/changes/paso-2-middleware-jwt/`](openspec/changes/paso-2-middleware-jwt/): paso 2, sesión con JWT y middleware de autenticación. Está implementado salvo la firma asimétrica definitiva, que corresponde al equipo (ver [`server/src/infrastructure/security/README.md`](server/src/infrastructure/security/README.md)).
- [`openspec/changes/archive/2026-10-13-paso-1-login-texto-claro/`](openspec/changes/archive/2026-10-13-paso-1-login-texto-claro/): paso 1, ya implementado y archivado. Login de extremo a extremo en texto claro, con la arquitectura por capas del servidor y la sección pública de la API. Es la base de los pasos siguientes.
- [`openspec/changes/archive/2026-10-13-paso-4-tabla-tarjetas/`](openspec/changes/archive/2026-10-13-paso-4-tabla-tarjetas/): paso 4, tablas `CARD` y `USER_CARD` con relación N:N y su repositorio. Implementado y archivado; especificación vigente en [`openspec/specs/almacen-tarjetas/`](openspec/specs/almacen-tarjetas/spec.md).
- [`openspec/changes/archive/2026-10-13-paso-5-dashboard-tarjetas/`](openspec/changes/archive/2026-10-13-paso-5-dashboard-tarjetas/): paso 5, API y dashboard para que cada usuario dé de alta, vea, modifique y elimine sus tarjetas. Implementado y archivado; especificación vigente en [`openspec/specs/panel-tarjetas/`](openspec/specs/panel-tarjetas/spec.md).
- [`openspec/changes/fase-1-registro-y-cifrado/`](openspec/changes/fase-1-registro-y-cifrado/): propuesta, diseño, especificaciones y tareas de la fase 1, con el registro por invitación, el login sin enviar la contraseña, el doble factor y la bóveda de tarjetas cifrada en el navegador. Cada tarea indica si la implementa el equipo (capa de seguridad) o Claude (resto del sistema).
- [`openspec/changes/archive/2026-12-02-paso-10-tarjetas-cifradas/`](openspec/changes/archive/2026-12-02-paso-10-tarjetas-cifradas/): paso 10, implementado y archivado; especificación vigente en [`openspec/specs/cifrado-tarjetas/`](openspec/specs/cifrado-tarjetas/spec.md). Tarjetas cifradas en el navegador con una `K_t` AES-256-GCM por tarjeta, envuelta con RSA-OAEP para el usuario. Diagrama en [`docs/diagrama-secuencia-crear-tarjeta.md`](docs/diagrama-secuencia-crear-tarjeta.md); la revisión criptográfica está en [`docs/revisiones/paso-10-revision-criptografica.md`](docs/revisiones/paso-10-revision-criptografica.md).
- [`docs/roadmap-tarjetas-grupo.md`](docs/roadmap-tarjetas-grupo.md): roadmap de la fase 2 para las tarjetas de grupo y el contrato de corresponsabilidad, con los pasos 11 a 16.
- [`openspec/changes/archive/2026-11-24-paso-11-certificacion-claves-publicas/`](openspec/changes/archive/2026-11-24-paso-11-certificacion-claves-publicas/): paso 11, implementado y archivado; especificación vigente en [`openspec/specs/certificacion-claves/`](openspec/specs/certificacion-claves/spec.md). El servidor certifica la clave pública de cada usuario con su par ECDSA P-256 y el navegador verifica el certificado antes de usar la clave de otro usuario. Diagrama en [`docs/diagrama-secuencia-certificacion-claves.md`](docs/diagrama-secuencia-certificacion-claves.md) y código explicado en [`docs/codigo-explicado/paso-11-certificacion-claves.md`](docs/codigo-explicado/paso-11-certificacion-claves.md); la revisión criptográfica está en [`docs/revisiones/paso-11-revision-criptografica.md`](docs/revisiones/paso-11-revision-criptografica.md).
- [`openspec/changes/archive/2026-11-24-paso-12-grupos/`](openspec/changes/archive/2026-11-24-paso-12-grupos/): paso 12, implementado y archivado; especificación vigente en [`openspec/specs/grupos-usuarios/`](openspec/specs/grupos-usuarios/spec.md). Grupos de usuarios sin criptografía (alta, listado y borrado por el administrador que los crea, «Mis grupos» para cada miembro y `409` al borrar a un miembro). Diagrama en [`docs/diagrama-secuencia-grupos.md`](docs/diagrama-secuencia-grupos.md) y código explicado en [`docs/codigo-explicado/paso-12-grupos.md`](docs/codigo-explicado/paso-12-grupos.md).
- [`openspec/changes/archive/2026-12-01-paso-13-clave-grupo/`](openspec/changes/archive/2026-12-01-paso-13-clave-grupo/): paso 13, implementado y archivado; especificación vigente en [`openspec/specs/clave-grupo/`](openspec/specs/clave-grupo/spec.md). Clave de grupo `K_G`: el navegador del administrador la genera y la envuelve para la clave pública certificada de cada miembro, el servidor guarda solo las envolturas y cada miembro abre la suya al iniciar sesión. Diagrama en [`docs/diagrama-secuencia-clave-grupo.md`](docs/diagrama-secuencia-clave-grupo.md), código explicado en [`docs/codigo-explicado/paso-13-clave-grupo.md`](docs/codigo-explicado/paso-13-clave-grupo.md) y revisión criptográfica en [`docs/revisiones/paso-13-revision-criptografica.md`](docs/revisiones/paso-13-revision-criptografica.md).
- [`openspec/changes/archive/2026-12-22-paso-14-tarjetas-grupo/`](openspec/changes/archive/2026-12-22-paso-14-tarjetas-grupo/): paso 14, implementado y archivado; especificación vigente en [`openspec/specs/tarjetas-grupo/`](openspec/specs/tarjetas-grupo/spec.md). La comprobación manual en el navegador queda pendiente (tarea 5.4). Tarjetas de grupo con `K_t` envuelta con `K_G` (AES-256-GCM con datos asociados), escritura solo para el administrador que creó el grupo y vista en claro de 30 segundos. Diagrama en [`docs/diagrama-secuencia-tarjeta-grupo.md`](docs/diagrama-secuencia-tarjeta-grupo.md), código explicado en [`docs/codigo-explicado/paso-14-tarjetas-grupo.md`](docs/codigo-explicado/paso-14-tarjetas-grupo.md) y revisión criptográfica en [`docs/revisiones/paso-14-revision-criptografica.md`](docs/revisiones/paso-14-revision-criptografica.md).
- [`openspec/changes/paso-15-contrato/`](openspec/changes/paso-15-contrato/): paso 15, implementado (22-dic-2026) y pendiente de archivar; la comprobación manual en el navegador queda pendiente (tarea 5.4). Contrato de corresponsabilidad de cada grupo: plantilla rellenada con texto inerte, cifrado con `K_C` (AES-256-GCM), `K_C` envuelta con `K_G`, `h_C = SHA-256(contrato)` guardado para la fase de firmas y descarga como `.md` con huella para los miembros. Diagrama en [`docs/diagrama-secuencia-contrato.md`](docs/diagrama-secuencia-contrato.md), código explicado en [`docs/codigo-explicado/paso-15-contrato.md`](docs/codigo-explicado/paso-15-contrato.md) y revisión criptográfica en [`docs/revisiones/paso-15-revision-criptografica.md`](docs/revisiones/paso-15-revision-criptografica.md).
- [`docs/plan-backend-login.md`](docs/plan-backend-login.md): plan anterior del servidor de login, basado en el contrato `POST /api/login` con `{ "email", "password" }`.

El paso 1 implementa el login con el contrato `POST /api/public/login`. La propuesta de la fase 1 lo sustituirá por un login en varios pasos en el que la contraseña nunca sale del navegador; antes de aplicarla hay que dividirla en pasos pequeños que partan de lo que deja el paso 1.

## Documentación

La primera memoria de la práctica está en [`docs/primera-memoria/`](docs/primera-memoria/):

- [Stack tecnológico](docs/primera-memoria/stack-tecnologico.md)
- [Manual de usuario](docs/primera-memoria/manual-de-usuario.md)
- [Implementación y seguridad](docs/primera-memoria/implementacion-y-seguridad.md)

Los extractos del código real de cada paso, explicados y con la justificación de los algoritmos, están en [`docs/codigo-explicado/`](docs/codigo-explicado/). Las revisiones criptográficas de cada paso, con sus comprobaciones, evidencias y hallazgos, están en [`docs/revisiones/`](docs/revisiones/).

Para entender rápido qué criptografía tiene ya el código y verla con un ejemplo de valores reales: [la criptografía que ya está en el código](docs/criptografia-implementada.md). Se actualiza en cada cambio que toque código criptográfico (regla en `openspec/config.yaml`).
