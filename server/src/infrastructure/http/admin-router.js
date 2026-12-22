import express, { Router } from 'express';
import {
  DuplicateEmailError, SelfDeletionError, UserInGroupError, UserNotFoundError,
} from '../../application/errors.js';
import { createAdminGroupsRouter } from './admin-groups-router.js';
import {
  parseCreateUserRequest, parsePublicKeyIds, parseRenameUserRequest, parseUserId,
} from './user-request.js';

export const INVALID_USER_REQUEST = 'Datos de usuario no válidos';
export const INVALID_PUBLIC_KEY_IDS = 'Lista de usuarios no válida';

/**
 * Sección de administración (/api/private/admin). Se monta dentro de la
 * sección privada, así que la autenticación ya está hecha; aquí se exige
 * además el rol de administrador.
 */
export function createAdminRouter({
  userAdminService, groupService, groupCardService, groupContractService, requireAdmin,
}) {
  const router = Router();

  router.use(requireAdmin);
  // Grupos (paso 12): antes de express.json para que tengan su propio
  // tratamiento del JSON ilegible y sus propios mensajes de error.
  router.use('/groups', createAdminGroupsRouter({ groupService, groupCardService, groupContractService }));
  router.use(express.json());

  router.get('/users', async (_request, response) => {
    response.json({ users: await userAdminService.list() });
  });

  // Claves públicas certificadas (paso 11): ?ids=1,2,3. El cliente verifica
  // cada certificado con K_S antes de usar la clave.
  router.get('/public-keys', async (request, response) => {
    const ids = parsePublicKeyIds(request.query.ids);
    if (!ids) return response.status(400).json({ error: INVALID_PUBLIC_KEY_IDS });

    return response.json({ keys: await userAdminService.publicKeys(ids) });
  });

  router.post('/users', async (request, response) => {
    const data = parseCreateUserRequest(request.body);
    if (!data) return response.status(400).json({ error: INVALID_USER_REQUEST });

    return response.status(201).json(await userAdminService.create(data));
  });

  router.patch('/users/:id', async (request, response) => {
    const id = parseUserId(request.params.id);
    if (id === null) throw new UserNotFoundError();

    const data = parseRenameUserRequest(request.body);
    if (!data) return response.status(400).json({ error: INVALID_USER_REQUEST });

    return response.json(await userAdminService.rename(id, data.name));
  });

  router.delete('/users/:id', async (request, response) => {
    const id = parseUserId(request.params.id);
    if (id === null) throw new UserNotFoundError();

    await userAdminService.remove(id, { actingUserId: request.user.id });
    return response.status(204).end();
  });

  // Traduce los errores de aplicación y el JSON ilegible a su respuesta.
  router.use((error, _request, response, next) => {
    if (error.type === 'entity.parse.failed') {
      return response.status(400).json({ error: INVALID_USER_REQUEST });
    }
    if (error instanceof UserNotFoundError) return response.status(404).json({ error: error.message });
    if (error instanceof DuplicateEmailError) return response.status(409).json({ error: error.message });
    if (error instanceof SelfDeletionError) return response.status(400).json({ error: error.message });
    if (error instanceof UserInGroupError) return response.status(409).json({ error: error.message });
    return next(error);
  });

  return router;
}
