# Tareas

Paso 14 del [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md).
Requisito previo: paso 13 archivado. Como en los pasos 10, 11 y 13, Claude
implementa también la parte criptográfica y la revisa en una revisión
criptográfica documentada antes de archivar (tarea 7.6). Orden: diagrama →
módulo criptográfico del cliente → base de datos → servidor → cliente →
script y verificación → documentación.

## 1. Diagrama de secuencia

- [x] 1.1 [claude] `docs/diagrama-secuencia-tarjeta-grupo.md`: diagramas Mermaid del alta de una tarjeta grupal (cifrado con `K_t`, envoltura con `K_G`, validación, comprobación de creador y versión, transacción), de la lectura por un miembro (`K_G` → `K_t` → valores), del intento de escritura de un miembro (`403`) y de la vista en claro con su ocultación, con las mismas capas que los diagramas existentes

## 2. Módulo criptográfico del cliente

- [x] 2.1 [claude] `client/src/security/tarjetas-cifradas.js` según D1 y D2: `aadEnvolturaGrupo(id, v)`, `cifrarTarjetaGrupo(K_G, keyVersion, tarjeta)` (copia exportable de `K_t` solo para `wrapKey` y bytes borrados en un `finally`), `abrirClaveTarjetaGrupo(K_G, tarjeta)` (`unwrapKey` → `K_t` no exportable) y `descifrarTarjetaGrupo`; todos los fallos como `TarjetaCifradaError`
- [x] 2.2 [claude] Tests en `tarjetas-cifradas.test.js`: envoltura de 48 bytes y VI de 12, dos miembros con la misma `K_G` descifran lo mismo, `K_t` abierta no exportable, fallo con otro id, con otra versión, con la `K_G` de otro grupo, con un byte cambiado en la envoltura, en su VI o en un valor, y una `w_U` del paso 10 que no se abre como `w_t,G`

## 3. Base de datos

- [x] 3.1 [claude] Migración `server/migrations/…_create_group_card_table.cjs` según D3 (`down` borra antes las `CARD` grupales); tests en `server/test/database.test.js`: sube y baja, `NOT NULL`, clave primaria `cardId`, cascada al borrar la tarjeta y al borrar el grupo
- [x] 3.2 [claude] `group-card-repository.js` (`createForCreator` con comprobación de creador y `keyVersion` en la transacción, `listForMember`, `updateForCreator`, `removeForCreator`), `isVisibleTo` (en el mismo repositorio) y `group-repository.js` (`removeCreatedBy` borra las `CARD` del grupo en la misma transacción); tests en `server/test/group-card-repository.test.js` y `group-repository.test.js`
- [x] 3.3 [claude] Decidir la pregunta abierta de la semilla: si es corto, `01_usuarios_demo.cjs` crea un grupo de demostración (administrador y empleado) con `K_G` y una tarjeta grupal cifrada; si no, anotarlo en el diseño como descartado

## 4. Servidor

- [x] 4.1 [claude] `group-card-request.js` según D4 (reutiliza la validación de valores e id de `card-request.js`, añade `wrappedKey` de 48 bytes, `wrappedKeyIv` de 12 y `keyVersion` entera positiva, sin campos de más); tests en `server/test/group-card-request.test.js`
- [x] 4.2 [claude] `group-card-service.js` y errores nuevos en `errors.js` (`GroupKeyVersionError` → `409 La clave del grupo ha cambiado`), `domain/card.js` (`toGroupCard` con `group` y `canManage`), `card-service.js` (`groupCards` en `list` y `403` en `findOwned` para tarjetas grupales visibles); tests en `group-card-service.test.js`, `card-service.test.js` y `card.test.js`
- [x] 4.3 [claude] `admin-group-cards-router.js` montado en `admin-groups-router.js` como `/:groupId/cards`; tests HTTP en `server/test/group-cards.test.js` con los escenarios de la spec `tarjetas-grupo`: alta, `404` en un grupo ajeno aunque se sea miembro, `403` para un empleado, `401` sin token, `409` por versión y por id repetido, `400` por cada forma no válida, edición y borrado, tarjeta de otro grupo o personal por la ruta del grupo (`404`), `groupCards` por miembro con `canManage`, grupo ajeno invisible, `403` en `PATCH` y `DELETE /api/private/cards/:id` y borrado del grupo con sus tarjetas

## 5. Cliente

