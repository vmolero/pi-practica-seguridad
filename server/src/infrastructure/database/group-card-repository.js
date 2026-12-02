// Repositorio de tarjetas de grupo (paso 14) sobre CARD, GROUP_CARD,
// USER_GROUP y GROUP_MEMBER. Los valores cifrados están en CARD, igual que los
// de una tarjeta personal; GROUP_CARD guarda el grupo y K_t envuelta con K_G
// (w_t,G, su VI y la versión de K_G). El servidor no puede abrir nada.
//
// Reglas que impone el propio repositorio (además del servicio):
// - Toda lectura parte de un usuario y pasa por GROUP_MEMBER.
// - Toda escritura exige que el grupo sea de `userId` (USER_GROUP.createdBy)
//   y que la tarjeta sea de ese grupo (GROUP_CARD.groupId).
// - Una tarjeta grupal nunca tiene filas en USER_CARD: el alta no las crea y
//   las escrituras personales solo tocan tarjetas con propietario.

import { columnsOf, ENCRYPTED_FIELDS, toGroupCardRow } from '../../domain/card.js';
import { DuplicateCardError } from './card-repository.js';

const GROUP_CARD_COLUMNS = [
  'CARD.id',
  ...ENCRYPTED_FIELDS.flatMap((field) => Object.values(columnsOf(field))),
  'GROUP_CARD.wrappedKey',
  'GROUP_CARD.wrappedKeyIv',
  'GROUP_CARD.keyVersion',
  'GROUP_CARD.groupId',
  'USER_GROUP.name as groupName',
  'USER_GROUP.createdBy',
  'CARD.createdAt',
  'CARD.updatedAt',
];
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** El grupo no existe o no lo creó quien escribe. */
export class GroupNotCreatedByUserError extends Error {
  constructor() {
    super('Grupo no encontrado');
    this.name = 'GroupNotCreatedByUserError';
  }
}

/** La tarjeta se envolvió con una versión de K_G que ya no es la del grupo. */
export class KeyVersionMismatchError extends Error {
  constructor() {
    super('La clave del grupo ha cambiado');
    this.name = 'KeyVersionMismatchError';
  }
}

const isPrimaryKeyViolation = (error) => String(error.code) === 'SQLITE_CONSTRAINT_PRIMARYKEY';

function toColumns(values) {
  const data = {};
  for (const field of ENCRYPTED_FIELDS) {
    if (values[field] === undefined) continue;
    const columns = columnsOf(field);
    data[columns.iv] = values[field].iv;
    data[columns.ciphertext] = values[field].ciphertext;
  }
  return data;
}

// Ids de las tarjetas del grupo `groupId` si lo creó `userId`.
function cardsOfCreatedGroup(db, groupId, userId) {
  return db('GROUP_CARD')
    .join('USER_GROUP', 'USER_GROUP.id', 'GROUP_CARD.groupId')
    .select('GROUP_CARD.cardId')
    .where({ 'GROUP_CARD.groupId': groupId, 'USER_GROUP.createdBy': userId });
}

/**
 * Borra las filas de CARD de las tarjetas del grupo `groupId` si lo creó
 * `userId`; la cascada borra sus filas de GROUP_CARD. `db` puede ser una
 * transacción (la del borrado del grupo).
 */
export function deleteCardsOfCreatedGroup(db, groupId, userId) {
  return db('CARD').whereIn('id', cardsOfCreatedGroup(db, groupId, userId)).del();
}

export function createGroupCardRepository(knex) {
  function groupCards(db) {
    return db('CARD')
      .join('GROUP_CARD', 'GROUP_CARD.cardId', 'CARD.id')
      .join('USER_GROUP', 'USER_GROUP.id', 'GROUP_CARD.groupId')
      .select(GROUP_CARD_COLUMNS);
  }

  async function findInCreatedGroup(db, groupId, cardId, userId) {
    const row = await groupCards(db)
      .where({ 'CARD.id': cardId, 'GROUP_CARD.groupId': groupId, 'USER_GROUP.createdBy': userId })
      .first();
    return row && toGroupCardRow(row);
  }

  return {
    /** { id, name, keyVersion } del grupo si lo creó `userId`; si no, undefined. */
    async findGroupCreatedBy(groupId, userId) {
      return knex('USER_GROUP').select('id', 'name', 'keyVersion').where({ id: groupId, createdBy: userId }).first();
    },

    /**
     * Tarjetas de los grupos de los que `userId` es miembro, por orden de alta.
     */
    async listForMember(userId) {
      const rows = await groupCards(knex)
        .join('GROUP_MEMBER', function joinMember() {
          this.on('GROUP_MEMBER.groupId', '=', 'GROUP_CARD.groupId').andOnVal('GROUP_MEMBER.userId', '=', userId);
        })
        .orderBy([{ column: 'CARD.createdAt' }, { column: 'CARD.rowid' }]);
      return rows.map(toGroupCardRow);
    },

    /**
     * Crea la tarjeta y su fila de GROUP_CARD en una transacción. Dentro de
     * ella comprueba que `userId` creó el grupo (GroupNotCreatedByUserError) y
     * que `keyVersion` es la actual (KeyVersionMismatchError). Lanza
     * DuplicateCardError si el id ya existe. Si algo falla no guarda nada.
     */
    async createForCreator(groupId, userId, { id, wrappedKey, wrappedKeyIv, keyVersion, ...values }) {
      try {
        return await knex.transaction(async (trx) => {
          const group = await trx('USER_GROUP').select('keyVersion').where({ id: groupId, createdBy: userId }).first();
          if (!group) throw new GroupNotCreatedByUserError();
          if (group.keyVersion !== keyVersion) throw new KeyVersionMismatchError();
          await trx('CARD').insert({ id, ...toColumns(values) });
          await trx('GROUP_CARD').insert({ cardId: id, groupId, wrappedKey, wrappedKeyIv, keyVersion });
          return findInCreatedGroup(trx, groupId, id, userId);
        });
      } catch (error) {
        if (isPrimaryKeyViolation(error)) throw new DuplicateCardError();
        throw error;
      }
    },

    /**
     * Sustituye los valores cifrados de `changes` y la fecha de modificación
     * si la tarjeta es del grupo y el grupo es de `userId`. La envoltura no
     * cambia. Devuelve la tarjeta o undefined.
     */
    async updateForCreator(groupId, cardId, userId, changes) {
      const updated = await knex('CARD')
        .where('id', cardId)
        .whereIn('id', cardsOfCreatedGroup(knex, groupId, userId))
        .update({ ...toColumns(changes), updatedAt: knex.raw(NOW) });
      return updated > 0 ? findInCreatedGroup(knex, groupId, cardId, userId) : undefined;
    },

    /** Borra la tarjeta en las mismas condiciones. Devuelve si había fila. */
    async removeForCreator(groupId, cardId, userId) {
      const removed = await knex('CARD')
        .where('id', cardId)
        .whereIn('id', cardsOfCreatedGroup(knex, groupId, userId))
        .del();
      return removed > 0;
    },

    /** true si `cardId` es una tarjeta de un grupo del que `userId` es miembro. */
    async isVisibleTo(cardId, userId) {
      const row = await knex('GROUP_CARD')
        .join('GROUP_MEMBER', 'GROUP_MEMBER.groupId', 'GROUP_CARD.groupId')
        .select('GROUP_CARD.cardId')
        .where({ 'GROUP_CARD.cardId': cardId, 'GROUP_MEMBER.userId': userId })
        .first();
      return Boolean(row);
    },
  };
}
