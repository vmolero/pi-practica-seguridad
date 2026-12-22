# Revisión criptográfica del paso 15: contrato de corresponsabilidad

Tarea 7.6 del cambio `paso-15-contrato`. Como en los pasos 10, 11, 13 y 14,
la parte criptográfica la ha implementado Claude y la revisión la hace Claude,
con el objetivo de que quede documentada y justificada. Fecha: 22-dic-2026.

**Conclusión: aprobada.** El diseño y la implementación cumplen la spec nueva
`contrato-grupo` y los cuatro requisitos modificados de `grupos-usuarios`.

La revisión ha dado lugar a un cambio en el código, con su test, y a dos
correcciones del cambio OpenSpec (ver [Hallazgos](#4-hallazgos)):

- **H1 (corregido):** el relleno de la plantilla no quitaba los controles de
  dirección del texto (bidi). Un nombre con U+202E podía hacer que el
  contrato descargado se viera en otro orden.
- **H2 (corregido durante la implementación):** el panel de administración
  seguía usando el valor de retorno antiguo de `envolverClaveParaMiembros`.
- **H9 (corregido):** el diseño describía `generarClaveGrupo` y `hasContract`
  de forma distinta a como quedaron, y el delta de `grupos-usuarios` omitía
  un escenario.

Ningún hallazgo permite al servidor, ni a quien lea la base de datos,
obtener `K_G`, `K_C` ni el texto del contrato.

## 1. Alcance y método

| Qué se revisa | Ficheros |
|---|---|
| Plantilla y relleno | `client/src/contrato/plantilla.js` |
| Cifrar, envolver, abrir y comprobar | `client/src/security/contrato.js` |
| `K_G` del grupo recién creado | `client/src/security/claves-grupo.js` (`generarClaveGrupoYClave`) |
| Envío, lectura y descarga | `client/src/api/groups.js`, `client/src/components/GroupAdminPanel.jsx`, `client/src/components/MyGroups.jsx` |
| Validación del alta | `server/src/infrastructure/http/group-contract-request.js`, `base64.js` |
| Autorización, versión, unicidad y lectura | `server/src/application/group-contract-service.js`, `server/src/infrastructure/database/group-contract-repository.js`, `group-repository.js` (`hasContract`), `server/src/domain/contract.js` |
| Rutas | `server/src/infrastructure/http/admin-group-contract-router.js`, `admin-groups-router.js`, `groups-router.js` |
| Almacenamiento | `server/migrations/20261222120000_create_group_contract_table.cjs` |
| Semilla y script | `server/seeds/01_usuarios_demo.cjs`, `scripts/contrato-grupo.mjs` |
| Documentación | Sección «Contrato de corresponsabilidad (paso 15)» de `docs/primera-memoria/implementacion-y-seguridad.md` |

Método:

1. Lectura del código contra las specs y el diseño (D1 a D8).
2. Ejecución de los tests: servidor 429 y cliente 146, todos en verde.
3. Experimentos con la base de datos de desarrollo (con copia previa), el
   servidor de desarrollo y el script, que se repiten con los comandos del
   [apartado 6](#6-reprodúcelo-tú).
4. Búsqueda en el diff de `console`, `localStorage`, `sessionStorage`,
   portapapeles y `dangerouslySetInnerHTML`: ninguna aparición en los
   ficheros del cliente del paso.

## 2. Lista de comprobación

| # | Comprobación | Resultado | Evidencia |
|---|---|---|---|
| 1 | `K_C`, `VI_C` y `VI_w` salen de un generador criptográfico; 256, 96 y 96 bits | ✅ | `crypto.getRandomValues` (`contrato.js:90`, `:93`, `:97`) |
| 2 | `c_C` y `w_C,G` son AES-256-GCM con etiqueta de 128 bits | ✅ | `gcm(...)` con `tagLength: 128` (`:67`); tests de tamaños: `c_C = n + 16`, `w_C,G = 48` |
| 3 | Un VI distinto por operación y por clave | ✅ | `ivC` para `K_C` y `ivW` para `K_G`, generados dentro de cada llamada; test «dos cifrados del mismo contrato: todo distinto salvo h_C» |
| 4 | El AAD de `c_C` ata el contrato al grupo | ✅ | `aadContrato` = `"contrato:<G>"`; test «falla con otro grupo»; script `--grupo-mal` |
| 5 | El AAD de `w_C,G` ata la envoltura al grupo y a la versión de `K_G` | ✅ | `aadEnvolturaContrato` = `"contrato:<G>:v<v>"`; test «falla con otra versión»; script `--version-mal`; servidor `409` con versión 2 |
| 6 | Separación de dominios con las tarjetas de grupo | ✅ | Prefijo `contrato:` frente a `tarjeta:`; test «una envoltura de tarjeta (w_t,G) no se abre como la del contrato» y su equivalente HTTP |
| 7 | Grupo, versión y tamaño se validan antes de generar `K_C` | ✅ | `:84-88`; test «con una versión o un grupo no válidos no genera K_C ni cifra nada» (cuenta llamadas a `getRandomValues`) |
| 8 | Los bytes de `K_C` se borran también si algo falla | ✅ | `finally { raw.fill(0) }` (`:108`); test «borra los bytes de K_C aunque falle la envoltura» |
| 9 | La copia exportable de `K_C` solo existe dentro de `cifrarContrato` | ✅ | Variable local `exportable` con uso `encrypt`; no se devuelve ni se guarda |
| 10 | Abierta, `K_C` no es exportable y solo descifra | ✅ | `unwrapKey(…, 'AES-GCM', false, ['decrypt'])` (`:131-134`); test «K_C abierta no es exportable» |
| 11 | `h_C = SHA-256(contrato)` y se comprueba al abrir | ✅ | `resumen(claro)`; `:136`; tests «h_C es SHA-256 del texto» y «falla si h_C no es el de ese contrato» |
| 12 | Tamaños y base64 comprobados antes de abrir; UTF-8 estricto | ✅ | `:127-130`; `TextDecoder(..., { fatal: true })` (`:26`); test «datos ausentes, base64 roto o tamaños distintos» |
| 13 | Cualquier fallo es el mismo error, sin causa ni texto parcial | ✅ | `catch { throw new ContratoError() }` (`:138-139`); el texto solo se devuelve tras comprobar `h_C` |
| 14 | Dos miembros con la misma `K_G` leen lo mismo | ✅ | Test con dos usuarios reales (`generarClavesUsuario`, `abrirClaveGrupo`); e2e: el empleado abre el contrato que cifró el administrador y es idéntico |
| 15 | `K_G` del grupo nuevo, no exportable, en la sesión | ✅ | `generarClaveGrupoYClave` importa con `extractable = false` antes de `raw.fill(0)` (`claves-grupo.js:68-71`); test de `generarClaveGrupoYClave`; `clearSession()` la borra |
| 16 | El relleno no deja alterar la estructura ni el orden visible | ✅ tras H1 | `textoSeguro`: control, separadores y bidi → espacio; Markdown escapado; una sola pasada; 12 tests en `plantilla.test.js` |
| 17 | El contrato no incluye datos de tarjetas | ✅ | La plantilla solo tiene los campos `grupo`, `miembros`, `administrador` y `fecha`; test «la plantilla solo usa los cuatro campos» |
| 18 | El servidor valida la forma exacta: lista blanca, base64 estricto, tamaños, versión entera ≥ 1 | ✅ | `group-contract-request.js`; tests de cada límite (17 y 32 784; 16 y 32 785 rechazados) |
| 19 | Solo crea el contrato el administrador creador; un empleado recibe `403` | ✅ | `requireAdmin` + `createdBy = userId` dentro de la transacción (`group-contract-repository.js`); tests HTTP y e2e `403` |
| 20 | Versión y unicidad comprobadas en la transacción; un alta simultánea no sustituye | ✅ | `:47-48`; clave primaria `groupId` traducida a `ContractExistsError` (`:61`); test «dos altas simultáneas: solo una gana» |
| 21 | Solo los miembros leen; el resto recibe el mismo `404` | ✅ | `findForMember` con `JOIN GROUP_MEMBER … andOnVal(userId)`; e2e: grupo ajeno, inexistente y `abc` → `404 «Contrato no encontrado»` |
| 22 | Los listados solo dicen si hay contrato | ✅ | `hasContract` con `EXISTS`, `Boolean(...)` en `toAdminGroup`/`toMemberGroup`; tests de `groups.test.js` |
| 23 | Ni la base de datos ni las respuestas contienen el texto en claro | ✅ | Consulta a `GROUP_CONTRACT`, también decodificando el base64: ni el nombre del grupo, ni los de los miembros, ni sus correos, ni palabras de la plantilla. Ver H7 sobre los registros |
| 24 | La descarga no deja rastro | ✅ | El texto solo va al `Blob`; URL `blob:` revocada en un `finally` (`groups.js:126`); tests: sin consola, sin `Blob` si falla la apertura, URL revocada aunque falle el clic |
| 25 | Borrar el grupo borra su contrato | ✅ | `ON DELETE CASCADE`; test de la migración; e2e: el grupo de comprobación borrado no deja fila |
| 26 | Coste aceptable | ✅ | Ver [apartado 3.5](#35-coste-medido) |
| 27 | Sin dependencias nuevas ni secretos | ✅ | Solo Web Crypto; el script imprime claves generadas para la demostración, con aviso |

## 3. Justificación de las decisiones revisadas

### 3.1 ¿Por qué una `K_C` envuelta y no cifrar con `K_G`?

Igual que en el paso 14: `K_G` conserva un único uso (`wrapKey`/`unwrapKey`),
y rotarla en el paso 16 solo exige reenvolver 32 bytes. Cifrar el contrato
con `K_G` obligaría a añadirle `encrypt`/`decrypt` y a recifrar el texto en
cada rotación.

### 3.2 ¿Por qué no envolver `K_C` con la clave pública de cada miembro?

Serían `n` envolturas RSA-OAEP en lugar de una, cada alta de miembro tendría
que añadir otra, y sería un uso nuevo de `K_U` que necesitaría su propia
etiqueta OAEP para no confundirse con `w_G,U`. `K_G` ya reparte el acceso
entre los miembros.

### 3.3 ¿Por qué dos AAD distintos?

`c_C` no necesita la versión: el contrato no cambia al rotar `K_G`, solo su
envoltura. Atar `c_C` solo al grupo permite que el paso 16 reenvuelva `K_C`
sin tocar `c_C`. La envoltura sí lleva la versión, para que una envoltura
antigua no se acepte como si fuera de la versión nueva.

### 3.4 ¿Por qué SHA-256 sin clave para `h_C`?

Tiene que poder comprobarlo cualquiera que tenga el texto, también un
tercero, y es el resumen que firmará ECDSA P-256 en la fase siguiente. Un HMAC
necesitaría una clave compartida y no serviría como prueba frente a
terceros. SHA3-256 no está en Web Crypto.

### 3.5 Coste medido

Node 24, Intel i7-8750H, 200 repeticiones tras 20 de calentamiento
(`cifrarContrato` incluye el `importKey` doble, `wrapKey` y SHA-256;
`abrirContrato`, `unwrapKey`, el descifrado y SHA-256):

| Contrato | Bytes | Cifrar | Abrir | Cuerpo JSON enviado |
|---|---|---|---|---|
| Plantilla, 2 miembros | 1 811 | 0,37 ms | 0,29 ms | 2 673 B |
| Plantilla, 50 miembros (máximo del grupo) | 3 285 | 0,38 ms | 0,23 ms | 4 641 B |
| 32 KiB (máximo admitido) | 32 768 | 1,5 ms | 2,2 ms | 43 949 B |

El cuerpo máximo cabe con margen en el límite de 100 KB de `express.json`.

## 4. Hallazgos

### H1. Controles de dirección del texto en los nombres (corregido)

`textoSeguro` sustituía los caracteres de control (`\p{Cc}`) y U+2028/U+2029,
pero no los controles de dirección (bidi), que son de la categoría `\p{Cf}`:
U+061C, U+200E, U+200F, U+202A a U+202E y U+2066 a U+2069. No pueden cambiar
la estructura del Markdown (no son saltos de línea ni caracteres de Markdown),
pero un nombre con U+202E (RLO) invierte el orden en que se **ve** el resto de
la línea en un visor. Es la técnica «Trojan Source»: el contrato podría
parecer decir algo distinto de lo que dice su `h_C`.

Corregido: `CONTROL` incluye ahora esos caracteres, que pasan a ser espacios.
Test «quita los controles de dirección (bidi) que reordenan lo que se ve».
Actualizados D4 del diseño y el requisito «Plantilla del contrato y relleno
seguro», con un escenario nuevo.

Se dejan a propósito los caracteres de anchura cero (U+200B, U+200D): no
reordenan el texto y U+200D forma parte de emojis compuestos. Ver H8.

### H2. El panel usaba el retorno antiguo de `envolverClaveParaMiembros` (corregido)

Al cambiar `envolverClaveParaMiembros` para que devuelva `{ envolturas, K_G }`
(D3), `GroupAdminPanel` seguía pasando el resultado como si fuera el array de
envolturas, y el alta de grupos habría fallado en `members.map`. Se detectó al
conectar el panel, antes de cualquier commit. Ahora desestructura
`{ envolturas, K_G }` y guarda `K_G` en la sesión.

### H3. `h_C` en claro y predecible (riesgo aceptado)

El servidor conoce todo lo que entra en la plantilla (nombre del grupo,
miembros, administrador) y puede adivinar la fecha. Puede, por tanto,
recalcular `h_C` y comprobar que el contrato es el de la plantilla. No
aprende nada que no supiera ya: el contrato no contiene secretos, y el
cifrado protege frente a terceros y deja preparada la firma. La semilla y el
script usan fecha fija, así que su `h_C` es siempre `b4d3fe92…`.

### H4. El servidor puede ocultar o reenviar el contrato (riesgo aceptado)

Un servidor malicioso puede no entregar el contrato o responder `404`. No
puede entregar uno de otro grupo (AAD) ni uno alterado (GCM y `h_C`). Si en
el paso 16 guardara envolturas antiguas, podría entregar una de otra versión,
que fallaría por el AAD. Solo la firma de la fase siguiente da una prueba de
que todos los miembros aceptaron el mismo texto. Mientras tanto, «Mis
grupos» muestra la huella para compararla por otro canal. Equivale a H3 del
paso 14.

### H5. Un administrador malicioso puede escribir lo que quiera (riesgo aceptado)

El texto lo genera el navegador del administrador. Uno malicioso puede
enviar un contrato distinto de la plantilla. Los miembros lo leen tal cual y
la huella no lo detecta, porque es la de ese texto. Equivale a H4 del paso 14.
La firma de la fase siguiente hará que cada miembro acepte expresamente el
texto que ha leído.

### H6. El contrato no se regenera al cambiar los miembros (límite conocido, D4)

Los grupos no admiten hoy altas ni bajas de miembros (paso 16), así que el
contrato coincide siempre con el grupo. Cuando las admitan, el contrato
seguirá nombrando a los miembros originales hasta que se genere uno nuevo, lo
que exige permitir un segundo contrato o versionarlo.

### H7. El manejador de errores del servidor registra el error completo (informativo; fuera de alcance)

Sigue abierto desde el paso 14: `server/src/app.js` hace
`console.error(error)` ante cualquier error no tratado, y un error de SQLite
de Knex incluye la sentencia con sus valores. En las rutas del contrato esos
valores serían `c_C`, `w_C,G` y `h_C` en base64, lo mismo que ya guarda la
base de datos; nunca el texto en claro ni claves, porque el servidor no los
tiene. Los errores esperados (clave primaria, versión, grupo ajeno) se
traducen antes. En la comprobación con el servidor de desarrollo el registro
quedó vacío. Se vuelve a señalar para decidir si el manejador debe registrar
solo el tipo de error.

### H8. Caracteres invisibles y homógrafos en los nombres (informativo)

Un nombre con caracteres de anchura cero o con letras de otro alfabeto que se
parecen a las latinas (por ejemplo, la «а» cirílica) puede hacer que dos
nombres distintos se vean iguales en el contrato. No cambia la estructura ni
el orden. El origen está en el alta de usuarios, que solo recorta espacios
(`user-request.js#parseName`). Se propone, fuera de este paso, normalizar los
nombres a NFC y rechazar caracteres `\p{Cf}` al darlos de alta.

### H9. Diseño y delta desalineados con el código (corregido)

- D3 decía que `generarClaveGrupo` devolvía `{ envolturas, K_G }`. Se
  mantiene `generarClaveGrupo` (devuelve las envolturas, como la usan la
  semilla, los scripts y los tests de los pasos 13 y 14) y se añade
  `generarClaveGrupoYClave`. Corregidos el diseño y la tarea 2.5.
- D5 decía que `hasContract` se calculaba con un `LEFT JOIN`; es una
  subconsulta `EXISTS`, con el mismo efecto. Corregidos el diseño y la tarea
  3.2.
- El delta MODIFIED de «Administración de grupos en el cliente» omitía el
  escenario «Empleado ve sus grupos» de la spec principal; `openspec
  validate --strict` lo detectó. Añadido.

### H10. Detalles sin efecto en la seguridad (informativos)

- **Revocación de la URL `blob:`** inmediatamente después de `click()`. Chrome
  y Firefox actuales inician la descarga de forma síncrona, así que funciona.
  Si algún navegador cancelara la descarga, bastaría con retrasar la
  revocación. Se comprobará en la tarea 5.4.
- **«Mis grupos» no se recarga** al crear un grupo en la misma sesión. Es
  anterior a este paso. La carga de grupos se descarta (`setGroupKeysLoad(null)`),
  así que la siguiente vez que se monte el panel lo verá.
- **«Generar contrato»** sin `K_G` en la sesión vuelve a pedir la carga de
  grupos y, si sigue sin ella, pide volver a iniciar sesión. No envía nada.

## 5. Revisión de la memoria

La sección «Contrato de corresponsabilidad (paso 15)» de
`implementacion-y-seguridad.md`:

- Usa la notación de clase y de los pasos anteriores (`K_C`, `K_G`, `VI`,
  `c_C`, `w_C,G`, `h_C`). El glosario añade los símbolos nuevos y sus AAD.
- Describe el flujo completo: alta en dos peticiones (D2), comprobaciones del
  servidor, lectura por miembro, apertura, comprobación de `h_C` y descarga.
- Justifica cada elección con sus alternativas descartadas (D1).
- Incluye «Quién conoce cada dato» y lo que el paso no protege: H3, H4, H5,
  H6 y H7.
- Actualiza «Trabajo futuro»: reenvolver `w_C,G` en el paso 16 y firmar el
  contrato.

Se completa con este documento, el
[código explicado](../codigo-explicado/paso-15-contrato.md), los
[diagramas de secuencia](../diagrama-secuencia-contrato.md) y el ejemplo con
valores reales de
[criptografia-implementada.md](../criptografia-implementada.md).

## 6. Reprodúcelo tú

Desde la raíz del repositorio, con la base de datos de desarrollo migrada y
sembrada:

```bash
# Tests: servidor 429 y cliente 146, todos en verde
npm test --workspace=server
npm test --workspace=client

# Cifrado, envoltura, apertura y h_C (imprime claves solo para la demostración)
node scripts/contrato-grupo.mjs
# Con otro grupo, otra versión o un byte cambiado, no se abre
node scripts/contrato-grupo.mjs --grupo-mal
node scripts/contrato-grupo.mjs --version-mal
node scripts/contrato-grupo.mjs --alterado

# Tamaños guardados y ausencia de texto en claro (desde server/)
cd server && node -e '
const db = require("better-sqlite3")("data/app.sqlite", { readonly: true });
const len = (x) => Buffer.from(x, "base64").length;
const rows = db.prepare("SELECT * FROM GROUP_CONTRACT").all();
for (const r of rows) console.log(r.groupId, r.keyVersion, len(r.contractIv), len(r.contractCiphertext), len(r.wrappedKey), len(r.wrappedKeyIv), len(r.hash));
const all = rows.map((r) => Object.values(r).map((v) => String(v) + Buffer.from(String(v), "base64").toString("utf8")).join("")).join("");
console.log(["Viajes", "Empleado", "empresa.com", "Cláusulas"].map((p) => p + ": " + all.includes(p)).join(", "));'
```

Resultados de esta revisión:

- Grupo 5 «Viajes de empresa» (semilla): una fila con VI 12, `c_C`
  1 876, `w_C,G` 48, `VI_w` 12 y `h_C` 32 bytes. Ninguno de los textos
  buscados aparece, ni en base64 ni decodificado.
- Contra el servidor de desarrollo:
  - el empleado lee y abre el contrato sembrado (`h_C` coincide);
  - segundo contrato al grupo sembrado → `409 «El grupo ya tiene contrato»`;
  - grupo nuevo → `201` con `hasContract: false`; el empleado envía el
    contrato → `403`; versión 2 → `409 «La clave del grupo ha cambiado»`;
    el administrador → `201`; segundo intento → `409`;
  - el empleado abre el contrato nuevo y es idéntico al que se cifró; el
    administrador lo lee con la misma huella;
  - un usuario que no es miembro → `404 «Contrato no encontrado»` para el
    grupo nuevo, el sembrado, `99999` y `abc`; sin token → `401`;
  - al borrar el grupo de comprobación, su contrato desaparece.
- La comprobación en el navegador (tarea 5.4) queda pendiente del usuario.
