# La criptografía que ya está en el código

Esta página explica, sin entrar en teoría, qué código criptográfico tiene la
aplicación hoy (pasos 7 a 10), dónde está y qué pasa cuando alguien se da de
alta, inicia sesión o guarda una tarjeta. Al final hay un ejemplo con valores reales que puedes
reproducir en tu máquina.

Si quieres la justificación de cada decisión, está en
[implementación y seguridad](primera-memoria/implementacion-y-seguridad.md),
secciones «Claves del usuario (paso 7)», «Clave de login con sal y pimienta
(paso 8)», «Apertura de la clave privada en el login (paso 9)» y «Tarjetas
cifradas de extremo a extremo (paso 10)». Los símbolos (`K_L`, `K_D`, `c_kU`,
`K_t`, `w_U`…) son los del
[glosario de los diagramas](glosario-simbolos-diagramas.md).

## La idea en tres líneas

1. La contraseña **no sale del navegador**. El navegador la convierte en un
   resumen de 256 bits y lo parte en dos mitades de 128 bits.
2. La primera mitad, la **clave de login** `K_L`, es lo único que viaja al
   servidor. El servidor no la guarda: guarda un hash lento de ella con una
   sal por usuario y una pimienta secreta.
3. La segunda mitad, la **clave de datos** `K_D`, se queda en el navegador y
   sirve para cifrar la clave privada RSA del usuario. El servidor guarda esa
   clave privada cifrada, pero no puede abrirla.
4. Cada tarjeta se cifra en el navegador con una clave aleatoria `K_t`
   (AES-256-GCM, un cifrado por valor) y `K_t` viaja y se guarda envuelta con
   la clave pública del usuario. Solo la clave privada, abierta en el login,
   la recupera: el servidor nunca ve una tarjeta.
5. Cada grupo tiene una clave aleatoria `K_G` (AES-256) que el navegador del
   administrador envuelve con la clave pública **certificada** de cada
   miembro. El servidor solo guarda las envolturas; cada miembro abre la suya
   con su clave privada (paso 13).
6. Una tarjeta de grupo se cifra como una personal, pero su `K_t` se envuelve
   con `K_G` (AES-256-GCM, con datos asociados que la atan a la tarjeta y a la
   versión de `K_G`). Cualquier miembro la abre; el servidor no (paso 14).
7. El contrato de corresponsabilidad de un grupo se rellena en el navegador
   del administrador, se cifra con una clave aleatoria `K_C` (AES-256-GCM,
   atado al grupo) y `K_C` se envuelve con `K_G`, como las tarjetas de grupo.
   Se guarda también su resumen `h_C = SHA-256(contrato)`, que cada miembro
   comprueba al descargarlo (paso 15).

```
contraseña ──H──▶ h (32 bytes) ──┬── h[0..15]  = K_L ──▶ viaja al servidor ──▶ h_L = scrypt(K_L ‖ pimienta, sal)
                                 └── h[16..31] = K_D ──▶ se queda en el navegador ──▶ c_kU = AES-CBC(K_D, k_U)

tarjeta: K_t ←aleatoria──▶ c_x = AES-GCM(K_t, VI_x, m_x, AAD = "id:campo")  y  w_U = RSA-OAEP(K_U, K_t)  ──▶ al servidor
         k_U (del login) ──▶ K_t = RSA-OAEP⁻¹(k_U, w_U) ──▶ m_x = AES-GCM⁻¹(K_t, VI_x, c_x)                    ◀── del servidor

grupo:   Ver_KS(M_U, σ_U) de cada miembro ──▶ K_G ←aleatoria──▶ w_G,U = RSA-OAEP(K_U, K_G, label = L_v)  ──▶ al servidor
         k_U (del login) ──▶ K_G = RSA-OAEP⁻¹(k_U, w_G,U, label = L_v) ──▶ CryptoKey no exportable (wrapKey/unwrapKey) ◀── del servidor

tarjeta  K_t ←aleatoria──▶ c_x como arriba  y  w_t,G = AES-GCM(K_G, VI_w, K_t, AAD = "tarjeta:id:vv")  ──▶ al servidor
de grupo K_G (de la sesión) ──▶ K_t = AES-GCM⁻¹(K_G, VI_w, w_t,G) no exportable ──▶ m_x = AES-GCM⁻¹(K_t, VI_x, c_x) ◀── del servidor

contrato K_C ←aleatoria──▶ c_C = AES-GCM(K_C, VI_C, contrato, AAD = "contrato:G")  y  w_C,G = AES-GCM(K_G, VI_w, K_C, AAD = "contrato:G:vv")  y  h_C = SHA-256(contrato) ──▶ al servidor
         K_G (de la sesión) ──▶ K_C = AES-GCM⁻¹(K_G, VI_w, w_C,G) no exportable ──▶ contrato = AES-GCM⁻¹(K_C, VI_C, c_C) ──▶ SHA-256 = h_C? ──▶ .md ◀── del servidor
```

## Dónde está el código

