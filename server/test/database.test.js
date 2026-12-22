import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createRequire } from 'node:module';
import { createTestDatabase, removeDemoGroup, TEST_SIGNING_PUBLIC_KEY_PEM } from './helpers.js';

const require = createRequire(import.meta.url);
const { PENDING_GROUPS_MESSAGE } = require('../migrations/20261125120000_add_group_member_keys.cjs');

const KEY_COLUMNS = ['publicKey', 'encryptedPrivateKey', 'privateKeyIv'];

const MIGRATION = {
  keys: '20261103160000_add_keys_to_user.cjs',
  loginKey: '20261103170000_replace_password_with_login_key.cjs',
  encryptedCards: '20261110180000_encrypt_card_columns.cjs',
  certificate: '20261124180000_add_public_key_certificate.cjs',
  groups: '20261125090000_create_group_tables.cjs',
  groupKeys: '20261125120000_add_group_member_keys.cjs',
  groupCards: '20261202120000_create_group_card_table.cjs',
  groupContracts: '20261222120000_create_group_contract_table.cjs',
};

async function userColumns(knex) {
  const info = await knex('USER').columnInfo();
  return Object.keys(info);
}

async function appliedMigrations(knex) {
  const [completed] = await knex.migrate.list();
  return completed.map((migration) => migration.name ?? migration);
}

// Deshace `name` y todas las migraciones posteriores, sin depender de cuántas
// haya: así añadir una migración nueva no obliga a tocar estos tests.
async function rollbackThrough(knex, name) {
  assert.ok((await appliedMigrations(knex)).includes(name), `${name} no está aplicada`);
  while ((await appliedMigrations(knex)).includes(name)) await knex.migrate.down();
}

describe('conexión a SQLite', () => {
  let database;

  before(async () => {
    database = await createTestDatabase();
  });

  after(() => database.cleanup());

  it('activa las claves foráneas', async () => {
    const [row] = await database.knex.raw('PRAGMA foreign_keys');
    assert.equal(row.foreign_keys, 1);
  });
});

describe('migración de las claves del usuario', () => {
  let database;

  before(async () => {
    database = await createTestDatabase();
  });

  after(() => database.cleanup());

  it('añade las tres columnas de clave a USER', async () => {
    const columns = await userColumns(database.knex);
    for (const column of KEY_COLUMNS) assert.ok(columns.includes(column), column);
  });

  it('conserva las filas anteriores con las columnas a NULL y el rollback las quita', async () => {
    const { knex } = database;

    // Deshace esta y las posteriores: USER vuelve a no tener las columnas de
    // clave y a tener password.
    await rollbackThrough(knex, MIGRATION.keys);
    const before = await userColumns(knex);
    for (const column of KEY_COLUMNS) assert.equal(before.includes(column), false, column);
    assert.ok(before.includes('password'));

    // Un usuario creado antes del cambio.
    await knex('USER').insert({ name: 'Antiguo', email: 'antiguo@empresa.com', password: 'x', isAdmin: false });

    await knex.migrate.up();
    const user = await knex('USER').where({ email: 'antiguo@empresa.com' }).first();
    assert.equal(user.name, 'Antiguo');
    assert.equal(user.password, 'x');
    for (const column of KEY_COLUMNS) assert.equal(user[column], null, column);

    // Vuelve a aplicar las posteriores para dejar el esquema completo.
    await knex.migrate.latest();
    for (const column of KEY_COLUMNS) assert.ok((await userColumns(knex)).includes(column), column);
  });
});

