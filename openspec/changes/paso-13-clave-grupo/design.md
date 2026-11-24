# Diseño: clave de grupo `K_G` (paso 13)

## Context

Ver `proposal.md`. Lo que ya existe:

- **Paso 7:** cada usuario tiene un par RSA-OAEP de 2048 bits (SHA-256).
  `K_U` está en `USER.publicKey` (SPKI) y `k_U` cifrada con `K_D`.
- **Paso 9:** en el login, el navegador abre `k_U` y la guarda en memoria
  como `CryptoKey` no exportable con uso `decrypt` (`api/session.js`).
- **Paso 10:** cada tarjeta tiene una `K_t` AES-256 envuelta con
  `RSA-OAEP(K_U, K_t)`, **sin etiqueta OAEP**
  (`client/src/security/tarjetas-cifradas.js`).
- **Paso 11:** el servidor certifica `K_U` con `σ_U` (ECDSA P-256).
  `verificarClavePublica(K_S, …)` devuelve `K_U` como `CryptoKey` de cifrado
  solo si `σ_U` verifica y la clave tiene al menos 2048 bits. La ruta
  `GET /api/private/admin/public-keys?ids=` devuelve hasta 50 claves
  certificadas y omite a los usuarios sin certificado.
- **Paso 12:** existen las tablas `USER_GROUP` (con `keyVersion = 1`) y
  `GROUP_MEMBER`. El alta recibe `{ name, memberIds }`, y el creador se añade
  siempre.

Como en los pasos 10 y 11, Claude implementa también la parte criptográfica y
la revisa en una revisión criptográfica documentada antes de archivar.

## Goals / Non-Goals

**Goals:**

- Que cada grupo tenga una `K_G` que solo conocen sus miembros.
- Que el servidor guarde y reparta `K_G` sin poder leerla.
- Que `K_G` solo se envuelva para claves públicas certificadas.
- Que cada miembro tenga su `K_G` abierta en memoria durante la sesión, lista
  para los pasos 14 y 15.

**Non-Goals:**

- Usar `K_G` para cifrar algo: las tarjetas grupales son el paso 14 y el
  contrato el paso 15.
- Rotar `K_G`, añadir o quitar miembros: paso 16. Aquí `keyVersion` siempre
  vale 1.
- Proteger la integridad frente a un servidor o un administrador maliciosos:
  es la fase de firmas.

## Decisions

### D1. Algoritmos

| Pieza | Elección | Alternativas descartadas |
|---|---|---|
| `K_G` | AES-256, 32 bytes de `crypto.getRandomValues` | AES-128: suficiente hoy, pero `K_G` protege varias claves durante toda la vida del grupo; 256 bits dan margen (también frente a Grover) y es lo mismo que `K_t` del paso 10. Derivarla de una contraseña: añadiría un secreto que repartir y la haría adivinable. |
| Envoltura `w_G,U` | RSA-OAEP con SHA-256 y la `K_U` de 2048 bits o más del miembro | RSA PKCS#1 v1.5: vulnerable a ataques de oráculo de relleno (Bleichenbacher). ECDH/ECIES o un KEM híbrido: más modernos, pero exigirían un segundo par de claves por usuario y su certificación; el par RSA de los pasos 7 y 11 ya existe y está certificado. |
| Etiqueta OAEP | `"pi-tarjetas/clave-grupo/v1:v<keyVersion>"` | Sin etiqueta: una `w_G,U` se podría hacer pasar por la `w_U` de una tarjeta del paso 10, o al revés, porque las dos son RSA-OAEP con la misma `K_U`. Incluir el id del grupo: no se conoce hasta que el servidor inserta la fila (ver D3). |
| `K_G` en memoria | `CryptoKey` AES-GCM no exportable, usos `wrapKey` y `unwrapKey` | Usos `encrypt` y `decrypt`: permitirían cifrar datos directamente con `K_G`. `K_G` solo debe envolver claves (`K_t` en el paso 14, `K_C` en el paso 15), así que se le da el mínimo privilegio. Guardarla exportable o en `sessionStorage`: la expondría a un XSS o a quien lea el disco. |

**Por qué una clave de grupo y no envolver cada `K_t` para cada miembro.**
Es la decisión D1 del roadmap. Con `K_G`, añadir un miembro cuesta una
envoltura y cada tarjeta se cifra una sola vez. Sin ella, cada tarjeta nueva
exigiría pedir y verificar las claves de todos los miembros.

**Por qué la etiqueta OAEP.** RSA-OAEP admite un *label* que entra en el
relleno: si la etiqueta al abrir no coincide con la usada al envolver, el
descifrado falla. La etiqueta separa los usos de `K_U`. Una envoltura de
`K_G` no se abre como si fuera la clave de una tarjeta, y viceversa. Además
fija la versión: una envoltura de la versión 1 no se abre como si fuera de la
versión 2, lo que el paso 16 necesitará al rotar.

### D2. Generar y envolver en el navegador del administrador

