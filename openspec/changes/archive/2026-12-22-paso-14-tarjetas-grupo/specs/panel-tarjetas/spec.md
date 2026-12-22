# Spec Delta

## MODIFIED Requirements

### Requirement: Acceso solo a las tarjetas propias
Todas las rutas bajo `/api/private/cards` SHALL pasar por el middleware de
autenticación de la sección privada y operar únicamente sobre las tarjetas
relacionadas con el usuario del token en `USER_CARD`. Ser administrador NO
SHALL dar acceso a las tarjetas de otros usuarios. Un `:id` que no sea un UUID
o que corresponda a una tarjeta no relacionada con el usuario SHALL responder
`404` con `{ "error": "Tarjeta no encontrada" }`, sin distinguir si existe.
Modificar o borrar SHALL exigir además que el usuario sea el propietario
(`isOwner = true`); si está relacionado pero no es el propietario, el servidor
SHALL responder `403` con `{ "error": "Acceso denegado" }` sin cambiar nada.
Las tarjetas grupales siguen la spec `tarjetas-grupo`: por estas rutas un
miembro del grupo recibe `403` y quien no lo es, `404`.

#### Scenario: Petición sin token
- **WHEN** se envía `GET /api/private/cards` sin cabecera `Authorization`
- **THEN** el servidor responde `401` con `{ "error": "No autenticado" }`

#### Scenario: El administrador no ve las tarjetas de los empleados
- **WHEN** el administrador de prueba envía `GET /api/private/cards` y el empleado de prueba tiene una tarjeta
- **THEN** la respuesta no incluye la tarjeta del empleado

#### Scenario: Modificar o borrar la tarjeta de otro usuario
- **WHEN** el administrador de prueba envía `PATCH` o `DELETE /api/private/cards/:id` con el id de la tarjeta del empleado
- **THEN** el servidor responde `404` con `{ "error": "Tarjeta no encontrada" }` y la tarjeta no cambia

#### Scenario: Identificador que no es un UUID
- **WHEN** un usuario envía `DELETE /api/private/cards/123`
- **THEN** el servidor responde `404`

#### Scenario: Usuario relacionado que no es propietario
- **WHEN** existe en `USER_CARD` una relación con `isOwner = false` entre un usuario y una tarjeta (insertada directamente en la base de datos, como en la fase 2) y ese usuario envía `PATCH` o `DELETE` sobre ella
- **THEN** el servidor responde `403` con `{ "error": "Acceso denegado" }` y la tarjeta no cambia

#### Scenario: Tarjeta grupal por la ruta personal
- **WHEN** un miembro de un grupo envía `PATCH` o `DELETE /api/private/cards/:id` con el id de una tarjeta de ese grupo
- **THEN** el servidor responde `403` con `{ "error": "Acceso denegado" }` y la tarjeta no cambia

### Requirement: Listado de tarjetas enmascaradas
El sistema SHALL exponer `GET /api/private/cards`, que responde `200` con
`{ "cards": [ { "id", "number": { "iv", "ciphertext" }, "expiry": { "iv", "ciphertext" }, "cvv": { "iv", "ciphertext" }, "wrappedKey", "createdAt" } ] }`
ordenadas por fecha de alta ascendente, donde cada valor es el texto cifrado
guardado en `CARD` y `wrappedKey` la clave envuelta de la fila de `USER_CARD`
del usuario del token. La respuesta NO SHALL incluir ningún dato de la
tarjeta en claro ni `last4`, que el servidor ya no puede calcular. La
respuesta SHALL incluir también `groupCards`, definida en `tarjetas-grupo`.

#### Scenario: Usuario con una tarjeta
- **WHEN** el empleado de prueba envía `GET /api/private/cards`
- **THEN** el servidor responde `200` con su tarjeta, que tiene exactamente `id`, `number`, `expiry`, `cvv`, `wrappedKey` y `createdAt`, con los mismos valores que su fila en `CARD` y su `wrappedKey` en `USER_CARD`

#### Scenario: Usuario sin tarjetas
- **WHEN** un usuario sin tarjetas envía `GET /api/private/cards`
- **THEN** el servidor responde `200` con `cards` igual a `[]`

## ADDED Requirements

