// Grupo de usuarios (paso 12) tal como lo devuelve el repositorio:
// { id, name, createdBy, keyVersion, createdAt, hasContract, creatorName?, wrappedKey?, members: [{ id, name, email }] }
// wrappedKey es la envoltura de K_G del usuario que pregunta (paso 13).
// hasContract (paso 15) solo dice si hay contrato, sin ningún dato de él.
//
// Estas funciones deciden qué sale hacia el cliente. Nunca incluyen el rol
// de los usuarios ni material de claves de nadie más (claves públicas,
// certificados, sal, hash, envolturas de otros miembros): un miembro solo
// necesita saber con quién comparte el grupo y su propia envoltura de K_G.

const toMember = ({ id, name, email }) => ({ id, name, email });

/** Grupo visto por el administrador que lo creó. */
export function toAdminGroup(group) {
  return {
    id: group.id,
    name: group.name,
    keyVersion: group.keyVersion,
    hasContract: Boolean(group.hasContract),
    createdAt: group.createdAt,
    members: group.members.map(toMember),
  };
}

/** Grupo visto por uno de sus miembros. */
export function toMemberGroup(group) {
  return {
    id: group.id,
    name: group.name,
    keyVersion: group.keyVersion,
    wrappedKey: group.wrappedKey,
    hasContract: Boolean(group.hasContract),
    createdBy: { id: group.createdBy, name: group.creatorName },
    members: group.members.map(toMember),
  };
}
