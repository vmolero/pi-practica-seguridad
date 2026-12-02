// Tarjetas de grupo (paso 14). Los valores cifrados siguen en CARD, como los
// de una tarjeta personal; GROUP_CARD guarda a qué grupo pertenece cada
// tarjeta y su clave K_t envuelta con la clave de grupo:
//
//   wrappedKey   = w_t,G = AES-256-GCM(K_G, VI_w, K_t, AAD "tarjeta:<id>:v<v>"), 48 bytes
//   wrappedKeyIv = VI_w, 12 bytes
//   keyVersion   = v, la versión de K_G con la que se envolvió
//
// - cardId es la clave primaria: una tarjeta pertenece a un solo grupo. Que
//   no esté a la vez en USER_CARD lo garantiza el repositorio.
// - CASCADE desde CARD: borrar la tarjeta borra su fila aquí.
// - CASCADE desde USER_GROUP: borrar el grupo borra sus filas aquí, pero no
//   las de CARD; eso lo hace el repositorio de grupos en la misma transacción.
// - La migración solo añade la tabla y no toca datos.

const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))";

exports.up = async function(knex) {
	await knex.schema.createTable('GROUP_CARD', function(table) {
		table.string('cardId').primary().references('id').inTable('CARD').onDelete('CASCADE');
		table.integer('groupId').notNullable().references('id').inTable('USER_GROUP').onDelete('CASCADE');
		table.text('wrappedKey').notNullable();
		table.text('wrappedKeyIv').notNullable();
		table.integer('keyVersion').notNullable();
		table.string('createdAt').notNullable().defaultTo(knex.raw(NOW));
		table.index(['groupId'], 'group_card_group_id');
	});
};

// Al quitar la tabla, las tarjetas grupales se quedarían en CARD sin dueño ni
// clave: se borran antes.
exports.down = async function(knex) {
	await knex('CARD').whereIn('id', knex('GROUP_CARD').select('cardId')).del();
	await knex.schema.dropTableIfExists('GROUP_CARD');
};
