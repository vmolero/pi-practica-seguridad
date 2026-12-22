import express, { Router } from 'express';
import {
  GroupContractExistsError, GroupKeyVersionError, GroupNotFoundError,
} from '../../application/errors.js';
import { parseCreateContractRequest } from './group-contract-request.js';
import { parseGroupId } from './group-request.js';

export const INVALID_CONTRACT_REQUEST = 'Datos de contrato no válidos';

/**
 * Contrato de un grupo (/api/private/admin/groups/:groupId/contract, paso 15).
 * Se monta dentro de /admin/groups, detrás de la autenticación y de
 * requireAdmin. Solo el creador del grupo lo crea, una vez: el usuario sale
 * del token y el grupo de la URL, nunca del cuerpo. Los miembros lo leen en
 * GET /api/private/groups/:groupId/contract.
 */
export function createAdminGroupContractRouter({ groupContractService }) {
  const router = Router({ mergeParams: true });

  router.use(express.json());

  // Un :groupId que no es un entero positivo es un grupo que no existe.
  router.use((request, _response, next) => {
    request.groupId = parseGroupId(request.params.groupId);
    next(request.groupId === null ? new GroupNotFoundError() : undefined);
  });

  router.post('/', async (request, response) => {
    const data = parseCreateContractRequest(request.body);
    if (!data) return response.status(400).json({ error: INVALID_CONTRACT_REQUEST });

    return response.status(201).json(await groupContractService.create(request.user, request.groupId, data));
  });

  // Traduce los errores de aplicación y el JSON ilegible a su respuesta.
  router.use((error, _request, response, next) => {
    if (error.type === 'entity.parse.failed') {
      return response.status(400).json({ error: INVALID_CONTRACT_REQUEST });
    }
    if (error instanceof GroupNotFoundError) return response.status(404).json({ error: error.message });
    if (error instanceof GroupKeyVersionError || error instanceof GroupContractExistsError) {
      return response.status(409).json({ error: error.message });
    }
    return next(error);
  });

  return router;
}
