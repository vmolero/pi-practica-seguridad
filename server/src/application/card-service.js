import { toEncryptedCard, toGroupCard } from '../domain/card.js';
import { DuplicateCardError } from '../infrastructure/database/card-repository.js';
import { CardConflictError, CardForbiddenError, CardNotFoundError } from './errors.js';

/**
 * Servicio de tarjetas del propio usuario (dashboard).
 * Recibe un repositorio con listForUser, findForUser, createForOwner,
 * updateForOwner y removeForOwner, y el de tarjetas de grupo (paso 14) con
 * listForMember e isVisibleTo. Los valores llegan y salen cifrados por el
 * navegador (paso 10): el servicio no puede leerlos y todo lo que devuelve
 * pasa por toEncryptedCard o toGroupCard.
 */
export function createCardService({ cardRepository, groupCardRepository }) {
  // Tarjeta que el usuario puede modificar o borrar: tiene que verla
  // (relación en USER_CARD) y ser su propietario. Una tarjeta de un grupo
  // suyo la ve, pero no se escribe por aquí (403); una de un grupo ajeno, no
  // existe (404).
  async function findOwned(userId, cardId) {
    const card = await cardRepository.findForUser(cardId, userId);
    if (!card) {
      if (await groupCardRepository.isVisibleTo(cardId, userId)) throw new CardForbiddenError();
      throw new CardNotFoundError();
    }
    if (!card.isOwner) throw new CardForbiddenError();
    return card;
  }

  return {
    /**
     * Tarjetas del usuario `user` ({ id, isAdmin }): { cards, groupCards }.
     * cards son solo las personales; groupCards, las de sus grupos.
     */
    async list(user) {
      const [cards, groupCards] = await Promise.all([
        cardRepository.listForUser(user.id),
        groupCardRepository.listForMember(user.id),
      ]);
      return {
        cards: cards.map(toEncryptedCard),
        groupCards: groupCards.map((card) => toGroupCard(card, user)),
      };
    },

    /**
     * Da de alta una tarjeta, con el id que trae, con el usuario como único
     * propietario. Lanza CardConflictError si el id ya existe.
     */
    async create(userId, data) {
      try {
        return toEncryptedCard(await cardRepository.createForOwner(userId, data));
      } catch (error) {
        if (error instanceof DuplicateCardError) throw new CardConflictError();
        throw error;
      }
    },

    /**
     * Sustituye solo los valores de `changes` y devuelve la tarjeta actualizada.
     */
    async update(userId, cardId, changes) {
      await findOwned(userId, cardId);
      const updated = await cardRepository.updateForOwner(cardId, userId, changes);
      // Borrada entre la comprobación y la escritura.
      if (!updated) throw new CardNotFoundError();
      return toEncryptedCard(updated);
    },

    async remove(userId, cardId) {
      await findOwned(userId, cardId);
      if (!(await cardRepository.removeForOwner(cardId, userId))) throw new CardNotFoundError();
    },
  };
}
