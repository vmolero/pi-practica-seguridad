import { createApp } from './src/app.js';
import { createAuthService } from './src/application/auth-service.js';
import { createGroupCardService } from './src/application/group-card-service.js';
import { createGroupContractService } from './src/application/group-contract-service.js';
import { createCardService } from './src/application/card-service.js';
import { createGroupService } from './src/application/group-service.js';
import { createUserAdminService } from './src/application/user-admin-service.js';
import { loadConfig } from './src/config.js';
import { createDatabase } from './src/infrastructure/database/knex.js';
import { createCardRepository } from './src/infrastructure/database/card-repository.js';
import { createGroupCardRepository } from './src/infrastructure/database/group-card-repository.js';
import { createGroupContractRepository } from './src/infrastructure/database/group-contract-repository.js';
import { createGroupRepository } from './src/infrastructure/database/group-repository.js';
import { createUserRepository } from './src/infrastructure/database/user-repository.js';
import { createHttpsServer } from './src/infrastructure/http/https-server.js';
import { TOKEN_ISSUER } from './src/infrastructure/security/issuer.js';
import { createPublicKeyCertifier } from './src/infrastructure/security/certificate-message.js';
import { createLoginKeyService } from './src/infrastructure/security/login-key-service.js';
import { loadSigningService } from './src/infrastructure/security/signing-service.js';
import { createTokenService } from './src/infrastructure/security/token-service.js';

const config = loadConfig(process.env);

// Par de firma del servidor (paso 11): sin k_S el servidor no arranca.
let signingService;
try {
  signingService = loadSigningService(config.signingKeyFile);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const knex = createDatabase();
const userRepository = createUserRepository(knex);
const tokenService = createTokenService({
  secret: config.jwtSecret,
  ttlSeconds: config.jwtTtlSeconds,
  issuer: TOKEN_ISSUER,
});
const loginKeyService = createLoginKeyService({ pepper: config.loginPepper });
const authService = createAuthService({ userRepository, loginKeyService, tokenService });
const userAdminService = createUserAdminService({
  userRepository,
  loginKeyService,
  certifyPublicKey: createPublicKeyCertifier(signingService),
});
const groupCardRepository = createGroupCardRepository(knex);
const cardService = createCardService({ cardRepository: createCardRepository(knex), groupCardRepository });
const groupCardService = createGroupCardService({ groupCardRepository });
const groupContractService = createGroupContractService({
  groupContractRepository: createGroupContractRepository(knex),
});
const groupService = createGroupService({ groupRepository: createGroupRepository(knex) });

const app = createApp({
  authService, tokenService, userAdminService, userRepository, cardService, groupService, groupCardService,
  groupContractService,
});

// Solo HTTPS: sin un certificado válido el servidor no arranca.
let server;
try {
  server = createHttpsServer({ app, certFile: config.tlsCertFile, keyFile: config.tlsKeyFile });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

server.listen(config.port, () => {
  console.log(`API server listening at https://localhost:${config.port}`);
});
