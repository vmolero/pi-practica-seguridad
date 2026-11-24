# Tareas

Paso 13 del [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md).
Requisito previo: paso 12 archivado. Como en los pasos 10 y 11, Claude
implementa también la parte criptográfica y la revisa en una revisión
criptográfica documentada antes de archivar (tarea 7.6). Orden: diagrama →
módulo criptográfico del cliente → base de datos → servidor → cliente →
script y verificación → documentación.

## 1. Diagrama de secuencia

- [x] 1.1 [claude] `docs/diagrama-secuencia-clave-grupo.md`: diagramas Mermaid del alta con `K_G` (claves certificadas, verificación de `σ_U`, envoltura, validación y transacción), del alta rechazada por una clave no certificada y de la apertura de `K_G` tras el login (correcta y envoltura alterada), con las mismas capas que los diagramas existentes

## 2. Módulo criptográfico del cliente

- [x] 2.1 [claude] `client/src/security/claves-grupo.js` según D1 y D2: `ETIQUETA_CLAVE_GRUPO`, `etiquetaClaveGrupo`, `generarClaveGrupo`, `abrirClaveGrupo` y `ClaveGrupoError`; los bytes de `K_G` se borran también si falla
- [x] 2.2 [claude] Tests en `client/src/security/claves-grupo.test.js`: una envoltura por miembro y de 256 bytes, misma `K_G` para todos, `K_G` distinta en cada grupo, `CryptoKey` no exportable con usos `wrapKey`/`unwrapKey`, fallo con otra `k_U`, con otra versión, sin etiqueta (como una tarjeta del paso 10), con un byte cambiado y con base64 roto, y una `w_U` de tarjeta que no se abre como `K_G`

## 3. Base de datos

- [x] 3.1 [claude] Migración `server/migrations/…_add_group_member_keys.cjs` según D4: vuelve a crear `GROUP_MEMBER` con `wrappedGroupKey` y `keyVersion` (`NOT NULL`), manteniendo claves foráneas, clave primaria e índice; falla con un mensaje claro si hay grupos; `down` vuelve a la tabla del paso 12; tests en `server/test/database.test.js` (sube y baja, se niega con grupos, `NOT NULL`, `RESTRICT` y `CASCADE` siguen)
- [x] 3.2 [claude] `group-repository.js`: `createWithMembers` recibe `members: [{ id, wrappedKey }]`, comprueba dentro de la transacción la existencia, el certificado y el tamaño de cada envoltura frente al módulo RSA de su miembro (`InvalidWrappedKeysError`) y guarda `wrappedGroupKey` y `keyVersion`; `listForMember` devuelve la envoltura del usuario que pregunta; tests en `server/test/group-repository.test.js`

## 4. Servidor

- [x] 4.1 [claude] `group-request.js`: `parseCreateGroupRequest` con `members` según D3 (2 a 50, campos por miembro, base64 estricto de 256 a 512 bytes); tests en `server/test/group-request.test.js`
- [x] 4.2 [claude] `group-service.js` (el creador tiene que estar entre los miembros y hace falta otro), error `InvalidGroupKeysError` en `errors.js` → `400`, y `toMemberGroup` con `keyVersion` y `wrappedKey`; tests en `group-service.test.js` y `group.test.js`
- [x] 4.3 [claude] Tests HTTP en `server/test/groups.test.js` adaptados al nuevo cuerpo, con los escenarios de las specs `clave-grupo` y `grupos-usuarios`: envolturas guardadas, cada miembro recibe solo la suya, ninguna envoltura en `members` ni en la lista de administración, tamaño incorrecto, base64 roto, creador ausente y campos desconocidos en un miembro

## 5. Cliente

