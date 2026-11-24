import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { DuplicateEmailError, SelfDeletionError, UserNotFoundError } from '../src/application/errors.js';
import { createUserAdminService } from '../src/application/user-admin-service.js';

const KEYS = {
  publicKey: 'cGtleQ==',
  encryptedPrivateKey: 'Y2lmcmFkYS1jbGF2ZS1wcml2',
  privateKeyIv: 'dmVjdG9yLWluaWNpYWwtMTY=',
};
const LOGIN_KEY = Uint8Array.from({ length: 16 }, (_, i) => i);

// Certificador falso: deja ver con qué id, email y clave se ha llamado.
const fakeCertify = ({ id, email, publicKey }) => `cert(${id}|${email}|${publicKey})`;

// Servicio de clave de login falso: sales correlativas y hash legible.
function createFakeLoginKeyService() {
  let salts = 0;
  return {
    newSalt() {
      salts += 1;
      return `sal-${salts}`;
    },
    async hash(loginKey, salt) {
      return `hash(${loginKey[0]}..${loginKey[15]}|${salt})`;
    },
  };
}

function createInMemoryUserRepository() {
  const users = [
    { id: 1, name: 'Empleado', email: 'empleado@empresa.com', loginKeySalt: 's1', loginKeyHash: 'h1', isAdmin: 0 },
    { id: 2, name: 'Admin', email: 'admin@empresa.com', loginKeySalt: 's2', loginKeyHash: 'h2', isAdmin: 1 },
  ];
  const calls = { remove: 0 };

  return {
    users,
    calls,
    async list() {
      return users;
    },
    async findByEmail(email) {
      return users.find((user) => user.email === email);
    },
    async findById(id) {
      return users.find((user) => user.id === id);
    },
    // Como el repositorio real: certify recibe el id asignado y, si falla,
    // no queda ningún usuario guardado (transacción).
    async create(data, { certify } = {}) {
      const user = { id: users.length + 1, ...data };
      if (certify) user.publicKeyCertificate = await certify({ id: user.id, email: user.email, publicKey: user.publicKey });
      users.push(user);
      return user;
    },
    async findPublicKeys(ids) {
      return users.filter((user) => ids.includes(user.id) && user.publicKey && user.publicKeyCertificate);
    },
    async rename(id, name) {
      const user = users.find((candidate) => candidate.id === id);
      if (user) user.name = name;
      return Boolean(user);
    },
    async remove(id) {
      calls.remove += 1;
      const index = users.findIndex((user) => user.id === id);
      if (index >= 0) users.splice(index, 1);
      return index >= 0;
    },
  };
}

// Ni la sal, ni el hash, ni el material de claves salen del servicio.
function assertNoPassword(user) {
  assert.deepEqual(Object.keys(user).sort(), ['email', 'id', 'isAdmin', 'name']);
}

