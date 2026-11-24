# Diseño: grupos de usuarios (paso 12)

## Context

Ver `proposal.md`. El servidor tiene arquitectura por capas:

- **Dominio:** `src/domain`.
- **Aplicación:** servicios en `src/application`.
- **Infraestructura:** repositorios Knex, routers Express y la capa de
  seguridad en `src/infrastructure`.

La sección privada (`/api/private`) autentica con el JWT; `/admin` añade
`requireAdmin`, que vuelve a leer el rol de la base de datos en cada
petición. SQLite tiene las claves foráneas activas (`PRAGMA foreign_keys = ON`
en `knexfile.cjs`).

Desde el paso 11, cada usuario tiene una clave pública `K_U` certificada por
el servidor (`σ_U`). El paso 13 envolverá la clave de grupo `K_G` con la
`K_U` de cada miembro, después de verificar `σ_U`.

## Goals / Non-Goals

**Goals:**

- Un modelo de datos que el paso 13 solo tenga que ampliar con una columna
  (`GROUP_MEMBER.wrappedGroupKey`), sin rehacer tablas.
- Reglas de autorización de grupos fijadas y probadas antes de que haya datos
  cifrados que proteger.
- Un usuario no puede desaparecer mientras pertenezca a un grupo.

**Non-Goals:**

- Criptografía (`K_G`, envolturas): paso 13.
- Tarjetas grupales: paso 14. Contrato: paso 15.
- Añadir o quitar miembros de un grupo existente: paso 16, porque exige
  rotar `K_G`.
- Renombrar grupos.
- Que un administrador gestione grupos de otro administrador.

## Decisions

### D1. Tablas `USER_GROUP` y `GROUP_MEMBER`

```
USER_GROUP   (id PK autoincremental, name, createdBy → USER.id RESTRICT, keyVersion = 1, createdAt)
GROUP_MEMBER (groupId → USER_GROUP.id CASCADE, userId → USER.id RESTRICT, createdAt, PK (groupId, userId), índice userId)
```

- **`USER_GROUP` y no `GROUP`.** El roadmap la llamaba `GROUP`, pero `GROUP`
  es palabra reservada de SQL: cualquier consulta escrita a mano tendría que
  entrecomillarla, y olvidarlo da errores de sintaxis confusos.
  `USER_GROUP` sigue el estilo de `USER_CARD`.
- **`keyVersion`** (entero, empieza en 1) se crea ya. El paso 13 guardará la
  versión de `K_G` en cada envoltura, y el paso 16 la subirá al rotar.
  Crearla ahora evita una migración que solo añadiría esa columna.
- **`RESTRICT` sobre el usuario** (`createdBy` y `GROUP_MEMBER.userId`):
  aunque el servicio ya lo comprueba (D5), la base de datos tampoco deja
  borrar a un miembro. Es defensa en profundidad: un error en el servicio no
  puede dejar envolturas de `K_G` de un usuario inexistente.
- **`CASCADE` desde el grupo:** borrar un grupo borra sus filas de
  `GROUP_MEMBER`, y en el paso 14 sus tarjetas.
- El **creador es una fila más de `GROUP_MEMBER`**, porque en el paso 13
  también necesita su envoltura `w_G,A` para leer las tarjetas. No se marca
  aparte: `createdBy` ya lo identifica.

Alternativa descartada: guardar los miembros como un array JSON en
`USER_GROUP`. No permite claves foráneas, ni buscar «grupos de un usuario»
con un índice, ni guardar una envoltura por miembro en el paso 13.

### D2. Autorización: administrador creador para gestionar, miembro para ver

| Ruta | Quién | Si no |
|---|---|---|
| `POST /api/private/admin/groups` | Administrador | `403` (`requireAdmin`) |
| `GET /api/private/admin/groups` | Administrador; solo ve los grupos con `createdBy` = él | `403` |
| `DELETE /api/private/admin/groups/:id` | Administrador **y** creador del grupo | `403` si no es administrador; `404` si el grupo no existe **o es de otro** |
| `GET /api/private/groups` | Cualquier usuario autenticado; solo sus grupos | `401` sin sesión |

- **`404` y no `403` para un grupo ajeno.** Así un administrador no puede
  averiguar qué ids de grupo existen. Es la misma regla que las tarjetas
  (`CardNotFoundError`).