`client/src/security/claves-grupo.js`:

- `etiquetaClaveGrupo(keyVersion)`: los bytes UTF-8 de
  `"pi-tarjetas/clave-grupo/v1:v" + keyVersion`.
- `generarClaveGrupo(miembros, keyVersion = 1)`, con
  `miembros = [{ id, K_U }]` y cada `K_U` ya verificada:
  1. genera 32 bytes aleatorios;
  2. los envuelve para cada miembro con `RSA-OAEP(K_U, ·)` y la etiqueta;
  3. borra los bytes (`fill(0)`), también si falla;
  4. devuelve `[{ id, wrappedKey }]` en base64.
- `abrirClaveGrupo(k_U, { wrappedKey, keyVersion })`: descifra con la
  etiqueta, comprueba que salen 32 bytes, importa una `CryptoKey` AES-GCM no
  exportable con usos `wrapKey` y `unwrapKey` y borra los bytes. Ante
  cualquier fallo lanza `ClaveGrupoError`, sin distinguir la causa.

`GroupAdminPanel.jsx`:

1. Pide `getCertifiedPublicKeys([yo, …marcados])`. El panel ya tiene la lista
   de usuarios y encuentra su propio id por el email.
2. Verifica cada certificado con `verificarClavePublica(K_S, …)`. Si falta
   algún miembro en la respuesta (no tiene certificado) o alguno no verifica,
   no envía nada y muestra «La clave de <nombre> no está certificada por el
   servidor». Ahora el cliente sí puede decir cuál, a diferencia del paso 12.
3. Llama a `generarClaveGrupo` y envía `{ name, members }`.

El administrador también verifica su propio certificado, aunque podría usar
la `K_U` de su sesión: así el camino es el mismo para todos y no hay un caso
especial que probar.

### D3. API y validación del alta

`POST /api/private/admin/groups` con
`{ "name", "members": [{ "id", "wrappedKey" }] }`:

| Regla | Si no se cumple |
|---|---|
| Solo `name` y `members`; en cada miembro, solo `id` y `wrappedKey` | `400 «Datos de grupo no válidos»` |
| `name`: 1 a 100 caracteres sin los espacios de los extremos | Igual |
| `members`: de 2 a 50 elementos, ids enteros positivos distintos | Igual |
| El creador está entre los miembros | Igual |
| `wrappedKey`: base64 estricto (longitud múltiplo de 4, alfabeto estándar) de 256 a 512 bytes | Igual |
| Cada miembro existe y tiene clave pública y certificado | `400 «Algún miembro no existe o no tiene clave certificada»` |
| Cada `wrappedKey` mide exactamente lo que el módulo RSA de ese miembro (256 bytes con 2048 bits) | `400 «Alguna clave de grupo envuelta no es válida»` |

- **Forma** en `group-request.js`. **Existencia, certificado y tamaño** en el
  repositorio, dentro de la transacción del alta, que lee `USER.publicKey` y
  calcula el módulo con `node:crypto` (`createPublicKey`).
- **El servidor no puede comprobar más.** No sabe si `wrappedKey` contiene de
  verdad `K_G` (ver «Lo que no protege»).
- **Por qué no se liga la envoltura al id del grupo.** El id lo asigna la
  base de datos al insertar, después de que el navegador haya envuelto
  `K_G`. Para ligarlo haría falta un id generado en el cliente (UUID) o un
  alta en dos peticiones, y ninguna de las dos cosas compensa: si el
  servidor cambiara la envoltura de un grupo por la de otro del mismo
  usuario, solo conseguiría reetiquetar datos que ese usuario ya puede leer,
  algo que el roadmap ya reconoce que no se protege sin firmas.

### D4. Almacenamiento

Migración nueva sobre `GROUP_MEMBER`:

- `wrappedGroupKey` (texto, `NOT NULL`): `w_G,U` en base64.
- `keyVersion` (entero, `NOT NULL`): la versión con la que se envolvió. Hoy
  coincide siempre con `USER_GROUP.keyVersion`. En el paso 16 permitirá
  comprobar que todos los miembros tienen la versión actual.

SQLite no deja añadir columnas `NOT NULL` sin valor por defecto. Como la
tabla tiene que estar vacía, la migración la vuelve a crear con las columnas
nuevas, manteniendo las claves foráneas, la clave primaria y el índice.

**Si quedan grupos del paso 12** (sin `K_G`), la migración falla con un
mensaje que pide borrarlos antes desde el panel. No los borra ella misma:
borrar datos en una migración, sin avisar, es peor que pedir un paso manual.
`down` vuelve a crear la tabla del paso 12 y descarta las envolturas.

### D5. Reparto al miembro

`GET /api/private/groups` añade a cada grupo `keyVersion` y `wrappedKey`, la
envoltura **del usuario que pregunta**, leída de su fila de `GROUP_MEMBER`.
Las envolturas de los demás miembros no salen del servidor.

