# Propuesta: contrato de corresponsabilidad (paso 15)

## Why

El [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md)
pide que cada grupo tenga un **contrato de corresponsabilidad**: un texto
legal básico, generado a partir de una plantilla, en el que los participantes
se hacen responsables del uso de las tarjetas del grupo. El contrato se
comparte **cifrado** con cada miembro y con el administrador, y todos pueden
descargarlo. Firmarlo queda para una fase siguiente (decisión D3), pero se
guarda ya su resumen `h_C = SHA-256(contrato)` para que esa fase no tenga que
migrar nada.

El paso 13 dejó en el navegador de cada miembro la clave de grupo `K_G`, y el
paso 14 la usó para envolver las claves de tarjeta. Este paso la usa para
envolver la clave del contrato `K_C`, así que el servidor sigue sin poder
leer nada.

## What Changes

- **Plantilla en el repositorio** (`client/src/contrato/plantilla.js`, un
  módulo JS para que la usen igual el navegador, la semilla y el script) con
  un texto legal básico y los campos `{{grupo}}`, `{{miembros}}`,
  `{{administrador}}` y `{{fecha}}`. Los valores se insertan como texto en una
  sola pasada, con los caracteres de Markdown escapados, y nunca se
  interpretan como HTML. El contrato no incluye datos de las tarjetas.
- **Cifrado en el navegador del administrador**:
  `K_C` aleatoria de 256 bits;
  `c_C = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:<G>")`;
  `w_C,G = AES-256-GCM(K_G, VI_w, K_C, AAD = "contrato:<G>:v<v>")`;
  `h_C = SHA-256(contrato)`.
- **Una sola vez por grupo**. Como el identificador `G` lo asigna el
  servidor, el contrato se envía en una segunda petición,
  `POST /api/private/admin/groups/:groupId/contract`, que el navegador hace
  en cuanto se crea el grupo. Si esa petición falla, o si el grupo es
  anterior a este paso, el administrador creador ve «Generar contrato». Un
  segundo contrato para el mismo grupo responde `409`. El contrato no se
  regenera al cambiar los miembros (decisión D4).
- **Tabla nueva `GROUP_CONTRACT`** (grupo, `c_C`, `VI_C`, `w_C,G`, `VI_w`,
  versión `v`, `h_C` y fecha). Borrar el grupo borra su contrato.
- **Lectura para los miembros**:
  `GET /api/private/groups/:groupId/contract`. Quien no es miembro, o pide el
  contrato de un grupo que no lo tiene, recibe `404`.
- **Descarga**: en «Mis grupos», cada miembro (también el administrador)
  pulsa «Descargar contrato». El navegador abre `K_C` con `K_G`, descifra el
  contrato, comprueba que su SHA-256 coincide con `h_C`, lo descarga como
  `contrato-grupo-<G>.md` y muestra la huella `h_C` para poder comparar
  copias.
- **Los listados de grupos indican si hay contrato** (`hasContract`), sin
  ningún dato del contrato.
- **La clave de un grupo recién creado se queda en la sesión** del
  administrador como `CryptoKey` no exportable, para cifrar el contrato sin
  volver a iniciar sesión. De paso, permite crear tarjetas en ese grupo sin
  volver a entrar.
- **La semilla** genera el contrato del grupo «Viajes de empresa».
- Script `scripts/contrato-grupo.mjs` para reproducir el ejemplo con valores
  reales de `docs/criptografia-implementada.md`.

## Capabilities

### New Capabilities

- `contrato-grupo`: plantilla y relleno seguro, cifrado con `K_C`, envoltura
  de `K_C` con `K_G`, `h_C`, almacenamiento en `GROUP_CONTRACT`, alta única
  por el administrador creador, lectura por los miembros, comprobación de
  `h_C` y descarga.

### Modified Capabilities

- `grupos-usuarios`: se **modifican** cuatro requisitos:
  - «Grupos del administrador» y «Grupos del miembro»: cada grupo añade
    `hasContract`.
  - «Mis grupos en el cliente»: botón «Descargar contrato» y huella.
  - «Administración de grupos en el cliente»: al crear el grupo se genera
    el contrato; si falta, aparece «Generar contrato».

## Impact

