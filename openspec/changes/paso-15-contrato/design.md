# Diseño: contrato de corresponsabilidad (paso 15)

## Context

- **Paso 12.** Creó los grupos: tablas `USER_GROUP` y `GROUP_MEMBER`. El
  identificador `G` es autoincremental y lo asigna el servidor.
- **Paso 13.** Añadió la clave de grupo `K_G`. Al crear el grupo, el
  navegador del administrador la genera en
  `security/claves-grupo.js#generarClaveGrupo`, la envuelve para cada
  miembro con RSA-OAEP y borra sus bytes. Cada miembro la abre en
  `api/group-keys.js#cargarClavesDeGrupos` como `CryptoKey` AES-GCM no
  exportable, con usos `wrapKey` y `unwrapKey`. Esa carga se hace **una vez
  por sesión**, así que un grupo creado durante la sesión no tiene `K_G` en
  memoria hasta el siguiente login.
- **Paso 14.** Envolvió las claves de tarjeta con `K_G`:
  `w_t,G = AES-256-GCM(K_G, VI_w, K_t, AAD = "tarjeta:<id>:v<v>")`. Su
  revisión criptográfica aceptó estos riesgos:
  - H3: el servidor puede reenviar valores antiguos;
  - H4: un administrador malicioso puede cifrar datos falsos;
  - H5: la copia exportable de `K_t` para envolverla.
- **Roadmap.** Fija la notación del contrato (`K_C`, `c_C`, `w_C,G`, `h_C`) y
  tres decisiones:
  - D3: el contrato se genera, se cifra y se descarga, pero no se firma
    todavía;
  - D4: el contrato no se regenera al cambiar los miembros;
  - el contrato no se interpreta como HTML ni incluye datos de las tarjetas.
- **Validación de nombres.** El nombre de un usuario solo se recorta de
  espacios (`user-request.js#parseName`), así que puede contener saltos de
  línea, Markdown o `{{…}}`.

## Goals / Non-Goals

**Goals:**

- Generar el contrato a partir de una plantilla, sin que los nombres puedan
  alterar su estructura.
- Cifrarlo en el navegador del administrador de forma que solo los miembros
  lo puedan leer, y guardarlo una sola vez.
- Que cada miembro lo descifre, compruebe `h_C` y lo descargue como `.md`.
- Dejar `h_C` guardado para la fase de firmas, y la versión de `K_G` para la
  rotación del paso 16.

**Non-Goals:**

- Firmar el contrato o exigir firmas para activar la tarjeta (fase
  siguiente).
- Regenerar el contrato al añadir o quitar miembros (D4, paso 16).
- Rotar `K_G` o volver a envolver `K_C` (paso 16).
- Editar el texto de la plantilla desde la interfaz.
- Mostrar el contrato renderizado como Markdown en el panel.

## Decisions

### D1. Algoritmos

```
contrato = rellenar(plantilla, { grupo, miembros, administrador, fecha })   texto UTF-8
K_C      ← getRandomValues(32)                                             AES-256
VI_C     ← getRandomValues(12)
c_C      = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:<G>")          |contrato| + 16 bytes
VI_w     ← getRandomValues(12)
w_C,G    = AES-256-GCM(K_G, VI_w, K_C, AAD = "contrato:<G>:v<v>")         48 bytes
h_C      = SHA-256(contrato)                                               32 bytes
```

- **AES-256-GCM para el contrato.** Es el mismo cifrado autenticado de las
  tarjetas (paso 10). La etiqueta de 128 bits detecta cualquier cambio en
  `c_C`, y el AAD lo ata a su grupo. El VI es aleatorio de 96 bits y nuevo en
  cada cifrado; como cada `K_C` cifra un único mensaje, no hay riesgo de
  repetir el VI.
