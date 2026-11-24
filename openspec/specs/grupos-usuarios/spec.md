# grupos-usuarios Specification

## Purpose
Define los grupos de usuarios que crea un administrador: quién puede
crearlos, verlos y borrarlos, qué datos ve cada miembro y qué validaciones
se aplican. Es la base de la clave de grupo, las tarjetas grupales y el
contrato de los pasos siguientes.

## Requirements

### Requirement: Alta de grupos
El sistema SHALL exponer `POST /api/private/admin/groups`, solo para
administradores, con el cuerpo `{ "name", "memberIds" }`. SHALL crear el
grupo con quien lo pide como creador y miembro, más los usuarios de
`memberIds`, todo en una sola transacción, y SHALL responder `201` con el
grupo y sus miembros.

#### Scenario: Crear un grupo
- **WHEN** un administrador envía `POST /api/private/admin/groups` con un nombre válido y los ids de dos empleados con clave certificada
- **THEN** el servidor responde `201` con `{ id, name, keyVersion, createdAt, members }`, `keyVersion` igual a `1` y `members` = `[{ id, name, email }]` ordenado por id con tres miembros: el administrador y los dos empleados

#### Scenario: El creador en la lista de miembros
- **WHEN** `memberIds` incluye también el id del administrador que crea el grupo
- **THEN** el grupo se crea y el administrador aparece una sola vez entre los miembros

#### Scenario: Solo el creador
- **WHEN** `memberIds` solo contiene el id del administrador que crea el grupo
- **THEN** el servidor responde `400` con `{ "error": "Datos de grupo no válidos" }`, porque un grupo necesita al menos otro miembro

#### Scenario: Empleado intenta crear un grupo
- **WHEN** un empleado envía `POST /api/private/admin/groups`
- **THEN** el servidor responde `403` y no crea ningún grupo

#### Scenario: Sin sesión
- **WHEN** se envía `POST /api/private/admin/groups` sin token o con un token no válido
- **THEN** el servidor responde `401` y no crea ningún grupo

### Requirement: Validación de los datos del grupo
El servidor SHALL rechazar con `400` y `{ "error": "Datos de grupo no válidos" }`,
sin crear nada, un alta con campos desconocidos, JSON ilegible, un `name`
que sin espacios en los extremos esté vacío o pase de 100 caracteres, o un
`memberIds` que no sea un array de 1 a 49 enteros positivos distintos.

#### Scenario: Nombre vacío o demasiado largo
- **WHEN** `name` es `"   "` o tiene 101 caracteres
- **THEN** el servidor responde `400` con `{ "error": "Datos de grupo no válidos" }`

#### Scenario: Lista de miembros no válida
- **WHEN** `memberIds` está vacío, tiene ids repetidos, tiene algo que no es un entero positivo, tiene más de 49 elementos o no es un array
- **THEN** el servidor responde `400` con `{ "error": "Datos de grupo no válidos" }`

#### Scenario: Campos desconocidos
- **WHEN** el cuerpo incluye un campo como `createdBy` o `keyVersion`
- **THEN** el servidor responde `400` y no crea ningún grupo

#### Scenario: JSON ilegible
- **WHEN** un administrador envía un cuerpo que no es JSON válido
- **THEN** el servidor responde `400` con `{ "error": "Datos de grupo no válidos" }`

### Requirement: Miembros con clave certificada
Cada miembro de un grupo SHALL existir y tener clave pública y certificado.
Si no, el servidor SHALL responder `400` con
`{ "error": "Algún miembro no existe o no tiene clave certificada" }`, sin
decir cuál y sin crear nada.

#### Scenario: Miembro inexistente o sin clave certificada
- **WHEN** `memberIds` incluye un id que no existe o el de un usuario sin certificado de clave pública
- **THEN** el servidor responde `400` con `{ "error": "Algún miembro no existe o no tiene clave certificada" }` y no crea el grupo ni ninguno de sus miembros

### Requirement: Grupos del administrador
El sistema SHALL exponer `GET /api/private/admin/groups`, solo para
administradores, que responde `{ "groups": [...] }` con los grupos **creados
por quien pregunta**, ordenados por id. Un administrador NO SHALL ver los
grupos creados por otro administrador.

#### Scenario: Listar mis grupos
- **WHEN** un administrador que ha creado dos grupos pide `GET /api/private/admin/groups`
- **THEN** recibe esos dos grupos, cada uno como `{ id, name, keyVersion, createdAt, members: [{ id, name, email }] }`

