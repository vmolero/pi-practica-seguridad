# clave-grupo Specification

## Purpose
Define cómo cada grupo obtiene una clave simétrica `K_G` que solo conocen sus
miembros: el navegador del administrador la genera y la envuelve para la
clave pública certificada de cada uno, el servidor guarda las envolturas sin
poder abrirlas, y cada miembro abre la suya en su navegador tras iniciar
sesión.

## Requirements
### Requirement: Generación y envoltura de la clave de grupo
Al crear un grupo, el navegador del administrador SHALL generar una `K_G`
AES-256 aleatoria y envolverla para cada miembro, él incluido, con
`RSA-OAEP(K_U, K_G)` (SHA-256) y la etiqueta OAEP
`"pi-tarjetas/clave-grupo/v1:v<keyVersion>"`. SHALL borrar los bytes de `K_G`
después de envolverla y NO SHALL enviarla al servidor.

#### Scenario: Una envoltura por miembro
- **WHEN** `generarClaveGrupo` recibe las claves públicas de tres miembros
- **THEN** devuelve tres `{ id, wrappedKey }`, cada `wrappedKey` de 256 bytes en base64, y las tres se abren con la `k_U` de su miembro y dan la misma `K_G` de 32 bytes

#### Scenario: Claves distintas en cada grupo
- **WHEN** se genera la clave de dos grupos con los mismos miembros
- **THEN** las dos `K_G` son distintas

#### Scenario: La envoltura no se abre como clave de tarjeta
- **WHEN** se intenta abrir una `w_G,U` sin etiqueta, como se abre la `w_U` de una tarjeta del paso 10
- **THEN** el descifrado falla

### Requirement: Solo claves públicas certificadas
El navegador del administrador SHALL pedir las claves públicas certificadas
de todos los miembros, él incluido, y verificar cada `σ_U` con `K_S` antes de
envolver `K_G`. Si falta alguna o alguna no verifica, NO SHALL enviar el alta
y SHALL mostrar qué miembro falla.

#### Scenario: Clave sustituida en la base de datos
- **WHEN** la clave pública de un miembro marcado no coincide con su certificado
- **THEN** el panel muestra «La clave de <nombre> no está certificada por el servidor» y no envía ninguna petición de alta

#### Scenario: Miembro sin certificado
- **WHEN** la ruta de claves públicas no devuelve a uno de los miembros marcados
- **THEN** el panel muestra el mismo mensaje con su nombre y no envía el alta

### Requirement: Validación de las envolturas en el servidor
El servidor SHALL aceptar el alta solo si llega exactamente una envoltura por
miembro, el creador está entre ellos y cada `wrappedKey` es base64 estricto
de 256 a 512 bytes que mide exactamente el módulo RSA de la clave pública de
ese miembro. SHALL guardar grupo, miembros y envolturas en una transacción.

#### Scenario: Envoltura de tamaño incorrecto
- **WHEN** una `wrappedKey` mide 255 bytes, o 512 bytes para un miembro con clave de 2048 bits
- **THEN** el servidor responde `400` y no guarda el grupo ni ninguna envoltura

#### Scenario: Envoltura que no es base64
- **WHEN** una `wrappedKey` contiene caracteres fuera del alfabeto base64, o no es una cadena
- **THEN** el servidor responde `400` con `{ "error": "Datos de grupo no válidos" }`

#### Scenario: Envolturas guardadas
- **WHEN** el alta es válida
- **THEN** cada fila de `GROUP_MEMBER` guarda la `wrappedGroupKey` de su miembro y `keyVersion = 1`, y la respuesta del alta no incluye ninguna envoltura

### Requirement: Reparto de la envoltura a cada miembro
`GET /api/private/groups` SHALL incluir en cada grupo `keyVersion` y
`wrappedKey`, la envoltura del usuario que pregunta. NO SHALL incluir las
envolturas de los demás miembros en ninguna respuesta.

#### Scenario: Cada miembro recibe la suya
- **WHEN** dos miembros de un grupo piden `GET /api/private/groups`
- **THEN** cada uno recibe la `wrappedKey` guardada en su propia fila, y son distintas

#### Scenario: Sin envolturas ajenas
- **WHEN** un miembro o el administrador creador piden sus grupos o la lista de administración
- **THEN** la lista `members` no contiene `wrappedKey` ni `wrappedGroupKey` de nadie

### Requirement: Apertura de la clave de grupo en el navegador
Tras iniciar sesión, el navegador SHALL abrir la `K_G` de cada grupo con `k_U`
y la etiqueta de su `keyVersion`, y guardarla solo en memoria como `CryptoKey`
AES-GCM no exportable con usos `wrapKey` y `unwrapKey`. Si no se abre, SHALL
indicarlo en ese grupo sin cerrar la sesión. Cerrar sesión SHALL borrarlas.

#### Scenario: Clave abierta
- **WHEN** un miembro inicia sesión y su envoltura es correcta
- **THEN** el panel «Mis grupos» indica «Clave del grupo abierta» y la sesión guarda una `CryptoKey` no exportable para ese grupo

#### Scenario: Envoltura alterada
- **WHEN** la `wrappedKey` de un grupo está alterada, es de otra versión o se envolvió para otro usuario
- **THEN** ese grupo muestra «No se ha podido abrir la clave de este grupo», no se guarda ninguna clave para él y los demás grupos se abren con normalidad

#### Scenario: Cerrar sesión
- **WHEN** el usuario cierra sesión o la sesión caduca
- **THEN** la sesión ya no guarda ninguna clave de grupo

### Requirement: Migración sin grupos sin clave
La migración que añade `wrappedGroupKey` y `keyVersion` a `GROUP_MEMBER` SHALL
negarse a aplicarse si existe algún grupo, con un mensaje que indique
borrarlos antes, y NO SHALL borrar datos por su cuenta.

#### Scenario: Quedan grupos del paso 12
- **WHEN** se aplica la migración con algún grupo en `USER_GROUP`
- **THEN** la migración falla con un mensaje que pide borrar los grupos y la base de datos queda como estaba

