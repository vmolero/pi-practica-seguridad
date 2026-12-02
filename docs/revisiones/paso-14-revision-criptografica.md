# Revisión criptográfica del paso 14: tarjetas de grupo y vista en claro

Tarea 7.6 del cambio `paso-14-tarjetas-grupo`. Como en los pasos 10, 11 y 13,
la parte criptográfica la ha implementado Claude y la revisión la hace Claude,
con el objetivo de que quede documentada y justificada. Fecha: 02-dic-2026.

**Conclusión: aprobada.** El diseño y la implementación cumplen la spec nueva
`tarjetas-grupo` y la spec `panel-tarjetas` modificada.

La revisión ha dado lugar a dos cambios en el código, con sus tests, y a una
corrección de la documentación (ver [Hallazgos](#4-hallazgos)):

- **H1 (corregido):** un descifrado de la vista en claro que terminaba
  después de «Ocultar» o de pedir otra tarjeta se mostraba igualmente.
  Corregido en `CardDashboard.jsx` con un contador de peticiones.
- **H2 (corregido):** `cifrarTarjetaGrupo` generaba `K_t` y cifraba los
  valores antes de comprobar la versión. Ahora la comprueba primero.
- **H9 (corregido):** el diseño y las tareas citaban funciones con otros
  nombres.

Ningún hallazgo permite al servidor, ni a quien lea la base de datos,
obtener `K_G`, `K_t` ni los datos de una tarjeta.

## 1. Alcance y método

| Qué se revisa | Ficheros |
|---|---|
| Cifrar, envolver, abrir y descifrar | `client/src/security/tarjetas-cifradas.js` (funciones del paso 14) |
| Carga de `K_G` y uso desde el panel | `client/src/api/group-keys.js`, `client/src/api/session.js`, `client/src/api/cards.js` |
| Vista en claro | `client/src/components/CardDashboard.jsx` |
| Validación del alta | `server/src/infrastructure/http/group-card-request.js`, `card-request.js`, `base64.js` |
| Autorización, versión y transacción | `server/src/application/group-card-service.js`, `card-service.js`, `server/src/infrastructure/database/group-card-repository.js`, `group-repository.js`, `server/src/domain/card.js` |
| Rutas | `server/src/infrastructure/http/admin-group-cards-router.js`, `admin-groups-router.js` |
| Almacenamiento | `server/migrations/20261202120000_create_group_card_table.cjs` |
| Semilla y script | `server/seeds/01_usuarios_demo.cjs`, `scripts/tarjeta-grupo.mjs` |
| Documentación | Sección «Tarjetas de grupo (paso 14)» de `docs/primera-memoria/implementacion-y-seguridad.md` |

Método:

1. Lectura del código contra las specs y el diseño (D1 a D8).
2. Ejecución de los tests: servidor 386 y cliente 108, todos en verde.
3. Experimentos con la base de datos de desarrollo, el servidor de
   desarrollo y el script, que se repiten con los comandos del
   [apartado 6](#6-reprodúcelo-tú).

## 2. Lista de comprobación

| # | Comprobación | Resultado | Evidencia |
|---|---|---|---|
| 1 | `K_t` y `VI_w` salen de un generador criptográfico; 256 y 96 bits | ✅ | `crypto.getRandomValues` (`tarjetas-cifradas.js:197` y `:201`) |
| 2 | La envoltura es AES-256-GCM con etiqueta de 128 bits y mide 48 bytes | ✅ | `algoritmoEnvoltura` con `tagLength: 128`; test «envuelve K_t en 48 bytes con un VI de 12»; base de datos: `w 48 iv 12` en las dos tarjetas del grupo 4 |
| 3 | El VI de la envoltura es nuevo en cada alta y distinto del de cada valor | ✅ | Se genera dentro de `cifrarTarjetaGrupo`, después de cifrar los valores, que generan el suyo cada uno |
| 4 | El AAD ata la envoltura al id (en minúsculas) y a la versión | ✅ | `aadEnvolturaGrupo`; tests «el AAD de la envoltura es…», «una envoltura movida a otra tarjeta no se abre» y «una envoltura de otra versión no se abre»; script `--id-mal` y `--version-mal` |
| 5 | Separación de dominios con el paso 10 y el paso 15 | ✅ | Prefijo `tarjeta:`; tamaños distintos (48 frente a 256 bytes); test «una w_U del paso 10 no se abre como w_t,G» |
| 6 | Una versión no válida no produce nada | ✅ tras H2 | `aadEnvolturaGrupo` antes de generar `K_t` (`tarjetas-cifradas.js:196`); test «con una versión no válida no genera K_t ni cifra nada» |
| 7 | Los valores se cifran con el código del paso 10 sin cambios | ✅ | `cifrarValores` y `descifrarValores`; tamaños 35, 23 y 20 bytes en la base de datos |
| 8 | Los bytes de `K_t` se sobrescriben también si algo falla | ✅ | `finally { raw.fill(0) }` (`:206`); test «borra los bytes de K_t al terminar, también si falla la envoltura» |
| 9 | La copia exportable de `K_t` solo existe dentro de `cifrarTarjetaGrupo` | ✅ | Variable local `exportable` con uso `encrypt` (`:202`); no se devuelve ni se guarda |
| 10 | Abierta, `K_t` no es exportable y solo cifra y descifra | ✅ | `unwrapKey(…, 'AES-GCM', false, ['encrypt', 'decrypt'])` (`:221-223`); test «la K_t abierta no es exportable…»; script: `exportable = false` |
| 11 | Tamaños comprobados antes de abrir | ✅ | `:220`; test «envolturas de tamaño incorrecto no se aceptan» |
| 12 | Cualquier fallo es el mismo error, sin causa ni datos parciales | ✅ | `catch { throw new TarjetaCifradaError() }`; `descifrarValores` lanza antes de devolver; tests de `K_G` de otro grupo y byte cambiado en envoltura, VI o valor |
| 13 | Dos miembros con la misma `K_G` descifran lo mismo | ✅ | Test con `generarClaveGrupo` + `abrirClaveGrupo` para dos miembros; e2e: el empleado descifra las dos tarjetas del grupo de la semilla |
| 14 | `K_G` se abre una vez por sesión y desaparece al cerrarla | ✅ | `cargarClavesDeGrupos` (promesa en `session.js`, descartada en `clearSession`); tests en `group-keys.test.js` y `session.test.js`; se mantiene la protección H1 del paso 13 |
| 15 | El servidor valida la forma exacta: lista blanca, UUID v4, tamaños, base64 estricto, versión entera ≥ 1 | ✅ | `group-card-request.js`; `group-card-request.test.js` |
| 16 | Solo escribe el creador del grupo, comprobado en servicio **y** repositorio | ✅ | `findGroupCreatedBy` en el servicio; `createdBy = userId` dentro de la transacción y en `cardsOfCreatedGroup`; tests «grupo ajeno aunque se sea miembro» → `404` |
| 17 | La versión se compara dentro de la transacción del alta | ✅ | `group-card-repository.js:117-120`; test HTTP con versión forzada → `409`; e2e → `409 «La clave del grupo ha cambiado»` |
| 18 | Nada a medias si algo falla | ✅ | `CARD` y `GROUP_CARD` en la misma transacción; tests de id repetido y versión sin filas nuevas |
| 19 | Las rutas personales no escriben tarjetas de grupo y no revelan su existencia | ✅ | `card-service.js:21`: `403` para miembros, `404` para el resto; tests HTTP de `PATCH` y `DELETE`; e2e `403` |
| 20 | Cada usuario solo recibe tarjetas de sus grupos | ✅ | `listForMember` con `andOnVal('GROUP_MEMBER.userId', …)`, parametrizado; test «grupo ajeno invisible» |
| 21 | La respuesta es una lista blanca, sin `createdBy` ni envolturas de `K_G` | ✅ | `toGroupCard` (`card.js:86-98`); `card.test.js` |
| 22 | Borrar el grupo no deja valores cifrados huérfanos | ✅ | `removeCreatedBy` en transacción con `deleteCardsOfCreatedGroup`; test HTTP; `down` de la migración |
| 23 | Ni la base de datos ni los registros contienen datos en claro | ✅ | Consulta a `CARD` y `GROUP_CARD`: ni `5555555555554444`, ni `06/2029`, ni `4111111111111111`. Ver H7 sobre los registros |
| 24 | La vista en claro no deja rastro | ✅ | Búsqueda en el diff: sin `console`, `localStorage`, `sessionStorage` ni portapapeles en el cliente; los datos solo en el estado `revealed` |
| 25 | La vista en claro se oculta en todos los casos previstos | ✅ tras H1 | Temporizador, «Ocultar», otra «Ver datos», editar, eliminar, `visibilitychange` y desmontaje; contador `revealRequest` para descifrados tardíos |
| 26 | Coste aceptable | ✅ | Medido en Node 22: cifrar 100 tarjetas de grupo, 66 ms; descifrar 100, 52 ms |
| 27 | Sin dependencias nuevas ni secretos | ✅ | Solo Web Crypto; el script imprime claves generadas para la demostración, con aviso |

## 3. Justificación de las decisiones revisadas

### 3.1 ¿Por qué envolver `K_t` con `K_G` y no cifrar los valores con `K_G`?

Con una `K_t` por tarjeta, rotar `K_G` (paso 16) solo exige reenvolver 48
bytes por tarjeta, y los valores no se tocan. Además `K_G` mantiene un único
uso, envolver claves, como dejó fijado el paso 13 (usos `wrapKey` y
`unwrapKey`, sin `encrypt` ni `decrypt`). Envolverla con la clave pública de
cada miembro, en cambio, costaría un RSA por miembro y por tarjeta y obligaría
a reenvolver todas las tarjetas en cada alta de miembro (D1 del roadmap).

### 3.2 ¿Por qué AES-GCM y no AES-KW?

AES-KW (RFC 3394) es el algoritmo clásico para envolver claves, y no
necesita VI. Pero es determinista y **no admite datos asociados**: no puede
atar la envoltura a la tarjeta ni a la versión de `K_G`. Con AES-KW, un
servidor malicioso podría poner la `w_t,G` de la tarjeta A en la fila de la
tarjeta B. El miembro abriría la `K_t` de A y, al descifrar los valores de B,
fallaría el AAD `"<id>:<campo>"`. Habría que depender de esa segunda capa.
Con GCM la envoltura ya se rechaza por sí sola. Web Crypto ofrece las dos
opciones con `wrapKey`, así que no hay coste extra.

### 3.3 ¿Es seguro un VI aleatorio de 96 bits con una clave compartida?

`K_G` envuelve claves desde navegadores distintos y no hay contador común,
así que un VI determinista no es posible sin coordinar a los clientes. Con
VI aleatorios de 96 bits, NIST SP 800-38D limita el uso a 2³² cifrados por
clave para mantener la probabilidad de colisión por debajo de 2⁻³². Un grupo
hará unos pocos miles de envolturas, y la rotación del paso 16 reinicia la
cuenta. Los valores usan su propia `K_t`, con aún menos cifrados.

### 3.4 ¿Por qué el AAD no incluye el id del grupo?

No hace falta. Una envoltura hecha con la `K_G` de un grupo no se abre con
la `K_G` de otro (test «la K_G de otro grupo no la abre»). Si el servidor
mueve una tarjeta a otro grupo, el navegador usa la `K_G` de ese otro grupo
y el resultado es «Tarjeta dañada». El id de la tarjeta sí hace falta,
porque todas las tarjetas del mismo grupo comparten `K_G`.

### 3.5 ¿Por qué una copia exportable de `K_t`?

`wrapKey` exige que la clave envuelta sea `extractable`. Las alternativas
eran peores:

- Cifrar los bytes de `K_t` con `subtle.encrypt` exigiría que `K_G` tuviera
  el uso `encrypt`, y entonces podría cifrar datos.
- Usar como `K_t` de los valores una clave exportable dejaría esa propiedad
  en la clave que se usa más tiempo.

La copia exportable solo existe dentro de `cifrarTarjetaGrupo`, con el único
uso `encrypt`, y los bytes de los que sale ya los tenía la función. Ver H5.

### 3.6 ¿Por qué 30 segundos y sin portapapeles?

30 s bastan para teclear 16 dígitos y un CVV en otro formulario. Más tiempo
aumenta la exposición en una pantalla desatendida, y menos obliga a pulsar
«Ver datos» varias veces. Copiar al portapapeles sería más cómodo, pero el
portapapeles lo leen otras aplicaciones y los historiales del sistema, y
borrarlo después no es fiable desde una página web.

## 4. Hallazgos

### H1. Un descifrado tardío se mostraba después de ocultar (corregido)

**Qué pasaba.** `handleReveal` llamaba a `revealCard` y, al terminar, guardaba
el resultado en `revealed`. Si mientras tanto el usuario pulsaba «Ocultar»,
«Ver datos» en otra tarjeta o cambiaba de pestaña, el resultado del primer
descifrado llegaba después y se mostraba igualmente. Así salían datos que el
usuario ya había pedido ocultar, o los de una tarjeta distinta a la última
que había pedido.

**Corrección.** Un contador `revealRequest` (un `useRef`). `hide()` lo
incrementa; `handleReveal` guarda su valor antes de descifrar y descarta el
resultado si ha cambiado o si la pestaña está oculta (`CardDashboard.jsx`,
`handleReveal`). Lo encontró la autorrevisión de seguridad de la tarea 6.4,
antes del commit.

### H2. La versión se comprobaba después de generar `K_t` (corregido)

**Qué pasaba.** `cifrarTarjetaGrupo` generaba `K_t`, cifraba los tres valores
y solo al construir el AAD de la envoltura comprobaba la versión. Con una
versión no válida lanzaba `TypeError` y los bytes de `K_t` se sobrescribían,
así que no se filtraba nada. Pero se hacía trabajo criptográfico con una
entrada que ya se sabía inválida.

**Corrección.** La versión se comprueba al principio (`tarjetas-cifradas.js:196`).
Test nuevo: con versiones `0`, `-1`, `1.5`, `'1'` y `undefined`, no se llama
nunca a `getRandomValues`.

### H3. Reposición de valores antiguos de la misma tarjeta (riesgo aceptado)

El AAD de cada valor es `"<id>:<campo>"` y el de la envoltura
`"tarjeta:<id>:v<v>"`. Ninguno incluye un contador de modificaciones. Un
servidor malicioso que guardó una versión anterior de los valores de una
tarjeta puede volver a servirla después de una edición, y los miembros la
descifrarán sin error. No puede mezclar tarjetas, campos ni versiones de
`K_G`. Afecta igual a las tarjetas personales del paso 10. Lo resolverá la
firma de la fase siguiente, o un contador firmado por tarjeta.

### H4. Un administrador malicioso puede cifrar datos falsos (riesgo aceptado)

Quien tiene `K_G` puede crear una envoltura y unos valores válidos con
cualquier contenido. El servidor solo deja escribir al creador, pero los
miembros no pueden comprobar criptográficamente que los datos vienen de él:
cualquier miembro tiene `K_G` y podría fabricar una tarjeta que se descifra
bien, aunque el servidor no le dejaría guardarla. Es inherente a la
criptografía simétrica de grupo. Lo resolverá la firma de la fase siguiente
(D3 del roadmap).

### H5. Copia exportable de `K_t` en el navegador del creador (riesgo aceptado)

Durante el alta existe una `CryptoKey` exportable de `K_t`. Un script
inyectado (XSS) que se ejecutara justo entonces podría exportarla. Pero ese
mismo script ya podría leer el formulario con los datos en claro, así que la
copia no amplía lo que un XSS obtiene. En el navegador de un miembro no hay
copia exportable (check 10).

### H6. Datos en claro en la memoria y en pantalla (límite conocido)

Las cadenas de JavaScript son inmutables. `setRevealed(null)` suelta la
referencia, pero la memoria la libera el recolector de basura cuando quiere.
Una captura de pantalla, una grabación o una extensión con acceso al DOM
pueden leer los datos mientras se ven. Están fuera del modelo de amenazas y
documentadas en «Lo que este paso no protege». Lo mismo vale para los
resúmenes descifrados (últimos 4 dígitos y caducidad), que ya existían
desde el paso 10.

### H7. El manejador de errores del servidor registra el error completo (informativo; fuera de alcance)

`server/src/app.js` hace `console.error(error)` ante cualquier error no
tratado. Un error de SQLite generado por Knex incluye la sentencia con sus
valores, que en estas rutas son cifrados en base64 y envolturas. No hay
datos en claro ni claves, porque el servidor nunca los tiene, y es lo mismo
que hay en la base de datos. Las rutas del paso 14 traducen los errores
esperados (clave primaria, versión, grupo ajeno) antes de llegar ahí. Es un
comportamiento anterior a este paso. Se señala para decidir más adelante si
el manejador debe registrar solo el tipo de error, sin cambiarlo aquí.

### H8. Versión de `K_G` del grupo frente a la del miembro (informativo, para el paso 16)

`createGroupCard` envuelve con `group.keyVersion`, que el listado de grupos
toma de `USER_GROUP.keyVersion`, y el miembro abre su `w_G,U` con la etiqueta
de esa misma versión. Hoy las dos valen siempre 1. En el paso 16, durante
una rotación, `GROUP_MEMBER.keyVersion` y `USER_GROUP.keyVersion` deben
cambiar en la misma transacción. Si no, un miembro abriría la `K_G` antigua
con la versión nueva, o al revés, y el `409` del alta lo detectaría pero sin
explicar el motivo.

### H9. Nombres de funciones en el diseño (corregido)

El diseño citaba `listGroupCardsForMember` y `card-repository.isGroupCardVisibleTo`,
y la tarea 3.2 `card-repository.js`. En el código son `listForMember` e
`isVisibleTo`, las dos en `group-card-repository.js`. Corregidos el diseño y
las tareas.

### H10. Detalles sin efecto en la seguridad (informativos)

- **«Guardar en»** lista los grupos creados por el administrador aunque su
  `K_G` no se haya abierto. Al guardar, `createGroupCard` falla con «No se ha
  podido abrir la clave de este grupo.» y no envía nada (test «createGroupCard
  sin la K_G del grupo no envía nada»).
- **La cuenta atrás** comprueba la hora cada segundo, así que los datos
  pueden verse hasta un segundo más de 30.
- **`canManage`** solo decide qué botones se pintan; quitarlo del DOM no da
  ningún permiso (checks 16 y 19).

## 5. Revisión de la memoria

La sección «Tarjetas de grupo (paso 14)» de `implementacion-y-seguridad.md`:

- Usa la notación de clase y de los pasos anteriores (`K_t`, `K_G`, `VI`,
  `c_x`). El glosario añade `w_t,G = E_K_G(K_t)`, `VI_w`, `AAD_w` y la vista en
  claro.
- Describe el flujo completo: alta, comprobaciones del servidor, lectura,
  intento de escritura de un miembro, vista en claro y borrado del grupo.
- Justifica cada elección con su alternativa descartada: `K_t` envuelta frente
  a cifrar con `K_G` o con RSA por miembro, AES-GCM frente a AES-KW, VI
  aleatorio, AAD con id y versión, y `K_t` no exportable.
- Incluye «Quién conoce cada dato» y «Lo que este paso no protege», con H3,
  H4, H5 y H6.
- Actualiza «Trabajo futuro»: firma de las tarjetas de grupo y contador por
  tarjeta.

Se completa con este documento, el
[código explicado](../codigo-explicado/paso-14-tarjetas-grupo.md), los
[diagramas de secuencia](../diagrama-secuencia-tarjeta-grupo.md) y el ejemplo
con valores reales de
[criptografia-implementada.md](../criptografia-implementada.md#tarjeta-de-grupo-paso-14).

## 6. Reprodúcelo tú

Desde la raíz del repositorio, con la base de datos de desarrollo migrada y
sembrada:

```bash
# Tests: servidor 386 y cliente 108, todos en verde
npm test --workspace=server
npm test --workspace=client

# Envoltura, apertura y descifrado (imprime claves solo para la demostración)
node scripts/tarjeta-grupo.mjs
# Con otro id o con otra versión, la envoltura no se abre
node scripts/tarjeta-grupo.mjs --id-mal
node scripts/tarjeta-grupo.mjs --version-mal

# Tamaños guardados y ausencia de datos en claro (desde server/)
cd server && node -e '
const db = require("better-sqlite3")("data/app.sqlite", { readonly: true });
const len = (x) => Buffer.from(x, "base64").length;
for (const r of db.prepare("SELECT * FROM CARD JOIN GROUP_CARD ON GROUP_CARD.cardId = CARD.id").all())
  console.log(r.groupId, r.keyVersion, len(r.wrappedKey), len(r.wrappedKeyIv), len(r.numberCiphertext), len(r.expiryCiphertext), len(r.cvvCiphertext));
const all = JSON.stringify(db.prepare("SELECT * FROM CARD").all()) + JSON.stringify(db.prepare("SELECT * FROM GROUP_CARD").all());
console.log(["5555555555554444", "06/2029", "4111111111111111"].map((p) => p + ": " + all.includes(p)).join(", "));'
```

Resultados de esta revisión:

- Grupo 4 «Viajes de empresa», dos tarjetas: `4 1 48 12 35 23 20` en las dos.
  Ninguno de los tres textos aparece en la base de datos.
- Contra el servidor de desarrollo:
  - alta del administrador → `201`;
  - el empleado ve dos tarjetas de grupo con `canManage: false` y las
    descifra (•••• 4444 y •••• 5556);
  - `PATCH` personal del empleado → `403`;
  - `POST` de administración del empleado → `403`;
  - versión forzada → `409 «La clave del grupo ha cambiado»`.
- El script: ver
  [criptografia-implementada.md](../criptografia-implementada.md#tarjeta-de-grupo-paso-14).