- **Una clave propia `K_C`, envuelta con `K_G`, en vez de cifrar el contrato
  directamente con `K_G`.**
  - En la rotación del paso 16 basta con volver a envolver 32 bytes, sin
    descifrar ni volver a cifrar el contrato.
  - `K_G` mantiene sus usos `wrapKey` y `unwrapKey`; no hace falta darle
    también `encrypt` y `decrypt`.
  - Es el mismo patrón que las tarjetas, así que se revisa una sola vez.
- **Envoltura con AES-GCM (`wrapKey`), como `w_t,G`.**
  - El AAD lleva el grupo y la versión: una envoltura no se puede presentar
    en otro grupo ni en otra versión de `K_G`.
  - Los prefijos `contrato:` y `tarjeta:` separan los dos usos de `K_G`: una
    `w_t,G` no se abre como si fuera `w_C,G`, aunque las dos estén cifradas
    con la misma clave.
  - Igual que en el paso 14 (H5), `K_C` se importa como exportable solo para
    `wrapKey`, y sus bytes se borran en un `finally`.
  - Al abrirla, `unwrapKey` devuelve `K_C` no exportable y con el único uso
    `decrypt`.
- **SHA-256 para `h_C`**, calculado sobre los bytes UTF-8 del contrato en
  claro.
  - Lo ofrece Web Crypto, igual en el navegador y en Node.
  - Es el resumen que firmará ECDSA P-256 en la fase siguiente (D3).
  - Al descifrar, el navegador lo vuelve a calcular y lo compara con el
    guardado.
- **Alternativas descartadas:**
  - **Cifrar el contrato directamente con `K_G`:** obligaría a recifrar el
    contrato en cada rotación y a ampliar los usos de `K_G`.
  - **Envolver `K_C` con RSA-OAEP para cada miembro:** serían n envolturas en
    lugar de una, y cada alta de miembro tendría que volver a hacerlas.
    Además, sería un uso nuevo de `K_U` que necesitaría su propia etiqueta
    OAEP. `K_G` ya resuelve el reparto.
  - **AES-KW (RFC 3394):** no admite datos asociados, así que la envoltura no
    quedaría atada al grupo ni a la versión.
  - **AES-CBC con HMAC:** son dos claves y dos operaciones para conseguir lo
    que GCM ya da.
  - **ChaCha20-Poly1305:** Web Crypto no lo ofrece.
  - **SHA3-256 para `h_C`:** Web Crypto no lo ofrece, y la firma ECDSA de la
    fase siguiente usa SHA-256.
  - **HMAC para `h_C`:** necesita una clave, y `h_C` tiene que poder
    comprobarlo cualquiera que tenga el contrato, también un tercero.
  - **Firmar ya el contrato:** queda para la fase siguiente (D3).

### D2. El contrato se envía después de crear el grupo

El AAD necesita `G`, y `G` lo asigna el servidor. Por eso el alta se hace en
dos peticiones:

1. `POST /api/private/admin/groups`: crea el grupo, como hasta ahora.
2. `POST /api/private/admin/groups/:G/contract`: con el `G` devuelto, el
   navegador genera el contrato y lo envía.

Si la segunda petición falla, el grupo queda sin contrato y el panel del
creador muestra «Generar contrato», que repite solo el segundo paso. Lo mismo
sirve para los grupos anteriores a este paso. El servidor no admite un
segundo contrato para el mismo grupo: la clave primaria es `groupId` y
responde `409 «El grupo ya tiene contrato»`.

Alternativas:

- **Un identificador generado en el cliente** (UUID) para el grupo o para el
  contrato, enviado en la misma petición. Cambia la clave primaria de
  `USER_GROUP` o deja el AAD sin el grupo real, y obliga a rehacer las rutas
  de los pasos 12 a 14. No compensa.
- **Una sola petición con el contrato sin `G` en el AAD.** Pierde la
  vinculación al grupo.

El precio de las dos peticiones es que un grupo puede quedar un momento sin
contrato. No es un riesgo de seguridad: sin contrato no se revela nada, y la
fase de firmas exigirá que exista.

### D3. `K_G` del grupo recién creado en la sesión

