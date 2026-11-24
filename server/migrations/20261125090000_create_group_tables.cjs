// Grupos de usuarios (paso 12). Sin criptografía: la estructura que
// ampliará el paso 13 con la clave de grupo envuelta para cada miembro.
//
// - USER_GROUP y no GROUP: GROUP es palabra reservada de SQL.
// - keyVersion empieza en 1; el paso 13 la guarda en cada envoltura de K_G y
//   el paso 16 la sube al rotar.
// - RESTRICT sobre el usuario: la base de datos no deja borrar a un miembro
//   ni al creador (el servicio ya lo impide con un 409; esto es el respaldo).
// - CASCADE desde el grupo: borrar un grupo borra sus miembros.

const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))";

exports.up = async function(knex) {
	await knex.schema.createTable('USER_GROUP', function(table) {
		table.increments('id').primary();
		table.string('name', 100).notNullable();
		table.integer('createdBy').notNullable().references('id').inTable('USER').onDelete('RESTRICT');
		table.integer('keyVersion').notNullable().defaultTo(1);
		table.string('createdAt').notNullable().defaultTo(knex.raw(NOW));
		table.index(['createdBy'], 'user_group_created_by');
	});
	await knex.schema.createTable('GROUP_MEMBER', function(table) {
		table.integer('groupId').notNullable().references('id').inTable('USER_GROUP').onDelete('CASCADE');
		table.integer('userId').notNullable().references('id').inTable('USER').onDelete('RESTRICT');
		table.string('createdAt').notNullable().defaultTo(knex.raw(NOW));
		table.primary(['groupId', 'userId']);
		table.index(['userId'], 'group_member_user_id');
	});
};

exports.down = async function(knex) {
	await knex.schema.dropTableIfExists('GROUP_MEMBER');
	await knex.schema.dropTableIfExists('USER_GROUP');
};
