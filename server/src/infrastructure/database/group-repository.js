// Repositorio de grupos de usuarios (pasos 12 y 13) sobre USER_GROUP y
// GROUP_MEMBER. Cada fila de GROUP_MEMBER guarda la clave de grupo K_G
// envuelta para ese miembro (wrappedGroupKey) y su versión (keyVersion). El
// servidor no puede abrir ninguna: solo comprueba su tamaño.

import { Buffer } from 'node:buffer';
import { createPublicKey } from 'node:crypto';
import { deleteCardsOfCreatedGroup } from './group-card-repository.js';

// hasContract (paso 15): 1 si el grupo tiene fila en GROUP_CONTRACT. Solo la
// existencia, sin leer ninguna columna del contrato.
const HAS_CONTRACT = 'EXISTS (SELECT 1 FROM GROUP_CONTRACT WHERE GROUP_CONTRACT.groupId = USER_GROUP.id) AS hasContract';
const GROUP_COLUMNS = ['USER_GROUP.id', 'USER_GROUP.name', 'USER_GROUP.createdBy', 'USER_GROUP.keyVersion', 'USER_GROUP.createdAt'];
const INITIAL_KEY_VERSION = 1;
const MEMBER_COLUMNS = ['GROUP_MEMBER.groupId', 'USER.id', 'USER.name', 'USER.email'];

/** Algún miembro no existe o no tiene clave pública certificada (paso 11). */
export class MissingMembersError extends Error {
  constructor() {
    super('Algún miembro no existe o no tiene clave certificada');
    this.name = 'MissingMembersError';
  }
}

/** Alguna envoltura no mide lo que el módulo RSA de la clave de su miembro. */
export class InvalidWrappedKeysError extends Error {
  constructor() {
    super('Alguna clave de grupo envuelta no es válida');
    this.name = 'InvalidWrappedKeysError';
  }
}

// Bytes del módulo RSA de K_U (SPKI en base64): lo que mide RSA-OAEP(K_U, ·).
// null si la clave guardada no es RSA o no se puede leer.
function rsaModulusBytes(publicKey) {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'rsa') return null;
    return key.asymmetricKeyDetails.modulusLength / 8;
  } catch {
    return null;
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
     * Crea el grupo `name` con `createdBy` como creador y `members` = [{ id,
     * wrappedKey }] (que ya incluye al creador, sin repetidos), con la clave
     * en la versión 1, en una transacción. Dentro de la misma transacción
     * comprueba que todos los miembros existen y tienen clave pública y
     * certificado (si no, MissingMembersError) y que cada wrappedKey mide
     * exactamente el módulo RSA de su K_U (si no, InvalidWrappedKeysError).
     * Si algo falla no guarda nada. Devuelve el grupo con miembros.
     */
    async createWithMembers({ name, createdBy, members }) {
      return knex.transaction(async (trx) => {
        const ids = members.map((member) => member.id);
        const keys = await trx('USER')
          .select('id', 'publicKey')
          .whereIn('id', ids)
          .whereNotNull('publicKey')
          .whereNotNull('publicKeyCertificate');
        if (keys.length !== ids.length) throw new MissingMembersError();

        const modulusById = new Map(keys.map(({ id, publicKey }) => [id, rsaModulusBytes(publicKey)]));
        for (const { id, wrappedKey } of members) {
          if (Buffer.from(wrappedKey, 'base64').length !== modulusById.get(id)) throw new InvalidWrappedKeysError();
        }

        const [{ id }] = await trx('USER_GROUP').insert({ name, createdBy, keyVersion: INITIAL_KEY_VERSION }).returning('id');
        await trx('GROUP_MEMBER').insert(members.map((member) => ({
          groupId: id,
          userId: member.id,
          wrappedGroupKey: member.wrappedKey,
          keyVersion: INITIAL_KEY_VERSION,
        })));

        const group = await trx('USER_GROUP').select([...GROUP_COLUMNS, trx.raw(HAS_CONTRACT)]).where({ id }).first();
        const [created] = await withMembers(trx, [group]);
        return created;
      });
    },

    /** Grupos creados por `userId`, ordenados por id, con sus miembros. */
    async listCreatedBy(userId) {
      const groups = await knex('USER_GROUP').select([...GROUP_COLUMNS, knex.raw(HAS_CONTRACT)]).where({ createdBy: userId }).orderBy('id');
      return withMembers(knex, groups);
    },

    /**
     * Grupos de los que `userId` es miembro, ordenados por id, con el nombre
     * del creador (creatorName), la envoltura de K_G de `userId`
     * (wrappedKey, de su propia fila) y los miembros. Nunca las envolturas
     * de los demás.
     */
    async listForMember(userId) {
      const groups = await knex('USER_GROUP')
        .join('GROUP_MEMBER as mine', function joinMine() {
          this.on('mine.groupId', '=', 'USER_GROUP.id').andOnVal('mine.userId', '=', userId);
        })
        .join('USER as creator', 'creator.id', 'USER_GROUP.createdBy')
        .select([...GROUP_COLUMNS, knex.raw(HAS_CONTRACT), 'creator.name as creatorName', 'mine.wrappedGroupKey as wrappedKey'])
        .orderBy('USER_GROUP.id');
      return withMembers(knex, groups);
    },

    /**
     * Borra el grupo `groupId` solo si lo creó `userId`, con sus tarjetas
     * (paso 14), en una transacción: la cascada de USER_GROUP borra sus
     * miembros y sus filas de GROUP_CARD, pero no las de CARD. Devuelve true
     * si lo ha borrado: false tanto si no existe como si es de otro.
     */
    async removeCreatedBy(groupId, userId) {
      return knex.transaction(async (trx) => {
        await deleteCardsOfCreatedGroup(trx, groupId, userId);
        return (await trx('USER_GROUP').where({ id: groupId, createdBy: userId }).del()) > 0;
      });
    },

    /** true si `userId` pertenece a algún grupo. */
    async isMember(userId) {
      return isGroupMember(knex, userId);
    },
  };
}
