import { Router } from 'express';
import { toPublicUser } from '../../domain/user.js';
import { createAdminRouter } from './admin-router.js';
import { createCardsRouter } from './cards-router.js';
import { createGroupsRouter } from './groups-router.js';
import { createRequireAdmin } from './require-admin.js';

/**
 * Sección privada de la API (/api/private): todo pasa por el middleware de
 * autenticación, incluidas las rutas que no existen.
 */
export function createPrivateRouter({
  authMiddleware, userAdminService, userRepository, cardService, groupService, groupCardService,
  groupContractService,
}) {
  const router = Router();

  router.use(authMiddleware);

  router.get('/me', (request, response) => {
    response.json(toPublicUser(request.user));
  });

  router.use('/cards', createCardsRouter({ cardService }));
  router.use('/groups', createGroupsRouter({ groupService, groupContractService }));

  router.use('/admin', createAdminRouter({
    userAdminService,
    groupService,
    groupCardService,
    groupContractService,
    requireAdmin: createRequireAdmin({ userRepository }),
  }));

  return router;
}
