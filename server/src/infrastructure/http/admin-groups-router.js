import express, { Router } from 'express';
import {
  GroupNotFoundError, InvalidGroupError, InvalidGroupKeysError, InvalidGroupMembersError,
} from '../../application/errors.js';
import { createAdminGroupCardsRouter } from './admin-group-cards-router.js';
import { createAdminGroupContractRouter } from './admin-group-contract-router.js';
import { parseCreateGroupRequest, parseGroupId } from './group-request.js';

export const INVALID_GROUP_REQUEST = 'Datos de grupo no válidos';

/**
 * Administración de grupos (/api/private/admin/groups, paso 12). Se monta
 * dentro de /admin, detrás de la autenticación y de requireAdmin. Cada
 * administrador solo ve y borra los grupos que ha creado: el usuario sale
 * siempre del token (request.user), nunca de la petición.
 */
export function createAdminGroupsRouter({ groupService, groupCardService, groupContractService }) {
  const router = Router();

  // Tarjetas del grupo (paso 14): antes de express.json, con sus propios
  // mensajes de error.
  router.use('/:groupId/cards', createAdminGroupCardsRouter({ groupCardService }));
  // Contrato del grupo (paso 15), igual: antes de express.json.
  router.use('/:groupId/contract', createAdminGroupContractRouter({ groupContractService }));

  router.use(express.json());

  router.get('/', async (request, response) => {
    response.json({ groups: await groupService.listCreatedBy(request.user.id) });
  });

  router.post('/', async (request, response) => {
    const data = parseCreateGroupRequest(request.body);
    if (!data) return response.status(400).json({ error: INVALID_GROUP_REQUEST });

    return response.status(201).json(await groupService.create(request.user.id, data));
  });

  router.delete('/:id', async (request, response) => {
    const id = parseGroupId(request.params.id);
    if (id === null) throw new GroupNotFoundError();

    await groupService.remove(request.user.id, id);
    return response.status(204).end();
  });

  // Traduce los errores de aplicación y el JSON ilegible a su respuesta.
  router.use((error, _request, response, next) => {
    if (error.type === 'entity.parse.failed' || error instanceof InvalidGroupError) {
      return response.status(400).json({ error: INVALID_GROUP_REQUEST });
    }
    if (error instanceof InvalidGroupMembersError || error instanceof InvalidGroupKeysError) {
      return response.status(400).json({ error: error.message });
    }
    if (error instanceof GroupNotFoundError) return response.status(404).json({ error: error.message });
    return next(error);
  });

  return router;
}
