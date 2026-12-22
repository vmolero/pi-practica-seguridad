import { createApp } from '../src/app.js';
import { createAuthService } from '../src/application/auth-service.js';
import { createGroupCardService } from '../src/application/group-card-service.js';
import { createGroupContractService } from '../src/application/group-contract-service.js';
import { createCardService } from '../src/application/card-service.js';
import { createGroupService } from '../src/application/group-service.js';
import { createUserAdminService } from '../src/application/user-admin-service.js';
import { createCardRepository } from '../src/infrastructure/database/card-repository.js';
import { createGroupCardRepository } from '../src/infrastructure/database/group-card-repository.js';
import { createGroupContractRepository } from '../src/infrastructure/database/group-contract-repository.js';
import { createGroupRepository } from '../src/infrastructure/database/group-repository.js';
import { createUserRepository } from '../src/infrastructure/database/user-repository.js';
import { TOKEN_ISSUER } from '../src/infrastructure/security/issuer.js';
import { createPublicKeyCertifier } from '../src/infrastructure/security/certificate-message.js';
import { createLoginKeyService } from '../src/infrastructure/security/login-key-service.js';
import { loadSigningService } from '../src/infrastructure/security/signing-service.js';
import { createTokenService } from '../src/infrastructure/security/token-service.js';
import { DEVELOPMENT_LOGIN_PEPPER } from '../src/config.js';
import { createTestDatabase, TEST_SIGNING_KEY_FILE } from './helpers.js';

export const TEST_JWT_SECRET = 'secreto-de-pruebas-de-al-menos-32-caracteres';
// La semilla de la base de datos de pruebas usa la pimienta de desarrollo
// (LOGIN_PEPPER no está definida en los tests), así que el servidor también.
export const TEST_LOGIN_PEPPER = DEVELOPMENT_LOGIN_PEPPER;

export function createTestTokenService(options = {}) {
  return createTokenService({ secret: TEST_JWT_SECRET, ttlSeconds: 3600, issuer: TOKEN_ISSUER, ...options });
}

/**
 * Arranca la aplicación completa sobre una base de datos temporal sembrada,
 * en un puerto aleatorio. Devuelve { baseUrl, knex, close }; `knex` permite
 * comprobar o preparar datos directamente en la base de datos.
 */
export async function startTestServer() {
  const database = await createTestDatabase();
  const tokenService = createTestTokenService();
  const userRepository = createUserRepository(database.knex);
  const loginKeyService = createLoginKeyService({ pepper: TEST_LOGIN_PEPPER });
  const authService = createAuthService({ userRepository, loginKeyService, tokenService });
  const userAdminService = createUserAdminService({
    userRepository,
    loginKeyService,
    certifyPublicKey: createPublicKeyCertifier(loadSigningService(TEST_SIGNING_KEY_FILE)),
  });
  const groupCardRepository = createGroupCardRepository(database.knex);
  const cardService = createCardService({ cardRepository: createCardRepository(database.knex), groupCardRepository });
  const groupCardService = createGroupCardService({ groupCardRepository });
  const groupContractService = createGroupContractService({
    groupContractRepository: createGroupContractRepository(database.knex),
  });
  const groupService = createGroupService({ groupRepository: createGroupRepository(database.knex) });

  const server = createApp({
    authService, tokenService, userAdminService, userRepository, cardService, groupService, groupCardService,
    groupContractService,
  }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));

  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    knex: database.knex,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await database.cleanup();
    },
  };
}
