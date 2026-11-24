# Spec Delta

## MODIFIED Requirements

### Requirement: Eliminación de usuarios
El sistema SHALL exponer `DELETE /api/private/admin/users/:id`, que borra el
usuario y responde `204` sin cuerpo. Un administrador NO SHALL poder
eliminarse a sí mismo: en ese caso el servidor SHALL responder `400` con
`{ "error": "No puedes eliminar tu propia cuenta" }`. Como el que borra es
siempre un administrador distinto del borrado, siempre queda al menos un
administrador. Si el usuario pertenece a algún grupo, como miembro o como
creador, el servidor SHALL responder `409` con
`{ "error": "El usuario pertenece a algún grupo" }` sin borrar nada.

#### Scenario: Eliminar un empleado
- **WHEN** un administrador envía `DELETE /api/private/admin/users/:id` con el id de un empleado
- **THEN** el servidor responde `204`, el usuario desaparece de la lista y ya no puede iniciar sesión

#### Scenario: Autoeliminación
- **WHEN** un administrador intenta eliminar su propia cuenta
- **THEN** el servidor responde `400` con `{ "error": "No puedes eliminar tu propia cuenta" }` y la cuenta sigue existiendo

#### Scenario: Eliminar un usuario inexistente
- **WHEN** un administrador elimina un id que no existe
- **THEN** el servidor responde `404` con `{ "error": "Usuario no encontrado" }`

#### Scenario: Usuario que pertenece a un grupo
- **WHEN** un administrador elimina a un usuario que es miembro o creador de algún grupo
- **THEN** el servidor responde `409` con `{ "error": "El usuario pertenece a algún grupo" }` y el usuario sigue existiendo, con sus tarjetas y sus grupos
