# Tareas

Paso 12 del [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md).
Requisito previo: paso 11 archivado (claves públicas certificadas). No hay
código criptográfico, así que todas las tareas son [claude]. Orden:
diagrama → base de datos → servidor → cliente → verificación → documentación.

## 1. Diagrama de secuencia

- [x] 1.1 [claude] `docs/diagrama-secuencia-grupos.md`: diagramas Mermaid de crear un grupo (con validación de miembros y transacción), consultar «Mis grupos», borrar un grupo (propio y ajeno → `404`) y borrar un usuario que pertenece a un grupo (`409`), con las mismas capas que los diagramas existentes

## 2. Base de datos

- [x] 2.1 [claude] Migración `server/migrations/…_create_group_tables.cjs` según D1 (`USER_GROUP`, `GROUP_MEMBER`, `RESTRICT` sobre el usuario, `CASCADE` desde el grupo, índice por usuario); tests en `server/test/database.test.js` (sube y baja, `RESTRICT` impide borrar a un miembro, `CASCADE` borra los miembros con el grupo)
- [x] 2.2 [claude] `server/src/infrastructure/database/group-repository.js`: `createWithMembers` (transacción, comprueba dentro que los miembros existen y tienen clave certificada), `listCreatedBy`, `listForMember`, `removeCreatedBy`, `isMember` y la función `isGroupMember(db, userId)` para usarla dentro de otras transacciones; tests en `server/test/group-repository.test.js`

## 3. Servidor

- [x] 3.1 [claude] `server/src/domain/group.js`: `toAdminGroup` y `toMemberGroup`, que construyen la respuesta con solo los campos de D4; tests
- [x] 3.2 [claude] `server/src/infrastructure/http/group-request.js`: `parseCreateGroupRequest` y `parseGroupId` según D3; tests en `server/test/group-request.test.js` (campos desconocidos, nombre, `memberIds` vacío, repetido, no entero, 50 elementos, no array)
- [x] 3.3 [claude] `server/src/application/group-service.js` y errores `GroupNotFoundError`, `InvalidGroupMembersError` y `UserInGroupError` en `errors.js`; el creador se añade siempre y no se duplica; tests en `server/test/group-service.test.js`
- [x] 3.4 [claude] Routers `admin-groups-router.js` (dentro de `/admin`, con `requireAdmin`) y `groups-router.js` (`/groups`); conexión en `private-router.js`, `app.js`, `index.js` y `test/test-app.js`
- [x] 3.5 [claude] `user-repository.remove` comprueba la pertenencia dentro de su transacción y `user-admin-service.js` traduce el error a `UserInGroupError` → `409` (D5); tests en `user-admin-service.test.js` y `admin-users.test.js`
- [x] 3.6 [claude] Tests HTTP `server/test/groups.test.js` con todos los escenarios de la spec `grupos-usuarios`: `201`, `400` de forma y de miembros, `401`, `403` de empleado, `404` de grupo ajeno y de id no válido, aislamiento entre dos administradores y entre miembros y no miembros, y respuesta sin `isAdmin` ni material de claves

## 4. Cliente

- [x] 4.1 [claude] `client/src/api/groups.js`: `listMyGroups`, `listAdminGroups`, `createGroup` y `deleteGroup`, con el tratamiento de errores de `admin-users.js`; tests en `client/src/api/groups.test.js` con `fetch` simulado (`401` → `SessionExpiredError`, `403` → `ForbiddenError`, mensaje del servidor en `400`/`404`/`409`)
- [x] 4.2 [claude] `client/src/components/MyGroups.jsx` y su inclusión en `SessionView.jsx` para todos los usuarios
- [x] 4.3 [claude] `client/src/components/GroupAdminPanel.jsx` (crear con casillas, listar, borrar con confirmación) dentro de la zona de administración; estilos en `style.css`

## 5. Verificación

- [x] 5.1 [claude] `npm test --workspace=server`, `npm test --workspace=client`, `npm run build --workspace=client` y `npx openspec validate paso-12-grupos --strict`
- [x] 5.2 [claude] Base de desarrollo migrada (con copia previa): con `curl` contra el servidor real, crear un grupo como administrador, verlo como empleado, `403` como empleado en la ruta de administración, `404` al borrar con otro id, `409` al borrar a un miembro y `204` al borrar el grupo

## 6. Seguridad

- [x] 6.1 [claude] Tests de seguridad en verde: autorización (`401`, `403`, `404` cruzados), aislamiento entre administradores y entre usuarios, entrada mal formada y ausencia de datos sensibles en las respuestas (tareas 2.2, 3.2 y 3.6)
- [x] 6.2 [claude] Autorrevisión de seguridad del diff: autorización de cada ruta nueva, usuario siempre tomado del token, consultas parametrizadas, nada sensible en logs, sin secretos ni dependencias nuevas

## 7. Documentación

- [x] 7.1 [claude] `docs/codigo-explicado/paso-12-grupos.md`: extractos del código real (migración, repositorio, servicio, routers y paneles) comentados, con la justificación de D1 a D8 y el apartado «Por qué este paso no usa criptografía»
- [x] 7.2 [claude] `README.md`: «Estado actual», «API» (rutas de grupos con ejemplos `curl` y el `409` al borrar usuarios) y «Planificación» (enlace al cambio y a los documentos nuevos)
- [x] 7.3 [claude] `docs/primera-memoria/implementacion-y-seguridad.md`: sección «Grupos de usuarios (paso 12)» con el modelo, la autorización, qué ve cada uno, por qué no hay criptografía y «Lo que este paso no protege»; `docs/primera-memoria/manual-de-usuario.md`: crear y borrar grupos, «Mis grupos», el usuario que no se puede borrar y el aviso de no poner datos sensibles en el nombre del grupo
- [x] 7.4 [claude] `docs/criptografia-implementada.md`: fila en «Qué es provisional y qué falta» (los grupos existen y `K_G` llega en el paso 13); `docs/roadmap-tarjetas-grupo.md`: paso 12 hecho y la tabla renombrada (`USER_GROUP`)

## Workflow follow-up

- Archivar con `/opsx:archive` cuando los grupos 1 a 7 estén hechos. Al
  archivar se crea la spec principal `grupos-usuarios` y se modifica
  `administracion-usuarios`.
- Siguiente: `paso-13-clave-grupo`.