describe('migración de la clave de login (sustituye a password)', () => {
  let database;

  before(async () => {
    database = await createTestDatabase();
  });

  after(() => database.cleanup());

  it('tras migrar no existe password y existen loginKeySalt y loginKeyHash', async () => {
    const columns = await userColumns(database.knex);
    assert.equal(columns.includes('password'), false);
    assert.ok(columns.includes('loginKeySalt'));
    assert.ok(columns.includes('loginKeyHash'));
  });

  it('conserva las filas anteriores con NULL y el rollback restaura password', async () => {
    const { knex } = database;

    await rollbackThrough(knex, MIGRATION.loginKey);
    const before = await userColumns(knex);
    assert.ok(before.includes('password'));
    assert.equal(before.includes('loginKeySalt'), false);
    assert.equal(before.includes('loginKeyHash'), false);

    // Un usuario creado antes del cambio, con contraseña en claro.
    await knex('USER').insert({ name: 'Antiguo', email: 'antiguo@empresa.com', password: 'x', isAdmin: false });

    await knex.migrate.up();
    const user = await knex('USER').where({ email: 'antiguo@empresa.com' }).first();
    assert.equal(user.name, 'Antiguo');
    assert.equal('password' in user, false);
    assert.equal(user.loginKeySalt, null);
    assert.equal(user.loginKeyHash, null);
    await knex.migrate.latest();
  });
});

describe('migración a tarjetas cifradas (paso 10)', () => {
  let database;

  before(async () => {
    database = await createTestDatabase();
  });

  after(() => database.cleanup());

  const columnsOf = async (knex, table) => Object.keys(await knex(table).columnInfo());

  it('CARD tiene las columnas cifradas y no las de texto claro; USER_CARD exige wrappedKey', async () => {
    const { knex } = database;
    const card = await columnsOf(knex, 'CARD');
    for (const column of ['numberIv', 'numberCiphertext', 'expiryIv', 'expiryCiphertext', 'cvvIv', 'cvvCiphertext']) {
      assert.ok(card.includes(column), column);
    }
    for (const column of ['number', 'expiryMonth', 'expiryYear', 'cvv']) assert.equal(card.includes(column), false, column);
    const info = await knex('USER_CARD').columnInfo();
    assert.ok(info.wrappedKey);
    assert.equal(info.wrappedKey.nullable, false);
  });

  it('vacía las tarjetas en claro del paso 5 y deja USER intacto; el rollback restaura las columnas', async () => {
    const { knex } = database;
    // Deshace primero las posteriores a la del certificado (paso 11), que no
    // tocan las tarjetas, para comparar USER con las mismas columnas.
    await rollbackThrough(knex, MIGRATION.certificate);
    const usersBefore = await knex('USER').orderBy('id');

    await rollbackThrough(knex, MIGRATION.encryptedCards);
    const before = await columnsOf(knex, 'CARD');
    assert.ok(before.includes('number'));
    assert.equal(before.includes('numberCiphertext'), false);
    assert.equal((await columnsOf(knex, 'USER_CARD')).includes('wrappedKey'), false);

    // Una tarjeta en claro, como las del paso 5.
    await knex('CARD').insert({ id: 'a0000000-0000-4000-8000-000000000001', number: '4111111111111111', expiryMonth: 12, expiryYear: 2030, cvv: '123' });
    await knex('USER_CARD').insert({ userId: usersBefore[0].id, cardId: 'a0000000-0000-4000-8000-000000000001', isOwner: true });

    await knex.migrate.up();
    assert.deepEqual(await knex('CARD'), []);
    assert.deepEqual(await knex('USER_CARD'), []);
    assert.ok((await columnsOf(knex, 'CARD')).includes('numberCiphertext'));
    assert.deepEqual(await knex('USER').orderBy('id'), usersBefore);
    await knex.migrate.latest();
  });

  it('la tarjeta de la semilla se descifra con la clave privada del empleado', async () => {
    const { abrirClavePrivada } = await import('../../client/src/security/claves-usuario.js');
    const { descifrarTarjeta } = await import('../../client/src/security/tarjetas-cifradas.js');
    const { knex } = database;
    await knex.seed.run();

    const employee = await knex('USER').where({ email: 'empleado@empresa.com' }).first();
    const row = await knex('CARD').first();
    const relation = await knex('USER_CARD').where({ cardId: row.id, userId: employee.id }).first();
    const k_U = await abrirClavePrivada('demo1234', employee);
    const card = await descifrarTarjeta(k_U, {
      id: row.id,
      number: { iv: row.numberIv, ciphertext: row.numberCiphertext },
      expiry: { iv: row.expiryIv, ciphertext: row.expiryCiphertext },
      cvv: { iv: row.cvvIv, ciphertext: row.cvvCiphertext },
      wrappedKey: relation.wrappedKey,
    });
    assert.deepEqual(card, { id: row.id, number: '4111111111111111', expiry: '12/2030', cvv: '123' });
  });
});