La función nueva `generarClaveGrupoYClave` importa `K_G` como `CryptoKey`
AES-GCM no exportable, con usos `wrapKey` y `unwrapKey`, **antes** de borrar
los bytes, y devuelve `{ envolturas, K_G }`. `envolverClaveParaMiembros`
devuelve lo mismo. `generarClaveGrupo` se mantiene y devuelve solo las
envolturas, para no cambiar a quien ya la usa (semilla, scripts y tests de
los pasos 13 y 14).

Tras el alta, `GroupAdminPanel` guarda `K_G` con `setGroupKey(G, K_G)` y la
usa para el contrato. `clearSession()` la borra como a las demás. Así el
administrador no tiene que volver a iniciar sesión para generar el contrato
ni para crear tarjetas en el grupo nuevo.

La carga de grupos de la sesión (`cargarClavesDeGrupos`) se descarta tras el
alta, para que «Mis grupos» y «Mis tarjetas» vean el grupo nuevo en la
siguiente carga.

### D4. Plantilla y relleno seguro

La plantilla vive en `client/src/contrato/plantilla.js` como una cadena
exportada (`PLANTILLA_CONTRATO`), para que el navegador, la semilla y el
script la usen igual. Es Markdown con un texto legal básico y los campos
`{{grupo}}`, `{{miembros}}`, `{{administrador}}` y `{{fecha}}`.

`rellenarContrato({ grupo, miembros, administrador, fecha })`:

1. **Neutraliza cada valor:**
   - sustituye por un espacio los saltos de línea, los tabuladores y los
     caracteres de control (`\p{Cc}`, más los separadores U+2028 y U+2029)
     y los controles de dirección del texto (U+061C, U+200E, U+200F,
     U+202A a U+202E y U+2066 a U+2069; hallazgo H1 de la revisión);
   - colapsa los espacios repetidos;
   - escapa con `\` los caracteres de Markdown
     `` \ ` * _ { } [ ] < > ( ) # ! | ~ & ``.

   Así, un nombre no puede abrir un título, un enlace, una imagen, HTML ni un
   campo `{{…}}`, ni hacer que el texto se vea en otro orden.
2. **Sustituye los campos en una sola pasada**, con
   `replace(/\{\{(\w+)\}\}/g, …)`. Un valor que contenga `{{fecha}}` ya está
   escapado, y además nunca se vuelve a procesar. Un campo desconocido lanza
   un error, para no dejar `{{…}}` sin rellenar.
3. **Formatea los campos:**
   - `{{miembros}}`: una línea `- Nombre (correo)` por miembro, ordenada por
     id;
   - `{{administrador}}`: `Nombre (correo)`;
   - `{{fecha}}`: la fecha larga en español
     (`Intl.DateTimeFormat('es-ES', { dateStyle: 'long' })`), que se recibe
     como parámetro para que los tests y la semilla sean reproducibles.

El texto resultante se descarga tal cual. En el panel nunca se renderiza:
solo se muestran la huella y el botón de descarga.

### D5. Almacenamiento

Tabla nueva `GROUP_CONTRACT`:

| Columna | Tipo | Notas |
|---|---|---|
| `groupId` | entero, PK, FK → `USER_GROUP.id` `ON DELETE CASCADE` | Un contrato por grupo. |
| `contractIv` | texto, no nulo | `VI_C`, 12 bytes en base64. |
| `contractCiphertext` | texto, no nulo | `c_C`, de 17 a 32 784 bytes en base64. |
| `wrappedKey` | texto, no nulo | `w_C,G`, 48 bytes. |
| `wrappedKeyIv` | texto, no nulo | `VI_w`, 12 bytes. |
| `keyVersion` | entero, no nulo | Versión de `K_G` con la que se envolvió `K_C`. |
| `hash` | texto, no nulo | `h_C`, 32 bytes. |
| `createdAt` | fecha | |

