## MODIFIED Requirements

### Requirement: Grupos del administrador
El sistema SHALL exponer `GET /api/private/admin/groups`, solo para
administradores, que responde `{ "groups": [...] }` con los grupos **creados
por quien pregunta**, ordenados por id. Un administrador NO SHALL ver los
grupos creados por otro administrador. Cada grupo SHALL indicar con
`hasContract` si tiene contrato, sin incluir ningún dato del contrato.

#### Scenario: Listar mis grupos
- **WHEN** un administrador que ha creado dos grupos pide `GET /api/private/admin/groups`
- **THEN** recibe esos dos grupos, cada uno como `{ id, name, keyVersion, hasContract, createdAt, members: [{ id, name, email }] }`

#### Scenario: Grupos de otro administrador
- **WHEN** un segundo administrador pide `GET /api/private/admin/groups`
- **THEN** no recibe los grupos creados por el primero

#### Scenario: Empleado pide la lista de administración
- **WHEN** un empleado pide `GET /api/private/admin/groups`
- **THEN** el servidor responde `403`

### Requirement: Grupos del miembro
El sistema SHALL exponer `GET /api/private/groups` a cualquier usuario
autenticado. Responde `{ "groups": [...] }` con **solo** los grupos a los que
pertenece quien pregunta, ordenados por id, cada uno con `keyVersion`, la
`wrappedKey` de quien pregunta y `hasContract`. NO SHALL incluir el rol de
los usuarios, las envolturas de otros miembros, el contrato ni otro material
de claves.

#### Scenario: Miembro ve su grupo
- **WHEN** un empleado miembro de un grupo pide `GET /api/private/groups`
- **THEN** recibe ese grupo como `{ id, name, keyVersion, wrappedKey, hasContract, createdBy: { id, name }, members: [{ id, name, email }] }`, con todos los miembros y su propia envoltura

#### Scenario: Usuario sin grupos
- **WHEN** un usuario que no pertenece a ningún grupo pide `GET /api/private/groups`
- **THEN** recibe `{ "groups": [] }`

#### Scenario: Grupos ajenos
- **WHEN** existe un grupo del que el usuario no es miembro
- **THEN** ese grupo no aparece en su respuesta

#### Scenario: Sin fugas de datos
- **WHEN** un miembro pide `GET /api/private/groups`
- **THEN** la respuesta no contiene `isAdmin`, `publicKey`, `publicKeyCertificate`, sal, hash, clave privada cifrada, la envoltura de ningún otro usuario ni ningún campo del contrato

#### Scenario: Sin sesión
- **WHEN** se pide `GET /api/private/groups` sin token
- **THEN** el servidor responde `401`

### Requirement: Mis grupos en el cliente
El cliente SHALL mostrar a todo usuario un panel «Mis grupos» con, para cada
grupo:

- el nombre;
- quién lo administra;
- sus miembros;
- si su clave de grupo se ha abierto;
- «Descargar contrato» o «Sin contrato».

Si el usuario no pertenece a ningún grupo, el panel SHALL mostrar «No
perteneces a ningún grupo».

#### Scenario: Usuario sin grupos en el panel
- **WHEN** un usuario que no pertenece a ningún grupo inicia sesión
- **THEN** el panel «Mis grupos» muestra «No perteneces a ningún grupo»

#### Scenario: Estado de la clave en el panel
- **WHEN** un miembro inicia sesión
- **THEN** cada grupo muestra «Clave del grupo abierta» o «No se ha podido abrir la clave de este grupo»

#### Scenario: Contrato en el panel
- **WHEN** un miembro inicia sesión y uno de sus grupos tiene contrato
- **THEN** ese grupo muestra «Descargar contrato»

### Requirement: Administración de grupos en el cliente
El cliente SHALL mostrar a los administradores una sección «Grupos» para
crear grupos (nombre y casillas de miembros, sin uno mismo, que se añade
siempre), ver los que ha creado con sus miembros y borrarlos con
confirmación. Al crear, SHALL:

1. verificar las claves certificadas y generar y envolver `K_G` antes de
   enviar;
2. guardar `K_G` en la sesión como clave no exportable;
3. generar, cifrar y enviar el contrato del grupo nuevo.

Si un grupo propio no tiene contrato, SHALL ofrecer «Generar contrato». Los
errores SHALL mostrarse en la alerta.

#### Scenario: Crear un grupo desde el panel
- **WHEN** un administrador escribe un nombre, marca dos usuarios con clave certificada y pulsa «Crear grupo»
- **THEN** el navegador envía una envoltura para cada uno y para el administrador, después envía el contrato cifrado, y el grupo aparece en su lista con los tres y con contrato

#### Scenario: Falla el envío del contrato
- **WHEN** el grupo se crea pero el envío del contrato falla
- **THEN** el grupo aparece en la lista con «Generar contrato» y la alerta explica el error

#### Scenario: Generar el contrato de un grupo existente
- **WHEN** el creador pulsa «Generar contrato» en un grupo sin contrato cuya `K_G` tiene en la sesión
- **THEN** el navegador genera, cifra y envía el contrato, y el botón desaparece

#### Scenario: Borrar con confirmación
- **WHEN** un administrador pulsa «Eliminar» en uno de sus grupos y después «Confirmar»
- **THEN** el grupo desaparece de la lista

#### Scenario: Empleado ve sus grupos
- **WHEN** un empleado que pertenece a un grupo inicia sesión
- **THEN** ve el panel «Mis grupos» con ese grupo y no ve la sección de administración de grupos