describe('migración del certificado de clave pública (paso 11)', () => {
  let database;

  before(async () => {
    database = await createTestDatabase();
  });

  after(() => database.cleanup());

  it('añade USER.publicKeyCertificate, admite NULL y el rollback la quita', async () => {
    const { knex } = database;
    const info = await knex('USER').columnInfo();
    assert.ok(info.publicKeyCertificate);
    assert.equal(info.publicKeyCertificate.nullable, true);

    await rollbackThrough(knex, MIGRATION.certificate);
    assert.equal((await userColumns(knex)).includes('publicKeyCertificate'), false);
    const usersBefore = await knex('USER').orderBy('id');

    await knex.migrate.up();
    const users = await knex('USER').orderBy('id');
    assert.equal(users.length, usersBefore.length);
    for (const user of users) assert.equal(user.publicKeyCertificate, null);
    await knex.migrate.latest();
  });

  it('la semilla certifica a sus usuarios con la clave de firma del servidor', async () => {
    const { importarClaveServidor, verificarClavePublica } = await import('../../client/src/security/certificados.js');
    const { knex } = database;
    await knex.seed.run();

    const K_S = await importarClaveServidor(TEST_SIGNING_PUBLIC_KEY_PEM);
    const users = await knex('USER').select('id', 'email', 'publicKey', 'publicKeyCertificate');
    assert.equal(users.length, 2);
    for (const user of users) {
      const key = await verificarClavePublica(K_S, { ...user, certificate: user.publicKeyCertificate });
      assert.equal(key.algorithm.name, 'RSA-OAEP');
    }
  });
});

// Envoltura de K_G de relleno: la base de datos no la interpreta.
const WRAPPED = { wrappedGroupKey: 'AAAA', keyVersion: 1 };

