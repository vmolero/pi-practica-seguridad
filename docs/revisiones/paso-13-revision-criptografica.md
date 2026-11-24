# Revisión criptográfica del paso 13: clave de grupo `K_G`

Tarea 7.6 del cambio `paso-13-clave-grupo`. Como en los pasos 10 y 11, la
parte criptográfica la ha implementado Claude y la revisión la hace Claude, con
el objetivo de que quede documentada y justificada. Fecha: 24-nov-2026.

**Conclusión: aprobada.** El diseño y la implementación cumplen las specs
`clave-grupo` y `grupos-usuarios` (modificada).

La revisión ha dado lugar a un cambio en el código, cuatro tests nuevos y dos
correcciones de documentación (ver [Hallazgos](#4-hallazgos)):

- Una `K_G` que terminaba de abrirse después de cerrar la sesión se guardaba
  en la sesión cerrada (H1). Corregido en `client/src/api/group-keys.js`, con
  tests.
- El D7 del diseño describía otros argumentos para el script, y el D6 no
  recogía la corrección de H1 (H5).

Ningún hallazgo permite al servidor, ni a quien lea la base de datos,
obtener `K_G`.

## 1. Alcance y método

| Qué se revisa | Ficheros |
|---|---|
| Generar, envolver y abrir `K_G` | `client/src/security/claves-grupo.js` |
| Verificación de certificados antes de envolver | `envolverClaveParaMiembros` (mismo fichero), `client/src/security/certificados.js` (paso 11), `client/src/components/GroupAdminPanel.jsx` |
| Apertura tras el login y vida en la sesión | `client/src/api/group-keys.js`, `client/src/api/session.js`, `client/src/components/MyGroups.jsx` |
| Validación del alta | `server/src/infrastructure/http/group-request.js`, `server/src/infrastructure/http/base64.js`, `server/src/application/group-service.js` |
| Tamaño frente al módulo, transacción y reparto | `server/src/infrastructure/database/group-repository.js`, `server/src/domain/group.js` |
| Almacenamiento | `server/migrations/20261125120000_add_group_member_keys.cjs` |
| Script de demostración | `scripts/clave-grupo.mjs` |
| Documentación | Sección «Clave de grupo (paso 13)» de `docs/primera-memoria/implementacion-y-seguridad.md` |

Método:

1. Lectura del código contra las specs y el diseño (D1 a D7).
2. Ejecución de los tests.
3. Experimentos con la base de datos de desarrollo y medidas, que se repiten
   con los comandos del [apartado 6](#6-reprodúcelo-tú).

Las dos preguntas que guían la revisión son:

- **¿Puede alguien que no sea miembro del grupo obtener `K_G`?**
- **¿Puede una envoltura usarse en un sitio distinto de aquel para el que se
  hizo?**

## 2. Lista de comprobación

| # | Comprobación | Resultado | Evidencia |
|---|---|---|---|
| 1 | `K_G` sale de un generador criptográfico y mide 256 bits | ✅ | `crypto.getRandomValues(new Uint8Array(32))` (`claves-grupo.js:59`); test «cada grupo tiene una K_G distinta» |
| 2 | `K_G` solo se envuelve para claves cuyo certificado `σ_U` verifica con `K_S` | ✅ | `envolverClaveParaMiembros` verifica todas antes de generar (`claves-grupo.js:113-121`); tests «nombra al miembro sin clave certificada» y «rechaza una clave sustituida» |
| 3 | El servidor no puede colar una clave certificada para otro usuario | ✅ | El mapa se indexa por el `id` que va **dentro** de `M_U`; con el certificado de otro usuario, `Ver_KS` falla (paso 11, check 7) |
| 4 | Si un miembro falla no se envuelve nada para nadie | ✅ | Se verifica todo y después se llama a `generarClaveGrupo`; el panel no envía (`GroupAdminPanel.jsx`) |
| 5 | La envoltura usa RSA-OAEP con SHA-256 y la `K_U` de 2048 bits o más | ✅ | `subtle.encrypt({ name: 'RSA-OAEP', label })` (`claves-grupo.js:49`); `K_U` importada por `verificarClavePublica` con SHA-256 y mínimo de 2048 bits (paso 11, H2) |
| 6 | Separación de dominios: una envoltura de grupo no vale como clave de tarjeta, ni al revés | ✅ | Etiqueta `L_v`; tests «no se abre sin etiqueta, como la clave de una tarjeta» y «la clave de una tarjeta (paso 10) no se abre como K_G» |
| 7 | La etiqueta fija la versión | ✅ | `":v" + keyVersion`; test «no se abre con la etiqueta de otra versión»; e2e con `--etiqueta-mal` (exit 2) |
| 8 | Una versión no válida no produce ni abre nada | ✅ | `esVersion` (`claves-grupo.js:42`); test «rechaza … sin versión» |
| 9 | Los bytes de `K_G` se sobrescriben al generar y al abrir, también si algo falla | ✅ | `finally { raw.fill(0) }` (`claves-grupo.js:67` y `:87`); test «borra los bytes de K_G aunque falle una envoltura» |
| 10 | Abierta, `K_G` es no exportable y solo sirve para envolver | ✅ | `importKey('raw', raw, 'AES-GCM', false, ['wrapKey', 'unwrapKey'])` (`claves-grupo.js:83`); test «cada miembro abre la misma K_G, no exportable y solo para envolver claves»; e2e: `exportable: false, usos: wrapKey, unwrapKey` |
| 11 | Al abrir se comprueba que salen 32 bytes | ✅ | `claves-grupo.js:82`; test «rechaza una envoltura válida de algo que no mide 32 bytes» |
| 12 | Cualquier fallo al abrir es el mismo error, sin causa ni datos | ✅ | `catch { throw new ClaveGrupoError() }`; tests de envoltura alterada, base64 roto, otra `k_U` |
| 13 | `K_G` solo vive en memoria y desaparece al cerrar sesión | ✅ | `Map` en `session.js`, vaciado en `clearSession()` (`session.js:65`); test en `session.test.js` |
| 14 | Una `K_G` que se abre durante el cierre de sesión no sobrevive a `clearSession()` | ✅ tras H1 | `group-keys.js:24`; tests en `group-keys.test.js` (fallaban 2 de 4 sin la corrección) |
| 15 | Ninguna `K_G` en logs, errores, almacenamiento ni respuestas | ✅ | Búsqueda en el diff: sin `console`, `localStorage`, `sessionStorage` ni `exportKey`; el servidor nunca la tiene. Solo el script la imprime, con aviso |
| 16 | El servidor valida la forma: lista blanca de campos, 2 a 50 miembros distintos, creador incluido, base64 estricto de 256 a 512 bytes | ✅ | `group-request.js:19-55`, `group-service.js:24`; `group-request.test.js` (base64url, campos extra, repetidos, tamaños) |
| 17 | Cada envoltura mide exactamente el módulo RSA de **su** miembro | ✅ | `group-repository.js:99-101`; tests con 255, 257, 384 y 512 bytes; e2e con 384 bytes → `400` |
| 18 | Existencia, certificado, tamaño e inserción son atómicos | ✅ | Todo dentro de `knex.transaction` (`group-repository.js:90`); tests «sin crear nada» |
| 19 | Cada miembro recibe solo su envoltura; el alta y la lista de administración no devuelven ninguna | ✅ | `andOnVal('mine.userId', '=', userId)` (`group-repository.js:133`), parametrizado; `toAdminGroup` sin `wrappedKey`; test «cada miembro recibe su propia envoltura y ninguna otra» |
| 20 | La migración no deja filas sin envoltura ni borra datos | ✅ | Se niega si hay grupos; columnas `NOT NULL`; tests en `database.test.js` |
| 21 | Coste aceptable para 50 miembros | ✅ | Medido: envolver para 50, 9,4 ms; abrir 50, 64 ms |
| 22 | Sin dependencias nuevas | ✅ | Solo Web Crypto y `node:crypto` |
| 23 | La memoria usa la notación de clase y explica los límites | ✅ | `E_K_U`, `D_k_U` en el glosario; «Lo que este paso no protege» |

## 3. Justificación de las decisiones revisadas

### 3.1 ¿Por qué una clave de grupo?

Es la decisión D1 del roadmap, y la revisión la confirma. Sin `K_G`, cada
tarjeta del grupo exigiría pedir y verificar las claves de todos los miembros
y un cifrado RSA por miembro. Con `K_G`, los certificados se comprueban una
vez al crear el grupo y cada tarjeta se envuelve con una operación AES. Es el
esquema de **clave de sesión** del tema 4: la criptografía asimétrica solo
cifra una clave simétrica.

### 3.2 ¿Por qué AES-256 aleatoria?

| Opción | Problema |
|---|---|
| AES-128 | Suficiente hoy. Pero `K_G` protege varias claves durante toda la vida del grupo, y 256 bits dan margen, también frente a la búsqueda de Grover (que reduce la seguridad efectiva a la mitad de bits). |
| Derivada de una contraseña del grupo | Añade un secreto que hay que repartir por otro canal y lo hace atacable con diccionario. |
| **256 bits de `getRandomValues`** | Sin estructura que atacar; misma longitud que `K_t` (paso 10). |

### 3.3 ¿Por qué RSA-OAEP con la clave del usuario?

| Opción | Problema |
|---|---|
| RSA PKCS#1 v1.5 | Ataque de oráculo de relleno de Bleichenbacher: un servidor que distinga errores de relleno puede descifrar. |
| ECIES / ECDH + KDF | Más moderno y con claves cortas, pero cada usuario necesitaría un segundo par y un segundo certificado. |
| KEM híbrido poscuántico | No está en Web Crypto. |
| **RSA-OAEP-SHA256 con `K_U` de 2048 bits** | El par ya existe (paso 7) y está certificado (paso 11). OAEP es aleatorio y seguro frente a texto cifrado elegido (IND-CCA2). 2048 bits dan unos 112 bits de seguridad, el mismo nivel que protege ya las tarjetas del paso 10. |

El nivel de 112 bits es el eslabón más débil: `K_G` tiene 256, pero quien
factorice el módulo de un miembro la obtiene. Subir a RSA 3072 o cambiar a
curvas elípticas afectaría también a las tarjetas del paso 10, así que no
corresponde a este paso. Queda en «Trabajo futuro» de la memoria junto con la
firma del alta.

### 3.4 ¿Por qué una etiqueta OAEP y por qué esa?

La misma `K_U` envuelve ahora dos tipos de clave: `K_t` de las tarjetas
(paso 10) y `K_G`. Sin separación, un servidor podría presentar una envoltura
de un tipo en el sitio del otro y el navegador la abriría. La etiqueta OAEP
entra en el cálculo del relleno (`lHash = SHA-256(L)`), así que con otra
etiqueta el descifrado falla sin dar más información.

- `pi-tarjetas/clave-grupo/v1` identifica el propósito y el formato.
- `:v<keyVersion>` identifica la versión de `K_G`, que el paso 16 subirá al
  rotar.
- No lleva el id del grupo porque no existe hasta que se inserta la fila. El
  riesgo que queda está en H3.

Las tarjetas del paso 10 no llevan etiqueta (equivale a la etiqueta vacía).
No hace falta cambiarlas: basta con que todos los usos nuevos lleven una
etiqueta propia para que ninguno se confunda con ellas.

### 3.5 ¿Por qué no exportable y solo `wrapKey`/`unwrapKey`?

- **No exportable:** un XSS puede *usar* `K_G` mientras la página está
  abierta, pero no llevarse los bytes. Es la misma decisión que con `k_U`
  (paso 9).
- **Solo para envolver:** `K_G` envolverá `K_t` (paso 14) y `K_C` (paso 15).
  Sin `encrypt`/`decrypt`, ningún código puede cifrar datos directamente con
  ella. Así se evita que dos usos distintos compartan clave y espacio de IV.
- **AES-GCM:** el paso 14 envolverá con cifrado autenticado, y una `K_t`
  envuelta y alterada no se abrirá.

### 3.6 ¿Por qué el servidor solo comprueba el tamaño?

Es lo único que puede comprobar sin conocer ninguna `k_U`. Un cifrado RSA
mide exactamente el módulo, así que una envoltura de otro tamaño no puede ser
de ese miembro, y se rechaza antes de guardarla. Que el contenido sea
realmente la misma `K_G` para todos solo lo pueden comprobar los miembros, al
abrirla (H2).

## 4. Hallazgos

Ordenados por relevancia para la seguridad.

### H1. Una `K_G` podía guardarse en una sesión ya cerrada (corregido)

`MyGroups.jsx` abría las claves en paralelo y, al terminar cada una, llamaba
a `setGroupKey`. Abrir es asíncrono (RSA en Web Crypto). Si el usuario
cerraba sesión mientras tanto, `clearSession()` vaciaba el `Map` **y después**
llegaba `setGroupKey` con una `K_G` abierta. Quedaba en memoria, sin sesión, y
el siguiente usuario que entrara en la misma pestaña la tendría en
`getGroupKey`.

- **Impacto:** bajo hoy, porque `K_G` todavía no se usa y es no exportable.
  Sería real en el paso 14, cuando `getGroupKey` dé acceso a las tarjetas del
  grupo.
- **Acción:** la apertura pasa a `client/src/api/group-keys.js`. Solo guarda
  si la `k_U` de la sesión sigue siendo la misma con la que empezó
  (`group-keys.js:24`).
- **Tests:** `group-keys.test.js`, «si se cierra la sesión mientras se abren,
  no guarda ninguna K_G» y «si entra otro usuario mientras se abren…». Sin la
  corrección, fallan esos dos.

### H2. El servidor no puede comprobar que todos reciben la misma `K_G` (riesgo aceptado)

Un administrador malicioso, o un navegador del administrador comprometido,
puede enviar a un miembro una envoltura de otra clave o de bytes aleatorios
del tamaño correcto. El servidor la acepta.

- **Impacto:** el miembro no puede abrir la clave (si es basura) o tiene una
  clave distinta de la de los demás, y no podrá leer lo que el grupo cifre. No
  obtiene nada que no debiera: es una denegación, no una fuga.
- **Por qué no se corrige:** detectarlo exige que el administrador firme el
  alta (por ejemplo, un compromiso `H(K_G)` firmado), y la firma de los
  usuarios es la fase de firmas (decisión D3 del roadmap). Un compromiso sin
  firma no aportaría nada: el mismo administrador lo fabricaría.
- **Documentado** en la memoria y en el diseño.

### H3. La envoltura no está ligada al grupo (riesgo aceptado)

`L_v` no incluye el id del grupo. Un servidor malicioso puede devolver a un
usuario, como envoltura del grupo A, la que guardó para él en el grupo B.

- **Impacto:** el usuario abriría `K_B` creyendo que es `K_A`. Solo afecta a
  usuarios que están en los dos grupos y ya conocen las dos claves, así que no
  hay fuga. Con el paso 14, el servidor podría mostrar tarjetas de B en la
  vista de A, algo que el roadmap ya reconoce que no se protege sin firmas.
- **Por qué no se corrige:** ligarlo exige un id de grupo generado en el
  cliente (UUID) o un alta en dos peticiones. Se puede revisar en el paso 14
  si la confusión entre grupos llega a importar: allí `K_t` se puede envolver
  con datos asociados que incluyan el id del grupo, que ya existirá.
- **Para el paso 16:** `GET /groups` devuelve `USER_GROUP.keyVersion`, no la
  `keyVersion` de la fila del miembro. Hoy siempre coinciden. Al rotar, habrá
  que decidir qué hacer con un miembro cuya envoltura sea de una versión
  anterior (no se abrirá con la etiqueta nueva, que es lo seguro). También
  habrá que impedir que el servidor sirva una envoltura antigua con su versión
  antigua para hacer volver a un grupo a una `K_G` que un exmiembro conoce.
  Exige firmar la versión vigente.

### H4. Base64 no canónico (informativo; sin cambios)

`base64Length` exige alfabeto estándar, relleno solo al final y longitud
múltiplo de 4, pero acepta bits de relleno distintos de cero. `QR==` y `QQ==`
decodifican al mismo byte (comprobado con `Buffer` y con `atob`).

- **Impacto:** ninguno. Lo que se compara y se descifra son los bytes, que
  son los mismos; el servidor no usa la cadena como identificador.
- **Acción:** ninguna. Se documenta aquí para que nadie use `wrappedKey` como
  clave de unicidad.

### H5. Documentación del diseño desalineada (corregido)

- El D7 de `design.md` describía `envolver <email>…` y
  `abrir <email> <contraseña> <wrappedKey>`. El script real recibe el nombre
  del grupo y el id del grupo, y lee la envoltura de la base de datos.
- El D6 no recogía la comprobación de H1.

Corregidos los dos.

### H6. Límites conocidos (fuera de alcance, documentados en la memoria)

- Borrar con `fill(0)` es un esfuerzo razonable: el motor de JavaScript puede
  haber copiado los bytes, y Web Crypto los copia internamente.
- Quien controle el JavaScript que sirve el servidor controla `K_S` y la
  generación de `K_G` (mismo límite que el paso 11).
- Un miembro conoce `K_G` y la puede filtrar; sacarlo exige rotar (paso 16).
- RSA de 2048 bits (unos 112 bits de seguridad) es el eslabón más débil
  (3.3).

## 5. Revisión de la memoria

La sección «Clave de grupo (paso 13)» de `implementacion-y-seguridad.md`:

- Usa la notación de clase y de los pasos anteriores (`K_U`/`k_U`, `σ_U`,
  `Ver_KS`). El glosario añade `K_G`, `w_G,U = E_K_U(K_G)`, `v`, `L_v` y la
  idea de envolver.
- Describe el flujo completo, desde la verificación de los certificados hasta
  el cierre de sesión.
- Justifica cada elección con su alternativa descartada: clave de grupo,
  AES-256 aleatoria, RSA-OAEP, etiqueta OAEP, verificación previa y
  `CryptoKey` no exportable solo para envolver.
- Incluye «Quién conoce cada dato» y «Lo que este paso no protege», con H2,
  H3 y H6.
- Actualiza la sección del paso 12: el problema de que el panel no dijera qué
  miembro no estaba certificado queda resuelto.

Se completa con este documento, el
[código explicado](../codigo-explicado/paso-13-clave-grupo.md), los
[diagramas de secuencia](../diagrama-secuencia-clave-grupo.md) y el ejemplo
con valores reales de
[criptografia-implementada.md](../criptografia-implementada.md).

## 6. Reprodúcelo tú

Desde la raíz del repositorio, con la base de datos de desarrollo migrada:

```bash
# Tests: servidor 337 y cliente 79, todos en verde
npm test --workspace=server
npm test --workspace=client

# Alta: verifica certificados, genera K_G y saca el cuerpo (imprime K_G solo para la demostración)
node scripts/clave-grupo.mjs envolver "Equipo de prueba" admin@empresa.com empleado@empresa.com

# Cada miembro abre su envoltura del grupo <id> → la misma K_G; con otra versión no se abre
node scripts/clave-grupo.mjs abrir empleado@empresa.com demo1234 <id>
node scripts/clave-grupo.mjs abrir admin@empresa.com admin1234 <id>
node scripts/clave-grupo.mjs abrir empleado@empresa.com demo1234 <id> --etiqueta-mal; echo "exit $?"

# H4: dos cadenas base64 válidas con los mismos bytes
node -e 'console.log(Buffer.from("QR==", "base64"), Buffer.from("QQ==", "base64"))'
```

Resultados de esta revisión (grupo 3 de la base de datos de desarrollo):
ambos miembros obtienen
`K_G = e6e5b1164876d218850d24137d49b6ba1dda6a285fe08c0a4670b0c284227883`
como `CryptoKey AES-GCM-256, exportable: false, usos: wrapKey, unwrapKey`.
Con `--etiqueta-mal`, RSA-OAEP falla y el script sale con código 2. La salida
completa está en
[criptografia-implementada.md](../criptografia-implementada.md#clave-del-grupo-equipo-de-prueba-paso-13).
