# Roadmap: tarjetas de grupo y contrato de corresponsabilidad

Funcionalidad de la fase 2 (compartir información cifrada entre usuarios). El
administrador crea grupos de usuarios y tarjetas que pertenecen al grupo. Cada
miembro ve la tarjeta grupal en su panel, junto a las suyas, y puede ver sus
datos en claro. Al crear el grupo, el administrador genera a partir de una
plantilla un contrato con un texto legal básico en el que los participantes se
corresponsabilizan del uso de la tarjeta. El contrato se comparte cifrado con
cada miembro y con el propio administrador, y todos pueden descargarlo.

Cada paso es un cambio OpenSpec propio (`paso-11-…`, `paso-12-…`), del mismo
tamaño que los pasos 1 a 10. Las tareas se reparten en [equipo] (capa de
seguridad) y [claude] (interfaz, API, persistencia, tests y documentación).
El cambio de cada paso se crea al empezarlo, no todos a la vez, para que
incorpore lo aprendido en el anterior.

Cada paso entrega, en este orden:

1. El cambio OpenSpec (propuesta, diseño, specs y tareas).
2. El diagrama de secuencia de la funcionalidad (`docs/diagrama-secuencia-*.md`, Mermaid).
3. Los tests.
4. La implementación.
5. Los extractos del código real explicados en `docs/codigo-explicado/paso-N-*.md`.
6. La justificación razonada de los algoritmos criptográficos usados, con
   las alternativas descartadas, en el diseño y en la memoria.
7. La actualización de `README.md`, de la memoria y de `docs/criptografia-implementada.md`.

## Decisiones tomadas (24-nov-2026)

| # | Decisión | Consecuencia |
|---|---|---|
| D1 | **Clave de grupo `K_G`**. El administrador la genera y la envuelve con la clave pública de cada miembro. La clave `K_t` de cada tarjeta grupal se envuelve con `K_G`, no con la clave pública de cada miembro. | Añadir un miembro = una envoltura de `K_G`. Quitarlo = rotar `K_G` y las `K_t`. Los datos de cada tarjeta se cifran una sola vez. |
| D2 | **Los miembros solo leen**: ven la tarjeta grupal en claro y descargan el contrato. Crear, editar y borrar tarjetas grupales, y gestionar miembros, solo el administrador que creó el grupo. | Las rutas de escritura de tarjetas grupales exigen rol de administrador y ser el creador del grupo. |
| D3 | **La firma del contrato queda para una fase siguiente**: entonces la firma de todos los miembros será necesaria para activar la tarjeta. En este roadmap el contrato se genera, se cifra, se comparte y se descarga, pero no se firma. | Se guarda ya el resumen `h_C = SHA-256(contrato)` para que la fase de firma no tenga que migrar nada. |
| D4 | **El administrador añade y quita miembros**. El contrato **no se regenera**: al quitar un miembro solo se rotan las claves. | El contrato sigue nombrando a los miembros originales. Limitación conocida, a explicar en la memoria. |

## Notación

Se amplía el [glosario](glosario-simbolos-diagramas.md) con estos símbolos
(los de los pasos 7 a 10 no cambian):

| Símbolo | Qué es |
|---|---|
| `K_S`, `k_S` | Par de claves de firma del servidor (pública, privada). |
| `σ_U` | Certificado de la clave pública de U: `Sig_kS(idU ‖ email_U ‖ K_U)`. |
| `G`, `v` | Identificador del grupo y versión de su clave (sube en cada rotación). |
| `K_G` | Clave de grupo: AES-256 aleatoria. |
| `w_G,U` | `K_G` envuelta para el miembro U: `RSA-OAEP(K_U, K_G)`. |
| `w_t,G` | `K_t` envuelta con la clave de grupo: `AES-256-GCM(K_G, VI, K_t, AAD = "tarjeta:<id>:v<v>")`. |
| `K_C`, `c_C` | Clave aleatoria del contrato y contrato cifrado: `AES-256-GCM(K_C, VI, contrato, AAD = "contrato:<G>")`. |
| `w_C,G` | `K_C` envuelta con la clave de grupo: `AES-256-GCM(K_G, VI, K_C, AAD = "contrato:<G>:v<v>")`. |
| `h_C` | `SHA-256(contrato)`, para la futura firma de los miembros. |

