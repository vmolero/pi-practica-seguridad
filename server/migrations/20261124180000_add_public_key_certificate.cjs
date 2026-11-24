// Certificado de la clave pública del usuario (paso 11):
// σ_U = Sig_kS(M_U), firma ECDSA P-256 del servidor en base64 (64 bytes).
// Admite NULL porque las filas anteriores no lo tienen; se rellenan con
// `node scripts/certificar-usuarios.mjs` o volviendo a sembrar.

exports.up = async function(knex) {
	await knex.schema.alterTable('USER', function(table) {
		table.text('publicKeyCertificate').nullable();
	});
};

exports.down = async function(knex) {
	await knex.schema.alterTable('USER', function(table) {
		table.dropColumn('publicKeyCertificate');
	});
};
