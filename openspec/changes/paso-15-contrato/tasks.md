# Tareas

Paso 15 del [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md).
Requisito previo: paso 14 archivado (22-dic-2026). Como en los pasos 10, 11,
13 y 14, Claude implementa también la parte criptográfica y la revisa en una
revisión criptográfica documentada antes de archivar (tarea 7.6).

Orden de trabajo: diagrama → plantilla y módulo criptográfico del cliente →
base de datos → servidor → cliente → semilla, script y verificación →
documentación.

## 1. Diagrama de secuencia

- [x] 1.1 [claude] `docs/diagrama-secuencia-contrato.md`, con diagramas Mermaid de:
  - el alta del grupo seguida del contrato: relleno de la plantilla, `K_C`, `c_C`, `w_C,G`, `h_C`, validación, comprobación de creador, versión y unicidad, y transacción;
  - «Generar contrato» para un grupo existente;
  - la descarga por un miembro: lectura, apertura de `K_C`, descifrado, comprobación de `h_C`, `Blob` y huella;
  - los accesos denegados: `403` del empleado, `404` de quien no es miembro y `409` del segundo contrato.

## 2. Plantilla y módulo criptográfico del cliente

- [x] 2.1 [claude] `client/src/contrato/plantilla.js` según D4: `PLANTILLA_CONTRATO` con un texto legal básico, y `rellenarContrato({ grupo, miembros, administrador, fecha })` con neutralización y escapado de cada valor, sustitución en una sola pasada y error ante un campo desconocido.
- [x] 2.2 [claude] Tests en `plantilla.test.js` con los escenarios de «Plantilla del contrato y relleno seguro»:
  - Markdown y HTML en un nombre;
  - salto de línea y caracteres de control;
  - `{{fecha}}` dentro de un nombre;
  - campo desconocido;
  - orden de los miembros;
  - fecha en español.
- [x] 2.3 [claude] `client/src/security/contrato.js` según D1:
  - `aadContrato(G)` y `aadEnvolturaContrato(G, v)`;
  - `cifrarContrato(K_G, G, keyVersion, texto)`: versión validada antes de generar `K_C`, copia exportable solo para `wrapKey` y bytes borrados en un `finally`;
  - `abrirContrato(K_G, datos)`: `K_C` no exportable con el uso `decrypt`, comprobación de `h_C` y `ContratoError` único;
  - `huellaHex(hash)`.
- [x] 2.4 [claude] Tests en `contrato.test.js`:
  - tamaños (`n + 16`, 12, 48, 12 y 32);
  - dos cifrados distintos con el mismo `h_C`;
  - dos miembros con la misma `K_G` leen lo mismo;
  - `K_C` no exportable;
  - fallo con otro grupo, con otra versión, con una `w_t,G` de tarjeta, con un byte cambiado en `c_C` o en `w_C,G`, con otro `h_C` y con otra `K_G`;
  - una versión no válida no genera nada.
- [x] 2.5 [claude] `security/claves-grupo.js` según D3: `generarClaveGrupoYClave` y `envolverClaveParaMiembros` devuelven `{ envolturas, K_G }`, con `K_G` no exportable y con los usos `wrapKey` y `unwrapKey`. Actualizar sus tests y comprobar que esa `K_G` abre lo que envuelve otra copia de la misma clave.

## 3. Base de datos

- [x] 3.1 [claude] Migración `server/migrations/…_create_group_contract_table.cjs` según D5. Tests en `server/test/database.test.js`:
  - sube y baja;
  - `NOT NULL`;
  - clave primaria `groupId`;
  - cascada al borrar el grupo.
- [x] 3.2 [claude] `group-contract-repository.js`:
  - `createForCreator`, con creador, `keyVersion` y unicidad comprobados en la transacción;
  - `findForMember`, con un `JOIN` a `GROUP_MEMBER`.

  En `group-repository.js`, `hasContract` en los dos listados (subconsulta `EXISTS`, sin columnas del contrato). Tests del repositorio.

## 4. Servidor

- [x] 4.1 [claude] `group-contract-request.js` según D6: base64 estricto, tamaños, `keyVersion` y sin campos de más. Tests unitarios de cada límite (12, 17 y 32 784, 48, 12 y 32).
- [x] 4.2 [claude] `group-contract-service.js` y errores nuevos en `errors.js`:
  - `GroupContractExistsError` → `409 «El grupo ya tiene contrato»`;
  - `GroupContractNotFoundError` → `404 «Contrato no encontrado»`;
  - reutilizar `GroupKeyVersionError`.
- [x] 4.3 [claude] Rutas:
  - `POST /:groupId/contract` en `admin-groups-router.js`, como subrouter antes de `express.json`;
  - `GET /:groupId/contract` en `groups-router.js`.

  Tests HTTP en `server/test/group-contracts.test.js` con todos los escenarios de «Alta del contrato», «Validación del alta del contrato», «Lectura del contrato» y «El servidor no puede leer el contrato», más `hasContract` en `server/test/groups.test.js`.

## 5. Cliente