describe('userAdminService', () => {
  let repository;
  let service;

  beforeEach(() => {
    repository = createInMemoryUserRepository();
    service = createUserAdminService({
      userRepository: repository,
      loginKeyService: createFakeLoginKeyService(),
      certifyPublicKey: fakeCertify,
    });
  });

  it('exige el certificador de claves públicas', () => {
    assert.throws(
      () => createUserAdminService({ userRepository: repository, loginKeyService: createFakeLoginKeyService() }),
      /certificador/,
    );
  });

  it('certifica la clave pública en el alta con el id asignado (paso 11)', async () => {
    await service.create({ name: 'Ana', email: 'ana@empresa.com', loginKey: LOGIN_KEY, isAdmin: false, ...KEYS });
    const stored = repository.users.find((user) => user.email === 'ana@empresa.com');
    assert.equal(stored.publicKeyCertificate, `cert(3|ana@empresa.com|${KEYS.publicKey})`);
  });

  it('si la firma falla no guarda el usuario', async () => {
    service = createUserAdminService({
      userRepository: repository,
      loginKeyService: createFakeLoginKeyService(),
      certifyPublicKey: () => { throw new Error('fallo de firma'); },
    });
    await assert.rejects(
      service.create({ name: 'Ana', email: 'ana@empresa.com', loginKey: LOGIN_KEY, isAdmin: false, ...KEYS }),
      /fallo de firma/,
    );
    assert.equal(repository.users.length, 2);
  });

  it('devuelve solo id, email, publicKey y certificate de las claves certificadas', async () => {
    await service.create({ name: 'Ana', email: 'ana@empresa.com', loginKey: LOGIN_KEY, isAdmin: false, ...KEYS });
    const keys = await service.publicKeys([1, 3, 99]);
    assert.deepEqual(keys, [{
      id: 3, email: 'ana@empresa.com', publicKey: KEYS.publicKey, certificate: `cert(3|ana@empresa.com|${KEYS.publicKey})`,
    }]);
  });

  it('lista los usuarios sin contraseña', async () => {
    const users = await service.list();
    assert.equal(users.length, 2);
    users.forEach(assertNoPassword);
    assert.equal(users[1].isAdmin, true);
  });

  it('da de alta un usuario con sus claves y lo devuelve sin sal, hash ni claves', async () => {
    const created = await service.create({
      name: 'Ana', email: 'ana@empresa.com', loginKey: LOGIN_KEY, isAdmin: false, ...KEYS,
    });
    assertNoPassword(created);
    assert.deepEqual(created, { id: 3, name: 'Ana', email: 'ana@empresa.com', isAdmin: false });
    // El repositorio recibe la sal nueva, el hash y los tres valores exactos; nunca loginKey.
    const stored = repository.users.find((user) => user.email === 'ana@empresa.com');
    assert.equal(stored.loginKeySalt, 'sal-1');
    assert.equal(stored.loginKeyHash, 'hash(0..15|sal-1)');
    assert.equal('loginKey' in stored, false);
    assert.equal('password' in stored, false);
    assert.equal(stored.publicKey, KEYS.publicKey);
    assert.equal(stored.encryptedPrivateKey, KEYS.encryptedPrivateKey);
    assert.equal(stored.privateKeyIv, KEYS.privateKeyIv);
  });

  it('dos altas con la misma clave de login reciben sales y hashes distintos', async () => {
    await service.create({ name: 'Ana', email: 'ana@empresa.com', loginKey: LOGIN_KEY, isAdmin: false, ...KEYS });
    await service.create({ name: 'Bea', email: 'bea@empresa.com', loginKey: LOGIN_KEY, isAdmin: false, ...KEYS });
    const [ana, bea] = ['ana@empresa.com', 'bea@empresa.com'].map((email) => repository.users.find((u) => u.email === email));
    assert.notEqual(ana.loginKeySalt, bea.loginKeySalt);
    assert.notEqual(ana.loginKeyHash, bea.loginKeyHash);
  });

  it('rechaza un email repetido', async () => {
    await assert.rejects(
      service.create({ name: 'Otro', email: 'admin@empresa.com', loginKey: LOGIN_KEY, isAdmin: false, ...KEYS }),
      DuplicateEmailError,
    );
    assert.equal(repository.users.length, 2);
  });

  it('traduce la violación del índice único a DuplicateEmailError', async () => {
    repository.create = async () => {
      throw Object.assign(new Error('UNIQUE constraint failed'), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
    };
    await assert.rejects(
      service.create({ name: 'Ana', email: 'ana@empresa.com', loginKey: LOGIN_KEY, isAdmin: false, ...KEYS }),
      DuplicateEmailError,
    );
  });

  it('renombra y devuelve el usuario actualizado sin contraseña', async () => {
    const renamed = await service.rename(1, 'Ana García');
    assertNoPassword(renamed);
    assert.equal(renamed.name, 'Ana García');
  });

  it('lanza UserNotFoundError al renombrar o borrar un usuario inexistente', async () => {
    await assert.rejects(service.rename(9999, 'Nadie'), UserNotFoundError);
    await assert.rejects(service.remove(9999, { actingUserId: 2 }), UserNotFoundError);
  });

  it('borra otro usuario', async () => {
    await service.remove(1, { actingUserId: 2 });
    assert.equal(await repository.findById(1), undefined);
  });

  it('impide que un administrador se borre a sí mismo sin llamar al repositorio', async () => {
    await assert.rejects(service.remove(2, { actingUserId: 2 }), SelfDeletionError);
    assert.equal(repository.calls.remove, 0);
    assert.ok(await repository.findById(2));
  });
});

describe('servicio de administración: usuarios en grupos (paso 12)', () => {
  it('traduce MemberOfGroupError del repositorio a UserInGroupError', async () => {
    const { MemberOfGroupError } = await import('../src/infrastructure/database/group-repository.js');
    const { UserInGroupError } = await import('../src/application/errors.js');
    const repository = createInMemoryUserRepository();
    repository.remove = async () => {
      throw new MemberOfGroupError();
    };
    const service = createUserAdminService({ userRepository: repository, loginKeyService: createFakeLoginKeyService(), certifyPublicKey: fakeCertify });
    await assert.rejects(service.remove(1, { actingUserId: 2 }), UserInGroupError);
  });
});