El contrato en claro admite como máximo **32 KiB**, de modo que `c_C` mide
como mucho 32 768 + 16 bytes y cabe de sobra en el límite de 100 KB de
`express.json`. Con 50 miembros de nombre y correo largos, el contrato ronda
los 20 KiB.

### D6. API

**`POST /api/private/admin/groups/:groupId/contract`**

- Va detrás de `requireAdmin` y en un subrouter montado antes de
  `express.json`, igual que las tarjetas del paso 14, con sus propios
  mensajes.
- Cuerpo:
  `{ "contract": { "iv", "ciphertext" }, "wrappedKey", "wrappedKeyIv", "keyVersion", "hash" }`,
  sin campos de más y en base64 estricto con los tamaños de D5. `keyVersion`
  es un entero ≥ 1.
- En una transacción:
  1. el grupo existe y lo creó quien pregunta; si no, `404 «Grupo no
     encontrado»`;
  2. `keyVersion` es la actual; si no, `409 «La clave del grupo ha
     cambiado»`;
  3. no hay contrato; si lo hay, `409 «El grupo ya tiene contrato»`;
  4. `INSERT`.
- `201` con `{ groupId, hash, keyVersion, createdAt }`.
- Un cuerpo mal formado responde `400 «Datos de contrato no válidos»`.

**`GET /api/private/groups/:groupId/contract`**

- Para cualquier usuario autenticado que sea miembro del grupo.
- `200` con
  `{ groupId, contract: { iv, ciphertext }, wrappedKey, wrappedKeyIv, keyVersion, hash, createdAt }`.
- Responden `404 «Contrato no encontrado»`, sin distinguir el caso:
  - un usuario que no es miembro;
  - un grupo inexistente;
  - un grupo sin contrato;
  - un id no válido.

**Listados.** `GET /api/private/groups` y `GET /api/private/admin/groups`
añaden `hasContract` (booleano) a cada grupo. Se calcula con una subconsulta
`EXISTS (SELECT 1 FROM GROUP_CONTRACT WHERE groupId = USER_GROUP.id)`, sin
leer columnas del contrato. (Un `LEFT JOIN` serviría igual; `EXISTS` no
cambia el número de filas de los listados, que ya agrupan miembros.)

### D7. Descarga y huella en el cliente

`descargarContrato(groupId)` en `api/groups.js`:

1. Pide el contrato y toma `K_G` de la sesión.
2. Llama a `abrirContrato(K_G, datos)` de `security/contrato.js`, que abre
   `K_C`, descifra `c_C`, recalcula `SHA-256` y lo compara con `hash`.
   Cualquier fallo lanza `ContratoError («No se ha podido abrir el
   contrato.»)` sin distinguir la causa.
3. Crea un `Blob` `text/markdown;charset=utf-8` y lo descarga con un enlace
   temporal `contrato-grupo-<G>.md`.
4. Revoca la URL `blob:` y descarta la cadena.

«Mis grupos» muestra:

- «Descargar contrato» si `hasContract`;
- «Sin contrato» si no lo hay;
- tras una descarga correcta, la huella `h_C` en hexadecimal, en grupos de
  4 caracteres, para comparar copias.

No se usa el portapapeles ni el almacenamiento, y nada va a la consola.

### D8. Semilla y script

- **Semilla.** `01_usuarios_demo.cjs` genera el contrato de «Viajes de
  empresa» con los mismos módulos del cliente y una fecha fija.
- **Script.** `scripts/contrato-grupo.mjs` reproduce la operación con valores
  reales para `docs/criptografia-implementada.md`.
  - `--grupo-mal`: abre `w_C,G` con otro `G` y falla.
  - `--version-mal`: abre `w_C,G` con otra versión y falla.
  - `--alterado`: cambia un byte de `c_C` y falla.
  - Avisa de que imprime claves solo para la demostración.

## Consideraciones de seguridad