#### Scenario: Grupos de otro administrador
- **WHEN** un segundo administrador pide `GET /api/private/admin/groups`
- **THEN** no recibe los grupos creados por el primero

#### Scenario: Empleado pide la lista de administración
- **WHEN** un empleado pide `GET /api/private/admin/groups`
- **THEN** el servidor responde `403`

### Requirement: Borrado de grupos
El sistema SHALL exponer `DELETE /api/private/admin/groups/:id`, que borra
el grupo y sus miembros y responde `204` sin cuerpo. Solo el administrador
que creó el grupo SHALL poder borrarlo. Si el grupo no existe, el id no es
un entero positivo o lo creó otro administrador, el servidor SHALL responder
`404` con `{ "error": "Grupo no encontrado" }`, sin distinguir entre esos
casos.

#### Scenario: Borrar un grupo propio
- **WHEN** el administrador que creó un grupo lo borra
- **THEN** el servidor responde `204` y el grupo desaparece de su lista y de la de sus miembros

#### Scenario: Borrar el grupo de otro administrador
- **WHEN** un administrador intenta borrar un grupo creado por otro
- **THEN** el servidor responde `404` con `{ "error": "Grupo no encontrado" }` y el grupo sigue existiendo

#### Scenario: Grupo inexistente o id no válido
- **WHEN** un administrador borra el id `99999` o el id `abc`
- **THEN** el servidor responde `404` con `{ "error": "Grupo no encontrado" }`

#### Scenario: Empleado intenta borrar un grupo
- **WHEN** un empleado, aunque sea miembro, envía `DELETE /api/private/admin/groups/:id`
- **THEN** el servidor responde `403` y el grupo sigue existiendo

### Requirement: Grupos del miembro
El sistema SHALL exponer `GET /api/private/groups` a cualquier usuario
autenticado. Responde `{ "groups": [...] }` con **solo** los grupos a los que
pertenece quien pregunta, ordenados por id. NO SHALL incluir el rol de los
usuarios ni ningún material de claves.

#### Scenario: Miembro ve su grupo
- **WHEN** un empleado miembro de un grupo pide `GET /api/private/groups`
- **THEN** recibe ese grupo como `{ id, name, createdBy: { id, name }, members: [{ id, name, email }] }`, con todos los miembros

#### Scenario: Usuario sin grupos
- **WHEN** un usuario que no pertenece a ningún grupo pide `GET /api/private/groups`
- **THEN** recibe `{ "groups": [] }`

#### Scenario: Grupos ajenos
- **WHEN** existe un grupo del que el usuario no es miembro
- **THEN** ese grupo no aparece en su respuesta

#### Scenario: Sin fugas de datos
- **WHEN** un miembro pide `GET /api/private/groups`
- **THEN** la respuesta no contiene `isAdmin`, `publicKey`, `publicKeyCertificate`, sal, hash ni clave privada cifrada de ningún usuario

#### Scenario: Sin sesión
- **WHEN** se pide `GET /api/private/groups` sin token
- **THEN** el servidor responde `401`

### Requirement: Mis grupos en el cliente
El cliente SHALL mostrar a todo usuario un panel «Mis grupos» con el nombre
de cada grupo, quién lo administra y sus miembros, o «No perteneces a ningún
grupo».

#### Scenario: Usuario sin grupos en el panel
- **WHEN** un usuario que no pertenece a ningún grupo inicia sesión
- **THEN** el panel «Mis grupos» muestra «No perteneces a ningún grupo»

### Requirement: Administración de grupos en el cliente
El cliente SHALL mostrar a los administradores una sección «Grupos» para
crear grupos (nombre y casillas de miembros, sin uno mismo, que se añade
siempre), ver los que ha creado con sus miembros y borrarlos con
confirmación. Los errores del servidor SHALL mostrarse en la alerta.

#### Scenario: Crear un grupo desde el panel
- **WHEN** un administrador escribe un nombre, marca dos usuarios y pulsa «Crear grupo»
- **THEN** el grupo aparece en su lista con los dos usuarios y él mismo

#### Scenario: Borrar con confirmación
- **WHEN** un administrador pulsa «Eliminar» en uno de sus grupos y después «Confirmar»
- **THEN** el grupo desaparece de la lista

#### Scenario: Empleado ve sus grupos
- **WHEN** un empleado que pertenece a un grupo inicia sesión
- **THEN** ve el panel «Mis grupos» con ese grupo y no ve la sección de administración de grupos