- [x] 5.1 [claude] `api/session.js`: claves de grupo en memoria (`setGroupKey`, `getGroupKey`, `clearGroupKeys`) que `clearSession` vacía; tests en `session.test.js`
- [x] 5.2 [claude] `GroupAdminPanel.jsx`: pide las claves certificadas del administrador y de los marcados, las verifica con `K_S`, muestra qué miembro no está certificado, genera y envuelve `K_G` y envía `{ name, members }`; `api/groups.js` con el nuevo cuerpo y sus tests
- [x] 5.3 [claude] `MyGroups.jsx`: abre la `K_G` de cada grupo con `k_U` al cargar, la guarda en la sesión y muestra el estado de la clave por grupo (la apertura está en `api/group-keys.js`, que no guarda nada si la sesión se cierra mientras tanto; tests en `group-keys.test.js`, hallazgo H1 de 7.6)

## 6. Script, verificación y seguridad

- [x] 6.1 [claude] `scripts/clave-grupo.mjs` según D7 (`envolver`, `abrir`, `--etiqueta-mal`), con aviso de que imprime `K_G` solo para la demostración
- [x] 6.2 [claude] `npm test --workspace=server`, `npm test --workspace=client`, `npm run build --workspace=client` y `npx openspec validate paso-13-clave-grupo --strict`
- [x] 6.3 [claude] Base de datos de desarrollo migrada (con copia previa): la migración se niega con un grupo del paso 12; con `curl` y el script, alta con envolturas `201`, tamaño incorrecto `400`, el empleado recibe su `wrappedKey` y el script la abre con su contraseña y obtiene la misma `K_G`
- [x] 6.4 [claude] Tests de seguridad en verde (tareas 2.2, 3.1, 3.2, 4.1 y 4.3) y autorrevisión de seguridad del diff: `K_G` no aparece en logs, errores, almacenamiento ni respuestas; autorización sin cambios; entradas validadas; sin secretos ni dependencias nuevas

## 7. Documentación

- [x] 7.1 [claude] `docs/codigo-explicado/paso-13-clave-grupo.md`: extractos del código real (`claves-grupo.js`, panel del administrador, validación, migración, repositorio, apertura en «Mis grupos») comentados, con la justificación de los algoritmos y las alternativas descartadas de D1
- [x] 7.2 [claude] `README.md`: «Estado actual», «API» (nuevo cuerpo del alta, `wrappedKey` y `keyVersion` en «Mis grupos», ejemplo con el script) y «Planificación»
- [x] 7.3 [claude] `docs/primera-memoria/implementacion-y-seguridad.md`: sección «Clave de grupo (paso 13)» con notación, flujo, justificación de los algoritmos, quién conoce cada dato y «Lo que este paso no protege»; actualizar la sección del paso 12 y «Trabajo futuro»; `docs/primera-memoria/manual-de-usuario.md`: el alta verifica las claves, los mensajes nuevos y el estado de la clave en «Mis grupos»
- [x] 7.4 [claude] `docs/criptografia-implementada.md`: `claves-grupo.js` y el script en «Dónde está el código»; operación «Crear y abrir la clave de grupo (paso 13)» paso a paso; ejemplo con valores reales reproducible con `scripts/clave-grupo.mjs` (incluido `--etiqueta-mal`); fila de grupos en «Qué es provisional y qué falta»
- [x] 7.5 [claude] `docs/glosario-simbolos-diagramas.md` (`K_G`, `w_G,U`, `v`, etiqueta OAEP) y `docs/roadmap-tarjetas-grupo.md` (paso 13 hecho)
- [x] 7.6 [claude] Revisión criptográfica de `claves-grupo.js`, de la validación del servidor y de la sección de la memoria en `docs/revisiones/paso-13-revision-criptografica.md`, con comprobaciones, evidencias y hallazgos, como la del paso 11; corregir lo que salga antes de archivar

## Workflow follow-up

- Archivar con `/opsx:archive` cuando los grupos 1 a 7 estén hechos. Se crea
  la spec principal `clave-grupo` y se modifica `grupos-usuarios`.
- Siguiente: `paso-14-tarjetas-grupo`.
