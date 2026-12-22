# contrato-grupo

## Purpose

Define el contrato de corresponsabilidad de cada grupo: cómo lo genera el
navegador del administrador a partir de una plantilla, cómo lo cifra con una
clave propia envuelta con la clave de grupo `K_G`, cómo lo guarda el servidor
sin poder leerlo y cómo lo descifra, comprueba y descarga cada miembro.

## ADDED Requirements

### Requirement: Plantilla del contrato y relleno seguro
El cliente SHALL generar el contrato con la plantilla de
`client/src/contrato/plantilla.js`, sustituyendo `{{grupo}}`,
`{{miembros}}`, `{{administrador}}` y `{{fecha}}` en una sola pasada. Cada
valor SHALL insertarse como texto inerte: sin saltos de línea, caracteres de
control ni controles de dirección (bidi), y con los caracteres de Markdown
escapados con `\`. Un campo desconocido SHALL producir un error. El contrato
NO SHALL incluir datos de las tarjetas.

#### Scenario: Contrato rellenado
- **WHEN** se rellena la plantilla para el grupo «Viajes de empresa», con dos miembros, su administrador y una fecha
- **THEN** el texto contiene el nombre del grupo, una línea `- Nombre (correo)` por miembro, el administrador y la fecha en español, y ningún `{{…}}`

#### Scenario: Nombre con Markdown o HTML
- **WHEN** un miembro se llama `[pulsa](https://ejemplo.test) <img src=x>`
- **THEN** el contrato contiene `\[pulsa\]\(https://ejemplo.test\) \<img src=x\>` y no forma ningún enlace ni etiqueta

#### Scenario: Caracteres de Markdown escapados
- **WHEN** un valor contiene alguno de `` \ ` * _ { } [ ] < > ( ) # ! | ~ & ``
- **THEN** cada uno aparece precedido de `\` en el contrato

#### Scenario: Nombre con salto de línea
- **WHEN** un miembro se llama `Ana\n# Cláusula falsa`
- **THEN** el contrato lo muestra en una sola línea como `Ana \# Cláusula falsa`, sin abrir un título nuevo

#### Scenario: Nombre con controles de dirección
- **WHEN** un miembro se llama `Ana` seguido de U+202E (RLO) y `moc.lic`
- **THEN** el contrato no contiene ningún control de dirección y muestra `Ana moc.lic` en el orden en que está escrito

#### Scenario: Nombre con un campo de la plantilla
- **WHEN** un miembro se llama `{{fecha}}`
- **THEN** el contrato contiene `\{\{fecha\}\}` literal y no la fecha

#### Scenario: Sin datos de tarjetas
- **WHEN** el grupo tiene tarjetas
- **THEN** el contrato no contiene ningún número, caducidad ni CVV

### Requirement: Cifrado del contrato
El navegador del administrador SHALL, para el grupo `G` con `K_G` en la
versión `v`:

1. generar una `K_C` aleatoria de 256 bits;
2. cifrar `c_C = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:<G>")`;
3. envolver `w_C,G = AES-256-GCM(K_G, VI_w, K_C, AAD = "contrato:<G>:v<v>")`;
4. calcular `h_C = SHA-256(contrato)` en UTF-8.

`VI_C` y `VI_w` SHALL ser aleatorios de 12 bytes, con etiqueta de 128 bits.

#### Scenario: Tamaños del contrato cifrado
- **WHEN** se cifra un contrato de `n` bytes
- **THEN** `c_C` mide `n + 16` bytes, `VI_C` 12, `w_C,G` 48, `VI_w` 12 y `h_C` 32

#### Scenario: Dos cifrados del mismo contrato
- **WHEN** se cifra dos veces el mismo contrato para el mismo grupo
- **THEN** `K_C`, `VI_C`, `VI_w`, `c_C` y `w_C,G` son distintos, y `h_C` es el mismo

#### Scenario: Versión no válida
- **WHEN** se intenta cifrar con la versión `0` o `1.5`
- **THEN** se lanza un error sin generar `K_C` ni cifrar nada

### Requirement: Manejo de la clave del contrato
Los bytes de `K_C` SHALL borrarse después de envolverla, también si algo
falla. `K_C` NO SHALL envolverse con la clave pública de ningún miembro.

#### Scenario: Falla la envoltura
- **WHEN** `wrapKey` falla al envolver `K_C`
- **THEN** los bytes de `K_C` quedan a cero y no se devuelve nada

#### Scenario: Una sola envoltura
- **WHEN** se cifra el contrato de un grupo de tres miembros
- **THEN** se produce una única envoltura `w_C,G` con `K_G` y ninguna con RSA-OAEP

### Requirement: Apertura y comprobación del contrato
El navegador de cada miembro SHALL:

1. abrir `K_C` con `K_G` y el AAD `"contrato:<G>:v<v>"`, como `CryptoKey`
   no exportable con el único uso `decrypt`;
2. descifrar `c_C` con el AAD `"contrato:<G>"`;
3. comprobar que `SHA-256` del texto coincide con `h_C`.

Cualquier fallo SHALL producir el mismo error («No se ha podido abrir el
contrato.»), sin distinguir la causa ni devolver texto parcial.

#### Scenario: Miembro abre el contrato
- **WHEN** un miembro con la `K_G` del grupo abre el contrato
- **THEN** obtiene el mismo texto que generó el administrador, y `h_C` coincide

#### Scenario: Envoltura de otro grupo
- **WHEN** se intenta abrir `w_C,G` con el id de otro grupo
- **THEN** la apertura falla con «No se ha podido abrir el contrato.»

#### Scenario: Envoltura de otra versión
- **WHEN** se intenta abrir `w_C,G` indicando otra versión de `K_G`
- **THEN** la apertura falla con «No se ha podido abrir el contrato.»

#### Scenario: Envoltura de tarjeta presentada como contrato
- **WHEN** el servidor entrega como `w_C,G` la envoltura `w_t,G` de una tarjeta del mismo grupo
- **THEN** la apertura falla, porque el AAD empieza por `contrato:` y no por `tarjeta:`

#### Scenario: Contrato alterado
- **WHEN** se cambia un byte de `c_C` o de `w_C,G`
- **THEN** la apertura falla con «No se ha podido abrir el contrato.»

#### Scenario: Resumen que no coincide
- **WHEN** el servidor entrega un `h_C` distinto del de ese contrato
- **THEN** la apertura falla con «No se ha podido abrir el contrato.»

#### Scenario: Clave del contrato no exportable
- **WHEN** se intenta exportar la `K_C` abierta
- **THEN** Web Crypto lo rechaza

### Requirement: Tabla de contratos
El sistema SHALL guardar cada contrato en `GROUP_CONTRACT`, con:

- `groupId` como clave primaria y clave foránea a `USER_GROUP`, con borrado
  en cascada;
- las columnas no nulas `contractIv`, `contractCiphertext`, `wrappedKey`,
  `wrappedKeyIv`, `keyVersion`, `hash` y `createdAt`.

NO SHALL guardar el contrato en claro ni ninguna clave.

#### Scenario: Borrar el grupo borra su contrato
- **WHEN** el administrador creador borra un grupo con contrato
- **THEN** su fila de `GROUP_CONTRACT` desaparece

#### Scenario: Un contrato por grupo en la base de datos
- **WHEN** se intenta insertar una segunda fila con el mismo `groupId`
- **THEN** la base de datos lo rechaza

### Requirement: Alta del contrato
El sistema SHALL exponer `POST /api/private/admin/groups/:groupId/contract`,
solo para administradores. El servidor SHALL crear el contrato solo si quien
pregunta creó el grupo. Cuerpo:

```
{ "contract": { "iv", "ciphertext" }, "wrappedKey", "wrappedKeyIv", "keyVersion", "hash" }
```

Responde `201` con `{ groupId, hash, keyVersion, createdAt }`. La comprobación
del creador, de la versión y de la unicidad, y el alta, SHALL hacerse en una
sola transacción.

#### Scenario: Alta correcta
- **WHEN** el administrador que creó el grupo envía un contrato válido con la versión actual de `K_G`
- **THEN** el servidor responde `201` y el grupo pasa a tener `hasContract: true`

#### Scenario: Grupo de otro administrador
- **WHEN** un administrador que no creó el grupo, aunque sea miembro, envía un contrato
- **THEN** el servidor responde `404` con `{ "error": "Grupo no encontrado" }` y no guarda nada

#### Scenario: Grupo inexistente o id no válido
- **WHEN** un administrador envía un contrato al grupo `99999` o al grupo `abc`
- **THEN** el servidor responde `404` con `{ "error": "Grupo no encontrado" }`

#### Scenario: Empleado intenta crear el contrato
- **WHEN** un empleado miembro del grupo envía un contrato
- **THEN** el servidor responde `403` y no guarda nada

#### Scenario: Segundo contrato
- **WHEN** el creador envía un contrato a un grupo que ya lo tiene
- **THEN** el servidor responde `409` con `{ "error": "El grupo ya tiene contrato" }` y el contrato guardado no cambia

#### Scenario: Versión de clave desactualizada
- **WHEN** el contrato trae `keyVersion` 2 y la versión actual del grupo es 1
- **THEN** el servidor responde `409` con `{ "error": "La clave del grupo ha cambiado" }` y no guarda nada

#### Scenario: Sin sesión
- **WHEN** se envía el contrato sin token
- **THEN** el servidor responde `401`

### Requirement: Validación del alta del contrato
El servidor SHALL responder `400` con
`{ "error": "Datos de contrato no válidos" }`, sin guardar nada, si el cuerpo:

- no es JSON válido o tiene campos de más;
- tiene algún campo que no está en base64 estricto;
- tiene un tamaño fuera de estos valores: `contract.iv` 12 bytes,
  `contract.ciphertext` de 17 a 32 784 bytes, `wrappedKey` 48,
  `wrappedKeyIv` 12, `hash` 32;
- tiene una `keyVersion` que no es un entero ≥ 1.

#### Scenario: Campo de más
- **WHEN** el cuerpo incluye además `"plaintext": "…"`
- **THEN** el servidor responde `400` con `{ "error": "Datos de contrato no válidos" }`

#### Scenario: Contrato demasiado grande
- **WHEN** `contract.ciphertext` mide 32 785 bytes
- **THEN** el servidor responde `400` con `{ "error": "Datos de contrato no válidos" }`

#### Scenario: Envoltura o resumen con otro tamaño
- **WHEN** `wrappedKey` mide 40 bytes o `hash` mide 20
- **THEN** el servidor responde `400` con `{ "error": "Datos de contrato no válidos" }`

#### Scenario: Base64 no válido
- **WHEN** `contract.iv` contiene caracteres fuera del alfabeto base64
- **THEN** el servidor responde `400` con `{ "error": "Datos de contrato no válidos" }`

#### Scenario: JSON ilegible
- **WHEN** el cuerpo no es JSON válido
- **THEN** el servidor responde `400` con `{ "error": "Datos de contrato no válidos" }`

### Requirement: Lectura del contrato
El sistema SHALL exponer `GET /api/private/groups/:groupId/contract` a
cualquier usuario autenticado. Si quien pregunta es miembro del grupo y el
grupo tiene contrato, responde `200` con:

```
{ groupId, contract: { iv, ciphertext }, wrappedKey, wrappedKeyIv, keyVersion, hash, createdAt }
```

En cualquier otro caso SHALL responder `404` con
`{ "error": "Contrato no encontrado" }`, sin distinguir entre:

- un usuario que no es miembro;
- un grupo inexistente;
- un grupo sin contrato;
- un id no válido.

#### Scenario: Miembro lee el contrato
- **WHEN** un empleado miembro pide el contrato de su grupo
- **THEN** recibe `200` con el contrato cifrado, la envoltura, la versión y el resumen

#### Scenario: Administrador creador lee el contrato
- **WHEN** el administrador que creó el grupo pide su contrato
- **THEN** recibe `200`, igual que cualquier otro miembro

#### Scenario: Usuario que no es miembro
- **WHEN** un usuario que no pertenece al grupo pide su contrato
- **THEN** el servidor responde `404` con `{ "error": "Contrato no encontrado" }`, igual que para un grupo inexistente

#### Scenario: Grupo sin contrato
- **WHEN** un miembro pide el contrato de un grupo que no lo tiene
- **THEN** el servidor responde `404` con `{ "error": "Contrato no encontrado" }`

#### Scenario: Sin sesión
- **WHEN** se pide el contrato sin token
- **THEN** el servidor responde `401`

### Requirement: El servidor no puede leer el contrato
El servidor NO SHALL recibir, guardar ni registrar el contrato en claro,
`K_C` ni `K_G`.

#### Scenario: Base de datos sin texto en claro
- **WHEN** se crea un contrato y se inspecciona la base de datos
- **THEN** ninguna columna contiene el nombre del grupo, los nombres de los miembros ni el texto de la plantilla en claro dentro de `GROUP_CONTRACT`

### Requirement: Descarga del contrato
El cliente SHALL ofrecer en «Mis grupos» un botón «Descargar contrato» en
cada grupo con `hasContract`. Al pulsarlo SHALL:

1. abrir y comprobar el contrato;
2. descargarlo como `contrato-grupo-<G>.md` (`text/markdown;charset=utf-8`);
3. revocar la URL `blob:`;
4. mostrar la huella `h_C` en hexadecimal.

El texto en claro NO SHALL escribirse en la consola, el almacenamiento, la
URL ni el portapapeles, ni interpretarse como HTML.

#### Scenario: Descargar el contrato
- **WHEN** un miembro pulsa «Descargar contrato»
- **THEN** se descarga `contrato-grupo-<G>.md` y el panel muestra la huella de `h_C`

#### Scenario: Contrato que no se puede abrir
- **WHEN** la apertura o la comprobación de `h_C` falla
- **THEN** no se descarga nada y el panel muestra «No se ha podido abrir el contrato.»

#### Scenario: Grupo sin contrato en el panel
- **WHEN** un grupo no tiene contrato
- **THEN** «Mis grupos» muestra «Sin contrato» y no ofrece la descarga
