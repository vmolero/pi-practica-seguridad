import { Router } from 'express';
import { GroupContractNotFoundError } from '../../application/errors.js';
import { parseGroupId } from './group-request.js';

/**
 * Grupos del propio usuario (/api/private/groups, paso 12). Cualquier
 * usuario autenticado; solo devuelve los grupos a los que pertenece quien
 * pregunta (request.user, del token).
 *
 * Paso 15: GET /:groupId/contract devuelve el contrato cifrado a los
 * miembros. Para cualquier otro, o si no hay contrato, 404.
 */
export function createGroupsRouter({ groupService, groupContractService }) {
  const router = Router();

  router.get('/', async (request, response) => {
    response.json({ groups: await groupService.listForMember(request.user.id) });
  });

  router.get('/:groupId/contract', async (request, response) => {
    const groupId = parseGroupId(request.params.groupId);
    if (groupId === null) throw new GroupContractNotFoundError();

    response.json(await groupContractService.findForMember(request.user, groupId));
  });

  router.use((error, _request, response, next) => {
    if (error instanceof GroupContractNotFoundError) return response.status(404).json({ error: error.message });
    return next(error);
  });

  return router;
}
