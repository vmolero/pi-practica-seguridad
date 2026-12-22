# tarjetas-grupo Specification

## Purpose
Define las tarjetas que pertenecen a un grupo: cómo las cifra el navegador del
administrador con una clave de tarjeta envuelta con la clave de grupo `K_G`,
cómo las guarda el servidor sin poder leerlas, quién puede crearlas,
modificarlas y borrarlas, y cómo las lee cada miembro.

## Requirements
### Requirement: Cifrado de los valores de una tarjeta grupal
Para una tarjeta grupal, el navegador del administrador SHALL generar una
`K_t` aleatoria de 256 bits y cifrar con ella `number`, `expiry` y `cvv`
igual que en el paso 10 (AES-256-GCM, un VI de 12 bytes por valor, AAD
`"<id>:<campo>"`, mismo relleno). `K_t` NO SHALL envolverse con la clave
pública de ningún miembro.

#### Scenario: Envoltura de una tarjeta grupal
- **WHEN** el administrador cifra una tarjeta para un grupo con `keyVersion` 1
- **THEN** obtiene los tres valores cifrados como en el paso 10, una `wrappedKey` de 48 bytes y un `wrappedKeyIv` de 12 bytes, ambos en base64

#### Scenario: Cada miembro abre la misma clave
- **WHEN** dos miembros del grupo abren la `w_t,G` de una tarjeta con su `K_G`
- **THEN** ambos descifran los mismos `number`, `expiry` y `cvv`

### Requirement: Envoltura de la clave de tarjeta con la clave de grupo
El navegador SHALL envolver `K_t` como
`w_t,G = AES-256-GCM(K_G, VI_w, K_t, AAD = "tarjeta:<id>:v<v>")`, con un
`VI_w` aleatorio de 12 bytes, etiqueta de 128 bits y `<v>` la `keyVersion`
del grupo, en 48 bytes. Los bytes de `K_t` en claro SHALL sobrescribirse al
terminar, también si algo falla.

#### Scenario: Envoltura movida a otra tarjeta
- **WHEN** se intenta abrir la `w_t,G` de una tarjeta indicando el id de otra tarjeta
- **THEN** la apertura falla y la tarjeta se trata como dañada

#### Scenario: Envoltura de otra versión
- **WHEN** se intenta abrir una `w_t,G` indicando una `keyVersion` distinta de la usada al envolver
- **THEN** la apertura falla y la tarjeta se trata como dañada

#### Scenario: Clave de otro grupo
- **WHEN** se intenta abrir una `w_t,G` con la `K_G` de otro grupo
- **THEN** la apertura falla y la tarjeta se trata como dañada

### Requirement: Tabla de tarjetas grupales
Los valores cifrados de una tarjeta grupal SHALL guardarse en `CARD` como los
de una tarjeta personal. Una tabla `GROUP_CARD` SHALL guardar `cardId` (clave
primaria, referencia a `CARD` con borrado en cascada), `groupId` (referencia
a `USER_GROUP` con borrado en cascada), `wrappedKey`, `wrappedKeyIv`,
`keyVersion` y `createdAt`, todos `NOT NULL`.

#### Scenario: Migración sin pérdida de datos
- **WHEN** se aplica la migración sobre una base de datos con usuarios, tarjetas personales y grupos
- **THEN** se crea `GROUP_CARD` vacía y todo lo anterior sigue igual, y el rollback la elimina

### Requirement: Tarjeta personal o grupal
Una tarjeta SHALL ser personal (fila en `USER_CARD`) o grupal (fila en
`GROUP_CARD`), nunca las dos cosas. Borrar un grupo SHALL borrar en la misma
transacción las filas de `CARD` de sus tarjetas.

#### Scenario: Borrar un grupo con tarjetas
- **WHEN** el administrador creador borra un grupo que tiene dos tarjetas
- **THEN** desaparecen el grupo, sus filas de `GROUP_CARD` y las dos filas de `CARD`

### Requirement: Alta de tarjetas grupales
El sistema SHALL exponer `POST /api/private/admin/groups/:groupId/cards`,
solo para administradores, con el cuerpo `{ "id", "number", "expiry",
"cvv", "wrappedKey", "wrappedKeyIv", "keyVersion" }`. Si quien lo pide es el
creador del grupo, SHALL crear la tarjeta y su fila de `GROUP_CARD` en una
transacción y responder `201` con la tarjeta en la forma de `groupCards`. Si
el id ya existe, SHALL responder `409` con `{ "error": "La tarjeta ya existe" }`.

