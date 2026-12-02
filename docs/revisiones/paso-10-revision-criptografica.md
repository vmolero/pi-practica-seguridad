# Revisión criptográfica del paso 10: tarjetas cifradas de extremo a extremo

Tarea 6.6 del cambio `paso-10-tarjetas-cifradas`. La planificación la
reservaba al equipo. Por decisión del equipo (opción B) la hace Claude, como
las de los pasos 11 y 13, con el objetivo de que quede documentada y
justificada. Fecha: 2-dic-2026.

**Conclusión: aprobada.** Los algoritmos, los tamaños y los datos asociados
cumplen el diseño. Nadie sin `k_U` puede leer una tarjeta.

La revisión ha dado lugar a tres cambios en `tarjetas-cifradas.js` y cuatro
tests nuevos, además de correcciones en la memoria (ver
[Hallazgos](#4-hallazgos)):

- Los bytes en claro de cada valor se borran también si algo falla (H1).
- El tamaño fijo se comprueba en bytes, no en caracteres (H2).
- Los datos asociados usan el `id` en minúsculas, como lo guarda el servidor
  (H3).

Ninguno permitía leer una tarjeta sin `k_U`. H1 dejaba restos en memoria; H2
y H3 podían dejar una tarjeta imposible de descifrar.

## 1. Alcance y método

| Qué se revisa | Ficheros |
|---|---|
| Cifrado y descifrado de tarjetas | `client/src/security/tarjetas-cifradas.js` |
| Uso desde el panel | `client/src/api/cards.js` |
| Validación de estructura en el servidor | `server/src/infrastructure/http/card-request.js` |
| Documentación | Sección «Tarjetas cifradas de extremo a extremo (paso 10)» de `docs/primera-memoria/implementacion-y-seguridad.md` |

El enunciado de la tarea pide revisar cuatro puntos, en este orden:
algoritmos, tamaños, datos asociados y borrado de `K_t` en crudo. El quinto
punto es la memoria.

Método:

1. Lectura del código contra el diseño y la spec.
2. Ejecución de los tests.
3. Comprobación con la tarjeta de la semilla, descifrada con
   `scripts/cifrar-tarjeta.mjs --abrir` después de los cambios.

La pregunta que guía la revisión: **¿puede alguien sin `k_U` leer o cambiar
sin ser detectado un valor de una tarjeta?**

## 2. Lista de comprobación

| # | Comprobación | Resultado | Evidencia |
|---|---|---|---|
| **1** | **Algoritmos** | | |
| 1.1 | `K_t` es AES-256 de un generador criptográfico, una por tarjeta | ✅ | `getRandomValues(new Uint8Array(32))` (`tarjetas-cifradas.js:109`) |
| 1.2 | Cada valor se cifra con AES-GCM (cifrado autenticado) | ✅ | `tarjetas-cifradas.js:65`; test «detecta un byte alterado en el cifrado o en el vector» |
| 1.3 | `K_t` se envuelve con RSA-OAEP-SHA256 y la `K_U` del propietario | ✅ | `tarjetas-cifradas.js:112`; test «no se abre con la clave privada de otro usuario» |
| 1.4 | `w_U` sin etiqueta OAEP frente a `K_G` con etiqueta | ⚠️ riesgo aceptado | H4 |
| 1.5 | `K_t` abierta es no exportable | ✅ | `importKey(…, false, ['encrypt', 'decrypt'])` (`:54`); test «cifra valores nuevos…» comprueba `extractable = false` |
| **2** | **Tamaños** | | |
| 2.1 | `VI_x` de 96 bits, aleatorio y nuevo en cada cifrado | ✅ | `:64`; test «cifra de forma distinta la misma tarjeta dos veces»; la edición usa VI nuevos |
| 2.2 | Etiqueta GCM completa de 128 bits | ✅ | `TAG_LENGTH = 128` |
| 2.3 | Tamaño fijo de los valores: 19, 7 y 4 bytes → cifrados de 35, 23 y 20 | ✅ tras H2 | `:63`; test «produce cifrados de tamaño fijo…» y test nuevo de H2 |
| 2.4 | `w_U` mide 256 bytes y `K_t` abierta mide 32 | ✅ | Servidor: `WRAPPED_KEY_LENGTH = 256`; cliente: `:128` |
| 2.5 | El servidor exige tamaños exactos | ✅ | `card-request.js:38` (VI 12, cifrados 35/23/20) |
| 2.6 | Límite de usos de una `K_t` con VI aleatorios | ✅ | 3 cifrados al crear + 1 por valor editado, muy lejos del límite de 2³² de NIST SP 800-38D |
| **3** | **Datos asociados** | | |
| 3.1 | `AAD_x = "<id>:<campo>"` liga cada valor a su tarjeta y a su campo | ✅ | `:49`; tests «valor copiado a otra tarjeta con la misma clave» y «a otro campo» |
| 3.2 | El AAD no es ambiguo | ✅ | El `id` es un UUID (sin `:`) y ningún nombre de campo es sufijo de otro: `id₁:f₁ = id₂:f₂` obliga a `f₁ = f₂` y a `id₁ = id₂` |
| 3.3 | El AAD que usa el cliente es el mismo que guarda el servidor | ✅ tras H3 | `:49` (minúsculas); test nuevo de H3 |
| 3.4 | Una versión anterior del mismo valor no se detecta | ⚠️ riesgo aceptado | H5 |
| **4** | **Borrado de `K_t` y de los valores en crudo** | | |
| 4.1 | Los bytes de `K_t` se borran al crear, también si falla | ✅ | `finally { raw.fill(0) }` (`:116`) |
| 4.2 | Los bytes de `K_t` se borran al abrir, también si falla | ✅ | `finally` (`:133`) |
| 4.3 | Los valores en claro se borran al cifrar y al descifrar, también si falla | ✅ tras H1 | `finally` (`:72` y `:86`); tests nuevos de H1 |
| 4.4 | Cualquier fallo al descifrar es el mismo error, sin datos parciales | ✅ | `descifrarTarjeta` envuelve todo en `TarjetaCifradaError` |
| **5** | **Memoria** | ✅ tras corregirla | Apartado 5 |

## 3. Justificación de las decisiones revisadas

### 3.1 ¿Por qué una clave por tarjeta y no cifrar con `K_U` directamente?

RSA solo cifra mensajes cortos y es lento; además, cifrar cada valor con RSA
haría que compartir una tarjeta (fase 2) exigiera volver a cifrarla entera. Con
una `K_t` por tarjeta, el contenido se cifra una vez con AES y compartir
cuesta una envoltura más de `K_t`. Es el esquema de **clave de sesión** del
tema 4, el mismo que reutilizan los pasos 13 y 14 con `K_G`.

### 3.2 ¿Por qué AES-GCM y no AES-CBC?

| Opción | Problema |
|---|---|
| AES-CBC (lo que proponía el diagrama inicial) | Solo confidencialidad: un servidor podría alterar bits del cifrado sin que se notara, y abre la puerta a ataques de oráculo de relleno. Habría que añadir un MAC aparte. |
| **AES-256-GCM** | Cifrado autenticado: cualquier cambio en `c_x`, `VI_x` o `AAD_x` hace fallar la etiqueta. Está en Web Crypto en todos los navegadores. |

El coste es que **un VI nunca se puede repetir con la misma clave**. Con
VI aleatorios de 96 bits y unas pocas operaciones por clave, la probabilidad
de repetición es despreciable (2.6).

### 3.3 ¿Por qué AES-256 y no AES-128?

El margen es el mismo argumento que para `K_G`: los datos de una tarjeta
pueden vivir años, y 256 bits resisten también la búsqueda de Grover. El
coste de rendimiento es irrelevante para tres valores.

### 3.4 ¿Por qué datos asociados?

Sin `AAD_x`, todos los valores de una tarjeta comparten `K_t`. El servidor
podría intercambiar el cifrado del CVV con el de otro campo del mismo tamaño
o, con varias tarjetas de la misma `K_t` (fase 2), moverlos de una a otra, y
GCM no lo detectaría. El AAD no se cifra ni viaja: el navegador lo reconstruye
a partir del `id` y del nombre del campo.

### 3.5 ¿Por qué tamaño fijo?

El tamaño del cifrado GCM es el del texto más 16 bytes. Sin relleno, un número
de 15 dígitos (Amex) daría un cifrado de 31 bytes y uno de 16 dígitos, de 32:
el servidor aprendería la marca de la tarjeta. Rellenando a 19 y 4 bytes,
todos los cifrados de un campo miden igual, y el servidor puede exigir tamaños
exactos.

## 4. Hallazgos

Ordenados por relevancia para la seguridad.

### H1. Restos en claro si fallaba el cifrado o la longitud (corregido)

- `cifrarValor` borraba el valor en claro **después** de `subtle.encrypt`,
  fuera de un `finally`. Si el cifrado fallaba, el número o el CVV se
  quedaban en memoria.
- `descifrarValor` lanzaba el error de longitud **antes** del `fill(0)`. Un
  valor descifrado de tamaño inesperado se quedaba en memoria.

**Impacto:** bajo. Son bytes en un `Uint8Array` que el recolector acabará
liberando, y en JavaScript borrar es un esfuerzo razonable, no una garantía.
Pero el propio módulo promete borrarlos, y los otros dos caminos (`K_t` al
crear y al abrir) ya lo hacían con `finally`.

**Acción:** los dos `fill(0)` van ahora en un `finally` (`:72` y `:86`).
Tests: «borra el valor en claro aunque falle el cifrado» y «borra el valor
descifrado aunque no mida lo esperado», que simulan el fallo de Web Crypto.
Los dos fallan con el código anterior.

### H2. El tamaño fijo se comprobaba en caracteres (corregido)

`cifrarValor` comprobaba `value.length` (unidades UTF-16) y no los bytes
UTF-8. Un valor con un carácter no ASCII, como `"12é3"`, pasaba la comprobación
y producía 5 bytes en lugar de 4.

**Impacto:** el panel ya solo admite dígitos, así que desde la interfaz no
ocurre. Desde un script, el servidor rechazaría el tamaño (`400`). Pero el
tamaño fijo es una propiedad de seguridad (3.5), y es el módulo quien debe
garantizarlo.

**Acción:** se comprueba `plaintext.length` en bytes (`:63`). Test «rechaza
valores que en bytes no caben en su tamaño fijo».

### H3. El AAD usaba el `id` tal como llegaba y el servidor lo guarda en minúsculas (corregido)

`card-request.js` acepta un UUID en mayúsculas y lo guarda en minúsculas. El
navegador ciframa con el `id` original y, al listar, descifraba con el
guardado. Una tarjeta enviada con el `id` en mayúsculas quedaba **dañada para
siempre**.

**Impacto:** disponibilidad, no confidencialidad. `crypto.randomUUID()`
genera minúsculas, así que el panel no lo provoca. Desde la API, sí.

**Acción:** `aad()` pasa el `id` a minúsculas (`:49`), igual que el servidor.
Las tarjetas existentes no cambian, porque sus ids ya están en minúsculas: la
tarjeta de la semilla se descifra igual. Test «una tarjeta cifrada con el id
en mayúsculas se descifra con el id en minúsculas que guarda el servidor».

### H4. `w_U` sin etiqueta OAEP (riesgo aceptado)

Desde el paso 13, `K_U` envuelve dos tipos de clave: `K_t` (sin etiqueta) y
`K_G` (etiqueta `pi-tarjetas/clave-grupo/v1:v<v>`). La separación de dominios
funciona en los dos sentidos, porque la etiqueta vacía es distinta de la de
grupo. Hay tests cruzados en `claves-grupo.test.js:115` y `:120`.

Se acepta sin añadir etiqueta a las tarjetas porque:

- es el único uso sin etiqueta que abre envolturas llegadas del servidor
  (`comprobarParDeClaves` también va sin etiqueta, pero cifra y descifra en
  local un valor aleatorio propio);
- el resultado solo se usa como `CryptoKey` AES-GCM no exportable de 32 bytes
  y nunca se muestra;
- añadirla obligaría a volver a envolver todas las tarjetas existentes.

**Condición:** todo uso futuro de `K_U`, empezando por la clave del contrato
`K_C` del paso 15, debe llevar **su propia etiqueta**. Así ninguna envoltura
nueva podrá confundirse con una `w_U`.

### H5. El servidor puede devolver una versión anterior de un valor (riesgo aceptado)

Editar cifra el valor nuevo con la misma `K_t` y un VI nuevo. Un servidor
malicioso puede guardar el `{ iv, ciphertext }` antiguo y devolverlo después:
la etiqueta GCM es válida, porque el AAD no cambia.

**Impacto:** el usuario vería una caducidad o un CVV anteriores. No hay fuga,
y es la misma familia que «el servidor puede borrar, duplicar o reordenar
tarjetas» que la memoria ya reconoce. Detectarlo exige un contador de versión
firmado o autenticado por el usuario, que es la fase de firmas.

**Acción:** se añade a «Lo que este paso no protege».

### H6. El cliente no comprueba la longitud del VI al descifrar (informativo)

Web Crypto acepta en GCM vectores de otra longitud, y entonces deriva el
contador inicial con GHASH. Un VI de otra longitud no produce la misma
etiqueta, así que el descifrado falla igualmente, y el servidor ya exige 12
bytes. Sin cambios.

## 5. Revisión de la memoria

En la sección «Tarjetas cifradas de extremo a extremo (paso 10)»:

- La notación (`K_t`, `VI_x`, `AAD_x`, `c_x`, `w_U`), el flujo, «Quién conoce
  cada dato» y los tamaños son correctos.
- **Corregido:** decía que los bytes de `K_t` «se ponen a cero en cuanto está
  importada». En realidad se borran después de envolverla para `K_U`, porque
  RSA-OAEP necesita los bytes, y también si algo falla.
- **Corregido:** «La defensa es firmar `K_U`» ya está hecho desde el paso 11.
- **Añadido:** H4 (sin etiqueta OAEP, con la condición para los usos futuros)
  y H5 (versiones anteriores de un valor) en «Lo que este paso no protege», y
  un enlace a esta revisión.

## 6. Reprodúcelo tú

Desde la raíz del repositorio:

```bash
# Tests del cliente: 83 en verde, 12 del módulo de tarjetas
npm test --workspace=client

# La tarjeta de la semilla sigue descifrándose tras los cambios
# (tarjeta.json: la fila de CARD y la wrappedKey del empleado, como en criptografia-implementada.md)
node scripts/cifrar-tarjeta.mjs empleado@empresa.com demo1234 --abrir < tarjeta.json
# → {"id":"bddcaeb4-…","number":"4111111111111111","expiry":"12/2030","cvv":"123"}
```