describe('migración de los grupos (paso 12)', () => {
  let database;
  let admin;
  let employee;

  before(async () => {
    database = await createTestDatabase();
    admin = await database.knex('USER').where({ email: 'admin@empresa.com' }).first();
    employee = await database.knex('USER').where({ email: 'empleado@empresa.com' }).first();
  });

  after(() => database.cleanup());

  const createGroup = async (knex) => {
    const [{ id }] = await knex('USER_GROUP').insert({ name: 'Viajes', createdBy: admin.id }).returning('id');
    await knex('GROUP_MEMBER').insert([admin.id, employee.id].map((userId) => ({ groupId: id, userId, ...WRAPPED })));
    return id;
  };

  it('crea USER_GROUP con keyVersion = 1 por defecto y GROUP_MEMBER', async () => {
    const { knex } = database;
    const id = await createGroup(knex);
    const group = await knex('USER_GROUP').where({ id }).first();
    assert.equal(group.keyVersion, 1);
    assert.match(group.createdAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal((await knex('GROUP_MEMBER').where({ groupId: id })).length, 2);
    await knex('USER_GROUP').where({ id }).del();
  });

  it('RESTRICT: no deja borrar a un miembro ni al creador', async () => {
    const { knex } = database;
    const id = await createGroup(knex);
    await assert.rejects(knex('USER').where({ id: employee.id }).del(), /FOREIGN KEY/);
    await assert.rejects(knex('USER').where({ id: admin.id }).del(), /FOREIGN KEY/);
    await knex('USER_GROUP').where({ id }).del();
  });

  it('CASCADE: borrar el grupo borra sus miembros y no toca a los usuarios', async () => {
    const { knex } = database;
    const id = await createGroup(knex);
    await knex('USER_GROUP').where({ id }).del();
    assert.deepEqual(await knex('GROUP_MEMBER').where({ groupId: id }), []);
    assert.equal((await knex('USER').whereIn('id', [admin.id, employee.id])).length, 2);
  });

  it('no admite el mismo miembro dos veces en un grupo', async () => {
    const { knex } = database;
    const id = await createGroup(knex);
    await assert.rejects(knex('GROUP_MEMBER').insert({ groupId: id, userId: employee.id, ...WRAPPED }), /UNIQUE|PRIMARY/);
    await knex('USER_GROUP').where({ id }).del();
  });

  it('el rollback borra las dos tablas y latest las vuelve a crear', async () => {
    const { knex } = database;
    await rollbackThrough(knex, MIGRATION.groups);
    assert.equal(await knex.schema.hasTable('USER_GROUP'), false);
    assert.equal(await knex.schema.hasTable('GROUP_MEMBER'), false);
    await knex.migrate.latest();
    assert.ok(await knex.schema.hasTable('USER_GROUP'));
    assert.ok(await knex.schema.hasTable('GROUP_MEMBER'));
  });
});

describe('migración de las claves de grupo (paso 13)', () => {
  let database;
  let admin;
  let employee;

  before(async () => {
    database = await createTestDatabase();
    // Sin el grupo de demostración: aquí se cuentan los grupos que quedan.
    await removeDemoGroup(database.knex);
    admin = await database.knex('USER').where({ email: 'admin@empresa.com' }).first();
    employee = await database.knex('USER').where({ email: 'empleado@empresa.com' }).first();
  });

  after(() => database.cleanup());

  const newGroup = async (knex) => (await knex('USER_GROUP').insert({ name: 'Viajes', createdBy: admin.id }).returning('id'))[0].id;
  const memberIndexes = async (knex) => (await knex.raw("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'GROUP_MEMBER'")).map((index) => index.name);

  it('GROUP_MEMBER guarda wrappedGroupKey y keyVersion, obligatorios', async () => {
    const { knex } = database;
    const columns = await knex('GROUP_MEMBER').columnInfo();
    assert.equal(columns.wrappedGroupKey.nullable, false);
    assert.equal(columns.keyVersion.nullable, false);
    const id = await newGroup(knex);
    await assert.rejects(knex('GROUP_MEMBER').insert({ groupId: id, userId: admin.id, keyVersion: 1 }), /NOT NULL/);
    await assert.rejects(knex('GROUP_MEMBER').insert({ groupId: id, userId: admin.id, wrappedGroupKey: 'AAAA' }), /NOT NULL/);
    await knex('GROUP_MEMBER').insert({ groupId: id, userId: admin.id, ...WRAPPED });
    assert.deepEqual(
      await knex('GROUP_MEMBER').select('wrappedGroupKey', 'keyVersion').where({ groupId: id }),
      [{ wrappedGroupKey: 'AAAA', keyVersion: 1 }],
    );
    await knex('USER_GROUP').where({ id }).del();
  });

  it('mantiene RESTRICT, CASCADE, la clave primaria y el índice por usuario', async () => {
    const { knex } = database;
    const id = await newGroup(knex);
    await knex('GROUP_MEMBER').insert([admin.id, employee.id].map((userId) => ({ groupId: id, userId, ...WRAPPED })));
    await assert.rejects(knex('USER').where({ id: employee.id }).del(), /FOREIGN KEY/);
    await assert.rejects(knex('GROUP_MEMBER').insert({ groupId: id, userId: employee.id, ...WRAPPED }), /UNIQUE|PRIMARY/);
    assert.ok((await memberIndexes(knex)).includes('group_member_user_id'));
    await knex('USER_GROUP').where({ id }).del();
    assert.deepEqual(await knex('GROUP_MEMBER').where({ groupId: id }), []);
  });

  it('el rollback conserva la pertenencia y descarta las envolturas', async () => {
    const { knex } = database;
    const id = await newGroup(knex);
    await knex('GROUP_MEMBER').insert({ groupId: id, userId: employee.id, ...WRAPPED });
    await rollbackThrough(knex, MIGRATION.groupKeys);
    assert.deepEqual(Object.keys(await knex('GROUP_MEMBER').columnInfo()).sort(), ['createdAt', 'groupId', 'userId']);
    assert.equal((await knex('GROUP_MEMBER').where({ groupId: id })).length, 1);
    await assert.rejects(knex('USER').where({ id: employee.id }).del(), /FOREIGN KEY/);
    assert.ok((await memberIndexes(knex)).includes('group_member_user_id'));
  });

  it('se niega a migrar si quedan grupos sin clave, sin borrar nada', async () => {
    const { knex } = database;
    // Sigue el grupo del test anterior, creado con el esquema del paso 12.
    await assert.rejects(knex.migrate.latest(), (error) => error.message.includes(PENDING_GROUPS_MESSAGE));
    assert.ok(!(await appliedMigrations(knex)).includes(MIGRATION.groupKeys));
    assert.equal(Number((await knex('USER_GROUP').count({ n: 'id' }).first()).n), 1);
    assert.equal((await knex('GROUP_MEMBER')).length, 1);

    await knex('USER_GROUP').del();
    await knex.migrate.latest();
    assert.ok((await appliedMigrations(knex)).includes(MIGRATION.groupKeys));
  });
});

describe('migración de las tarjetas de grupo (paso 14)', () => {
  let database;
  let knex;
  let group;

  before(async () => {
    database = await createTestDatabase();
    knex = database.knex;
    group = await knex('USER_GROUP').first();
  });

  after(() => database.cleanup());

  const VALUES = {
    numberIv: 'a', numberCiphertext: 'b', expiryIv: 'c', expiryCiphertext: 'd', cvvIv: 'e', cvvCiphertext: 'f',
  };
  const WRAP = { wrappedKey: 'w', wrappedKeyIv: 'v', keyVersion: 1 };
  async function newGroupCard(id) {
    await knex('CARD').insert({ id, ...VALUES });
    await knex('GROUP_CARD').insert({ cardId: id, groupId: group.id, ...WRAP });
  }

  it('GROUP_CARD exige todas sus columnas y tiene el índice por grupo', async () => {
    const columns = await knex('GROUP_CARD').columnInfo();
    assert.deepEqual(Object.keys(columns).sort(), ['cardId', 'createdAt', 'groupId', 'keyVersion', 'wrappedKey', 'wrappedKeyIv']);
    await knex('CARD').insert({ id: 'nn', ...VALUES });
    for (const missing of ['groupId', 'wrappedKey', 'wrappedKeyIv', 'keyVersion']) {
      const row = { cardId: 'nn', groupId: group.id, ...WRAP };
      delete row[missing];
      await assert.rejects(knex('GROUP_CARD').insert(row), /NOT NULL/, missing);
    }
    await knex('CARD').where({ id: 'nn' }).del();
    const indexes = (await knex.raw("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'GROUP_CARD'")).map((index) => index.name);
    assert.ok(indexes.includes('group_card_group_id'));
  });

  it('cardId es clave primaria y referencia a CARD y a un grupo existentes', async () => {
    await newGroupCard('pk');
    await assert.rejects(knex('GROUP_CARD').insert({ cardId: 'pk', groupId: group.id, ...WRAP }), /UNIQUE|PRIMARY/);
    await assert.rejects(knex('GROUP_CARD').insert({ cardId: 'no-existe', groupId: group.id, ...WRAP }), /FOREIGN KEY/);
    await knex('CARD').insert({ id: 'sin-grupo', ...VALUES });
    await assert.rejects(knex('GROUP_CARD').insert({ cardId: 'sin-grupo', groupId: 99999, ...WRAP }), /FOREIGN KEY/);
    await knex('CARD').whereIn('id', ['pk', 'sin-grupo']).del();
  });

  it('CASCADE: borrar la tarjeta borra su fila; borrar el grupo borra sus filas pero no las de CARD', async () => {
    await newGroupCard('c1');
    await knex('CARD').where({ id: 'c1' }).del();
    assert.equal(await knex('GROUP_CARD').where({ cardId: 'c1' }).first(), undefined);

    const [{ id: groupId }] = await knex('USER_GROUP').insert({ name: 'Temporal', createdBy: group.createdBy }).returning('id');
    await knex('CARD').insert({ id: 'c2', ...VALUES });
    await knex('GROUP_CARD').insert({ cardId: 'c2', groupId, ...WRAP });
    await knex('USER_GROUP').where({ id: groupId }).del();
    assert.equal(await knex('GROUP_CARD').where({ cardId: 'c2' }).first(), undefined);
    assert.ok(await knex('CARD').where({ id: 'c2' }).first()); // por eso lo borra el repositorio
    await knex('CARD').where({ id: 'c2' }).del();
  });

  it('el rollback borra las tarjetas grupales de CARD y la tabla, sin tocar las personales', async () => {
    const personal = await knex('USER_CARD').select('cardId');
    const groupCards = (await knex('GROUP_CARD').select('cardId')).map((row) => row.cardId);
    assert.ok(groupCards.length >= 1); // la de la semilla
    await rollbackThrough(knex, MIGRATION.groupCards);
    assert.equal(await knex.schema.hasTable('GROUP_CARD'), false);
    assert.deepEqual(await knex('CARD').whereIn('id', groupCards), []);
    assert.equal((await knex('CARD').whereIn('id', personal.map((row) => row.cardId))).length, personal.length);
    assert.ok(await knex('USER_GROUP').where({ id: group.id }).first());
    await knex.migrate.latest();
    assert.ok(await knex.schema.hasTable('GROUP_CARD'));
    assert.deepEqual(await knex('GROUP_CARD'), []);
  });
});

describe('migración de GROUP_CONTRACT (paso 15)', () => {
  let database;
  let knex;
  let group;

  before(async () => {
    database = await createTestDatabase();
    knex = database.knex;
    group = await knex('USER_GROUP').first();
  });

  after(() => database.cleanup());

  const CONTRACT = {
    contractIv: 'i', contractCiphertext: 'c', wrappedKey: 'w', wrappedKeyIv: 'v', keyVersion: 1, hash: 'h',
  };
  const newGroup = async (name) => (await knex('USER_GROUP').insert({ name, createdBy: group.createdBy }).returning('id'))[0].id;

  it('GROUP_CONTRACT tiene sus columnas y todas son obligatorias', async () => {
    const columns = await knex('GROUP_CONTRACT').columnInfo();
    assert.deepEqual(Object.keys(columns).sort(), [
      'contractCiphertext', 'contractIv', 'createdAt', 'groupId', 'hash', 'keyVersion', 'wrappedKey', 'wrappedKeyIv',
    ]);
    const groupId = await newGroup('Columnas');
    for (const missing of Object.keys(CONTRACT)) {
      const row = { groupId, ...CONTRACT };
      delete row[missing];
      await assert.rejects(knex('GROUP_CONTRACT').insert(row), /NOT NULL/, missing);
    }
    await knex('USER_GROUP').where({ id: groupId }).del();
  });

  it('groupId es clave primaria y referencia a un grupo existente', async () => {
    const groupId = await newGroup('Clave primaria');
    await knex('GROUP_CONTRACT').insert({ groupId, ...CONTRACT });
    await assert.rejects(knex('GROUP_CONTRACT').insert({ groupId, ...CONTRACT }), /UNIQUE|PRIMARY/);
    await assert.rejects(knex('GROUP_CONTRACT').insert({ groupId: 99999, ...CONTRACT }), /FOREIGN KEY/);
    await knex('USER_GROUP').where({ id: groupId }).del();
  });

  it('CASCADE: borrar el grupo borra su contrato', async () => {
    const groupId = await newGroup('Cascada');
    await knex('GROUP_CONTRACT').insert({ groupId, ...CONTRACT });
    await knex('USER_GROUP').where({ id: groupId }).del();
    assert.equal(await knex('GROUP_CONTRACT').where({ groupId }).first(), undefined);
  });

  it('la semilla deja el contrato del grupo de demostración; el rollback quita la tabla y nada más', async () => {
    assert.ok(await knex('GROUP_CONTRACT').where({ groupId: group.id }).first());
    const groups = await knex('USER_GROUP').count({ n: 'id' }).first();
    await rollbackThrough(knex, MIGRATION.groupContracts);
    assert.equal(await knex.schema.hasTable('GROUP_CONTRACT'), false);
    assert.deepEqual(await knex('USER_GROUP').count({ n: 'id' }).first(), groups);
    await knex.migrate.latest();
    assert.equal(await knex.schema.hasTable('GROUP_CONTRACT'), true);
  });
});
