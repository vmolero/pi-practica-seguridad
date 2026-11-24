# Propuesta: clave de grupo `K_G` (paso 13)

## Why

El [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md)
reparte los datos de un grupo con una **clave de grupo** `K_G` (decisión D1):
las tarjetas grupales (paso 14) y el contrato (paso 15) se envuelven con
`K_G`, y `K_G` se envuelve una vez para cada miembro con su clave pública. El
paso 12 dejó los grupos creados sin criptografía. Este paso añade `K_G` para
que, a partir de aquí, el servidor guarde y reparta la clave de cada grupo
**sin poder leerla**.

## What Changes

- **Alta de grupo con clave.** Al crear un grupo, el navegador del
  administrador:
  1. pide las claves públicas certificadas de todos los miembros, él
     incluido (`GET /api/private/admin/public-keys`, paso 11);
  2. verifica cada certificado `σ_U` con `K_S` y rechaza el alta si alguno no
     verifica;
  3. genera `K_G`, una clave AES-256 aleatoria;
  4. la envuelve para cada miembro, `w_G,U = RSA-OAEP(K_U, K_G)`, con una
     etiqueta OAEP que fija el propósito y la versión de la clave;
  5. borra `K_G` de la memoria y envía solo las envolturas.
- **BREAKING (API):** el cuerpo de `POST /api/private/admin/groups` pasa de
  `{ name, memberIds }` a `{ name, members: [{ id, wrappedKey }] }`, con el
  creador incluido. El servidor comprueba que hay exactamente una envoltura
  por miembro y que cada una mide lo mismo que el módulo RSA de ese miembro.
  Lo guarda todo en una transacción.
- **`GROUP_MEMBER` guarda `wrappedGroupKey` y `keyVersion`** de cada miembro.
  La migración se niega a aplicarse si quedan grupos del paso 12 sin clave.
- **`GET /api/private/groups` devuelve a cada miembro su propia envoltura**
  (`wrappedKey`) y la versión (`keyVersion`), nunca las de los demás.
- **Apertura en el navegador.** Tras iniciar sesión, el panel «Mis grupos»
  abre cada `K_G` con `k_U` y la guarda **solo en memoria**, como
  `CryptoKey` no exportable, igual que `k_U`. Se borra al cerrar sesión. Si
  una clave no se abre, el grupo lo indica y la sesión sigue.
- Script `scripts/clave-grupo.mjs` para reproducir el ejemplo con valores
  reales de `docs/criptografia-implementada.md`.

## Capabilities

### New Capabilities

- `clave-grupo`: generación, envoltura, almacenamiento, reparto y apertura de
  la clave de grupo `K_G`.

### Modified Capabilities

- `grupos-usuarios`: el alta recibe las envolturas de `K_G` en lugar de una
  lista de ids, el miembro recibe su envoltura, y los paneles del cliente
  generan y abren `K_G`.

## Impact

- **Servidor:**
  - Migración nueva.
  - Cambios en `group-request.js`, `group-repository.js`,
    `group-service.js`, `domain/group.js`, `errors.js` y
    `admin-groups-router.js`.
  - Tests.
- **Cliente:**
  - Módulo nuevo `client/src/security/claves-grupo.js`.
  - Cambios en `api/session.js` (claves de grupo en memoria),
    `GroupAdminPanel.jsx` y `MyGroups.jsx`.
  - Tests.
- **Scripts:** `scripts/clave-grupo.mjs`.
- **Documentación:**
  - `README.md`: «Estado actual», «API» (nuevo cuerpo del alta y
    `wrappedKey` en «Mis grupos») y «Planificación».
  - `docs/primera-memoria/implementacion-y-seguridad.md`: sección nueva
    «Clave de grupo (paso 13)», con la justificación de los algoritmos, y
    actualización de «Grupos de usuarios (paso 12)».
  - `docs/primera-memoria/manual-de-usuario.md`: el alta verifica las claves
    de los miembros y los mensajes nuevos.
  - **Código criptográfico nuevo:** hay que actualizar
    `docs/criptografia-implementada.md` («Dónde está el código», operación
    paso a paso, ejemplo con valores reales y «Qué es provisional»).
  - `docs/glosario-simbolos-diagramas.md`: `K_G`, `w_G,U`, `v` y la etiqueta.
  - Diagrama nuevo `docs/diagrama-secuencia-clave-grupo.md`.
  - Código explicado `docs/codigo-explicado/paso-13-clave-grupo.md`.
  - Revisión criptográfica `docs/revisiones/paso-13-revision-criptografica.md`.
- **Dependencias:** ninguna nueva (Web Crypto y `node:crypto`).

**Security:**
- **Conocimiento cero.** El servidor recibe y guarda solo envolturas
  RSA-OAEP. `K_G` existe en claro únicamente en la memoria del navegador del
  administrador mientras crea el grupo, y en la de cada miembro como
  `CryptoKey` no exportable.
- **Sustitución de claves públicas.** El administrador solo envuelve `K_G`
  para claves cuyo certificado `σ_U` verifica con `K_S` (paso 11), así que el
  servidor no puede meter su propia clave sin que se note.
- **Exposición de datos.** Cada miembro recibe solo su envoltura. Las de los
  demás no salen del servidor, aunque tampoco le servirían sin su `k_U`.
- **Entrada.** Forma, tamaños, base64 estricto, un miembro por envoltura y
  creador incluido; todo validado en el servidor, que responde `400` sin
  guardar nada.
- **Lo que no protege.** Un administrador malicioso puede enviar a un miembro
  una envoltura inservible (el servidor no puede comprobar el contenido), y
  un servidor malicioso puede intercambiar envolturas entre grupos del mismo
  usuario. Ambas cosas se detectan al abrir o al descifrar y se documentan.
- **Autorización.** Sin cambios respecto al paso 12.