- El usuario siempre sale de `request.user`, que viene del token. Ningún
  cuerpo ni consulta puede indicar «en nombre de quién».
- Si el creador deja de ser administrador, deja de gestionar su grupo, pero
  sigue viéndolo como miembro. Otro administrador tampoco puede borrarlo
  (decisión D2 del roadmap). Es una limitación aceptada: se documenta y se
  resolverá si hace falta con una transferencia de grupo en una fase
  posterior.

### D3. Validación de la petición de alta

`POST /api/private/admin/groups` con `{ "name": "...", "memberIds": [..] }`:

- **Solo esos dos campos**; cualquier otro da `400`.
- **`name`:** texto, sin espacios en los extremos, de 1 a 100 caracteres (el
  mismo criterio que el nombre de usuario).
- **`memberIds`:** array de 1 a 49 enteros positivos distintos. Son los
  **otros** miembros: el servidor añade siempre al creador. Si el creador
  viene también en la lista, se ignora, no se duplica.
  - El total, creador incluido, es como mucho 50: el mismo límite que la
    ruta de claves públicas que usará el paso 13 para pedir todas las claves
    del grupo de una vez.
  - Pedir al menos otro miembro evita grupos de uno solo, que no tienen
    sentido para compartir.
- **Cada miembro tiene que existir y tener clave pública y certificado**
  (paso 11). Si alguno no cumple, `400` con
  `{ "error": "Algún miembro no existe o no tiene clave certificada" }`, sin
  decir cuál. No hay fuga: el administrador ya ve la lista de usuarios.
- Errores de forma: `400` con `{ "error": "Datos de grupo no válidos" }`. JSON
  ilegible: `400` con el mismo mensaje (ya autenticado y autorizado, como en
  usuarios).

El alta (insertar el grupo y sus miembros) va en **una transacción**. La
comprobación de los miembros se hace dentro, con la misma transacción, para
que nadie pueda borrar un usuario entre la comprobación y la inserción. Con
`RESTRICT` y la transacción, ese caso acaba como error de clave foránea y se
deshace todo.

### D4. Lo que ve cada uno

- **El administrador** (`GET /admin/groups`):
  `{ groups: [{ id, name, keyVersion, createdAt, members: [{ id, name, email }] }] }`,
  ordenado por id.
- **El miembro** (`GET /groups`):
  `{ groups: [{ id, name, createdBy: { id, name }, members: [{ id, name, email }] }] }`.
  - Nombre y email de los otros miembros: comparten la tarjeta y firmarán un
    contrato que los nombra (pasos 14 y 15). Es el mínimo para saber con
    quién se comparte.
  - **No** se devuelven `isAdmin`, claves ni certificados: no los necesita.

Los miembros van ordenados por id para que la salida sea estable y los
tests no dependan del orden de inserción.

### D5. Eliminación de usuarios que pertenecen a grupos

`DELETE /api/private/admin/users/:id` comprueba si el usuario está en
`GROUP_MEMBER` **dentro de la transacción del borrado** (`user-repository.remove`,
con la función `isGroupMember` del repositorio de grupos). Así un alta de
grupo simultánea no puede colarse entre la comprobación y el borrado. Si está, responde `409` con
`{ "error": "El usuario pertenece a algún grupo" }` y no borra nada. Vale
también para el creador de un grupo, porque es miembro.

- **Por qué:** desde el paso 13, sus envolturas de `K_G` seguirían en la base
  de datos. Además, el contrato del paso 15 lo nombra. Borrarlo en silencio
  dejaría grupos incoherentes.
- **Alternativa descartada:** borrarlo en cascada de sus grupos. Sacar a un
  miembro exige rotar `K_G` y todas las `K_t` del grupo (paso 16), y eso solo
  puede hacerlo el navegador del administrador, porque el servidor no tiene
  las claves. Un `DELETE` de usuario no puede hacerlo por él.
- La regla nueva modifica el requisito «Eliminación de usuarios» de
  `administracion-usuarios`, que se reescribe entero con un escenario más.

### D6. Borrado de grupos

`DELETE /api/private/admin/groups/:id` borra el grupo y, en cascada, sus
miembros. Responde `204`. En el paso 14 borrará también sus tarjetas grupales
(cascada en las tablas nuevas de ese paso).