`GET /api/private/admin/groups` no cambia: el administrador recibe su propia
envoltura por la ruta de miembro, como cualquier otro.

### D6. Apertura y vida de `K_G` en la sesión

- `api/session.js` añade un `Map` `groupId → K_G` con `setGroupKey`,
  `getGroupKey` y `clearGroupKeys`. `clearSession()` lo vacía. Las claves
  nunca se guardan en `localStorage`, `sessionStorage`, cookies ni la URL.
- `MyGroups.jsx`, al cargar (justo después del login, porque es parte de la
  vista de sesión), abre la `K_G` de cada grupo con la `k_U` de la sesión y
  la guarda (`api/group-keys.js`). Solo la guarda si la `k_U` de la sesión
  sigue siendo la misma al terminar: si la sesión se cierra mientras se abre,
  no queda ninguna `K_G` (hallazgo H1 de la revisión criptográfica). Por cada grupo muestra «Clave del grupo abierta» o «No se ha
  podido abrir la clave de este grupo». Un fallo no cierra la sesión ni
  afecta a los demás grupos.
- Si la sesión no tiene `k_U` (usuarios antiguos sin claves), muestra los
  grupos sin intentar abrir nada.

### D7. Script de ejemplo

`scripts/clave-grupo.mjs`:

- `envolver <nombre del grupo> <email>…` lee las claves y certificados de la
  base de datos de desarrollo, verifica cada `σ_U` con `K_S`, genera una
  `K_G`, imprime su valor en hexadecimal **(solo para el ejemplo)**, las
  envolturas y el cuerpo del alta. El primer email es el del administrador.
- `abrir <email> <contraseña> <id del grupo>` abre `k_U` con la contraseña y
  después la envoltura de ese usuario en ese grupo, leída de la base de
  datos, e imprime la misma `K_G`.
- `--etiqueta-mal` abre con la etiqueta de otra versión, para mostrar que
  falla.

Lo usa el ejemplo de `docs/criptografia-implementada.md`. El script, como la
semilla, solo es para desarrollo.

## Consideraciones de seguridad

- **Amenazas que mitiga:**
  - Lectura de la base de datos o servidor curioso: ve envolturas RSA-OAEP,
    nunca `K_G`.
  - Sustitución de `K_U` en la base de datos: el administrador verifica
    `σ_U`.
  - Confusión entre envolturas de grupo y de tarjeta: la etiqueta OAEP.
  - Envoltura de otra versión: la etiqueta incluye `v`.
- **Gestión de secretos:** `K_G` en claro solo en memoria. Los bytes se
  sobrescriben al terminar y la clave abierta es una `CryptoKey` no
  exportable. Nada de `K_G` en logs ni en mensajes de error. El script
  imprime `K_G` solo porque es una herramienta de demostración con datos de
  prueba, y lo avisa.
- **Autorización y aislamiento:** igual que en el paso 12. Cada usuario
  recibe solo su envoltura y solo de sus grupos.
- **Validación de entradas:** lista blanca de campos, tipos, rangos, base64
  estricto y tamaño exacto según la clave del miembro, todo en una
  transacción.
- **Logs:** el servidor no registra los cuerpos de las peticiones.
- **Lo que no protege:**
  - Un administrador malicioso puede enviar a un miembro una envoltura
    inservible: el miembro lo detecta al abrirla, pero no puede probar quién
    fue.
  - Un servidor malicioso puede devolver la envoltura de otro grupo del mismo
    usuario (D3) o dejar de entregar una.
  - Quien controle el código que sirve el servidor al navegador controla
    también `K_S` y la generación de `K_G` (mismo límite que el paso 11).
  - Un miembro conoce `K_G` y la podría filtrar. Sacarlo de verdad exige
    rotarla: paso 16.

## Risks / Trade-offs

- **[Cambio incompatible en el alta]** → Ningún cliente externo usa la API.
  El panel y los tests se cambian en el mismo paso.
- **[Grupos del paso 12 sin clave]** → La migración se niega y explica qué
  hacer. En la base de datos de desarrollo no queda ninguno.
- **[50 miembros = 50 cifrados RSA en el navegador]** → El cifrado RSA con la
  clave pública es rápido (milisegundos). El límite de 50 coincide con el de
  la ruta de claves públicas.
- **[Abrir muchas `K_G` en el login]** → Un descifrado RSA privado por grupo.
  Con decenas de grupos sigue siendo cuestión de milisegundos.

## Migration Plan

1. Borrar los grupos del paso 12, si los hay, desde el panel.
2. `npm run db:migrate --workspace=server`.
3. Crear los grupos de nuevo desde el panel, que ya genera `K_G`.

Rollback: `npm run db:rollback --workspace=server` descarta las envolturas.
Los grupos siguen existiendo sin clave, como en el paso 12.

## Open Questions

- Ninguna que bloquee. La revisión criptográfica (tarea 7.6) puede proponer
  cambios antes de archivar.
