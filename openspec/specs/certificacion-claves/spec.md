# certificacion-claves Specification

## Purpose
Define cómo certifica el servidor la clave pública de cada usuario con su
propio par de firma, y cómo comprueba el navegador ese certificado antes de
usar la clave pública de otro usuario.

## Requirements

### Requirement: Par de firma del servidor
El servidor SHALL firmar con un par ECDSA P-256 `(K_S, k_S)` y SHA-256. La
clave privada `k_S` SHALL leerse al arrancar de un fichero fuera de la base
de datos y del control de versiones, y SHALL NOT aparecer en ninguna
respuesta ni en ningún log. Si el fichero no existe o no contiene una clave
ECDSA P-256 válida, el servidor SHALL NOT arrancar y SHALL indicar el
comando que la genera. SHALL NOT existir una clave de firma de desarrollo
por defecto.

#### Scenario: Arranque sin clave de firma
- **WHEN** el servidor arranca y no encuentra el fichero de `k_S`
- **THEN** termina con un mensaje que indica cómo generarla, sin escuchar en ningún puerto

#### Scenario: Clave de otro tipo
- **WHEN** el fichero de `k_S` contiene una clave RSA
- **THEN** el servidor no arranca

### Requirement: Certificado de la clave pública de cada usuario
El servidor SHALL guardar para cada usuario con clave pública el certificado
`σ_U = Sig_kS(M_U)`, donde `M_U` es la codificación UTF-8 de
`JSON.stringify(["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U])` y
`K_U` es la clave pública en base64 tal como está guardada. La firma SHALL
tener formato IEEE P1363 (64 bytes) y guardarse en base64. El alta de un
usuario SHALL crear el usuario y su certificado en una misma transacción.

#### Scenario: Alta certificada
- **WHEN** el administrador da de alta un usuario con su clave pública
- **THEN** el usuario queda guardado con un certificado que verifica con `K_S` para su id, su email y su clave

#### Scenario: Fallo al firmar
- **WHEN** la firma falla durante el alta
- **THEN** no queda guardado ningún usuario nuevo

### Requirement: Consulta de claves públicas certificadas
El servidor SHALL ofrecer `GET /api/private/admin/public-keys?ids=<lista>`
solo a administradores autenticados. `ids` SHALL ser una lista de entre 1 y
50 enteros positivos distintos separados por comas. La respuesta SHALL
contener, para cada usuario pedido que exista y tenga clave y certificado,
solo `id`, `email`, `publicKey` y `certificate`.

#### Scenario: Administrador pide claves
- **WHEN** un administrador pide las claves de dos usuarios certificados
- **THEN** recibe `200` con los dos usuarios, cada uno con `id`, `email`, `publicKey` y `certificate`

#### Scenario: Empleado pide claves
- **WHEN** un empleado autenticado llama a la ruta
- **THEN** recibe `403` y ninguna clave

#### Scenario: Sin sesión
- **WHEN** se llama a la ruta sin token o con un token no válido
- **THEN** recibe `401`

#### Scenario: Lista mal formada
- **WHEN** `ids` falta, está vacío, tiene más de 50 elementos, repite un valor o contiene algo que no es un entero positivo
- **THEN** recibe `400` y no se consulta la base de datos

#### Scenario: Sin fugas de material secreto
- **WHEN** se pide la clave de cualquier usuario
- **THEN** la respuesta no contiene la sal, el hash de la clave de login, la clave privada cifrada ni su VI

#### Scenario: Usuario inexistente o sin certificado
- **WHEN** uno de los ids no existe o su usuario no tiene certificado
- **THEN** ese id no aparece en la respuesta y el resto sí

### Requirement: Verificación del certificado en el cliente
El cliente SHALL conocer `K_S` desde la compilación, no desde una respuesta
de la API. Antes de usar la clave pública de otro usuario, el cliente SHALL
verificar `σ_U` sobre `M_U` reconstruido con el `id`, el `email` y la
`publicKey` recibidos. Solo si la firma es válida SHALL importar la clave. Si
no lo es, SHALL rechazar la clave sin usarla.

#### Scenario: Certificado válido
- **WHEN** el cliente verifica la clave de un usuario tal como la devuelve el servidor
- **THEN** obtiene la clave pública RSA-OAEP importada

#### Scenario: Clave pública sustituida en la base de datos
- **WHEN** `publicKey` de un usuario se ha cambiado en la base de datos por otra clave válida
- **THEN** la verificación falla y la clave no se usa

#### Scenario: Certificado copiado de otro usuario
- **WHEN** a un usuario se le ponen la `publicKey` y el `certificate` de otro
- **THEN** la verificación falla, porque el id y el email no coinciden

#### Scenario: Firma de otro contexto
- **WHEN** el certificado es una firma válida de `k_S` sobre un mensaje sin la etiqueta `pi-tarjetas/clave-publica/v1`
- **THEN** la verificación falla

#### Scenario: Certificado alterado
- **WHEN** se cambia cualquier byte del certificado
- **THEN** la verificación falla

#### Scenario: Clave certificada demasiado corta
- **WHEN** el certificado es válido pero `publicKey` es una clave RSA de menos de 2048 bits
- **THEN** la verificación falla y la clave no se usa
