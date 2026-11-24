import { toAdminGroup, toMemberGroup } from '../domain/group.js';
import { MissingMembersError } from '../infrastructure/database/group-repository.js';
import { GroupNotFoundError, InvalidGroupError, InvalidGroupMembersError } from './errors.js';

/**
 * Servicio de grupos de usuarios (paso 12). Recibe un repositorio con
 * createWithMembers, listCreatedBy, listForMember y removeCreatedBy.
 *
 * Reglas:
 * - El creador es siempre miembro; si viene también en memberIds no se repite.
 * - Hace falta al menos otro miembro.
 * - Solo el creador gestiona su grupo: para cualquier otro, el grupo no existe.
 *
 * Todo lo que devuelve pasa por toAdminGroup o toMemberGroup.
 */
export function createGroupService({ groupRepository }) {
  return {
    async create(creatorId, { name, memberIds }) {
      const others = memberIds.filter((id) => id !== creatorId);
      if (others.length === 0) throw new InvalidGroupError();

      try {
        const group = await groupRepository.createWithMembers({
          name,
          createdBy: creatorId,
          memberIds: [creatorId, ...others],
        });
        return toAdminGroup(group);
      } catch (error) {
        if (error instanceof MissingMembersError) throw new InvalidGroupMembersError();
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