### D7. Cliente

- `client/src/api/groups.js`: `listMyGroups()`, `listAdminGroups()`,
  `createGroup({ name, memberIds })` y `deleteGroup(id)`, con el mismo
  tratamiento de errores que `admin-users.js` (`401` → sesión caducada,
  `403` → `ForbiddenError`, `400`/`404`/`409` → mensaje del servidor).
- `GroupAdminPanel.jsx`, dentro de la zona de administración:
  - Formulario con nombre y casillas para elegir miembros entre los usuarios
    (sin uno mismo, que se añade siempre).
  - Lista de mis grupos con sus miembros.
  - Botón de borrar con confirmación, como en usuarios.
- `MyGroups.jsx` para todos: nombre del grupo, quién lo administra y
  miembros. Si no hay grupos, «No perteneces a ningún grupo».
- Si el borrado de un usuario responde `409`, `UserAdminPanel` muestra el
  mensaje del servidor; no hace falta código nuevo.

### D8. Por qué este paso no usa criptografía

Ningún dato de este paso es confidencial frente al servidor, según el modelo
de amenazas de la práctica:

- **Pertenencia a grupos (quién está con quién).** El servidor la necesita
  en claro para autorizar: decidir si un usuario puede leer las tarjetas del
  grupo o si un usuario se puede borrar. Si estuviera cifrada, el servidor no
  podría aplicar ninguna de las reglas de D2 y D5.
- **Nombre del grupo.** Es una etiqueta organizativa, del mismo nivel que el
  nombre de un usuario, que tampoco va cifrado. Cifrarlo con `K_G` sería
  posible a partir del paso 13, pero el administrador perdería la lista
  legible de grupos sin abrir cada `K_G`. Se documenta como limitación y el
  manual advierte de no poner datos sensibles en el nombre.

La protección criptográfica empieza en el paso 13, sobre los datos que sí
son confidenciales: `K_G`, las tarjetas y el contrato.

## Consideraciones de seguridad

- **Amenazas que mitiga o prepara:**
  - Acceso de un usuario a grupos ajenos: el filtro por `request.user.id` lo
    impide.
  - Un administrador que gestiona grupos de otro: `404` (D2).
  - Grupos con miembros inexistentes o sin clave certificada: validación y
    transacción (D3).
  - Usuarios borrados que siguen en grupos: `409` más `RESTRICT` (D5).
- **Amenazas que introduce:**
  - Nueva superficie de API (cuatro rutas).
  - Exposición del nombre y el email de los miembros a los demás miembros
    (D4, justificada).
  - Enumeración de ids de grupo, mitigada con `404`.
- **Autorización y aislamiento:** ver la tabla de D2. Cada ruta tiene tests
  de `401`, `403` y `404` cruzados (otro administrador, otro empleado).
- **Validación de entradas:** D3. Todas las consultas usan el constructor de
  Knex con parámetros, sin SQL concatenado. Los ids de la URL pasan por el
  mismo `parseUserId` (entero positivo seguro).
- **Secretos:** no se crean ni se manejan secretos en este paso.
- **Logs:** no se registra nada nuevo. El manejador de errores general sigue
  sin incluir cuerpos de petición.

## Risks / Trade-offs

- [El creador pierde el rol de administrador y su grupo queda sin gestor] →
  Se documenta. Solo puede pasar si otro administrador le quita el rol, y hoy
  ninguna ruta cambia `isAdmin`.
- [Un usuario en un grupo no se puede borrar hasta que exista el paso 16] →
  Mientras tanto, se borra el grupo. El mensaje `409` lo indica y el manual
  lo explica.
- [El nombre del grupo está en claro en la base de datos] → D8 y aviso en el
  manual.
- [El límite de 50 miembros] → Suficiente para la práctica. Coincide con el
  límite de la consulta de claves públicas que usará el paso 13.

## Migration Plan

- Migración `…_create_group_tables.cjs`: crea `USER_GROUP` y `GROUP_MEMBER`;
  `down` las borra. No toca datos existentes.
- La semilla no crea grupos. Los tests crean los suyos.
- Marcha atrás: `npm run db:rollback --workspace=server` deshace solo esta
  migración.
