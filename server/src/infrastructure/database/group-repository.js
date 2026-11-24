// Repositorio de grupos de usuarios (paso 12) sobre USER_GROUP y GROUP_MEMBER.
// Sin criptografía: el paso 13 añadirá a GROUP_MEMBER la clave de grupo K_G
// envuelta para cada miembro.

const GROUP_COLUMNS = ['USER_GROUP.id', 'USER_GROUP.name', 'USER_GROUP.createdBy', 'USER_GROUP.keyVersion', 'USER_GROUP.createdAt'];
const MEMBER_COLUMNS = ['GROUP_MEMBER.groupId', 'USER.id', 'USER.name', 'USER.email'];

/** Algún miembro no existe o no tiene clave pública certificada (paso 11). */
export class MissingMembersError extends Error {
  constructor() {
    super('Algún miembro no existe o no tiene clave certificada');
    this.name = 'MissingMembersError';
  }
}

/** El usuario pertenece a algún grupo, como miembro o como creador. */
export class MemberOfGroupError extends Error {
  constructor() {
    super('El usuario pertenece a algún grupo');
    this.name = 'MemberOfGroupError';
  }
}

/**
 * true si `userId` pertenece a algún grupo. Recibe `db` (knex o una
 * transacción) para poder usarse dentro de otra transacción, como la del
 * borrado de usuarios. El creador siempre es miembro, así que basta con
 * GROUP_MEMBER.
 */
export async function isGroupMember(db, userId) {
  return Boolean(await db('GROUP_MEMBER').select('userId').where({ userId }).first());
}

// Miembros { id, name, email } de cada grupo de `groupIds`, ordenados por id
// de usuario, en un Map groupId → miembros. Solo esas tres columnas de USER.
async function membersByGroup(db, groupIds) {
  const rows = await db('GROUP_MEMBER')
    .join('USER', 'USER.id', 'GROUP_MEMBER.userId')
    .select(MEMBER_COLUMNS)
    .whereIn('GROUP_MEMBER.groupId', groupIds)
    .orderBy('USER.id');
  const members = new Map(groupIds.map((id) => [id, []]));
  for (const { groupId, id, name, email } of rows) members.get(groupId).push({ id, name, email });
  return members;
}

// Añade a cada grupo su lista de miembros.
async function withMembers(db, groups) {
  const members = await membersByGroup(db, groups.map((group) => group.id));
  return groups.map((group) => ({ ...group, members: members.get(group.id) }));
}

export function createGroupRepository(knex) {
  return {
    /**
     * Crea el grupo `name` con `createdBy` como creador y `memberIds` (que
     * ya incluye al creador, sin repetidos) como miembros, en una
     * transacción. Dentro de la misma transacción comprueba que todos los
     * miembros existen y tienen clave pública y certificado; si no, lanza
     * MissingMembersError y no guarda nada. Devuelve el grupo con miembros.
     */
    async createWithMembers({ name, createdBy, memberIds }) {
      return knex.transaction(async (trx) => {
        const { count } = await trx('USER')
          .count({ count: 'id' })
          .whereIn('id', memberIds)
          .whereNotNull('publicKey')
          .whereNotNull('publicKeyCertificate')
          .first();
        if (Number(count) !== memberIds.length) throw new MissingMembersError();

        const [{ id }] = await trx('USER_GROUP').insert({ name, createdBy }).returning('id');
        await trx('GROUP_MEMBER').insert(memberIds.map((userId) => ({ groupId: id, userId })));

        const group = await trx('USER_GROUP').select(GROUP_COLUMNS).where({ id }).first();
        const [created] = await withMembers(trx, [group]);
        return created;
      });
    },

    /** Grupos creados por `userId`, ordenados por id, con sus miembros. */
    async listCreatedBy(userId) {
      const groups = await knex('USER_GROUP').select(GROUP_COLUMNS).where({ createdBy: userId }).orderBy('id');
      return withMembers(knex, groups);
    },

    /**
     * Grupos de los que `userId` es miembro, ordenados por id, con el nombre
     * del creador (creatorName) y sus miembros.
     */
    async listForMember(userId) {
      const groups = await knex('USER_GROUP')
        .join('USER as creator', 'creator.id', 'USER_GROUP.createdBy')
        .select([...GROUP_COLUMNS, 'creator.name as creatorName'])
        .whereIn('USER_GROUP.id', knex('GROUP_MEMBER').select('groupId').where({ userId }))
        .orderBy('USER_GROUP.id');
      return withMembers(knex, groups);
    },

    /**
     * Borra el grupo `groupId` solo si lo creó `userId` (la cascada borra sus
     * miembros). Devuelve true si lo ha borrado: false tanto si no existe como
     * si es de otro, sin distinguir.
     */
    async removeCreatedBy(groupId, userId) {
      return (await knex('USER_GROUP').where({ id: groupId, createdBy: userId }).del()) > 0;
    },

    /** true si `userId` pertenece a algún grupo. */
    async isMember(userId) {
      return isGroupMember(knex, userId);
    },
  };
}