- [x] 5.1 [claude] `api/group-keys.js` y `api/session.js` según D6: `cargarClavesDeGrupos()` una vez por sesión, promesa descartada en `clearSession()`, sin guardar nada si la sesión cambia mientras se abren; `MyGroups.jsx` la usa; tests en `group-keys.test.js` y `session.test.js`
- [x] 5.2 [claude] `api/cards.js`: `listCards` devuelve `{ cards, groupCards }` (grupales descifradas con `K_G`, dañadas si falta o falla), `createGroupCard`, `updateGroupCard`, `deleteGroupCard` y `revealCard`; tests con `fetch` simulado
- [x] 5.3 [claude] `CardDashboard.jsx` y `style.css`: tarjetas grupales con etiqueta `Grupo: <nombre>`, «Editar» y «Eliminar» solo con `canManage`, selector «Guardar en» para administradores con grupos creados
- [ ] 5.4 [claude] Vista en claro en `CardDashboard.jsx` según D7: «Ver datos», «Ocultar», cuenta atrás de 30 s, una sola tarjeta a la vez, ocultar al editar, al desmontar y en `visibilitychange`; nada en la consola ni en el almacenamiento; comprobación en el navegador (escritorio y móvil) con el empleado y el administrador de prueba. **Pendiente del usuario:** Chrome rechaza el certificado autofirmado de desarrollo (no se ha saltado el aviso); el comportamiento está cubierto por tests y por la prueba de la API (6.3). El usuario autorizó archivar el paso el 22-dic-2026 con esta comprobación pendiente

## 6. Script, verificación y seguridad

- [x] 6.1 [claude] `scripts/tarjeta-grupo.mjs` según D8 (`--id-mal`, `--version-mal`), con aviso de que imprime claves solo para la demostración
- [x] 6.2 [claude] `npm test --workspace=server`, `npm test --workspace=client`, `npm run build --workspace=client` y `npx openspec validate paso-14-tarjetas-grupo --strict`
- [x] 6.3 [claude] Base de datos de desarrollo migrada (con copia previa); con el navegador o `curl`: el administrador crea una tarjeta en su grupo (`201`), el empleado la ve y la abre en claro, `PATCH` del empleado `403`, versión forzada `409`; `CARD` y `GROUP_CARD` no contienen el número en claro. Hecho con la API contra el servidor de desarrollo, con copia previa de la base de datos; la apertura en claro, con las mismas funciones que usa «Ver datos»
- [x] 6.4 [claude] Tests de seguridad en verde (tareas 2.2, 3.1, 3.2, 4.1 y 4.3) y autorrevisión de seguridad del diff: `K_G`, `K_t` y los datos en claro no aparecen en logs, errores, almacenamiento, URL ni respuestas; autorización en servicio y repositorio; entradas validadas; sin secretos ni dependencias nuevas

## 7. Documentación

- [x] 7.1 [claude] `docs/codigo-explicado/paso-14-tarjetas-grupo.md`: extractos del código real (`cifrarTarjetaGrupo` y apertura, validación, repositorio con la comprobación de creador y versión, `403` en las rutas personales, carga compartida de `K_G`, vista en claro) comentados, con la justificación de D1 y las alternativas descartadas
- [x] 7.2 [claude] `README.md`: «Estado actual», «API» (rutas de tarjetas grupales, `groupCards`, ejemplo con el script) y «Planificación»
- [x] 7.3 [claude] `docs/primera-memoria/implementacion-y-seguridad.md`: sección «Tarjetas de grupo (paso 14)» con notación, flujo, justificación de los algoritmos, quién conoce cada dato, vista en claro y «Lo que este paso no protege»; actualizar «Trabajo futuro». `docs/primera-memoria/manual-de-usuario.md`: tarjetas grupales en «Mis tarjetas», selector «Guardar en» y «Ver datos»
- [x] 7.4 [claude] `docs/criptografia-implementada.md`: funciones nuevas y el script en «Dónde está el código»; operación «Crear y abrir una tarjeta de grupo (paso 14)» paso a paso; ejemplo con valores reales reproducible con `scripts/tarjeta-grupo.mjs` (incluidos `--id-mal` y `--version-mal`); fila de tarjetas grupales y de vista en claro en «Qué es provisional y qué falta»
- [x] 7.5 [claude] `docs/glosario-simbolos-diagramas.md` (`w_t,G`, `VI_w`, AAD `tarjeta:<id>:v<v>`) y `docs/roadmap-tarjetas-grupo.md` (paso 14 hecho)
- [x] 7.6 [claude] Revisión criptográfica de las funciones nuevas de `tarjetas-cifradas.js`, de la validación del servidor, de la vista en claro y de la sección de la memoria en `docs/revisiones/paso-14-revision-criptografica.md`, con comprobaciones, evidencias y hallazgos, como la del paso 13; corregir lo que salga antes de archivar

## Workflow follow-up

- Archivar con `/opsx:archive` cuando los grupos 1 a 7 estén hechos (el
  paso 10 ya está archivado). Se crea la spec principal `tarjetas-grupo` y en
  `panel-tarjetas` se añaden dos requisitos y se modifican dos.
- Siguiente: `paso-15-contrato`.
