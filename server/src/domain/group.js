// Grupo de usuarios (paso 12) tal como lo devuelve el repositorio:
// { id, name, createdBy, keyVersion, createdAt, creatorName?, members: [{ id, name, email }] }
//
// Estas funciones deciden qué sale hacia el cliente. Nunca incluyen el rol
// de los usuarios ni material de claves (claves públicas, certificados, sal,
// hash): un miembro solo necesita saber con quién comparte el grupo.

const toMember = ({ id, name, email }) => ({ id, name, email });

/** Grupo visto por el administrador que lo creó. */
export function toAdminGroup(group) {
  return {
    id: group.id,
    name: group.name,
    keyVersion: group.keyVersion,
    createdAt: group.createdAt,
    members: group.members.map(toMember),
  };
}

/** Grupo visto por uno de sus miembros. */
export function toMemberGroup(group) {
  return {
    id: group.id,
    name: group.name,
    createdBy: { id: group.createdBy, name: group.creatorName },
    members: group.members.map(toMember),
  };
}
