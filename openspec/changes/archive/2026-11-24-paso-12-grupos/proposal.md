# Propuesta: grupos de usuarios (paso 12)

## Why

El [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md)
necesita grupos de usuarios antes de poder repartir una clave de grupo
(paso 13), guardar tarjetas grupales (paso 14) y generar el contrato
(paso 15). Este paso crea el modelo de grupos y su administración **sin
criptografía**. Así, el paso 13 solo tiene que añadir las claves sobre una
estructura ya probada, con las reglas de autorización ya fijadas.

## What Changes

- Tablas nuevas `USER_GROUP` (nombre, administrador creador, versión de
  clave) y `GROUP_MEMBER` (grupo, usuario). El creador es siempre miembro.
- API de administración en `/api/private/admin/groups`, solo para
  administradores y limitada a los grupos que creó cada uno:
  - `POST` crea un grupo eligiendo a los miembros.
  - `GET` lista los grupos que he creado, con sus miembros.
  - `DELETE /:id` borra un grupo propio.
- API de miembro `GET /api/private/groups`: los grupos a los que pertenezco,
  con su nombre, su creador y sus miembros.
- Solo pueden ser miembros los usuarios con clave pública certificada
  (paso 11). Es lo que necesitará el paso 13 para envolverles la clave de
  grupo.
- **BREAKING (API de administración):** `DELETE /api/private/admin/users/:id`
  responde `409` si el usuario pertenece a algún grupo. Hay que sacarlo antes
  (paso 16) o borrar el grupo. Así nunca queda un grupo con claves de un
  usuario que ya no existe.
- Cliente:
  - Sección «Grupos» en el panel de administración: crear, listar con
    miembros y borrar.
  - Panel «Mis grupos» para cualquier usuario.
- Añadir o quitar miembros de un grupo existente **no** entra en este paso:
  exige rotar claves y es el paso 16.

## Capabilities

### New Capabilities

- `grupos-usuarios`: grupos de usuarios creados por un administrador. Cubre
  quién puede crearlos, verlos y borrarlos, qué ve cada miembro y qué
  validaciones se aplican.

### Modified Capabilities

- `administracion-usuarios`: la eliminación de usuarios se niega con `409`
  si el usuario pertenece a algún grupo.

## Impact

- **Servidor:**
  - Migración nueva.
  - `group-repository.js`, `group-service.js`, `group-request.js`,
    `admin-groups-router.js` y `groups-router.js`.
  - Cambios en `user-admin-service.js` (eliminación), `errors.js`,
    `private-router.js`, `app.js`, `index.js` y los tests.
- **Cliente:**
  - `api/groups.js`, `components/GroupAdminPanel.jsx`,
    `components/MyGroups.jsx`.
  - Cambios en `SessionView.jsx` y en los estilos.
- **Documentación:**
  - `README.md`: «Estado actual», «API» y «Planificación».
  - `docs/primera-memoria/implementacion-y-seguridad.md`: sección nueva
    «Grupos de usuarios (paso 12)».
  - `docs/primera-memoria/manual-de-usuario.md`: crear y borrar grupos, «Mis
    grupos» y el usuario que no se puede borrar.
  - Diagrama de secuencia nuevo `docs/diagrama-secuencia-grupos.md`.
  - Código explicado `docs/codigo-explicado/paso-12-grupos.md`.
- **Sin código criptográfico:** el cambio no añade, sustituye ni retira
  criptografía, así que `docs/criptografia-implementada.md` solo necesita una
  línea en «Qué es provisional y qué falta» (los grupos existen; `K_G` llega
  en el paso 13). El diseño explica por qué este paso no cifra nada.
- **Dependencias:** ninguna nueva.

**Security:**
- **Autorización.** Abre rutas nuevas, así que la autorización es lo
  principal.
  - Las de administración exigen rol de administrador **y** ser el creador
    del grupo. Para un grupo ajeno, el servidor responde `404` y no revela si
    existe.
  - La ruta de miembro solo devuelve grupos a los que pertenece quien
    pregunta. El usuario sale del token, nunca de la petición.
- **Exposición de datos.** Un miembro ve el nombre y el email de los demás
  miembros. Es necesario, porque comparten la tarjeta y el contrato, y se
  justifica en el diseño. No se expone `isAdmin` ni ningún material de
  claves.
- **Entrada.** Nombre y lista de miembros validados (tipos, longitudes,
  duplicados, máximo de 50, campos desconocidos) y consultas parametrizadas
  con Knex.
- **Integridad.** Claves foráneas con `RESTRICT` sobre el usuario: la base de
  datos tampoco deja borrar a un miembro.
- **Sin secretos nuevos.** El nombre del grupo se guarda en claro, así que
  el manual advierte de no poner datos sensibles en él.