```
Crear grupo (navegador del administrador A):
  K_G ← aleatoria;  para cada miembro U (A incluido): verificar σ_U con K_S;  w_G,U = RSA-OAEP(K_U, K_G)
  contrato = plantilla(G, miembros, fecha, A);  K_C ← aleatoria;  c_C = AES-GCM(K_C, contrato);  w_C,G = AES-GCM(K_G, K_C);  h_C = SHA-256(contrato)
Tarjeta grupal:
  K_t ← aleatoria;  c_x = AES-GCM(K_t, m_x) (como en el paso 10);  w_t,G = AES-GCM(K_G, K_t)
Miembro U lee:
  K_G = RSA-OAEP⁻¹(k_U, w_G,U);  K_t = AES-GCM⁻¹(K_G, w_t,G);  m_x = AES-GCM⁻¹(K_t, c_x)
```

## Pasos

### Paso 11 · Certificación de claves públicas por el servidor (prerrequisito)

> **Hecho** (24-nov-2026). Archivado en `openspec/changes/archive/2026-11-24-paso-11-certificacion-claves-publicas`; spec vigente `openspec/specs/certificacion-claves/`; revisión en `docs/revisiones/paso-11-revision-criptografica.md`.

El administrador envolverá `K_G` con las claves públicas que le dé el
servidor. Sin certificación, quien modifique la base de datos puede cambiar la
clave pública de un miembro por la suya y leer todo lo que se le comparta.

- El servidor tiene un par de firma `(K_S, k_S)` (ECDSA P-256 o Ed25519; a
  justificar en la memoria). `k_S` se lee de un fichero o variable de entorno,
  nunca de la base de datos; `K_S` va incluida en el cliente.
- En el alta, el servidor firma `σ_U` y la guarda junto a `K_U`. Un script
  certifica a los usuarios ya existentes.
- Nueva ruta para el administrador: claves públicas certificadas de los
  usuarios. El cliente verifica `σ_U` antes de usar `K_U` y rechaza las que no
  verifiquen.
- [equipo]: generación del par del servidor, `firmar` y `verificar`.
  [claude]: migración, script, ruta, verificación en el cliente, tests.
- Puede compartir el par del servidor con la firma asimétrica del JWT (tareas
  3.2 a 3.4 de `paso-2-middleware-jwt`).

### Paso 12 · Grupos: modelo y administración (sin criptografía)

> **Hecho** (24-nov-2026). Archivado en `openspec/changes/archive/2026-11-24-paso-12-grupos`; spec vigente `openspec/specs/grupos-usuarios/`; código explicado en `docs/codigo-explicado/paso-12-grupos.md`. La tabla se llama `USER_GROUP` y no `GROUP`, que es palabra reservada de SQL.

- Tablas `USER_GROUP` (id, nombre, creador, versión de clave) y `GROUP_MEMBER`
  (grupo, usuario). El creador es siempre miembro y no puede quitarse.
- Panel del administrador: crear grupo eligiendo miembros, listarlos, ver
  miembros, borrar grupo.
- Los miembros ven «Mis grupos» (nombre y miembros).
- Un usuario que pertenece a algún grupo no se puede borrar hasta sacarlo de
  ellos (evita grupos con claves de un usuario inexistente).
- Todo [claude]. Sin criptografía: deja lista la estructura para el paso 13.

### Paso 13 · Clave de grupo `K_G`

> **Hecho** (24-nov-2026). Archivado en `openspec/changes/archive/2026-12-01-paso-13-clave-grupo`; spec vigente `openspec/specs/clave-grupo/`; código explicado en `docs/codigo-explicado/paso-13-clave-grupo.md`; revisión criptográfica en `docs/revisiones/paso-13-revision-criptografica.md`. Como en los pasos 10 y 11, la parte criptográfica la ha implementado Claude y queda justificada en esa revisión. La envoltura lleva la etiqueta OAEP `L_v = "pi-tarjetas/clave-grupo/v1:v<v>"`, que la separa de las claves de tarjeta y fija la versión.

- Al crear el grupo, el navegador del administrador genera `K_G`, verifica
  `σ_U` de cada miembro (paso 11) y envía `w_G,U` para todos, él incluido.
  `GROUP_MEMBER` guarda `w_G,U` y la versión `v`.
- El servidor comprueba que llega exactamente una envoltura por miembro, con
  la forma y el tamaño correctos, y lo guarda en una transacción.
- Al iniciar sesión, el navegador abre las `K_G` de sus grupos con `k_U` y las
  guarda solo en memoria, como `k_U`.
