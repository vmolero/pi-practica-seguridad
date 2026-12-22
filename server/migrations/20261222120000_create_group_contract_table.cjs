// Contrato de corresponsabilidad de cada grupo (paso 15). El navegador del
// administrador lo cifra; aquí solo se guarda lo que no se puede leer:
//
//   contractIv / contractCiphertext = VI_C y c_C = AES-256-GCM(K_C, VI_C, contrato, AAD "contrato:<G>")
//   wrappedKey / wrappedKeyIv       = w_C,G = AES-256-GCM(K_G, VI_w, K_C, AAD "contrato:<G>:v<v>") y VI_w
//   keyVersion                      = v, la versión de K_G con la que se envolvió K_C
//   hash                            = h_C = SHA-256(contrato), para la firma de la fase siguiente
//
// - groupId es la clave primaria: un contrato por grupo, que no se sustituye.
// - CASCADE desde USER_GROUP: borrar el grupo borra su contrato.
// - La migración solo añade la tabla y no toca datos: los grupos anteriores
//   quedan sin contrato y su creador lo puede generar desde el panel.

const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))";

exports.up = async function(knex) {
	await knex.schema.createTable('GROUP_CONTRACT', function(table) {
		table.integer('groupId').primary().references('id').inTable('USER_GROUP').onDelete('CASCADE');
		table.text('contractIv').notNullable();
		table.text('contractCiphertext').notNullable();
		table.text('wrappedKey').notNullable();
		table.text('wrappedKeyIv').notNullable();
		table.integer('keyVersion').notNullable();
		table.text('hash').notNullable();
		table.string('createdAt').notNullable().defaultTo(knex.raw(NOW));
	});
};

exports.down = async function(knex) {
	await knex.schema.dropTableIfExists('GROUP_CONTRACT');
};