### Requirement: Tarjetas de grupo en el panel
El dashboard «Mis tarjetas» SHALL mostrar, después de las tarjetas propias,
las tarjetas de los grupos del usuario, enmascaradas igual que las propias y
con una etiqueta `Grupo: <nombre>`, descifradas con la `K_G` de la sesión,
cargada una sola vez y compartida con «Mis grupos». Si la `K_G` no se ha
podido abrir o la tarjeta no se descifra, SHALL mostrarse como dañada sin
impedir ver las demás.

#### Scenario: Empleado ve la tarjeta de su grupo
- **WHEN** un empleado miembro de un grupo con una tarjeta acabada en 4444 inicia sesión
- **THEN** «Mis tarjetas» muestra `•••• 4444` con la etiqueta `Grupo: <nombre>` y sin «Editar» ni «Eliminar»

#### Scenario: Clave de grupo que no se abre
- **WHEN** la `K_G` de un grupo no se ha podido abrir
- **THEN** sus tarjetas se muestran como dañadas y las tarjetas propias y las de otros grupos se ven con normalidad

### Requirement: Gestión de tarjetas de grupo en el panel
Una tarjeta grupal SHALL mostrarse sin «Editar» ni «Eliminar» salvo que
`canManage` sea `true`; en ese caso, editar y borrar SHALL usar las rutas de
administración del grupo. El formulario de alta de un administrador que ha
creado grupos SHALL ofrecer un selector «Guardar en» con «Mis tarjetas» (por
defecto) y cada uno de esos grupos.

#### Scenario: El administrador crea una tarjeta en su grupo
- **WHEN** el administrador elige un grupo suyo en «Guardar en», rellena el formulario con datos válidos y lo envía
- **THEN** el navegador envía la tarjeta a la ruta de alta del grupo y la tarjeta aparece en la lista con la etiqueta del grupo y con «Editar» y «Eliminar»

#### Scenario: Empleado sin grupos creados
- **WHEN** un empleado abre el formulario de alta
- **THEN** no ve el selector «Guardar en» y la tarjeta se guarda en sus tarjetas personales

### Requirement: Vista en claro de una tarjeta
Cada tarjeta que se haya podido descifrar, propia o grupal, SHALL ofrecer un
botón «Ver datos». Al pulsarlo, el cliente SHALL descifrar la tarjeta en ese
momento y mostrar en su fila el número completo (en grupos de 4 dígitos), la
caducidad `MM/AAAA` y el CVV, con «Ocultar» y una cuenta atrás.

#### Scenario: Ver los datos de una tarjeta propia
- **WHEN** el empleado de prueba pulsa «Ver datos» en su tarjeta
- **THEN** la fila muestra `4111 1111 1111 1111`, la caducidad y el CVV, con «Ocultar»

#### Scenario: Miembro ve en claro una tarjeta grupal
- **WHEN** un empleado miembro pulsa «Ver datos» en una tarjeta de su grupo
- **THEN** ve el número, la caducidad y el CVV completos, descifrados con la `K_G` de su sesión

### Requirement: Ocultación de la vista en claro
Los datos en claro SHALL ocultarse a los 30 segundos, al pulsar «Ocultar»,
al pulsar «Ver datos» en otra tarjeta, al editarla, al cerrar sesión o
cuando la pestaña deja de estar visible.

#### Scenario: Ocultación automática
- **WHEN** han pasado 30 segundos desde que se pulsó «Ver datos»
- **THEN** la fila vuelve a mostrar solo `•••• 1111` y la caducidad

#### Scenario: Una sola tarjeta a la vez
- **WHEN** el usuario está viendo los datos de una tarjeta y pulsa «Ver datos» en otra
- **THEN** la primera vuelve a estar enmascarada y solo se ven los datos de la segunda

#### Scenario: Cambiar de pestaña
- **WHEN** el usuario está viendo los datos de una tarjeta y cambia a otra pestaña del navegador
- **THEN** los datos se ocultan y al volver la tarjeta sigue enmascarada

### Requirement: Sin rastro de la vista en claro
Los datos en claro NO SHALL escribirse en la consola, el almacenamiento del
navegador, la URL ni el portapapeles, y NO SHALL conservarse en el estado del
panel una vez ocultos.

#### Scenario: Sin rastro de los datos
- **WHEN** el usuario ha visto los datos de una tarjeta y se han ocultado
- **THEN** ni la consola, ni `localStorage`, ni `sessionStorage`, ni la URL contienen el número ni el CVV