- [x] 5.1 [claude] `api/groups.js`:
  - `createContract(groupId, datos)`, `getContract(groupId)` y `descargarContrato(groupId)` según D7 (`Blob`, enlace temporal y `revokeObjectURL`);
  - descartar la carga de grupos de la sesión tras crear un grupo.

  Tests con `fetch` simulado: `404`, `409`, que no se guarde nada si falla la apertura y que nada vaya a la consola.
- [x] 5.2 [claude] `GroupAdminPanel.jsx`:
  - al crear el grupo, `setGroupKey(G, K_G)`, `rellenarContrato`, `cifrarContrato` y `createContract`;
  - «Generar contrato» en los grupos sin contrato;
  - mensajes de error en la alerta.
- [x] 5.3 [claude] `MyGroups.jsx` y `style.css`: «Descargar contrato» o «Sin contrato», la huella tras descargar y el error «No se ha podido abrir el contrato.». El contrato nunca se renderiza.
- [ ] 5.4 [claude] Comprobación en el navegador, si el certificado de desarrollo lo permite, con el administrador y el empleado de prueba: crear un grupo con contrato, descargarlo desde los dos usuarios y comparar huellas. Si Chrome vuelve a rechazar el certificado, dejarla pendiente del usuario y cubrirla con la prueba de la API (6.3). **Pendiente del usuario:** la prueba de la API (6.3) está hecha contra el servidor de desarrollo; falta abrir el panel en el navegador.

## 6. Semilla, script, verificación y seguridad

- [x] 6.1 [claude] La semilla `01_usuarios_demo.cjs` genera el contrato de «Viajes de empresa» con los módulos del cliente y una fecha fija.
- [x] 6.2 [claude] `scripts/contrato-grupo.mjs` según D8 (`--grupo-mal`, `--version-mal`, `--alterado`), con el aviso de que imprime claves solo para la demostración.
- [x] 6.3 [claude] Ejecutar `npm test --workspace=server`, `npm test --workspace=client`, `npm run build --workspace=client` y `npx openspec validate paso-15-contrato --strict`. Con la base de datos de desarrollo migrada y una copia previa, comprobar con `curl` o con los módulos:
  - el administrador crea el contrato (`201`) y un segundo intento responde `409`;
  - el empleado lo lee y lo abre;
  - quien no es miembro recibe `404`;
  - la base de datos no contiene texto en claro del contrato.
- [x] 6.4 [claude] Tests de seguridad en verde (tareas 2.2, 2.4, 3.1, 3.2, 4.1 y 4.3) y autorrevisión de seguridad del diff:
  - `K_G`, `K_C` y el contrato en claro no aparecen en logs, errores, almacenamiento, URL ni respuestas;
  - autorización en las dos rutas;
  - tratamiento de entradas y de la plantilla;
  - sin dependencias nuevas.

## 7. Documentación

- [x] 7.1 [claude] `docs/codigo-explicado/paso-15-contrato.md`, con extractos del código real explicados:
  - `rellenarContrato`;
  - `cifrarContrato` y `abrirContrato`;
  - la validación;
  - el repositorio con la comprobación de creador, versión y unicidad;
  - la lectura por miembro;
  - la descarga;
  - la salida real del script.
- [x] 7.2 [claude] `README.md`:
  - «Estado actual»;
  - «API» (rutas del contrato y `hasContract`, con ejemplo `curl`);
  - la tabla `GROUP_CONTRACT`, la migración y la semilla;
  - «Planificación».
- [x] 7.3 [claude] `docs/primera-memoria/implementacion-y-seguridad.md`: sección «Contrato de corresponsabilidad (paso 15)» con:
  - notación y flujo;
  - justificación de los algoritmos y alternativas descartadas;
  - quién conoce cada dato;
  - relleno seguro de la plantilla;
  - limitaciones (D4, `h_C` en claro, sin firma).

  Actualizar además «Trabajo futuro» y los recuentos de tests. En `manual-de-usuario.md`: «Generar contrato» y «Descargar contrato».
- [x] 7.4 [claude] `docs/criptografia-implementada.md`:
  - funciones nuevas y el script en «Dónde está el código»;
  - la operación «Crear y abrir el contrato de un grupo (paso 15)» paso a paso;
  - un ejemplo con valores reales reproducibles con `scripts/contrato-grupo.mjs`;
  - filas en «Qué es provisional y qué falta».
- [x] 7.5 [claude] `docs/glosario-simbolos-diagramas.md` (`K_C`, `c_C`, `VI_C`, `w_C,G`, `h_C` y sus AAD) y `docs/roadmap-tarjetas-grupo.md` (paso 15 hecho, con la decisión D2 de las dos peticiones).
- [x] 7.6 [claude] Revisión criptográfica de `contrato.js`, `plantilla.js`, el cambio de `claves-grupo.js`, la validación del servidor y la sección de la memoria, en `docs/revisiones/paso-15-revision-criptografica.md`. Debe incluir:
  - una lista de comprobación;
  - los hallazgos;
  - el coste medido;
  - el veredicto.

## Workflow follow-up

- Archivar con `/opsx:archive` cuando los grupos 1 a 7 estén hechos. Se crea
  la spec principal `contrato-grupo` y en `grupos-usuarios` se modifican
  cuatro requisitos.
- Siguiente: `paso-16-rotacion-claves` (volver a envolver `K_C` con `K_G'`).