- [equipo]: generar `K_G`, envolver y desenvolver (reutiliza RSA-OAEP del
  paso 10). [claude]: rutas, migración, sesión, tests.

### Paso 14 · Tarjetas de grupo y vista en claro

> **Hecho** (02-dic-2026). Archivado el 22-dic-2026 en `openspec/changes/archive/2026-12-22-paso-14-tarjetas-grupo`; spec vigente `openspec/specs/tarjetas-grupo/`; la comprobación manual en el navegador (tarea 5.4) queda pendiente del usuario; código explicado en `docs/codigo-explicado/paso-14-tarjetas-grupo.md`; revisión criptográfica en `docs/revisiones/paso-14-revision-criptografica.md`. Como en los pasos 10, 11 y 13, la parte criptográfica la ha implementado Claude y queda justificada en esa revisión. `w_t,G = AES-256-GCM(K_G, VI_w, K_t, AAD = "tarjeta:<id>:v<v>")`, 48 bytes; la vista en claro dura 30 segundos.

- El administrador crea una tarjeta en un grupo: se cifra como en el paso 10,
  pero `K_t` se guarda como `w_t,G` en una tabla `GROUP_CARD` en lugar de
  `USER_CARD`. El administrador también la edita y la borra.
- «Mis tarjetas» muestra las propias y las grupales, con una etiqueta del
  grupo. Las grupales son de solo lectura para los miembros (el servidor lo
  impone, no solo la interfaz).
- **Vista en claro**: botón «Ver datos» que muestra número, caducidad y CVV
  completos. Sirve también para las tarjetas propias, que hoy solo enseñan los
  4 últimos dígitos. Los datos se ocultan solos al cabo de unos segundos y no
  se guardan en ningún sitio.
- [equipo]: envoltura de `K_t` con `K_G` (AES-GCM con datos asociados).
  [claude]: tabla, rutas, panel, permisos, tests.

### Paso 15 · Contrato de corresponsabilidad

> **Hecho** (implementado el 22-dic-2026). Cambio en `openspec/changes/paso-15-contrato`, pendiente de archivar; la comprobación manual en el navegador (tarea 5.4: crear un grupo, descargar el contrato con el administrador y con el empleado y comparar huellas) queda pendiente del usuario y la cubre la prueba de la API. Diagrama en `docs/diagrama-secuencia-contrato.md`; código explicado en `docs/codigo-explicado/paso-15-contrato.md`; revisión criptográfica en `docs/revisiones/paso-15-revision-criptografica.md`. Como en los pasos 10, 11, 13 y 14, la parte criptográfica la ha implementado Claude y queda justificada en esa revisión. `c_C = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:<G>")`, `w_C,G = AES-256-GCM(K_G, VI_w, K_C, AAD = "contrato:<G>:v<v>")` (48 bytes) y `h_C = SHA-256(contrato)`; tabla `GROUP_CONTRACT` con `groupId` como clave primaria.
>
> **Decisión D2 del cambio: dos peticiones.** El AAD necesita `G`, y `G` lo asigna el servidor al crear el grupo. Por eso el navegador primero crea el grupo (`POST /api/private/admin/groups`) y, con el `G` devuelto, genera el contrato y lo envía en una segunda petición (`POST /api/private/admin/groups/:G/contract`). Si la segunda falla, o el grupo es anterior a este paso, el creador ve «Generar contrato», que repite solo ese paso; un segundo contrato responde `409`. Se descartaron un identificador generado en el cliente (cambiaría la clave primaria de `USER_GROUP` y las rutas de los pasos 12 a 14) y una sola petición sin `G` en el AAD (perdería la vinculación al grupo). El precio es que un grupo puede quedar un momento sin contrato, lo que no revela nada. Para cifrar sin volver a iniciar sesión, la `K_G` del grupo recién creado se queda en la sesión como `CryptoKey` no exportable.

- Plantilla en el repositorio con un texto legal básico y campos `{{grupo}}`,
  `{{miembros}}`, `{{administrador}}` y `{{fecha}}`. Los valores se insertan
  como texto, sin interpretar (sin HTML), para evitar inyecciones.
- Al crear el grupo, el navegador del administrador rellena la plantilla, la
  cifra con `K_C` y envía `c_C`, `w_C,G` y `h_C`. El servidor guarda el
  contrato una sola vez.
