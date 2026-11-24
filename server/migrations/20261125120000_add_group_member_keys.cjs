// Clave de grupo (paso 13): cada fila de GROUP_MEMBER guarda K_G envuelta
// para ese miembro (w_G,U = RSA-OAEP(K_U, K_G), base64) y la versión de la
// clave con la que se envolvió.
//
// SQLite no deja añadir columnas NOT NULL sin valor por defecto, así que la
// tabla se vuelve a crear. Solo se puede hacer con la tabla vacía: un grupo
// del paso 12 no tiene K_G y no hay forma de dársela sin el navegador de su
// administrador. Si quedan grupos, la migración falla y pide borrarlos; no
// los borra por su cuenta.

const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))";
const INDEX = 'group_member_user_id';

exports.PENDING_GROUPS_MESSAGE = 'Hay grupos creados sin clave de grupo (paso 12). '
	+ 'Bórralos desde el panel de administración y vuelve a migrar; después créalos de nuevo.';

function memberColumns(table, knex, { withKeys }) {
	table.integer('groupId').notNullable().references('id').inTable('USER_GROUP').onDelete('CASCADE');
	table.integer('userId').notNullable().references('id').inTable('USER').onDelete('RESTRICT');
	if (withKeys) {
		table.text('wrappedGroupKey').notNullable();
		table.integer('keyVersion').notNullable();
	}
	table.string('createdAt').notNullable().defaultTo(knex.raw(NOW));
	table.primary(['groupId', 'userId']);
}

exports.up = async function(knex) {
	const { count } = await knex('USER_GROUP').count({ count: 'id' }).first();
	if (Number(count) > 0) throw new Error(exports.PENDING_GROUPS_MESSAGE);

	await knex.schema.dropTable('GROUP_MEMBER');
	await knex.schema.createTable('GROUP_MEMBER', function(table) {
		memberColumns(table, knex, { withKeys: true });
		table.index(['userId'], INDEX);
	});
};

// Vuelve a la tabla del paso 12 conservando la pertenencia y descartando las
// envolturas.
exports.down = async function(knex) {
	await knex.schema.createTable('GROUP_MEMBER_paso12', function(table) {
		memberColumns(table, knex, { withKeys: false });
	});
	await knex.raw('INSERT INTO GROUP_MEMBER_paso12 (groupId, userId, createdAt) SELECT groupId, userId, createdAt FROM GROUP_MEMBER');
	await knex.schema.dropTable('GROUP_MEMBER');
	await knex.schema.renameTable('GROUP_MEMBER_paso12', 'GROUP_MEMBER');
	await knex.schema.alterTable('GROUP_MEMBER', function(table) {
		table.index(['userId'], INDEX);
	});
};