- **Amenazas que mitiga:**
  - **Lectura por el servidor o por quien robe la base de datos.** Solo ven
    `c_C`, `w_C,G` y `h_C`; no tienen `K_G` ni `K_C`.
  - **Mover o mezclar envolturas.** El AAD con el grupo, la versión y el
    prefijo de uso lo impide.
  - **Alterar el contrato.** Falla la etiqueta GCM y además la comprobación
    de `h_C`.
  - **Inyección en la plantilla.** Ver D4.
- **Amenazas que no mitiga:**
  - **Ocultar o reenviar el contrato.** Un servidor malicioso puede no
    entregarlo, o entregar el de otra versión si en el paso 16 guardara la
    antigua. Solo la firma de la fase siguiente lo resuelve, igual que H3 del
    paso 14.
  - **Un administrador malicioso** puede escribir lo que quiera en el
    contrato, igual que H4 del paso 14.
  - **`h_C` en claro.** El servidor puede confirmar una conjetura sobre el
    texto, pero todo lo que contiene (grupo, miembros, administrador, fecha)
    ya lo sabe.
  - **Longitud del contrato.** Se deduce del tamaño de `c_C`, que revela
    aproximadamente cuánto miden los nombres. No se rellena, porque el
    servidor ya conoce los nombres.
  - **Miembros desactualizados.** Tras una alta o una baja, el contrato sigue
    nombrando a los miembros originales (D4).
- **Gestión de secretos:**
  - `K_C` solo existe en el navegador: como bytes durante el alta, que se
    borran, y como `CryptoKey` no exportable al leer.
  - `K_G` del grupo nuevo se queda en la memoria de la sesión, no
    exportable, y `clearSession()` la borra.
  - Ninguna clave va a los logs, al almacenamiento ni a la URL.
- **Autorización y aislamiento:**
  - El alta requiere administrador y creador, y se comprueba dentro de la
    transacción.
  - La lectura requiere ser miembro, y se comprueba con un `JOIN` a
    `GROUP_MEMBER` en la misma consulta.
  - Un grupo ajeno responde igual que uno inexistente (`404`).
- **Validación de entradas.**
  - Base64 estricto, tamaños exactos (VI 12, `w_C,G` 48, `h_C` 32) o con
    rango (`c_C` de 17 a 32 784), `keyVersion` entera positiva y sin campos
    de más.
  - Los ids de la ruta se validan como enteros positivos.
- **Datos sensibles en logs.** H7 del paso 14 sigue abierto: el manejador
  final de `app.js` registra el error completo, que con SQLite puede incluir
  la consulta con los valores cifrados. No incluye claves ni el contrato en
  claro. No se cambia en este paso; se vuelve a señalar en la revisión.

## Risks / Trade-offs

- **El grupo queda sin contrato si falla la segunda petición** → el botón
  «Generar contrato» lo repite, y el estado se ve en ambos paneles.
- **El escapado de Markdown deja `\` visibles en el texto plano** → se acepta
  porque prima la seguridad al abrir el `.md`. En la memoria se explica con
  un ejemplo.
- **GFM convierte en enlace un texto como `https://…` dentro de un nombre** →
  no se puede ocultar ni cambiar su destino, porque `[`, `]`, `(` y `)` están
  escapados. Se acepta y se documenta.
- **`generarClaveGrupo` cambia lo que devuelve** → se actualizan sus tests y
  los de `envolverClaveParaMiembros`. No tiene otros usuarios.

## Migration Plan

1. La migración crea `GROUP_CONTRACT` sin tocar datos. Su `down` la borra.
2. Los grupos que ya existen quedan con `hasContract: false`, y su creador
   puede generar el contrato desde el panel.
3. Para la base de datos de desarrollo: copia previa, `migrate:latest` y
   volver a sembrar, para que «Viajes de empresa» tenga contrato.

## Open Questions

Ninguna que bloquee. La redacción exacta del texto legal la puede ajustar el
equipo en `plantilla.js` sin tocar la criptografía, pero `h_C` cambia con
cada versión del texto.
