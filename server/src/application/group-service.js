import { toAdminGroup, toMemberGroup } from '../domain/group.js';
import { InvalidWrappedKeysError, MissingMembersError } from '../infrastructure/database/group-repository.js';
import {
  GroupNotFoundError, InvalidGroupError, InvalidGroupKeysError, InvalidGroupMembersError,
} from './errors.js';

/**
 * Servicio de grupos de usuarios (paso 12). Recibe un repositorio con
 * createWithMembers, listCreatedBy, listForMember y removeCreatedBy.
 *
 * Reglas:
 * - El creador es siempre miembro: tiene que venir en members con su
 *   envoltura de K_G (paso 13), y los ids no se repiten (group-request).
 * - Hace falta al menos otro miembro.
 * - Solo el creador gestiona su grupo: para cualquier otro, el grupo no existe.
 *
 * Todo lo que devuelve pasa por toAdminGroup o toMemberGroup.
 */
export function createGroupService({ groupRepository }) {
  return {
    async create(creatorId, { name, members }) {
      // El creador tiene que traer su propia envoltura de K_G y hace falta
      // al menos otro miembro.
      if (!members.some((member) => member.id === creatorId) || members.length < 2) throw new InvalidGroupError();

      try {
        const group = await groupRepository.createWithMembers({ name, createdBy: creatorId, members });
        return toAdminGroup(group);
      } catch (error) {
        if (error instanceof MissingMembersError) throw new InvalidGroupMembersError();
        if (error instanceof InvalidWrappedKeysError) throw new InvalidGroupKeysError();
        throw error;
      }
    },

    async listCreatedBy(userId) {
      return (await groupRepository.listCreatedBy(userId)).map(toAdminGroup);
    },

    async listForMember(userId) {
      return (await groupRepository.listForMember(userId)).map(toMemberGroup);
    },

    async remove(userId, groupId) {
      if (!(await groupRepository.removeCreatedBy(groupId, userId))) throw new GroupNotFoundError();
    },
  };
}
