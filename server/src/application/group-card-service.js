import { toGroupCard } from '../domain/card.js';
import { DuplicateCardError } from '../infrastructure/database/card-repository.js';
import {
  GroupNotCreatedByUserError, KeyVersionMismatchError,
} from '../infrastructure/database/group-card-repository.js';
import {
  CardConflictError, CardNotFoundError, GroupKeyVersionError, GroupNotFoundError,
} from './errors.js';

/**
 * Servicio de tarjetas de grupo (paso 14) para el administrador creador del
 * grupo. Las rutas ya exigen el rol de administrador; aquí se comprueba que el
 * grupo es suyo y el repositorio lo vuelve a comprobar en cada escritura.
 * Para cualquier otro, el grupo no existe (GroupNotFoundError) y una tarjeta
 * que no es de ese grupo tampoco (CardNotFoundError). Los valores y la
 * envoltura llegan y salen cifrados.
 */
export function createGroupCardService({ groupCardRepository }) {
  async function requireCreatedGroup(user, groupId) {
    const group = await groupCardRepository.findGroupCreatedBy(groupId, user.id);
    if (!group) throw new GroupNotFoundError();
    return group;
  }

  return {
    async create(user, groupId, data) {
      await requireCreatedGroup(user, groupId);
      try {
        return toGroupCard(await groupCardRepository.createForCreator(groupId, user.id, data), user);
      } catch (error) {
        if (error instanceof GroupNotCreatedByUserError) throw new GroupNotFoundError();
        if (error instanceof KeyVersionMismatchError) throw new GroupKeyVersionError();
        if (error instanceof DuplicateCardError) throw new CardConflictError();
        throw error;
      }
    },

    async update(user, groupId, cardId, changes) {
      await requireCreatedGroup(user, groupId);
      const updated = await groupCardRepository.updateForCreator(groupId, cardId, user.id, changes);
      if (!updated) throw new CardNotFoundError();
      return toGroupCard(updated, user);
    },

    async remove(user, groupId, cardId) {
      await requireCreatedGroup(user, groupId);
      if (!(await groupCardRepository.removeForCreator(groupId, cardId, user.id))) throw new CardNotFoundError();
    },
  };
}
