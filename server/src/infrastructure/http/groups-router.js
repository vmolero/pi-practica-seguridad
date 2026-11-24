import { Router } from 'express';

/**
 * Grupos del propio usuario (/api/private/groups, paso 12). Cualquier
 * usuario autenticado; solo devuelve los grupos a los que pertenece quien
 * pregunta (request.user, del token).
 */
export function createGroupsRouter({ groupService }) {
  const router = Router();

  router.get('/', async (request, response) => {
    response.json({ groups: await groupService.listForMember(request.user.id) });
  });

  return router;
}