- **Servidor:**
  - Migración nueva `…_create_group_contract_table.cjs`.
  - Repositorio nuevo `group-contract-repository.js` (alta con
    comprobación de creador, versión y unicidad en una transacción; lectura
    por miembro). Cambios en `group-repository.js` (`hasContract` en los
    listados).
  - Servicio nuevo `group-contract-service.js` y errores nuevos en
    `errors.js`.
  - Validación nueva en `group-contract-request.js`. Rutas nuevas en
    `admin-groups-router.js` y en `groups-router.js`.
  - Semilla `01_usuarios_demo.cjs`.
  - Tests.
- **Cliente:**
  - Módulo nuevo `client/src/security/contrato.js` (cifrado, envoltura,
    apertura, `h_C` y comprobación).
  - Módulo nuevo `client/src/contrato/plantilla.js` (texto de la plantilla y
    relleno seguro).
  - `security/claves-grupo.js`: la generación devuelve también `K_G` no
    exportable.
  - `api/groups.js`: `createContract` y `getContract`.
  - Componentes `GroupAdminPanel.jsx`, `MyGroups.jsx` y `style.css`.
  - Tests.
- **Scripts:** `scripts/contrato-grupo.mjs`.
- **Documentación:**
  - `README.md`: «Estado actual», «API» (rutas nuevas y `hasContract`),
    tablas, semilla y «Planificación».
  - `docs/primera-memoria/implementacion-y-seguridad.md`: sección nueva
    «Contrato de corresponsabilidad (paso 15)», con la justificación de los
    algoritmos y las alternativas descartadas.
  - `docs/primera-memoria/manual-de-usuario.md`: generar y descargar el
    contrato.
  - **Código criptográfico nuevo:** hay que actualizar
    `docs/criptografia-implementada.md` («Dónde está el código», operación
    paso a paso, ejemplo con valores reales y «Qué es provisional»).
  - `docs/glosario-simbolos-diagramas.md`: `K_C`, `c_C`, `w_C,G`, `h_C` y sus
    AAD.
  - Diagrama nuevo `docs/diagrama-secuencia-contrato.md`.
  - Código explicado `docs/codigo-explicado/paso-15-contrato.md`.
  - Revisión criptográfica `docs/revisiones/paso-15-revision-criptografica.md`.
  - `docs/roadmap-tarjetas-grupo.md`: paso 15 hecho.
- **Dependencias:** ninguna nueva (Web Crypto).

**Security:**
- **Conocimiento cero.** El servidor guarda `c_C`, `w_C,G` y `h_C`. No
  conoce `K_G` ni `K_C`, así que no puede leer el contrato. Solo comprueba
  formas y tamaños.
- **`h_C` en claro.** El servidor ve el resumen. El contrato no lleva datos
  secretos: solo el nombre del grupo, los miembros, el administrador y la
  fecha, que el servidor ya conoce. Un servidor podría confirmar una
  conjetura sobre el texto, pero no aprendería nada que no sepa ya. Se
  documenta.
- **Autorización.** Crear exige ser administrador y el creador del grupo,
  comprobado en el servidor. Leer exige ser miembro. Un grupo ajeno responde
  `404`, igual que uno inexistente. El contrato no se puede sustituir
  (`409`).
- **Integridad.**
  - El AAD de `c_C` lleva el grupo, y el de `w_C,G` el grupo y la versión
    de `K_G`.
  - Los prefijos `contrato:` y `tarjeta:` separan la envoltura del
    contrato de las de las tarjetas, aunque las dos usan `K_G`.
  - Al descifrar, el navegador comprueba `h_C`.
  - Un servidor malicioso no puede alterar el contrato sin que falle GCM,
    aunque sí puede ocultarlo. La firma del administrador queda para la
    fase siguiente.
- **Inyección.**
  - Los nombres y correos se insertan como texto, en una sola pasada (un
    nombre que contenga `{{fecha}}` no se sustituye) y con los caracteres
    de Markdown escapados, para que no se conviertan en enlaces o títulos
    al abrir el `.md`.
  - El panel nunca interpreta el contrato como HTML.
- **Exposición de datos.** El contrato en claro solo existe en la memoria del
  navegador mientras se descarga. No va a la consola, al almacenamiento ni a
  la URL. El objeto `blob:` se revoca nada más usarlo.
- **Entrada.** Forma, tamaños y base64 estricto de cada campo, versión entera
  y sin campos de más, todo validado en el servidor, que responde `400` sin
  guardar nada.