#### Scenario: Crear una tarjeta en un grupo propio
- **WHEN** el administrador creador envía una tarjeta grupal válida con la `keyVersion` actual
- **THEN** el servidor responde `201` y la tarjeta aparece en `groupCards` de todos los miembros del grupo

#### Scenario: Grupo de otro administrador o inexistente
- **WHEN** un administrador envía el alta a un grupo que no ha creado, aunque sea miembro, o a un `:groupId` que no existe o no es un entero positivo
- **THEN** el servidor responde `404` con `{ "error": "Grupo no encontrado" }` y no crea nada

#### Scenario: Empleado intenta crear una tarjeta grupal
- **WHEN** un empleado miembro del grupo envía el alta
- **THEN** el servidor responde `403` y no crea nada

#### Scenario: Sin sesión
- **WHEN** se envía el alta sin token o con un token no válido
- **THEN** el servidor responde `401` y no crea nada

### Requirement: Versión de la clave de grupo en el alta
El servidor SHALL responder `409` con `{ "error": "La clave del grupo ha cambiado" }`
sin crear nada si la `keyVersion` del alta no es la versión actual del grupo.
La comprobación SHALL hacerse en la misma transacción que el alta.

#### Scenario: Versión de clave desactualizada
- **WHEN** el alta trae `keyVersion` 2 y la versión actual del grupo es 1
- **THEN** el servidor responde `409` con `{ "error": "La clave del grupo ha cambiado" }` y no crea nada

### Requirement: Validación del alta de tarjetas grupales
El servidor SHALL rechazar con `400` y `{ "error": "Datos de tarjeta no
válidos" }`, sin guardar nada, un alta con campos desconocidos, JSON
ilegible, un `id` que no sea UUID v4, un valor cifrado que no cumpla la forma
del paso 10, una `wrappedKey` que no mida 48 bytes, un `wrappedKeyIv` que no
mida 12 bytes o una `keyVersion` que no sea un entero positivo.

#### Scenario: Envoltura de tamaño incorrecto
- **WHEN** la `wrappedKey` mide 256 bytes (como una envoltura RSA del paso 10)
- **THEN** el servidor responde `400` con `{ "error": "Datos de tarjeta no válidos" }`

#### Scenario: Versión no válida
- **WHEN** `keyVersion` es `0`, `-1`, `1.5` o `"1"`
- **THEN** el servidor responde `400`

#### Scenario: JSON ilegible
- **WHEN** el cuerpo no es JSON válido
- **THEN** el servidor responde `400` con `{ "error": "Datos de tarjeta no válidos" }`

### Requirement: Validación de la modificación de tarjetas grupales
Una modificación de una tarjeta grupal SHALL aceptar solo uno o más de
`number`, `expiry` y `cvv`, con la forma del paso 10, y rechazar cualquier
otro campo con `400`.

#### Scenario: Campos desconocidos
- **WHEN** el alta incluye `groupId`, `userId` o `isOwner`, o la modificación incluye `wrappedKey` o `keyVersion`
- **THEN** el servidor responde `400` y no cambia nada

### Requirement: Modificación y borrado de tarjetas grupales
El sistema SHALL exponer `PATCH` y `DELETE
/api/private/admin/groups/:groupId/cards/:cardId`, solo para el
administrador creador del grupo. `PATCH` SHALL sustituir solo los valores
cifrados enviados, conservar la envoltura, actualizar `updatedAt` y responder
`200` con la tarjeta; `DELETE` SHALL borrarla y responder `204`. Una tarjeta
que no pertenece a ese grupo, un grupo ajeno o inexistente, o un id que no
sea UUID SHALL responder `404` sin cambiar nada.

#### Scenario: Editar la caducidad de una tarjeta grupal
- **WHEN** el administrador creador envía `PATCH` solo con `expiry`
- **THEN** el servidor responde `200`, cambia `expiry` y `updatedAt`, y `number`, `cvv`, la envoltura y `createdAt` no cambian

#### Scenario: Borrar una tarjeta grupal
- **WHEN** el administrador creador envía `DELETE` sobre una tarjeta de su grupo
- **THEN** el servidor responde `204` y la tarjeta desaparece de `groupCards` de todos los miembros

