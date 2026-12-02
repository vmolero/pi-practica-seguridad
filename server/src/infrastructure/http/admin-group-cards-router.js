import express, { Router } from 'express';
import {
  CardConflictError, CardNotFoundError, GroupKeyVersionError, GroupNotFoundError,
} from '../../application/errors.js';
import { parseCardId, parseUpdateCardRequest } from './card-request.js';
import { INVALID_CARD_REQUEST } from './cards-router.js';
import { parseCreateGroupCardRequest } from './group-card-request.js';
import { parseGroupId } from './group-request.js';

/**
 * Tarjetas de un grupo (/api/private/admin/groups/:groupId/cards, paso 14).
 * Se monta dentro de /admin/groups, detrás de la autenticación y de
 * requireAdmin. Solo el creador del grupo escribe: el usuario sale siempre del
 * token y el grupo de la URL, nunca del cuerpo. Los miembros leen las
 * tarjetas en GET /api/private/cards (groupCards).
 */
export function createAdminGroupCardsRouter({ groupCardService }) {
  const router = Router({ mergeParams: true });

  router.use(express.json());

  // Un :groupId que no es un entero positivo es un grupo que no existe.
  router.use((request, _response, next) => {
    request.groupId = parseGroupId(request.params.groupId);
    next(request.groupId === null ? new GroupNotFoundError() : undefined);
  });

  router.post('/', async (request, response) => {
    const data = parseCreateGroupCardRequest(request.body);
    if (!data) return response.status(400).json({ error: INVALID_CARD_REQUEST });

    return response.status(201).json(await groupCardService.create(request.user, request.groupId, data));
  });

  router.patch('/:cardId', async (request, response) => {
    const cardId = parseCardId(request.params.cardId);
    if (cardId === null) throw new CardNotFoundError();

    const changes = parseUpdateCardRequest(request.body);
    if (!changes) return response.status(400).json({ error: INVALID_CARD_REQUEST });

    return response.json(await groupCardService.update(request.user, request.groupId, cardId, changes));
  });

  router.delete('/:cardId', async (request, response) => {
    const cardId = parseCardId(request.params.cardId);
    if (cardId === null) throw new CardNotFoundError();

    await groupCardService.remove(request.user, request.groupId, cardId);
    return response.status(204).end();
  });

  // Traduce los errores de aplicación y el JSON ilegible a su respuesta.
  router.use((error, _request, response, next) => {
    if (error.type === 'entity.parse.failed') {
      return response.status(400).json({ error: INVALID_CARD_REQUEST });
    }
    if (error instanceof GroupNotFoundError || error instanceof CardNotFoundError) {
      return response.status(404).json({ error: error.message });
    }
    if (error instanceof GroupKeyVersionError || error instanceof CardConflictError) {
      return response.status(409).json({ error: error.message });
    }
    return next(error);
  });

  return router;
}
