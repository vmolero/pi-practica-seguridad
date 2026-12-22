// Usuarios y tarjeta de prueba solo para desarrollo.
// La contraseña no se guarda (paso 8): se deriva K_L con el mismo módulo que
// usa el navegador y se guarda su sal y su hash con la pimienta de
// LOGIN_PEPPER (o la de desarrollo), que debe ser la misma con la que se
// arranque el servidor. Las claves del usuario (paso 7) también se generan
// con ese módulo, de modo que la clave privada se abre con la contraseña.
// La tarjeta de prueba (paso 10) se cifra con el módulo de tarjetas del
// cliente y su clave se envuelve con la clave pública del empleado: el
// navegador la descifra tras el login con `demo1234`.
// Las claves públicas se certifican (paso 11) con la clave de firma del
// servidor de SERVER_SIGNING_KEY_FILE o server/keys/firma-privada.pem: sin
// ella la semilla falla y dice cómo generarla.
// El grupo de demostración (paso 14) lo crea el administrador con el empleado
// como miembro: se genera K_G y se envuelve para los dos (paso 13), se abre
// con la clave privada del administrador, como haría su navegador, y con ella
// se envuelve la K_t de una tarjeta grupal. El empleado la abre tras el login.
// El contrato de corresponsabilidad del grupo (paso 15) se rellena con la
// plantilla del cliente y una fecha fija, se cifra con una K_C nueva y K_C se
// envuelve con la misma K_G.

const { randomUUID } = require('node:crypto');