#### Scenario: Tarjeta de otro grupo
- **WHEN** el administrador creador del grupo A envía `PATCH` o `DELETE` con el id de una tarjeta del grupo B en la ruta del grupo A
- **THEN** el servidor responde `404` con `{ "error": "Tarjeta no encontrada" }` y la tarjeta no cambia

#### Scenario: Tarjeta personal por la ruta de grupo
- **WHEN** el administrador creador envía `PATCH` o `DELETE` en la ruta de su grupo con el id de una tarjeta personal, suya o ajena
- **THEN** el servidor responde `404` y la tarjeta no cambia

### Requirement: Lectura de las tarjetas grupales
`GET /api/private/cards` SHALL añadir a su respuesta `groupCards`: las
tarjetas de los grupos de los que el usuario es miembro, ordenadas por fecha
de alta. La lista `cards` SHALL seguir conteniendo solo las tarjetas
personales. La respuesta NO SHALL incluir tarjetas de grupos ajenos ni las
envolturas `w_G,U`.

#### Scenario: Miembro ve la tarjeta de su grupo
- **WHEN** un empleado miembro de un grupo con una tarjeta pide `GET /api/private/cards`
- **THEN** recibe esa tarjeta en `groupCards` con `canManage` igual a `false`, y sus tarjetas personales en `cards`

#### Scenario: Grupo ajeno
- **WHEN** un usuario que no es miembro de un grupo con tarjetas pide `GET /api/private/cards`
- **THEN** ninguna de esas tarjetas aparece en su respuesta

#### Scenario: Usuario sin grupos
- **WHEN** un usuario que no pertenece a ningún grupo pide `GET /api/private/cards`
- **THEN** recibe `groupCards` como lista vacía

### Requirement: Forma de las tarjetas grupales
Cada tarjeta de `groupCards` SHALL tener exactamente `id`, `number`,
`expiry`, `cvv`, `wrappedKey`, `wrappedKeyIv`, `keyVersion`,
`group: { id, name }`, `canManage` y `createdAt`, donde `canManage` es
`true` solo si el usuario es administrador y creador del grupo.

#### Scenario: El creador puede gestionarla
- **WHEN** el administrador creador del grupo pide `GET /api/private/cards`
- **THEN** recibe la tarjeta en `groupCards` con `canManage` igual a `true`

### Requirement: Las rutas personales no escriben tarjetas grupales
El servidor SHALL responder `403` con `{ "error": "Acceso denegado" }`, sin
cambiar nada, a `PATCH` y `DELETE /api/private/cards/:id` sobre una tarjeta
grupal de un grupo del que el usuario es miembro, también si el usuario es
el administrador creador. Si el usuario no es miembro del grupo, SHALL
responder `404` con `{ "error": "Tarjeta no encontrada" }`, igual que para
una tarjeta inexistente.

#### Scenario: Miembro intenta editar una tarjeta grupal
- **WHEN** un empleado miembro envía `PATCH /api/private/cards/:id` con el id de una tarjeta de su grupo
- **THEN** el servidor responde `403` con `{ "error": "Acceso denegado" }` y la tarjeta no cambia

#### Scenario: Miembro intenta borrar una tarjeta grupal
- **WHEN** un empleado miembro envía `DELETE /api/private/cards/:id` con el id de una tarjeta de su grupo
- **THEN** el servidor responde `403` y la tarjeta sigue existiendo

#### Scenario: No miembro
- **WHEN** un usuario que no es miembro envía `PATCH` o `DELETE /api/private/cards/:id` con el id de una tarjeta grupal
- **THEN** el servidor responde `404` con `{ "error": "Tarjeta no encontrada" }`

### Requirement: El servidor no puede leer las tarjetas grupales
El servidor NO SHALL recibir, guardar ni registrar `K_G`, `K_t` ni ningún
valor de una tarjeta grupal en claro. Las respuestas de error NO SHALL
incluir el contenido de la petición.

#### Scenario: Contenido de la base de datos
- **WHEN** el administrador ha creado una tarjeta grupal con el número `4111111111111111`
- **THEN** ni `CARD` ni `GROUP_CARD` contienen ese número, su CVV ni su caducidad en claro, ni ninguna clave de 32 bytes sin envolver

