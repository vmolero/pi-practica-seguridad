// Repositorio de contratos de grupo (paso 15) sobre GROUP_CONTRACT,
// USER_GROUP y GROUP_MEMBER. El contrato llega y sale cifrado: el servidor
// no tiene K_G ni K_C y no puede abrirlo.
//
// Reglas que impone el propio repositorio (además del servicio):
// - El alta exige, dentro de la transacción, que `userId` creó el grupo, que
//   la versión de K_G es la actual y que el grupo no tiene ya contrato.
// - La lectura parte de un usuario y pasa por GROUP_MEMBER.

import { GroupNotCreatedByUserError, KeyVersionMismatchError } from './group-card-repository.js';

/** El grupo ya tiene contrato: no se sustituye. */
export class ContractExistsError extends Error {
  constructor() {
    super('El grupo ya tiene contrato');
    this.name = 'ContractExistsError';
  }
}

const CONTRACT_COLUMNS = [
  'GROUP_CONTRACT.groupId',
  'GROUP_CONTRACT.contractIv',
  'GROUP_CONTRACT.contractCiphertext',
  'GROUP_CONTRACT.wrappedKey',
  'GROUP_CONTRACT.wrappedKeyIv',
  'GROUP_CONTRACT.keyVersion',
  'GROUP_CONTRACT.hash',
  'GROUP_CONTRACT.createdAt',
];

const isPrimaryKeyViolation = (error) => String(error.code) === 'SQLITE_CONSTRAINT_PRIMARYKEY';

export function createGroupContractRepository(knex) {
  return {
    /**
     * Guarda el contrato del grupo `groupId` en una transacción. Dentro de
     * ella comprueba que `userId` creó el grupo (GroupNotCreatedByUserError),
     * que `keyVersion` es la actual (KeyVersionMismatchError) y que no hay
     * contrato (ContractExistsError; la clave primaria lo garantiza también
     * frente a dos altas simultáneas). Devuelve la fila guardada.
     */
    async createForCreator(groupId, userId, { contract, wrappedKey, wrappedKeyIv, keyVersion, hash }) {
      try {
        return await knex.transaction(async (trx) => {
          const group = await trx('USER_GROUP').select('keyVersion').where({ id: groupId, createdBy: userId }).first();
          if (!group) throw new GroupNotCreatedByUserError();
          if (group.keyVersion !== keyVersion) throw new KeyVersionMismatchError();
          if (await trx('GROUP_CONTRACT').select('groupId').where({ groupId }).first()) throw new ContractExistsError();
          await trx('GROUP_CONTRACT').insert({
            groupId,
            contractIv: contract.iv,
            contractCiphertext: contract.ciphertext,
            wrappedKey,
            wrappedKeyIv,
            keyVersion,
            hash,
          });
          return trx('GROUP_CONTRACT').select(CONTRACT_COLUMNS).where({ groupId }).first();
        });
      } catch (error) {
        if (isPrimaryKeyViolation(error)) throw new ContractExistsError();
        throw error;
      }
    },

    /** Contrato del grupo `groupId` si `userId` es miembro y existe; si no, undefined. */
    async findForMember(groupId, userId) {
      return knex('GROUP_CONTRACT')
        .join('GROUP_MEMBER', function joinMember() {
          this.on('GROUP_MEMBER.groupId', '=', 'GROUP_CONTRACT.groupId').andOnVal('GROUP_MEMBER.userId', '=', userId);
        })
        .select(CONTRACT_COLUMNS)
        .where('GROUP_CONTRACT.groupId', groupId)
        .first();
    },
  };
}