- Cada miembro (y el administrador) lo descifra en su navegador y lo descarga
  como fichero de texto (`.md`). El panel muestra `h_C` para poder comparar
  copias.
- [equipo]: cifrado del contrato, envoltura de `K_C` y `h_C`. [claude]:
  plantilla, generación, rutas, descarga, tests.

### Paso 16 · Altas y bajas de miembros con rotación de claves

- **Alta**: el administrador verifica `σ_U` del nuevo miembro y envía
  `w_G,U` con la clave de grupo actual. El contrato no cambia (D4).
- **Baja**: quitar la fila no basta, porque el miembro ya conocía `K_G` y las
  `K_t`. El navegador del administrador:
  1. genera `K_G'` y la envuelve para los miembros que quedan;
  2. para cada tarjeta grupal genera `K_t'`, vuelve a cifrar sus valores y
     envuelve `K_t'` con `K_G'`;
  3. vuelve a envolver `K_C` con `K_G'`;
  4. envía todo en una sola petición con la versión esperada `v`.
- El servidor lo aplica en una transacción solo si la petición cubre a todos
  los miembros que quedan y todas las tarjetas, y si `v` sigue siendo la
  actual; si no, responde `409` y el cliente vuelve a empezar. La nueva
  versión es `v + 1`.
- [equipo]: rotación de claves y recifrado. [claude]: rutas, transacción,
  control de versión, panel, tests (incluido que el miembro dado de baja no
  puede abrir nada nuevo).

### Fase siguiente · Firma del contrato para activar la tarjeta (D3)

Fuera de este roadmap, pero el diseño lo deja preparado:

- Par de firma por usuario (ECDSA P-256), con la privada cifrada con `K_D`
  como `k_U`, y certificado por el servidor como en el paso 11.
- Cada miembro firma `h_C`. El servidor no entrega `w_t,G` hasta tener la firma
  válida de todos los miembros. La tarjeta aparece como «pendiente de firmas».
- Encaja con el registro de operaciones firmado propuesto en las notas del
  3-nov-2026.

## Consideraciones de seguridad

- **Sustitución de claves públicas**: la cubre el paso 11. Sin él, el resto
  del roadmap no es seguro.
- **Conocimiento cero**: el servidor nunca ve `K_G`, `K_t`, `K_C`, ni las
  tarjetas o el contrato en claro. Solo comprueba formas y tamaños.
- **Autorización**: cada ruta comprueba en el servidor que el usuario es
  miembro del grupo (lectura) o su administrador creador (escritura). Un
  identificador de grupo o tarjeta ajeno responde igual que uno inexistente.
- **Datos asociados**: `w_t,G` y `w_C,G` llevan el identificador y la versión
  en el AAD. Así no se puede mover una envoltura a otra tarjeta o grupo, ni
  restaurar una versión anterior a la rotación.
- **Límite de la rotación**: un miembro dado de baja ya vio el número y el
  CVV de las tarjetas grupales. La rotación protege los cambios posteriores,
  no lo que ya vio. En la práctica habría que pedir al banco otra tarjeta;
  hay que decirlo en la memoria.
- **Integridad frente al servidor**: sin la firma del administrador, un
  servidor malicioso podría entregar a un miembro una `K_G` y tarjetas
  falsas, aunque no podría leer las reales. La fase de firmas lo resuelve.
- **Contrato**: no se interpreta como HTML. No debe incluir datos de las
  tarjetas.
- **Vista en claro**: no se escribe en la consola, el almacenamiento ni la URL,
  y se oculta sola.

## Calendario

Sin fechas intermedias: cada paso se hace **cuanto antes**, en el orden de
arriba, y el siguiente empieza en cuanto se archiva el anterior. El único
límite fijo es la entrega del domingo 10-ene-2027 (memoria de hasta 40 folios
y vídeo de 15 minutos), así que conviene terminar el paso 16 con margen para
la memoria y el vídeo.

Lo que puede adelantarse en paralelo, porque no depende de la criptografía:
el paso 12 (grupos sin criptografía) y la plantilla del contrato del paso 15.

## Documentación que cambia en cada paso

Según `openspec/config.yaml`, cada paso actualiza `README.md`,
`docs/primera-memoria/*.md` (sobre todo `implementacion-y-seguridad.md` y
`manual-de-usuario.md`) y, si toca criptografía (pasos 11, 13, 14, 15 y 16),
`docs/criptografia-implementada.md` con su ejemplo reproducible. Los símbolos
nuevos van al glosario.