| Fichero | Qué hace | Cuándo se ejecuta |
|---|---|---|
| `client/src/security/claves-usuario.js` | `derivarClaves(pw)` → `{ K_L, K_D }`. `generarClavesUsuario(pw)` → par RSA y clave privada cifrada. `abrirClavePrivadaConKD(K_D, …)` hace la inversa (y `abrirClavePrivada(pw, …)` a partir de la contraseña). `comprobarParDeClaves(K_U, k_U)` verifica que la privada corresponde a la pública. | En el navegador, en el alta y en el login. También en Node (semilla y scripts). |
| `server/src/infrastructure/security/login-key-service.js` | `newSalt()`, `hash(K_L, sal)`, `verify(K_L, sal, hash)`, `fakeSalt(email)`. | En el servidor, en el alta y en el login. |
| `server/src/config.js` | Lee la pimienta de `LOGIN_PEPPER`. Sin ella usa una de desarrollo y avisa. | Al arrancar el servidor y la semilla. |
| `server/src/application/user-admin-service.js` | Alta: pide una sal, calcula el hash y guarda sal y hash. | `POST /api/private/admin/users` |
| `server/src/application/auth-service.js` | Login: recalcula el hash y lo compara. Si el email no existe, hace el mismo trabajo con una sal ficticia. | `POST /api/public/login` |
| `server/src/domain/user.js` | `toUserKeys(user)`: los tres valores de clave que se devuelven al propio usuario en el login, o `null`. | `POST /api/public/login` |
| `client/src/security/tarjetas-cifradas.js` | `cifrarTarjeta(K_U, { id, number, expiry, cvv })` → `id`, tres `{ iv, ciphertext }` y `wrappedKey`. `descifrarTarjeta(k_U, tarjeta)` hace la inversa. `abrirClaveTarjeta(k_U, wrappedKey)` y `cifrarValores(K_t, id, valores)` para editar. | En el navegador, al guardar, listar y editar tarjetas. También en Node (semilla, tests y script). |
| `client/src/api/cards.js` | Genera el `id`, cifra antes de enviar, descifra lo que llega y se queda solo con el resumen (`last4`, caducidad) o marca la tarjeta como dañada. | Panel «Mis tarjetas». |
| `server/src/infrastructure/http/card-request.js` | Solo estructura: UUID, 12 bytes de `iv`, 35/23/20 bytes de `ciphertext`, 256 de `wrappedKey`. No puede validar el contenido. | `POST` y `PATCH /api/private/cards` |
| `client/src/api/auth.js` y `client/src/api/session.js` | Login desde el navegador: deriva las claves, envía `K_L`, abre `k_U` con `K_D`, comprueba el par y guarda el token, `K_U` y `k_U` solo en memoria. | Formulario de login y cierre de sesión. |
| `client/src/components/UserAdminPanel.jsx` | Alta desde el panel: comprueba la contraseña, deriva `K_L`, genera las claves y envía todo sin la contraseña. | Formulario «Dar de alta un usuario». |
| `server/seeds/01_usuarios_demo.cjs` | Crea los dos usuarios de prueba y la tarjeta cifrada del empleado con el mismo código que el navegador. Desde el paso 14, el grupo «Viajes de empresa» con su tarjeta grupal, y desde el paso 15 su contrato, con una fecha fija. | `npm run db:seed --workspace=server` |
| `scripts/cifrar-tarjeta.mjs` | Cifra una tarjeta como el navegador (cuerpo listo para `curl`) o, con `--abrir`, descifra una con la contraseña del usuario. | A mano, para probar la API y reproducir el ejemplo. |
| `server/src/infrastructure/security/signing-service.js` | Carga `k_S` (solo ECDSA P-256) y expone `sign(bytes)` → 64 bytes `r ‖ s` y `verify(bytes, σ)`. Nunca expone `k_S`. | Al arrancar el servidor y la semilla (paso 11). |
| `server/src/infrastructure/security/certificate-message.js` | `certificateMessage(usuario)` → `M_U`. `createPublicKeyCertifier(firma)` → `σ_U` en base64. | En el alta de usuario, dentro de la transacción (paso 11). |
| `client/src/security/certificados.js` | `mensajeCertificado` (el mismo `M_U`), `importarClaveServidor(K_S)` y `verificarClavePublica(K_S, datos)`, que solo devuelve `K_U` si `σ_U` es válida. | En el navegador, antes de usar la clave de otro usuario (a partir del paso 13). |
| `client/src/security/clave-servidor.js` | `obtenerClaveServidor()`: importa `K_S`, que Vite mete en el código al compilar. | En el navegador (paso 13). |
| `client/src/security/claves-grupo.js` | `etiquetaClaveGrupo(v)` → `L_v`. `envolverClaveParaMiembros(K_S, miembros, claves)` verifica cada `σ_U` y llama a `generarClaveGrupo`, que genera `K_G`, la envuelve para cada miembro y borra sus bytes. `abrirClaveGrupo(k_U, { wrappedKey, keyVersion })` → `K_G` como `CryptoKey` no exportable. | En el navegador del administrador, al crear un grupo, y en el de cada miembro, al cargar «Mis grupos» (paso 13). También en el script. |
| `client/src/api/group-keys.js` y `client/src/api/session.js` | `abrirClavesDeGrupos(grupos)`: abre la `K_G` de cada grupo y la guarda en la sesión, solo si la sesión sigue siendo la misma. `clearSession()` las descarta. | Panel «Mis grupos», tras el login (paso 13). |
| `server/src/infrastructure/http/group-request.js` y `server/src/infrastructure/database/group-repository.js` | Forma del alta (2 a 50 miembros, base64 estricto de 256 a 512 bytes) y, en la transacción, que cada envoltura mide el módulo RSA de la `K_U` de su miembro. No pueden abrir ninguna. | `POST /api/private/admin/groups` (paso 13). |
| `client/src/security/tarjetas-cifradas.js` (paso 14) | `aadEnvolturaGrupo(id, v)` → `AAD_w`. `cifrarTarjetaGrupo(K_G, v, tarjeta)`: genera `K_t`, cifra los valores como el paso 10, envuelve `K_t` con `wrapKey` (copia exportable solo para eso) y borra sus bytes. `abrirClaveTarjetaGrupo(K_G, tarjeta)` → `K_t` no exportable con `unwrapKey`. `descifrarTarjetaGrupo`. | En el navegador: alta de una tarjeta de grupo, listado, edición y «Ver datos». También en la semilla y en el script. |
| `client/src/api/group-keys.js` (paso 14) y `client/src/api/cards.js` | `cargarClavesDeGrupos()`: abre las `K_G` una vez por sesión para «Mis grupos» y «Mis tarjetas». `createGroupCard`, `updateGroupCard`, `deleteGroupCard`, y `revealCard(tarjeta)`, que descifra en el momento para la vista en claro. | Panel «Mis tarjetas». |
| `server/src/infrastructure/http/group-card-request.js` y `server/src/infrastructure/database/group-card-repository.js` | Forma del alta (`w_t,G` de 48 bytes, VI de 12, `keyVersion` entera ≥ 1, sin campos de más) y, en la transacción, que el grupo es de quien escribe y que `keyVersion` es la actual. No pueden abrir nada. | `POST /api/private/admin/groups/:groupId/cards` (paso 14). |
| `scripts/tarjeta-grupo.mjs` | Genera una `K_G` y una `K_t` de prueba, envuelve, abre y descifra una tarjeta fija. `--id-mal` y `--version-mal` muestran que la envoltura no se abre con otro id ni con otra versión. Imprime las claves solo para la demostración; no usa la base de datos. | A mano, para reproducir el ejemplo. |
| `client/src/contrato/plantilla.js` (paso 15) | `PLANTILLA_CONTRATO` (Markdown con `{{grupo}}`, `{{miembros}}`, `{{administrador}}` y `{{fecha}}`). `textoSeguro(valor)`: control y bidi → espacio, espacios colapsados y Markdown escapado con `\`. `rellenarContrato({ grupo, miembros, administrador, fecha })`: una sola pasada; un campo desconocido es un error. No es criptografía, pero decide qué se resume en `h_C`. | En el navegador del administrador, al generar el contrato. También en la semilla y en el script. |
| `client/src/security/contrato.js` (paso 15) | `aadContrato(G)` → `AAD_C` y `aadEnvolturaContrato(G, v)` → `AAD_w`. `cifrarContrato(K_G, G, v, texto)`: valida grupo, versión y tamaño (≤ 32 KiB) antes de generar `K_C`, cifra el contrato, envuelve `K_C` con `wrapKey` (copia exportable solo para eso), calcula `h_C` y borra los bytes de `K_C` en un `finally`. `abrirContrato(K_G, G, datos)`: `K_C` no exportable, solo `decrypt`, descifra y compara `SHA-256` con `h_C`; cualquier fallo es `ContratoError`. `huellaHex(hash)`: `h_C` en hexadecimal en grupos de 4. | En el navegador: al crear el grupo o con «Generar contrato», y en «Descargar contrato». También en la semilla y en el script. |
| `client/src/security/claves-grupo.js` (paso 15) | `generarClaveGrupoYClave(miembros, v)`: como `generarClaveGrupo`, pero importa `K_G` como `CryptoKey` no exportable (`wrapKey`, `unwrapKey`) **antes** de borrar sus bytes y devuelve `{ envolturas, K_G }`. `envolverClaveParaMiembros` devuelve lo mismo; `generarClaveGrupo` sigue devolviendo solo las envolturas. | En el navegador del administrador, al crear un grupo: la `K_G` se guarda en la sesión para cifrar el contrato. |
| `client/src/api/groups.js`, `GroupAdminPanel.jsx` y `MyGroups.jsx` (paso 15) | `createContract(G, datos)` y `getContract(G)` solo transportan. `descargarContrato(G)`: toma `K_G` de la sesión, llama a `abrirContrato`, descarga un `Blob` `text/markdown` como `contrato-grupo-<G>.md`, revoca la URL `blob:` y devuelve la huella. El texto nunca se muestra ni va a la consola. | Paneles «Grupos» y «Mis grupos». |
| `server/src/infrastructure/http/group-contract-request.js` y `server/src/infrastructure/database/group-contract-repository.js` (paso 15) | Forma del alta (base64 estricto, VI de 12 bytes, `c_C` de 17 a 32 784, `w_C,G` de 48, `h_C` de 32, `keyVersion` entera ≥ 1, sin campos de más) y, en la transacción, que el grupo es de quien escribe, que `keyVersion` es la actual y que no hay contrato. La lectura pasa por `GROUP_MEMBER`. No pueden abrir nada. | `POST /api/private/admin/groups/:groupId/contract` y `GET /api/private/groups/:groupId/contract`. |
| `scripts/contrato-grupo.mjs` | Rellena la plantilla con datos fijos (grupo 1, fecha 22-dic-2026), genera una `K_G` de prueba, cifra el contrato, lo abre y comprueba `h_C`. `--grupo-mal`, `--version-mal` y `--alterado` muestran que no se abre con otro grupo, con otra versión ni con un byte de `c_C` cambiado. Imprime las claves solo para la demostración; no usa la base de datos. | A mano, para reproducir el ejemplo. |
| `scripts/clave-grupo.mjs` | `envolver`: verifica los certificados, genera `K_G` y saca el cuerpo del alta. `abrir`: abre la envoltura de un miembro con su contraseña (`--etiqueta-mal` muestra que otra versión no se abre). Imprime `K_G` solo para la demostración. | A mano, para reproducir el ejemplo. |
| `scripts/generar-claves-servidor.mjs` | `npm run claves:servidor`: genera `(K_S, k_S)` en `server/keys/`. | Una vez, antes del primer arranque. |
| `scripts/certificar-usuarios.mjs` y `scripts/certificado-clave.mjs` | Certifican a los usuarios que no tienen certificado (o a todos con `--todos`) y muestran `K_S`, `M_U` y `σ_U` de un usuario con el resultado de verificarlo. | A mano, tras migrar o para reproducir el ejemplo. |

Todo lo que hay dentro de `client/src/security/` y
`server/src/infrastructure/security/` es **capa de seguridad**: el equipo
puede sustituir la implementación sin tocar el resto, porque el resto solo usa
esas funciones.

## Qué pasa en cada operación

### Alta de un usuario (paso 7 + paso 8)

En el navegador, al pulsar «Dar de alta»:

1. Comprueba que la contraseña tiene entre 8 y 128 caracteres y que las dos
   copias coinciden. Si no, no envía nada.
2. `derivarClaves(pw)` → `K_L` y `K_D`.
3. `generarClavesUsuario(pw)`: genera un par RSA-OAEP de 2048 bits
   `(K_U, k_U)`, un vector de inicialización `VI` aleatorio de 16 bytes, y
   cifra la clave privada `k_U` con AES-128-CBC usando `K_D` como clave. El
   resultado es `c_kU`.
4. Envía `{ name, email, isAdmin, loginKey: base64(K_L), publicKey: K_U, privateKeyIv: VI, encryptedPrivateKey: c_kU }`.
5. Borra `K_L`, `K_D` y las contraseñas de la memoria.

En el servidor:

6. Comprueba cada campo (`loginKey` de exactamente 16 bytes, clave pública RSA
   de al menos 2048 bits, `VI` de 16 bytes, `c_kU` en bloques de 16). Si llega
   un campo `password`, responde `400`.
7. `newSalt()` → 16 bytes aleatorios.
8. `hash(K_L, sal)` → `h_L = scrypt(K_L ‖ pimienta, sal)`, 32 bytes.
9. Guarda en `USER`: `loginKeySalt`, `loginKeyHash`, `publicKey`,
   `privateKeyIv`, `encryptedPrivateKey`. Descarta `K_L`.

### Inicio de sesión (pasos 8 y 9)

En el navegador:

1. `derivarClaves(pw)` → `K_L` y `K_D`.
2. Envía `{ email, loginKey: base64(K_L) }`. La contraseña no viaja.

En el servidor:

3. Busca el usuario por email.
4. Si existe: `verify(K_L, loginKeySalt, loginKeyHash)`. Recalcula el scrypt y
   compara los 32 bytes con `timingSafeEqual` (tarda lo mismo acierte o no).
5. Si no existe o no tiene hash: `verify(K_L, fakeSalt(email), HASH_FICTICIO)`.
   Hace el mismo trabajo para tardar lo mismo, y responde el mismo `401`.
6. Si la clave es correcta, emite el token de sesión y devuelve también las
   claves guardadas del usuario: `keys = { publicKey, privateKeyIv, encryptedPrivateKey }`.
   Es el único sitio donde salen del servidor.

De vuelta en el navegador:

7. `abrirClavePrivadaConKD(K_D, keys)`: descifra `c_kU` con AES-128-CBC y
   `K_D` e importa el resultado como clave privada RSA **no exportable**.
8. `comprobarParDeClaves(K_U, k_U)`: cifra 32 bytes aleatorios con la pública
   y los descifra con la privada. Si no vuelve lo mismo, las claves no se
   corresponden.
9. Si todo va bien, guarda el token, `K_U` y `k_U` en memoria (`session.js`).
   Si algo falla, descarta el token y muestra «No se ha podido abrir tu clave
   privada. Vuelve a intentarlo.». En los dos casos borra `K_D`. Cerrar
   sesión o recibir un `401` suelta el token y las claves.

Con `k_U` abierta en el navegador ya se pueden cifrar las tarjetas.

### Guardar y leer una tarjeta (paso 10)

Al guardar (`createCard` en `cards.js` → `cifrarTarjeta`):

1. El panel valida el contenido (Luhn, caducidad, CVV). Es la única
   validación de contenido que hay: el servidor no verá los datos.
2. `id` ← `crypto.randomUUID()`.
3. `K_t` ← 32 bytes aleatorios, importados como clave AES-GCM no exportable;
   los bytes en crudo se ponen a cero tras envolverlos (paso 5), también si
   algo falla.
4. Cada valor se lleva a tamaño fijo (número a 19 caracteres y CVV a 4,
   rellenando con espacios por la izquierda; caducidad `MM/AAAA`) y se cifra
   por separado: `VI_x` ← 12 bytes aleatorios,
   `c_x = AES-256-GCM(K_t, VI_x, m_x)` con datos asociados `"<id>:<campo>"`.
   Los cifrados miden siempre 35, 23 y 20 bytes (texto + etiqueta de 16).
5. `w_U = RSA-OAEP(K_U, K_t)`: 256 bytes.
6. `POST /api/private/cards` con `{ id, number: { iv, ciphertext }, expiry,
   cvv, wrappedKey }`, todo en base64. El servidor comprueba solo la forma y
   los tamaños, guarda los cifrados en `CARD` y `wrappedKey` en `USER_CARD`
   (en una transacción), y responde `201` con lo guardado o `409` si el `id`
   ya existe.

Al listar (`listCards` → `descifrarTarjeta`), para cada tarjeta que llega:

7. `K_t = RSA-OAEP⁻¹(k_U, w_U)`, importada como clave AES-GCM no exportable.
8. `m_x = AES-256-GCM⁻¹(K_t, VI_x, c_x)` con el mismo `AAD_x`; se quita el
   relleno. Cualquier byte cambiado en `c_x`, en `VI_x` o en `w_U`, o un
   valor copiado de otra tarjeta o de otro campo, hace fallar la etiqueta o el
   relleno OAEP y el panel muestra «Tarjeta dañada: no se ha podido
   descifrar.».
9. `cards.js` se queda con los 4 últimos dígitos y la caducidad y descarta
   el resto. Nada se escribe en la consola ni en el almacenamiento.

Al editar, el navegador abre `K_t` con `k_U` (`abrirClaveTarjeta`), cifra
solo los valores cambiados con vectores nuevos (`cifrarValores`) y los envía
con `PATCH`; `w_U` no cambia.

### Certificar y verificar una clave pública (paso 11)

En el alta, dentro de la misma transacción que el `INSERT`:

1. `M_U = UTF-8(JSON.stringify(["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U]))`.
2. `σ_U = Sig_kS(M_U)`: ECDSA P-256 con SHA-256, 64 bytes `r ‖ s`.
3. `UPDATE USER SET publicKeyCertificate = base64(σ_U)`. Si la firma falla,
   la transacción se deshace y no queda el usuario.

Cuando un administrador necesita la clave de otro usuario:

4. `GET /api/private/admin/public-keys?ids=…` → `{ id, email, publicKey, certificate }`.
5. El navegador reconstruye `M_U`, exige que `σ_U` mida 64 bytes y comprueba
   `Ver_KS(M_U, σ_U)` con la `K_S` de su propio código.
6. Si es válida, importa `K_U` como RSA-OAEP solo para cifrar. Si no, lanza
   `CertificadoError` y no usa la clave.

Por qué ECDSA P-256 y no otra firma, y por qué el mensaje lleva etiqueta,
`id` y email: ver
[codigo-explicado/paso-11-certificacion-claves.md](codigo-explicado/paso-11-certificacion-claves.md#por-qué-estos-algoritmos).

### Crear y abrir la clave de grupo (paso 13)

Al crear un grupo, en el navegador del administrador A
(`GroupAdminPanel.jsx` → `envolverClaveParaMiembros`):

1. `GET /api/private/admin/public-keys?ids=A,U1,…` → `{ id, email,
   publicKey, certificate }` de cada miembro, A incluido.
2. Para cada uno, `Ver_KS(M_U, σ_U)` y `K_U` de 2048 bits o más (paso 11). Si
   alguno falta o no verifica: «La clave de <nombre> no está certificada por
   el servidor» y no se hace nada más.
3. `K_G` ← 32 bytes de `crypto.getRandomValues`.
4. `L_1 = UTF-8("pi-tarjetas/clave-grupo/v1:v1")`.
5. Para cada miembro, `w_G,U = RSA-OAEP-SHA256(K_U, K_G, label = L_1)`:
   256 bytes con una clave de 2048 bits.
6. `K_G.fill(0)`, también si algo falla.
7. `POST /api/private/admin/groups` con `{ name, members: [{ id,
   wrappedKey }] }`. El servidor comprueba la forma y, en una transacción,
   que cada miembro tiene certificado y que `|w_G,U|` es el tamaño del módulo
   de su `K_U`. Guarda `wrappedGroupKey` y `keyVersion = 1` en la fila de
   `GROUP_MEMBER` de cada uno, o nada.

Al cargar «Mis grupos», en el navegador de cada miembro U
(`abrirClavesDeGrupos` → `abrirClaveGrupo`):

8. `GET /api/private/groups` → cada grupo con `keyVersion` y **su**
   `wrappedKey`.
9. `raw = RSA-OAEP⁻¹(k_U, w_G,U, label = L_v)`. Si la etiqueta no coincide
   (otra versión, o una envoltura de tarjeta, que no lleva etiqueta), si la
   envoltura está alterada o es de otro usuario, falla.
10. Exige `|raw| = 32`, importa `K_G` como AES-GCM **no exportable** con usos
    `wrapKey` y `unwrapKey`, y hace `raw.fill(0)`.
11. La guarda en la sesión (en memoria) si la sesión sigue siendo la misma.
    El panel muestra «Clave del grupo abierta» o «No se ha podido abrir la
    clave de este grupo».

Por qué AES-256, RSA-OAEP y la etiqueta, y qué alternativas se descartaron:
ver
[codigo-explicado/paso-13-clave-grupo.md](codigo-explicado/paso-13-clave-grupo.md#por-qué-estos-algoritmos).

### Crear y abrir una tarjeta de grupo (paso 14)

Al guardar una tarjeta en el grupo G, en el navegador del administrador A que
lo creó (`CardDashboard.jsx` → `createGroupCard` → `cifrarTarjetaGrupo`):

1. Valida el número (Luhn), la caducidad y el CVV, como en el paso 10.
2. `id` ← `crypto.randomUUID()`; `K_t` ← 32 bytes de `crypto.getRandomValues`.
3. Importa `K_t` como AES-GCM **no exportable** y cifra cada valor como en el
   paso 10: `c_x = AES-256-GCM(K_t, VI_x, m_x relleno, AAD = "<id>:<campo>")`
   (35, 23 y 20 bytes).
4. `VI_w` ← 12 bytes aleatorios; `AAD_w = "tarjeta:<id>:v<v>"`, con `v` la
   `keyVersion` del grupo.
5. Importa una copia **exportable** de `K_t` (solo uso `encrypt`) y calcula
   `w_t,G = wrapKey("raw", K_t, K_G, {AES-GCM, VI_w, AAD_w})`: 48 bytes.
6. `K_t.fill(0)` en un `finally`, también si algo falla.
7. `POST /api/private/admin/groups/G/cards` con `{ id, number, expiry, cvv,
   wrappedKey, wrappedKeyIv, keyVersion }`. El servidor comprueba los
   tamaños y, en una transacción, que G es de A y que `keyVersion` es la
   actual; inserta en `CARD` y `GROUP_CARD`, o nada.

Al cargar «Mis tarjetas», en el navegador de cada miembro U
(`listCards` → `descifrarTarjetaGrupo`):

8. `cargarClavesDeGrupos()` abre las `K_G` (paso 13), una vez por sesión.
9. `GET /api/private/cards` → `groupCards` con `w_t,G`, `VI_w`, `keyVersion`
   y el grupo.
10. Exige `|w_t,G| = 48` y `|VI_w| = 12` y hace
    `K_t = unwrapKey("raw", w_t,G, K_G, {AES-GCM, VI_w, AAD_w}, AES-GCM, no exportable, [encrypt, decrypt])`.
    Si la etiqueta GCM no cuadra (otra `K_G`, otro id, otra versión, bytes
    cambiados), falla.
11. Descifra los tres valores con `K_t` y muestra «•••• últimos 4» y la
    caducidad, o «Tarjeta dañada» si algo falla.
12. «Ver datos» repite 10 y 11 en el momento (`revealCard`) y muestra los
    datos completos 30 segundos.

Por qué AES-GCM para la envoltura, el AAD y las alternativas descartadas
(AES-KW, RSA por miembro, cifrar con `K_G` directamente, VI determinista):
ver
[codigo-explicado/paso-14-tarjetas-grupo.md](codigo-explicado/paso-14-tarjetas-grupo.md#por-qué-estos-algoritmos).

### Crear y abrir el contrato de un grupo (paso 15)

Justo después de crear el grupo G, en el navegador del administrador A que
lo creó (`GroupAdminPanel.jsx` → `rellenarContrato` → `cifrarContrato` →
`createContract`):

1. `generarClaveGrupoYClave` ha dejado `K_G` como `CryptoKey` no exportable;
   el panel la guarda en la sesión con el `G` que devolvió
   `POST /api/private/admin/groups` (el AAD necesita `G`, que asigna el
   servidor: por eso el contrato va en una segunda petición).
2. `contrato = rellenarContrato({ grupo, miembros, administrador, fecha })`:
   cada valor pasa por `textoSeguro` (control y bidi → espacio, Markdown
   escapado) y los cuatro campos se sustituyen en una sola pasada.
3. Comprueba `G`, `v` y que el contrato no está vacío y mide como mucho
   32 KiB **antes** de generar nada.
4. `K_C` ← 32 bytes de `crypto.getRandomValues`; `VI_C` ← 12 bytes.
5. Importa `K_C` como AES-GCM **no exportable** (solo `encrypt`) y calcula
   `c_C = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:<G>")`:
   `|contrato| + 16` bytes.
6. `VI_w` ← 12 bytes; importa una copia **exportable** de `K_C` y calcula
   `w_C,G = wrapKey("raw", K_C, K_G, {AES-GCM, VI_w, AAD = "contrato:<G>:v<v>"})`:
   48 bytes.
7. `h_C = SHA-256(contrato)`: 32 bytes.
8. `K_C.fill(0)` en un `finally`, también si algo falla.
9. `POST /api/private/admin/groups/G/contract` con `{ contract: { iv,
   ciphertext }, wrappedKey, wrappedKeyIv, keyVersion, hash }`. El servidor
   comprueba la forma y, en una transacción, que G es de A, que `keyVersion`
   es la actual y que no hay contrato; inserta en `GROUP_CONTRACT`, o nada.
   Si esta petición falla, el panel ofrece «Generar contrato», que repite los
   pasos 2 a 9.

Al pulsar «Descargar contrato», en el navegador de cada miembro U
(`MyGroups.jsx` → `descargarContrato` → `abrirContrato`):

10. `GET /api/private/groups/G/contract` → `{ groupId, contract: { iv,
    ciphertext }, wrappedKey, wrappedKeyIv, keyVersion, hash, createdAt }`.
    Si U no es miembro, `404`.
11. Toma `K_G` de la sesión (paso 13). Exige `|w_C,G| = 48`, `|VI_w| = 12`,
    `|VI_C| = 12` y `|h_C| = 32`.
12. `K_C = unwrapKey("raw", w_C,G, K_G, {AES-GCM, VI_w, AAD = "contrato:<G>:v<v>"}, AES-GCM, no exportable, [decrypt])`.
    Falla con otra `K_G`, otro grupo, otra versión, una envoltura de tarjeta
    (`tarjeta:…`) o bytes cambiados.
13. `contrato = AES-256-GCM⁻¹(K_C, VI_C, c_C, AAD = "contrato:<G>")`; falla si
    `c_C` se ha tocado o es de otro grupo.
14. Recalcula `SHA-256(contrato)` y lo compara con `h_C`. Cualquier fallo de
    11 a 14 es «No se ha podido abrir el contrato.», sin distinguir la causa.
15. Descarga un `Blob` `text/markdown;charset=utf-8` como
    `contrato-grupo-<G>.md` con un enlace temporal, revoca la URL `blob:` y
    muestra la huella (`huellaHex(h_C)`).

Por qué una `K_C` propia envuelta con `K_G`, SHA-256 para `h_C` y las
alternativas descartadas (cifrar con `K_G`, RSA-OAEP por miembro, AES-KW,
SHA3-256, HMAC): ver
[implementación y seguridad](primera-memoria/implementacion-y-seguridad.md#contrato-de-corresponsabilidad-paso-15)
y [codigo-explicado/paso-15-contrato.md](codigo-explicado/paso-15-contrato.md).

## Ejemplo con valores reales

Contraseña del empleado de prueba: `demo1234`. Los valores de `h`, `K_L` y
`K_D` son siempre los mismos para esa contraseña; la sal, el hash, el `VI` y
las claves RSA cambian en cada alta porque son aleatorios.

**1. Resumen y mitades** (`derivarClaves`). Provisional: SHA-256 hasta que el
equipo entregue SHA3-256.

```
h   = SHA-256("demo1234")
    = 0ead2060b65992dca4769af601a1b3a3 5ef38cfad2c2c465bb160ea764157c5d
K_L = 0ead2060b65992dca4769af601a1b3a3   (16 primeros bytes)  → base64: Dq0gYLZZktykdpr2AaGzow==
K_D = 5ef38cfad2c2c465bb160ea764157c5d   (16 últimos bytes)   → nunca sale del navegador
```

Lo que viaja en el login es exactamente esto:

```json
{ "email": "empleado@empresa.com", "loginKey": "Dq0gYLZZktykdpr2AaGzow==" }
```

**2. Sal y hash en el servidor** (`login-key-service.js`), con la pimienta de
desarrollo `pimienta-de-desarrollo-no-usar-en-produccion`:

```
sal  = newSalt()           → Z8iiBFOGg1L437o57w3hCg==   (16 bytes aleatorios)
h_L  = hash(K_L, sal)      → Mzi/H0lVmjGGhea4R16KyDdiDg3YDoEU5p66BXuLgps=   (32 bytes)
       = scrypt(K_L ‖ "pimienta-de-desarrollo-no-usar-en-produccion", sal), N=2^15, r=8, p=1
```

En la tabla `USER` quedan `loginKeySalt` y `loginKeyHash`. No queda ni la
contraseña ni `K_L`.

**3. Comprobación en el login** (`verify`):

```
verify(K_L de "demo1234", sal, h_L)  → true
verify(K_L de "demo1235", sal, h_L)  → false   (mismo tiempo de cálculo)
fakeSalt("nadie@empresa.com")        → 6sAGTCCvUjtt8kwV3rxagw==   (siempre la misma para ese email)
```

**4. Claves del usuario** (`generarClavesUsuario`), en el alta:

```
publicKey           = K_U, RSA-OAEP 2048 bits en SPKI, 392 caracteres base64 ("MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKC…")
privateKeyIv        = VI, 16 bytes aleatorios               → quRWymttPX9hxc2c2+31Hw==
encryptedPrivateKey = c_kU = AES-128-CBC(K_D, VI, k_U)       → 1232 bytes (múltiplo de 16)

abrirClavePrivada("demo1234", { encryptedPrivateKey, privateKeyIv }) → clave privada RSA
abrirClavePrivada("otra",     { encryptedPrivateKey, privateKeyIv }) → ClavePrivadaError
```

El servidor guarda las tres columnas, pero para abrir `c_kU` hace falta `K_D`,
y `K_D` solo se obtiene de la contraseña, que el servidor nunca ve.

**5. Apertura en el login** (paso 9), con la `K_D` de `demo1234` y las claves
que devuelve `POST /api/public/login`:

```
k_U = abrirClavePrivadaConKD(K_D, { encryptedPrivateKey, privateKeyIv })  → CryptoKey privada, extractable = false
K_U = importarClavePublica(publicKey)                                     → CryptoKey pública
comprobarParDeClaves(K_U, k_U)                                            → true
comprobarParDeClaves(K_U, privada de otro usuario)                        → false
abrirClavePrivadaConKD(K_D equivocada, …)                                 → ClavePrivadaError
```

Tras esto el navegador borra `K_D`; solo quedan el token, `K_U` y `k_U`.

**6. Una tarjeta cifrada** (paso 10). Lo que hay guardado para la tarjeta de
la semilla del empleado (`4111 1111 1111 1111`, `12/2030`, `123`), tal como
lo devuelve `GET /api/private/cards`. Los valores cambian en cada siembra
porque `K_t` y los `VI` son aleatorios y `w_U` depende del par de claves:

```json
{
  "id": "bddcaeb4-3ddf-42a4-b7d1-1e042f5bba3c",
  "number": { "iv": "LLFiTRr8xiwu+AUl", "ciphertext": "NMTnYC5ZKN+o/ieQc0nT2bkjoGexO6lHi+UWoMV1YEZc5hQ=" },
  "expiry": { "iv": "sG4pzVSzGtImiEUc", "ciphertext": "A8XWI+cSUUvdBIsh7HWLgN4SvNQWi1c=" },
  "cvv":    { "iv": "U/UyoOGdbM1xUfqS", "ciphertext": "6yYHVPVehh/3d7SkGbSNbdK/lGI=" },
  "wrappedKey": "yDa6YOklEl4IKOdvjR/auqkDp28T65mXC4HrUgi+bf0UJxlKLKR3ZDE3b3q6OBiX…(256 bytes, 344 caracteres)",
  "createdAt": "2026-11-10T16:57:03.838Z"
}
```

```
id                 = UUID v4 generado por quien cifra (aquí, la semilla); va en los datos asociados
number.iv          = VI_num, 12 bytes aleatorios
number.ciphertext  = c_num = AES-256-GCM(K_t, VI_num, "   4111111111111111", AAD = id + ":number")   → 35 bytes (19 + etiqueta de 16)
expiry.ciphertext  = c_cad = AES-256-GCM(K_t, VI_cad, "12/2030",             AAD = id + ":expiry")   → 23 bytes (7 + 16)
cvv.ciphertext     = c_cvv = AES-256-GCM(K_t, VI_cvv, " 123",                AAD = id + ":cvv")      → 20 bytes (4 + 16)
wrappedKey         = w_U = RSA-OAEP(K_U del empleado, K_t)                                           → 256 bytes

descifrarTarjeta(k_U del empleado, tarjeta)      → { number: "4111111111111111", expiry: "12/2030", cvv: "123" }
descifrarTarjeta(k_U del administrador, tarjeta) → TarjetaCifradaError   (w_U no se abre con otra clave privada)
descifrarTarjeta(k_U, tarjeta con un bit cambiado en number.ciphertext) → TarjetaCifradaError   (la etiqueta GCM no cuadra)
```

En `CARD` están `id` y los seis valores (`numberIv`, `numberCiphertext`…); en
`USER_CARD`, `wrappedKey` en la fila del propietario. No hay ninguna columna
con un dígito en claro.

### Reprodúcelo tú

Las dos mitades y la clave de login que envía el navegador:

```bash
node scripts/derivar-clave-login.mjs demo1234
# Dq0gYLZZktykdpr2AaGzow==
```

El cuerpo completo de un alta, con las claves RSA generadas:

```bash
node scripts/generar-claves-usuario.mjs demo1234 'Ana Pérez' ana@empresa.com
```

Apertura de la clave privada con `K_D` y comprobación del par, como hace el
navegador en el login (desde `server/`, con los usuarios de la semilla):

```bash
cd server && node --input-type=module -e '
import { derivarClaves, abrirClavePrivadaConKD, importarClavePublica, comprobarParDeClaves } from "../client/src/security/claves-usuario.js";
import { createRequire } from "node:module";
const db = createRequire(import.meta.url)("better-sqlite3")("data/app.sqlite", { readonly: true });
const fila = db.prepare("select publicKey, privateKeyIv, encryptedPrivateKey from USER where email = ?").get("empleado@empresa.com");

const { K_D } = await derivarClaves("demo1234");
const k_U = await abrirClavePrivadaConKD(K_D, fila);
const K_U = await importarClavePublica(fila.publicKey);
console.log("exportable:", k_U.extractable, "| par correcto:", await comprobarParDeClaves(K_U, k_U));
try { await abrirClavePrivadaConKD(new Uint8Array(16), fila); } catch (e) { console.log("K_D equivocada:", e.name); }
'
```

Sal, hash y verificación con el servicio del servidor (desde `server/`):

```bash
cd server && node --input-type=module -e '
import { derivarClaves } from "../client/src/security/claves-usuario.js";
import { createLoginKeyService } from "./src/infrastructure/security/login-key-service.js";
import { DEVELOPMENT_LOGIN_PEPPER } from "./src/config.js";

const servicio = createLoginKeyService({ pepper: DEVELOPMENT_LOGIN_PEPPER });
const { K_L } = await derivarClaves("demo1234");
const sal = servicio.newSalt();
const hash = await servicio.hash(K_L, sal);
console.log({ sal, hash });
console.log("correcta:", await servicio.verify(K_L, sal, hash));
console.log("otra:    ", await servicio.verify((await derivarClaves("demo1235")).K_L, sal, hash));
'
```

Lo que hay realmente guardado para los usuarios de la semilla:

```bash
cd server && node -e '
const db = require("better-sqlite3")("data/app.sqlite", { readonly: true });
console.table(db.prepare("select email, loginKeySalt, loginKeyHash, privateKeyIv from USER").all());
'
```

Una tarjeta cifrada como la cifra el navegador, lista para `POST
/api/private/cards`, y su apertura con la contraseña del empleado (desde la
raíz del proyecto, con la base de datos sembrada):

```bash
node scripts/cifrar-tarjeta.mjs empleado@empresa.com demo1234 '5555 5555 5555 4444' 11/2029 456 > /tmp/tarjeta.json
cat /tmp/tarjeta.json
# {"id":"9c7f352d-…","number":{"iv":"DHOIxyPETPVvVQhY","ciphertext":"rS+mKxR2PfA1L5jhkQ1YnBJZ0uaYifuO5NNlXKZpetTyKNM="},…,"wrappedKey":"YK4m…"}

node scripts/cifrar-tarjeta.mjs empleado@empresa.com demo1234 --abrir < /tmp/tarjeta.json
# {"id":"9c7f352d-…","number":"5555555555554444","expiry":"11/2029","cvv":"456"}

node scripts/cifrar-tarjeta.mjs admin@empresa.com admin1234 --abrir < /tmp/tarjeta.json
# No se ha podido descifrar la tarjeta.
```

Lo mismo con la tarjeta de la semilla tal como está en la base de datos, y la
prueba de que un bit cambiado se detecta (desde `server/`):

```bash
cd server && node --input-type=module -e '
import { abrirClavePrivada } from "../client/src/security/claves-usuario.js";
import { descifrarTarjeta } from "../client/src/security/tarjetas-cifradas.js";
import { createRequire } from "node:module";
const db = createRequire(import.meta.url)("better-sqlite3")("data/app.sqlite", { readonly: true });
const usuario = db.prepare("select publicKey, privateKeyIv, encryptedPrivateKey from USER where email = ?").get("empleado@empresa.com");
const fila = db.prepare("select c.*, uc.wrappedKey from CARD c join USER_CARD uc on uc.cardId = c.id where uc.isOwner = 1").get();
const tarjeta = { id: fila.id, wrappedKey: fila.wrappedKey,
  number: { iv: fila.numberIv, ciphertext: fila.numberCiphertext },
  expiry: { iv: fila.expiryIv, ciphertext: fila.expiryCiphertext },
  cvv: { iv: fila.cvvIv, ciphertext: fila.cvvCiphertext } };

const k_U = await abrirClavePrivada("demo1234", usuario);
console.log(await descifrarTarjeta(k_U, tarjeta));
const bytes = Buffer.from(fila.numberCiphertext, "base64"); bytes[0] ^= 1;
try { await descifrarTarjeta(k_U, { ...tarjeta, number: { ...tarjeta.number, ciphertext: bytes.toString("base64") } }); }
catch (e) { console.log("un bit cambiado:", e.name); }
'
```

### Certificado de la clave pública del empleado (paso 11)

Con la base de datos de desarrollo (el empleado tiene `id = 41`):

```bash
node scripts/certificado-clave.mjs empleado@empresa.com
```

```
K_S (clave pública de firma del servidor):
-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAERI9EVlo2HCeU0VkjfCHqXau5Eme/
bvNsLmS55SsBCqwYYUb0J7nfk21FUCHISz7SOBZSxBC7FLVwfzB/vb4BVw==
-----END PUBLIC KEY-----

M_U = ["pi-tarjetas/clave-publica/v1",41,"empl…xVswslCBhWjCx/FwIDAQAB"] (453 caracteres)
      453 bytes; empieza por ["pi-tarjetas/clave-publica/v1",41,"empleado@empresa.com","M
σ_U = xux5pPukBc5g2FYHHC2n/qtflWfNfMls4URp9PwSjaqAF6D+EclGzYXyxEhSvdNcPd1sT92oDPEaBu9C+e/Tdg==
      64 bytes (r ‖ s, P1363)

Ver_KS(M_U, σ_U) = válida → K_U se puede usar para envolver claves.
```

`K_S` y `σ_U` serán otros en cada instalación, porque `(K_S, k_S)` se genera
en cada máquina y ECDSA usa un nonce aleatorio en cada firma. Con
`--alterar`, el script cambia un carácter de `K_U` en memoria y la
verificación falla:

```
K_U alterada en memoria (carácter 100).

Ver_KS(M_U, σ_U) = NO válida → La clave pública de este usuario no está certificada por el servidor.
```

### Clave del grupo «Equipo de prueba» (paso 13)

Con la base de datos de desarrollo: el administrador (`id = 42`) crea un
grupo con el empleado (`id = 41`). El script hace lo mismo que el navegador
del administrador:

```bash
node scripts/clave-grupo.mjs envolver "Equipo de prueba" admin@empresa.com empleado@empresa.com
```

```
Ver_KS(M_U, σ_U) de admin@empresa.com (id 42) = válida
Ver_KS(M_U, σ_U) de empleado@empresa.com (id 41) = válida

K_G = e6e5b1164876d218850d24137d49b6ba1dda6a285fe08c0a4670b0c284227883   (32 bytes; solo para la demostración)
L_v = "pi-tarjetas/clave-grupo/v1:v1"
w_G,U de admin@empresa.com = WrJpmN+AQ3k4RX8V9uUTyWChLvF/BOX5TBcj2L9P…D3KE2iLSpd21MQ== (344 caracteres), 256 bytes
w_G,U de empleado@empresa.com = VHVzlcBbrQQ2P2HrM40KCxUo9sWMWoDJOFjt6Y3x…k6xU3tkZc5FAAQ== (344 caracteres), 256 bytes

Cuerpo de POST /api/private/admin/groups:
{"name":"Equipo de prueba","members":[{"id":42,"wrappedKey":"WrJpmN+A…"},{"id":41,"wrappedKey":"VHVzlcBb…"}]}
```

Con ese cuerpo, el alta responde `201` y crea el grupo 3. Con una envoltura
de 384 bytes responde `400 «Alguna clave de grupo envuelta no es válida»`, y
con el cuerpo del paso 12 (`memberIds`), `400 «Datos de grupo no válidos»`.

Cada miembro abre **su** envoltura, leída de la base de datos, con su
contraseña:

```bash
node scripts/clave-grupo.mjs abrir empleado@empresa.com demo1234 3
node scripts/clave-grupo.mjs abrir admin@empresa.com admin1234 3
```

```
Grupo 3 («Equipo de prueba»), keyVersion = 1
w_G,U = VHVzlcBbrQQ2P2HrM40KCxUo9sWMWoDJOFjt6Y3x…k6xU3tkZc5FAAQ== (344 caracteres)
L_v usada al abrir = "pi-tarjetas/clave-grupo/v1:v1"

K_G = e6e5b1164876d218850d24137d49b6ba1dda6a285fe08c0a4670b0c284227883   (32 bytes; solo para la demostración)
abrirClaveGrupo → CryptoKey AES-GCM-256, exportable: false, usos: wrapKey, unwrapKey

Grupo 3 («Equipo de prueba»), keyVersion = 1
w_G,U = WrJpmN+AQ3k4RX8V9uUTyWChLvF/BOX5TBcj2L9P…D3KE2iLSpd21MQ== (344 caracteres)
L_v usada al abrir = "pi-tarjetas/clave-grupo/v1:v1"

K_G = e6e5b1164876d218850d24137d49b6ba1dda6a285fe08c0a4670b0c284227883   (32 bytes; solo para la demostración)
abrirClaveGrupo → CryptoKey AES-GCM-256, exportable: false, usos: wrapKey, unwrapKey
```

Las dos envolturas son distintas (OAEP es aleatorio), pero las dos personas
obtienen la misma `K_G`. Con `--etiqueta-mal` el script abre con `L_2`, la
etiqueta de otra versión, y RSA-OAEP falla:

```
L_v usada al abrir = "pi-tarjetas/clave-grupo/v1:v2"   (otra versión, a propósito)

RSA-OAEP⁻¹ falla: la envoltura no se abre con esta etiqueta → «No se ha podido abrir la clave de este grupo».
```

`K_G` y las envolturas serán otras en cada ejecución. La aplicación nunca
muestra, guarda ni envía `K_G`: el script la imprime solo para poder comparar.

### Tarjeta de grupo (paso 14)

```bash
node scripts/tarjeta-grupo.mjs
```

El script genera una `K_G` de prueba (en la aplicación la genera el
administrador en el paso 13), cifra una tarjeta fija para el grupo con
`cifrarTarjetaGrupo`, abre la envoltura con `abrirClaveTarjetaGrupo` y la
descifra. Salida real (02/12/2026):

```
K_G                c06a6b62ad5426a7cd884f274c94010a03f08f8d1a3bbec2cb821317d7031db8
id                 3f2b6c1a-8d4e-4f7a-9b2c-5e6d7f8a9b0c
AAD_w              tarjeta:3f2b6c1a-8d4e-4f7a-9b2c-5e6d7f8a9b0c:v1
VI_w   (12 bytes)  74912a4e14e6dc79ebd10fa8
w_t,G  (48 bytes)  b7dcfe1e66de938b2def1ecc494674735308a7b1a2acf24672cac776870959be6f5c28f2fd5fe81c625f76052e9d000a
c_number (35 B)    3791a4a55b9d04aeb4f9b40f2b59914c8dc66a7b8c9c6ca6aec5fb290ea4365d7068e5
c_expiry (23 B)    2642cc4619fd828f1263747bf36408f7deb4b161bec94d
c_cvv    (20 B)    f80bb5a82f6402268aad17feb61c82d46576456a
K_t                a0daff59695ec1c4bf64235cbca14f12a4de36f12b35983a9bcc0ad828a6c624
K_t abierta: exportable = false | usos = encrypt, decrypt

Descifrada: 5555555555554444 06/2029 321
```

- `w_t,G` mide 48 bytes: los 32 de `K_t` cifrados más los 16 de la etiqueta
  GCM. Los valores miden lo mismo que en una tarjeta personal.
- `K_t` se imprime a partir de los bytes que genera el script; la `K_t`
  abierta con `unwrapKey` **no es exportable**, como en el navegador de un
  miembro.

Con otro id o con otra versión de `K_G`, la etiqueta GCM no cuadra:

```bash
node scripts/tarjeta-grupo.mjs --id-mal
node scripts/tarjeta-grupo.mjs --version-mal
```

```
No se abre con id 0a1b2c3d-4e5f-4a6b-9c8d-7e6f5a4b3c2d: No se ha podido descifrar la tarjeta.
No se abre con versión 2: No se ha podido descifrar la tarjeta.
```

Las claves y los cifrados serán otros en cada ejecución. La aplicación nunca
muestra, guarda ni envía `K_G` ni `K_t`: el script las imprime solo para poder
comparar.

En la base de datos de desarrollo, la semilla guarda una tarjeta grupal en el
grupo «Viajes de empresa» con el mismo código. Una consulta a `CARD` y
`GROUP_CARD` solo devuelve base64; ningún número ni fecha en claro.

### Contrato del grupo (paso 15)

```bash
node scripts/contrato-grupo.mjs
```

El script genera una `K_G` de prueba (en la aplicación la genera el
administrador en el paso 13), rellena la plantilla con el grupo 1 «Viajes de
empresa», el administrador y el empleado de prueba y la fecha fija del 22 de
diciembre de 2026, cifra el contrato con `cifrarContrato` y lo abre con
`abrirContrato`. Empieza así:

```
# Contrato de corresponsabilidad del grupo «Viajes de empresa»

**Fecha:** 22 de diciembre de 2026

**Administrador del grupo:** Administrador de prueba (admin@empresa.com)

## Participantes

- Empleado de prueba (empleado@empresa.com)
- Administrador de prueba (admin@empresa.com)
```

Salida real (22/12/2026):

```
AVISO: imprime claves de demostración en hexadecimal. No uses estos valores para nada real.

K_G                 56e0b44114abfbbf7c39dc7972efac1ffd69baf933c3ee810d4b826e367ec4ab
contrato            1860 bytes UTF-8, empieza por «# Contrato de corresponsabilidad del grupo «Viajes de empresa»»
AAD_C               contrato:1
AAD_w               contrato:1:v1
VI_C   (12 bytes)   d34691751f662aff3c1782a4
c_C    (1876 bytes)  ce6bd38b29375241f7f80f9ad9b732f0…3e1b1930fd954b55ffcbec66edf3a22a
VI_w   (12 bytes)   d0e71ecf23eb49d17b18f3f4
w_C,G  (48 bytes)   2902962d0aef008336ed2b3ebc8541e8690baf05c7d889c6840e9aca56c77bfe84036a043b9be4421b0a14de419dc617
h_C    (32 bytes)   b4d3fe9275ffbf03724b368688986d81622e13d3883995b5bc4dc9092406ba07
huella              b4d3 fe92 75ff bf03 724b 3686 8898 6d81 622e 13d3 8839 95b5 bc4d c909 2406 ba07
K_C                 f40835ea3d977e6e7600435d873d63da4d7b4db290d246a8562d6598d0f3e7e3

Abierto: h_C coincide y el texto es el mismo = true
```

- `c_C` mide 1 876 bytes: los 1 860 del contrato más los 16 de la etiqueta
  GCM. `w_C,G` mide 48: los 32 de `K_C` más la etiqueta.
- **`h_C` es siempre el mismo** (`b4d3fe92…`), porque la plantilla, los datos
  y la fecha son fijos; `K_G`, `K_C`, los VI, `c_C` y `w_C,G` cambian en cada
  ejecución. Por eso el contrato que la semilla guarda para «Viajes de
  empresa» en la base de datos de desarrollo tiene la misma huella. También
  muestra la limitación de `h_C` en claro: quien conozca la plantilla y los
  datos (el servidor los conoce) puede recalcularlo.
- `K_C` se imprime abriendo la envoltura como exportable **solo en el
  script**; `abrirContrato` la abre siempre no exportable y solo con
  `decrypt`.

Con otro grupo, con otra versión de `K_G` o con un byte de `c_C` cambiado, no
se abre (el script termina con código 1):

```bash
node scripts/contrato-grupo.mjs --grupo-mal
node scripts/contrato-grupo.mjs --version-mal
node scripts/contrato-grupo.mjs --alterado
```

```
No se abre con el grupo 2: No se ha podido abrir el contrato.
No se abre con la versión 2: No se ha podido abrir el contrato.
No se abre con un byte de c_C cambiado: No se ha podido abrir el contrato.
```

Los dos primeros fallan al abrir `w_C,G` (el AAD no cuadra) y el tercero al
descifrar `c_C` (la etiqueta GCM no cuadra). La aplicación nunca muestra,
guarda ni envía `K_G` ni `K_C`: el script las imprime solo para poder
comparar.

En la base de datos de desarrollo, `GROUP_CONTRACT` solo contiene base64: ni
el nombre del grupo, ni los nombres o correos de los miembros, ni palabras de
la plantilla, tampoco decodificando el base64.

## Qué es provisional y qué falta

| Pieza | Estado | Quién |
|---|---|---|
| `H` = SHA-256 | Provisional. El diseño dice SHA3-256. | Equipo |
| `KDF` = scrypt con `N=2^15, r=8, p=1` | Provisional. El equipo elige la definitiva y mide los parámetros. | Equipo |
| Pimienta | Sin `LOGIN_PEPPER` se usa una pública de desarrollo, con aviso. En producción es obligatoria (16 caracteres o más). | Quien despliegue |
| Uso de `K_D` en el login | Hecho (paso 9): el navegador abre `k_U` y la conserva como `CryptoKey` no exportable. | — |
| Firma de `K_U` | Hecha (paso 11): el servidor certifica `K_U` con ECDSA P-256 y el navegador lo verifica antes de usar la clave de otro usuario. No protege de un servidor comprometido, que tiene `k_S`. | — |
| Integridad de `c_kU` | Pendiente: CBC no detecta cambios. | Más adelante |
| Par de firma del servidor `(K_S, k_S)` | Hecho para certificados (paso 11). Falta usarlo también para firmar el JWT (ES256). | Equipo |
| Cifrado de tarjetas con `K_U` / `k_U` | Hecho (paso 10): `K_t` AES-256 por tarjeta, GCM con datos asociados por valor, `w_U` con RSA-OAEP. | — |
| Firma del token de sesión | Provisional HS256; falta la firma asimétrica del servidor. | Equipo |
| Grupos de usuarios | Hechos (paso 12): nombre y pertenencia en claro, porque el servidor los usa para autorizar. Solo pueden ser miembros usuarios con `K_U` certificada. | — |
| Clave de grupo `K_G` | Hecha (paso 13): AES-256 aleatoria, envuelta con RSA-OAEP y etiqueta `L_v` para la `K_U` certificada de cada miembro; abierta en memoria como `CryptoKey` no exportable. Envuelve las `K_t` de las tarjetas de grupo desde el paso 14 y la `K_C` del contrato desde el paso 15. Falta rotarla al cambiar los miembros (paso 16) y firmar el alta para que un miembro sepa que `K_G` viene de su administrador. | Paso 16 |
| Tarjetas de grupo | Hechas (paso 14): `K_t` envuelta con AES-256-GCM bajo `K_G`, AAD `tarjeta:<id>:v<v>`; escribe solo el creador del grupo. Falta firmarlas (un administrador malicioso puede cifrar datos falsos) y un contador por tarjeta contra la reposición de valores antiguos. | Fase de firmas |
| Contrato del grupo | Hecho (paso 15): `K_C` AES-256 por contrato, `c_C` con AES-256-GCM y AAD `contrato:<G>`, `K_C` envuelta con `K_G` y AAD `contrato:<G>:v<v>`, `h_C = SHA-256(contrato)` comprobado al descargar. Se genera una vez y no se regenera al cambiar los miembros. | Paso 16 |
| Firma del contrato | Pendiente: nadie firma `h_C` todavía. Un administrador malicioso puede escribir lo que quiera y un servidor malicioso puede ocultar el contrato (no cambiarlo). La fase de firmas exigirá la firma de todos los miembros para activar la tarjeta. | Fase de firmas |
| `h_C` en claro | Aceptado: el servidor conoce la plantilla y los datos que la rellenan, así que puede recalcular `h_C`; el contrato no lleva datos secretos. | — |
| Vista en claro | Hecha (paso 14): una tarjeta a la vez, 30 segundos, sin copiar ni guardar nada. Las cadenas de JavaScript no se pueden borrar de la memoria. | — |
| Datos de las tarjetas | Cifrados en el navegador; el servidor solo guarda cifrados y claves envueltas. Compartir y rotar `K_t` quedan para la fase 2. | Fase 2 |

Las pruebas de contrato (`client/src/security/claves-usuario.test.js`,
`client/src/security/tarjetas-cifradas.test.js` y
`server/test/login-key-service.contract.js`) definen lo que cualquier
implementación, provisional o definitiva, tiene que cumplir. Si el equipo
cambia la implementación y esas pruebas siguen pasando, el resto del sistema
no se entera.