exports.seed = async function(knex) {
	// Módulos ESM; los del cliente solo usan Web Crypto, disponible en Node 20+.
	const {
		abrirClavePrivada, derivarClaves, generarClavesUsuario, importarClavePublica,
	} = await import('../../client/src/security/claves-usuario.js');
	const { cifrarTarjeta, cifrarTarjetaGrupo } = await import('../../client/src/security/tarjetas-cifradas.js');
	const { abrirClaveGrupo, generarClaveGrupo } = await import('../../client/src/security/claves-grupo.js');
	const { cifrarContrato } = await import('../../client/src/security/contrato.js');
	const { rellenarContrato } = await import('../../client/src/contrato/plantilla.js');
	const { createLoginKeyService } = await import('../src/infrastructure/security/login-key-service.js');
	const { loadConfig } = await import('../src/config.js');
	const { loadSigningService } = await import('../src/infrastructure/security/signing-service.js');
	const { createPublicKeyCertifier } = await import('../src/infrastructure/security/certificate-message.js');
	const config = loadConfig(process.env);
	const loginKeyService = createLoginKeyService({ pepper: config.loginPepper });
	const certifyPublicKey = createPublicKeyCertifier(loadSigningService(config.signingKeyFile));

	// Sal, hash de K_L y par de claves de un usuario de prueba.
	async function credentials(password) {
		const { K_L, K_D } = await derivarClaves(password);
		K_D.fill(0);
		const loginKeySalt = loginKeyService.newSalt();
		const loginKeyHash = await loginKeyService.hash(K_L, loginKeySalt);
		K_L.fill(0);
		return { loginKeySalt, loginKeyHash, ...(await generarClavesUsuario(password)) };
	}

	// Orden inverso a las claves foráneas: CARD arrastra USER_CARD y
	// GROUP_CARD, y USER_GROUP arrastra GROUP_MEMBER.
	await knex('CARD').del();
	await knex('USER_GROUP').del();
	await knex('USER').del();

	const employeeCredentials = await credentials('demo1234');
	const [employee] = await knex('USER').insert([
		{ name: 'Empleado de prueba', email: 'empleado@empresa.com', isAdmin: false, ...employeeCredentials },
	]).returning('id');
	const adminCredentials = await credentials('admin1234');
	const [admin] = await knex('USER').insert([
		{ name: 'Administrador de prueba', email: 'admin@empresa.com', isAdmin: true, ...adminCredentials },
	]).returning('id');

	// σ_U = Sig_kS(M_U) de cada usuario, con el id ya asignado.
	for (const user of await knex('USER').select('id', 'email', 'publicKey')) {
		await knex('USER').where({ id: user.id }).update({ publicKeyCertificate: certifyPublicKey(user) });
	}

	// Número de prueba de Visa: supera Luhn y no corresponde a ninguna tarjeta real.
	const K_U = await importarClavePublica(employeeCredentials.publicKey);
	const card = await cifrarTarjeta(K_U, { id: randomUUID(), number: '4111111111111111', expiry: '12/2030', cvv: '123' });
	await knex('CARD').insert(cardColumns(card));
	await knex('USER_CARD').insert({ userId: employee.id, cardId: card.id, isOwner: true, wrappedKey: card.wrappedKey });

	// Grupo de demostración con K_G (versión 1) envuelta para sus dos miembros.
	const keyVersion = 1;
	const wrapped = await generarClaveGrupo([
		{ id: admin.id, K_U: await importarClavePublica(adminCredentials.publicKey) },
		{ id: employee.id, K_U },
	], keyVersion);
	const [group] = await knex('USER_GROUP').insert({ name: 'Viajes de empresa', createdBy: admin.id, keyVersion }).returning('id');
	await knex('GROUP_MEMBER').insert(wrapped.map(({ id, wrappedKey }) => ({
		groupId: group.id, userId: id, wrappedGroupKey: wrappedKey, keyVersion,
	})));

	// Tarjeta grupal: K_G se abre con la clave privada del administrador, como
	// en su navegador. Número de prueba de Mastercard, que supera Luhn.
	const k_admin = await abrirClavePrivada('admin1234', adminCredentials);
	const K_G = await abrirClaveGrupo(k_admin, { wrappedKey: wrapped[0].wrappedKey, keyVersion });
	const groupCard = await cifrarTarjetaGrupo(K_G, keyVersion, {
		id: randomUUID(), number: '5555555555554444', expiry: '06/2029', cvv: '321',
	});
	await knex('CARD').insert(cardColumns(groupCard));
	await knex('GROUP_CARD').insert({
		cardId: groupCard.id,
		groupId: group.id,
		wrappedKey: groupCard.wrappedKey,
		wrappedKeyIv: groupCard.wrappedKeyIv,
		keyVersion,
	});

	// Contrato del grupo, con la fecha fija para que el texto (y h_C) sea siempre el mismo.
	const adminUser = { id: admin.id, name: 'Administrador de prueba', email: 'admin@empresa.com' };
	const texto = rellenarContrato({
		grupo: 'Viajes de empresa',
		miembros: [adminUser, { id: employee.id, name: 'Empleado de prueba', email: 'empleado@empresa.com' }],
		administrador: adminUser,
		fecha: new Date(CONTRACT_DATE),
	});
	const contract = await cifrarContrato(K_G, group.id, keyVersion, texto);
	await knex('GROUP_CONTRACT').insert({
		groupId: group.id,
		contractIv: contract.contract.iv,
		contractCiphertext: contract.contract.ciphertext,
		wrappedKey: contract.wrappedKey,
		wrappedKeyIv: contract.wrappedKeyIv,
		keyVersion,
		hash: contract.hash,
	});
};

// Fecha del contrato de la semilla (mediodía UTC: el mismo día en cualquier zona).
const CONTRACT_DATE = '2026-12-22T12:00:00Z';

// Fila de CARD con los valores cifrados de `card`.
function cardColumns(card) {
	return {
		id: card.id,
		numberIv: card.number.iv,
		numberCiphertext: card.number.ciphertext,
		expiryIv: card.expiry.iv,
		expiryCiphertext: card.expiry.ciphertext,
		cvvIv: card.cvv.iv,
		cvvCiphertext: card.cvv.ciphertext,
	};
}
